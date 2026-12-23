// Apartados cobrados en caja, de punta a punta contra el EMULADOR de Firestore
// con las reglas del portal. Nunca la base real: proyecto "claude-prueba-reglas",
// solo 127.0.0.1 y datos inventados "claude_prueba".
//
//   FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 REGLAS_PORTAL=../-mw-joyeria-portal/firestore.rules npx vitest run src/apartados/cobroEnCaja.emulador.test.ts
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { deleteApp, initializeApp } from 'firebase/app';
import { collection, connectFirestoreEmulator, doc, getDoc, getDocs, getFirestore, query, where, type Firestore } from 'firebase/firestore';
import type { PerfilUsuario } from '../sesion/perfil';
import { normalizarProducto } from '../pagina/producto';
import { lineaDeProducto, type ClienteVenta, type LineaCarrito, type PagoRegistrado } from '../venta/carrito';
import { registrarVenta, type VentaRegistrada } from '../venta/registrarVenta';
import { cancelarVenta } from '../venta/accionesVenta';
import { calcularCorte } from '../caja/corte';
import { dineroQueEntro } from '../pagos/tipos';
import { fijarGlobalLocal } from '../venta/saldoCuentaEstado';
import { COL_VENTANAS, ejecutarAccion } from './acciones';
import { normalizarVentana, type Ventana } from './modelo';
import { conDeposito, depositosDelCarrito, lineaDeApartado, mandadosACaja, METODO_DEPOSITO, totalDepositoAplicado } from './cobroEnCaja';

const HOST = process.env.FIRESTORE_EMULATOR_HOST;
const REGLAS = process.env.REGLAS_PORTAL;
const PROYECTO = 'claude-prueba-reglas';
const correr = Boolean(HOST && REGLAS);
const HOY = '2026-12-23';
const CAJA = 'caja1';

const apps: ReturnType<typeof initializeApp>[] = [];
function como(uid: string): Firestore {
  const app = initializeApp({ projectId: PROYECTO, apiKey: 'claude-prueba' }, `claude-apcaja-${uid}-${apps.length}`);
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

const ENC = { uid: 'claude-uid-enc', usuario: 'enc.demo', nombre: 'Encargado Demo', rol: 'encargado' } as PerfilUsuario;
const ADMIN = { uid: 'claude-uid-admin', usuario: 'admin.demo', nombre: 'Admin Demo', rol: 'admin' } as PerfilUsuario;
const ANA: ClienteVenta = { tipo: 'emprendedora', personaId: 'claude_prueba_ana', nombre: 'Ana Demo', membresia: 'MW-DEMO-1' };
const LUPE: ClienteVenta = { tipo: 'emprendedora', personaId: 'claude_prueba_lupe', nombre: 'Lupe Demo', membresia: 'MW-DEMO-2' };
const pieza = (id: string, nombre: string, total: number) => ({
  id, productoId: 'claude_prueba_p1', varianteId: 'v1', producto: nombre, variante: 'Dorado', colorOro: 'Dorado', material: 'oro-laminado',
  precio: total, total, pagos: [], saldo: total, estado: 'activa', fechaSolicitud: '2026-12-20T17:00:00.000Z'
});
const ventana = (_id: string, usuarioId: string, usuarioNombre: string, piezas: object[], deposito: number) => ({
  usuarioId, usuarioNombre, telefono: '4440000000', categoria: 'normal', fechaInicio: '2026-12-20T17:00:00.000Z', fechaVencimiento: '2026-12-27T17:00:00.000Z',
  metodoDeposito: deposito ? 'transferencia' : null, referenciaDeposito: null, estado: 'activa', resolucionDeposito: null,
  depositoPiso: deposito, depositoExcedente: 0, depositoApartadoDisponible: deposito, apartados: piezas, auditoria: [], claude_prueba: true
});
const leerVentana = async (db: Firestore, id: string) => { const s = await getDoc(doc(db, COL_VENTANAS, id)); return normalizarVentana(s.id, s.data()!); };
const cobrar = (db: Firestore, cliente: ClienteVenta, carrito: LineaCarrito[], pagos: PagoRegistrado[], seLlevaApartados = true, perfil = ENC) =>
  registrarVenta(db, { caja: CAJA, fechaDia: HOY, cliente, carrito, pagos, recibido: pagos.reduce((s, p) => s + p.monto, 0), cambio: 0, perfil, equipo: 'claude_prueba', seLlevaApartados });
const efectivo = (monto: number): PagoRegistrado => ({ metodo: 'efectivo', monto, referencia: null });
const compras = async (db: Firestore, personaId: string) => (await getDocs(query(collection(db, 'comprasBrillo'), where('personaId', '==', personaId)))).docs.map(d => ({ id: d.id, ...d.data() } as { id: string; monto?: number; normal?: number }));

describe.skipIf(!correr)('apartados cobrados en caja (emulador, reglas del portal)', () => {
  const ventas: VentaRegistrada[] = [];
  beforeAll(async () => {
    const res = await fetch(`http://${HOST}/emulator/v1/projects/${PROYECTO}:securityRules`, { method: 'PUT', body: JSON.stringify({ rules: { files: [{ name: 'firestore.rules', content: readFileSync(REGLAS!, 'utf8') }] } }) });
    expect(res.ok).toBe(true);
    await fetch(`http://${HOST}/emulator/v1/projects/${PROYECTO}/databases/(default)/documents`, { method: 'DELETE' });
    await sembrar('users/claude-uid-enc', { rol: 'encargado', usuario: 'enc.demo', nombre: 'Encargado Demo', activa: true });
    await sembrar('users/claude-uid-admin', { rol: 'admin', usuario: 'admin.demo', nombre: 'Admin Demo', activa: true });
    await sembrar('productos/claude_prueba_p1', { nombre: 'Anillo Demo', material: 'oro-laminado', precioEtiqueta: 1000, descuento: 0, mostrarEnCatalogo: true, variantes: [{ id: 'v1', stock: 7 }], claude_prueba: true });
    await sembrar('productos/claude_prueba_p2', { nombre: 'Arete Demo', material: 'oro-laminado', precioEtiqueta: 400, descuento: 0, mostrarEnCatalogo: true, variantes: [{ id: 'u', stock: 5 }], claude_prueba: true });
    await sembrar(`brilloTurnosCaja/${HOY}_${CAJA}`, { fecha: HOY, caja: CAJA, estado: 'abierta', fondoInicial: 500, abiertaPor: { uid: ENC.uid, nombre: ENC.nombre, rol: 'encargado' }, abiertaEn: `${HOY}T15:00:00.000Z`, numVentas: 0, movimientos: [], cierre: null });
    await sembrar(`${COL_VENTANAS}/VENT-ANA`, ventana('VENT-ANA', ANA.personaId!, 'Ana Demo', [pieza('A1', 'Anillo Luna', 600), pieza('A2', 'Collar Sol', 900), pieza('A3', 'Arete Mar', 300)], 150));
    await sembrar(`${COL_VENTANAS}/VENT-LUPE`, ventana('VENT-LUPE', LUPE.personaId!, 'Lupe Demo', [pieza('L1', 'Pulsera Rio', 500)], 100));
  });
  afterAll(async () => { await Promise.all(apps.map(a => deleteApp(a))); });

  it('pagar ALGUNAS piezas (sin depósito): liquidadas, ticket, pedido entregado, existencia igual', async () => {
    const db = como(ENC.uid);
    const v = await leerVentana(db, 'VENT-ANA');
    const carrito = [lineaDeApartado(v, v.apartados[0])];
    expect(depositosDelCarrito(carrito, [v])).toMatchObject([{ cubreTodo: false, aplicado: 0, decision: null }]);
    const r = await cobrar(db, ANA, carrito, [efectivo(600)]);
    expect(r.ok, !r.ok ? r.error : '').toBe(true);
    if (!r.ok) return;
    ventas.push(r.venta);
    const despues = await leerVentana(db, 'VENT-ANA');
    expect(despues.apartados.map(p => [p.id, p.estado, p.saldo])).toEqual([['A1', 'liquidada', 0], ['A2', 'activa', 900], ['A3', 'activa', 300]]);
    expect(despues.estado).toBe('activa');
    expect(despues.depositoApartadoDisponible).toBe(150);
    expect(despues.apartados[0].pagos).toEqual([expect.objectContaining({ monto: 600, metodo: 'efectivo', referencia: `Ticket ${r.venta.folio}` })]);
    const pedidos = await getDocs(query(collection(db, 'pedidosPagados'), where('ventanaId', '==', 'VENT-ANA')));
    expect(pedidos.docs.map(d => d.data().estado)).toEqual(['entregado']);
    expect((await getDoc(doc(db, 'productos', 'claude_prueba_p1'))).data()!.variantes[0].stock).toBe(7);
  });

  it('pagar TODAS con el depósito usado: el depósito es un pago aparte y la ventana se cierra', async () => {
    const db = como(ENC.uid);
    const v = await leerVentana(db, 'VENT-ANA');
    const carrito = v.apartados.filter(p => p.estado === 'activa').map(p => lineaDeApartado(v, p));
    const deps = depositosDelCarrito(carrito, [v]);
    expect(deps).toMatchObject([{ cubreTodo: true, disponible: 150, aplicado: 150, decision: 'aplicar' }]);
    const r = await cobrar(db, ANA, carrito, [{ metodo: METODO_DEPOSITO, monto: totalDepositoAplicado(deps), referencia: null }, efectivo(650), { metodo: 'tarjeta', monto: 400, referencia: 'CLAUDE-T1' }], false);
    expect(r.ok, !r.ok ? r.error : '').toBe(true);
    if (!r.ok) return;
    ventas.push(r.venta);
    const despues = await leerVentana(db, 'VENT-ANA');
    expect(despues.estado).toBe('cerrada');
    expect(despues.resolucionDeposito).toBe('aplicado');
    expect(despues.apartados.every(p => p.estado === 'liquidada')).toBe(true);
    // Sin "se lleva": el pedido queda como hoy (no entregado).
    const pedidos = (await getDocs(query(collection(db, 'pedidosPagados'), where('ventanaId', '==', 'VENT-ANA')))).docs.map(d => d.data().estado).sort();
    expect(pedidos).toEqual(['confirmado', 'entregado']);
  });

  it('pagar TODAS con el depósito a crédito: queda como crédito de la persona', async () => {
    const db = como(ENC.uid);
    const v = await leerVentana(db, 'VENT-LUPE');
    const carrito = conDeposito([lineaDeApartado(v, v.apartados[0])], 'VENT-LUPE', false);
    expect(depositosDelCarrito(carrito, [v])).toMatchObject([{ aplicado: 0, aCredito: 100, decision: 'credito' }]);
    const r = await cobrar(db, LUPE, carrito, [efectivo(500)]);
    expect(r.ok, !r.ok ? r.error : '').toBe(true);
    if (r.ok) ventas.push(r.venta);
    const despues = await leerVentana(db, 'VENT-LUPE');
    expect(despues).toMatchObject({ estado: 'cerrada', resolucionDeposito: 'credito', depositoApartadoDisponible: 0 });
    expect((await getDoc(doc(db, 'apartadosMeta', 'creditos'))).data()![LUPE.personaId!]).toBe(100);
  });

  it('Plan MW: cada pieza cuenta UNA vez (su pieza), la venta no la vuelve a contar', async () => {
    const db = como(ENC.uid);
    const c = await compras(db, ANA.personaId!);
    expect(c.filter(x => x.id.startsWith('pz__')).map(x => x.monto).sort()).toEqual([300, 600, 900]);
    expect(c.filter(x => x.id.startsWith('vt__'))).toEqual([]);
  });

  it('pieza de apartado + pieza nueva con saldo a favor (Admin apagó "el saldo cuenta"): la pieza no cuenta lo de saldo; la nueva cuenta como venta', async () => {
    fijarGlobalLocal(false);
    const db = como(ENC.uid);
    await sembrar(`${COL_VENTANAS}/VENT-ANA2`, ventana('VENT-ANA2', ANA.personaId!, 'Ana Demo', [pieza('B1', 'Dije Luz', 400)], 0));
    await sembrar(`brilloSaldos/${ANA.personaId}`, { personaId: ANA.personaId, personaNombre: 'Ana Demo', saldo: 200 });
    const v = await leerVentana(db, 'VENT-ANA2');
    const nueva = lineaDeProducto(normalizarProducto('claude_prueba_p2', { nombre: 'Arete Demo', material: 'oro-laminado', precioEtiqueta: 400, descuento: 0, variantes: [{ id: 'u', stock: 5 }] }), 'u');
    const carrito = [lineaDeApartado(v, v.apartados[0]), nueva];
    // Total 800: 200 de saldo a favor + 600 en efectivo (se reparte en proporción: 100 de saldo a cada parte).
    const r = await cobrar(db, ANA, carrito, [{ metodo: 'saldo_favor', monto: 200, referencia: null }, efectivo(600)]);
    expect(r.ok, !r.ok ? r.error : '').toBe(true);
    if (!r.ok) return;
    ventas.push(r.venta);
    const c = await compras(db, ANA.personaId!);
    expect(c.find(x => x.id === 'pz__VENT-ANA2__B1')!.monto).toBe(300);
    expect(c.find(x => x.id === `vt__${r.venta.folio}`)).toMatchObject({ normal: 300 });
    expect((await getDoc(doc(db, 'productos', 'claude_prueba_p2'))).data()!.variantes[0].stock).toBe(4);
    fijarGlobalLocal(true);
  });

  it('con "el saldo cuenta" encendido (por omisión, igual que hoy al liquidar): la pieza cuenta completa', async () => {
    const db = como(ENC.uid);
    await sembrar(`${COL_VENTANAS}/VENT-ANA3`, ventana('VENT-ANA3', ANA.personaId!, 'Ana Demo', [pieza('C1', 'Dije Sol', 400)], 0));
    await sembrar(`brilloSaldos/${ANA.personaId}`, { personaId: ANA.personaId, personaNombre: 'Ana Demo', saldo: 100 });
    const v = await leerVentana(db, 'VENT-ANA3');
    const r = await cobrar(db, ANA, [lineaDeApartado(v, v.apartados[0])], [{ metodo: 'saldo_favor', monto: 100, referencia: null }, efectivo(300)]);
    expect(r.ok, !r.ok ? r.error : '').toBe(true);
    if (r.ok) ventas.push(r.venta);
    const c = await compras(db, ANA.personaId!);
    expect(c.find(x => x.id === 'pz__VENT-ANA3__C1')!.monto).toBe(400);
    expect(c.filter(x => x.id === `vt__${r.ok ? r.venta.folio : ''}`)).toEqual([]);
  });

  it('el corte cuadra: efectivo y terminal sí; el depósito y el saldo a favor no son dinero', async () => {
    const c = calcularCorte({ fondoInicial: 500, movimientos: [] }, ventas);
    expect(c.porMetodo.efectivo.monto).toBe(600 + 650 + 500 + 600 + 300);
    expect(c.porMetodo.tarjeta.monto).toBe(400);
    expect(c.porMetodo.deposito_apartado.monto).toBe(150);
    expect(dineroQueEntro(c.porMetodo)).toBe(600 + 650 + 500 + 600 + 300 + 400);
    expect(c.porMetodo.saldo_favor.monto).toBe(300);
    expect(c.efectivoEsperado).toBe(500 + 2650);
  });

  it('mandar a caja desde Apartados: la caja lo ve; al cobrarlo se quita de la lista', async () => {
    const db = como(ENC.uid);
    await sembrar(`${COL_VENTANAS}/VENT-MANDA`, ventana('VENT-MANDA', LUPE.personaId!, 'Lupe Demo', [pieza('M1', 'Anillo Nube', 700), pieza('M2', 'Arete Gota', 250)], 0));
    const r = await ejecutarAccion(db, { ventanaId: 'VENT-MANDA', accion: a => ({ ok: true, ventana: { ...a!, porCobrarEnCaja: { piezas: ['M2'], por: ENC.nombre, fecha: new Date().toISOString() } }, efectos: { actividad: { accion: 'mandar_a_caja', descripcion: 'prueba' } } }) }, ENC, 'claude_prueba');
    expect(r.ok).toBe(true);
    let v = await leerVentana(db, 'VENT-MANDA');
    const lista = mandadosACaja([v]);
    expect(lista.map(m => [m.ventana.usuarioNombre, m.monto, m.piezas.map(p => p.id)])).toEqual([['Lupe Demo', 250, ['M2']]]);
    const venta = await cobrar(db, LUPE, lista[0].piezas.map(p => lineaDeApartado(v, p)), [{ metodo: 'transferencia', monto: 250, referencia: 'CLAUDE-TR1' }]);
    expect(venta.ok, !venta.ok ? venta.error : '').toBe(true);
    v = await leerVentana(db, 'VENT-MANDA');
    expect(v.porCobrarEnCaja).toBeNull();
    expect(mandadosACaja([v])).toEqual([]);
    expect(v.apartados.map(p => p.estado)).toEqual(['activa', 'liquidada']);
  });

  it('no se cobra dos veces ni a otra persona, y el ticket no se cancela (las piezas no quedan a medias)', async () => {
    const db = como(ENC.uid);
    const v = await leerVentana(db, 'VENT-MANDA') as Ventana;
    const yaPagada = lineaDeApartado({ ...v, apartados: v.apartados.map(p => ({ ...p, estado: 'activa', saldo: 250 })) }, { ...v.apartados[1], estado: 'activa', saldo: 250 });
    const r1 = await cobrar(db, LUPE, [yaPagada], [efectivo(250)]);
    expect(!r1.ok && r1.error).toMatch(/ya no está activa/);
    const r2 = await cobrar(db, ANA, [lineaDeApartado(v, v.apartados[0])], [efectivo(700)]);
    expect(!r2.ok && r2.error).toMatch(/otra persona/);
    const r3 = await cobrar(db, LUPE, [lineaDeApartado(v, v.apartados[0])], [{ metodo: 'gala', monto: 700, referencia: null }]);
    expect(!r3.ok && r3.error).toMatch(/con dinero/);
    const err = await cancelarVenta(como(ADMIN.uid), ventas[0].folio, 'prueba', HOY, ADMIN, 'claude_prueba');
    expect(err).toMatch(/liquidó piezas de un apartado/);
  });
});
