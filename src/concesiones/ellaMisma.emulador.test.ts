// Buscar abono por folio y "Le cuenta a ella misma" (con periodo) contra el EMULADOR de Firestore, con
// las reglas del portal (firestore.rules de -mw-joyeria-portal). Nunca contra
// la base real: proyecto propio "claude-prueba-reglas" y solo 127.0.0.1.
//
//   FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 REGLAS_PORTAL=../-mw-joyeria-portal/firestore.rules npx vitest run src/concesiones/ellaMisma.emulador.test.ts
//
// Sin esas dos variables se salta. Datos inventados "claude_prueba".
import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { deleteApp, initializeApp } from 'firebase/app';
import { collection, connectFirestoreEmulator, doc, getDoc, getDocs, getFirestore, query, where, type Firestore } from 'firebase/firestore';
import type { PerfilUsuario } from '../sesion/perfil';
import { ComprasBrillo, type DocCompra } from '../compras/modelo';
import { marcarNoCuenta, volverAContar } from '../apartados/correcciones';
import { normalizarConcesion, pasarAEmprendedora, quincenaYaPagada, registrarAbono } from './acciones';
import { buscarAbono, leerFolioAbono } from './buscarAbono';
import { abonosPorFolio, idCompraReventa, periodoComision, primerDiaPeriodo } from './reventa';
import { fechaCuentaDe } from '../compras/modelo';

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


describe.skipIf(!correr)('Abonos: buscar por folio y "Le cuenta a ella misma" (emulador, reglas del portal)', () => {
  beforeAll(async () => {
    const r = await fetch(`http://${HOST}/emulator/v1/projects/${PROYECTO}:securityRules`, { method: 'PUT', body: JSON.stringify({ rules: { files: [{ name: 'firestore.rules', content: readFileSync(REGLAS!, 'utf8') }] } }) });
    expect(r.ok).toBe(true);
    await fetch(`http://${HOST}/emulator/v1/projects/${PROYECTO}/databases/(default)/documents`, { method: 'DELETE' });
    await sembrar('/users/claude-uid-admin', { rol: 'admin', usuario: 'admin.demo', nombre: 'Admin Demo', activa: true });
    await sembrar('/users/claude-uid-staff', { rol: 'staff', usuario: 'staff.demo', nombre: 'Staff Demo', activa: true });
    await sembrar('/users/claude-uid-encargado', { rol: 'encargado', usuario: 'encargado.demo', nombre: 'Encargado Demo', activa: true });
    await sembrar(`/brilloTurnosCaja/${TURNO}`, { fecha: HOY, caja: CAJA, estado: 'abierta', fondoInicial: 500, abiertaPor: { uid: 'claude-uid-staff', nombre: 'Staff Demo', rol: 'staff' }, abiertaEn: `${HOY}T15:00:00.000Z`, numVentas: 0, movimientos: [], cierre: null });
    const persona = (nombre: string, apellidos: string, estado = 'activa') => ({ nombre, apellidos, tipo: 'emprendedora', estado, liderId: 'claude-prueba-lider', telefono: '4440000000', claude_prueba: true });
    await sembrar(`/personas/${TITULAR}`, persona('Titular', 'Demo'));
    await sembrar('/personas/claude-prueba-ana', persona('Ana', 'Demo'));
    await sembrar('/concesiones/con-V-T1', concesion('V-T1', '2026-10-01', 1500));
    await sembrar('/concesiones/con-V-T2', concesion('V-T2', '2026-11-01', 800));
    return async () => { await Promise.all(apps.map(a => deleteApp(a))); };
  });

  const base = { caja: CAJA, fechaDia: HOY, perfil: perfil('staff'), equipo: 'claude_prueba', metodosDinero: DINERO, pideReferencia: (m: string) => m !== 'efectivo' };
  const abonoDe = async (db: Firestore, folio: string) => abonosPorFolio((await getDocs(query(collection(db, 'concesiones'), where('personaId', '==', TITULAR)))).docs.map(d => normalizarConcesion(d.id, d.data()))).find(a => a.folioAbono === folio)!;
  let folio1 = '';

  it('buscar "AB-000001" (o "ab-1") encuentra el abono; un folio que no existe, no', async () => {
    const ab = await registrarAbono(como('claude-uid-staff'), { ...base, concesionId: 'con-V-T1', monto: 1000, metodo: 'efectivo' });
    expect(ab.ok, !ab.ok ? ab.error : '').toBe(true);
    if (!ab.ok) return;
    folio1 = ab.ticket.folioAbono;
    for (const uid of ['claude-uid-staff', 'claude-uid-encargado', 'claude-uid-admin']) {
      const todas = (await getDocs(collection(como(uid), 'concesiones'))).docs.map(d => normalizarConcesion(d.id, d.data()));
      expect(buscarAbono(todas, leerFolioAbono('ab-1')!)).toMatchObject({ folioAbono: 'AB-000001', titularNombre: 'Titular Demo', monto: 1000, foliosVenta: ['V-T1'] });
      expect(buscarAbono(todas, leerFolioAbono('AB-000077')!)).toBeNull();
    }
  });

  it('Admin pasa $600 a la titular y $400 a otra: dos compras y asignado = 1000; no deja pasar de más; Staff/Encargado no', async () => {
    const admin = como('claude-uid-admin');
    const abono = await abonoDe(admin, folio1);
    const p = { titularId: TITULAR, titularNombre: 'Titular Demo', abono, equipo: 'claude_prueba' };
    const ella = { personaId: TITULAR, personaNombre: 'Titular Demo', monto: 600 };
    const ana = { ...ANA, monto: 400 };
    // Sin el flujo "ella misma", la titular no se puede elegir (como siempre).
    expect((await pasarAEmprendedora(admin, { ...p, renglones: [ella], perfil: perfil('admin') })).ok).toBe(false);
    expect((await pasarAEmprendedora(como('claude-uid-staff'), { ...p, renglones: [ella], perfil: perfil('staff'), incluirTitular: true })).ok).toBe(false);
    expect((await pasarAEmprendedora(como('claude-uid-encargado'), { ...p, renglones: [ella], perfil: { ...perfil('staff'), rol: 'encargado' } as PerfilUsuario, incluirTitular: true })).ok).toBe(false);
    const demas = await pasarAEmprendedora(admin, { ...p, renglones: [{ ...ella, monto: 700 }, ana], perfil: perfil('admin'), incluirTitular: true });
    expect(!demas.ok && demas.error).toMatch(/no puede pasar de 1000.00/);
    const r = await pasarAEmprendedora(admin, { ...p, renglones: [ella, ana], perfil: perfil('admin'), incluirTitular: true, periodo: periodoComision(abono.fecha) });
    expect(r.ok && r.asignado, !r.ok ? r.error : '').toBe(1000);
    expect(await leer(admin, 'comprasBrillo', idCompraReventa(folio1, TITULAR))).toMatchObject({ tipo: 'venta', normal: 600, souvenir: 0, estado: 'confirmada', fechaCuenta: abono.fecha, paraTitular: true, concesion: { titularId: TITULAR, folioAbono: folio1 } });
    expect(await leer(admin, 'comprasBrillo', idCompraReventa(folio1, 'claude-prueba-ana'))).toMatchObject({ normal: 400, fechaCuenta: abono.fecha });
    expect(await leer(admin, 'brilloReventaAbonos', folio1)).toMatchObject({ asignado: 1000, monto: 1000 });
    const otra = await pasarAEmprendedora(admin, { ...p, renglones: [{ ...ANA, personaId: 'claude-prueba-otra', monto: 1 }], perfil: perfil('admin'), incluirTitular: true });
    expect(otra.ok).toBe(false);
    const aud = (await getDocs(collection(admin, 'auditoria'))).docs.map(d => d.data()).filter(a => a.accion === 'abono_cuenta_a_ella_misma');
    expect(aud).toHaveLength(1);
    expect(String(aud[0].descripcion)).toContain(`Abono ${folio1} de Titular Demo: $600.00 le cuenta a ella misma (periodo Dic 2026 P2). Motivo: joyería pagada para vender.`);
  });

  it('la concesión original sigue sin contar: solo la compra del abono le cuenta a la titular', async () => {
    const admin = como('claude-uid-admin');
    const libro = new ComprasBrillo(new Map((await getDocs(collection(admin, 'comprasBrillo'))).docs.map(d => [d.id, d.data() as DocCompra])));
    const suyas = libro.ventasDe(TITULAR);
    expect(suyas.map(c => c.folio)).toEqual([folio1]);
    expect(suyas[0].normal).toBe(600);
  });

  it('eligiendo otro periodo: cuenta en ese, "No cuenta" y "Volver a contar" no lo regresan a la fecha del abono', async () => {
    const ab = await registrarAbono(como('claude-uid-staff'), { ...base, concesionId: 'con-V-T2', monto: 300, metodo: 'efectivo' });
    expect(ab.ok).toBe(true);
    if (!ab.ok) return;
    const admin = como('claude-uid-admin');
    const abono = await abonoDe(admin, ab.ticket.folioAbono);
    // El periodo de enero 2027 ya está pagado: la pantalla avisa antes de guardar.
    await sembrar('/comisionesPagos/claude-prueba-pago', { periodo: '2027-01', estado: 'pagada', liderId: 'claude-prueba-lider' });
    expect(await quincenaYaPagada(admin, '2027-01')).toBe(true);
    expect(await quincenaYaPagada(admin, periodoComision(abono.fecha))).toBe(false);
    const r = await pasarAEmprendedora(admin, { titularId: TITULAR, titularNombre: 'Titular Demo', abono, equipo: 'claude_prueba', renglones: [{ personaId: TITULAR, personaNombre: 'Titular Demo', monto: 300 }], perfil: perfil('admin'), incluirTitular: true, periodo: '2027-01' });
    expect(r.ok, !r.ok ? r.error : '').toBe(true);
    const id = idCompraReventa(ab.ticket.folioAbono, TITULAR);
    const c = await leer(admin, 'comprasBrillo', id);
    expect(c).toMatchObject({ fechaCuenta: primerDiaPeriodo('2027-01'), periodoElegido: '2027-01', paraTitular: true, fechaCuentaManual: { fecha: primerDiaPeriodo('2027-01'), fechaAntes: abono.fecha } });
    expect(fechaCuentaDe(c as never, abono.fecha)).toBe(primerDiaPeriodo('2027-01'));
    expect(await marcarNoCuenta(admin, id, 'claude_prueba: revisión', perfil('admin'), 'claude_prueba')).toBeNull();
    expect(await leer(admin, 'comprasBrillo', id)).toMatchObject({ estado: 'rechazada', fechaCuenta: null });
    expect(await volverAContar(admin, id, perfil('admin'), 'claude_prueba')).toBeNull();
    expect(await leer(admin, 'comprasBrillo', id)).toMatchObject({ estado: 'confirmada', fechaCuenta: primerDiaPeriodo('2027-01') });
    const reg = await leer(admin, 'brilloReventaAbonos', ab.ticket.folioAbono);
    expect(reg!.renglones[0]).toMatchObject({ paraTitular: true, periodo: '2027-01', periodoAbono: periodoComision(abono.fecha) });
  });
});
