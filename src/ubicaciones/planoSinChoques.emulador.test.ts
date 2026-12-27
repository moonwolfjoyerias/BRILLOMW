// Plano sin choques contra el EMULADOR con las reglas del portal: 13 aparatos
// moviendo piezas en muebles distintos y Administración editando la
// distribución AL MISMO TIEMPO → 0 errores y totales exactos; migración del
// conteo viejo sin perder piezas. Nunca contra la base real: proyecto
// "claude-prueba-reglas" y solo 127.0.0.1. Datos "claude_prueba".
//
//   FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 REGLAS_PORTAL=../-mw-joyeria-portal/firestore.rules npx vitest run src/ubicaciones/planoSinChoques.emulador.test.ts
import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { deleteApp, initializeApp } from 'firebase/app';
import { connectFirestoreEmulator, collection, doc, getDoc, getDocs, getFirestore, setDoc, type Firestore } from 'firebase/firestore';
import type { PerfilUsuario } from '../sesion/perfil';
import { editarPlano, leerPlanoCompleto, moverPiezas, repartirConteoPlano, vistaPreviaReparto } from './acciones';
import { COL_PLANO, COL_UBICACION, DOC_PLANO, agregarEsquinaCaja, idUbicacion, planoInicial, type Plano } from './modelo';
import { COL_CONTEO } from './conteo';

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
const staff = (i: number) => ({ uid: `claude-uid-staff${i}`, usuario: `staff${i}.demo`, nombre: `Staff Demo ${i}`, rol: 'staff' }) as PerfilUsuario;
const N = 13;
const prod = (i: number) => `claude_prueba_pieza_${i}`;
const suma = (c: Record<string, number>) => Object.values(c).reduce((s, n) => s + n, 0);
const planoDoc = async (db: Firestore) => (await getDoc(doc(db, COL_PLANO, DOC_PLANO))).data()!;
/** Lo que dicen las ubicaciones de cada pieza (la verdad de dónde está cada una). */
async function porUbicaciones(db: Firestore): Promise<Record<string, number>> {
  const t: Record<string, number> = {};
  for (const d of (await getDocs(collection(db, COL_UBICACION))).docs) for (const [e, n] of Object.entries((d.data().lugares ?? {}) as Record<string, number>)) t[e] = (t[e] ?? 0) + n;
  return Object.fromEntries(Object.entries(t).filter(([, n]) => n > 0));
}

describe.skipIf(!correr)('Plano sin choques (emulador, reglas del portal)', () => {
  let plano: Plano;
  beforeAll(async () => {
    const r = await fetch(`http://${HOST}/emulator/v1/projects/${PROYECTO}:securityRules`, { method: 'PUT', body: JSON.stringify({ rules: { files: [{ name: 'firestore.rules', content: readFileSync(REGLAS!, 'utf8') }] } }) });
    expect(r.ok).toBe(true);
    await fetch(`http://${HOST}/emulator/v1/projects/${PROYECTO}/databases/(default)/documents`, { method: 'DELETE' });
    await sembrar('/users/claude-uid-admin', { rol: 'admin', usuario: 'admin.demo', nombre: 'Admin Demo', activa: true });
    for (let i = 0; i < N; i++) {
      await sembrar(`/users/claude-uid-staff${i}`, { rol: 'staff', usuario: `staff${i}.demo`, nombre: `Staff Demo ${i}`, activa: true });
      await sembrar(`/productos/${prod(i)}`, { nombre: `Pieza Demo ${i}`, codigo: `MWCHQ${i}`, categoria: 'Anillos', precioEtiqueta: 500, variantes: [{ id: 'u', stock: 20 }], claude_prueba: true });
    }
    // Plano en el formato VIEJO: 13 muebles y el conteo de piezas dentro del plano.
    plano = agregarEsquinaCaja(planoInicial()) as Plano;
    expect(plano.muebles).toHaveLength(N);
    const conteo: Record<string, number> = {};
    for (let i = 0; i < N; i++) {
      const e = plano.muebles[i].espacios[0].id;
      conteo[e] = 2;
      await sembrar(`/${COL_UBICACION}/${idUbicacion(prod(i), 'u')}`, { productoId: prod(i), varianteId: 'u', lugares: { [e]: 2 }, espacios: [e] });
    }
    await setDoc(doc(como('claude-uid-admin'), COL_PLANO, DOC_PLANO), JSON.parse(JSON.stringify({ ...plano, conteo })));
    return async () => { await Promise.all(apps.map(a => deleteApp(a))); };
  });

  it('plano viejo: se lee su conteo tal cual y mover ya no reescribe el plano', async () => {
    const db = como('claude-uid-staff0');
    const p = (await leerPlanoCompleto(db))!;
    expect(suma(p.conteo)).toBe(2 * N);
    expect(p.conteoViejo).toBeDefined();
    const antes = (await planoDoc(db)).actualizadoEn;
    const [e0, e1] = plano.muebles[0].espacios.map(e => e.id);
    expect(await moverPiezas(db, { productoId: prod(0), varianteId: 'u', de: e0, a: e1, cantidad: 1, nombre: 'Pieza Demo 0' }, staff(0), 'claude_prueba')).toBeNull();
    expect((await planoDoc(db)).actualizadoEn).toBe(antes);
    const q = (await leerPlanoCompleto(db))!;
    expect([q.conteo[e0], q.conteo[e1]]).toEqual([1, 1]);
    expect(q.conteo).toEqual(await porUbicaciones(db));
  });

  it('13 aparatos × 10 movimientos en muebles distintos + Admin editando la distribución 10 veces, al mismo tiempo: 0 errores', async () => {
    const dbs = Array.from({ length: N }, (_, i) => como(`claude-uid-staff${i}`));
    const adminDb = como('claude-uid-admin');
    const trabajo = dbs.map(async (db, i) => {
      const [a, b, c] = plano.muebles[i].espacios.map(e => e.id);
      const errores: (string | null)[] = [];
      errores.push(await moverPiezas(db, { productoId: prod(i), varianteId: 'u', de: null, a: b, cantidad: 3, nombre: `Pieza Demo ${i}` }, staff(i), 'claude_prueba'));
      errores.push(await moverPiezas(db, { productoId: prod(i), varianteId: 'u', de: b, a: c, cantidad: 2, nombre: `Pieza Demo ${i}` }, staff(i), 'claude_prueba'));
      errores.push(await moverPiezas(db, { productoId: prod(i), varianteId: 'u', de: a, a: c, cantidad: 1, nombre: `Pieza Demo ${i}` }, staff(i), 'claude_prueba'));
      for (let k = 0; k < 7; k++) errores.push(await moverPiezas(db, { productoId: prod(i), varianteId: 'u', de: k % 2 ? b : c, a: k % 2 ? c : b, cantidad: 1, nombre: `Pieza Demo ${i}` }, staff(i), 'claude_prueba'));
      return errores;
    });
    const edicion = (async () => {
      const r: (string | null)[] = [];
      for (let k = 0; k < 10; k++) r.push(await editarPlano(adminDb, p => ({ ...p, muebles: p.muebles.map(m => (m.id === 'v10' ? { ...m, nombre: `Vitrina 10 · prueba ${k}` } : m)) }), admin, 'claude_prueba', `renombrar ${k}`));
      return r;
    })();
    const [todos, ediciones] = await Promise.all([Promise.all(trabajo), edicion]);
    expect(todos.flat().filter(e => e !== null)).toEqual([]);
    expect(ediciones).toEqual(Array(10).fill(null));
    const p = (await leerPlanoCompleto(adminDb))!;
    expect(p.muebles.find(m => m.id === 'v10')!.nombre).toBe('Vitrina 10 · prueba 9');
    // Totales exactos: las 26 de antes + 3 colocadas por aparato; cada espacio igual a sus ubicaciones.
    expect(suma(p.conteo)).toBe(2 * N + 3 * N);
    expect(p.conteo).toEqual(await porUbicaciones(adminDb));
    // Cada aparato solo escribió el documento de su mueble.
    expect((await getDocs(collection(adminDb, COL_CONTEO))).docs.map(d => d.id).sort()).toEqual(plano.muebles.map(m => m.id).sort());
  }, 120_000);

  it('migración: vista previa antes = después; Staff no puede; Admin reparte sin perder piezas', async () => {
    const adminDb = como('claude-uid-admin');
    const antes = (await leerPlanoCompleto(adminDb))!;
    const vista = await vistaPreviaReparto(adminDb);
    if (typeof vista === 'string') throw new Error(vista);
    expect(vista.antes).toBe(suma(antes.conteo));
    expect(vista.despues).toBe(vista.antes);
    expect(await repartirConteoPlano(como('claude-uid-staff1'), staff(1), 'claude_prueba')).toMatch(/Solo Administración/);
    expect((await planoDoc(adminDb)).conteoRepartido).toBeUndefined();
    expect(await repartirConteoPlano(adminDb, admin, 'claude_prueba')).toBeNull();
    const d = await planoDoc(adminDb);
    expect(d.conteoRepartido).toBe(true);
    expect(d.conteo).toEqual({});
    expect(suma(d.conteoAntesDeRepartir)).toBe(2 * N); // respaldo del conteo viejo
    const despues = (await leerPlanoCompleto(adminDb))!;
    expect(despues.conteo).toEqual(antes.conteo);
    expect(despues.conteoViejo).toBeUndefined();
    expect(despues.muebles).toEqual(antes.muebles);
    expect(await repartirConteoPlano(adminDb, admin, 'claude_prueba')).toMatch(/ya están en su lugar/);
  }, 60_000);

  it('ya repartido: otra ronda de 13 aparatos + Admin, 0 errores y totales exactos', async () => {
    const adminDb = como('claude-uid-admin');
    const r = await Promise.all([
      ...Array.from({ length: N }, (_, i) => {
        const [, b, c] = plano.muebles[i].espacios.map(e => e.id);
        return moverPiezas(como(`claude-uid-staff${i}`), { productoId: prod(i), varianteId: 'u', de: c, a: b, cantidad: 1, nombre: `Pieza Demo ${i}` }, staff(i), 'claude_prueba');
      }),
      editarPlano(adminDb, p => ({ ...p, muebles: p.muebles.map(m => (m.id === 'v10' ? { ...m, nombre: 'Vitrina 10' } : m)) }), admin, 'claude_prueba', 'nombre de vuelta')
    ]);
    expect(r.filter(e => e !== null)).toEqual([]);
    const p = (await leerPlanoCompleto(adminDb))!;
    expect(suma(p.conteo)).toBe(5 * N);
    expect(p.conteo).toEqual(await porUbicaciones(adminDb));
    expect((await planoDoc(adminDb)).conteo).toEqual({});
  });
});
