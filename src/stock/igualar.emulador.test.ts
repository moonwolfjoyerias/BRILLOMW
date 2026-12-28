// Igualar existencia a lo contado contra el EMULADOR con las reglas del portal (más la regla propuesta
// para brilloCortesInventario). Nunca contra la base real: proyecto "claude-prueba-reglas" y solo 127.0.0.1.
// Datos "claude_prueba".
//
//   FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 REGLAS_PORTAL=<reglas con brilloCortesInventario> npx vitest run src/stock/igualar.emulador.test.ts
import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { initializeApp } from 'firebase/app';
import { collection, connectFirestoreEmulator, doc, getDoc, getDocs, getFirestore, query, where, type Firestore } from 'firebase/firestore';
import type { PerfilUsuario } from '../sesion/perfil';
import { calcularIgualar } from './igualar';
import { aplicarCorte, crearCorte, deshacerCorte, leerDeMasPendientes, leerMovimientosDesde, leerUbicaciones } from './igualarAcciones';
import { moverStock } from './acciones';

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
const corteMs = Date.parse('2026-12-28T06:00:00Z');
const PRODUCTOS = [
  { id: 'claude_prueba_sube', nombre: 'Anillo Sube claude_prueba', stock: 1 },
  { id: 'claude_prueba_baja', nombre: 'Arete Baja claude_prueba', stock: 5 },
  { id: 'claude_prueba_igual', nombre: 'Dije Igual claude_prueba', stock: 2 },
  { id: 'claude_prueba_pedido', nombre: 'Collar Pedido claude_prueba', stock: 3 }
];
const UBIC: [string, string, Record<string, number>][] = [
  ['claude_prueba_sube', 'u', { 'v1-ch1': 3 }],
  ['claude_prueba_baja', 'u', { 'v2-ch1': 2 }],
  ['claude_prueba_igual', 'u', { 'v3-ch1': 2 }],
  ['claude_prueba_pedido', 'u', { 'v3-ch2': 1 }],
  ['claude_prueba_sube', 'nueva__8', { 'v1-ch1': 1 }]
];
const stock = async (db: Firestore, id: string) => Number((await getDoc(doc(db, 'productos', id))).data()!.variantes[0].stock);
/** Las ubicaciones tal cual las guarda el servidor (con updateTime): deben quedar idénticas byte por byte. */
async function fotoUbicaciones(): Promise<string> {
  const r = await fetch(`http://${HOST}/v1/projects/${PROYECTO}/databases/(default)/documents/brilloUbicacionPiezas?pageSize=300`, { headers: { Authorization: 'Bearer owner' } });
  return await r.text();
}

describe.skipIf(!correr)('Igualar existencia a lo contado (emulador)', () => {
  let db: Firestore;
  let antesUbic = '';
  beforeAll(async () => {
    const r = await fetch(`http://${HOST}/emulator/v1/projects/${PROYECTO}:securityRules`, { method: 'PUT', body: JSON.stringify({ rules: { files: [{ name: 'firestore.rules', content: readFileSync(REGLAS!, 'utf8') }] } }) });
    expect(r.ok).toBe(true);
    await fetch(`http://${HOST}/emulator/v1/projects/${PROYECTO}/databases/(default)/documents`, { method: 'DELETE' });
    await sembrar('/users/claude-uid-admin', { rol: 'admin', usuario: 'admin.demo', nombre: 'Admin Demo', activa: true });
    await sembrar('/users/claude-uid-staff', { rol: 'staff', usuario: 'staff.demo', nombre: 'Staff Demo', activa: true });
    for (const p of PRODUCTOS) await sembrar(`/productos/${p.id}`, { nombre: p.nombre, codigo: p.id.toUpperCase(), categoria: 'Anillos', precioEtiqueta: 100, disponible: p.stock > 0, variantes: [{ id: 'u', stock: p.stock }], claude_prueba: true });
    for (const [p, v, l] of UBIC) await sembrar(`/brilloUbicacionPiezas/${p}__${v}`, { productoId: p, varianteId: v, lugares: l, espacios: Object.keys(l) });
    // Venta después del corte (−1 de "sube") y una de antes (no cuenta).
    await sembrar('/brilloMovimientosStock/claude-mov-1', { productoId: 'claude_prueba_sube', varianteId: 'u', tipo: 'venta', cantidad: -1, fecha: new Date(corteMs + 3600000).toISOString(), por: 'Bea Demo' });
    await sembrar('/brilloMovimientosStock/claude-mov-0', { productoId: 'claude_prueba_baja', varianteId: 'u', tipo: 'venta', cantidad: -1, fecha: new Date(corteMs - 3600000).toISOString(), por: 'Bea Demo' });
    // Ubicada de más pendiente de un producto que existe, y una talla por revisar (no se toca).
    await sembrar('/brilloUbicadasDeMas/claude-dm-1', { productoId: 'claude_prueba_sube', varianteId: 'u', nombre: 'Anillo Sube claude_prueba', cantidad: 1, espacioId: 'v1-ch1', lugar: 'Vitrina 1 › Charola 1', por: 'Bea Demo', en: '2026-12-27T20:00:00Z', estado: 'pendiente' });
    await sembrar('/brilloUbicadasDeMas/claude-dm-2', { productoId: 'claude_prueba_sube', varianteId: 'nueva__8', nombre: 'Anillo Sube claude_prueba', cantidad: 1, espacioId: 'v1-ch1', lugar: 'Vitrina 1 › Charola 1', por: 'Bea Demo', en: '2026-12-27T20:00:00Z', estado: 'pendiente', tallaNueva: { texto: '8', por: 'Bea Demo', en: '2026-12-27T20:00:00Z' } });
    db = como('claude-uid-admin');
    antesUbic = await fotoUbicaciones();
  });

  async function vistaPrevia() {
    const productos = (await getDocs(collection(db, 'productos'))).docs.map(d => ({ id: d.id, ...(d.data() as { nombre: string; codigo: string; precioEtiqueta: number; variantes: { id: string; stock: number }[] }) }));
    return calcularIgualar({ productos: productos as never, ubicaciones: await leerUbicaciones(db), movimientos: await leerMovimientosDesde(db, corteMs), pedidos: new Map([['claude_prueba_pedido__u', 1]]), deMas: await leerDeMasPendientes(db) });
  }

  it('Staff no puede; Admin aplica: sube, baja, igual, venta después del corte y pedido sin entregar', async () => {
    const r = await vistaPrevia();
    expect(r.filas.map(f => [f.productoId, f.nueva, f.delta])).toEqual([
      ['claude_prueba_baja', 2, -3], ['claude_prueba_pedido', 1, -2], ['claude_prueba_igual', 2, 0], ['claude_prueba_sube', 2, 1]
    ].sort((a, b) => PRODUCTOS.find(p => p.id === a[0])!.nombre.localeCompare(PRODUCTOS.find(p => p.id === b[0])!.nombre)));
    expect(await crearCorte(como('claude-uid-staff'), { corteMs, filas: r.filas, totales: r.totales, espaciosApartados: [] }, staff)).toEqual({ error: 'Solo Administración iguala la existencia.' });
    // Una venta entre la vista previa y Aplicar: se respeta (delta, no número fijo).
    expect(await moverStock(db, { productoId: 'claude_prueba_baja', varianteId: 'u', tipo: 'ajuste', cambio: { sumar: -1 }, motivo: 'Corrección de captura' }, admin, 'claude_prueba')).toBeNull();
    const c = await crearCorte(db, { corteMs, filas: r.filas, totales: r.totales, espaciosApartados: [] }, admin);
    if ('error' in c) throw new Error(c.error);
    const avance: number[] = [];
    const x = await aplicarCorte(db, c.corte.id, admin, 'claude_prueba', h => avance.push(h));
    expect(x).toEqual({ error: null, aplicadas: 3, fallidas: [] });
    expect(avance.at(-1)).toBe(3); // 3 productos con cambio (el igual no se toca)
    expect([await stock(db, 'claude_prueba_sube'), await stock(db, 'claude_prueba_baja'), await stock(db, 'claude_prueba_igual'), await stock(db, 'claude_prueba_pedido')]).toEqual([2, 1, 2, 1]);
    expect((await getDoc(doc(db, 'productos', 'claude_prueba_baja'))).data()!.disponible).toBe(true);
    const movs = (await getDocs(query(collection(db, 'brilloMovimientosStock'), where('tipo', '==', 'ajuste_conteo')))).docs.map(d => d.data());
    expect(movs).toHaveLength(3);
    expect(movs.every(m => String(m.motivo).startsWith('Conteo físico'))).toBe(true);
    // Ubicadas de más: la del producto se cierra por conteo (sin tocar existencia); la talla por revisar no.
    expect((await getDoc(doc(db, 'brilloUbicadasDeMas', 'claude-dm-1'))).data()!.estado).toBe('cerrada_por_conteo');
    expect((await getDoc(doc(db, 'brilloUbicadasDeMas', 'claude-dm-2'))).data()!.estado).toBe('pendiente');
    const aud = (await getDocs(collection(db, 'auditoria'))).docs.map(d => d.data()).find(a => a.accion === 'igualar_existencia');
    expect(aud).toMatchObject({ authUid: 'claude-uid-admin' });
    // Foto del corte con antes/después por variante.
    const parte = (await getDoc(doc(db, 'brilloCortesInventario', c.corte.id, 'partes', '000'))).data()!.filas;
    expect(parte.find((f: { productoId: string }) => f.productoId === 'claude_prueba_baja')).toMatchObject({ antes: 5, nueva: 2, delta: -3, aplicada: true, antesReal: 4, despuesReal: 1 });
  });

  it('doble Aplicar no duplica; Continuar tras un corte de internet no aplica dos veces', async () => {
    const r = await vistaPrevia();
    expect(await crearCorte(db, { corteMs, filas: r.filas, totales: r.totales, espaciosApartados: [] }, admin)).toMatchObject({ error: expect.stringContaining('ya se aplicó') });
    // Simula que se cortó antes de terminar: el corte quedó "aplicando" con todas las variantes ya marcadas.
    await sembrar('/brilloCortesInventario/CORTE-' + corteMs + '?updateMask.fieldPaths=estado', { estado: 'aplicando' });
    const x = await aplicarCorte(db, 'CORTE-' + corteMs, admin, 'claude_prueba');
    expect(x).toEqual({ error: null, aplicadas: 0, fallidas: [] });
    expect([await stock(db, 'claude_prueba_sube'), await stock(db, 'claude_prueba_baja')]).toEqual([2, 1]);
  });

  it('Deshacer regresa con el delta inverso (respeta una venta posterior)', async () => {
    expect(await moverStock(db, { productoId: 'claude_prueba_sube', varianteId: 'u', tipo: 'ajuste', cambio: { sumar: -1 }, motivo: 'Corrección de captura' }, admin, 'claude_prueba')).toBeNull();
    expect((await deshacerCorte(como('claude-uid-staff'), 'CORTE-' + corteMs, staff, 'claude_prueba')).error).toBe('Solo Administración iguala la existencia.');
    const x = await deshacerCorte(db, 'CORTE-' + corteMs, admin, 'claude_prueba');
    expect(x.error).toBeNull();
    // sube: 1 → 2 al aplicar, venta → 1, deshacer −1 → 0. baja: 4 → 1, deshacer +3 → 4. pedido (el pedido sin entregar no se suma): 3 → 1 → 3.
    expect([await stock(db, 'claude_prueba_sube'), await stock(db, 'claude_prueba_baja'), await stock(db, 'claude_prueba_igual'), await stock(db, 'claude_prueba_pedido')]).toEqual([0, 4, 2, 3]);
    expect((await getDoc(doc(db, 'brilloCortesInventario', 'CORTE-' + corteMs))).data()!.estado).toBe('deshecho');
    expect((await getDoc(doc(db, 'brilloUbicadasDeMas', 'claude-dm-1'))).data()!.estado).toBe('pendiente');
  });

  it('REGLA DE ORO: brilloUbicacionPiezas idéntico byte por byte', async () => {
    expect(await fotoUbicaciones()).toBe(antesUbic);
  });
});
