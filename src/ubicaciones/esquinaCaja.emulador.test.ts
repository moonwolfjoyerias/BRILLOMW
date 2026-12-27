// Esquina de la caja contra el EMULADOR con las reglas del portal. Nunca contra la
// base real: proyecto "claude-prueba-reglas" y solo 127.0.0.1. Datos "claude_prueba".
// Son solo lugares nuevos: la existencia no cambia.
//
//   FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 REGLAS_PORTAL=../-mw-joyeria-portal/firestore.rules npx vitest run src/ubicaciones/esquinaCaja.emulador.test.ts
import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { deleteApp, initializeApp } from 'firebase/app';
import { connectFirestoreEmulator, doc, getDoc, getFirestore, setDoc, type Firestore } from 'firebase/firestore';
import type { PerfilUsuario } from '../sesion/perfil';
import { editarPlano, moverPiezas, ubicacionesDeProducto, leerPlanoCompleto } from './acciones';
import { COL_PLANO, COL_UBICACION, DOC_PLANO, agregarEsquinaCaja, buscarEspacio, idUbicacion, planoInicial, rutaEspacio } from './modelo';
import { iniciarRevision, registrarConteo, terminarMueble } from '../revision/acciones';
import { normalizarRevision } from '../revision/modelo';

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
const COLLAR = { productoId: 'claude_prueba_collar', varianteId: 'u', codigo: 'MWBUS01', nombre: 'Collar Busto Demo', variante: '' };
const ARETES = { productoId: 'claude_prueba_aretes_caja', varianteId: 'u', codigo: 'MWBUS02', nombre: 'Aretes Caja Demo', variante: '' };
// Distribución + piezas por espacio (el conteo vive en brilloPlanoConteo/{mueble}).
const leerPlano = async (db: Firestore) => (await leerPlanoCompleto(db))!;
const lugares = async (db: Firestore, p: { productoId: string; varianteId: string }) => (await getDoc(doc(db, COL_UBICACION, idUbicacion(p.productoId, p.varianteId)))).data()?.lugares ?? {};
const stock = async (db: Firestore, id: string) => (await getDoc(doc(db, 'productos', id))).data()!.variantes[0].stock;

describe.skipIf(!correr)('Esquina de la caja (emulador, reglas del portal)', () => {
  beforeAll(async () => {
    const r = await fetch(`http://${HOST}/emulator/v1/projects/${PROYECTO}:securityRules`, { method: 'PUT', body: JSON.stringify({ rules: { files: [{ name: 'firestore.rules', content: readFileSync(REGLAS!, 'utf8') }] } }) });
    expect(r.ok).toBe(true);
    await fetch(`http://${HOST}/emulator/v1/projects/${PROYECTO}/databases/(default)/documents`, { method: 'DELETE' });
    await sembrar('/users/claude-uid-admin', { rol: 'admin', usuario: 'admin.demo', nombre: 'Admin Demo', activa: true });
    await sembrar('/users/claude-uid-staff', { rol: 'staff', usuario: 'staff.demo', nombre: 'Staff Demo', activa: true });
    for (const p of [COLLAR, ARETES]) await sembrar(`/productos/${p.productoId}`, { nombre: p.nombre, codigo: p.codigo, categoria: 'Collares', material: 'oro-laminado', precioEtiqueta: 650, mostrarEnCatalogo: true, variantes: [{ id: 'u', stock: 6 }], claude_prueba: true });
    await setDoc(doc(como('claude-uid-admin'), COL_PLANO, DOC_PLANO), JSON.parse(JSON.stringify(planoInicial())));
    return async () => { await Promise.all(apps.map(a => deleteApp(a))); };
  });

  let revId = '';

  it('plano ya guardado con piezas en una vitrina y una revisión abierta: Admin agrega la esquina y no se pierde nada', async () => {
    const db = como('claude-uid-staff');
    expect(await moverPiezas(db, { productoId: COLLAR.productoId, varianteId: 'u', de: null, a: 'v1-ch1', cantidad: 2, nombre: COLLAR.nombre }, staff, 'claude_prueba')).toBeNull();
    const rev = await iniciarRevision(db, await leerPlano(db), staff, 'claude_prueba');
    if ('error' in rev) throw new Error(rev.error);
    revId = rev.id;
    const antes = await leerPlano(db);
    const adminDb = como('claude-uid-admin');
    expect(await editarPlano(adminDb, agregarEsquinaCaja, admin, 'claude_prueba', 'se agregaron la Esquina de la caja y la Repisa de bustos')).toBeNull();
    const despues = await leerPlano(adminDb);
    expect(despues.muebles.slice(0, antes.muebles.length)).toEqual(antes.muebles);
    expect(despues.conteo).toEqual(antes.conteo);
    expect(despues.muebles.find(m => m.lugar === 'caja')!.espacios).toHaveLength(9 + 8);
    expect(despues.muebles.find(m => m.lugar === 'bustos')!.espacios).toHaveLength(7);
    expect(await lugares(adminDb, COLLAR)).toEqual({ 'v1-ch1': 2 });
    // Otra vez: no se duplica.
    expect(await editarPlano(adminDb, agregarEsquinaCaja, admin, 'claude_prueba', 'otra vez')).toMatch(/ya están/);
  });

  it('se ubican piezas en Busto 1 y en un compartimento del mueble bajo la caja; "¿Dónde está?" las encuentra', async () => {
    const db = como('claude-uid-staff');
    expect(await moverPiezas(db, { productoId: COLLAR.productoId, varianteId: 'u', de: 'v1-ch1', a: 'bustos-b1', cantidad: 1, nombre: COLLAR.nombre }, staff, 'claude_prueba')).toBeNull();
    expect(await moverPiezas(db, { productoId: ARETES.productoId, varianteId: 'u', de: null, a: 'caja-u2i', cantidad: 3, nombre: ARETES.nombre }, staff, 'claude_prueba')).toBeNull();
    const plano = await leerPlano(db);
    const donde = async (id: string) => (await ubicacionesDeProducto(db, id)).flatMap(u => Object.entries(u.lugares).map(([e, n]) => { const x = buscarEspacio(plano, e)!; return `${rutaEspacio(x.mueble, x.espacio)}: ${n}`; })).sort();
    expect(await donde(COLLAR.productoId)).toEqual(['Repisa de bustos › Busto 1: 1', 'Vitrina 1 › Charola 1: 1']);
    expect(await donde(ARETES.productoId)).toEqual(['Esquina de la caja › Mueble bajo la caja › Repisa 2 izq: 3']);
    expect([plano.conteo['bustos-b1'], plano.conteo['caja-u2i']]).toEqual([1, 3]);
    expect([await stock(db, COLLAR.productoId), await stock(db, ARETES.productoId)]).toEqual([6, 6]);
  });

  it('se cuenta en la revisión que ya estaba abierta; cada mueble tiene su propio "Terminar"', async () => {
    const db = como('claude-uid-staff');
    const plano = await leerPlano(db);
    const bustos = plano.muebles.find(m => m.lugar === 'bustos')!;
    const esquina = plano.muebles.find(m => m.lugar === 'caja')!;
    for (let i = 0; i < 2; i++) expect((await registrarConteo(db, revId, COLLAR, 'bustos-b3', { sumar: 1 }, bustos.id, staff)).error).toBeNull();
    expect((await registrarConteo(db, revId, ARETES, 'caja-u2i', { fijar: 3 }, esquina.id, staff)).error).toBeNull();
    // Se termina la repisa: la esquina sigue abierta.
    expect(await terminarMueble(db, revId, bustos, staff, 'claude_prueba')).toBeNull();
    const leer = async () => normalizarRevision(revId, (await getDoc(doc(db, 'brilloRevisionesInventario', revId))).data()!)!;
    expect((await leer()).muebles[bustos.id]?.estado).toBe('terminada');
    expect((await leer()).muebles[esquina.id]?.estado).not.toBe('terminada');
    // Solo Busto 3 se contó uno por uno: se reemplaza ese; Busto 1 (no contado) y la vitrina no se tocan.
    expect(await lugares(db, COLLAR)).toEqual({ 'v1-ch1': 1, 'bustos-b1': 1, 'bustos-b3': 2 });
    expect(await terminarMueble(db, revId, esquina, staff, 'claude_prueba')).toBeNull();
    expect((await leer()).muebles[esquina.id]?.estado).toBe('terminada');
    expect(await lugares(db, ARETES)).toEqual({ 'caja-u2i': 3 });
    expect(await stock(db, COLLAR.productoId)).toBe(6);
  });
});
