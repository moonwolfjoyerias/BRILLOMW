// "Pasar códigos de talla a su variante" contra el EMULADOR de Firestore con
// las reglas del portal. Nunca la base real: proyecto "claude-prueba-reglas",
// solo 127.0.0.1, datos inventados "claude_prueba".
//
//   FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 REGLAS_PORTAL=../-mw-joyeria-portal/firestore.rules npx vitest run src/pagina/codigosTalla.emulador.test.ts
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { deleteApp, initializeApp } from 'firebase/app';
import { connectFirestoreEmulator, doc, getDoc, getFirestore, type Firestore } from 'firebase/firestore';
import type { PerfilUsuario } from '../sesion/perfil';
import { normalizarProducto } from './producto';
import { planCodigosTalla } from './codigosTallaVariante';
import { pasarCodigosTalla } from './tallas';
import { buscarPorCodigo } from './producto';

const HOST = process.env.FIRESTORE_EMULATOR_HOST;
const REGLAS = process.env.REGLAS_PORTAL;
const PROYECTO = 'claude-prueba-reglas';
const correr = Boolean(HOST && REGLAS);
const apps: ReturnType<typeof initializeApp>[] = [];
function como(uid: string): Firestore {
  const app = initializeApp({ projectId: PROYECTO, apiKey: 'claude-prueba' }, `claude-tallas-${uid}-${apps.length}`);
  apps.push(app);
  const db = getFirestore(app);
  const [h, p] = HOST!.split(':');
  connectFirestoreEmulator(db, h, Number(p), { mockUserToken: { sub: uid, user_id: uid } as never });
  return db;
}
const valor = (v: unknown): unknown =>
  v === null ? { nullValue: null } : typeof v === 'boolean' ? { booleanValue: v } : typeof v === 'number' ? (Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v })
    : typeof v === 'string' ? { stringValue: v } : Array.isArray(v) ? { arrayValue: { values: v.map(valor) } } : { mapValue: { fields: Object.fromEntries(Object.entries(v as object).map(([k, x]) => [k, valor(x)])) } };
const sembrar = async (ruta: string, datos: object) => {
  const r = await fetch(`http://${HOST}/v1/projects/${PROYECTO}/databases/(default)/documents/${ruta}`, { method: 'PATCH', headers: { Authorization: 'Bearer owner', 'Content-Type': 'application/json' }, body: JSON.stringify({ fields: Object.fromEntries(Object.entries(datos).map(([k, v]) => [k, valor(v)])) }) });
  if (!r.ok) throw new Error(await r.text());
};
const perfil = (rol: 'admin' | 'staff'): PerfilUsuario => ({ uid: `claude-uid-${rol}`, usuario: `${rol}.demo`, nombre: `${rol} Demo`, rol }) as PerfilUsuario;
const ANILLO = { nombre: 'Anillo Corona Demo', codigo: 'ANIX001258088XP', codigosExtra: ['ANIX001258088#7XP', 'ANIX001258088#8XP', 'MW-VIEJO'], precioEtiqueta: 650, claude_prueba: true,
  variantes: [{ id: 't7', color: '', talla: '7', stock: 2, fotoId: null }, { id: 't8', color: '', talla: '8', stock: 5, fotoId: null }] };

describe.skipIf(!correr)('pasar códigos de talla en el emulador (reglas del portal)', () => {
  beforeAll(async () => {
    const r = await fetch(`http://${HOST}/emulator/v1/projects/${PROYECTO}:securityRules`, { method: 'PUT', body: JSON.stringify({ rules: { files: [{ name: 'firestore.rules', content: readFileSync(REGLAS!, 'utf8') }] } }) });
    expect(r.ok).toBe(true);
    await fetch(`http://${HOST}/emulator/v1/projects/${PROYECTO}/databases/(default)/documents`, { method: 'DELETE' });
    await sembrar('users/claude-uid-admin', { rol: 'admin', usuario: 'admin.demo', nombre: 'admin Demo', activa: true });
    await sembrar('users/claude-uid-staff', { rol: 'staff', usuario: 'staff.demo', nombre: 'staff Demo', activa: true });
    await sembrar('productos/claude_prueba_anillo', ANILLO);
  });
  afterAll(async () => { await Promise.all(apps.map(a => deleteApp(a))); });

  it('Staff no puede', async () => {
    const plan = planCodigosTalla([normalizarProducto('claude_prueba_anillo', ANILLO)]);
    expect(await pasarCodigosTalla(como('claude-uid-staff'), plan, perfil('staff'), 'claude_prueba')).toEqual({ error: 'Solo Administración puede pasar los códigos.' });
  });

  it('Admin: el código queda en su variante, la existencia no cambia y se escanea directo', async () => {
    const db = como('claude-uid-admin');
    const plan = planCodigosTalla([normalizarProducto('claude_prueba_anillo', ANILLO)]);
    expect(plan.map(c => c.codigo)).toEqual(['ANIX001258088#7XP', 'ANIX001258088#8XP']);
    expect(await pasarCodigosTalla(db, plan, perfil('admin'), 'claude_prueba')).toEqual({ pasados: 2, productos: 1 });
    const d = (await getDoc(doc(db, 'productos', 'claude_prueba_anillo'))).data()!;
    expect(d.variantes).toEqual([
      { id: 't7', color: '', talla: '7', stock: 2, fotoId: null, codigo: 'ANIX001258088#7XP' },
      { id: 't8', color: '', talla: '8', stock: 5, fotoId: null, codigo: 'ANIX001258088#8XP' }
    ]);
    expect(d.codigosExtra).toEqual(['MW-VIEJO']);
    expect(d.precioEtiqueta).toBe(650);
    const p = normalizarProducto('claude_prueba_anillo', d);
    expect(buscarPorCodigo([p], 'ANIX001258088#8XP')).toMatchObject({ varianteId: 't8' });
    // Ya no queda nada por pasar.
    expect(planCodigosTalla([p])).toEqual([]);
  });
});
