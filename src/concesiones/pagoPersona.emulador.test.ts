// "Recibir pago" a nombre de la persona contra el EMULADOR de Firestore, con
// las reglas del portal (firestore.rules de -mw-joyeria-portal). Nunca contra
// la base real: proyecto propio "claude-prueba-reglas" y solo 127.0.0.1.
//
//   FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 REGLAS_PORTAL=../-mw-joyeria-portal/firestore.rules npx vitest run src/concesiones/pagoPersona.emulador.test.ts
//
// Sin esas dos variables se salta. Datos inventados "claude_prueba".
import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { deleteApp, initializeApp } from 'firebase/app';
import { collection, connectFirestoreEmulator, doc, getDoc, getDocs, getFirestore, type Firestore } from 'firebase/firestore';
import type { PerfilUsuario } from '../sesion/perfil';
import { calcularCorte } from '../caja/corte';
import { promedioDineroPorDia } from '../documentos/reportes';
import { recibirPagoPersona, vistaPreviaConcesionesAnteriores } from './acciones';
import { repartirPago, type AbonoTurno } from './modelo';

const HOST = process.env.FIRESTORE_EMULATOR_HOST;
const REGLAS = process.env.REGLAS_PORTAL;
const PROYECTO = 'claude-prueba-reglas';
const correr = Boolean(HOST && REGLAS);
const HOY = '2026-12-22';
const CAJA = 'caja1';
const TURNO = `${HOY}_${CAJA}`;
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
const concesion = (folio: string, fecha: string, total: number, personaId = 'claude-prueba-ana', personaNombre = 'Ana Demo') => ({
  personaId, personaNombre, folioVenta: folio, fecha, piezas: [{ id: 'claude-prueba-p1', nombre: 'Cadena Prueba', precio: total }],
  total, abonos: [], pagado: 0, saldo: total, estado: 'abierta', creadaPor: 'Admin Demo', notas: 'claude_prueba'
});
const leer = async (db: Firestore, col: string, id: string) => (await getDoc(doc(db, col, id))).data()!;

describe.skipIf(!correr)('Recibir pago a nombre de la persona (emulador, reglas del portal)', () => {
  beforeAll(async () => {
    const r = await fetch(`http://${HOST}/emulator/v1/projects/${PROYECTO}:securityRules`, { method: 'PUT', body: JSON.stringify({ rules: { files: [{ name: 'firestore.rules', content: readFileSync(REGLAS!, 'utf8') }] } }) });
    expect(r.ok).toBe(true);
    await fetch(`http://${HOST}/emulator/v1/projects/${PROYECTO}/databases/(default)/documents`, { method: 'DELETE' });
    await sembrar('/users/claude-uid-admin', { rol: 'admin', usuario: 'admin.demo', nombre: 'Admin Demo', activa: true });
    await sembrar('/users/claude-uid-staff', { rol: 'staff', usuario: 'staff.demo', nombre: 'Staff Demo', activa: true });
    await sembrar(`/brilloTurnosCaja/${TURNO}`, { fecha: HOY, caja: CAJA, estado: 'abierta', fondoInicial: 500, abiertaPor: { uid: 'claude-uid-staff', nombre: 'Staff Demo', rol: 'staff' }, abiertaEn: `${HOY}T15:00:00.000Z`, numVentas: 0, movimientos: [], cierre: null });
    // Ana: 3 concesiones (la más vieja primero). Bea: 1.
    await sembrar('/concesiones/con-V-A1', concesion('V-A1', '2026-10-01', 150.5));
    await sembrar('/concesiones/con-V-A2', concesion('V-A2', '2026-11-01', 400));
    await sembrar('/concesiones/con-V-A3', concesion('V-A3', '2026-12-15', 200));
    await sembrar('/concesiones/con-V-B1', concesion('V-B1', '2026-11-20', 300, 'claude-prueba-bea', 'Bea Demo'));
    // Venta vieja con el método 'credito' (sin su concesión) y su compra que cuenta para Plan MW.
    await sembrar('/brilloVentas/V-CRED', {
      folio: 'V-CRED', fechaLocal: '2026-08-01', estado: 'completada', cliente: { tipo: 'emprendedora', personaId: 'claude-prueba-bea', nombre: 'Bea Demo' },
      pagos: [{ metodo: 'efectivo', monto: 200 }, { metodo: 'credito', monto: 600 }],
      lineas: [{ productoId: 'claude-prueba-p1', codigo: 'P1', nombre: 'Cadena Prueba', descripcion: '', importe: 800, cantidad: 2, esServicio: false }], claude_prueba: true
    });
    return async () => { await Promise.all(apps.map(a => deleteApp(a))); };
  });

  const ids = ['con-V-A1', 'con-V-A2', 'con-V-A3'];
  const base = { concesionIds: ids, caja: CAJA, fechaDia: HOY, perfil: perfil('staff'), equipo: 'claude_prueba', metodosDinero: DINERO, pideReferencia: (m: string) => m !== 'efectivo' };

  it('no deja pagar más que la deuda total ni sin referencia', async () => {
    const staff = como('claude-uid-staff');
    const r = await recibirPagoPersona(staff, { ...base, monto: 750.51, metodo: 'efectivo' });
    expect(r.ok).toBe(false);
    expect(!r.ok && r.error).toMatch(/más de lo que debe/);
    expect((await recibirPagoPersona(staff, { ...base, monto: 100, metodo: 'tarjeta' })).ok).toBe(false);
    expect(await leer(staff, 'concesiones', 'con-V-A1')).toMatchObject({ pagado: 0, saldo: 150.5 });
  });

  it('pago parcial en 2 concesiones: un folio, la regla acepta cada abono, el turno lo guarda UNA vez', async () => {
    const staff = como('claude-uid-staff');
    const r = await recibirPagoPersona(staff, { ...base, monto: 300, metodo: 'tarjeta', referencia: 'T-CLAUDE-9', esperado: repartirPago([
      { id: 'con-V-A1', folioVenta: 'V-A1', fecha: '2026-10-01', estado: 'abierta', saldo: 150.5 },
      { id: 'con-V-A2', folioVenta: 'V-A2', fecha: '2026-11-01', estado: 'abierta', saldo: 400 },
      { id: 'con-V-A3', folioVenta: 'V-A3', fecha: '2026-12-15', estado: 'abierta', saldo: 200 }
    ], 300) });
    expect(r.ok, !r.ok ? r.error : '').toBe(true);
    if (!r.ok) return;
    expect(r.ticket).toMatchObject({ folioAbono: 'AB-000001', monto: 300, deudaAntes: 750.5, deudaQueda: 450.5, metodo: 'tarjeta', referencia: 'T-CLAUDE-9' });
    expect(r.ticket.reparto.map(x => [x.concesionId, x.monto, x.saldoQueda])).toEqual([['con-V-A1', 150.5, 0], ['con-V-A2', 149.5, 250.5]]);
    expect(await leer(staff, 'concesiones', 'con-V-A1')).toMatchObject({ pagado: 150.5, saldo: 0, estado: 'pagada' });
    expect(await leer(staff, 'concesiones', 'con-V-A2')).toMatchObject({ pagado: 149.5, saldo: 250.5, estado: 'abierta' });
    expect((await leer(staff, 'concesiones', 'con-V-A3')).abonos).toEqual([]);
    const folios = [(await leer(staff, 'concesiones', 'con-V-A1')).abonos[0].folioAbono, (await leer(staff, 'concesiones', 'con-V-A2')).abonos[0].folioAbono];
    expect(folios).toEqual(['AB-000001', 'AB-000001']);
    expect(await leer(staff, 'brilloContadores', 'abonosConcesion')).toEqual({ siguiente: 2 }); // un solo número
    const turno = await leer(staff, 'brilloTurnosCaja', TURNO);
    expect(turno.abonosConcesion).toHaveLength(1);
    expect(turno.abonosConcesion[0]).toMatchObject({ folioAbono: 'AB-000001', monto: 300, personaId: 'claude-prueba-ana', saldoQueda: 450.5 });
    expect((await getDocs(collection(staff, 'brilloReferenciasPago'))).size).toBe(1);
    const aud = (await getDocs(collection(como('claude-uid-admin'), 'auditoria'))).docs.map(d => d.data());
    expect(aud.filter(a => a.accion === 'pago_concesiones_persona')).toHaveLength(1);
  });

  it('referencia repetida bloquea y no cambia nada', async () => {
    const staff = como('claude-uid-staff');
    const r = await recibirPagoPersona(staff, { ...base, monto: 50, metodo: 'tarjeta', referencia: 'T-CLAUDE-9' });
    expect(r.ok).toBe(false);
    expect(!r.ok && r.error).toMatch(/referencia ya se registró/);
    expect(await leer(staff, 'concesiones', 'con-V-A2')).toMatchObject({ saldo: 250.5 });
    expect(await leer(staff, 'brilloContadores', 'abonosConcesion')).toEqual({ siguiente: 2 });
  });

  it('si las concesiones cambiaron desde que se vio el reparto, no guarda', async () => {
    const staff = como('claude-uid-staff');
    const viejo = [{ concesionId: 'con-V-A1', folioVenta: 'V-A1', saldoAntes: 150.5, monto: 100, saldoQueda: 50.5 }];
    const r = await recibirPagoPersona(staff, { ...base, monto: 100, metodo: 'efectivo', esperado: viejo });
    expect(r.ok).toBe(false);
    expect(!r.ok && r.error).toMatch(/cambiaron/);
  });

  it('pago exacto salda las 3 (una ya pagada se ignora); el corte y "Dinero que entró" lo suman una sola vez', async () => {
    const staff = como('claude-uid-staff');
    const r = await recibirPagoPersona(staff, { ...base, monto: 450.5, metodo: 'efectivo' });
    expect(r.ok, !r.ok ? r.error : '').toBe(true);
    if (!r.ok) return;
    expect(r.ticket).toMatchObject({ folioAbono: 'AB-000002', deudaAntes: 450.5, deudaQueda: 0 });
    for (const id of ids) expect(await leer(staff, 'concesiones', id)).toMatchObject({ saldo: 0, estado: 'pagada' });
    // La de Bea no se tocó.
    expect(await leer(staff, 'concesiones', 'con-V-B1')).toMatchObject({ saldo: 300, abonos: [] });
    const turno = await leer(staff, 'brilloTurnosCaja', TURNO);
    const abonos = turno.abonosConcesion as AbonoTurno[];
    expect(abonos).toHaveLength(2);
    const corte = calcularCorte({ fondoInicial: 500, movimientos: [], abonosConcesion: abonos }, []);
    expect(corte.abonosConcesion).toEqual({ monto: 750.5, abonos: 2, porMetodo: { tarjeta: 300, efectivo: 450.5 } });
    expect(corte.efectivoEsperado).toBe(950.5); // fondo 500 + 450.50 en efectivo, una vez
    expect(promedioDineroPorDia([], [{ fecha: HOY, abonosConcesion: abonos }]).total).toBe(750.5);
    // Sin deuda ya no deja pagar.
    expect((await recibirPagoPersona(staff, { ...base, monto: 1, metodo: 'efectivo' })).ok).toBe(false);
  });

  it('Pasar concesiones anteriores encuentra la venta con «Crédito» y no toca la venta', async () => {
    const admin = como('claude-uid-admin');
    const vista = await vistaPreviaConcesionesAnteriores(admin);
    expect(vista.map(v => [v.folio, v.monto, v.piezas.length, v.problema])).toEqual([['V-CRED', 600, 2, null]]);
    const venta = await leer(admin, 'brilloVentas', 'V-CRED');
    expect(venta.pagos).toEqual([{ metodo: 'efectivo', monto: 200 }, { metodo: 'credito', monto: 600 }]);
  });
});
