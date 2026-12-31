// Depósito de saldo a favor y tarjetas de regalo vendidas en la caja, de punta
// a punta contra el EMULADOR de Firestore con las reglas del portal (la regla
// de tarjetasRegalo para Encargado está en el PR del portal
// claude/tarjeta-regalo-encargado). Nunca la base real: proyecto
// "claude-prueba-reglas", solo 127.0.0.1 y datos inventados "claude_prueba".
//
//   FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 REGLAS_PORTAL=../-mw-joyeria-portal/firestore.rules npx vitest run src/venta/ventaEspecial.emulador.test.ts
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { deleteApp, initializeApp } from 'firebase/app';
import { collection, connectFirestoreEmulator, doc, getDoc, getDocs, getFirestore, query, setDoc, where, type Firestore } from 'firebase/firestore';
import type { PerfilUsuario } from '../sesion/perfil';
import { normalizarProducto } from '../pagina/producto';
import { lineaDeProducto, type ClienteVenta, type LineaCarrito, type PagoRegistrado } from './carrito';
import { registrarVenta, type VentaRegistrada } from './registrarVenta';
import { cancelarVenta } from './accionesVenta';
import { calcularCorte } from '../caja/corte';
import { dineroQueEntro } from '../pagos/tipos';
import { fijarGlobalLocal } from './saldoCuentaEstado';
import { lineaDeposito, lineaTarjeta } from './ventaEspecial';
import { COL_TARJETAS } from '../tarjetas/modelo';

const HOST = process.env.FIRESTORE_EMULATOR_HOST;
const REGLAS = process.env.REGLAS_PORTAL;
const PROYECTO = 'claude-prueba-reglas';
const correr = Boolean(HOST && REGLAS);
const HOY = '2026-12-31';
const CAJA = 'caja1';

const apps: ReturnType<typeof initializeApp>[] = [];
function como(uid: string): Firestore {
  const app = initializeApp({ projectId: PROYECTO, apiKey: 'claude-prueba' }, `claude-especial-${uid}-${apps.length}`);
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
const STAFF = { uid: 'claude-uid-staff', usuario: 'staff.demo', nombre: 'Staff Demo', rol: 'staff' } as PerfilUsuario;
const ANA: ClienteVenta = { tipo: 'emprendedora', personaId: 'claude_prueba_ana', nombre: 'Ana Demo', membresia: 'MW-DEMO-1' };
const BEA: ClienteVenta = { tipo: 'lider', personaId: 'claude_prueba_bea', nombre: 'Bea Demo', membresia: 'MW-DEMO-2' } as ClienteVenta;
const PUBLICO: ClienteVenta = { tipo: 'publico', personaId: null, nombre: 'Público general' } as ClienteVenta;
const cobrar = (db: Firestore, cliente: ClienteVenta, carrito: LineaCarrito[], pagos: PagoRegistrado[], perfil = ENC) =>
  registrarVenta(db, { caja: CAJA, fechaDia: HOY, cliente, carrito, pagos, recibido: pagos.reduce((s, p) => s + p.monto, 0), cambio: 0, perfil, equipo: 'claude_prueba' });
const efectivo = (monto: number): PagoRegistrado => ({ metodo: 'efectivo', monto, referencia: null });
const compra = async (db: Firestore, folio: string) => { const s = await getDoc(doc(db, 'comprasBrillo', `vt__${folio}`)); return s.exists() ? s.data() : null; };
const saldoDe = async (db: Firestore, id: string) => Number((await getDoc(doc(db, 'brilloSaldos', id))).data()?.saldo ?? 0);

describe.skipIf(!correr)('depósito de saldo y tarjetas de regalo en la caja (emulador, reglas del portal)', () => {
  const ventas: VentaRegistrada[] = [];
  beforeAll(async () => {
    const res = await fetch(`http://${HOST}/emulator/v1/projects/${PROYECTO}:securityRules`, { method: 'PUT', body: JSON.stringify({ rules: { files: [{ name: 'firestore.rules', content: readFileSync(REGLAS!, 'utf8') }] } }) });
    expect(res.ok).toBe(true);
    await fetch(`http://${HOST}/emulator/v1/projects/${PROYECTO}/databases/(default)/documents`, { method: 'DELETE' });
    await sembrar('users/claude-uid-enc', { rol: 'encargado', usuario: 'enc.demo', nombre: 'Encargado Demo', activa: true });
    await sembrar('users/claude-uid-admin', { rol: 'admin', usuario: 'admin.demo', nombre: 'Admin Demo', activa: true });
    await sembrar('users/claude-uid-staff', { rol: 'staff', usuario: 'staff.demo', nombre: 'Staff Demo', activa: true });
    await sembrar('productos/claude_prueba_p1', { nombre: 'Anillo Demo', material: 'oro-laminado', precioEtiqueta: 1000, descuento: 0, mostrarEnCatalogo: true, variantes: [{ id: 'v1', stock: 5 }], claude_prueba: true });
    await sembrar(`brilloTurnosCaja/${HOY}_${CAJA}`, { fecha: HOY, caja: CAJA, estado: 'abierta', fondoInicial: 500, abiertaPor: { uid: ENC.uid, nombre: ENC.nombre, rol: 'encargado' }, abiertaEn: `${HOY}T15:00:00.000Z`, numVentas: 0, movimientos: [], cierre: null });
    await sembrar(`brilloSaldos/${ANA.personaId}`, { personaId: ANA.personaId, personaNombre: 'Ana Demo', saldo: 100 });
    // Como en la tienda: gastar el saldo a favor no cuenta para comisiones ni Plan MW.
    fijarGlobalLocal(false);
  });
  afterAll(async () => { fijarGlobalLocal(true); await Promise.all(apps.map(a => deleteApp(a))); });

  it('depósito: suma al saldo, deja su movimiento "Depósito en caja" y cuenta para el Plan MW ese día', async () => {
    const db = como(ENC.uid);
    const r = await cobrar(db, ANA, [lineaDeposito(500)], [efectivo(500)]);
    expect(r.ok, !r.ok ? r.error : '').toBe(true);
    if (!r.ok) return;
    ventas.push(r.venta);
    expect(r.venta.folio).toMatch(/^26-200-\d{6}$/);
    expect(r.venta.lineas).toEqual([expect.objectContaining({ descripcion: 'Depósito de saldo a favor', productoId: null, importe: 500, especial: { tipo: 'deposito_saldo' } })]);
    expect(r.venta).toMatchObject({ depositoSaldo: 500, saldoAFavor: { usado: 0, guardado: 500, saldoFinal: 600 } });
    expect(await saldoDe(db, ANA.personaId!)).toBe(600);
    const mov = (await getDoc(doc(db, 'brilloSaldoMovimientos', `${r.venta.folio}__deposito`))).data();
    expect(mov).toMatchObject({ tipo: 'abono', origen: 'deposito_caja', monto: 500, folio: r.venta.folio, personaId: ANA.personaId });
    expect(await compra(db, r.venta.folio)).toMatchObject({ normal: 500, personaId: ANA.personaId });
    // No toca inventario.
    expect((await getDoc(doc(db, 'productos', 'claude_prueba_p1'))).data()!.variantes[0].stock).toBe(5);
  });

  it('gastar ese saldo después no cuenta otra vez (solo lo pagado en dinero)', async () => {
    const db = como(ENC.uid);
    const p = normalizarProducto('claude_prueba_p1', { nombre: 'Anillo Demo', material: 'oro-laminado', precioEtiqueta: 1000, descuento: 0, variantes: [{ id: 'v1', stock: 5 }] });
    const r = await cobrar(db, ANA, [lineaDeProducto(p, 'v1')], [{ metodo: 'saldo_favor', monto: 600, referencia: null }, efectivo(400)]);
    expect(r.ok, !r.ok ? r.error : '').toBe(true);
    if (!r.ok) return;
    ventas.push(r.venta);
    expect(await compra(db, r.venta.folio)).toMatchObject({ normal: 400 });
    expect(await saldoDe(db, ANA.personaId!)).toBe(0);
  });

  it('cancelar el depósito ya gastado: se bloquea con un mensaje claro', async () => {
    const err = await cancelarVenta(como(ADMIN.uid), ventas[0].folio, 'prueba claude', HOY, ADMIN, 'claude_prueba');
    expect(err).toMatch(/Ya usó el saldo que depositó en este ticket/);
  });

  it('cancelar un depósito sin gastar: quita el saldo y la compra del Plan MW', async () => {
    const db = como(ENC.uid);
    const r = await cobrar(db, BEA, [lineaDeposito(300)], [{ metodo: 'transferencia', monto: 300, referencia: 'CLAUDE-DEP-1' }]);
    expect(r.ok, !r.ok ? r.error : '').toBe(true);
    if (!r.ok) return;
    expect(await saldoDe(db, BEA.personaId!)).toBe(300);
    const err = await cancelarVenta(como(ADMIN.uid), r.venta.folio, 'prueba claude', HOY, ADMIN, 'claude_prueba');
    expect(err).toBeNull();
    expect(await saldoDe(db, BEA.personaId!)).toBe(0);
    expect(await compra(db, r.venta.folio)).toBeNull();
  });

  it('la referencia de transferencia no se repite (misma regla que una venta)', async () => {
    const db = como(ENC.uid);
    const r1 = await cobrar(db, ANA, [lineaDeposito(50)], [{ metodo: 'transferencia', monto: 50, referencia: 'CLAUDE-DEP-2' }]);
    expect(r1.ok).toBe(true);
    if (r1.ok) ventas.push(r1.venta);
    const r2 = await cobrar(db, ANA, [lineaDeposito(50)], [{ metodo: 'transferencia', monto: 50, referencia: 'CLAUDE-DEP-2' }]);
    expect(r2.ok).toBe(false);
    if (!r2.ok) expect(r2.error).toMatch(/referencia ya se registró/);
  });

  it('tarjeta a una e/l: se crea en la misma venta (Encargado, con la regla del portal) y cuenta para su Plan MW', async () => {
    const db = como(ENC.uid);
    const r = await cobrar(db, BEA, [lineaTarjeta(800, 'Carla Demo', '2027-06-30')], [{ metodo: 'tarjeta', monto: 800, referencia: 'CLAUDE-TJ-1' }]);
    expect(r.ok, !r.ok ? r.error : '').toBe(true);
    if (!r.ok) return;
    ventas.push(r.venta);
    const codigo = r.venta.tarjetasVendidas![0];
    expect(codigo).toMatch(/^MW[A-Z0-9]{10}$/);
    expect(r.venta.lineas[0].descripcion).toBe(`Tarjeta de regalo MW-${codigo.slice(2, 7)}-${codigo.slice(7)}`);
    const t = (await getDoc(doc(db, COL_TARJETAS, codigo))).data();
    expect(t).toMatchObject({ codigo, para: 'Carla Demo', personaId: BEA.personaId, saldoInicial: 800, saldo: 800, activa: true, venceEl: '2027-06-30', folioVenta: r.venta.folio });
    const movs = (await getDocs(query(collection(db, 'tarjetasRegaloMovimientos'), where('codigo', '==', codigo)))).docs.map(d => d.data());
    expect(movs).toEqual([expect.objectContaining({ tipo: 'carga', monto: 800, folio: r.venta.folio })]);
    expect(await compra(db, r.venta.folio)).toMatchObject({ normal: 800 });
  });

  it('tarjeta a público general: no hay compra del Plan MW', async () => {
    const db = como(ENC.uid);
    const r = await cobrar(db, PUBLICO, [lineaTarjeta(250, 'Dani Demo', null)], [efectivo(250)]);
    expect(r.ok, !r.ok ? r.error : '').toBe(true);
    if (!r.ok) return;
    ventas.push(r.venta);
    expect(await compra(db, r.venta.folio)).toBeNull();
    expect((await getDoc(doc(db, COL_TARJETAS, r.venta.tarjetasVendidas![0]))).data()).toMatchObject({ personaId: null, saldo: 250 });
  });

  it('Encargado no puede crear una tarjeta suelta (sin su ticket) por fuera de la caja', async () => {
    await expect(setDoc(doc(como(ENC.uid), COL_TARJETAS, 'MWCLAUDE00001'), { codigo: 'MWCLAUDE00001', para: 'X', personaId: null, saldoInicial: 100, saldo: 100, venceEl: null, activa: true, folioVenta: '26-200-999999', creadaEn: 'x', creadaPor: 'x', actualizadoEn: 'x' }))
      .rejects.toThrow(/PERMISSION_DENIED|permission/i);
  });

  it('Staff no puede depositar saldo ni vender tarjetas', async () => {
    const r = await cobrar(como(STAFF.uid), ANA, [lineaDeposito(100)], [efectivo(100)], STAFF);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(/Solo Encargado o Administración/);
  });

  it('cancelar la venta de una tarjeta usada: se bloquea; sin usar: se desactiva', async () => {
    const db = como(ENC.uid);
    const usada = ventas.find(v => v.cliente.personaId === BEA.personaId && v.tarjetasVendidas)!;
    const codigo = usada.tarjetasVendidas![0];
    const p = normalizarProducto('claude_prueba_p1', { nombre: 'Anillo Demo', material: 'oro-laminado', precioEtiqueta: 1000, descuento: 0, variantes: [{ id: 'v1', stock: 4 }] });
    const compraConTarjeta = await cobrar(db, PUBLICO, [lineaDeProducto(p, 'v1')], [{ metodo: 'tarjeta_regalo', monto: 300, referencia: null, tarjetaRegalo: codigo }, efectivo(700)]);
    expect(compraConTarjeta.ok, !compraConTarjeta.ok ? compraConTarjeta.error : '').toBe(true);
    if (compraConTarjeta.ok) ventas.push(compraConTarjeta.venta);
    const err = await cancelarVenta(como(ADMIN.uid), usada.folio, 'prueba claude', HOY, ADMIN, 'claude_prueba');
    expect(err).toMatch(/ya se usó/);

    const libre = ventas.find(v => v.cliente.tipo === 'publico' && v.tarjetasVendidas)!;
    expect(await cancelarVenta(como(ADMIN.uid), libre.folio, 'prueba claude', HOY, ADMIN, 'claude_prueba')).toBeNull();
    expect((await getDoc(doc(db, COL_TARJETAS, libre.tarjetasVendidas![0]))).data()).toMatchObject({ activa: false, saldo: 0 });
  });

  it('corte y "Dinero que entró": entran los depósitos y las tarjetas vendidas (pagar con tarjeta de regalo no es dinero)', async () => {
    const vigentes = ventas.filter(v => v.folio !== ventas.find(x => x.cliente.tipo === 'publico' && x.tarjetasVendidas)!.folio);
    const c = calcularCorte({ fondoInicial: 500, movimientos: [] }, vigentes);
    // Depósito 500 + 400 del anillo + 700 del segundo anillo (efectivo); 50 y transferencias aparte; 800 en terminal.
    expect(c.porMetodo.efectivo.monto).toBe(500 + 400 + 700);
    expect(c.porMetodo.transferencia.monto).toBe(50);
    expect(c.porMetodo.tarjeta.monto).toBe(800);
    expect(c.porMetodo.tarjeta_regalo.monto).toBe(300);
    expect(dineroQueEntro(c.porMetodo)).toBe(500 + 400 + 700 + 50 + 800);
  });
});
