// Tickets dobles de pagos de la página (antes de "Mandar a Caja X").
//
// Antes, al confirmar un pedido pagado por transferencia se registraba la
// venta en la Caja en línea, y cuando la e/l recogía sus piezas se volvía a
// cobrar en Caja 1 o 2 lo que ya había depositado: la misma compra quedaba
// dos veces (Plan MW, ventas, corte e inventario). Aquí se encuentran esos
// pares y Administración decide en Documentos:
//   - Fusionar: se queda el ticket de la Caja en línea (el pago real); del
//     ticket de la caja se quitan las piezas repetidas (con la edición de
//     tickets, que ajusta inventario, compra y corte). Si no queda nada, se anula.
//   - Anular el de la caja: el ticket de la caja queda cancelado ("Duplicado
//     de …"), sale de compras y del historial, sus piezas regresan al
//     inventario y el corte de hoy lleva el ajuste (como al editar un ticket).
//   - No es doble: no se vuelve a sugerir.
import { devolverTarjetasTx, leerTarjetasTx, usoDeTarjetas } from '../tarjetas/acciones';
import {
  collection, doc, getDocs, query, runTransaction, where, type Firestore
} from '../datos/firestore';
import { COLECCION_AJUSTES_VENTA, COLECCION_TURNOS, fechaLocal, idTurno, type AjusteVentaCorte } from '../caja/turno';
import { COL_COMPRAS, idCompraVenta } from '../compras/modelo';
import { COL_SALDOS, COL_SALDO_MOVIMIENTOS } from './cambios';
import { COL_GARANTIAS, type Garantia } from './garantias';
import { nuevoRegistroActividad, conOrigen } from '../pagina/actividad';
import { escribirEnResumen, partesResumenTx } from '../pagina/resumenCatalogo';
import type { PerfilUsuario } from '../sesion/perfil';
import { anotarMovimiento } from '../stock/acciones';
import { avisarCompra } from '../compras/avisoCompra';
import { calcularTotales, type LineaCarrito, type PagoRegistrado } from './carrito';
import { carritoDesdeVenta, diferenciaCorteVenta, editarVenta, soloComentarios } from './editarVenta';
import { COL_TICKETS_PERSONA, idIndicePersona, type ResumenTicket } from './historial';
import { COLECCION_REFERENCIAS, COLECCION_VENTAS, type VentaRegistrada } from './registrarVenta';
import { prepararCancelacionComisionesVenta } from './comisionesVenta';
import { useEffect, useState } from 'react';

const DIAS = 45;
const r2 = (n: number) => Math.round(n * 100) / 100;
const simple = (t: string) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/\s+/g, ' ').trim();
const dias = (a: string, b: string) => (Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000;
export interface Repetida { indice: number; descripcion: string; cantidad: number }
export interface ParDuplicado { linea: VentaRegistrada; caja: VentaRegistrada; repetidas: Repetida[]; porTotal?: boolean }

/** Venta de la Caja en línea (pedido confirmado con el flujo anterior). */
export const esDeCajaEnLinea = (v: VentaRegistrada) => (v.caja as string) === 'en_linea';
const revisados = (v: VentaRegistrada) => ((v as unknown as { noDuplicadoDe?: string[] }).noDuplicadoDe ?? []);

/** Todas las formas de reconocer la misma pieza (producto+variante, producto, código, descripción). */
function claves(l: VentaRegistrada['lineas'][number]): string[] {
  if (l.esServicio) return [];
  return [
    l.productoId && l.varianteId ? `pv:${l.productoId}|${l.varianteId}` : '',
    l.productoId ? `p:${l.productoId}` : '',
    l.codigo ? `c:${simple(l.codigo)}` : '',
    l.descripcion ? `d:${simple(l.descripcion)}` : ''
  ].filter(Boolean);
}
const mismaPieza = (a: VentaRegistrada['lineas'][number], b: VentaRegistrada['lineas'][number]) => {
  const kb = new Set(claves(b));
  return claves(a).some(k => kb.has(k));
};

/**
 * Pares (ticket de la Caja en línea, ticket de Caja 1/2) de la misma e/l con
 * piezas repetidas, o con el mismo total en días cercanos.
 */
export function buscarDuplicados(ventas: VentaRegistrada[]): ParDuplicado[] {
  const validas = ventas.filter(v => v.estado === 'completada' && v.cliente.tipo !== 'publico' && v.cliente.personaId);
  const enLinea = validas.filter(esDeCajaEnLinea).sort((a, b) => a.folio.localeCompare(b.folio));
  // Tickets de Caja 1/2 (los de "Mandar a Caja X" llevan origen en_linea y no son dobles).
  const deCaja = validas.filter(v => !esDeCajaEnLinea(v) && (v.origen as string) !== 'en_linea').sort((a, b) => a.folio.localeCompare(b.folio));
  // Lo que cada ticket de la Caja en línea todavía puede "explicar" (por renglón), para no usar la misma pieza dos veces.
  const restante = new Map(enLinea.map(v => [v.folio, v.lineas.map(l => l.cantidad)] as const));
  const usados = new Set<string>();
  const pares: ParDuplicado[] = [];
  for (const c of deCaja) {
    const persona = c.cliente.tipo !== 'publico' ? c.cliente.personaId : null;
    for (const l of enLinea) {
      if (l.cliente.tipo === 'publico' || l.cliente.personaId !== persona) continue;
      if (revisados(c).includes(l.folio)) continue;
      const d = dias(l.fechaDia, c.fechaDia);
      // Antes o después de confirmar el pago (a veces se cobró en la caja antes de confirmarlo).
      if (Math.abs(d) > DIAS) continue;
      const quedan = restante.get(l.folio)!;
      const repetidas: Repetida[] = [];
      c.lineas.forEach((x, i) => {
        let falta = x.cantidad;
        l.lineas.forEach((y, j) => {
          if (falta <= 0 || quedan[j] <= 0 || !mismaPieza(x, y)) return;
          const n = Math.min(falta, quedan[j]);
          quedan[j] -= n;
          falta -= n;
        });
        if (falta < x.cantidad) repetidas.push({ indice: i, descripcion: x.descripcion, cantidad: x.cantidad - falta });
      });
      if (repetidas.length) { pares.push({ linea: l, caja: c, repetidas }); usados.add(l.folio); break; }
      // Mismo total, misma e/l, a pocos días: casi seguro es el mismo pago aunque las piezas se registraran distinto.
      if (!usados.has(l.folio) && Math.abs(d) <= 3 && Math.abs(l.totales.total - c.totales.total) < 0.01 && c.totales.total > 0) {
        pares.push({ linea: l, caja: c, repetidas: c.lineas.map((x, i) => ({ indice: i, descripcion: x.descripcion, cantidad: x.cantidad })).filter(r => !c.lineas[r.indice].esServicio), porTotal: true });
        usados.add(l.folio);
        break;
      }
    }
  }
  return pares;
}

/**
 * Cómo queda el ticket de la caja al fusionar: sin las piezas repetidas y con
 * sus pagos recortados al nuevo total (primero transferencia, luego tarjeta,
 * luego efectivo y lo demás). null si ya no queda nada (se anula).
 */
export function planFusion(v: VentaRegistrada, repetidas: Repetida[]): { carrito: LineaCarrito[]; pagos: PagoRegistrado[]; total: number } | null {
  const quitar = new Map(repetidas.map(r => [r.indice, r.cantidad]));
  const carrito = carritoDesdeVenta(v, () => undefined)
    .map((l, i) => ({ ...l, cantidad: l.cantidad - Math.min(quitar.get(i) ?? 0, l.cantidad) }))
    .filter(l => l.cantidad > 0);
  if (!carrito.some(l => !l.esServicio)) return null;
  const total = calcularTotales(carrito, v.cliente).total;
  let sobra = r2(v.pagos.reduce((s, p) => s + p.monto, 0) - Number(v.cambio || 0) - total);
  const orden = ['transferencia', 'tarjeta', 'efectivo'];
  const pagos = v.pagos.map(p => ({ ...p, monto: p.metodo === 'efectivo' ? r2(p.monto - Number(v.cambio || 0)) : p.monto }));
  [...pagos].sort((a, b) => (orden.indexOf(a.metodo) + 1 || 9) - (orden.indexOf(b.metodo) + 1 || 9)).forEach(p => {
    if (sobra <= 0) return;
    const menos = Math.min(p.monto, sobra);
    p.monto = r2(p.monto - menos);
    sobra = r2(sobra - menos);
  });
  return { carrito, pagos: pagos.filter(p => p.monto > 0), total };
}

/** Por qué no se puede fusionar automático (hay que editarlo a mano), o null. */
export const bloqueoFusion = (v: VentaRegistrada) => soloComentarios(v);

/** Pares por revisar (solo Administración puede leerlos todos). */
export function useDuplicados(db: Firestore, activo: boolean): { pares: ParDuplicado[] | null; error: string | null; revisadas: number; recargar: () => void } {
  const [pares, setPares] = useState<ParDuplicado[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [revisadas, setRevisadas] = useState(0);
  const [vuelta, setVuelta] = useState(0);
  useEffect(() => {
    if (!activo) return;
    let vivo = true;
    (async () => {
      const linea = await getDocs(query(collection(db, COLECCION_VENTAS), where('caja', '==', 'en_linea')));
      const ventasLinea = linea.docs.map(d => d.data() as VentaRegistrada);
      const personas = [...new Set(ventasLinea.map(v => (v.cliente.tipo !== 'publico' ? v.cliente.personaId : null)).filter(Boolean) as string[])];
      const otras: VentaRegistrada[] = [];
      for (let i = 0; i < personas.length; i += 10) {
        const s = await getDocs(query(collection(db, COLECCION_VENTAS), where('cliente.personaId', 'in', personas.slice(i, i + 10))));
        s.docs.forEach(d => otras.push(d.data() as VentaRegistrada));
      }
      if (!vivo) return;
      setRevisadas(ventasLinea.length);
      setError(null);
      setPares(buscarDuplicados([...ventasLinea, ...otras.filter(v => !esDeCajaEnLinea(v))]));
    })().catch(e => { if (vivo) { setPares([]); setError(`No se pudieron revisar los tickets (${(e as { code?: string })?.code ?? 'sin conexión'}).`); } });
    return () => { vivo = false; };
  }, [db, activo, vuelta]);
  return { pares, error, revisadas, recargar: () => setVuelta(n => n + 1) };
}

/** No es doble: no se vuelve a sugerir este par. */
export async function marcarNoDuplicado(db: Firestore, par: ParDuplicado): Promise<string | null> {
  try {
    await runTransaction(db, async tx => {
      const ref = doc(db, COLECCION_VENTAS, par.caja.folio);
      const s = await tx.get(ref);
      const antes = s.exists() ? ((s.data().noDuplicadoDe as string[] | undefined) ?? []) : [];
      tx.update(ref, { noDuplicadoDe: [...new Set([...antes, par.linea.folio])] });
    });
    return null;
  } catch {
    return 'No se pudo guardar. Revisa tu conexión.';
  }
}

/** Fusionar: el ticket de la caja se queda sin las piezas ya pagadas en la Caja en línea (o se anula si no queda nada). */
export async function fusionarDuplicado(db: Firestore, par: ParDuplicado, perfil: PerfilUsuario, equipo: string): Promise<string | null> {
  const plan = planFusion(par.caja, par.repetidas);
  if (!plan) return anularDuplicado(db, par, perfil, equipo);
  const bloqueo = bloqueoFusion(par.caja);
  if (bloqueo) return `No se puede fusionar automático (${bloqueo.toLowerCase()}). Edita el ticket ${par.caja.folio} a mano o anúlalo.`;
  const r = await editarVenta(db, par.caja.folio, {
    cliente: par.caja.cliente, carrito: plan.carrito, pagos: plan.pagos, comentarios: par.caja.comentarios ?? '',
    motivo: `Fusionado con el ticket ${par.linea.folio}: esas piezas ya estaban pagadas en la página`
  }, perfil, equipo);
  return r.ok ? null : r.error;
}

class ErrorDuplicado extends Error {}

/** Tickets repetidos: se queda el que elige Administración y el otro se anula. */
export function quedarmeCon(db: Firestore, par: ParDuplicado, conservar: 'linea' | 'caja', perfil: PerfilUsuario, equipo: string): Promise<string | null> {
  const queda = conservar === 'linea' ? par.linea : par.caja;
  const sale = conservar === 'linea' ? par.caja : par.linea;
  return anularTicket(db, sale.folio, `Repetido del ticket ${queda.folio} (se conservó ese)`, perfil, equipo, 'anular_venta_repetida');
}

/** Compatibilidad: anula el ticket de la caja del par. */
export const anularDuplicado = (db: Firestore, par: ParDuplicado, perfil: PerfilUsuario, equipo: string) => quedarmeCon(db, par, 'linea', perfil, equipo);

/**
 * Anula (cancela) cualquier ticket, de cualquier día (solo Administración):
 * queda en el historial como cancelado con el motivo, sale de compras y del
 * historial de la e/l, sus piezas regresan al inventario, se devuelve el
 * saldo a favor que usó (y se quita el que guardó), se corrige su garantía y
 * el corte de hoy de esa caja lleva el ajuste (como al editar un ticket).
 */
export async function anularTicket(db: Firestore, folio: string, motivo: string, perfil: PerfilUsuario, equipo: string, accion = 'anular_venta'): Promise<string | null> {
  if (perfil.rol !== 'admin') return 'Solo Administración anula tickets.';
  if (!motivo.trim()) return 'Escribe el motivo.';
  const ajusteRef = doc(collection(db, COLECCION_AJUSTES_VENTA));
  let persona: { id: string; fecha: string } | null = null;
  try {
    await runTransaction(db, async tx => {
      const ref = doc(db, COLECCION_VENTAS, folio);
      const s = await tx.get(ref);
      if (!s.exists()) throw new ErrorDuplicado('Ese ticket ya no existe.');
      const v = s.data() as VentaRegistrada;
      if (v.estado !== 'completada') throw new ErrorDuplicado('Ese ticket ya estaba cancelado.');
      if (v.cambioFisico) throw new ErrorDuplicado('Ese ticket tiene un cambio físico: edítalo (quita las piezas) en lugar de anularlo.');
      if (v.apartados?.length) throw new ErrorDuplicado('Este ticket liquidó piezas de un apartado (ya pasaron a liquidadas, a su pedido y a Plan MW), así que no se puede cancelar ni cambiar desde aquí. Si hubo un error, avisa a Administración para corregir el apartado.');
      const comisiones = await prepararCancelacionComisionesVenta(tx, db, v, perfil, motivo, equipo, new Date().toISOString());
      // Lecturas
      const vendidas = v.lineas.filter(l => !l.esServicio && l.productoId && l.varianteId);
      const ids = [...new Set(vendidas.map(l => l.productoId!))];
      const productos = new Map<string, Record<string, unknown> | undefined>();
      for (const id of ids) { const p = await tx.get(doc(db, 'productos', id)); productos.set(id, p.exists() ? p.data() : undefined); }
      const partes = ids.length ? await partesResumenTx(tx, db) : null;
      const pid = v.cliente.tipo !== 'publico' ? v.cliente.personaId : null;
      const indiceRef = pid ? doc(db, COL_TICKETS_PERSONA, idIndicePersona(pid, v.fechaDia)) : null;
      const indice = indiceRef ? await tx.get(indiceRef) : null;
      const refs = v.pagos.filter(p => p.referencia).map(p => doc(db, COLECCION_REFERENCIAS, `${p.metodo}_${p.referencia}`));
      const refsSnap = [];
      for (const r of refs) refsSnap.push(await tx.get(r));
      const usado = r2(v.pagos.filter(p => p.metodo === 'saldo_favor').reduce((t, p) => t + p.monto, 0));
      const guardado = r2(Number(v.saldoAFavor?.guardado ?? v.excedenteASaldo ?? 0) || 0);
      const deltaSaldo = r2(usado - guardado);
      const saldoRef = pid && deltaSaldo ? doc(db, COL_SALDOS, pid) : null;
      const saldoSnap = saldoRef ? await tx.get(saldoRef) : null;
      const garantias = [...new Map(v.lineas.filter(l => l.garantia).map(l => [l.garantia!.folio, l.garantia!])).values()];
      const garantiasSnap: Awaited<ReturnType<typeof tx.get>>[] = [];
      for (const g of garantias) garantiasSnap.push(await tx.get(doc(db, COL_GARANTIAS, g.folio)));
      const ahora = new Date();
      const hoy = fechaLocal(ahora);
      const turnoRef = doc(db, COLECCION_TURNOS, idTurno(hoy, v.caja));
      const turno = await tx.get(turnoRef);
      const usoTarj = usoDeTarjetas(v.pagos);
      const saldosTarj = await leerTarjetasTx(tx, db, [...usoTarj.keys()]);
      const saldoAntes = Number(saldoSnap?.exists() ? saldoSnap.data().saldo : 0) || 0;
      if (saldoRef && saldoAntes + deltaSaldo < -0.001) throw new ErrorDuplicado(`Este ticket le guardó $${guardado.toFixed(2)} de saldo a favor que ya usó (le quedan $${saldoAntes.toFixed(2)}). Corrige su saldo primero.`);

      // Inventario: las piezas regresan.
      for (const id of ids) {
        const prod = productos.get(id);
        if (!prod) continue;
        const variantes = ((prod.variantes as Record<string, unknown>[] | undefined) ?? []).map(x => ({ ...x }));
        for (const l of vendidas.filter(x => x.productoId === id)) {
          const va = variantes.find(x => x.id === l.varianteId);
          if (!va) continue;
          const antes = Number(va.stock) || 0;
          va.stock = antes + l.cantidad;
          anotarMovimiento(tx, db, { productoId: id, varianteId: l.varianteId!, producto: prod, tipo: 'ajuste', cantidad: l.cantidad, antes, despues: antes + l.cantidad, referencia: folio, motivo: `Ticket ${folio} anulado: ${motivo.trim()}`, por: perfil.nombre }, ahora);
        }
        const cambio = { variantes, disponible: variantes.some(x => (Number(x.stock) || 0) > 0) };
        tx.update(doc(db, 'productos', id), cambio);
        escribirEnResumen(tx, db, partes, id, { ...prod, ...cambio });
      }

      // Corte: el ajuste va al corte de hoy de esa caja.
      const vacia = { ...v, totales: { ...v.totales, piezas: 0, total: 0, totalEtiqueta: 0, descuentoMayoreo: 0, descuentoManual: 0, baseSinIva: 0, iva: 0, totalSouvenirs: 0 }, pagos: [], cambio: 0, excedenteASaldo: 0 } as VentaRegistrada;
      const ajuste: AjusteVentaCorte = {
        id: ajusteRef.id, fechaDia: hoy, fechaVenta: v.fechaDia, caja: v.caja, folio, por: perfil.nombre, en: ahora.toISOString(), tipo: 'anulacion',
        diferencia: diferenciaCorteVenta(v, vacia)
      };
      tx.set(ajusteRef, ajuste);
      if (turno.exists()) tx.update(turnoRef, { numAjustesVenta: (Number(turno.data().numAjustesVenta) || 0) + 1 });

      // Saldo a favor: regresa lo que usó y se quita lo que guardó.
      if (saldoRef && pid) {
        const movId = `${folio}__anulado`;
        tx.set(saldoRef, { personaId: pid, personaNombre: v.cliente.nombre, saldo: r2(saldoAntes + deltaSaldo), actualizadoEn: ahora.toISOString(), ...(deltaSaldo < 0 ? { ultimoMovimiento: movId } : {}) }, { merge: true });
        tx.set(doc(db, COL_SALDO_MOVIMIENTOS, movId), { personaId: pid, tipo: deltaSaldo > 0 ? 'abono' : 'uso', monto: Math.abs(deltaSaldo), folio, origen: 'edicion_ticket', motivo: `Ticket ${folio} anulado`, fecha: ahora.toISOString(), por: perfil.nombre });
      }
      // Garantía: se quita el cambio de este ticket (la garantía se reabre).
      garantias.forEach((g, i) => {
        const gs = garantiasSnap[i];
        if (!gs.exists()) return;
        const actual = gs.data() as Garantia;
        const cambios = actual.cambios.filter(c => c.folioVenta !== folio);
        if (!cambios.length) tx.delete(doc(db, COL_GARANTIAS, g.folio));
        else tx.set(doc(db, COL_GARANTIAS, g.folio), { ...actual, cambios, estado: cambios.length >= 2 ? 'terminada' : 'abierta' });
      });

      // La venta queda cancelada; sale de compras, del historial de la e/l y libera sus referencias.
      comisiones.guardar();
      tx.update(ref, { estado: 'cancelada', cancelada: { por: perfil.nombre, en: ahora.toISOString(), motivo: motivo.trim() }, comisionesVenta: comisiones.comisiones });
      devolverTarjetasTx(tx, db, usoTarj, saldosTarj, folio, perfil.nombre, ahora.toISOString());
      tx.delete(doc(db, COL_COMPRAS, idCompraVenta(folio)));
      if (indiceRef && indice?.exists()) {
        tx.set(indiceRef, { ...indice.data(), tickets: ((indice.data().tickets as ResumenTicket[]) ?? []).filter(t => t.folio !== folio) });
      }
      refsSnap.forEach((r, i) => { if (r.exists() && r.data().folio === folio) tx.delete(refs[i]); });
      const reg = nuevoRegistroActividad(perfil, 'caja', accion, conOrigen(`Ticket ${folio} anulado: ${motivo.trim()}`, equipo), equipo, ahora);
      tx.set(doc(db, 'auditoria', reg.id), reg);
      if (pid) persona = { id: pid, fecha: v.fechaLocal };
    });
    if (persona) avisarCompra((persona as { id: string }).id, (persona as { fecha: string }).fecha);
    return null;
  } catch (e) {
    if (e instanceof ErrorDuplicado) return e.message;
    return 'No se pudo anular. Revisa tu conexión e inténtalo otra vez.';
  }
}
