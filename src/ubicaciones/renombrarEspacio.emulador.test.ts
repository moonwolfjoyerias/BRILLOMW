// Staff cambia el nombre y la etiqueta de un espacio contra el EMULADOR con las reglas del portal.
// Nunca la base real: proyecto "claude-prueba-reglas" y solo 127.0.0.1. Datos "claude_prueba".
import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { deleteApp, initializeApp } from 'firebase/app';
import { collection, connectFirestoreEmulator, doc, getDocs, getFirestore, setDoc, type Firestore } from 'firebase/firestore';
import type { PerfilUsuario } from '../sesion/perfil';
import { COL_PLANO, DOC_PLANO, planoInicial } from './modelo';
import { editarPlano, leerPlanoCompleto } from './acciones';
import { renombrarEspacio, textoRenombreEspacio } from '../vistas/Vitrinas';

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

describe.skipIf(!correr)('Staff renombra un espacio (emulador, reglas del portal)', () => {
  beforeAll(async () => {
    const r = await fetch(`http://${HOST}/emulator/v1/projects/${PROYECTO}:securityRules`, { method: 'PUT', body: JSON.stringify({ rules: { files: [{ name: 'firestore.rules', content: readFileSync(REGLAS!, 'utf8') }] } }) });
    expect(r.ok).toBe(true);
    await fetch(`http://${HOST}/emulator/v1/projects/${PROYECTO}/databases/(default)/documents`, { method: 'DELETE' });
    await sembrar('/users/claude-uid-admin', { rol: 'admin', usuario: 'admin.demo', nombre: 'Admin Demo', activa: true });
    await sembrar('/users/claude-uid-staff', { rol: 'staff', usuario: 'staff.demo', nombre: 'Staff Demo', activa: true });
    await setDoc(doc(como('claude-uid-admin'), COL_PLANO, DOC_PLANO), JSON.parse(JSON.stringify(planoInicial())));
    return async () => { await Promise.all(apps.map(a => deleteApp(a))); };
  });

  it('se guarda (sin undefined) y queda en la bitácora con nombre viejo → nuevo; un nombre repetido no se guarda', async () => {
    const db: Firestore = como('claude-uid-staff');
    const plano = (await leerPlanoCompleto(db))!;
    const v1 = plano.muebles.find(m => m.nombre === 'Vitrina 1')!;
    const ch1 = v1.espacios.find(e => e.nombre === 'Charola 1')!;
    const datos = { nombre: 'Anillos claude_prueba', etiqueta: 'Anillos' };
    expect(await editarPlano(db, p => renombrarEspacio(p, ch1.id, datos, false), staff, 'claude_prueba', textoRenombreEspacio(v1.nombre, ch1.nombre, datos.nombre))).toBeNull();
    const despues = (await leerPlanoCompleto(db))!;
    expect(despues.muebles.find(m => m.id === v1.id)!.espacios.find(e => e.id === ch1.id)).toMatchObject({ nombre: 'Anillos claude_prueba', etiqueta: 'Anillos', tipo: ch1.tipo });
    const aud = (await getDocs(collection(db, 'auditoria'))).docs.map(d => d.data()).filter(a => a.accion === 'editar_plano');
    expect(aud.map(a => a.descripcion)).toEqual([expect.stringContaining('Inventario visual: Vitrina 1 › Charola 1: nombre/etiqueta → Anillos claude_prueba')]);
    expect(await editarPlano(db, p => renombrarEspacio(p, ch1.id, { nombre: 'Charola 2', etiqueta: '' }, false), staff, 'claude_prueba', 'x')).toBe('Ya hay un espacio llamado Charola 2 en Vitrina 1');
  });
});
