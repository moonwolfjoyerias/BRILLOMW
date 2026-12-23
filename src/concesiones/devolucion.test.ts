// "Regresó piezas" en Concesiones. Lo puro siempre corre; lo del EMULADOR de
// Firestore (proyecto propio "claude-prueba-reglas", nunca la base real) solo con
//   FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 REGLAS_PORTAL=<reglas con devolucionValida>
// (ver la regla propuesta en el PR). Datos inventados "claude_prueba".
import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { deleteApp, initializeApp } from 'firebase/app';
import { collection, connectFirestoreEmulator, doc, getDoc, getDocs, getFirestore, type Firestore } from 'firebase/firestore';
import { normalizarProducto } from '../pagina/producto';
import type { PerfilUsuario } from '../sesion/perfil';
import { calcularTotales, lineaDeProducto, type ClienteVenta } from '../venta/carrito';
import { registrarVenta } from '../venta/registrarVenta';
import { calcularCorte } from '../caja/corte';
import { calcularReporte } from '../documentos/reportes';
import { diaTienda } from '../compras/puntos';
import { registrarAbono } from './acciones';
import { devolverPiezasConcesion, leerConcesionesConDevoluciones, prepararDevolucion } from './devolucion';
import { conDevolucion, devolucionesEnPeriodo, factorConcesion, MENSAJE_SALDO_NEGATIVO, problemaDevolucion, valorDevuelto, variantesDePiezas } from './modelo';
import { normalizarConcesion } from './acciones';

const HOST = process.env.FIRESTORE_EMULATOR_HOST;
const REGLAS = process.env.REGLAS_PORTAL;
const PROYECTO = 'claude-prueba-reglas';
const correr = Boolean(HOST && REGLAS);
const HOY = '2026-12-22';
const CAJA = 'caja1';
const DINERO = ['efectivo', 'tarjeta', 'transferencia'];

// ------------------------------------------------------------ puro

describe('cálculos de "Regresó piezas"', () => {
  it('saca la variante de las líneas de la venta (por lugar o por producto); si no se sabe, null', () => {
    const piezas = [{ id: 'p1' }, { id: 'p1' }, { id: 'p2' }];
    const lineas = [
      { productoId: 'p1', varianteId: 'v7', variante: 'Talla 7', cantidad: 1, esServicio: false },
      { productoId: 'p1', varianteId: 'v8', variante: 'Talla 8', cantidad: 1, esServicio: false },
      { productoId: 'p2', varianteId: 'vd', variante: 'Dorado', cantidad: 1, esServicio: false }
    ];
    expect(variantesDePiezas(piezas, lineas).map(v => v?.varianteId)).toEqual(['v7', 'v8', 'vd']);
    // Sin cuadrar por lugar: p2 tiene una sola variante (se sabe); p1 tiene dos (hay que elegir).
    expect(variantesDePiezas([{ id: 'p2' }, { id: 'p1' }], lineas).map(v => v?.varianteId ?? null)).toEqual(['vd', null]);
    expect(variantesDePiezas([{ id: 'p9' }], lineas)).toEqual([null]);
  });

  it('valor: precio si todo fue concesión; proporcional si fue mixta', () => {
    const piezas = [{ precio: 600 }, { precio: 400 }];
    expect(factorConcesion(piezas, 1000)).toBe(1);
    const f = factorConcesion(piezas, 500); // pagó 500 en efectivo, 500 a concesión
    expect(f).toBe(0.5);
    expect(valorDevuelto(600, f)).toBe(300);
    expect(valorDevuelto(333.33, factorConcesion([{ precio: 1000 }], 700))).toBe(233.33);
  });

  it('baja total y saldo; queda pagada (si abonó) o devuelta (si no); no deja saldo negativo', () => {
    const c = { total: 1000, pagado: 0, saldo: 1000, estado: 'abierta' as const, devoluciones: [] };
    const dev = (monto: number) => ({ piezas: [], monto, por: 'Admin Demo', fecha: '2026-12-22T18:00:00.000Z' });
    expect(conDevolucion(c, dev(400))).toMatchObject({ total: 600, saldo: 600, estado: 'abierta' });
    expect(conDevolucion(c, dev(1000))).toMatchObject({ total: 0, saldo: 0, estado: 'devuelta' });
    const abonada = { ...c, pagado: 600, saldo: 400 };
    expect(conDevolucion(abonada, dev(400))).toMatchObject({ total: 600, saldo: 0, estado: 'pagada' });
    expect(problemaDevolucion(abonada, 500, 1)).toBe(MENSAJE_SALDO_NEGATIVO);
    expect(problemaDevolucion(abonada, 400, 1)).toBeNull();
    expect(problemaDevolucion(abonada, 0, 0)).toBe('Elige al menos una pieza que regresó.');
  });

  it('Reportes: lo devuelto en el periodo resta del total vendido y de las piezas (no del dinero que entró)', () => {
    const cs = [{ devoluciones: [{ piezas: [{}, {}] as never, monto: 450, por: 'x', fecha: '2026-12-10T18:00:00.000Z' }, { piezas: [{}] as never, monto: 99, por: 'x', fecha: '2026-11-02T18:00:00.000Z' }] }];
    const d = devolucionesEnPeriodo(cs, '2026-12-01', '2026-12-31', diaTienda);
    expect(d).toEqual({ monto: 450, piezas: 2, devoluciones: 1 });
    const venta = { estado: 'completada', totales: { total: 1000, piezas: 3 }, pagos: [{ metodo: 'concesion', monto: 1000 }], lineas: [], caja: 'caja1', cliente: { tipo: 'emprendedora', nombre: 'Ana Demo' } } as never;
    const r = calcularReporte([venta], [], d);
    expect([r.totalBruto, r.total, r.piezas, r.dineroEntro]).toEqual([1000, 550, 1, 0]);
  });
});

// ------------------------------------------------------------ emulador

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

const perfil = (rol: 'admin' | 'encargado' | 'staff'): PerfilUsuario => ({ uid: `claude-uid-${rol}`, usuario: `${rol}.demo`, nombre: `${rol} Demo`, rol }) as PerfilUsuario;
const ANA: ClienteVenta = { tipo: 'emprendedora', personaId: 'claude-prueba-ana', nombre: 'Ana Demo', membresia: 'MW-DEMO-1' };
const anillo = { nombre: 'Anillo Prueba', material: 'oro-laminado', precioEtiqueta: 600, descuento: 0, mostrarEnCatalogo: true, variantes: [{ id: 'v7', talla: '7', stock: 5 }, { id: 'v8', talla: '8', stock: 5 }], claude_prueba: true };
const cadena = { nombre: 'Cadena Prueba', material: 'oro-laminado', precioEtiqueta: 400, descuento: 0, mostrarEnCatalogo: true, variantes: [{ id: 'vd', color: 'Dorado', stock: 5 }], claude_prueba: true };
const stock = async (db: Firestore, id: string, v: string) => ((await getDoc(doc(db, 'productos', id))).data()!.variantes as { id: string; stock: number }[]).find(x => x.id === v)!.stock;

describe.skipIf(!correr)('"Regresó piezas" en el emulador (reglas del portal + devolucionValida)', () => {
  let toda = ''; let mixta = ''; let folioToda = '';
  beforeAll(async () => {
    const r = await fetch(`http://${HOST}/emulator/v1/projects/${PROYECTO}:securityRules`, { method: 'PUT', body: JSON.stringify({ rules: { files: [{ name: 'firestore.rules', content: readFileSync(REGLAS!, 'utf8') }] } }) });
    expect(r.ok).toBe(true);
    await fetch(`http://${HOST}/emulator/v1/projects/${PROYECTO}/databases/(default)/documents`, { method: 'DELETE' });
    for (const rol of ['admin', 'encargado', 'staff'] as const) await sembrar(`/users/claude-uid-${rol}`, { rol, usuario: `${rol}.demo`, nombre: `${rol} Demo`, activa: true });
    await sembrar('/productos/claude-prueba-anillo', anillo);
    await sembrar('/productos/claude-prueba-cadena', cadena);
    await sembrar(`/brilloTurnosCaja/${HOY}_${CAJA}`, { fecha: HOY, caja: CAJA, estado: 'abierta', fondoInicial: 500, abiertaPor: { uid: 'claude-uid-admin', nombre: 'admin Demo', rol: 'admin' }, abiertaEn: `${HOY}T15:00:00.000Z`, numVentas: 0, movimientos: [], cierre: null });
    const admin = como('claude-uid-admin');
    const pa = normalizarProducto('claude-prueba-anillo', anillo);
    const pc = normalizarProducto('claude-prueba-cadena', cadena);
    // Venta toda en concesión: anillo talla 7, anillo talla 8 y una cadena ($1,600).
    const carrito1 = [lineaDeProducto(pa, 'v7'), lineaDeProducto(pa, 'v8'), lineaDeProducto(pc, 'vd')].map(l => ({ ...l, cantidad: 1 }));
    const t1 = calcularTotales(carrito1, ANA).total;
    const v1 = await registrarVenta(admin, { caja: CAJA, fechaDia: HOY, cliente: ANA, carrito: carrito1, pagos: [{ metodo: 'concesion', monto: t1, referencia: null }], recibido: t1, cambio: 0, perfil: perfil('admin'), equipo: 'claude_prueba' });
    expect(v1.ok, !v1.ok ? v1.error : '').toBe(true);
    if (!v1.ok) return;
    toda = v1.venta.concesion!.id; folioToda = v1.venta.folio;
    // Venta mixta: 2 cadenas ($800): $400 en efectivo y $400 a concesión.
    const carrito2 = [{ ...lineaDeProducto(pc, 'vd'), cantidad: 2 }];
    const t2 = calcularTotales(carrito2, ANA).total;
    const v2 = await registrarVenta(admin, { caja: CAJA, fechaDia: HOY, cliente: ANA, carrito: carrito2, pagos: [{ metodo: 'efectivo', monto: t2 / 2, referencia: null }, { metodo: 'concesion', monto: t2 / 2, referencia: null }], recibido: t2, cambio: 0, perfil: perfil('admin'), equipo: 'claude_prueba' });
    expect(v2.ok, !v2.ok ? v2.error : '').toBe(true);
    if (!v2.ok) return;
    mixta = v2.venta.concesion!.id;
    return async () => { await Promise.all(apps.map(a => deleteApp(a))); };
  });
  const leer = async (db: Firestore, id: string) => normalizarConcesion(id, (await getDoc(doc(db, 'concesiones', id))).data()!);

  it('devolver ALGUNAS (Encargado): baja total y saldo, regresan las existencias, movimiento y Actividad; el corte no cambia', async () => {
    const enc = como('claude-uid-encargado');
    const c = await leer(enc, toda);
    const datos = await prepararDevolucion(enc, c);
    expect(datos.factor).toBe(1);
    expect(datos.variantes.map(v => v?.varianteId)).toEqual(['v7', 'v8', 'vd']);
    const turnoAntes = (await getDoc(doc(enc, 'brilloTurnosCaja', `${HOY}_${CAJA}`))).data()!;
    const v8 = await stock(enc, 'claude-prueba-anillo', 'v8');
    const r = await devolverPiezasConcesion(enc, { concesionId: toda, elegidas: [{ indice: 1, varianteId: 'v8' }], motivo: 'No le quedó', perfil: perfil('encargado'), equipo: 'claude_prueba' });
    expect(r, !r.ok ? r.error : '').toMatchObject({ ok: true, monto: 600, estado: 'abierta' });
    const despues = await leer(enc, toda);
    expect([despues.total, despues.saldo, despues.estado, despues.devoluciones!.length]).toEqual([1000, 1000, 'abierta', 1]);
    expect(despues.devoluciones![0]).toMatchObject({ monto: 600, motivo: 'No le quedó', piezas: [{ indice: 1, productoId: 'claude-prueba-anillo', varianteId: 'v8', valor: 600 }] });
    expect(await stock(enc, 'claude-prueba-anillo', 'v8')).toBe(v8 + 1);
    const movs = (await getDocs(collection(enc, 'brilloMovimientosStock'))).docs.map(d => d.data()).filter(m => m.tipo === 'devolucion_concesion');
    expect(movs).toHaveLength(1);
    expect(movs[0]).toMatchObject({ productoId: 'claude-prueba-anillo', varianteId: 'v8', cantidad: 1, referencia: folioToda });
    const act = (await getDocs(collection(como('claude-uid-admin'), 'auditoria'))).docs.map(d => d.data()).filter(a => a.accion === 'devolucion_concesion');
    expect(act).toHaveLength(1);
    // No entra ni sale dinero: el turno (corte) queda igual y no hay compra de Plan MW nueva.
    const turnoDespues = (await getDoc(doc(enc, 'brilloTurnosCaja', `${HOY}_${CAJA}`))).data()!;
    expect(turnoDespues).toEqual(turnoAntes);
    const ventas = (await getDocs(collection(como('claude-uid-admin'), 'brilloVentas'))).docs.map(d => d.data() as never);
    const corte = calcularCorte({ fondoInicial: turnoDespues.fondoInicial, movimientos: [], abonosConcesion: turnoDespues.abonosConcesion }, ventas);
    const corteAntes = calcularCorte({ fondoInicial: turnoAntes.fondoInicial, movimientos: [], abonosConcesion: turnoAntes.abonosConcesion }, ventas);
    expect(corte).toEqual(corteAntes);
    expect((await getDocs(collection(como('claude-uid-admin'), 'comprasBrillo'))).docs.filter(d => d.id.includes('dev'))).toHaveLength(0);
    // Ya devuelta: no se puede otra vez.
    expect(await devolverPiezasConcesion(enc, { concesionId: toda, elegidas: [{ indice: 1, varianteId: 'v8' }], perfil: perfil('encargado'), equipo: 'claude_prueba' })).toMatchObject({ ok: false });
  });

  it('devolver TODAS las que faltan sin abonos: queda "devuelta"', async () => {
    const admin = como('claude-uid-admin');
    const r = await devolverPiezasConcesion(admin, { concesionId: toda, elegidas: [{ indice: 0, varianteId: 'v7' }, { indice: 2, varianteId: 'vd' }], perfil: perfil('admin'), equipo: 'claude_prueba' });
    expect(r, !r.ok ? r.error : '').toMatchObject({ ok: true, monto: 1000, estado: 'devuelta' });
    const c = await leer(admin, toda);
    expect([c.total, c.saldo, c.estado, c.devoluciones!.length]).toEqual([0, 0, 'devuelta', 2]);
    // Reportes: lo devuelto resta del total vendido.
    const hoyReal = diaTienda(new Date().toISOString()); // la devolución lleva la fecha real de hoy
    const d = devolucionesEnPeriodo(await leerConcesionesConDevoluciones(admin), hoyReal, hoyReal, diaTienda);
    expect(d).toEqual({ monto: 1600, piezas: 3, devoluciones: 2 });
  });

  it('venta mixta: cada pieza baja proporcional; si ya abonó de más, no deja', async () => {
    const admin = como('claude-uid-admin');
    const c = await leer(admin, mixta);
    expect((await prepararDevolucion(admin, c)).factor).toBe(0.5);
    // Abona $300 de los $400: quedan $100. Regresar una cadena bajaría $200 → no deja.
    const ab = await registrarAbono(como('claude-uid-staff'), { concesionId: mixta, monto: 300, metodo: 'efectivo', caja: CAJA, fechaDia: HOY, perfil: perfil('staff'), equipo: 'claude_prueba', metodosDinero: DINERO, pideReferencia: () => false });
    expect(ab.ok, !ab.ok ? ab.error : '').toBe(true);
    const stockAntes = await stock(admin, 'claude-prueba-cadena', 'vd');
    expect(await devolverPiezasConcesion(admin, { concesionId: mixta, elegidas: [{ indice: 0, varianteId: 'vd' }], perfil: perfil('admin'), equipo: 'claude_prueba' })).toEqual({ ok: false, error: MENSAJE_SALDO_NEGATIVO });
    expect(await stock(admin, 'claude-prueba-cadena', 'vd')).toBe(stockAntes); // nada cambió
    expect((await leer(admin, mixta)).saldo).toBe(100);
  });

  it('Staff no puede registrar devoluciones (ni la app ni la regla)', async () => {
    const staff = como('claude-uid-staff');
    expect(await devolverPiezasConcesion(staff, { concesionId: mixta, elegidas: [{ indice: 0, varianteId: 'vd' }], perfil: perfil('staff'), equipo: 'claude_prueba' })).toMatchObject({ ok: false });
  });
});
