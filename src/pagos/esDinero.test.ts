// "Es dinero que entra" (Configuración → Tipos de pago): ahora sí se guarda.
// Lo puro siempre corre; lo del EMULADOR de Firestore (reglas del portal,
// proyecto propio "claude-prueba-reglas", nunca la base real) solo con
//   FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 REGLAS_PORTAL=../-mw-joyeria-portal/firestore.rules
// Datos inventados "claude_prueba".
import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { deleteApp, initializeApp } from 'firebase/app';
import { collection, connectFirestoreEmulator, doc, getDoc, getDocs, getFirestore, type Firestore } from 'firebase/firestore';
import type { PerfilUsuario } from '../sesion/perfil';
import { cambiosDeDinero, describirCambiosTipos, guardarTiposPago } from './acciones';
import { combinarTipos, DOC_TIPOS_PAGO, dineroQueEntro, fijarTiposPago, type TipoPago } from './tipos';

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

const admin: PerfilUsuario = { uid: 'claude-uid-admin', usuario: 'admin.demo', nombre: 'Admin Demo', rol: 'admin' } as PerfilUsuario;
const base = (): TipoPago[] => combinarTipos(null);
const con = (ts: TipoPago[], id: string, cambio: Partial<TipoPago>) => ts.map(t => (t.id === id ? { ...t, ...cambio } : t));

describe('describirCambiosTipos y cambiosDeDinero', () => {
  it('describen el cambio de "Es dinero que entra"', () => {
    const antes = base();
    expect(describirCambiosTipos(antes, con(antes, 'transferencia', { esDinero: false }))).toEqual(['Transferencia ya no cuenta como dinero que entra']);
    expect(describirCambiosTipos(antes, con(antes, 'gala', { esDinero: true }))).toEqual(['Gala cuenta como dinero que entra']);
    expect(cambiosDeDinero(antes, con(antes, 'gala', { esDinero: true })).map(t => t.id)).toEqual(['gala']);
    expect(cambiosDeDinero(antes, con(antes, 'efectivo', { esDinero: false }))).toEqual([]);
    expect(cambiosDeDinero(antes, con(antes, 'gala', { pideReferencia: true }))).toEqual([]);
  });
});

describe.skipIf(!correr)('guardar "Es dinero que entra" en el emulador (reglas del portal)', () => {
  beforeAll(async () => {
    const r = await fetch(`http://${HOST}/emulator/v1/projects/${PROYECTO}:securityRules`, { method: 'PUT', body: JSON.stringify({ rules: { files: [{ name: 'firestore.rules', content: readFileSync(REGLAS!, 'utf8') }] } }) });
    expect(r.ok).toBe(true);
    await fetch(`http://${HOST}/emulator/v1/projects/${PROYECTO}/databases/(default)/documents`, { method: 'DELETE' });
    await sembrar('/users/claude-uid-admin', { rol: 'admin', usuario: 'admin.demo', nombre: 'Admin Demo', activa: true });
    return async () => { fijarTiposPago(base()); await Promise.all(apps.map(a => deleteApp(a))); };
  });
  const leer = async (db: Firestore) => combinarTipos((await getDoc(doc(db, ...DOC_TIPOS_PAGO))).data()?.tipos ?? null);

  it('cambiar SOLO "Es dinero que entra" sí se guarda y queda en Actividad', async () => {
    const db = como('claude-uid-admin');
    const antes = base();
    expect(await guardarTiposPago(db, con(antes, 'transferencia', { esDinero: false }), antes, admin, 'claude_prueba')).toBeNull();
    const guardados = await leer(db);
    expect(guardados.find(t => t.id === 'transferencia')!.esDinero).toBe(false);
    expect(guardados.find(t => t.id === 'tarjeta')!.esDinero).toBe(true);
    const actividad = (await getDocs(collection(db, 'auditoria'))).docs.map(d => String(d.data().descripcion ?? ''));
    expect(actividad.some(t => t.includes('Transferencia ya no cuenta como dinero que entra'))).toBe(true);
    // Lo que suma "Dinero que entró" sigue la regla guardada.
    fijarTiposPago(guardados);
    expect(dineroQueEntro({ efectivo: { monto: 100 }, transferencia: { monto: 50 } })).toBe(100);
    fijarTiposPago(base());
    expect(dineroQueEntro({ efectivo: { monto: 100 }, transferencia: { monto: 50 } })).toBe(150);
  });

  it('Efectivo no se puede quitar de "Es dinero que entra"', async () => {
    const db = como('claude-uid-admin');
    const antes = await leer(db);
    const r = await guardarTiposPago(db, con(con(antes, 'efectivo', { esDinero: false }), 'gala', { esDinero: true }), antes, admin, 'claude_prueba');
    expect(r).toBeNull();
    const guardados = await leer(db);
    expect(guardados.find(t => t.id === 'efectivo')!.esDinero).toBe(true);
    expect((await getDoc(doc(db, ...DOC_TIPOS_PAGO))).data()!.tipos.find((t: TipoPago) => t.id === 'efectivo').esDinero).toBe(true);
    expect(guardados.find(t => t.id === 'gala')!.esDinero).toBe(true);
    // Solo intentar quitarlo a Efectivo: no hay cambios que guardar.
    expect(describirCambiosTipos(guardados, con(guardados, 'efectivo', { esDinero: true }))).toEqual([]);
  });
});
