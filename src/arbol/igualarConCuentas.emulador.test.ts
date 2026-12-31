// Árbol igual a las cuentas, de punta a punta contra el EMULADOR de Firestore
// con las reglas del portal. Nunca la base real: proyecto "claude-prueba-reglas",
// solo 127.0.0.1 y datos inventados "claude_prueba".
//
//   FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 REGLAS_PORTAL=../-mw-joyeria-portal/firestore.rules npx vitest run src/arbol/igualarConCuentas.emulador.test.ts
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { deleteApp, initializeApp } from 'firebase/app';
import { collection, connectFirestoreEmulator, doc, getDoc, getDocs, getFirestore, type Firestore } from 'firebase/firestore';
import type { PerfilUsuario } from '../sesion/perfil';
import type { Miembro } from './modelo';
import { leerMiembros } from './modelo';
import { deshacerIgualado, igualarConRespaldo, COL_RESPALDOS_ARBOL } from './igualarGuardar';
import { diferenciasArbolCuentas, type CuentaParaIgualar } from './igualarConCuentas';
import { guardarPersonas } from '../personas/acciones';

const HOST = process.env.FIRESTORE_EMULATOR_HOST;
const REGLAS = process.env.REGLAS_PORTAL;
const PROYECTO = 'claude-prueba-reglas';
const correr = Boolean(HOST && REGLAS);

const apps: ReturnType<typeof initializeApp>[] = [];
function como(uid: string): Firestore {
  const app = initializeApp({ projectId: PROYECTO, apiKey: 'claude-prueba' }, `claude-igualar-${uid}-${apps.length}`);
  apps.push(app);
  const db = getFirestore(app);
  const [h, p] = HOST!.split(':');
  connectFirestoreEmulator(db, h, Number(p), { mockUserToken: { sub: uid, user_id: uid } as never });
  return db;
}
const valor = (x: unknown): unknown =>
  x === null ? { nullValue: null } : typeof x === 'boolean' ? { booleanValue: x } : typeof x === 'number' ? (Number.isInteger(x) ? { integerValue: String(x) } : { doubleValue: x })
    : typeof x === 'string' ? { stringValue: x } : Array.isArray(x) ? { arrayValue: { values: x.map(valor) } } : { mapValue: { fields: Object.fromEntries(Object.entries(x as object).map(([k, y]) => [k, valor(y)])) } };
const sembrar = async (ruta: string, datos: object) => {
  const res = await fetch(`http://${HOST}/v1/projects/${PROYECTO}/databases/(default)/documents/${ruta}`, { method: 'PATCH', headers: { Authorization: 'Bearer owner', 'Content-Type': 'application/json' }, body: JSON.stringify({ fields: Object.fromEntries(Object.entries(datos).map(([k, y]) => [k, valor(y)])) }) });
  if (!res.ok) throw new Error(await res.text());
};

const ADMIN = { uid: 'claude-uid-admin', usuario: 'admin.demo', nombre: 'Admin Demo', rol: 'admin' } as PerfilUsuario;
const pts = { '2026-12': { p1: 600, p2: 600 } };
const ARBOL: Miembro[] = [
  { id: 'OMI', fullName: 'Omi Demo', leaderId: null, portalPersonaId: 'c-omi', pointsHistory: pts },
  { id: 'LUZ', fullName: 'Luz Demo', leaderId: 'OMI', portalPersonaId: 'c-luz', pointsHistory: pts },
  { id: 'ANA', fullName: 'Ana Demo', leaderId: null, portalPersonaId: 'c-ana', pointsHistory: pts },
  { id: 'BEA', fullName: 'Bea Demo', leaderId: 'LUZ', portalPersonaId: 'c-bea', pointsHistory: pts },
  { id: 'CAR', fullName: 'Car Demo', leaderId: null, portalPersonaId: 'c-car', pointsHistory: pts },
  { id: 'GUS', fullName: 'Gus Demo', leaderId: null, pointsHistory: pts }
];
const CUENTAS: (CuentaParaIgualar & { liderId: string | null })[] = [
  { id: 'c-omi', liderId: null }, { id: 'c-luz', liderId: 'c-omi' }, { id: 'c-ana', liderId: 'c-luz' }, { id: 'c-bea', liderId: 'c-omi' }, { id: 'c-car', liderId: null }
];
const conexiones = () => ({ mw: como(ADMIN.uid) });
const leerArbol = async (db: Firestore) => leerMiembros((await getDoc(doc(db, 'brilloArbol', 'arbol'))).data()!.value);

describe.skipIf(!correr)('árbol igual a las cuentas (emulador, reglas del portal)', () => {
  beforeAll(async () => {
    const res = await fetch(`http://${HOST}/emulator/v1/projects/${PROYECTO}:securityRules`, { method: 'PUT', body: JSON.stringify({ rules: { files: [{ name: 'firestore.rules', content: readFileSync(REGLAS!, 'utf8') }] } }) });
    expect(res.ok).toBe(true);
    await fetch(`http://${HOST}/emulator/v1/projects/${PROYECTO}/databases/(default)/documents`, { method: 'DELETE' });
    await sembrar('users/claude-uid-admin', { rol: 'admin', usuario: 'admin.demo', nombre: 'Admin Demo', activa: true });
    await sembrar('brilloArbol/arbol', { value: JSON.stringify(ARBOL) });
    await sembrar('brilloConfig/plan', { liderPorOmision: 'c-omi' });
    for (const c of CUENTAS) await sembrar(`personas/${c.id}`, { nombre: c.id, apellidos: 'Demo', tipo: 'emprendedora', estado: 'activa', liderId: c.liderId, claude_prueba: true });
    await sembrar('comprasBrillo/vt__claude', { personaId: 'c-ana', normal: 500, souvenir: 0, estado: 'confirmada', claude_prueba: true });
  });
  afterAll(async () => { await Promise.all(apps.map(a => deleteApp(a))); });

  it('igualar SOLO las marcadas, con respaldo y auditoría; puntos y compras idénticos; deshacer regresa el árbol exacto', async () => {
    const db = como(ADMIN.uid);
    const antes = await leerArbol(db);
    const compraAntes = (await getDoc(doc(db, 'comprasBrillo', 'vt__claude'))).data();
    const difs = diferenciasArbolCuentas(antes, CUENTAS, 'c-omi').diferencias.map(d => d.miembro.id).sort();
    expect(difs).toEqual(['ANA', 'BEA', 'CAR']);
    const r = await igualarConRespaldo({ db, miembros: antes, personas: CUENTAS, liderPorOmisionId: 'c-omi', ids: ['ANA', 'CAR'], perfil: ADMIN, equipo: 'claude_prueba', conexiones: conexiones() });
    expect(r.ok, !r.ok ? r.error : '').toBe(true);
    if (!r.ok) return;
    const despues = await leerArbol(db);
    const lider = (l: Miembro[], id: string) => l.find(m => m.id === id)!.leaderId;
    expect([lider(despues, 'ANA'), lider(despues, 'CAR'), lider(despues, 'BEA'), lider(despues, 'GUS')]).toEqual(['LUZ', 'OMI', 'LUZ', null]);
    expect(despues.map(m => [m.id, m.pointsHistory, m.portalPersonaId])).toEqual(antes.map(m => [m.id, m.pointsHistory, m.portalPersonaId]));
    expect((await getDoc(doc(db, 'comprasBrillo', 'vt__claude'))).data()).toEqual(compraAntes);
    // Las cuentas no se tocan.
    expect((await getDoc(doc(db, 'personas', 'c-car'))).data()!.liderId).toBeNull();
    const resp = (await getDoc(doc(db, COL_RESPALDOS_ARBOL, r.respaldoId))).data()!;
    expect(leerMiembros(resp.value)).toEqual(antes);
    expect(resp.movidas.map((m: { id: string }) => m.id)).toEqual(['ANA', 'CAR']);
    const aud = (await getDocs(collection(db, 'auditoria'))).docs.map(d => String(d.data().descripcion ?? ''));
    expect(aud.some(t => t.includes('Árbol igualado con cuentas: 2 movidas'))).toBe(true);

    const u = await deshacerIgualado(db, r.respaldoId, ADMIN, 'claude_prueba', conexiones());
    expect(u).toEqual({ ok: true, regresadas: 2, cuentas: 0 });
    expect(await leerArbol(db)).toEqual(antes);
    expect(await deshacerIgualado(db, r.respaldoId, ADMIN, 'claude_prueba', conexiones())).toEqual({ ok: false, error: 'Ese cambio ya se deshizo.' });
  });

  it('igualar una EDITADA cambia árbol y cuenta (con auditoría por persona); deshacer regresa los dos', async () => {
    const db = como(ADMIN.uid);
    const antes = await leerArbol(db);
    const cuentasAntes = (await getDoc(doc(db, 'personas', 'c-bea'))).data()!.liderId;
    expect(cuentasAntes).toBe('c-omi');
    // BEA: su cuenta dice OMI, Admin elige ANA.
    const r = await igualarConRespaldo({
      db, miembros: antes, personas: CUENTAS, liderPorOmisionId: 'c-omi', ids: ['BEA'], perfil: ADMIN, equipo: 'claude_prueba', conexiones: conexiones(),
      ediciones: new Map([['BEA', 'ANA']]),
      cuentas: [{ personaId: 'c-bea', antes: 'c-omi', despues: 'c-ana', nombre: 'Bea Demo', antesNombre: 'Omi Demo', despuesNombre: 'Ana Demo' }]
    });
    expect(r.ok, !r.ok ? r.error : '').toBe(true);
    if (!r.ok) return;
    expect(r.cuentas).toBe(1);
    expect((await leerArbol(db)).find(m => m.id === 'BEA')!.leaderId).toBe('ANA');
    expect((await getDoc(doc(db, 'personas', 'c-bea'))).data()!.liderId).toBe('c-ana');
    const aud = (await getDocs(collection(db, 'auditoria'))).docs.map(d => String(d.data().descripcion ?? ''));
    expect(aud.some(t => t.includes('Líder cambiada al igualar árbol: Bea Demo: Omi Demo → Ana Demo'))).toBe(true);
    const resp = (await getDoc(doc(db, COL_RESPALDOS_ARBOL, r.respaldoId))).data()!;
    expect(resp.cuentas).toEqual([expect.objectContaining({ personaId: 'c-bea', antes: 'c-omi', despues: 'c-ana' })]);

    const u = await deshacerIgualado(db, r.respaldoId, ADMIN, 'claude_prueba', conexiones());
    expect(u).toEqual({ ok: true, regresadas: 1, cuentas: 1 });
    expect(await leerArbol(db)).toEqual(antes);
    expect((await getDoc(doc(db, 'personas', 'c-bea'))).data()!.liderId).toBe('c-omi');
  });

  it('cambiar la líder en Emprendedoras cambia los dos lados (y sin líder → líder por omisión)', async () => {
    const db = como(ADMIN.uid);
    const err = await guardarPersonas(db, { personas: [{ id: 'c-bea', aplicar: c => ({ ...c, liderId: 'c-ana' }) }], actividad: [{ accion: 'cambiar_lider', descripcion: 'claude_prueba' }] }, ADMIN, 'claude_prueba', { conexiones: conexiones() });
    expect(err).toBeNull();
    expect((await getDoc(doc(db, 'personas', 'c-bea'))).data()!.liderId).toBe('c-ana');
    expect((await leerArbol(db)).find(m => m.id === 'BEA')!.leaderId).toBe('ANA');
    const err2 = await guardarPersonas(db, { personas: [{ id: 'c-bea', aplicar: c => ({ ...c, liderId: null }) }], actividad: [{ accion: 'equipo_quitar', descripcion: 'claude_prueba' }] }, ADMIN, 'claude_prueba', { conexiones: conexiones() });
    expect(err2).toBeNull();
    expect((await leerArbol(db)).find(m => m.id === 'BEA')!.leaderId).toBe('OMI');
    // Un cambio que no toca la líder no reescribe el árbol.
    const arbolAntes = (await getDoc(doc(db, 'brilloArbol', 'arbol'))).data()!.updatedAt;
    await guardarPersonas(db, { personas: [{ id: 'c-bea', aplicar: c => ({ ...c, nombre: 'Bea Demo 2' }) }], actividad: [{ accion: 'editar', descripcion: 'claude_prueba' }] }, ADMIN, 'claude_prueba', { conexiones: conexiones() });
    expect((await getDoc(doc(db, 'brilloArbol', 'arbol'))).data()!.updatedAt).toEqual(arbolAntes);
  });
});
