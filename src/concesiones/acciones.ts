// Concesiones en Firestore: leer, abonar (Caja), cancelar y pasar las de antes.
// Las reglas viven en firestore.rules del portal (concesiones/{id}).
import { useEffect, useState } from 'react';
import { FirebaseError } from 'firebase/app';
import { collection, doc, getDocs, onSnapshot, query, runTransaction, serverTimestamp, where, writeBatch, type Firestore } from '../datos/firestore';
import type { PerfilUsuario } from '../sesion/perfil';
import { conOrigen, nuevoRegistroActividad } from '../pagina/actividad';
import { COLECCION_TURNOS, idTurno, type IdCaja } from '../caja/turno';
import { COLECCION_CONTADORES, COLECCION_REFERENCIAS, COLECCION_VENTAS } from '../venta/registrarVenta';
import {
  COL_CONCESIONES, CONTADOR_ABONOS, METODO_CONCESION, METODO_CREDITO, concesionesAnteriores, conAbono, deudaDe, folioAbono, nuevaConcesion,
  problemaAbono, problemaPagoPersona, repartirPago,
  type AbonoConcesion, type AbonoTurno, type Concesion, type ConcesionAnterior, type DevolucionConcesion, type RepartoPago, type VentaConConcesion
} from './modelo';
import {
  COL_REVENTA_ABONOS, MOTIVO_ELLA_MISMA, compraDeReventa, idCompraReventa, periodoComision, primerDiaPeriodo, problemaReventa, renglonesLlenos, sumaReventa, textoPeriodo,
  type AbonoDeTitular, type OrigenConcesion, type RenglonReventa, type ReventaAbono
} from './reventa';
import { COL_COMPRAS } from '../compras/modelo';
import { avisarCompra } from '../compras/avisoCompra';
import type { Transaction } from '../datos/firestore';

const r2 = (n: number) => Math.round(n * 100) / 100;

// ------------------------------------------------------------ "¿Esta venta es de otra emprendedora?"

class ErrorReventa extends Error {}

/** Lee (dentro de la transacción, antes de escribir) a las e/l de los renglones: tienen que existir y estar activas. */
async function leerPersonasReventa(tx: Transaction, db: Firestore, rs: RenglonReventa[]): Promise<RenglonReventa[]> {
  const out: RenglonReventa[] = [];
  for (const r of rs) {
    const s = await tx.get(doc(db, 'personas', r.personaId));
    if (!s.exists() || String(s.data().estado ?? 'activa') !== 'activa') throw new ErrorReventa(`${r.personaNombre || 'Esa emprendedora'} no está activa. Primero dala de alta en Emprendedoras.`);
    const d = s.data();
    const nombre = [d.nombre, d.apellidos].filter(Boolean).join(' ').trim() || r.personaNombre;
    out.push({ personaId: r.personaId, personaNombre: nombre, monto: r.monto });
  }
  return out;
}

/** Escribe las compras de las e/l, el registro del abono (lo asignado) y su Actividad. Va DESPUÉS de todas las lecturas. */
function escribirReventa(tx: Transaction, db: Firestore, d: {
  rs: RenglonReventa[]; origen: OrigenConcesion; fechaAbono: string; montoAbono: number; antes: ReventaAbono | null; perfil: PerfilUsuario; equipo: string; accion: string;
  /** Periodo en que cuentan TODOS los renglones de este paso (null: el de la fecha del abono). */
  periodo?: string | null;
}) {
  const en = new Date();
  const periodoAbono = periodoComision(d.fechaAbono);
  const periodo = d.periodo || periodoAbono;
  for (const r of d.rs) tx.set(doc(db, COL_COMPRAS, idCompraReventa(d.origen.folioAbono, r.personaId)), compraDeReventa(r, { origen: d.origen, fechaAbono: d.fechaAbono, por: d.perfil.nombre, porRol: d.perfil.rol, en: en.toISOString(), periodo }));
  // El periodo se anota en el renglón solo cuando se eligió (pasar un abono ya hecho).
  const conPeriodo = d.periodo != null && !!periodo;
  const registro: ReventaAbono = {
    folioAbono: d.origen.folioAbono, titularId: d.origen.titularId, titularNombre: d.origen.titularNombre, monto: d.montoAbono,
    asignado: r2((d.antes?.asignado ?? 0) + sumaReventa(d.rs)),
    renglones: [...(d.antes?.renglones ?? []), ...d.rs.map(r => ({
      ...r, en: en.toISOString(), por: d.perfil.nombre,
      ...(r.personaId === d.origen.titularId ? { paraTitular: true } : {}),
      ...(conPeriodo ? { periodo: periodo!, ...(periodoAbono && periodoAbono !== periodo ? { periodoAbono } : {}) } : {})
    }))],
    foliosVenta: d.origen.foliosVenta, concesionIds: d.origen.concesionIds, fecha: d.fechaAbono
  };
  tx.set(doc(db, COL_REVENTA_ABONOS, d.origen.folioAbono), registro);
  const tp = conPeriodo ? textoPeriodo(periodo, periodoAbono) : '';
  const propia = d.rs.find(r => r.personaId === d.origen.titularId);
  const otras = d.rs.filter(r => r.personaId !== d.origen.titularId);
  const partes: string[] = [];
  if (propia) partes.push(`Abono ${d.origen.folioAbono} de ${d.origen.titularNombre}: ${pesos(propia.monto)} le cuenta a ella misma${tp}. Motivo: ${MOTIVO_ELLA_MISMA}.`);
  if (otras.length) {
    const lista = otras.map(r => `${r.personaNombre} ${pesos(r.monto)}`).join(', ');
    partes.push(`Abono ${d.origen.folioAbono} de la concesión de ${d.origen.titularNombre} (venta ${d.origen.foliosVenta.join(', ')}): cuenta como compra de ${lista}${tp}.${propia ? '' : ` No cuenta para ${d.origen.titularNombre}.`}`);
  }
  const reg = nuevoRegistroActividad(d.perfil, 'caja', propia ? 'abono_cuenta_a_ella_misma' : d.accion, conOrigen(partes.join(' '), d.equipo), d.equipo, en);
  tx.set(doc(db, 'auditoria', reg.id), reg);
}

/** Después de guardar: recalcula puntos y Plan MW de cada e/l (igual que una venta de caja). */
const avisarReventa = (rs: RenglonReventa[], fecha: string) => rs.forEach(r => avisarCompra(r.personaId, fecha));

export function normalizarConcesion(id: string, d: Record<string, unknown>): Concesion {
  const total = Number(d.total) || 0;
  const pagado = Number(d.pagado) || 0;
  return {
    id,
    personaId: String(d.personaId ?? ''),
    personaNombre: String(d.personaNombre ?? ''),
    folioVenta: String(d.folioVenta ?? ''),
    fecha: String(d.fecha ?? ''),
    piezas: Array.isArray(d.piezas) ? (d.piezas as Concesion['piezas']) : [],
    total,
    abonos: Array.isArray(d.abonos) ? (d.abonos as AbonoConcesion[]) : [],
    pagado,
    saldo: Number(d.saldo ?? total - pagado) || 0,
    estado: d.estado === 'pagada' || d.estado === 'cancelada' || d.estado === 'devuelta' ? d.estado : 'abierta',
    devoluciones: Array.isArray(d.devoluciones) ? (d.devoluciones as DevolucionConcesion[]) : [],
    creadaPor: String(d.creadaPor ?? ''),
    notas: String(d.notas ?? ''),
    ...(d.motivoCancelacion ? { motivoCancelacion: String(d.motivoCancelacion), canceladaPor: String(d.canceladaPor ?? ''), canceladaEn: String(d.canceladaEn ?? '') } : {})
  };
}

export type EstadoConcesiones = { estado: 'cargando' } | { estado: 'error' } | { estado: 'listo'; concesiones: Concesion[] };

/** Concesiones abiertas (pantalla Concesiones), en vivo. */
export function useConcesionesAbiertas(db: Firestore): EstadoConcesiones {
  const [e, setE] = useState<EstadoConcesiones>({ estado: 'cargando' });
  useEffect(() => onSnapshot(query(collection(db, COL_CONCESIONES), where('estado', '==', 'abierta')),
    s => setE({ estado: 'listo', concesiones: s.docs.map(d => normalizarConcesion(d.id, d.data())).sort((a, b) => a.fecha.localeCompare(b.fecha)) }),
    () => setE({ estado: 'error' })), [db]);
  return e;
}

/** Todas las de una persona (ficha de Emprendedoras/Líderes), en vivo. */
export function useConcesionesDe(db: Firestore, personaId: string | null): EstadoConcesiones {
  const [e, setE] = useState<EstadoConcesiones>({ estado: 'cargando' });
  useEffect(() => {
    if (!personaId) { setE({ estado: 'listo', concesiones: [] }); return; }
    return onSnapshot(query(collection(db, COL_CONCESIONES), where('personaId', '==', personaId)),
      s => setE({ estado: 'listo', concesiones: s.docs.map(d => normalizarConcesion(d.id, d.data())).sort((a, b) => b.fecha.localeCompare(a.fecha)) }),
      () => setE({ estado: 'error' }));
  }, [db, personaId]);
  return e;
}

export interface TicketAbono {
  folioAbono: string;
  fecha: string;
  caja: IdCaja;
  personaNombre: string;
  folioVenta: string;
  total: number;
  monto: number;
  metodo: string;
  referencia?: string;
  pagadoAntes: number;
  saldoQueda: number;
  liquidada: boolean;
  por: string;
  /** "¿Esta venta es de otra emprendedora?": a quién le cuenta como compra. */
  ventaDe?: RenglonReventa[];
}

/**
 * Registra un abono: caja abierta, concesión abierta, monto ≤ saldo y solo
 * en dinero. En UNA transacción: el abono en la concesión (con la cuenta
 * exacta que revisa la regla), el abono en el turno de la caja (así entra a
 * su corte), el folio consecutivo y la referencia (no se puede repetir).
 * No cuenta para Plan MW de la titular. Con `ventaDe` (otras e/l que
 * vendieron las piezas), en la MISMA transacción crea la compra de cada una
 * (ver reventa.ts).
 */
export async function registrarAbono(db: Firestore, d: {
  concesionId: string; monto: number; metodo: string; referencia?: string; caja: IdCaja; fechaDia: string;
  perfil: PerfilUsuario; equipo: string; metodosDinero: string[]; pideReferencia: (m: string) => boolean; ventaDe?: RenglonReventa[];
}): Promise<{ ok: true; ticket: TicketAbono } | { ok: false; error: string }> {
  const monto = r2(d.monto);
  const referencia = d.referencia?.trim() ?? '';
  if (d.pideReferencia(d.metodo) && !referencia) return { ok: false, error: 'Escribe el número de referencia del pago.' };
  const ventaDe = renglonesLlenos(d.ventaDe ?? []);
  const turnoId = idTurno(d.fechaDia, d.caja);
  const refPago = referencia ? doc(db, COLECCION_REFERENCIAS, `${d.metodo}_${referencia}`) : null;
  try {
    const ticket = await runTransaction(db, async tx => {
      const turnoRef = doc(db, COLECCION_TURNOS, turnoId);
      const conRef = doc(db, COL_CONCESIONES, d.concesionId);
      const contRef = doc(db, COLECCION_CONTADORES, CONTADOR_ABONOS);
      const [turno, con, cont, ref] = [await tx.get(turnoRef), await tx.get(conRef), await tx.get(contRef), refPago ? await tx.get(refPago) : null];
      const reventa = await leerPersonasReventa(tx, db, ventaDe);
      if (!turno.exists() || turno.data().estado !== 'abierta') throw new Error('Para recibir un abono, la caja tiene que estar abierta.');
      if (!con.exists()) throw new Error('Esa concesión ya no existe.');
      if (ref?.exists()) throw new Error(`Esa referencia ya se registró antes (folio ${String(ref.data().folio ?? '?')}). Revisa el comprobante.`);
      const c = normalizarConcesion(con.id, con.data());
      const problema = problemaAbono(c, monto, d.metodo, d.metodosDinero) ?? problemaReventa(reventa, monto, c.personaId);
      if (problema) throw new Error(problema);
      const numero = Number(cont.exists() ? cont.data().siguiente : 1) || 1;
      const fecha = new Date().toISOString();
      const abono: AbonoConcesion = { monto, metodo: d.metodo, folioAbono: folioAbono(numero), caja: turnoId, por: d.perfil.nombre, fecha };
      const despues = conAbono(c, abono);
      tx.update(conRef, { abonos: despues.abonos, pagado: despues.pagado, saldo: despues.saldo, ...(despues.estado !== c.estado ? { estado: despues.estado } : {}) });
      const enTurno: AbonoTurno = {
        folioAbono: abono.folioAbono, concesionId: c.id, personaNombre: c.personaNombre, monto, metodo: d.metodo,
        ...(referencia ? { referencia } : {}), saldoQueda: r2(despues.saldo), por: d.perfil.nombre, fecha, ...(reventa.length ? { ventaDe: reventa } : {})
      };
      tx.update(turnoRef, { abonosConcesion: [...((turno.data().abonosConcesion as AbonoTurno[] | undefined) ?? []), enTurno] });
      tx.set(contRef, { siguiente: numero + 1 }, { merge: true });
      if (refPago) tx.set(refPago, { metodo: d.metodo, referencia, monto, folio: abono.folioAbono, fechaDia: d.fechaDia, fecha: serverTimestamp() });
      const reg = nuevoRegistroActividad(d.perfil, 'caja', 'abono_concesion', conOrigen(`Abono ${abono.folioAbono} de ${c.personaNombre} a la concesión ${c.folioVenta}: $${monto.toFixed(2)} (${d.metodo}). Queda $${r2(despues.saldo).toFixed(2)}.`, d.equipo), d.equipo, new Date());
      tx.set(doc(db, 'auditoria', reg.id), reg);
      if (reventa.length) escribirReventa(tx, db, {
        rs: reventa, fechaAbono: fecha, montoAbono: monto, antes: null, perfil: d.perfil, equipo: d.equipo, accion: 'compra_por_concesion',
        origen: { titularId: c.personaId, titularNombre: c.personaNombre, folioAbono: abono.folioAbono, foliosVenta: [c.folioVenta], concesionIds: [c.id] }
      });
      return {
        folioAbono: abono.folioAbono, fecha, caja: d.caja, personaNombre: c.personaNombre, folioVenta: c.folioVenta, total: c.total, monto,
        metodo: d.metodo, ...(referencia ? { referencia } : {}), pagadoAntes: c.pagado, saldoQueda: r2(despues.saldo), liquidada: despues.estado === 'pagada', por: d.perfil.nombre,
        ...(reventa.length ? { ventaDe: reventa } : {})
      } satisfies TicketAbono;
    });
    if (ticket.ventaDe) avisarReventa(ticket.ventaDe, ticket.fecha);
    return { ok: true, ticket };
  } catch (e) {
    if (e instanceof FirebaseError) return { ok: false, error: e.code === 'permission-denied' ? 'Firebase rechazó el abono. Revisa tu permiso y que la concesión siga abierta.' : 'No se pudo guardar el abono. Revisa tu conexión.' };
    return { ok: false, error: e instanceof Error ? e.message : 'No se pudo guardar el abono.' };
  }
}

export interface TicketPagoPersona {
  folioAbono: string;
  fecha: string;
  caja: IdCaja;
  personaNombre: string;
  monto: number;
  metodo: string;
  referencia?: string;
  deudaAntes: number;
  deudaQueda: number;
  reparto: RepartoPago[];
  por: string;
  ventaDe?: RenglonReventa[];
}

const mismoReparto = (a: RepartoPago[], b: RepartoPago[]) =>
  a.length === b.length && a.every((x, i) => x.concesionId === b[i].concesionId && Math.abs(x.monto - b[i].monto) < 0.005);
const pesos = (n: number) => `$${n.toFixed(2)}`;

/**
 * "Recibir pago" a nombre de la persona: reparte el monto de la concesión más
 * vieja a la más nueva. En UNA transacción: un solo folio (un número del
 * contador), un abono en cada concesión que toca (con el mismo folio y la
 * misma forma que registrarAbono, para que pase abonoValido), la referencia
 * una vez, UNA sola entrada en el turno con el monto completo (el corte y
 * "Dinero que entró" la suman una vez; el reparto va dentro) y un registro
 * en auditoria. `esperado`: el reparto que vio quien cobra; si las
 * concesiones cambiaron mientras tanto, no guarda nada y pide revisar.
 * No crea comprasBrillo: no cuenta para Plan MW ni comisiones.
 */
export async function recibirPagoPersona(db: Firestore, d: {
  concesionIds: string[]; monto: number; metodo: string; referencia?: string; caja: IdCaja; fechaDia: string;
  perfil: PerfilUsuario; equipo: string; metodosDinero: string[]; pideReferencia: (m: string) => boolean; esperado?: RepartoPago[]; ventaDe?: RenglonReventa[];
}): Promise<{ ok: true; ticket: TicketPagoPersona } | { ok: false; error: string }> {
  const monto = r2(d.monto);
  const referencia = d.referencia?.trim() ?? '';
  const ventaDe = renglonesLlenos(d.ventaDe ?? []);
  if (d.pideReferencia(d.metodo) && !referencia) return { ok: false, error: 'Escribe el número de referencia del pago.' };
  if (!d.concesionIds.length) return { ok: false, error: 'Esta persona no tiene concesiones abiertas.' };
  const turnoId = idTurno(d.fechaDia, d.caja);
  const refPago = referencia ? doc(db, COLECCION_REFERENCIAS, `${d.metodo}_${referencia}`) : null;
  try {
    const ticket = await runTransaction(db, async tx => {
      const turnoRef = doc(db, COLECCION_TURNOS, turnoId);
      const contRef = doc(db, COLECCION_CONTADORES, CONTADOR_ABONOS);
      const turno = await tx.get(turnoRef);
      const cont = await tx.get(contRef);
      const ref = refPago ? await tx.get(refPago) : null;
      const snaps = [];
      for (const id of new Set(d.concesionIds)) snaps.push(await tx.get(doc(db, COL_CONCESIONES, id)));
      const reventa = await leerPersonasReventa(tx, db, ventaDe);
      if (!turno.exists() || turno.data().estado !== 'abierta') throw new Error('Para recibir un pago, la caja tiene que estar abierta.');
      if (ref?.exists()) throw new Error(`Esa referencia ya se registró antes (folio ${String(ref.data().folio ?? '?')}). Revisa el comprobante.`);
      const cs = snaps.filter(s => s.exists()).map(s => normalizarConcesion(s.id, s.data()!)).filter(c => c.estado === 'abierta');
      if (!cs.length) throw new Error('Esta persona ya no tiene concesiones abiertas.');
      if (new Set(cs.map(c => c.personaId)).size > 1) throw new Error('Las concesiones no son de la misma persona.');
      const deudaAntes = deudaDe(cs);
      const problema = problemaPagoPersona(deudaAntes, monto, d.metodo, d.metodosDinero) ?? problemaReventa(reventa, monto, cs[0].personaId);
      if (problema) throw new Error(problema);
      const reparto = repartirPago(cs, monto);
      if (d.esperado && !mismoReparto(reparto, d.esperado)) throw new Error('Sus concesiones cambiaron mientras tanto. Cierra y vuelve a abrir «Recibir pago» para ver el reparto nuevo.');
      const numero = Number(cont.exists() ? cont.data().siguiente : 1) || 1;
      const folio = folioAbono(numero);
      const fecha = new Date().toISOString();
      for (const r of reparto) {
        const c = cs.find(x => x.id === r.concesionId)!;
        const abono: AbonoConcesion = { monto: r.monto, metodo: d.metodo, folioAbono: folio, caja: turnoId, por: d.perfil.nombre, fecha };
        const despues = conAbono(c, abono);
        r.saldoQueda = r2(despues.saldo);
        tx.update(doc(db, COL_CONCESIONES, c.id), { abonos: despues.abonos, pagado: despues.pagado, saldo: despues.saldo, ...(despues.estado !== c.estado ? { estado: despues.estado } : {}) });
      }
      const deudaQueda = r2(Math.max(0, deudaAntes - monto));
      const c0 = cs[0];
      const enTurno: AbonoTurno = {
        folioAbono: folio, concesionId: reparto[0].concesionId, personaId: c0.personaId, personaNombre: c0.personaNombre, monto, metodo: d.metodo,
        ...(referencia ? { referencia } : {}), saldoQueda: deudaQueda, por: d.perfil.nombre, fecha, reparto, ...(reventa.length ? { ventaDe: reventa } : {})
      };
      tx.update(turnoRef, { abonosConcesion: [...((turno.data().abonosConcesion as AbonoTurno[] | undefined) ?? []), enTurno] });
      tx.set(contRef, { siguiente: numero + 1 }, { merge: true });
      if (refPago) tx.set(refPago, { metodo: d.metodo, referencia, monto, folio, fechaDia: d.fechaDia, fecha: serverTimestamp() });
      const detalle = reparto.map(r => `${r.concesionId} (venta ${r.folioVenta}): ${pesos(r.monto)}, queda ${pesos(r.saldoQueda)}`).join('; ');
      const texto = `Pago ${folio} de ${c0.personaNombre} a sus concesiones: ${pesos(monto)} (${d.metodo}). Reparto: ${detalle}. Debía ${pesos(deudaAntes)}, queda ${pesos(deudaQueda)}.`;
      const reg = nuevoRegistroActividad(d.perfil, 'caja', 'pago_concesiones_persona', conOrigen(texto, d.equipo), d.equipo, new Date());
      tx.set(doc(db, 'auditoria', reg.id), reg);
      if (reventa.length) escribirReventa(tx, db, {
        rs: reventa, fechaAbono: fecha, montoAbono: monto, antes: null, perfil: d.perfil, equipo: d.equipo, accion: 'compra_por_concesion',
        origen: { titularId: c0.personaId, titularNombre: c0.personaNombre, folioAbono: folio, foliosVenta: reparto.map(r => r.folioVenta), concesionIds: reparto.map(r => r.concesionId) }
      });
      return {
        folioAbono: folio, fecha, caja: d.caja, personaNombre: c0.personaNombre, monto, metodo: d.metodo, ...(referencia ? { referencia } : {}),
        deudaAntes, deudaQueda, reparto, por: d.perfil.nombre, ...(reventa.length ? { ventaDe: reventa } : {})
      } satisfies TicketPagoPersona;
    });
    if (ticket.ventaDe) avisarReventa(ticket.ventaDe, ticket.fecha);
    return { ok: true, ticket };
  } catch (e) {
    if (e instanceof FirebaseError) return { ok: false, error: e.code === 'permission-denied' ? 'Firebase rechazó el pago. Revisa tu permiso y que las concesiones sigan abiertas.' : 'No se pudo guardar el pago. Revisa tu conexión.' };
    return { ok: false, error: e instanceof Error ? e.message : 'No se pudo guardar el pago.' };
  }
}

/**
 * Solo Administración: "Pasar a emprendedora" en un abono ya hecho. Mismos
 * renglones; no pasa del monto del abono menos lo ya asignado (lo lleva
 * brilloReventaAbonos/{folio}, que se lee dentro de la transacción). Cada
 * compra cuenta en la fecha del abono. Queda en Actividad.
 */
export async function pasarAEmprendedora(db: Firestore, d: {
  titularId: string; titularNombre: string; abono: AbonoDeTitular; renglones: RenglonReventa[]; perfil: PerfilUsuario; equipo: string;
  /** "Le cuenta a ella misma": la titular puede ser uno de los renglones. */
  incluirTitular?: boolean;
  /** Periodo en que cuentan los renglones (por omisión el de la fecha del abono). */
  periodo?: string | null;
}): Promise<{ ok: true; asignado: number } | { ok: false; error: string }> {
  if (d.perfil.rol !== 'admin') return { ok: false, error: 'Solo Administración puede pasar un abono a otra emprendedora.' };
  const rs = renglonesLlenos(d.renglones);
  if (!rs.length) return { ok: false, error: 'Agrega al menos una emprendedora con su monto.' };
  const folio = d.abono.folioAbono;
  try {
    const r = await runTransaction(db, async tx => {
      const regRef = doc(db, COL_REVENTA_ABONOS, folio);
      const reg = await tx.get(regRef);
      const cons = [];
      for (const id of d.abono.concesionIds) cons.push(await tx.get(doc(db, COL_CONCESIONES, id)));
      const ya = [];
      for (const x of rs) ya.push(await tx.get(doc(db, COL_COMPRAS, idCompraReventa(folio, x.personaId))));
      const reventa = await leerPersonasReventa(tx, db, rs);
      if (!d.incluirTitular && rs.some(x => x.personaId === d.titularId)) throw new ErrorReventa('La titular de la concesión no puede ser una de las emprendedoras.');
      // El abono, tal como quedó guardado en sus concesiones (no lo que dice la pantalla).
      let monto = 0, fecha = '';
      const foliosVenta: string[] = [];
      for (const s of cons) {
        if (!s.exists()) continue;
        const c = normalizarConcesion(s.id, s.data());
        if (c.personaId !== d.titularId) throw new ErrorReventa('Ese abono no es de esta persona.');
        for (const a of c.abonos.filter(a => a.folioAbono === folio)) { monto += a.monto; fecha = fecha || a.fecha; if (!foliosVenta.includes(c.folioVenta)) foliosVenta.push(c.folioVenta); }
      }
      monto = r2(monto);
      if (!(monto > 0) || !fecha) throw new ErrorReventa(`No se encontró el abono ${folio}.`);
      if (ya.some(s => s.exists())) throw new ErrorReventa('Una de esas emprendedoras ya tiene compra en este abono. Corrígela desde su historial.');
      const antes = reg.exists() ? (reg.data() as ReventaAbono) : null;
      const disponible = r2(monto - (antes?.asignado ?? 0));
      const problema = problemaReventa(reventa, disponible, d.titularId, undefined, !!d.incluirTitular);
      if (problema) throw new ErrorReventa(disponible <= 0.005 ? 'Este abono ya está asignado completo a emprendedoras.' : problema);
      escribirReventa(tx, db, {
        rs: reventa, fechaAbono: fecha, montoAbono: monto, antes, perfil: d.perfil, equipo: d.equipo, accion: 'pasar_abono_a_emprendedora', periodo: d.periodo ?? periodoComision(fecha),
        origen: { titularId: d.titularId, titularNombre: d.titularNombre, folioAbono: folio, foliosVenta, concesionIds: d.abono.concesionIds }
      });
      const per = d.periodo ?? periodoComision(fecha);
      const fechaCuenta = per && per !== periodoComision(fecha) ? primerDiaPeriodo(per) : fecha;
      return { reventa, fecha: fechaCuenta, asignado: r2((antes?.asignado ?? 0) + sumaReventa(reventa)) };
    });
    avisarReventa(r.reventa, r.fecha);
    return { ok: true, asignado: r.asignado };
  } catch (e) {
    if (e instanceof FirebaseError) return { ok: false, error: e.code === 'permission-denied' ? 'Firebase rechazó el cambio. Revisa tu permiso.' : 'No se pudo guardar. Revisa tu conexión.' };
    return { ok: false, error: e instanceof Error ? e.message : 'No se pudo guardar.' };
  }
}

/** Lo ya asignado de cada abono (para "Pasar a emprendedora"), en vivo. */
export function useReventaAbonos(db: Firestore, titularId: string | null): Map<string, ReventaAbono> | null {
  const [m, setM] = useState<Map<string, ReventaAbono> | null>(null);
  useEffect(() => {
    if (!titularId) { setM(new Map()); return; }
    return onSnapshot(query(collection(db, COL_REVENTA_ABONOS), where('titularId', '==', titularId)),
      s => setM(new Map(s.docs.map(x => [x.id, x.data() as ReventaAbono]))), () => setM(new Map()));
  }, [db, titularId]);
  return m;
}

/**
 * ¿Ya se registró el pago de comisiones de la quincena en que cuenta esa
 * fecha? (cualquier líder). Para avisar antes de pasar un abono viejo.
 */
export async function quincenaYaPagada(db: Firestore, periodo: string | null): Promise<boolean> {
  if (!periodo) return false;
  const s = await getDocs(query(collection(db, 'comisionesPagos'), where('periodo', '==', periodo)));
  return s.docs.some(x => ['pagada', 'cerrada'].includes(String(x.data().estado)));
}

/** Solo Administración. Las piezas NO regresan al inventario solas; queda en Actividad. */
export async function cancelarConcesion(db: Firestore, c: Concesion, motivo: string, perfil: PerfilUsuario, equipo: string): Promise<string | null> {
  if (perfil.rol !== 'admin') return 'Solo Administración puede cancelar una concesión.';
  if (!motivo.trim()) return 'Escribe el motivo de la cancelación.';
  try {
    await runTransaction(db, async tx => {
      const ref = doc(db, COL_CONCESIONES, c.id);
      const s = await tx.get(ref);
      if (!s.exists() || s.data().estado !== 'abierta') throw new Error('Esa concesión ya no está abierta.');
      tx.update(ref, { estado: 'cancelada', motivoCancelacion: motivo.trim().slice(0, 300), canceladaPor: perfil.nombre, canceladaEn: new Date().toISOString() });
      const reg = nuevoRegistroActividad(perfil, 'caja', 'cancelar_concesion', conOrigen(`Canceló la concesión ${c.folioVenta} de ${c.personaNombre} (saldo $${c.saldo.toFixed(2)}): ${motivo.trim()}. Las piezas no regresan solas al inventario.`, equipo), equipo, new Date());
      tx.set(doc(db, 'auditoria', reg.id), reg);
    });
    return null;
  } catch (e) {
    return e instanceof FirebaseError ? 'Firebase rechazó la cancelación.' : e instanceof Error ? e.message : 'No se pudo cancelar.';
  }
}

/** Vista previa de "Pasar concesiones anteriores" (solo lee; no cambia nada). */
export async function vistaPreviaConcesionesAnteriores(db: Firestore): Promise<ConcesionAnterior[]> {
  const [ventas, ya] = await Promise.all([
    getDocs(query(collection(db, COLECCION_VENTAS), where('estado', '==', 'completada'))),
    getDocs(collection(db, COL_CONCESIONES))
  ]);
  const pasados = new Set(ya.docs.map(d => String(d.data().folioVenta ?? '')));
  const conConcesion = ventas.docs.map(d => ({ ...(d.data() as VentaConConcesion), folio: d.id })).filter(v => Array.isArray(v.pagos) && v.pagos.some(p => p.metodo === METODO_CONCESION || p.metodo === METODO_CREDITO));
  return concesionesAnteriores(conConcesion, pasados);
}

/** Solo Administración, y solo al confirmar: crea las concesiones abiertas. No toca ventas, cortes ni stock. */
export async function pasarConcesionesAnteriores(db: Firestore, lista: ConcesionAnterior[], perfil: PerfilUsuario, equipo: string): Promise<{ ok: true; creadas: number } | { ok: false; error: string }> {
  if (perfil.rol !== 'admin') return { ok: false, error: 'Solo Administración puede pasar las concesiones anteriores.' };
  const validas = lista.filter(c => !c.problema && c.personaId && c.monto > 0);
  try {
    for (let i = 0; i < validas.length; i += 400) {
      const lote = writeBatch(db);
      validas.slice(i, i + 400).forEach(c => lote.set(doc(db, COL_CONCESIONES, `con-${c.folio}`), nuevaConcesion({
        personaId: c.personaId!, personaNombre: c.personaNombre, folioVenta: c.folio, fecha: c.fecha, piezas: c.piezas, total: c.monto,
        creadaPor: perfil.nombre, notas: 'Pasada de una venta anterior con concesión.'
      })));
      await lote.commit();
    }
    const reg = nuevoRegistroActividad(perfil, 'caja', 'pasar_concesiones', conOrigen(`Pasó ${validas.length} concesiones anteriores (folios ${validas.map(c => c.folio).join(', ')}).`, equipo), equipo, new Date());
    const lote = writeBatch(db);
    lote.set(doc(db, 'auditoria', reg.id), reg);
    await lote.commit();
    return { ok: true, creadas: validas.length };
  } catch {
    return { ok: false, error: 'No se pudieron crear. Revisa tu conexión y vuelve a intentarlo (las que ya se pasaron no se duplican).' };
  }
}
