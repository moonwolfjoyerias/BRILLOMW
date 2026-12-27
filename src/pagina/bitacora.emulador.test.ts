// Bitácora con registros mezclados contra el EMULADOR (reglas del portal). Nunca contra la
// base real: proyecto "claude-prueba-reglas" y solo 127.0.0.1. Datos "claude_prueba".
//
//   FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 REGLAS_PORTAL=../-mw-joyeria-portal/firestore.rules npx vitest run src/pagina/bitacora.emulador.test.ts
import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { initializeApp } from 'firebase/app';
import { Timestamp, collection, connectFirestoreEmulator, getDocs, getFirestore, limit, orderBy, query, setDoc, doc, type Firestore } from 'firebase/firestore';
import { leerBitacora } from './useBitacora';
import { nuevoRegistroActividad } from './actividad';
import type { PerfilUsuario } from '../sesion/perfil';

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

const admin = { uid: 'claude-uid-admin', usuario: 'admin.demo', nombre: 'Admin Demo', rol: 'admin' } as PerfilUsuario;

describe.skipIf(!correr)('Bitácora: orden real con fechas mezcladas (emulador)', () => {
  let db: Firestore;
  beforeAll(async () => {
    const r = await fetch(`http://${HOST}/emulator/v1/projects/${PROYECTO}:securityRules`, { method: 'PUT', body: JSON.stringify({ rules: { files: [{ name: 'firestore.rules', content: readFileSync(REGLAS!, 'utf8') }] } }) });
    expect(r.ok).toBe(true);
    await fetch(`http://${HOST}/emulator/v1/projects/${PROYECTO}/databases/(default)/documents`, { method: 'DELETE' });
    await sembrar('/users/claude-uid-admin', { rol: 'admin', usuario: 'admin.demo', nombre: 'Admin Demo', activa: true });
    db = como('claude-uid-admin');
    // Registros viejos con `fecha` de distinto tipo (como los que hay en la base), escritos como dueño del emulador.
    const dueno = (await import('firebase/firestore')).getFirestore(initializeApp({ projectId: PROYECTO, apiKey: 'claude-prueba' }, 'claude-dueno'));
    const [h, p] = HOST!.split(':');
    connectFirestoreEmulator(dueno, h, Number(p), { mockUserToken: 'owner' as never });
    for (let i = 0; i < 5; i++) await setDoc(doc(dueno, 'auditoria', `claude-viejo-texto-${i}`), { usuarioNombre: 'Bea Demo', rol: 'staff', modulo: 'catalogo', descripcion: `claude_prueba ${i}`, fecha: `2026-12-1${i}T10:00:00.000Z` });
    for (let i = 0; i < 5; i++) await setDoc(doc(dueno, 'auditoria', `claude-ts-${i}`), { usuarioNombre: 'Cris Demo', rol: 'staff', modulo: 'inventario', descripcion: `Vitrina 4 · ${i}`, fecha: Timestamp.fromDate(new Date(`2026-12-2${i}T10:00:00Z`)) });
    // Nuevos de BRILLO (con fechaMs), escritos con las reglas del portal.
    for (let i = 0; i < 3; i++) {
      const r = nuevoRegistroActividad(admin, 'inventario', 'ubicar_piezas', `claude_prueba hoy ${i}`, 'PC', new Date(`2026-12-28T0${i}:00:00Z`));
      await setDoc(doc(db, 'auditoria', r.id), r);
    }
  });

  it('antes: ordenar solo por `fecha` pone primero textos viejos (12–14 dic) y no salen los Timestamp de después', async () => {
    const s = await getDocs(query(collection(db, 'auditoria'), orderBy('fecha', 'desc'), limit(5)));
    const ids = s.docs.map(d => d.id);
    expect(ids.some(i => i.startsWith('claude-ts-'))).toBe(false);
    expect(ids.filter(i => i.startsWith('claude-viejo-texto-')).length).toBeGreaterThan(0);
  });

  it('ahora: lo más reciente de verdad primero, sin repetir', async () => {
    const r = await leerBitacora(db, 13);
    expect(r).toHaveLength(13);
    expect(r.slice(0, 3).every(x => x.descripcion.startsWith('claude_prueba hoy'))).toBe(true);
    expect(r.map(x => x.ms)).toEqual([...r.map(x => x.ms)].sort((a, b) => b - a));
    expect(r[3].id).toBe('claude-ts-4');
    expect(r.at(-1)!.id).toBe('claude-viejo-texto-0');
    expect(new Set(r.map(x => x.id)).size).toBe(13);
  });
});
