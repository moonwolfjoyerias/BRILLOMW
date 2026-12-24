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

const r2 = (n: number) => Math.round(n * 100) / 100;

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
}

/**
 * Registra un abono: caja abierta, concesión abierta, monto ≤ saldo y solo
 * en dinero. En UNA transacción: el abono en la concesión (con la cuenta
 * exacta que revisa la regla), el abono en el turno de la caja (así entra a
 * su corte), el folio consecutivo y la referencia (no se puede repetir).
 * No crea comprasBrillo: un abono no cuenta para Plan MW ni comisiones.
 */
export async function registrarAbono(db: Firestore, d: {
  concesionId: string; monto: number; metodo: string; referencia?: string; caja: IdCaja; fechaDia: string;
  perfil: PerfilUsuario; equipo: string; metodosDinero: string[]; pideReferencia: (m: string) => boolean;
}): Promise<{ ok: true; ticket: TicketAbono } | { ok: false; error: string }> {
  const monto = r2(d.monto);
  const referencia = d.referencia?.trim() ?? '';
  if (d.pideReferencia(d.metodo) && !referencia) return { ok: false, error: 'Escribe el número de referencia del pago.' };
  const turnoId = idTurno(d.fechaDia, d.caja);
  const refPago = referencia ? doc(db, COLECCION_REFERENCIAS, `${d.metodo}_${referencia}`) : null;
  try {
    const ticket = await runTransaction(db, async tx => {
      const turnoRef = doc(db, COLECCION_TURNOS, turnoId);
      const conRef = doc(db, COL_CONCESIONES, d.concesionId);
      const contRef = doc(db, COLECCION_CONTADORES, CONTADOR_ABONOS);
      const [turno, con, cont, ref] = [await tx.get(turnoRef), await tx.get(conRef), await tx.get(contRef), refPago ? await tx.get(refPago) : null];
      if (!turno.exists() || turno.data().estado !== 'abierta') throw new Error('Para recibir un abono, la caja tiene que estar abierta.');
      if (!con.exists()) throw new Error('Esa concesión ya no existe.');
      if (ref?.exists()) throw new Error(`Esa referencia ya se registró antes (folio ${String(ref.data().folio ?? '?')}). Revisa el comprobante.`);
      const c = normalizarConcesion(con.id, con.data());
      const problema = problemaAbono(c, monto, d.metodo, d.metodosDinero);
      if (problema) throw new Error(problema);
      const numero = Number(cont.exists() ? cont.data().siguiente : 1) || 1;
      const fecha = new Date().toISOString();
      const abono: AbonoConcesion = { monto, metodo: d.metodo, folioAbono: folioAbono(numero), caja: turnoId, por: d.perfil.nombre, fecha };
      const despues = conAbono(c, abono);
      tx.update(conRef, { abonos: despues.abonos, pagado: despues.pagado, saldo: despues.saldo, ...(despues.estado !== c.estado ? { estado: despues.estado } : {}) });
      const enTurno: AbonoTurno = {
        folioAbono: abono.folioAbono, concesionId: c.id, personaNombre: c.personaNombre, monto, metodo: d.metodo,
        ...(referencia ? { referencia } : {}), saldoQueda: r2(despues.saldo), por: d.perfil.nombre, fecha
      };
      tx.update(turnoRef, { abonosConcesion: [...((turno.data().abonosConcesion as AbonoTurno[] | undefined) ?? []), enTurno] });
      tx.set(contRef, { siguiente: numero + 1 }, { merge: true });
      if (refPago) tx.set(refPago, { metodo: d.metodo, referencia, monto, folio: abono.folioAbono, fechaDia: d.fechaDia, fecha: serverTimestamp() });
      const reg = nuevoRegistroActividad(d.perfil, 'caja', 'abono_concesion', conOrigen(`Abono ${abono.folioAbono} de ${c.personaNombre} a la concesión ${c.folioVenta}: $${monto.toFixed(2)} (${d.metodo}). Queda $${r2(despues.saldo).toFixed(2)}.`, d.equipo), d.equipo, new Date());
      tx.set(doc(db, 'auditoria', reg.id), reg);
      return {
        folioAbono: abono.folioAbono, fecha, caja: d.caja, personaNombre: c.personaNombre, folioVenta: c.folioVenta, total: c.total, monto,
        metodo: d.metodo, ...(referencia ? { referencia } : {}), pagadoAntes: c.pagado, saldoQueda: r2(despues.saldo), liquidada: despues.estado === 'pagada', por: d.perfil.nombre
      } satisfies TicketAbono;
    });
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
  perfil: PerfilUsuario; equipo: string; metodosDinero: string[]; pideReferencia: (m: string) => boolean; esperado?: RepartoPago[];
}): Promise<{ ok: true; ticket: TicketPagoPersona } | { ok: false; error: string }> {
  const monto = r2(d.monto);
  const referencia = d.referencia?.trim() ?? '';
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
      if (!turno.exists() || turno.data().estado !== 'abierta') throw new Error('Para recibir un pago, la caja tiene que estar abierta.');
      if (ref?.exists()) throw new Error(`Esa referencia ya se registró antes (folio ${String(ref.data().folio ?? '?')}). Revisa el comprobante.`);
      const cs = snaps.filter(s => s.exists()).map(s => normalizarConcesion(s.id, s.data()!)).filter(c => c.estado === 'abierta');
      if (!cs.length) throw new Error('Esta persona ya no tiene concesiones abiertas.');
      if (new Set(cs.map(c => c.personaId)).size > 1) throw new Error('Las concesiones no son de la misma persona.');
      const deudaAntes = deudaDe(cs);
      const problema = problemaPagoPersona(deudaAntes, monto, d.metodo, d.metodosDinero);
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
        ...(referencia ? { referencia } : {}), saldoQueda: deudaQueda, por: d.perfil.nombre, fecha, reparto
      };
      tx.update(turnoRef, { abonosConcesion: [...((turno.data().abonosConcesion as AbonoTurno[] | undefined) ?? []), enTurno] });
      tx.set(contRef, { siguiente: numero + 1 }, { merge: true });
      if (refPago) tx.set(refPago, { metodo: d.metodo, referencia, monto, folio, fechaDia: d.fechaDia, fecha: serverTimestamp() });
      const detalle = reparto.map(r => `${r.concesionId} (venta ${r.folioVenta}): ${pesos(r.monto)}, queda ${pesos(r.saldoQueda)}`).join('; ');
      const texto = `Pago ${folio} de ${c0.personaNombre} a sus concesiones: ${pesos(monto)} (${d.metodo}). Reparto: ${detalle}. Debía ${pesos(deudaAntes)}, queda ${pesos(deudaQueda)}.`;
      const reg = nuevoRegistroActividad(d.perfil, 'caja', 'pago_concesiones_persona', conOrigen(texto, d.equipo), d.equipo, new Date());
      tx.set(doc(db, 'auditoria', reg.id), reg);
      return {
        folioAbono: folio, fecha, caja: d.caja, personaNombre: c0.personaNombre, monto, metodo: d.metodo, ...(referencia ? { referencia } : {}),
        deudaAntes, deudaQueda, reparto, por: d.perfil.nombre
      } satisfies TicketPagoPersona;
    });
    return { ok: true, ticket };
  } catch (e) {
    if (e instanceof FirebaseError) return { ok: false, error: e.code === 'permission-denied' ? 'Firebase rechazó el pago. Revisa tu permiso y que las concesiones sigan abiertas.' : 'No se pudo guardar el pago. Revisa tu conexión.' };
    return { ok: false, error: e instanceof Error ? e.message : 'No se pudo guardar el pago.' };
  }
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
