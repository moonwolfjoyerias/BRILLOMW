// Guardar un espacio con la etiqueta vacía contra el EMULADOR con las reglas del portal.
// Nunca contra la base real: proyecto "claude-prueba-reglas" y solo 127.0.0.1. Datos "claude_prueba".
//
//   FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 REGLAS_PORTAL=../-mw-joyeria-portal/firestore.rules npx vitest run src/ubicaciones/etiquetaVacia.emulador.test.ts
import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { deleteApp, initializeApp } from 'firebase/app';
import { connectFirestoreEmulator, doc, getDoc, getFirestore, setDoc, type Firestore } from 'firebase/firestore';
import type { PerfilUsuario } from '../sesion/perfil';
import { editarPlano } from './acciones';
import { COL_PLANO, DOC_PLANO, planoInicial, type Espacio, type Plano } from './modelo';
import { conDatosDeEspacio } from '../vistas/Vitrinas';

const HOST = process.env.FIRESTORE_EMULATOR_HOST;
const REGLAS = process.env.REGLAS_PORTAL;
const PROYECTO = 'claude-prueba-reglas';
const correr = Boolean(HOST && REGLAS);

const apps: ReturnType<typeof initializeApp>[] = [];
function como(uid: string): Firestore {
  const app = initializeApp({ projectId: PROYECTO, apiKey: 'claude-prueba' }, `claude-${uid}-${apps.length}`);
  apps.push(app);
  const db = getFirestore(app);
  const [h, p] = HOST!.split(':');
  connectFirestoreEmulator(db, h, Number(p), { mockUserToken: { sub: uid, user_id: uid } as never });
  return db;
}
async function rest(metodo: string, ruta: string, cuerpo?: unknown) {
  const r = await fetch(`http://${HOST}/v1/projects/${PROYECTO}/databases/(default)/documents${ruta}`, {
    method: metodo, headers: { Authorization: 'Bearer owner', 'Content-Type': 'application/json' }, body: cuerpo ? JSON.stringify(cuerpo) : undefined
  });
  if (!r.ok) throw new Error(`${metodo} ${ruta}: ${await r.text()}`);
}
const valor = (v: unknown): unknown =>
  v === null ? { nullValue: null } : typeof v === 'boolean' ? { booleanValue: v } : typeof v === 'number' ? (Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v })
    : typeof v === 'string' ? { stringValue: v } : Array.isArray(v) ? { arrayValue: { values: v.map(valor) } } : { mapValue: { fields: Object.fromEntries(Object.entries(v as object).map(([k, x]) => [k, valor(x)])) } };
const sembrar = (ruta: string, datos: object) => rest('PATCH', ruta, { fields: Object.fromEntries(Object.entries(datos).map(([k, v]) => [k, valor(v)])) });

const staff = { uid: 'claude-uid-staff', usuario: 'staff.demo', nombre: 'Staff Demo', rol: 'staff' } as PerfilUsuario;
const espacioCrudo = async (db: Firestore, id: string) => {
  const d = (await getDoc(doc(db, COL_PLANO, DOC_PLANO))).data() as { muebles: { espacios: Record<string, unknown>[] }[] };
  return d.muebles.flatMap(m => m.espacios).find(e => e.id === id)!;
};
const cambiar = (id: string, datos: { nombre: string; tipo: Espacio['tipo']; etiqueta: string }) => (p: Plano): Plano =>
  ({ ...p, muebles: p.muebles.map(m => ({ ...m, espacios: m.espacios.map(e => (e.id === id ? conDatosDeEspacio(e, datos) : e)) })) });

describe.skipIf(!correr)('Espacio con etiqueta vacía (emulador, reglas del portal)', () => {
  beforeAll(async () => {
    const r = await fetch(`http://${HOST}/emulator/v1/projects/${PROYECTO}:securityRules`, { method: 'PUT', body: JSON.stringify({ rules: { files: [{ name: 'firestore.rules', content: readFileSync(REGLAS!, 'utf8') }] } }) });
    expect(r.ok).toBe(true);
    await fetch(`http://${HOST}/emulator/v1/projects/${PROYECTO}/databases/(default)/documents`, { method: 'DELETE' });
    await sembrar('/users/claude-uid-staff', { rol: 'staff', usuario: 'staff.demo', nombre: 'Staff Demo', activa: true });
    await setDoc(doc(como('claude-uid-staff'), COL_PLANO, DOC_PLANO), JSON.parse(JSON.stringify(planoInicial())));
    return async () => { await Promise.all(apps.map(a => deleteApp(a))); };
  });

  it('la causa: Firestore rechaza un undefined (invalid-argument)', async () => {
    const db = como('claude-uid-staff');
    // El SDK lo rechaza antes de mandarlo (por eso antes salía el mensaje genérico).
    await expect((async () => setDoc(doc(db, COL_PLANO, 'claude-prueba-undefined'), { etiqueta: undefined }))()).rejects.toMatchObject({ code: 'invalid-argument' });
  });

  it('con etiqueta se guarda; con la etiqueta vacía se guarda y la quita', async () => {
    const db = como('claude-uid-staff');
    expect(await editarPlano(db, cambiar('v1-ch2', { nombre: 'Charola 2', tipo: 'charola', etiqueta: 'Anillos claude_prueba' }), staff, 'claude_prueba', 'etiqueta')).toBeNull();
    expect(await espacioCrudo(db, 'v1-ch2')).toMatchObject({ nombre: 'Charola 2', etiqueta: 'Anillos claude_prueba' });
    expect(await editarPlano(db, cambiar('v1-ch2', { nombre: 'Charola dos', tipo: 'caja', etiqueta: '  ' }), staff, 'claude_prueba', 'sin etiqueta')).toBeNull();
    const e = await espacioCrudo(db, 'v1-ch2');
    expect(e).toMatchObject({ nombre: 'Charola dos', tipo: 'caja' });
    expect('etiqueta' in e).toBe(false);
  });

  it('red de seguridad: aunque el cambio traiga undefined, editarPlano lo limpia y guarda', async () => {
    const db = como('claude-uid-staff');
    const conUndefined = (p: Plano): Plano => ({ ...p, muebles: p.muebles.map(m => ({ ...m, espacios: m.espacios.map(e => (e.id === 'v1-ch3' ? { ...e, nombre: 'Charola 3 claude_prueba', etiqueta: undefined, grupo: undefined } : e)) })) });
    expect(await editarPlano(db, conUndefined, staff, 'claude_prueba', 'con undefined')).toBeNull();
    const e = await espacioCrudo(db, 'v1-ch3');
    expect(e.nombre).toBe('Charola 3 claude_prueba');
    expect('etiqueta' in e || 'grupo' in e).toBe(false);
  });
});
