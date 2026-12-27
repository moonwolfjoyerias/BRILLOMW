// "Terminar" un mueble sin borrar lo que no se contó, contra el EMULADOR con las reglas del
// portal. Nunca contra la base real: proyecto "claude-prueba-reglas" y solo 127.0.0.1. Datos "claude_prueba".
//
//   FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 REGLAS_PORTAL=../-mw-joyeria-portal/firestore.rules npx vitest run src/revision/terminar.emulador.test.ts
import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { deleteApp, initializeApp } from 'firebase/app';
import { collection, connectFirestoreEmulator, doc, getDoc, getDocs, getFirestore, setDoc, type Firestore } from 'firebase/firestore';
import type { PerfilUsuario } from '../sesion/perfil';
import { leerPlanoCompleto } from '../ubicaciones/acciones';
import { COL_PLANO, COL_UBICACION, DOC_PLANO, idUbicacion, planoInicial, type Mueble } from '../ubicaciones/modelo';
import { iniciarRevision, registrarConteo, regresarUbicaciones, terminarMueble, vistaPreviaRegresar, vistaPreviaTerminar } from './acciones';
import { espacioTodo } from './modelo';
import { COL_RESPALDO_UBICACIONES } from './terminar';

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
const staff = { uid: 'claude-uid-staff', usuario: 'staff.demo', nombre: 'Staff Demo', rol: 'staff' } as PerfilUsuario;
const N = 20; // 20 productos × 10 piezas = 200 ubicadas en la Vitrina 1
const prod = (i: number) => `claude_prueba_t${i}`;
const pieza = (i: number) => ({ productoId: prod(i), varianteId: 'u', codigo: `MWT${i}`, nombre: `Pieza Demo ${i}`, variante: '' });
const lugares = async (db: Firestore, i: number) => (await getDoc(doc(db, COL_UBICACION, idUbicacion(prod(i), 'u')))).data()?.lugares ?? {};
async function ubicadasEn(db: Firestore, m: Mueble) {
  const ids = new Set(m.espacios.map(e => e.id));
  let n = 0;
  for (const d of (await getDocs(collection(db, COL_UBICACION))).docs) for (const [e, x] of Object.entries((d.data().lugares ?? {}) as Record<string, number>)) if (ids.has(e)) n += x;
  return n;
}

describe.skipIf(!correr)('Terminar no borra la vitrina (emulador, reglas del portal)', () => {
  let v1: Mueble;
  let revId = '';
  let antesCh1 = 0;
  beforeAll(async () => {
    const r = await fetch(`http://${HOST}/emulator/v1/projects/${PROYECTO}:securityRules`, { method: 'PUT', body: JSON.stringify({ rules: { files: [{ name: 'firestore.rules', content: readFileSync(REGLAS!, 'utf8') }] } }) });
    expect(r.ok).toBe(true);
    await fetch(`http://${HOST}/emulator/v1/projects/${PROYECTO}/databases/(default)/documents`, { method: 'DELETE' });
    await sembrar('/users/claude-uid-admin', { rol: 'admin', usuario: 'admin.demo', nombre: 'Admin Demo', activa: true });
    await sembrar('/users/claude-uid-staff', { rol: 'staff', usuario: 'staff.demo', nombre: 'Staff Demo', activa: true });
    const plano = planoInicial();
    v1 = plano.muebles[0];
    const charolas = v1.espacios.filter(e => e.tipo === 'charola').map(e => e.id);
    const conteo: Record<string, number> = {};
    for (let i = 0; i < N; i++) {
      // 10 piezas de cada producto: 6 en una charola y 4 en otra.
      const a = charolas[i % charolas.length], b = charolas[(i + 1) % charolas.length];
      await sembrar(`/productos/${prod(i)}`, { nombre: `Pieza Demo ${i}`, codigo: `MWT${i}`, categoria: 'Anillos', precioEtiqueta: 500, variantes: [{ id: 'u', stock: 10 }], claude_prueba: true });
      await sembrar(`/${COL_UBICACION}/${idUbicacion(prod(i), 'u')}`, { productoId: prod(i), varianteId: 'u', lugares: { [a]: 6, [b]: 4 }, espacios: [a, b] });
      conteo[a] = (conteo[a] ?? 0) + 6; conteo[b] = (conteo[b] ?? 0) + 4;
    }
    await setDoc(doc(como('claude-uid-admin'), COL_PLANO, DOC_PLANO), JSON.parse(JSON.stringify({ ...plano, conteo })));
    return async () => { await Promise.all(apps.map(a => deleteApp(a))); };
  });

  it('200 ubicadas + revisión contada solo en "Todo el mueble": Terminar NO borra nada', async () => {
    const db = como('claude-uid-staff');
    expect(await ubicadasEn(db, v1)).toBe(200);
    const rev = await iniciarRevision(db, (await leerPlanoCompleto(db))!, staff, 'claude_prueba');
    if ('error' in rev) throw new Error(rev.error);
    revId = rev.id;
    for (let i = 0; i < N; i++) expect((await registrarConteo(db, revId, pieza(i), espacioTodo(v1.id), { fijar: 10 }, v1.id, staff)).error).toBeNull();
    const vista = await vistaPreviaTerminar(db, revId, v1);
    expect(vista).toMatchObject({ soloTodoElMueble: true, quitar: 0 });
    expect(await terminarMueble(db, revId, v1, staff, 'claude_prueba')).toBeNull();
    expect(await ubicadasEn(db, v1)).toBe(200);
    expect(suma((await leerPlanoCompleto(db))!.conteo)).toBe(200);
    // Sin cambios de ubicación no hace falta respaldo.
    expect((await getDocs(collection(db, COL_RESPALDO_UBICACIONES))).size).toBe(0);
  });

  it('contado por charola: solo esa charola se reemplaza; antes pide confirmar lo que se quitaría', async () => {
    const db = como('claude-uid-staff');
    const ch = v1.espacios.find(e => e.tipo === 'charola')!.id; // Charola 1
    const antesCh = (await leerPlanoCompleto(db))!.conteo[ch];
    antesCh1 = antesCh;
    expect(antesCh).toBeGreaterThan(2);
    // En la charola 1 solo se encontraron 2 de la pieza 0.
    expect((await registrarConteo(db, revId, pieza(0), ch, { fijar: 2 }, v1.id, staff)).error).toBeNull();
    const vista = await vistaPreviaTerminar(db, revId, v1);
    if (typeof vista === 'string') throw new Error(vista);
    expect(vista.espacios).toEqual([ch]);
    expect(vista.quitar).toBe(antesCh - 2);
    expect(vista.porEspacio).toEqual({ [ch]: antesCh - 2 });
    expect(await terminarMueble(db, revId, v1, staff, 'claude_prueba')).toBeNull();
    expect((await leerPlanoCompleto(db))!.conteo[ch]).toBe(2);
    expect(await ubicadasEn(db, v1)).toBe(200 - (antesCh - 2));
    // Las demás charolas, igual que antes.
    const otra = (await lugares(db, 5));
    expect(Object.values(otra).reduce((s: number, n) => s + (n as number), 0)).toBe(10);
    // Respaldo de cómo estaba la charola 1.
    const resp = (await getDocs(collection(db, COL_RESPALDO_UBICACIONES))).docs.map(d => d.data());
    expect(resp).toHaveLength(1);
    expect(resp[0]).toMatchObject({ revId, muebleId: v1.id, espacios: [ch], por: 'Staff Demo' });
    expect(resp[0].piezas.reduce((s: number, p: { lugares: Record<string, number> }) => s + (p.lugares[ch] ?? 0), 0)).toBe(antesCh);
  });

  it('"Regresar ubicaciones": vista previa y solo Admin; deja la charola como estaba', async () => {
    const staffDb = como('claude-uid-staff');
    expect(await regresarUbicaciones(staffDb, revId, v1, staff, 'claude_prueba')).toMatch(/Solo Administración/);
    const db = como('claude-uid-admin');
    const ch = v1.espacios.find(e => e.tipo === 'charola')!.id;
    const vista = await vistaPreviaRegresar(db, revId, v1);
    if (!vista || typeof vista === 'string') throw new Error(String(vista));
    expect(vista.espacios).toEqual([{ id: ch, nombre: 'Charola 1', ahora: 2, antes: antesCh1 }]);
    expect(await regresarUbicaciones(db, revId, v1, admin, 'claude_prueba')).toBeNull();
    expect(await ubicadasEn(db, v1)).toBe(200);
    expect((await leerPlanoCompleto(db))!.conteo[ch]).toBe(antesCh1);
    expect(await lugares(db, 0)).toMatchObject({ [ch]: 6 });
    const resp = (await getDocs(collection(db, COL_RESPALDO_UBICACIONES))).docs.map(d => d.data());
    expect(resp[0].regresadoPor).toBe('Admin Demo');
  });
});
const suma = (c: Record<string, number>) => Object.values(c).reduce((s, n) => s + n, 0);
