// "¿Esta venta es de otra emprendedora?" contra el EMULADOR de Firestore, con
// las reglas del portal (firestore.rules de -mw-joyeria-portal). Nunca contra
// la base real: proyecto propio "claude-prueba-reglas" y solo 127.0.0.1.
//
//   FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 REGLAS_PORTAL=../-mw-joyeria-portal/firestore.rules npx vitest run src/concesiones/reventa.emulador.test.ts
//
// Sin esas dos variables se salta. Datos inventados "claude_prueba".
import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { deleteApp, initializeApp } from 'firebase/app';
import { collection, connectFirestoreEmulator, doc, getDoc, getDocs, getFirestore, query, where, type Firestore } from 'firebase/firestore';
import type { PerfilUsuario } from '../sesion/perfil';
import { calcularCorte } from '../caja/corte';
import { promedioDineroPorDia } from '../documentos/reportes';
import { ComprasBrillo, type DocCompra } from '../compras/modelo';
import { puntosDelMesPorPersona } from '../compras/puntos';
import { marcarNoCuenta, volverAContar } from '../apartados/correcciones';
import { normalizarConcesion, pasarAEmprendedora, recibirPagoPersona, registrarAbono } from './acciones';
import { abonosPorFolio, idCompraReventa } from './reventa';
import type { AbonoTurno } from './modelo';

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
const TITULAR = 'claude-prueba-titular';
const concesion = (folio: string, fecha: string, total: number) => ({
  personaId: TITULAR, personaNombre: 'Titular Demo', folioVenta: folio, fecha, piezas: [{ id: 'claude-prueba-p1', nombre: 'Cadena Prueba', precio: total }],
  total, abonos: [], pagado: 0, saldo: total, estado: 'abierta', creadaPor: 'Admin Demo', notas: 'claude_prueba'
});
const leer = async (db: Firestore, col: string, id: string) => (await getDoc(doc(db, col, id))).data();
const ANA = { personaId: 'claude-prueba-ana', personaNombre: 'Ana Demo', monto: 0 };
const BEA = { personaId: 'claude-prueba-bea', personaNombre: 'Bea Demo', monto: 0 };

describe.skipIf(!correr)('Venta de otra emprendedora en abonos a concesión (emulador, reglas del portal)', () => {
  beforeAll(async () => {
    const r = await fetch(`http://${HOST}/emulator/v1/projects/${PROYECTO}:securityRules`, { method: 'PUT', body: JSON.stringify({ rules: { files: [{ name: 'firestore.rules', content: readFileSync(REGLAS!, 'utf8') }] } }) });
    expect(r.ok).toBe(true);
    await fetch(`http://${HOST}/emulator/v1/projects/${PROYECTO}/databases/(default)/documents`, { method: 'DELETE' });
    await sembrar('/users/claude-uid-admin', { rol: 'admin', usuario: 'admin.demo', nombre: 'Admin Demo', activa: true });
    await sembrar('/users/claude-uid-staff', { rol: 'staff', usuario: 'staff.demo', nombre: 'Staff Demo', activa: true });
    await sembrar(`/brilloTurnosCaja/${TURNO}`, { fecha: HOY, caja: CAJA, estado: 'abierta', fondoInicial: 500, abiertaPor: { uid: 'claude-uid-staff', nombre: 'Staff Demo', rol: 'staff' }, abiertaEn: `${HOY}T15:00:00.000Z`, numVentas: 0, movimientos: [], cierre: null });
    const persona = (nombre: string, apellidos: string, estado = 'activa') => ({ nombre, apellidos, tipo: 'emprendedora', estado, liderId: 'claude-prueba-lider', telefono: '4440000000', claude_prueba: true });
    await sembrar(`/personas/${TITULAR}`, persona('Titular', 'Demo'));
    await sembrar('/personas/claude-prueba-ana', persona('Ana', 'Demo'));
    await sembrar('/personas/claude-prueba-bea', persona('Bea', 'Demo'));
    await sembrar('/personas/claude-prueba-baja', persona('Baja', 'Demo', 'baja'));
    await sembrar('/concesiones/con-V-T1', concesion('V-T1', '2026-10-01', 1000));
    await sembrar('/concesiones/con-V-T2', concesion('V-T2', '2026-11-01', 800));
    return async () => { await Promise.all(apps.map(a => deleteApp(a))); };
  });

  const baseUna = { concesionId: 'con-V-T1', caja: CAJA, fechaDia: HOY, perfil: perfil('staff'), equipo: 'claude_prueba', metodosDinero: DINERO, pideReferencia: (m: string) => m !== 'efectivo' };

  it('no deja: suma de más, la titular, una dada de baja (y no guarda nada)', async () => {
    const staff = como('claude-uid-staff');
    const de = await registrarAbono(staff, { ...baseUna, monto: 300, metodo: 'efectivo', ventaDe: [{ ...ANA, monto: 200 }, { ...BEA, monto: 100.01 }] });
    expect(!de.ok && de.error).toMatch(/no puede pasar de 300.00/);
    const tit = await registrarAbono(staff, { ...baseUna, monto: 300, metodo: 'efectivo', ventaDe: [{ personaId: TITULAR, personaNombre: 'Titular Demo', monto: 100 }] });
    expect(!tit.ok && tit.error).toMatch(/titular/);
    const baja = await registrarAbono(staff, { ...baseUna, monto: 300, metodo: 'efectivo', ventaDe: [{ personaId: 'claude-prueba-baja', personaNombre: 'Baja Demo', monto: 100 }] });
    expect(!baja.ok && baja.error).toMatch(/dala de alta en Emprendedoras/);
    expect(await leer(staff, 'concesiones', 'con-V-T1')).toMatchObject({ pagado: 0 });
    expect((await getDocs(collection(staff, 'comprasBrillo'))).size).toBe(0);
  });

  it('abono a una concesión con 1 emprendedora: Staff lo guarda (reglas), cuenta para Ana, no para la titular', async () => {
    const staff = como('claude-uid-staff');
    const r = await registrarAbono(staff, { ...baseUna, monto: 300, metodo: 'efectivo', ventaDe: [{ ...ANA, monto: 250 }] });
    expect(r.ok, !r.ok ? r.error : '').toBe(true);
    if (!r.ok) return;
    expect(r.ticket.ventaDe).toEqual([{ personaId: 'claude-prueba-ana', personaNombre: 'Ana Demo', monto: 250 }]);
    const compra = await leer(staff, 'comprasBrillo', idCompraReventa(r.ticket.folioAbono, 'claude-prueba-ana'));
    expect(compra).toMatchObject({
      tipo: 'venta', folio: r.ticket.folioAbono, personaId: 'claude-prueba-ana', normal: 250, souvenir: 0, estado: 'confirmada', origen: 'brillo', fechaCuenta: r.ticket.fecha,
      concesion: { titularId: TITULAR, titularNombre: 'Titular Demo', folioAbono: r.ticket.folioAbono, foliosVenta: ['V-T1'], concesionIds: ['con-V-T1'] }
    });
    expect((await getDocs(query(collection(staff, 'comprasBrillo'), where('personaId', '==', TITULAR)))).size).toBe(0);
    expect(await leer(staff, 'brilloReventaAbonos', r.ticket.folioAbono)).toMatchObject({ monto: 300, asignado: 250 });
  });

  it('Recibir pago con 2 emprendedoras: una transacción, el corte y "Dinero que entró" lo suman UNA vez', async () => {
    const staff = como('claude-uid-staff');
    const r = await recibirPagoPersona(staff, { concesionIds: ['con-V-T1', 'con-V-T2'], monto: 1000, metodo: 'tarjeta', referencia: 'T-CLAUDE-21', caja: CAJA, fechaDia: HOY, perfil: perfil('staff'), equipo: 'claude_prueba', metodosDinero: DINERO, pideReferencia: (m: string) => m !== 'efectivo', ventaDe: [{ ...ANA, monto: 600 }, { ...BEA, monto: 400 }] });
    expect(r.ok, !r.ok ? r.error : '').toBe(true);
    if (!r.ok) return;
    expect(r.ticket.reparto.map(x => [x.concesionId, x.monto])).toEqual([['con-V-T1', 700], ['con-V-T2', 300]]);
    for (const [p, m] of [['claude-prueba-ana', 600], ['claude-prueba-bea', 400]] as const) {
      expect(await leer(staff, 'comprasBrillo', idCompraReventa(r.ticket.folioAbono, p))).toMatchObject({ normal: m, concesion: { foliosVenta: ['V-T1', 'V-T2'] } });
    }
    const turno = (await leer(staff, 'brilloTurnosCaja', TURNO))!;
    const abonos = turno.abonosConcesion as AbonoTurno[];
    expect(abonos).toHaveLength(2);
    const corte = calcularCorte({ fondoInicial: 500, movimientos: [], abonosConcesion: abonos }, []);
    expect(corte.abonosConcesion).toEqual({ monto: 1300, abonos: 2, porMetodo: { efectivo: 300, tarjeta: 1000 } });
    expect(promedioDineroPorDia([], [{ fecha: HOY, abonosConcesion: abonos }]).total).toBe(1300);
    // Puntos del mes: Ana 250 + 600, Bea 400; la titular nada.
    const todas = (await getDocs(collection(como('claude-uid-admin'), 'comprasBrillo'))).docs.map(d => d.data());
    const mk = HOY.slice(0, 7);
    const pts = puntosDelMesPorPersona(todas, mk);
    expect(pts.get('claude-prueba-ana')?.mes).toBe(850);
    expect(pts.get('claude-prueba-bea')?.mes).toBe(400);
    expect(pts.has(TITULAR)).toBe(false);
  });

  it('Pasar a emprendedora (Admin) en un abono sin emprendedora, sin pasarse del monto', async () => {
    // Abono de 500 a la concesión 2 sin emprendedora.
    const staff = como('claude-uid-staff');
    const ab = await registrarAbono(staff, { ...baseUna, concesionId: 'con-V-T2', monto: 500, metodo: 'efectivo' });
    expect(ab.ok, !ab.ok ? ab.error : '').toBe(true);
    if (!ab.ok) return;
    const admin = como('claude-uid-admin');
    const cs = (await getDocs(query(collection(admin, 'concesiones'), where('personaId', '==', TITULAR)))).docs.map(d => normalizarConcesion(d.id, d.data()));
    const abono = abonosPorFolio(cs).find(a => a.folioAbono === ab.ticket.folioAbono)!;
    expect(abono.monto).toBe(500);
    const base = { titularId: TITULAR, titularNombre: 'Titular Demo', abono, equipo: 'claude_prueba' };
    expect((await pasarAEmprendedora(staff, { ...base, renglones: [{ ...ANA, monto: 100 }], perfil: perfil('staff') })).ok).toBe(false); // solo Admin
    const uno = await pasarAEmprendedora(admin, { ...base, renglones: [{ ...ANA, monto: 300 }], perfil: perfil('admin') });
    expect(uno.ok, !uno.ok ? uno.error : '').toBe(true);
    const demas = await pasarAEmprendedora(admin, { ...base, renglones: [{ ...BEA, monto: 200.01 }], perfil: perfil('admin') });
    expect(!demas.ok && demas.error).toMatch(/no puede pasar de 200.00/);
    const repetida = await pasarAEmprendedora(admin, { ...base, renglones: [{ ...ANA, monto: 10 }], perfil: perfil('admin') });
    expect(!repetida.ok && repetida.error).toMatch(/ya tiene compra/);
    const dos = await pasarAEmprendedora(admin, { ...base, renglones: [{ ...BEA, monto: 200 }], perfil: perfil('admin') });
    expect(dos.ok && dos.asignado).toBe(500);
    const lleno = await pasarAEmprendedora(admin, { ...base, renglones: [{ personaId: 'claude-prueba-titular2', personaNombre: 'X', monto: 1 }], perfil: perfil('admin') });
    expect(lleno.ok).toBe(false);
    expect(await leer(admin, 'comprasBrillo', idCompraReventa(abono.folioAbono, 'claude-prueba-ana'))).toMatchObject({ normal: 300, fechaCuenta: abono.fecha });
    const aud = (await getDocs(collection(admin, 'auditoria'))).docs.map(d => d.data()).filter(a => a.accion === 'pasar_abono_a_emprendedora');
    expect(aud).toHaveLength(2);
    // El turno no cambió por pasarlo: el dinero ya había entrado una vez.
    expect(((await leer(admin, 'brilloTurnosCaja', TURNO))!.abonosConcesion as AbonoTurno[]).length).toBe(3);
  });

  it('Admin la marca "No cuenta" y vuelve a contar (mecanismo de siempre)', async () => {
    const admin = como('claude-uid-admin');
    const ids = (await getDocs(query(collection(admin, 'comprasBrillo'), where('personaId', '==', 'claude-prueba-bea')))).docs.map(d => d.id);
    const id = ids[0];
    expect(await marcarNoCuenta(admin, id, 'claude_prueba: no era de ella', perfil('admin'), 'claude_prueba')).toBeNull();
    expect(await leer(admin, 'comprasBrillo', id)).toMatchObject({ estado: 'rechazada', fechaCuenta: null });
    const libro = new ComprasBrillo(new Map((await getDocs(collection(admin, 'comprasBrillo'))).docs.map(d => [d.id, d.data() as DocCompra])));
    expect(libro.ventasDe('claude-prueba-bea').length).toBe(ids.length - 1);
    expect(await volverAContar(admin, id, perfil('admin'), 'claude_prueba')).toBeNull();
    expect(await leer(admin, 'comprasBrillo', id)).toMatchObject({ estado: 'confirmada' });
  });
});
