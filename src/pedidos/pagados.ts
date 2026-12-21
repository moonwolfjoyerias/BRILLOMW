// Pedidos pagados (Pedidos → Pagados), los mismos documentos que la página
// (js/pedidos-modelo.js): `pedidosPagados/{id}` y la foto del comprobante
// en `comprobantesPedidos/{id}`.
//
//   Por confirmar → Mandar a Caja X (Encargado/Admin revisa el comprobante y
//   escribe la referencia) → En caja: el cajero de esa caja termina la venta
//   (ticket y compra, UNA sola vez) | Rechazar (otro comprobante hasta el fin
//   del día; si no, las piezas regresan al catálogo)
//   Confirmado → normal: En bolsita (caja de pagados) → Entregado
//                foránea: Empaquetado → Enviado (guía) → Entregado
import { saldoCuentaGlobal } from '../venta/saldoCuentaEstado';
import { puedeAbonarSaldo } from '../venta/saldoAFavor';
import { numeroConfig, valorConfig } from '../config/configuracion';
import { useEffect, useState } from 'react';
import {
  collection, doc, getDoc, onSnapshot, runTransaction, serverTimestamp,
  type Firestore, type Transaction,
  sistema
} from '../datos/firestore';
import type { PerfilUsuario } from '../sesion/perfil';
import { COLECCION_TURNOS, idTurno, nombreCaja } from '../caja/turno';
import { nuevoAviso } from '../pagina/avisos';
import { nuevoRegistroActividad, conOrigen } from '../pagina/actividad';
import { COLECCION_CONTADORES, COLECCION_REFERENCIAS, COLECCION_VENTAS, type LineaVendida, type VentaRegistrada } from '../venta/registrarVenta';
import type { Totales } from '../venta/carrito';
import { IVA_TASA, formatoRecibo } from '../venta/carrito';
import { COL_COMPRAS, idCompraVenta } from '../compras/modelo';
import { COL_TICKETS_PERSONA, idIndicePersona, resumenTicket } from '../venta/historial';
import { escribirEnResumen, partesResumenTx } from '../pagina/resumenCatalogo';
import { anotarMovimiento } from '../stock/acciones';
import { COL_SALDOS, COL_SALDO_MOVIMIENTOS } from '../venta/cambios';
import { avisarCompra } from '../compras/avisoCompra';
import type { Pieza, Ventana } from '../apartados/modelo';

export const COL_PEDIDOS_PAGADOS = 'pedidosPagados';
export const COL_COMPROBANTES = 'comprobantesPedidos';
/** La caja de los pedidos pagados por transferencia: sin turno ni efectivo. */
export const CAJA_EN_LINEA = 'en_linea';

export type EstadoPagado =
  | 'esperando_bolsita' | 'pago_disponible' | 'por_confirmar' | 'en_caja' | 'rechazado' | 'confirmado' | 'en_bolsita' | 'empaquetado' | 'enviado' | 'entregado' | 'vencido' | 'cancelado';

export const ESTADOS_PAGADO: Record<EstadoPagado, { texto: string; tono: 'aviso' | 'error' | 'ok' | 'neutro' }> = {
  esperando_bolsita: { texto: 'Esperando confirmación en bolsita', tono: 'aviso' },
  pago_disponible: { texto: 'Listo para pagar (esperando su comprobante)', tono: 'neutro' },
  por_confirmar: { texto: 'Por confirmar pago', tono: 'aviso' },
  en_caja: { texto: 'Pago confirmado · en la caja (falta el ticket)', tono: 'aviso' },
  rechazado: { texto: 'Comprobante rechazado', tono: 'error' },
  confirmado: { texto: 'Pago confirmado', tono: 'ok' },
  en_bolsita: { texto: 'En bolsita · caja de pagados', tono: 'ok' },
  empaquetado: { texto: 'Empaquetado', tono: 'ok' },
  enviado: { texto: 'Enviado', tono: 'ok' },
  entregado: { texto: 'Entregado', tono: 'neutro' },
  vencido: { texto: 'Sin comprobante · piezas liberadas', tono: 'neutro' },
  cancelado: { texto: 'Cancelado', tono: 'neutro' }
};
export const TERMINADOS: EstadoPagado[] = ['entregado', 'vencido', 'cancelado'];

export interface PiezaPagada {
  id: string;
  productoId: string | null;
  varianteId: string | null;
  producto: string;
  variante: string;
  colorOro: string;
  material: string;
  categoria?: string;
  codigo?: string;
  precioEtiqueta: number;
  total: number;
  /** Revisión en bolsita, pieza por pieza: 'ok' = está en bolsita, 'no' = no la tenemos. */
  bolsita?: { estado: 'ok' | 'no'; por: string; en: string };
}

export interface PasoHistorial { estado: string; por: string; rol: string; en: string; nota?: string }

export interface PedidoPagado {
  id: string;
  personaId: string;
  personaNombre: string;
  usuario: string;
  tipoPersona: 'emprendedora' | 'lider';
  telefono: string;
  categoria: string;
  origen: 'carrito' | 'apartado';
  ventanaId?: string;
  piezas: PiezaPagada[];
  subtotal: number;
  envio: number;
  envioGratis?: boolean;
  envioPorConfirmar?: boolean;
  total: number;
  estado: EstadoPagado;
  comprobante?: {
    referencia: string; subidoEn?: string; saldoSolicitado?: number;
    /** Cuando el equipo registra el pago que llegó por WhatsApp. */
    registradoPor?: string; registradoEn?: string; via?: 'whatsapp';
  };
  rechazo?: { motivo: string; por: string; en: string; plazo: string };
  venta?: { folio: string; en: string; por: string };
  /** Mandado a una caja: el cajero termina la venta con estos datos (la referencia se puede corregir ahí). */
  enCaja?: { caja: string; referencia: string; monto: number; por: string; en: string };
  envioInfo?: { paqueteria: string; guia: string; en: string; por: string };
  historial: PasoHistorial[];
  /** Cancelado por el equipo o por la e/l (motivo y saldo a favor abonado). */
  cancelacion?: { motivo: string; por: string; rol: string; en: string; abono?: number };
  /** Piezas que no estaban al prepararlo (salieron del pedido). */
  piezasQuitadas?: PiezaPagada[];
  dia: string;
  creadoEn: string;
  actualizadoEn: string;
}

const r2 = (n: number) => Math.round(n * 100) / 100;

/** Día de la tienda (San Luis Potosí), 'AAAA-MM-DD'. */
export function hoyTienda(fecha: Date = new Date()): string {
  try { return fecha.toLocaleDateString('en-CA', { timeZone: 'America/Mexico_City' }); } catch { return fecha.toISOString().slice(0, 10); }
}

export const esForanea = (p: Pick<PedidoPagado, 'categoria'>) => p.categoria === 'foranea';

// ------------------------------------------------------------ pasos

export interface Paso { estado: EstadoPagado; boton: string }

/** Los pasos que siguen después de confirmar el pago (normal: bolsita; foránea: paquete y guía). */
export function pasosDisponibles(p: Pick<PedidoPagado, 'estado' | 'categoria'>): Paso[] {
  const f = esForanea(p);
  switch (p.estado) {
    case 'confirmado': return [f ? { estado: 'empaquetado', boton: 'Empaquetar' } : { estado: 'en_bolsita', boton: 'Guardar en bolsita' }];
    case 'empaquetado': return f ? [{ estado: 'enviado', boton: 'Marcar enviado' }] : [];
    case 'en_bolsita': return [{ estado: 'entregado', boton: 'Ya se entregó' }];
    case 'enviado': return [{ estado: 'entregado', boton: 'Entregado' }];
    default: return [];
  }
}

/** Rechazado y ya pasó el día para mandar otro comprobante. */
export function rechazoVencido(p: Pick<PedidoPagado, 'estado' | 'rechazo'>, hoy = hoyTienda()): boolean {
  if (p.estado !== 'rechazado' || !p.rechazo) return false;
  return hoy > (p.rechazo.plazo || p.rechazo.en.slice(0, 10));
}

// ------------------------------------------------------------ venta en línea

/** Renglones de la venta: piezas a precio e/l y, si hay, el envío como servicio (no cuenta como compra). */
export function lineasVentaPedido(p: Pick<PedidoPagado, 'piezas' | 'envio'>): LineaVendida[] {
  const lineas: LineaVendida[] = p.piezas.map(x => {
    const etiqueta = Number(x.precioEtiqueta) || Number(x.total) || 0;
    const precio = Number(x.total) || 0;
    return {
      productoId: x.productoId ?? null, varianteId: x.varianteId ?? null,
      descripcion: [x.producto, x.variante].filter(Boolean).join(' '), nombre: x.producto ?? '',
      categoria: x.categoria ?? '', colorOro: x.colorOro ?? '', variante: x.variante ?? '', codigo: x.codigo ?? '',
      material: x.material ?? '', cantidad: 1, precioEtiqueta: etiqueta,
      descuentoAplicado: etiqueta > 0 ? Math.round((1 - precio / etiqueta) * 100) : 0,
      precioUnitario: precio, importe: precio, esServicio: false
    };
  });
  if (Number(p.envio) > 0) {
    lineas.push({
      productoId: null, varianteId: null, descripcion: 'Envío (paquetería)', nombre: 'Envío', categoria: '', colorOro: '', variante: '',
      codigo: '', material: '', cantidad: 1, precioEtiqueta: Number(p.envio), descuentoAplicado: 0,
      precioUnitario: Number(p.envio), importe: Number(p.envio), esServicio: true, tipoServicio: 'envio'
    });
  }
  return lineas;
}

export function totalesVentaPedido(lineas: LineaVendida[]): Totales {
  const total = r2(lineas.reduce((s, l) => s + l.importe, 0));
  const totalEtiqueta = r2(lineas.reduce((s, l) => s + l.precioEtiqueta * l.cantidad, 0));
  const baseSinIva = r2(total / (1 + IVA_TASA));
  return {
    piezas: lineas.filter(l => !l.esServicio).reduce((s, l) => s + l.cantidad, 0),
    totalEtiqueta, total, descuentoMayoreo: r2(totalEtiqueta - total), baseSinIva, iva: r2(total - baseSinIva),
    totalSouvenirs: r2(lineas.filter(l => l.material === 'souvenirs').reduce((s, l) => s + l.importe, 0))
  };
}

/** Lo que cuenta como su compra (Plan MW, recompensas): las piezas, sin el envío. */
export function compraDePedido(lineas: LineaVendida[]): { normal: number; souvenir: number } {
  let normal = 0;
  let souvenir = 0;
  for (const l of lineas) {
    if (l.esServicio) continue;
    if (l.material === 'souvenirs') souvenir += l.importe; else normal += l.importe;
  }
  return { normal: r2(normal), souvenir: r2(souvenir) };
}

export const puedeConfirmarPagos = (perfil: PerfilUsuario) => perfil.rol === 'staff' || perfil.rol === 'encargado' || perfil.rol === 'admin';

// ------------------------------------------------------------ desde un apartado liquidado

export const idPagadoDeApartado = (ventanaId: string, piezas: { id: string }[]) =>
  `PA-${ventanaId}-${piezas.map(p => p.id).join('').slice(-12)}`.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 80);

/** El pedido pagado que nace al liquidar piezas de un apartado (ya pagadas; normal: ya en bolsita). */
export function pagadoDesdeApartado(v: Ventana, piezas: Pieza[], quien: { nombre: string; rol: string }, ahora = new Date()): PedidoPagado {
  const foranea = v.categoria === 'foranea';
  const en = ahora.toISOString();
  const subtotal = r2(piezas.reduce((s, p) => s + Number(p.total || 0), 0));
  return {
    id: idPagadoDeApartado(v.id, piezas),
    personaId: v.usuarioId, personaNombre: v.usuarioNombre, usuario: '', tipoPersona: 'emprendedora', telefono: v.telefono || '',
    categoria: foranea ? 'foranea' : 'normal', origen: 'apartado', ventanaId: v.id,
    piezas: piezas.map(p => ({
      id: p.id, productoId: p.productoId || null, varianteId: p.varianteId || null, producto: p.producto, variante: p.variante,
      colorOro: p.colorOro || '', material: p.material || '', precioEtiqueta: Number(p.precioEtiqueta) || 0, total: Number(p.total) || 0
    })),
    subtotal, envio: 0, envioGratis: false, total: subtotal,
    // Normal: solo pasa directo a la caja de pagados si TODAS sus piezas ya estaban en su bolsita.
    estado: foranea ? 'confirmado' : piezas.every(p => !!p.enBolsita) ? 'en_bolsita' : 'confirmado',
    historial: [{ estado: 'confirmado', por: quien.nombre, rol: quien.rol, en, nota: `Apartado ${v.id} liquidado` }],
    dia: hoyTienda(ahora), creadoEn: en, actualizadoEn: en
  };
}

// ------------------------------------------------------------ lectura

export type EstadoPagados = { estado: 'cargando' } | { estado: 'error' } | { estado: 'listo'; pedidos: PedidoPagado[] };

export function usePedidosPagados(db: Firestore): EstadoPagados {
  const [e, setE] = useState<EstadoPagados>({ estado: 'cargando' });
  useEffect(() => onSnapshot(
    collection(db, COL_PEDIDOS_PAGADOS),
    s => setE({ estado: 'listo', pedidos: s.docs.map(d => ({ ...(d.data() as PedidoPagado), id: d.id })).sort((a, b) => String(b.creadoEn).localeCompare(String(a.creadoEn))) }),
    () => setE({ estado: 'error' })
  ), [db]);
  return e;
}

export async function leerComprobante(db: Firestore, id: string): Promise<string> {
  try {
    const d = await getDoc(doc(db, COL_COMPROBANTES, id));
    const url = d.exists() ? d.data().fotoUrl : '';
    return typeof url === 'string' && /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(url) ? url : '';
  } catch {
    return '';
  }
}

// ------------------------------------------------------------ acciones

const paso = (estado: string, perfil: PerfilUsuario, en: string, nota?: string): PasoHistorial => ({ estado, por: perfil.nombre, rol: perfil.rol, en, ...(nota ? { nota } : {}) });
const pesos = (n: number) => `$${Number(n || 0).toLocaleString('es-MX', { maximumFractionDigits: 2 })}`;

function avisoPersona(tx: Transaction, db: Firestore, p: PedidoPagado, texto: string, ahora: Date) {
  const n = nuevoAviso({ texto, link: 'apartados', paraId: p.personaId, rolDestino: 'emprendedora_lider', origen: 'interno' }, ahora);
  tx.set(doc(db, 'notificaciones', n.id), n);
}

class ErrorPagado extends Error {}

/** Estados desde los que el equipo registra el pago (le llega el comprobante por WhatsApp) y lo manda a caja. */
export const ESTADOS_REGISTRAR_PAGO: EstadoPagado[] = ['pago_disponible', 'por_confirmar', 'rechazado'];
export const puedeRegistrarPago = (p: Pick<PedidoPagado, 'estado'>) => ESTADOS_REGISTRAR_PAGO.includes(p.estado);

/**
 * Revisa referencia y monto de un pago de la página (al mandarlo a la caja y
 * al terminarlo ahí). `saldoSolicitado`: lo que se usa de su saldo a favor
 * (al registrarlo); si no se da, el que quedó guardado en el comprobante.
 */
export function revisarPagoPedido(pedido: PedidoPagado, referencia: string, montoRecibido?: number, saldoSolicitado?: number):
  { error: string } | { saldoUsado: number; porTransferir: number; refNorm: string; recibido: number; excedente: number } {
  const totales = totalesVentaPedido(lineasVentaPedido(pedido));
  const solicitado = saldoSolicitado ?? (Number(pedido.comprobante?.saldoSolicitado) || 0);
  if (!Number.isFinite(solicitado) || solicitado < 0) return { error: 'Escribe cuánto saldo a favor usa (0 o más).' };
  if (solicitado > totales.total + 0.001) return { error: `No puede usar más saldo a favor que el total (${pesos(totales.total)}).` };
  // Lo que paga con su saldo a favor; el resto, por transferencia.
  const saldoUsado = Math.min(totales.total, Math.round(solicitado * 100) / 100);
  const porTransferir = Math.round((totales.total - saldoUsado) * 100) / 100;
  const refNorm = porTransferir > 0 ? referencia.replace(/\s+/g, '').toUpperCase() : '';
  // Sin referencia no se puede saber si esa transferencia ya se registró antes.
  if (porTransferir > 0 && refNorm.length < 4) return { error: 'Escribe la referencia (o clave de rastreo) de la transferencia: evita registrar la misma transferencia dos veces.' };
  const recibido = porTransferir <= 0 ? 0 : montoRecibido == null ? porTransferir : Math.round(montoRecibido * 100) / 100;
  if (porTransferir > 0 && (!Number.isFinite(recibido) || recibido <= 0)) return { error: 'Escribe el monto que depositó.' };
  if (recibido < porTransferir) return { error: `Depositó menos de lo que faltaba (${pesos(porTransferir)}). Si falta dinero, rechaza el comprobante con el motivo.` };
  return { saldoUsado, porTransferir, refNorm, recibido, excedente: Math.round((recibido - porTransferir) * 100) / 100 };
}

/**
 * Registrar el pago y mandarlo a Caja X: el comprobante le llegó al equipo por
 * WhatsApp (o lo subió en la página). Guarda la referencia y el saldo a favor
 * que usa, y el pago queda esperando en esa caja. Todavía NO hay venta: el
 * cajero la termina (ticket, compra y descuento del saldo) una sola vez.
 */
export async function mandarACaja(
  db: Firestore, pedido: PedidoPagado, caja: string, referencia: string, perfil: PerfilUsuario, equipo: string, ahora = new Date(),
  montoRecibido?: number, saldoSolicitado?: number
): Promise<string | null> {
  if (!puedeConfirmarPagos(perfil)) return 'Solo el equipo de la tienda confirma pagos.';
  const r = revisarPagoPedido(pedido, referencia, montoRecibido, saldoSolicitado);
  if ('error' in r) return r.error;
  const pedidoRef = doc(db, COL_PEDIDOS_PAGADOS, pedido.id);
  const refPago = r.refNorm ? doc(db, COLECCION_REFERENCIAS, `transferencia_${r.refNorm}`) : null;
  const saldoRef = r.saldoUsado > 0 ? doc(db, COL_SALDOS, pedido.personaId) : null;
  try {
    await runTransaction(db, async tx => {
      const actual = await tx.get(pedidoRef);
      const usada = refPago ? await tx.get(refPago) : null;
      const saldoSnap = saldoRef ? await tx.get(saldoRef) : null;
      if (!actual.exists() || !ESTADOS_REGISTRAR_PAGO.includes(actual.data().estado as EstadoPagado)) throw new ErrorPagado('Este pago ya se registró o el pedido cambió (quizá desde la página).');
      if (usada?.exists()) throw new ErrorPagado(`Esa referencia de transferencia ya se registró antes (folio ${String(usada.data().folio ?? '?')}). Revisa el comprobante.`);
      if (saldoSnap) {
        const saldo = Number(saldoSnap.exists() ? saldoSnap.data().saldo : 0) || 0;
        if (r.saldoUsado > saldo + 0.001) throw new ErrorPagado(`Su saldo a favor ya solo es de ${pesos(saldo)}: no alcanza para usar ${pesos(r.saldoUsado)}.`);
      }
      const en = ahora.toISOString();
      const previo = (actual.data().comprobante ?? {}) as Record<string, unknown>;
      const comprobante: Record<string, unknown> = { ...previo, referencia: r.refNorm, registradoPor: perfil.nombre, registradoEn: en, via: 'whatsapp' };
      if (r.saldoUsado > 0) comprobante.saldoSolicitado = r.saldoUsado;
      else delete comprobante.saldoSolicitado;
      tx.update(pedidoRef, {
        estado: 'en_caja',
        comprobante,
        enCaja: { caja, referencia: r.refNorm, monto: r.recibido, por: perfil.nombre, en },
        historial: [...((actual.data().historial as PasoHistorial[]) ?? []), paso('en_caja', perfil, en, `Pago recibido por WhatsApp · mandado a ${nombreCaja(caja)}`)],
        actualizadoEn: en
      });
      avisoPersona(tx, db, pedido, `¡Tu pago de ${pesos(pedido.total)} quedó confirmado! En un momento se genera tu ticket.`, ahora);
      const reg = nuevoRegistroActividad(perfil, 'apartados', 'mandar_pago_a_caja', conOrigen(`Pago de ${pedido.personaNombre} (${pesos(pedido.total)}) confirmado y mandado a ${nombreCaja(caja)}`, equipo), equipo, ahora);
      tx.set(doc(db, 'auditoria', reg.id), reg);
    });
    return null;
  } catch (e) {
    if (e instanceof ErrorPagado) return e.message;
    return 'No se pudo mandar a la caja. Revisa tu conexión e inténtalo otra vez.';
  }
}

/** Pagos de la página que esperan en una caja. */
export const pagosEnCaja = (pedidos: PedidoPagado[], caja: string) =>
  pedidos.filter(p => p.estado === 'en_caja' && p.enCaja?.caja === caja).sort((a, b) => (a.enCaja?.en ?? '').localeCompare(b.enCaja?.en ?? ''));

/** El cajero termina un pago de la página: venta en SU caja (folio de la tienda), compra para Plan MW e historial de tickets. */
export async function terminarPagoEnCaja(
  db: Firestore, pedido: PedidoPagado, caja: string, referencia: string, perfil: PerfilUsuario, equipo: string, ahora = new Date()
): Promise<{ ok: true; folio: string; excedente: number; venta: VentaRegistrada } | { ok: false; error: string }> {
  const fechaDia = hoyTienda(ahora);
  const lineas = lineasVentaPedido(pedido);
  const totales = totalesVentaPedido(lineas);
  const rev = revisarPagoPedido(pedido, referencia, pedido.enCaja?.monto);
  if ('error' in rev) return { ok: false, error: rev.error };
  const { saldoUsado, refNorm, recibido, excedente } = rev;
  const turnoRef = doc(db, COLECCION_TURNOS, idTurno(fechaDia, caja));
  const saldoRef = excedente > 0 || saldoUsado > 0 ? doc(db, COL_SALDOS, pedido.personaId) : null;
  const pedidoRef = doc(db, COL_PEDIDOS_PAGADOS, pedido.id);
  const recibosRef = doc(db, COLECCION_CONTADORES, 'recibos');
  const ordenesRef = doc(db, COLECCION_CONTADORES, 'ordenes');
  const indiceRef = doc(db, COL_TICKETS_PERSONA, idIndicePersona(pedido.personaId, fechaDia));
  const refPago = refNorm ? doc(db, COLECCION_REFERENCIAS, `transferencia_${refNorm}`) : null;
  try {
    const venta = await runTransaction(db, async tx => {
      const actual = await tx.get(pedidoRef);
      const turno = await tx.get(turnoRef);
      const recibos = await tx.get(recibosRef);
      const ordenes = await tx.get(ordenesRef);
      const indice = await tx.get(indiceRef);
      const usada = refPago ? await tx.get(refPago) : null;
      const saldoSnap = saldoRef ? await tx.get(saldoRef) : null;
      if (!actual.exists() || actual.data().estado !== 'en_caja') throw new ErrorPagado('Este pago ya se terminó (quizá en otra caja).');
      if (!turno.exists() || turno.data().estado !== 'abierta') throw new ErrorPagado(`${nombreCaja(caja)} no está abierta. Ábrela para terminar el pago.`);
      if (usada?.exists()) throw new ErrorPagado(`Esa referencia de transferencia ya se registró antes (folio ${String(usada.data().folio ?? '?')}). Revisa el comprobante.`);
      const numero = Number(recibos.exists() ? recibos.data().siguiente : 1) || 1;
      const orden = Number(ordenes.exists() ? ordenes.data().siguiente : 1) || 1;
      const folio = formatoRecibo(fechaDia, numero);
      const en = ahora.toISOString();
      const saldoAntes = Number(saldoSnap?.exists() ? saldoSnap.data().saldo : 0) || 0;
      if (saldoUsado > saldoAntes + 0.001) throw new ErrorPagado(`Pidió pagar ${pesos(saldoUsado)} con su saldo a favor, pero ya solo tiene ${pesos(saldoAntes)}. Rechaza el pago con ese motivo.`);
      const saldoFinal = Math.round((saldoAntes - saldoUsado + excedente) * 100) / 100;
      const v = {
        id: folio, folio, orden, caja, turnoId: turnoRef.id, fechaDia, fechaLocal: en,
        cliente: { tipo: pedido.tipoPersona === 'lider' ? 'lider' : 'emprendedora', personaId: pedido.personaId, nombre: pedido.personaNombre, membresia: pedido.usuario || null },
        lineas, totales,
        pagos: [
          ...(saldoUsado > 0 ? [{ metodo: 'saldo_favor', monto: saldoUsado }] : []),
          ...(recibido > 0 ? [{ metodo: 'transferencia', monto: recibido, ...(refNorm ? { referencia: refNorm } : {}) }] : [])
        ],
        recibido: Math.round((recibido + saldoUsado) * 100) / 100, cambio: 0,
        ...(excedente > 0 ? { excedenteASaldo: excedente } : {}),
        ...(excedente > 0 || saldoUsado > 0 ? { saldoAFavor: { usado: saldoUsado, guardado: excedente, saldoFinal } } : {}),
        cobradoPor: { uid: perfil.uid, nombre: perfil.nombre, rol: perfil.rol },
        equipo, estado: 'completada', origen: 'en_linea', pedidoId: pedido.id, comentarios: `Pedido en línea ${pedido.id}`
      } as unknown as VentaRegistrada;
      tx.set(doc(db, COLECCION_VENTAS, folio), { ...v, fecha: serverTimestamp() });
      tx.set(recibosRef, { siguiente: numero + 1 }, { merge: true });
      tx.update(turnoRef, { numVentas: (Number(turno.data().numVentas) || 0) + 1 });
      tx.set(ordenesRef, { siguiente: orden + 1 }, { merge: true });
      // Lo pagado con saldo a favor cuenta, salvo que Administración lo haya apagado.
      const compraTotal = compraDePedido(lineas);
      const factorSinSaldo = saldoCuentaGlobal() ? 1 : totales.total > 0 ? Math.max(0, (totales.total - saldoUsado) / totales.total) : 0;
      const compra = { normal: r2(compraTotal.normal * factorSinSaldo), souvenir: r2(compraTotal.souvenir * factorSinSaldo) };
      if (compra.normal + compra.souvenir > 0) {
        tx.set(doc(db, COL_COMPRAS, idCompraVenta(folio)), {
          tipo: 'venta', folio, personaId: pedido.personaId, personaNombre: pedido.personaNombre, ...compra,
          estado: 'confirmada', fechaCuenta: en, origen: 'brillo', por: perfil.nombre, porRol: perfil.rol, en
        });
      }
      const previos = (indice.exists() ? (indice.data().tickets as unknown[]) : []) ?? [];
      tx.set(indiceRef, { personaId: pedido.personaId, mes: fechaDia.slice(0, 7), tickets: [...previos, resumenTicket(v)] });
      if (refPago) tx.set(refPago, { metodo: 'transferencia', referencia: refNorm, monto: recibido, folio, fechaDia, fecha: serverTimestamp() });
      if (saldoRef) tx.set(saldoRef, { personaId: pedido.personaId, personaNombre: pedido.personaNombre, saldo: saldoFinal, actualizadoEn: en, ...(saldoUsado > 0 ? { ultimoMovimiento: `${folio}__uso` } : {}) }, { merge: true });
      if (saldoUsado > 0) tx.set(doc(db, COL_SALDO_MOVIMIENTOS, `${folio}__uso`), { personaId: pedido.personaId, tipo: 'uso', monto: saldoUsado, folio, fecha: en, por: perfil.nombre });
      if (excedente > 0) tx.set(doc(db, COL_SALDO_MOVIMIENTOS, `${folio}__excedente`), { personaId: pedido.personaId, tipo: 'abono', origen: 'excedente', monto: excedente, folio, fecha: en, por: perfil.nombre });
      tx.update(pedidoRef, {
        estado: 'confirmado', venta: { folio, en, por: perfil.nombre },
        historial: [...((actual.data().historial as PasoHistorial[]) ?? []), paso('confirmado', perfil, en, `Venta ${folio} · ${nombreCaja(caja)}`)],
        actualizadoEn: en
      });
      avisoPersona(tx, db, pedido, `¡Listo! Tu ticket ${folio} de ${pesos(pedido.total)} ya está en tu historial. ${saldoUsado > 0 ? `Se usaron ${pesos(saldoUsado)} de tu saldo a favor. ` : ''}${excedente > 0 ? `Depositaste ${pesos(excedente)} de más: quedaron como tu saldo a favor. ` : ''}${esForanea(pedido) ? 'Te avisamos cuando tu paquete vaya en camino.' : 'Te avisamos cuando esté en tu bolsita, en la caja de pagados.'}`, ahora);
      const reg = nuevoRegistroActividad(perfil, 'apartados', 'confirmar_pago_pedido', conOrigen(`Pago de la página de ${pedido.personaNombre} (${pesos(pedido.total)}) terminado · venta ${folio} en ${nombreCaja(caja)}${excedente > 0 ? ` · ${pesos(excedente)} de más a saldo a favor` : ''}`, equipo), equipo, ahora);
      tx.set(doc(db, 'auditoria', reg.id), reg);
      return v;
    });
    avisarCompra(pedido.personaId, ahora.toISOString());
    return { ok: true, folio: venta.folio, excedente, venta };
  } catch (e) {
    if (e instanceof ErrorPagado) return { ok: false, error: e.message };
    return { ok: false, error: 'No se pudo terminar el pago. Revisa tu conexión e inténtalo otra vez.' };
  }
}

export async function rechazarPago(db: Firestore, pedido: PedidoPagado, motivo: string, perfil: PerfilUsuario, ahora = new Date()): Promise<string | null> {
  const ref = doc(db, COL_PEDIDOS_PAGADOS, pedido.id);
  const en = ahora.toISOString();
  const rechazo = { motivo: motivo.trim().slice(0, 200) || 'El comprobante no es válido', por: perfil.nombre, en, plazo: hoyTienda(ahora) };
  try {
    await runTransaction(db, async tx => {
      const actual = await tx.get(ref);
      if (!actual.exists() || actual.data().estado !== 'por_confirmar') throw new ErrorPagado('Este pago ya se revisó.');
      tx.update(ref, { estado: 'rechazado', rechazo, historial: [...((actual.data().historial as PasoHistorial[]) ?? []), paso('rechazado', perfil, en, rechazo.motivo)], actualizadoEn: en });
      avisoPersona(tx, db, pedido, `Tu comprobante de pago (${pesos(pedido.total)}) no se pudo validar: ${rechazo.motivo}. Sube otro hoy antes de las 11:59 p.m. o tus piezas regresarán al catálogo.`, ahora);
    });
    return null;
  } catch (e) {
    return e instanceof ErrorPagado ? e.message : 'No se pudo guardar. Revisa tu conexión.';
  }
}

/** Envío de una foránea con el subtotal que quedó (mismas reglas que la página). */
export function envioPedido(categoria: string, subtotal: number): { envio: number; gratis: boolean; sinConfigurar: boolean } {
  if (categoria !== 'foranea' || subtotal <= 0) return { envio: 0, gratis: false, sinConfigurar: false };
  const desde = numeroConfig('pedidos', 'envio_gratis_desde', 4000);
  if (subtotal >= desde) return { envio: 0, gratis: true, sinConfigurar: false };
  const costo = valorConfig('pedidos', 'envio_foranea');
  return typeof costo === 'number' && costo >= 0 ? { envio: costo, gratis: false, sinConfigurar: false } : { envio: 0, gratis: false, sinConfigurar: true };
}

/**
 * Revisión en bolsita terminada (todas marcadas): las que no estaban salen
 * del pedido y se recalculan subtotal, envío y total. Sin piezas → cancelado.
 * null si todavía faltan piezas por revisar. Pura, para probarla.
 */
export function terminarRevision(datos: Pick<PedidoPagado, 'piezas' | 'categoria' | 'piezasQuitadas'>): { estado: 'pago_disponible' | 'cancelado'; piezas: PiezaPagada[]; quitadas: PiezaPagada[]; subtotal: number; envio: ReturnType<typeof envioPedido>; total: number } | null {
  if (datos.piezas.some(x => !x.bolsita)) return null;
  const piezas = datos.piezas.filter(x => x.bolsita!.estado === 'ok');
  const quitadas = datos.piezas.filter(x => x.bolsita!.estado === 'no');
  const subtotal = r2(piezas.reduce((s, x) => s + (Number(x.total) || 0), 0));
  const envio = envioPedido(datos.categoria, subtotal);
  return { estado: piezas.length ? 'pago_disponible' : 'cancelado', piezas, quitadas, subtotal, envio, total: r2(subtotal + envio.envio) };
}

/**
 * Confirma en bolsita una pieza ('ok'), la marca como que no la tenemos
 * ('no'), o con piezaId null confirma todas las que falten. Al quedar todas
 * revisadas se habilita el pago (o se cancela si no quedó ninguna) y se le avisa.
 */
export async function revisarBolsita(db: Firestore, pedido: PedidoPagado, piezaId: string | null, decision: 'ok' | 'no', perfil: PerfilUsuario, ahora = new Date()): Promise<{ error: string | null; terminado: boolean; estado?: string }> {
  const en = ahora.toISOString();
  const ref = doc(db, COL_PEDIDOS_PAGADOS, pedido.id);
  try {
    let fin: ReturnType<typeof terminarRevision> = null;
    await runTransaction(db, async tx => {
      const actual = await tx.get(ref);
      if (!actual.exists() || actual.data().estado !== 'esperando_bolsita') throw new ErrorPagado('Este pedido cambió; revisa la lista.');
      const datos = actual.data() as PedidoPagado;
      const piezas = datos.piezas.map(x => (!x.bolsita && (piezaId === null || x.id === piezaId) ? { ...x, bolsita: { estado: decision, por: perfil.nombre, en } } : x));
      fin = terminarRevision({ ...datos, piezas });
      if (!fin) { tx.update(ref, { piezas, actualizadoEn: en }); return; }
      const nota = fin.quitadas.length ? `No estaban: ${fin.quitadas.map(x => x.producto).join(', ')}` : 'Todas las piezas fueron confirmadas en bolsita';
      tx.update(ref, {
        estado: fin.estado, piezas: fin.piezas,
        ...(fin.quitadas.length ? { piezasQuitadas: [...(datos.piezasQuitadas ?? []), ...fin.quitadas] } : {}),
        subtotal: fin.subtotal, envio: fin.envio.envio, envioGratis: fin.envio.gratis, envioPorConfirmar: fin.envio.sinConfigurar, total: fin.total,
        bolsitaConfirmadaEn: en, actualizadoEn: en,
        historial: [...(datos.historial ?? []), paso(fin.estado, perfil, en, nota)]
      });
      const quitadas = fin.quitadas.length ? ` ${fin.quitadas.length === 1 ? 'Esta pieza no estaba disponible y se quitó' : 'Estas piezas no estaban disponibles y se quitaron'} de tu pedido: ${fin.quitadas.map(x => x.producto).join(', ')}.` : '';
      avisoPersona(tx, db, pedido, fin.estado === 'cancelado'
        ? `Lo sentimos: ninguna de las piezas de tu pedido estaba disponible, así que se canceló.${quitadas}`
        : `¡Tus piezas ya están confirmadas en bolsita! Puedes pagar ${pesos(fin.total)} ahora.${quitadas}`, ahora);
    });
    const f = fin as ReturnType<typeof terminarRevision>;
    return { error: null, terminado: !!f, estado: f?.estado };
  } catch (e) {
    return { error: e instanceof ErrorPagado ? e.message : 'No se pudo guardar. Revisa tu conexión.', terminado: false };
  }
}

/** "Confirmar todas en bolsita": las que falten por revisar quedan confirmadas. */
export async function confirmarBolsitaPedido(db: Firestore, pedido: PedidoPagado, perfil: PerfilUsuario, ahora = new Date()): Promise<string | null> {
  return (await revisarBolsita(db, pedido, null, 'ok', perfil, ahora)).error;
}

export async function avanzarPedido(
  db: Firestore, pedido: PedidoPagado, estado: EstadoPagado, perfil: PerfilUsuario, datos: { paqueteria?: string; guia?: string } = {}, ahora = new Date()
): Promise<string | null> {
  if (!pasosDisponibles(pedido).some(p => p.estado === estado)) return 'Ese paso ya no aplica a este pedido.';
  const en = ahora.toISOString();
  const ref = doc(db, COL_PEDIDOS_PAGADOS, pedido.id);
  let envioInfo: PedidoPagado['envioInfo'];
  if (estado === 'enviado') {
    const guia = (datos.guia ?? '').trim().slice(0, 60);
    if (!guia) return 'Escribe el número de guía.';
    envioInfo = { paqueteria: (datos.paqueteria ?? '').trim().slice(0, 40), guia, en, por: perfil.nombre };
  }
  try {
    await runTransaction(db, async tx => {
      const actual = await tx.get(ref);
      if (!actual.exists() || actual.data().estado !== pedido.estado) throw new ErrorPagado('Este pedido cambió; revisa la lista.');
      tx.update(ref, {
        estado, ...(envioInfo ? { envioInfo } : {}), actualizadoEn: en,
        historial: [...((actual.data().historial as PasoHistorial[]) ?? []), paso(estado, perfil, en, envioInfo ? `${envioInfo.paqueteria} ${envioInfo.guia}`.trim() : undefined)]
      });
      if (estado === 'en_bolsita') avisoPersona(tx, db, pedido, 'Tu pedido pagado ya está en tu bolsita, en la caja de pagados del local. ¡Pasa por él cuando quieras!', ahora);
      if (estado === 'enviado' && envioInfo) avisoPersona(tx, db, pedido, `¡Tu pedido va en camino! ${envioInfo.paqueteria ? envioInfo.paqueteria + ', ' : ''}guía ${envioInfo.guia}.`, ahora);
    });
    return null;
  } catch (e) {
    return e instanceof ErrorPagado ? e.message : 'No se pudo guardar. Revisa tu conexión.';
  }
}

/**
 * Regresa al catálogo las piezas de un pedido (stock, disponible, resumen del
 * catálogo e historial de Stock). Hace sus lecturas antes de escribir: llamar
 * después de las demás lecturas de la transacción.
 */
async function regresarPiezasTx(tx: Transaction, db: Firestore, piezas: PiezaPagada[], mov: { referencia: string; nota: string; por: string }, ahora: Date): Promise<void> {
  const ids = [...new Set(piezas.map(p => p.productoId).filter((x): x is string => !!x))];
  const productos = new Map<string, Record<string, unknown>>();
  for (const id of ids) {
    const s = await tx.get(doc(db, 'productos', id));
    if (s.exists()) productos.set(id, s.data());
  }
  const partes = ids.length ? await partesResumenTx(tx, db) : null;
  for (const [id, datos] of productos) {
    const variantes = ((datos.variantes as Record<string, unknown>[]) ?? []).map(v => {
      const n = piezas.filter(p => p.productoId === id && p.varianteId === v.id).length;
      return n ? { ...v, stock: (Number(v.stock) || 0) + n } : v;
    });
    const cambio = { variantes, disponible: variantes.some(v => (Number(v.stock) || 0) > 0) };
    tx.update(doc(db, 'productos', id), cambio);
    escribirEnResumen(tx, db, partes, id, { ...datos, ...cambio });
    for (const v of (datos.variantes as Record<string, unknown>[]) ?? []) {
      const n = piezas.filter(p => p.productoId === id && p.varianteId === v.id).length;
      if (!n) continue;
      const antes = Number(v.stock) || 0;
      anotarMovimiento(tx, db, { productoId: id, varianteId: String(v.id), producto: datos, tipo: 'cancelacion_apartado', cantidad: n, antes, despues: antes + n, referencia: mov.referencia, nota: mov.nota, por: mov.por }, ahora);
    }
  }
}

/** Rechazado y sin otro comprobante al terminar el día: las piezas regresan al catálogo (una sola vez). */
export async function vencerPedido(db: Firestore, pedido: PedidoPagado, ahora = new Date()): Promise<void> {
  const ref = doc(db, COL_PEDIDOS_PAGADOS, pedido.id);
  try {
    // Automático (se venció el plazo): no lo hace nadie, no pide identificarse.
    await sistema.runTransaction(db, async tx => {
      const actual = await tx.get(ref);
      if (!actual.exists() || actual.data().estado !== 'rechazado') return;
      await regresarPiezasTx(tx, db, pedido.piezas, { referencia: pedido.id, nota: `Pedido pagado sin comprobante válido · ${pedido.personaNombre}`, por: 'Sistema' }, ahora);
      const en = ahora.toISOString();
      tx.update(ref, {
        estado: 'vencido', actualizadoEn: en,
        historial: [...((actual.data().historial as PasoHistorial[]) ?? []), { estado: 'vencido', por: 'Sistema', rol: '', en, nota: 'No llegó otro comprobante a tiempo' }]
      });
    });
  } catch {
    /* lo intenta de nuevo quien lo vea después */
  }
}


// ------------------------------------------------------------ cancelar

/** Pasos en los que el equipo (Staff, Encargado y Administración) puede cancelar: antes del ticket. */
export const CANCELABLES_EQUIPO: EstadoPagado[] = ['esperando_bolsita', 'pago_disponible', 'por_confirmar', 'en_caja', 'rechazado'];

/**
 * ¿Se puede cancelar desde Pedidos → Pagados? Solo pedidos del carrito sin
 * ticket. Los que vienen de un apartado liquidado ya cuentan como compra: se
 * resuelven desde Apartados / Ventas.
 */
export function puedeCancelarEquipo(p: Pick<PedidoPagado, 'estado' | 'origen' | 'venta'>): boolean {
  return p.origen === 'carrito' && !p.venta && CANCELABLES_EQUIPO.includes(p.estado);
}

/**
 * Lo que ya pagó y se le abona como saldo a favor al cancelar (sugerido; quien
 * cancela lo confirma):
 *  - En caja: lo que se confirmó que llegó por transferencia.
 *  - Por confirmar: lo que dice su comprobante que transfirió (total menos lo
 *    que pidió pagar con su saldo, que todavía no se le descontó). Hay que
 *    revisar que sí llegó.
 *  - Antes de pagar o con el comprobante rechazado: nada.
 */
export function abonoSugerido(p: Pick<PedidoPagado, 'estado' | 'total' | 'comprobante' | 'enCaja'>): number {
  if (p.estado === 'en_caja') return r2(Number(p.enCaja?.monto) || 0);
  if (p.estado === 'por_confirmar') return r2(Math.max(0, p.total - (Number(p.comprobante?.saldoSolicitado) || 0)));
  return 0;
}

/** ¿Ya hay (o puede haber) dinero de por medio? Entonces se pregunta cuánto abonar. */
export const hayDineroEnPedido = (p: Pick<PedidoPagado, 'estado'>) => p.estado === 'por_confirmar' || p.estado === 'en_caja';

/** Motivo obligatorio (le llega a la e/l y queda en la bitácora). */
export function revisarCancelacion(p: PedidoPagado, motivo: string, abono: number, perfil: Pick<PerfilUsuario, 'rol' | 'permisosBrillo'>): string | null {
  if (!['staff', 'encargado', 'admin'].includes(perfil.rol)) return 'Solo el equipo de la tienda puede cancelar pedidos.';
  if (!puedeCancelarEquipo(p)) return p.venta ? 'Este pedido ya tiene ticket: cancela la venta desde Ventas.' : p.origen === 'apartado' ? 'Este pedido viene de un apartado liquidado: se resuelve desde Apartados.' : 'Este pedido ya no se puede cancelar.';
  if (motivo.trim().length < 3) return 'Escribe el motivo de la cancelación.';
  if (!Number.isFinite(abono) || abono < 0) return 'El saldo a favor no puede ser negativo.';
  if (abono > p.total + 0.001) return `El saldo a favor no puede ser mayor que el total del pedido (${pesos(p.total)}).`;
  if (abono > 0 && !puedeAbonarSaldo(perfil)) return 'Tu cuenta no tiene permiso de agregar saldo a favor: pide a Encargado o Administración que lo cancele.';
  return null;
}

/**
 * Cancela un pedido antes del ticket: las piezas regresan al catálogo, lo que
 * ya pagó (si se indica) se le abona como saldo a favor, y se le avisa con el
 * motivo. Una sola vez (si alguien lo avanzó o canceló antes, no hace nada).
 */
export async function cancelarPedido(db: Firestore, pedido: PedidoPagado, motivo: string, abono: number, perfil: PerfilUsuario, equipo: string, ahora = new Date()): Promise<string | null> {
  const err = revisarCancelacion(pedido, motivo, abono, perfil);
  if (err) return err;
  const ref = doc(db, COL_PEDIDOS_PAGADOS, pedido.id);
  const saldoRef = abono > 0 ? doc(db, COL_SALDOS, pedido.personaId) : null;
  const en = ahora.toISOString();
  const texto = motivo.trim().slice(0, 200);
  const monto = r2(abono);
  try {
    await runTransaction(db, async tx => {
      const actual = await tx.get(ref);
      const saldoSnap = saldoRef ? await tx.get(saldoRef) : null;
      if (!actual.exists()) throw new ErrorPagado('Este pedido ya no existe.');
      const d = actual.data() as PedidoPagado;
      if (!puedeCancelarEquipo(d)) throw new ErrorPagado('Este pedido ya cambió (quizá ya se cobró o se canceló). Revísalo de nuevo.');
      // Una pieza que en la revisión de bolsita resultó que no la tenemos no regresa al catálogo.
      await regresarPiezasTx(tx, db, (d.piezas ?? []).filter(x => x.bolsita?.estado !== 'no'), { referencia: pedido.id, nota: `Pedido cancelado · ${pedido.personaNombre} · ${texto}`, por: perfil.nombre }, ahora);
      if (saldoRef) {
        const antes = Number(saldoSnap?.exists() ? saldoSnap.data().saldo : 0) || 0;
        tx.set(saldoRef, { personaId: pedido.personaId, personaNombre: pedido.personaNombre, saldo: r2(antes + monto), actualizadoEn: en }, { merge: true });
        tx.set(doc(db, COL_SALDO_MOVIMIENTOS, `${pedido.id}__cancelacion`), { personaId: pedido.personaId, tipo: 'abono', origen: 'cancelacion_pedido', monto, folio: pedido.id, referencia: `Pedido ${pedido.id} cancelado`, fecha: en, por: perfil.nombre });
      }
      tx.update(ref, {
        estado: 'cancelado',
        cancelacion: { motivo: texto, por: perfil.nombre, rol: perfil.rol, en, abono: monto },
        historial: [...(d.historial ?? []), paso('cancelado', perfil, en, `${texto}${monto > 0 ? ` · ${pesos(monto)} a saldo a favor` : ''}`)],
        actualizadoEn: en
      });
      avisoPersona(tx, db, pedido, `Tu pedido de ${pesos(pedido.total)} se canceló: ${texto}.${monto > 0 ? ` Lo que pagaste (${pesos(monto)}) quedó como tu saldo a favor.` : ''}`, ahora);
      const reg = nuevoRegistroActividad(perfil, 'apartados', 'cancelar_pedido', conOrigen(`Pedido de ${pedido.personaNombre} (${pesos(pedido.total)}, ${d.piezas?.length ?? 0} pieza${d.piezas?.length === 1 ? '' : 's'}) cancelado: ${texto}${monto > 0 ? ` · ${pesos(monto)} a saldo a favor` : ''}`, equipo), equipo, ahora);
      tx.set(doc(db, 'auditoria', reg.id), reg);
    });
    return null;
  } catch (e) {
    return e instanceof ErrorPagado ? e.message : 'No se pudo cancelar. Revisa tu conexión.';
  }
}
