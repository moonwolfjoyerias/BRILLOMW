// Editar un ticket ya cobrado (solo Administración): cliente, formas de
// pago, piezas y comentarios. En una sola transacción ajusta todo lo que la
// venta tocó: existencias (con su Historial de Stock), la compra del Plan MW,
// el historial de tickets de la e/l (la anterior y la nueva), las
// referencias de pago y la Actividad (quién cambió qué y por qué).
// El folio no cambia. Se puede editar cualquier ticket: con saldo a favor
// (el saldo de la e/l se ajusta solo, con su movimiento), con promociones
// (cada pieza conserva el descuento de promoción que tenía), con garantía
// (se puede cambiar la diferencia o quitarla; su registro se actualiza) y
// los de pedidos en línea.
import { FirebaseError } from 'firebase/app';
import { collection, doc, runTransaction, type Firestore } from '../datos/firestore';
import type { PerfilUsuario } from '../sesion/perfil';
import { conOrigen, nuevoRegistroActividad } from '../pagina/actividad';
import { escribirEnResumen, partesResumenTx } from '../pagina/resumenCatalogo';
import { anotarMovimiento } from '../stock/acciones';
import { avisarCompra } from '../compras/avisoCompra';
import { COL_COMPRAS, compraDeVenta, conservarFechaManual, fechaCuentaDe, idCompraVenta, type CompraVenta } from '../compras/modelo';
import { calcularTotales, llevaReferencia, nombreMetodo, normalizarReferencia, type ClienteVenta, type LineaCarrito, type PagoRegistrado } from './carrito';
import { COLECCION_AJUSTES_VENTA, COLECCION_TURNOS, fechaLocal, idTurno, type AjusteVentaCorte } from '../caja/turno';
import { COL_CAMBIOS, COL_SALDOS, COL_SALDO_MOVIMIENTOS, piezasRegresables, piezasYaRegresadas, valorCambio, type CambioEnVenta, type CambioFisico } from './cambios';
import { COL_GARANTIAS, type Garantia } from './garantias';
import { COL_TICKETS_PERSONA, idIndicePersona, resumenTicket, type ResumenTicket } from './historial';
import { COLECCION_REFERENCIAS, COLECCION_VENTAS, lineasVendidas, type LineaVendida, type VentaRegistrada } from './registrarVenta';

export const puedeEditarVentas = (rol: PerfilUsuario['rol']) => rol === 'admin';

/** Por qué solo se pueden cambiar los comentarios (null = se puede editar todo). */
export function soloComentarios(v: VentaRegistrada): string | null {
  if (v.estado !== 'completada') return 'La venta está cancelada.';
  // Liquidó piezas de un apartado: sus renglones y pagos no se editan (solo los comentarios).
  if (v.apartados?.length) return 'Este ticket liquidó piezas de un apartado: solo se pueden editar los comentarios.';
  // Depósito de saldo a favor o tarjeta de regalo: su renglón y su pago no se cambian (para corregir, se cancela).
  const esp = v.lineas.find(l => l.especial)?.especial;
  if (esp) return `Este ticket es ${esp.tipo === 'deposito_saldo' ? 'un depósito de saldo a favor' : 'la venta de una tarjeta de regalo'}: solo se pueden editar los comentarios. Para corregirlo, cancélalo y hazlo de nuevo.`;
  return null;
}

/** Las piezas del ticket como renglones de carrito (para recalcular precios si cambia la clienta). */
export function carritoDesdeVenta(v: VentaRegistrada, descuentoActual: (productoId: string) => number | undefined): LineaCarrito[] {
  return v.lineas.map((l, i) => ({
    clave: l.productoId && l.varianteId ? `${l.productoId}|${l.varianteId}` : `servicio-${i}`,
    productoId: l.productoId,
    varianteId: l.varianteId,
    descripcion: l.descripcion,
    nombre: l.nombre,
    categoria: l.categoria,
    colorOro: l.colorOro,
    variante: l.variante,
    codigo: l.codigo,
    material: l.material,
    cantidad: l.cantidad,
    precioEtiqueta: l.precioEtiqueta,
    // El % de mayoreo que se usó; si se vendió a público, el del producto (por si ahora es e/l).
    descuentoMayoreo: l.descuentoAplicado || (l.productoId ? descuentoActual(l.productoId) : undefined) || 0,
    esServicio: l.esServicio,
    ...(l.tipoServicio ? { tipoServicio: l.tipoServicio } : {}),
    disponible: null,
    ...(l.noComisionable ? { noComisionable: true } : {}),
    ...(l.descuentoManual ? { descuentoManual: l.descuentoManual } : {}),
    ...(l.precioCambiado ? { precioCambiado: l.precioCambiado } : {}),
    ...(l.garantia ? { garantia: l.garantia } : {})
  }));
}

/**
 * Promociones al editar: cada pieza que se queda conserva el descuento de
 * promoción que tenía (por pieza); las que se agregan, sin promoción.
 */
export function promosEdicion(v: Pick<VentaRegistrada, 'lineas'>, carrito: Pick<LineaCarrito, 'clave' | 'cantidad'>[]): { porLinea: Record<string, number>; total: number } {
  const porPieza = new Map<string, number>();
  v.lineas.forEach((l, i) => {
    if (!l.descuentoPromocion || !l.cantidad) return;
    const k = l.productoId && l.varianteId ? `${l.productoId}|${l.varianteId}` : `servicio-${i}`;
    porPieza.set(k, l.descuentoPromocion / l.cantidad);
  });
  const porLinea: Record<string, number> = {};
  let total = 0;
  carrito.forEach(l => {
    const u = porPieza.get(l.clave);
    if (!u) return;
    porLinea[l.clave] = Math.round(u * l.cantidad * 100) / 100;
    total += porLinea[l.clave];
  });
  return { porLinea, total: Math.round(total * 100) / 100 };
}

/** Saldo a favor de un ticket: lo usado (pagos con saldo) y lo guardado (cambio físico a saldo + excedente). */
export function saldoDeTicket(pagos: Pick<PagoRegistrado, 'metodo' | 'monto'>[], cambioFisico: Pick<CambioEnVenta, 'aSaldo'> | null | undefined, excedente: number) {
  const usado = Math.round(pagos.filter(p => p.metodo === 'saldo_favor').reduce((t, p) => t + p.monto, 0) * 100) / 100;
  const guardado = Math.round(((Number(cambioFisico?.aSaldo) || 0) + (Number(excedente) || 0)) * 100) / 100;
  return { usado, guardado };
}

export function datosCambioFisicoEditado(
  cliente: ClienteVenta,
  cambioFisico: CambioEnVenta,
  actualizadoEn: string
): Pick<CambioFisico, 'personaId' | 'cliente' | 'piezas' | 'actualizadoEn'> {
  if (cliente.tipo === 'publico' || !cliente.personaId) throw new Error('El cambio físico debe quedar ligado a una emprendedora o líder.');
  return {
    personaId: cliente.personaId,
    cliente,
    piezas: cambioFisico.piezas,
    actualizadoEn
  };
}

/** Piezas que regresan (+) o salen (−) del inventario por la edición, por producto|variante. */
export function diferenciaPiezas(antes: LineaVendida[], despues: LineaVendida[]): Map<string, number> {
  const d = new Map<string, number>();
  const sumar = (ls: LineaVendida[], signo: number) => ls.forEach(l => {
    if (l.esServicio || !l.productoId || !l.varianteId) return;
    const k = `${l.productoId}|${l.varianteId}`;
    d.set(k, (d.get(k) ?? 0) + signo * l.cantidad);
  });
  sumar(antes, 1);
  sumar(despues, -1);
  [...d].forEach(([k, n]) => { if (!n) d.delete(k); });
  return d;
}

const clavePago = (p: PagoRegistrado) => `${p.metodo}_${p.referencia}`;
const textoPagos = (ps: PagoRegistrado[]) => ps.map(p => `${nombreMetodo(p.metodo)} $${p.monto.toFixed(2)}${p.referencia ? ` (${p.referencia})` : ''}`).join(' + ') || 'sin pagos';
const textoPiezas = (ls: LineaVendida[]) => ls.map(l => `${l.cantidad}× ${l.nombre}${l.variante ? ` ${l.variante}` : ''}`).join(', ') || 'sin piezas';
const textoCambio = (c: CambioEnVenta | undefined) => c?.piezas.map(p => `${p.nombre}${p.variante ? ` ${p.variante}` : ''}`).join(', ') || 'sin piezas';

/** Lista legible de lo que cambió (para la Actividad y el ticket). */
export function describirEdicion(v: VentaRegistrada, n: Pick<VentaRegistrada, 'cliente' | 'lineas' | 'pagos' | 'totales' | 'comentarios' | 'cambioFisico'>): string[] {
  const c: string[] = [];
  if ((v.cliente.personaId ?? v.cliente.nombre) !== (n.cliente.personaId ?? n.cliente.nombre) || v.cliente.tipo !== n.cliente.tipo) c.push(`Cliente: ${v.cliente.nombre} → ${n.cliente.nombre}`);
  if (textoPiezas(v.lineas) !== textoPiezas(n.lineas)) c.push(`Piezas: ${textoPiezas(v.lineas)} → ${textoPiezas(n.lineas)}`);
  if (textoCambio(v.cambioFisico) !== textoCambio(n.cambioFisico)) c.push(`Cambio físico: ${textoCambio(v.cambioFisico)} → ${textoCambio(n.cambioFisico)}`);
  if (Math.round(v.totales.total * 100) !== Math.round(n.totales.total * 100)) c.push(`Total: $${v.totales.total.toFixed(2)} → $${n.totales.total.toFixed(2)}`);
  if (textoPagos(v.pagos) !== textoPagos(n.pagos)) c.push(`Forma de pago: ${textoPagos(v.pagos)} → ${textoPagos(n.pagos)}`);
  if ((v.comentarios ?? '') !== (n.comentarios ?? '')) c.push(`Comentarios: "${v.comentarios ?? ''}" → "${n.comentarios ?? ''}"`);
  return c;
}

export function diferenciaCorteVenta(antes: VentaRegistrada, despues: VentaRegistrada): AjusteVentaCorte['diferencia'] {
  const resumen = (v: VentaRegistrada) => ({
    piezas: v.totales.piezas,
    total: v.totales.total,
    totalEtiqueta: v.totales.totalEtiqueta,
    descuentoMayoreo: v.totales.descuentoMayoreo,
    descuentoManual: v.totales.descuentoManual ?? 0,
    baseSinIva: v.totales.baseSinIva,
    iva: v.totales.iva,
    souvenirs: v.totales.totalSouvenirs,
    totalMayoreo: v.cliente.tipo === 'publico' ? 0 : v.totales.total,
    totalPublico: v.cliente.tipo === 'publico' ? v.totales.total : 0,
    cambioEntregado: v.cambio,
    excedenteASaldo: Number(v.excedenteASaldo) || 0
  });
  const a = resumen(antes);
  const d = resumen(despues);
  const porMetodo: Record<string, number> = {};
  for (const p of antes.pagos) porMetodo[p.metodo] = (porMetodo[p.metodo] ?? 0) - p.monto;
  for (const p of despues.pagos) porMetodo[p.metodo] = (porMetodo[p.metodo] ?? 0) + p.monto;
  Object.keys(porMetodo).forEach(m => {
    porMetodo[m] = Math.round(porMetodo[m] * 100) / 100;
    if (!porMetodo[m]) delete porMetodo[m];
  });
  return {
    piezas: d.piezas - a.piezas,
    total: Math.round((d.total - a.total) * 100) / 100,
    totalEtiqueta: Math.round((d.totalEtiqueta - a.totalEtiqueta) * 100) / 100,
    descuentoMayoreo: Math.round((d.descuentoMayoreo - a.descuentoMayoreo) * 100) / 100,
    descuentoManual: Math.round((d.descuentoManual - a.descuentoManual) * 100) / 100,
    baseSinIva: Math.round((d.baseSinIva - a.baseSinIva) * 100) / 100,
    iva: Math.round((d.iva - a.iva) * 100) / 100,
    souvenirs: Math.round((d.souvenirs - a.souvenirs) * 100) / 100,
    totalMayoreo: Math.round((d.totalMayoreo - a.totalMayoreo) * 100) / 100,
    totalPublico: Math.round((d.totalPublico - a.totalPublico) * 100) / 100,
    cambioEntregado: Math.round((d.cambioEntregado - a.cambioEntregado) * 100) / 100,
    excedenteASaldo: Math.round((d.excedenteASaldo - a.excedenteASaldo) * 100) / 100,
    porMetodo
  };
}

/**
 * Cuánto cambia el EFECTIVO del ticket al editarlo (negativo = se le regresa
 * dinero a la clienta). Es lo mismo que la diferencia en efectivo que va al
 * corte del día de edición (diferenciaCorteVenta → porMetodo.efectivo).
 */
export function diferenciaEfectivo(antes: { metodo: string; monto: number }[], despues: { metodo: string; monto: number }[]): number {
  const suma = (l: { metodo: string; monto: number }[]) => l.filter(p => p.metodo === 'efectivo').reduce((s, p) => s + (Number(p.monto) || 0), 0);
  return Math.round((suma(despues) - suma(antes)) * 100) / 100;
}

export interface Edicion {
  cliente: ClienteVenta;
  carrito: LineaCarrito[];
  pagos: PagoRegistrado[];
  cambioFisico?: CambioEnVenta | null;
  comentarios: string;
  motivo: string;
}

class ErrorEdicion extends Error {}

export async function editarVenta(db: Firestore, folio: string, e: Edicion, perfil: PerfilUsuario, equipo: string): Promise<{ ok: true; venta: VentaRegistrada } | { ok: false; error: string }> {
  if (!puedeEditarVentas(perfil.rol)) return { ok: false, error: 'Solo Administración puede editar un ticket.' };
  if (!e.motivo.trim()) return { ok: false, error: 'Escribe por qué se edita el ticket.' };
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return { ok: false, error: 'Sin conexión a internet. Para guardar se necesita conexión.' };
  const pagos = e.pagos
    .map(p => ({ metodo: p.metodo, monto: Math.round(Number(p.monto) * 100) / 100, referencia: llevaReferencia(p.metodo) ? normalizarReferencia(p.referencia ?? '') || null : null, ...(p.tarjetaRegalo ? { tarjetaRegalo: p.tarjetaRegalo } : {}) }))
    .filter(p => p.monto > 0);
  let personas: string[] = [];
  let fecha = '';
  const ajusteRef = doc(collection(db, COLECCION_AJUSTES_VENTA));
  try {
    const venta = await runTransaction(db, async tx => {
      const ref = doc(db, COLECCION_VENTAS, folio);
      const s = await tx.get(ref);
      if (!s.exists()) throw new ErrorEdicion('Esa venta no existe.');
      const v = s.data() as VentaRegistrada;
      if (v.estado !== 'completada') throw new ErrorEdicion('La venta está cancelada; ya no se puede editar.');
      if (v.comisionesVenta?.length) throw new ErrorEdicion('Este ticket ya tiene una comisión asignada; cancélalo antes de corregir la venta. La nómina ya pagada se conserva.');
      const comentarios = e.comentarios.trim().slice(0, 300);
      const bloqueo = soloComentarios(v);

      const promos = promosEdicion(v, e.carrito);
      const conPromos = promos.total > 0 ? promos : undefined;
      const lineas = bloqueo ? v.lineas : lineasVendidas(e.carrito, e.cliente, conPromos);
      const totales = bloqueo ? v.totales : calcularTotales(e.carrito, e.cliente, conPromos);
      const cliente = bloqueo ? v.cliente : e.cliente;
      let cambioFisico = bloqueo ? v.cambioFisico : ('cambioFisico' in e ? e.cambioFisico ?? undefined : v.cambioFisico);
      if (!bloqueo && v.cambioFisico && !cambioFisico) throw new ErrorEdicion('El cambio físico debe conservarse; puedes quitar piezas que se registraron de más.');
      if (!bloqueo && !v.cambioFisico && cambioFisico) throw new ErrorEdicion('No se puede agregar un cambio físico a un ticket ya cobrado.');
      if (!bloqueo && cambioFisico && (cliente.tipo === 'publico' || !cliente.personaId)) {
        throw new ErrorEdicion('El ticket tiene un cambio físico; debe quedar a nombre de una emprendedora o líder.');
      }
      if (!bloqueo && v.cambioFisico && cambioFisico) {
        const originales = new Set(v.cambioFisico.piezas.map(p => p.clave));
        const claves = cambioFisico.piezas.map(p => p.clave);
        if (new Set(claves).size !== claves.length || claves.some(k => !originales.has(k))) throw new ErrorEdicion('Solo puedes quitar piezas del cambio físico original.');
        const piezas = v.cambioFisico.piezas.filter(p => claves.includes(p.clave));
        const valor = valorCambio(piezas);
        const regresadas = piezasYaRegresadas(v.cambioFisico)
          .filter(p => piezas.some(n => n.clave === p.clave))
          .map(p => p.clave);
        const regresables = piezasRegresables(piezas);
        const regresado = regresadas.length === regresables.length && regresadas.length > 0
          ? v.cambioFisico.regresado ?? { por: perfil.nombre, en: new Date().toISOString() }
          : null;
        const usado = Math.min(v.cambioFisico.usado, valor);
        cambioFisico = { ...v.cambioFisico, piezas, valor, usado, aSaldo: Math.round((valor - usado) * 100) / 100, regresadas, regresado };
      }
      let pagosFinal = bloqueo ? v.pagos : pagos;
      if (!bloqueo && cambioFisico) {
        const usado = cambioFisico.usado;
        pagosFinal = pagosFinal.filter(p => p.metodo !== 'cambio_fisico');
        if (usado > 0) pagosFinal.unshift({ metodo: 'cambio_fisico', monto: usado, referencia: null });
      }
      const mismosPagos = textoPagos(pagosFinal) === textoPagos(v.pagos);
      const nueva: VentaRegistrada = {
        ...v, cliente, lineas, totales, pagos: pagosFinal, ...(cambioFisico ? { cambioFisico } : {}),
        recibido: mismosPagos ? v.recibido : Math.round(pagosFinal.reduce((t, p) => t + p.monto, 0) * 100) / 100,
        cambio: mismosPagos ? v.cambio : 0,
        comentarios
      };
      const cambios = describirEdicion(v, nueva);
      if (!cambios.length) throw new ErrorEdicion('No cambiaste nada.');

      if (!bloqueo) {
        if (!lineas.length) throw new ErrorEdicion('El ticket necesita al menos una pieza. Para quitarlo todo, cancela la venta.');
        if (cliente.tipo !== 'publico' && !cliente.personaId && !cliente.sinAlta) throw new ErrorEdicion('Elige a la emprendedora o líder.');
        const suma = Math.round(pagosFinal.reduce((t, p) => t + p.monto, 0) * 100);
        const excedente = Number(v.excedenteASaldo) || 0;
        if (suma !== Math.round(totales.total * 100) + Math.round(excedente * 100)) throw new ErrorEdicion(`Los pagos ($${(suma / 100).toFixed(2)}) no cuadran con el total ($${totales.total.toFixed(2)}${excedente > 0 ? ` + $${excedente.toFixed(2)} que se guardaron a su saldo` : ''}).`);
        if (pagosFinal.some(p => p.metodo === 'saldo_favor') && (cliente.tipo === 'publico' || !cliente.personaId)) throw new ErrorEdicion('Solo una emprendedora o líder puede pagar con saldo a favor.');
        const tarj = (ps: PagoRegistrado[]) => JSON.stringify(ps.filter(p => p.metodo === 'tarjeta_regalo').map(p => [p.tarjetaRegalo, p.monto]).sort());
        if (tarj(pagosFinal) !== tarj(v.pagos)) throw new ErrorEdicion('Los pagos con tarjeta de regalo no se cambian al editar: para corregirlos, cancela el ticket (el crédito regresa a la tarjeta) y cóbralo de nuevo.');
        const sinRef = pagosFinal.find(p => llevaReferencia(p.metodo) && !p.referencia);
        if (sinRef) throw new ErrorEdicion(`Falta la referencia del pago con ${nombreMetodo(sinRef.metodo)}.`);
        const pagoCambio = pagosFinal.find(p => p.metodo === 'cambio_fisico')?.monto ?? 0;
        if (Math.round(pagoCambio * 100) !== Math.round((cambioFisico?.usado ?? 0) * 100)) throw new ErrorEdicion('El pago de cambio físico no coincide con las piezas registradas.');
      }

      // 1) Lecturas.
      const dif = diferenciaPiezas(v.lineas, lineas);
      const stockDif = new Map(dif);
      if (v.cambioFisico && cambioFisico) {
        const quedan = new Set(cambioFisico.piezas.map(p => p.clave));
        for (const p of piezasYaRegresadas(v.cambioFisico)) {
          if (!quedan.has(p.clave) && p.productoId && p.varianteId) {
            const k = `${p.productoId}|${p.varianteId}`;
            stockDif.set(k, (stockDif.get(k) ?? 0) - 1);
          }
        }
      }
      [...stockDif].forEach(([k, n]) => { if (!n) stockDif.delete(k); });
      const ids = [...new Set([...stockDif.keys()].map(k => k.split('|')[0]))];
      const actuales = new Map<string, Record<string, unknown> | undefined>();
      for (const id of ids) {
        const p = await tx.get(doc(db, 'productos', id));
        actuales.set(id, p.exists() ? p.data() : undefined);
      }
      const partesResumen = ids.length ? await partesResumenTx(tx, db) : null;
      const ahora = new Date();
      const piezasCambioCambio = !!v.cambioFisico && !!cambioFisico &&
        JSON.stringify(v.cambioFisico.piezas.map(p => p.clave)) !== JSON.stringify(cambioFisico.piezas.map(p => p.clave));
      const personaAntes = v.cliente.tipo !== 'publico' ? v.cliente.personaId : null;
      const personaDespues = cliente.tipo !== 'publico' ? cliente.personaId : null;
      const cambiaPersonaCambio = personaAntes !== personaDespues;
      const cambioRef = v.cambioFisico && cambioFisico && (piezasCambioCambio || cambiaPersonaCambio)
        ? doc(db, COL_CAMBIOS, v.cambioFisico.id)
        : null;
      const cambioSnap = cambioRef ? await tx.get(cambioRef) : null;
      if (cambioSnap && (!cambioSnap.exists() || cambioSnap.data().estado !== 'cerrado' || cambioSnap.data().folioVenta !== folio)) {
        throw new ErrorEdicion('No se pudo actualizar el registro del cambio físico. Revisa su estado e inténtalo de nuevo.');
      }
      const viejas = new Set(v.pagos.filter(p => p.referencia).map(clavePago));
      const nuevasRefs = pagosFinal.filter(p => p.referencia && !viejas.has(clavePago(p)));
      for (const p of nuevasRefs) {
        const r = await tx.get(doc(db, COLECCION_REFERENCIAS, clavePago(p)));
        if (r.exists()) throw new ErrorEdicion(`La referencia ${p.referencia} ya se registró antes (folio ${String(r.data().folio ?? '?')}).`);
      }
      const refIndice = (pid: string) => doc(db, COL_TICKETS_PERSONA, idIndicePersona(pid, v.fechaDia));
      const indices = new Map<string, ResumenTicket[]>();
      for (const pid of new Set([personaAntes, personaDespues].filter(Boolean) as string[])) {
        const si = await tx.get(refIndice(pid));
        indices.set(pid, si.exists() ? ((si.data().tickets as ResumenTicket[]) ?? []) : []);
      }
      // Garantías: las del ticket original (se quitan o cambian su diferencia).
      // Una por folio (una garantía puede llevar varias piezas).
      const garantiasAntes = [...new Map(v.lineas.filter(l => l.garantia).map(l => [l.garantia!.folio, l.garantia!])).values()];
      const garantiasDocs = new Map<string, Garantia | null>();
      for (const g of garantiasAntes) {
        const gs = await tx.get(doc(db, COL_GARANTIAS, g.folio));
        garantiasDocs.set(g.folio, gs.exists() ? (gs.data() as Garantia) : null);
      }
      // Saldo a favor: lo que el ticket usó y guardó antes y después, por e/l.
      const excedenteV = Number(v.excedenteASaldo) || 0;
      const sAntes = saldoDeTicket(v.pagos, v.cambioFisico, excedenteV);
      const sDespues = saldoDeTicket(pagosFinal, cambioFisico, excedenteV);
      const deltas = new Map<string, number>();
      const sumar = (pid: string | null, n: number) => { if (pid && n) deltas.set(pid, Math.round(((deltas.get(pid) ?? 0) + n) * 100) / 100); };
      sumar(personaAntes, sAntes.usado - sAntes.guardado);
      sumar(personaDespues, sDespues.guardado - sDespues.usado);
      [...deltas].forEach(([k, n]) => { if (!n) deltas.delete(k); });
      const saldos = new Map<string, number>();
      for (const pid of deltas.keys()) {
        const ss = await tx.get(doc(db, COL_SALDOS, pid));
        saldos.set(pid, Number(ss.exists() ? ss.data().saldo : 0) || 0);
      }
      for (const [pid, n] of deltas) {
        if (Math.round(((saldos.get(pid) ?? 0) + n) * 100) < 0) throw new ErrorEdicion(`No le alcanza el saldo a favor: tiene $${(saldos.get(pid) ?? 0).toFixed(2)} y el ticket necesita $${(-n).toFixed(2)} más.`);
      }
      if (personaDespues && (sDespues.usado > 0 || sDespues.guardado > 0)) {
        nueva.saldoAFavor = { usado: sDespues.usado, guardado: sDespues.guardado, saldoFinal: Math.round(((saldos.get(personaDespues) ?? 0) + (deltas.get(personaDespues) ?? 0)) * 100) / 100 };
      } else {
        delete nueva.saldoAFavor;
      }
      if (!lineas.some(l => l.descuentoPromocion)) delete nueva.promociones;
      const diferencia = diferenciaCorteVenta(v, nueva);
      const tieneAjuste = Object.values(diferencia).some(x => typeof x === 'number' && x !== 0) ||
        Object.values(diferencia.porMetodo).some(x => x !== 0);
      const fechaEdicion = fechaLocal(ahora);
      const turnoRef = tieneAjuste ? doc(db, COLECCION_TURNOS, idTurno(fechaEdicion, v.caja)) : null;
      const turnoSnap = turnoRef ? await tx.get(turnoRef) : null;
      // Compra de Plan MW de antes: para no perder la fecha manual (si Administración la cambió).
      const compraAntesSnap = await tx.get(doc(db, COL_COMPRAS, idCompraVenta(folio)));
      const compraAntes = compraAntesSnap.exists() ? (compraAntesSnap.data() as CompraVenta) : null;

      // 2) Existencias: lo que se quitó regresa; lo que se agregó sale.
      const nuevas = new Map<string, Record<string, unknown>[]>();
      const movs: { productoId: string; varianteId: string; antes: number; despues: number }[] = [];
      for (const [k, n] of stockDif) {
        const [pid, vid] = k.split('|');
        const prod = actuales.get(pid);
        if (!prod) throw new ErrorEdicion(`El producto ${pid} ya no existe; no se puede ajustar su inventario.`);
        const vs = nuevas.get(pid) ?? ((prod.variantes as Record<string, unknown>[] | undefined) ?? []).map(x => ({ ...x }));
        const va = vs.find(x => x.id === vid);
        if (!va) throw new ErrorEdicion(`La variante ${vid} ya no existe; no se puede ajustar su inventario.`);
        const antes = Number(va.stock) || 0;
        const despues = antes + n;
        if (despues < 0) throw new ErrorEdicion(`No hay existencia suficiente de ${String(prod.nombre ?? 'una pieza')} (quedan ${antes}).`);
        va.stock = despues;
        nuevas.set(pid, vs);
        movs.push({ productoId: pid, varianteId: vid, antes, despues });
      }
      nuevas.forEach((variantes, id) => {
        const cambio = { variantes, disponible: variantes.some(x => (Number(x.stock) || 0) > 0) };
        tx.update(doc(db, 'productos', id), cambio);
        const antes = actuales.get(id);
        if (antes) escribirEnResumen(tx, db, partesResumen, id, { ...antes, ...cambio });
      });
      for (const m of movs) {
        anotarMovimiento(tx, db, { productoId: m.productoId, varianteId: m.varianteId, producto: actuales.get(m.productoId) ?? null, tipo: 'ajuste', cantidad: m.despues - m.antes, antes: m.antes, despues: m.despues, referencia: folio, motivo: `Ticket ${folio} editado`, por: perfil.nombre }, ahora);
      }

      // 3) La venta (mismo folio) con el registro de la edición.
      const edicion = { por: perfil.nombre, rol: perfil.rol, en: ahora.toISOString(), motivo: e.motivo.trim().slice(0, 300), cambios };
      const ediciones = [...(v.ediciones ?? []), edicion];
      tx.update(ref, {
        cliente, lineas, totales, pagos: pagosFinal, recibido: nueva.recibido, cambio: nueva.cambio, comentarios, ...(cambioFisico ? { cambioFisico } : {}), ediciones,
        saldoAFavor: nueva.saldoAFavor ?? null, promociones: nueva.promociones ?? []
      });
      // Saldo a favor: la diferencia se ajusta sola, con su movimiento.
      for (const [pid, n] of deltas) {
        const saldo = Math.round(((saldos.get(pid) ?? 0) + n) * 100) / 100;
        const nombre = pid === personaDespues ? cliente.nombre : v.cliente.nombre;
        const movId = `${folio}__edicion__${ahora.getTime()}`;
        tx.set(doc(db, COL_SALDOS, pid), { personaId: pid, personaNombre: nombre, saldo, actualizadoEn: ahora.toISOString(), ...(n < 0 ? { ultimoMovimiento: movId } : {}) }, { merge: true });
        tx.set(doc(db, COL_SALDO_MOVIMIENTOS, `${movId}__${pid}`), { personaId: pid, tipo: n > 0 ? 'abono' : 'uso', monto: Math.abs(n), folio, origen: 'edicion_ticket', motivo: `Ajuste por edición del ticket ${folio}`, fecha: ahora.toISOString(), por: perfil.nombre });
      }
      // Garantías: si se quitó el renglón, se quita ese cambio (la garantía se reabre); si cambió la diferencia, se corrige.
      for (const g of garantiasAntes) {
        const actual = garantiasDocs.get(g.folio);
        if (!actual) continue;
        const delFolio = lineas.filter(l => l.garantia?.folio === g.folio);
        const nuevas = delFolio.map(l => ({ productoId: l.productoId, varianteId: l.varianteId, codigo: l.codigo, nombre: l.nombre, variante: l.variante, precioEtiqueta: l.precioEtiqueta, valor: l.garantia!.valorNueva }));
        const cambios = delFolio.length
          ? actual.cambios.map(c => {
            if (c.folioVenta !== folio) return c;
            const { nuevas: _, ...resto } = c;
            return { ...resto, nueva: nuevas[0], ...(nuevas.length > 1 ? { nuevas } : {}), diferencia: Math.round(delFolio.reduce((t, l) => t + l.garantia!.diferencia, 0) * 100) / 100 };
          })
          : actual.cambios.filter(c => c.folioVenta !== folio);
        if (!cambios.length) tx.delete(doc(db, COL_GARANTIAS, g.folio));
        else tx.set(doc(db, COL_GARANTIAS, g.folio), { ...actual, cambios, estado: cambios.length >= 2 ? 'terminada' : 'abierta' });
      }
      if (cambioRef && cambioSnap?.exists() && cambioFisico) {
        tx.update(cambioRef, datosCambioFisicoEditado(cliente, cambioFisico, ahora.toISOString()));
      }
      if (turnoRef && turnoSnap?.exists()) {
        tx.update(turnoRef, { numAjustesVenta: (Number(turnoSnap.data().numAjustesVenta) || 0) + 1 });
      }
      if (tieneAjuste) {
        const ajuste: AjusteVentaCorte = {
          id: ajusteRef.id,
          fechaDia: fechaEdicion,
          fechaVenta: v.fechaDia,
          caja: v.caja,
          folio,
          por: perfil.nombre,
          en: ahora.toISOString(),
          diferencia
        };
        tx.set(ajusteRef, ajuste);
      }

      // 4) Plan MW: la compra se rehace con lo nuevo (o se quita si ya es público).
      const compra = compraDeVenta(nueva);
      if (compra) {
        const c: CompraVenta = {
          tipo: 'venta', folio, personaId: cliente.personaId!, personaNombre: cliente.nombre, ...compra,
          estado: 'confirmada', fechaCuenta: v.fechaLocal, origen: 'brillo', por: perfil.nombre, porRol: perfil.rol, en: ahora.toISOString()
        };
        tx.set(doc(db, COL_COMPRAS, idCompraVenta(folio)), conservarFechaManual(c, compraAntes));
      } else if (personaAntes) {
        tx.delete(doc(db, COL_COMPRAS, idCompraVenta(folio)));
      }

      // 5) Referencias de pago: se liberan las que ya no están y se apartan las nuevas.
      const quedan = new Set(pagosFinal.filter(p => p.referencia).map(clavePago));
      v.pagos.filter(p => p.referencia && !quedan.has(clavePago(p))).forEach(p => tx.delete(doc(db, COLECCION_REFERENCIAS, clavePago(p))));
      for (const p of nuevasRefs) tx.set(doc(db, COLECCION_REFERENCIAS, clavePago(p)), { metodo: p.metodo, referencia: p.referencia, monto: p.monto, folio, fechaDia: v.fechaDia, fecha: ahora.toISOString() });

      // 6) Historial de tickets de la e/l (sale de la anterior, entra en la nueva).
      for (const [pid, tickets] of indices) {
        const sin = tickets.filter(t => t.folio !== folio);
        const lista = pid === personaDespues ? [...sin, resumenTicket(nueva)] : sin;
        tx.set(refIndice(pid), { personaId: pid, mes: v.fechaDia.slice(0, 7), tickets: lista });
      }

      const reg = nuevoRegistroActividad(perfil, 'caja', 'editar_venta', conOrigen(`Ticket ${folio} editado — ${e.motivo.trim()}. ${cambios.join('. ')}`, equipo), equipo, ahora);
      tx.set(doc(db, 'auditoria', reg.id), reg);
      personas = [...indices.keys()];
      fecha = fechaCuentaDe(compraAntes, v.fechaLocal);
      return { ...nueva, ediciones } as VentaRegistrada;
    });
    personas.forEach(pid => avisarCompra(pid, fecha));
    return { ok: true, venta };
  } catch (err) {
    if (err instanceof ErrorEdicion) return { ok: false, error: err.message };
    if (err instanceof FirebaseError && err.code === 'permission-denied') return { ok: false, error: 'Firebase rechazó el cambio. Tu cuenta no tiene permiso para editar tickets.' };
    return { ok: false, error: 'No se pudo guardar. No se cambió nada; inténtalo de nuevo.' };
  }
}
