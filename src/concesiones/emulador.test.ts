// Concesiones de punta a punta contra el EMULADOR de Firestore, con las
// reglas del portal (firestore.rules de -mw-joyeria-portal). Nunca contra la
// base real: proyecto propio "claude-prueba-reglas" y solo 127.0.0.1.
//
//   (en la carpeta del portal) npx firebase emulators:start --only firestore
//   FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 REGLAS_PORTAL=../-mw-joyeria-portal/firestore.rules npx vitest run src/concesiones/emulador.test.ts
//
// Sin esas dos variables se salta. Datos inventados "claude_prueba".
import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { deleteApp, initializeApp } from 'firebase/app';
import { connectFirestoreEmulator, doc, getDoc, getFirestore, type Firestore } from 'firebase/firestore';
import { normalizarProducto } from '../pagina/producto';
import type { PerfilUsuario } from '../sesion/perfil';
import { calcularTotales, lineaDeProducto, type ClienteVenta } from '../venta/carrito';
import { registrarVenta } from '../venta/registrarVenta';
import { calcularCorte } from '../caja/corte';
import { registrarAbono } from './acciones';
import { idCompraVenta } from '../compras/modelo';

const HOST = process.env.FIRESTORE_EMULATOR_HOST;
const REGLAS = process.env.REGLAS_PORTAL;
const PROYECTO = 'claude-prueba-reglas';
const correr = Boolean(HOST && REGLAS);
const HOY = '2026-12-22';
const CAJA = 'caja1';
const DINERO = ['efectivo', 'tarjeta', 'transferencia'];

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

const perfil = (rol: 'admin' | 'staff'): PerfilUsuario => ({ uid: `claude-uid-${rol}`, usuario: `${rol}.demo`, nombre: `${rol === 'admin' ? 'Admin' : 'Staff'} Demo`, rol }) as PerfilUsuario;
const ANA: ClienteVenta = { tipo: 'emprendedora', personaId: 'claude-prueba-ana', nombre: 'Ana Demo', membresia: 'MW-DEMO-1' };
const crudo = { nombre: 'Cadena Prueba', material: 'oro-laminado', precioEtiqueta: 1000, descuento: 0, mostrarEnCatalogo: true, variantes: [{ id: 'v1', stock: 5 }], claude_prueba: true };
const carrito = [{ ...lineaDeProducto(normalizarProducto('claude-prueba-p1', crudo), 'v1'), cantidad: 2 }];

describe.skipIf(!correr)('concesiones en el emulador (reglas del portal)', () => {
  beforeAll(async () => {
    const r = await fetch(`http://${HOST}/emulator/v1/projects/${PROYECTO}:securityRules`, { method: 'PUT', body: JSON.stringify({ rules: { files: [{ name: 'firestore.rules', content: readFileSync(REGLAS!, 'utf8') }] } }) });
    expect(r.ok).toBe(true);
    await fetch(`http://${HOST}/emulator/v1/projects/${PROYECTO}/databases/(default)/documents`, { method: 'DELETE' });
    await sembrar('/users/claude-uid-admin', { rol: 'admin', usuario: 'admin.demo', nombre: 'Admin Demo', activa: true });
    await sembrar('/users/claude-uid-staff', { rol: 'staff', usuario: 'staff.demo', nombre: 'Staff Demo', activa: true });
    await sembrar('/productos/claude-prueba-p1', crudo);
    await sembrar(`/brilloTurnosCaja/${HOY}_${CAJA}`, { fecha: HOY, caja: CAJA, estado: 'abierta', fondoInicial: 500, abiertaPor: { uid: 'claude-uid-staff', nombre: 'Staff Demo', rol: 'staff' }, abiertaEn: `${HOY}T15:00:00.000Z`, numVentas: 0, movimientos: [], cierre: null });
    return async () => { await Promise.all(apps.map(a => deleteApp(a))); };
  });

  it('Staff no puede crear una concesión (ni con la regla ni desde la venta)', async () => {
    const total = calcularTotales(carrito, ANA).total;
    const r = await registrarVenta(como('claude-uid-staff'), { caja: CAJA, fechaDia: HOY, cliente: ANA, carrito, pagos: [{ metodo: 'concesion', monto: total, referencia: null }], recibido: total, cambio: 0, perfil: perfil('staff'), equipo: 'claude_prueba' });
    expect(r.ok).toBe(false);
  });

  it('Admin vende con $500 en efectivo y el resto a concesión; Staff abona parcial y luego liquida; el corte lo suma', async () => {
    const total = calcularTotales(carrito, ANA).total;
    const admin = como('claude-uid-admin');
    const r = await registrarVenta(admin, { caja: CAJA, fechaDia: HOY, cliente: ANA, carrito, pagos: [{ metodo: 'efectivo', monto: 500, referencia: null }, { metodo: 'concesion', monto: total - 500, referencia: null }], recibido: total, cambio: 0, perfil: perfil('admin'), equipo: 'claude_prueba' });
    expect(r.ok, !r.ok ? r.error : '').toBe(true);
    if (!r.ok) return;
    const id = r.venta.concesion!.id;
    const con = await getDoc(doc(admin, 'concesiones', id));
    expect(con.data()).toMatchObject({ personaId: 'claude-prueba-ana', folioVenta: r.venta.folio, total: total - 500, pagado: 0, saldo: total - 500, estado: 'abierta', creadaPor: 'Admin Demo' });
    // Ni una compra que cuente.
    expect((await getDoc(doc(admin, 'comprasBrillo', idCompraVenta(r.venta.folio)))).exists()).toBe(false);

    const staff = como('claude-uid-staff');
    const base = { concesionId: id, caja: CAJA, fechaDia: HOY, perfil: perfil('staff'), equipo: 'claude_prueba', metodosDinero: DINERO, pideReferencia: (m: string) => m !== 'efectivo' };
    expect((await registrarAbono(staff, { ...base, monto: 5000, metodo: 'efectivo' })).ok).toBe(false); // de más
    const parcial = await registrarAbono(staff, { ...base, monto: 300.1, metodo: 'efectivo' });
    expect(parcial.ok, !parcial.ok ? parcial.error : '').toBe(true);
    const resto = Math.round((total - 500 - 300.1) * 100) / 100;
    const liquida = await registrarAbono(staff, { ...base, monto: resto, metodo: 'tarjeta', referencia: 'T-CLAUDE-1' });
    expect(liquida.ok, !liquida.ok ? liquida.error : '').toBe(true);
    expect(liquida.ok && liquida.ticket).toMatchObject({ saldoQueda: 0, liquidada: true });
    expect((await getDoc(doc(admin, 'concesiones', id))).data()).toMatchObject({ saldo: 0, estado: 'pagada' });
    expect((await registrarAbono(staff, { ...base, monto: 1, metodo: 'efectivo' })).ok).toBe(false); // ya pagada

    const turno = (await getDoc(doc(admin, 'brilloTurnosCaja', `${HOY}_${CAJA}`))).data()!;
    const corte = calcularCorte({ fondoInicial: turno.fondoInicial, movimientos: [], abonosConcesion: turno.abonosConcesion }, [r.venta]);
    expect(corte.abonosConcesion).toEqual({ monto: Math.round((300.1 + resto) * 100) / 100, abonos: 2, porMetodo: { efectivo: 300.1, tarjeta: resto } });
    expect(corte.efectivoEsperado).toBe(Math.round((500 + 500 + 300.1) * 100) / 100); // fondo + efectivo de la venta + abono en efectivo
  });
});
