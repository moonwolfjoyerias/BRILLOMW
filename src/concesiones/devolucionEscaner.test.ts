// "Regresó piezas": escanear para marcar y "Ya se regresaron al inventario".
// Lo puro siempre corre; lo del EMULADOR de Firestore (proyecto propio
// "claude-prueba-reglas", nunca la base real) solo con
//   FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 REGLAS_PORTAL=<reglas con devolucionValida>
// Datos inventados "claude_prueba".
import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { deleteApp, initializeApp } from 'firebase/app';
import { collection, connectFirestoreEmulator, doc, getDoc, getDocs, getFirestore, type Firestore } from 'firebase/firestore';
import { coincidenciasPorCodigo, normalizarProducto } from '../pagina/producto';
import type { PerfilUsuario } from '../sesion/perfil';
import { calcularTotales, lineaDeProducto, type ClienteVenta } from '../venta/carrito';
import { registrarVenta } from '../venta/registrarVenta';
import { devolverPiezasConcesion } from './devolucion';
import { normalizarConcesion } from './acciones';
import { marcarPorEscaneo } from './modelo';

// ------------------------------------------------------------ escáner (puro)

const anilloCrudo = { nombre: 'Anillo Prueba', codigo: 'ANIX-CLAUDE', material: 'oro-laminado', precioEtiqueta: 600, descuento: 0, mostrarEnCatalogo: true,
  variantes: [{ id: 'v7', talla: '7', stock: 5, codigo: 'ANIX-CLAUDE-7' }, { id: 'v8', talla: '8', stock: 5, codigo: 'ANIX-CLAUDE-8' }], claude_prueba: true };
const cadenaCrudo = { nombre: 'Cadena Prueba', codigo: 'CAD-CLAUDE', codigosExtra: ['CAD-VIEJO-1'], material: 'oro-laminado', precioEtiqueta: 400, descuento: 0, mostrarEnCatalogo: true, variantes: [{ id: 'vd', color: 'Dorado', stock: 5 }], claude_prueba: true };
const aretesCrudo = { nombre: 'Aretes Prueba', codigo: 'ARE-CLAUDE', material: 'oro-laminado', precioEtiqueta: 300, descuento: 0, mostrarEnCatalogo: true, variantes: [{ id: 'va', color: 'Dorado', stock: 5 }], claude_prueba: true };
const productos = [normalizarProducto('claude-prueba-anillo', anilloCrudo), normalizarProducto('claude-prueba-cadena', cadenaCrudo), normalizarProducto('claude-prueba-aretes', aretesCrudo)];
// Concesión: anillo 7, anillo 8, cadena, cadena.
const piezas = [{ id: 'claude-prueba-anillo' }, { id: 'claude-prueba-anillo' }, { id: 'claude-prueba-cadena' }, { id: 'claude-prueba-cadena' }];
const conocidas = [{ varianteId: 'v7' }, { varianteId: 'v8' }, { varianteId: 'vd' }, { varianteId: 'vd' }];
const escanear = (codigo: string, devueltas = new Set<number>(), marcadas = new Set<number>()) =>
  marcarPorEscaneo(piezas, conocidas, coincidenciasPorCodigo(productos, codigo).map(x => ({ productoId: x.producto.id, varianteId: x.varianteId })), devueltas, marcadas);

describe('escanear piezas que regresan', () => {
  it('marca la pieza del código, con la variante correcta', () => {
    expect(escanear('ANIX-CLAUDE-8')).toEqual({ tipo: 'marcada', indice: 1, varianteId: 'v8' });
    expect(escanear('anix-claude-7')).toEqual({ tipo: 'marcada', indice: 0, varianteId: 'v7' });
    // Código del producto (sin variante): la primera libre de ese producto.
    expect(escanear('ANIX-CLAUDE')).toEqual({ tipo: 'marcada', indice: 0, varianteId: null });
    // Código extra (codigosExtra) también sirve.
    expect(escanear('CAD-VIEJO-1')).toMatchObject({ tipo: 'marcada', indice: 2 });
  });

  it('repetidas: marca la siguiente libre; cuando ya están todas, lo dice', () => {
    expect(escanear('CAD-CLAUDE', new Set(), new Set([2]))).toMatchObject({ tipo: 'marcada', indice: 3 });
    expect(escanear('CAD-CLAUDE', new Set(), new Set([2, 3]))).toEqual({ tipo: 'todas_marcadas' });
    // La talla 8 ya marcada: escanear otra talla 8 no marca la 7.
    expect(escanear('ANIX-CLAUDE-8', new Set(), new Set([1]))).toEqual({ tipo: 'todas_marcadas' });
    // Las ya devueltas no cuentan.
    expect(escanear('CAD-CLAUDE', new Set([2]), new Set([3]))).toEqual({ tipo: 'todas_marcadas' });
  });

  it('no está en esta concesión', () => {
    expect(escanear('ARE-CLAUDE')).toEqual({ tipo: 'no_esta' });
    expect(escanear('NO-EXISTE-CLAUDE')).toEqual({ tipo: 'no_esta' });
  });

  it('pieza sin variante conocida: el código de la variante la decide', () => {
    expect(marcarPorEscaneo(piezas, [null, null, null, null], [{ productoId: 'claude-prueba-anillo', varianteId: 'v8' }], new Set(), new Set()))
      .toEqual({ tipo: 'marcada', indice: 0, varianteId: 'v8' });
  });
});

// ------------------------------------------------------------ "ya en inventario" (emulador)

const HOST = process.env.FIRESTORE_EMULATOR_HOST;
const REGLAS = process.env.REGLAS_PORTAL;
const PROYECTO = 'claude-prueba-reglas';
const correr = Boolean(HOST && REGLAS);
const HOY = '2026-12-22';
const CAJA = 'caja1';

const apps: ReturnType<typeof initializeApp>[] = [];
function como(uid: string): Firestore {
  const app = initializeApp({ projectId: PROYECTO, apiKey: 'claude-prueba' }, `claude-esc-${uid}-${apps.length}`);
  apps.push(app);
  const db = getFirestore(app);
  const [h, p] = HOST!.split(':');
  connectFirestoreEmulator(db, h, Number(p), { mockUserToken: { sub: uid, user_id: uid } as never });
  return db;
}
const valor = (v: unknown): unknown =>
  v === null ? { nullValue: null } : typeof v === 'boolean' ? { booleanValue: v } : typeof v === 'number' ? (Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v })
    : typeof v === 'string' ? { stringValue: v } : Array.isArray(v) ? { arrayValue: { values: v.map(valor) } } : { mapValue: { fields: Object.fromEntries(Object.entries(v as object).map(([k, x]) => [k, valor(x)])) } };
async function sembrar(ruta: string, datos: object) {
  const r = await fetch(`http://${HOST}/v1/projects/${PROYECTO}/databases/(default)/documents${ruta}`, {
    method: 'PATCH', headers: { Authorization: 'Bearer owner', 'Content-Type': 'application/json' },
    body: JSON.stringify({ fields: Object.fromEntries(Object.entries(datos).map(([k, v]) => [k, valor(v)])) })
  });
  if (!r.ok) throw new Error(`${ruta}: ${await r.text()}`);
}
const perfil = (rol: 'admin' | 'encargado'): PerfilUsuario => ({ uid: `claude-uid-${rol}`, usuario: `${rol}.demo`, nombre: `${rol} Demo`, rol }) as PerfilUsuario;
const ANA: ClienteVenta = { tipo: 'emprendedora', personaId: 'claude-prueba-ana', nombre: 'Ana Demo', membresia: 'MW-DEMO-1' };
const stock = async (db: Firestore, id: string, v: string) => ((await getDoc(doc(db, 'productos', id))).data()!.variantes as { id: string; stock: number }[]).find(x => x.id === v)!.stock;

describe.skipIf(!correr)('"Ya se regresaron al inventario" en el emulador (reglas del portal + devolucionValida)', () => {
  let id = '';
  beforeAll(async () => {
    const r = await fetch(`http://${HOST}/emulator/v1/projects/${PROYECTO}:securityRules`, { method: 'PUT', body: JSON.stringify({ rules: { files: [{ name: 'firestore.rules', content: readFileSync(REGLAS!, 'utf8') }] } }) });
    expect(r.ok).toBe(true);
    await fetch(`http://${HOST}/emulator/v1/projects/${PROYECTO}/databases/(default)/documents`, { method: 'DELETE' });
    for (const rol of ['admin', 'encargado'] as const) await sembrar(`/users/claude-uid-${rol}`, { rol, usuario: `${rol}.demo`, nombre: `${rol} Demo`, activa: true });
    await sembrar('/productos/claude-prueba-anillo', anilloCrudo);
    await sembrar(`/brilloTurnosCaja/${HOY}_${CAJA}`, { fecha: HOY, caja: CAJA, estado: 'abierta', fondoInicial: 0, abiertaPor: { uid: 'claude-uid-admin', nombre: 'admin Demo', rol: 'admin' }, abiertaEn: `${HOY}T15:00:00.000Z`, numVentas: 0, movimientos: [], cierre: null });
    const pa = normalizarProducto('claude-prueba-anillo', anilloCrudo);
    const carrito = [lineaDeProducto(pa, 'v7'), lineaDeProducto(pa, 'v8')].map(l => ({ ...l, cantidad: 1 }));
    const total = calcularTotales(carrito, ANA).total;
    const v = await registrarVenta(como('claude-uid-admin'), { caja: CAJA, fechaDia: HOY, cliente: ANA, carrito, pagos: [{ metodo: 'concesion', monto: total, referencia: null }], recibido: total, cambio: 0, perfil: perfil('admin'), equipo: 'claude_prueba' });
    expect(v.ok, !v.ok ? v.error : '').toBe(true);
    if (v.ok) id = v.venta.concesion!.id;
    return async () => { await Promise.all(apps.map(a => deleteApp(a))); };
  });

  it('baja deuda y saldo igual, pero NO toca existencias ni anota movimiento; queda yaEnInventario en la devolución y en Actividad', async () => {
    const enc = como('claude-uid-encargado');
    const v8 = await stock(enc, 'claude-prueba-anillo', 'v8');
    const movsAntes = (await getDocs(collection(enc, 'brilloMovimientosStock'))).size;
    const r = await devolverPiezasConcesion(enc, { concesionId: id, elegidas: [{ indice: 1, varianteId: 'v8' }], yaEnInventario: true, perfil: perfil('encargado'), equipo: 'claude_prueba' });
    expect(r, !r.ok ? r.error : '').toMatchObject({ ok: true, monto: 600, estado: 'abierta' });
    const c = normalizarConcesion(id, (await getDoc(doc(enc, 'concesiones', id))).data()!);
    expect([c.total, c.saldo]).toEqual([600, 600]);
    expect(c.devoluciones![0]).toMatchObject({ yaEnInventario: true, monto: 600 });
    expect(await stock(enc, 'claude-prueba-anillo', 'v8')).toBe(v8); // existencias iguales
    expect((await getDocs(collection(enc, 'brilloMovimientosStock'))).size).toBe(movsAntes); // sin movimiento
    const act = (await getDocs(collection(como('claude-uid-admin'), 'auditoria'))).docs.map(d => d.data()).filter(a => a.accion === 'devolucion_concesion');
    expect(act.at(-1)!.descripcion).toMatch(/ya estaban en el inventario.*no se sumaron existencias/);
  });

  it('sin la casilla, sigue sumando existencias como antes', async () => {
    const admin = como('claude-uid-admin');
    const v7 = await stock(admin, 'claude-prueba-anillo', 'v7');
    const r = await devolverPiezasConcesion(admin, { concesionId: id, elegidas: [{ indice: 0, varianteId: 'v7' }], perfil: perfil('admin'), equipo: 'claude_prueba' });
    expect(r, !r.ok ? r.error : '').toMatchObject({ ok: true, estado: 'devuelta' });
    expect(await stock(admin, 'claude-prueba-anillo', 'v7')).toBe(v7 + 1);
  });
});
