// Registra una venta de caja en una sola transacción de Firestore:
// caja abierta + existencias reales + referencias no usadas → descuenta
// existencias en `productos` (la colección de la página), asigna folio y
// guarda la venta. Si algo falla, no se guarda nada.
import { codigoBonito, COL_TARJETAS, nuevoCodigo, METODO_TARJETA, normalizarTarjeta, problemaTarjeta, type TarjetaRegalo } from '../tarjetas/modelo';
import { anotarMovTarjeta } from '../tarjetas/acciones';
import { problemaVentaEspecial, textoTarjeta } from './ventaEspecial';
import { nuevoAviso } from '../pagina/avisos';
import { avisarCompra } from '../compras/avisoCompra';
import { escribirEnResumen, partesResumenTx, quitarFantasmasDelResumen } from '../pagina/resumenCatalogo';
import { FirebaseError } from 'firebase/app';
import { deleteField, doc, runTransaction, serverTimestamp, type Firestore } from '../datos/firestore';
import { COL_VENTANAS, DOC_CREDITOS } from '../apartados/acciones';
import { liquidarEnCaja, normalizarVentana, type Ventana } from '../apartados/modelo';
import { METODO_DEPOSITO, depositosDelCarrito, problemaPagosConApartado, problemaPieza, repartoPorMetodo, totalDepositoAplicado } from '../apartados/cobroEnCaja';
import { COL_PEDIDOS_PAGADOS, pagadoDesdeApartado } from '../pedidos/pagados';
import type { PerfilUsuario } from '../sesion/perfil';
import { conOrigen, nuevoRegistroActividad } from '../pagina/actividad';
import { COLECCION_TURNOS, idTurno, type IdCaja } from '../caja/turno';
import {
  calcularTotales,
  formatoRecibo,
  precioUnitario,
  precioSinManual,
  type ClienteVenta,
  type DescuentoManual,
  type PrecioCambiado,
  type LineaCarrito,
  type LineaGarantia,
  type LineaApartado,
  type LineaEspecial,
  type PagoRegistrado,
  type TipoServicio,
  type Totales
} from './carrito';
import { COL_CAMBIOS, COL_SALDO_MOVIMIENTOS, COL_SALDOS, valorCambio, type CambioEnVenta, type CambioFisico } from './cambios';
import { COL_GARANTIAS, garantiaDespuesVarias, validarCambio, type Garantia } from './garantias';
import { COL_TICKETS_PERSONA, idIndicePersona, resumenTicket, type ResumenTicket } from './historial';

import { anotarMovimiento } from '../stock/acciones';
import { calcularPromociones, COL_PROMOCIONES, COL_USOS_PROMOCION, mismoResultado, type PromoAplicada, type Promocion, type ResultadoPromos } from '../promociones/modelo';
import { COL_COMPRAS, compraDeVenta, docPieza, idCompraPieza, idCompraVenta, piezasRecienLiquidadas, type CompraVenta } from '../compras/modelo';
import type { ComisionVenta } from './comisionesVenta';
import { puedeCambiarPrecio } from './altaCaja';
import { detectarPreciosDesactualizados, type PrecioDesactualizado } from './preciosVigentes';
import { precioAntesDeDescuento } from './ticketFormato';
import { COL_CONCESIONES, esConcesion, montoConcesion, nuevaConcesion, piezasDeVenta, puedeUsarConcesion } from '../concesiones/modelo';

export const COLECCION_VENTAS = 'brilloVentas';
export const COLECCION_CONTADORES = 'brilloContadores';
export const COLECCION_REFERENCIAS = 'brilloReferenciasPago';

export interface LineaVendida {
  productoId: string | null;
  varianteId: string | null;
  descripcion: string;
  nombre: string;
  categoria: string;
  colorOro: string;
  variante: string;
  codigo: string;
  material: string;
  cantidad: number;
  precioEtiqueta: number;
  /** % de mayoreo aplicado en esta venta (0 si fue precio etiqueta). */
  descuentoAplicado: number;
  precioUnitario: number;
  importe: number;
  /** Descuento de promociones en este renglón (ya restado del importe). */
  descuentoPromocion?: number;
  esServicio: boolean;
  tipoServicio?: TipoServicio;
  garantia?: LineaGarantia;
  noComisionable?: boolean;
  descuentoManual?: DescuentoManual;
  precioCambiado?: PrecioCambiado;
  /** Pieza de apartado liquidada en esta venta (no cuenta aquí para Plan MW: cuenta su pieza). */
  apartado?: LineaApartado;
  /** Depósito de saldo a favor o tarjeta de regalo vendida (sin producto ni existencias). */
  especial?: LineaEspecial;
}

export interface VentaRegistrada {
  id: string;
  /** N° de recibo, formato de Aronium: "26-200-003944". */
  folio: string;
  /** Orden N°: consecutivo propio de órdenes, como en Aronium. */
  orden: number;
  caja: IdCaja;
  turnoId: string;
  fechaDia: string;
  /** Hora del equipo al cobrar (la del servidor se guarda aparte). */
  fechaLocal: string;
  cliente: ClienteVenta;
  lineas: LineaVendida[];
  totales: Totales;
  pagos: PagoRegistrado[];
  recibido: number;
  cambio: number;
  cobradoPor: { uid: string; nombre: string; rol: string };
  equipo: string;
  estado: 'completada' | 'cancelada';
  /** Comentarios del cajero que salen impresos en el ticket. */
  comentarios?: string;
  ediciones?: { por: string; rol: string; en: string; motivo: string; cambios: string[] }[];
  /** Promociones aplicadas (ya restadas del total). */
  promociones?: PromoAplicada[];
  origen: 'pos';
  /** Piezas que dejó como cambio físico (si hubo). */
  cambioFisico?: CambioEnVenta;
  /** Saldo a favor de la e/l: lo que usó, lo que se le guardó y cómo quedó. */
  saldoAFavor?: { usado: number; guardado: number; saldoFinal: number };
  /** Lo que pagó de más y se guardó como saldo a favor (no se dio cambio). */
  excedenteASaldo?: number;
  /** Reparto de comisiones asignado desde la pantalla de venta terminada. */
  comisionesVenta?: ComisionVenta[];
  cancelada?: { por: string; en: string; motivo: string };
  /** Lo que se fue a concesión (crédito de la e/l, concesiones/{id}). */
  concesion?: { id: string; monto: number };
  /** Apartados liquidados en este ticket (piezas, depósito aplicado o a crédito). */
  apartados?: { ventanaId: string; usuarioNombre: string; piezas: string[]; depositoAplicado: number; depositoACredito: number }[];
  /** Las piezas de apartado se entregaron al cobrar ("Se lleva las piezas ahora"). */
  apartadosEntregados?: boolean;
  /** Tarjetas de regalo vendidas en este ticket (códigos; la regla del portal lo revisa). */
  tarjetasVendidas?: string[];
  /** Depósito de saldo a favor hecho en caja con este ticket. */
  depositoSaldo?: number;
}

const pesos = (n: number) => `$${n.toLocaleString('es-MX', Number.isInteger(n) ? { maximumFractionDigits: 0 } : { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** Una pieza con descuento manual en Actividad: "precio $1,300 → $999" o "−10%", con su motivo. */
export function textoBitacoraDescuento(l: LineaVendida): string {
  const d = l.descuentoManual!;
  const cuanto = d.precioFinal != null ? `precio ${pesos(precioAntesDeDescuento(l))} → ${pesos(l.precioUnitario)}` : `−${d.porcentaje}%`;
  return `${l.nombre} ${cuanto}${l.cantidad > 1 ? ` (x${l.cantidad})` : ''} (${d.motivo})`;
}

export function lineasVendidas(carrito: LineaCarrito[], cliente: ClienteVenta, promos?: { porLinea: Record<string, number> }): LineaVendida[] {
  return carrito.map(l => {
    const pu = precioUnitario(l, cliente);
    const promo = promos?.porLinea[l.clave] ?? 0;
    return {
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
      // El % de mayoreo solo si de verdad se aplicó (un descuento manual a público no es mayoreo).
      descuentoAplicado: l.precioCambiado || precioSinManual(l, cliente) === l.precioEtiqueta ? 0 : l.descuentoMayoreo,
      precioUnitario: pu,
      // Lo que realmente se paga del renglón (con promociones): es lo que cuenta para comisiones.
      importe: Math.round((pu * l.cantidad - promo) * 100) / 100,
      ...(promo > 0 ? { descuentoPromocion: promo } : {}),
      esServicio: l.esServicio,
      ...(l.esServicio ? { tipoServicio: l.tipoServicio ?? 'articulo' } : {}),
      ...(l.garantia ? { garantia: l.garantia, descuentoAplicado: 0 } : {}),
      ...(l.noComisionable ? { noComisionable: true } : {}),
      ...(l.descuentoManual && !l.garantia ? { descuentoManual: l.descuentoManual } : {}),
      ...(l.precioCambiado && !l.garantia ? { precioCambiado: l.precioCambiado } : {}),
      ...(l.apartado ? { apartado: l.apartado } : {}),
      ...(l.especial ? { especial: l.especial } : {})
    };
  });
}

/**
 * Calcula las nuevas variantes de cada producto tras la venta, con las
 * existencias ACTUALES del servidor. Pura, para probarla.
 */
export function descontarExistencias(
  actuales: Map<string, Record<string, unknown> | undefined>,
  lineas: LineaVendida[],
  /** Encargado: se vende aunque no haya existencia (queda en negativo y se avisa a Admin). */
  permitirNegativo = false
): { ok: true; cambios: Map<string, Record<string, unknown>[]>; negativos: { descripcion: string; codigo: string; faltan: number }[] } | { ok: false; error: string } {
  const cambios = new Map<string, Record<string, unknown>[]>();
  const negativos: { descripcion: string; codigo: string; faltan: number }[] = [];
  for (const l of lineas) {
    if (l.esServicio || !l.productoId || !l.varianteId) continue;
    const doc = actuales.get(l.productoId);
    if (!doc) return { ok: false, error: `"${l.descripcion}" ya no existe en el catálogo.` };
    const variantes = cambios.get(l.productoId) ?? (Array.isArray(doc.variantes) ? (doc.variantes as Record<string, unknown>[]).map(v => ({ ...v })) : []);
    const v = variantes.find(x => x.id === l.varianteId);
    if (!v) return { ok: false, error: `La variante de "${l.descripcion}" ya no existe.` };
    const stock = Number(v.stock) || 0;
    if (stock < l.cantidad && permitirNegativo) {
      negativos.push({ descripcion: l.descripcion, codigo: l.codigo, faltan: l.cantidad - Math.max(0, stock) });
    } else if (stock < l.cantidad) {
      return {
        ok: false,
        error: stock > 0
          ? `Solo ${stock === 1 ? 'queda' : 'quedan'} ${stock} de "${l.descripcion}" (alguien más la vendió o apartó). Ajusta la cantidad.`
          : `Ya no hay existencia de "${l.descripcion}" (alguien más la vendió o apartó). Quítala del carrito.`
      };
    }
    v.stock = stock - l.cantidad;
    cambios.set(l.productoId, variantes);
  }
  return { ok: true, cambios, negativos };
}

class ErrorVenta extends Error {}
class ErrorPrecioDesactualizado extends Error {
  constructor(readonly cambios: PrecioDesactualizado[]) { super('Los precios del catálogo cambiaron.'); }
}

export async function registrarVenta(
  db: Firestore,
  datos: {
    caja: IdCaja;
    fechaDia: string;
    cliente: ClienteVenta;
    carrito: LineaCarrito[];
    pagos: PagoRegistrado[];
    recibido: number;
    cambio: number;
    /** Lo que pagó de más y se guarda como saldo a favor (solo e/l con cuenta). */
    excedente?: number;
    perfil: PerfilUsuario;
    equipo: string;
    /** Cambio físico abierto de esta clienta que se cierra con la venta. */
    cambioId?: string | null;
    /** Comentarios que salen en el ticket. */
    comentarios?: string;
    /** Promociones que se ven en la caja (se vuelven a revisar con el servidor). */
    promociones?: { resultado: ResultadoPromos; cupones: string[] };
    /** Piezas de apartado del carrito: ¿se las lleva ahora? (si no, quedan en bolsita como hoy). */
    seLlevaApartados?: boolean;
  }
): Promise<{ ok: true; venta: VentaRegistrada } | { ok: false; error: string; preciosDesactualizados?: PrecioDesactualizado[] }> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return { ok: false, error: 'Sin conexión a internet. Por ahora, para cobrar se necesita conexión.' };
  }
  const { caja, fechaDia, cliente, carrito, pagos, perfil } = datos;
  if (!carrito.length && !datos.cambioId) return { ok: false, error: 'El carrito está vacío.' };
  const personaId = cliente.tipo !== 'publico' ? cliente.personaId : null;
  const usoCambio = pagos.filter(p => p.metodo === 'cambio_fisico').reduce((s, p) => s + p.monto, 0);
  const usoSaldo = pagos.filter(p => p.metodo === 'saldo_favor').reduce((s, p) => s + p.monto, 0);
  const excedente = Math.round((Number(datos.excedente) || 0) * 100) / 100;
  if (excedente < 0) return { ok: false, error: 'El excedente no puede ser negativo.' };
  if ((datos.cambioId || usoSaldo > 0 || excedente > 0) && !personaId) return { ok: false, error: 'El cambio físico y el saldo a favor son solo de emprendedoras y líderes.' };
  if (excedente > 0 && Number(datos.cambio) > 0) return { ok: false, error: 'Si lo que sobra se guarda como saldo a favor, no se da cambio.' };
  // Concesión: solo Administración y solo a una e/l registrada (queda a su nombre).
  const aConcesion = montoConcesion(pagos);
  if (pagos.some(esConcesion)) {
    if (!puedeUsarConcesion(perfil.rol)) return { ok: false, error: 'Solo Administración puede vender a concesión.' };
    if (!personaId) return { ok: false, error: 'La concesión necesita una emprendedora o líder registrada: elige a la persona antes de cobrar.' };
  }
  const lineasApartado = carrito.filter(l => l.apartado);
  const idsVentanas = [...new Set(lineasApartado.map(l => l.apartado!.ventanaId))];
  const pagoDeposito = Math.round(pagos.filter(p => p.metodo === METODO_DEPOSITO).reduce((s, p) => s + p.monto, 0) * 100) / 100;
  if (lineasApartado.length) {
    const problema = problemaPagosConApartado(pagos);
    if (problema) return { ok: false, error: problema };
    if (lineasApartado.some(l => !personaId || l.apartado!.usuarioId !== personaId)) return { ok: false, error: 'Las piezas de apartado son de otra persona: elige a la dueña del apartado como clienta.' };
  } else if (pagoDeposito > 0) return { ok: false, error: 'El depósito de apartado solo se usa al liquidar piezas de ese apartado.' };
  const lineasGarantia = carrito.filter(l => l.garantia);
  const promos = datos.promociones?.resultado.total ? datos.promociones.resultado : undefined;
  // Depósito de saldo a favor o tarjeta de regalo: su propio ticket, pagado con dinero.
  const problemaEspecial = problemaVentaEspecial({ carrito, pagos, cliente, rol: perfil.rol, cambioId: datos.cambioId, excedente, conPromos: !!promos });
  if (problemaEspecial) return { ok: false, error: problemaEspecial };
  const especial = carrito.find(l => l.especial)?.especial ?? null;
  const depositoSaldo = especial?.tipo === 'deposito_saldo' ? Math.round(carrito[0].precioEtiqueta * 100) / 100 : 0;
  const lineas = lineasVendidas(carrito, cliente, promos);
  const totales = calcularTotales(carrito, cliente, promos);
  const turnoId = idTurno(fechaDia, caja);
  const productoIds = [...new Set(lineas.filter(l => !l.esServicio && l.productoId).map(l => l.productoId!))];
  const refsPago = pagos.filter(p => p.referencia).map(p => ({ p, ref: doc(db, COLECCION_REFERENCIAS, `${p.metodo}_${p.referencia}`) }));

  try {
    const venta = await runTransaction(db, async tx => {
      // 1) Todas las lecturas primero (regla de Firestore para transacciones).
      const turno = await tx.get(doc(db, COLECCION_TURNOS, turnoId));
      // Consecutivos de TODA la tienda (las dos cajas comparten la cuenta,
      // como en Aronium). La transacción evita que dos cajas tomen el mismo.
      const recibosRef = doc(db, COLECCION_CONTADORES, 'recibos');
      const ordenesRef = doc(db, COLECCION_CONTADORES, 'ordenes');
      const recibos = await tx.get(recibosRef);
      const ordenes = await tx.get(ordenesRef);
      const actuales = new Map<string, Record<string, unknown> | undefined>();
      for (const id of productoIds) {
        const s = await tx.get(doc(db, 'productos', id));
        actuales.set(id, s.exists() ? s.data() : undefined);
      }
      // El precio visible al confirmar debe seguir vigente. La transacción
      // aborta aquí, antes de cualquier escritura, si el catálogo cambió.
      const preciosDesactualizados = detectarPreciosDesactualizados(carrito, cliente, actuales);
      if (preciosDesactualizados.length) {
        if (puedeCambiarPrecio(perfil)) throw new ErrorPrecioDesactualizado(preciosDesactualizados);
        throw new ErrorVenta('El precio de uno o más productos cambió desde que los agregaste. No se guardó la venta. Pide a Administración o a un Encargado con permiso para revisar el precio vigente.');
      }
      const partesResumen = productoIds.length ? await partesResumenTx(tx, db) : null;
      const usadas = [];
      for (const { p, ref } of refsPago) {
        const s = await tx.get(ref);
        if (s.exists()) usadas.push(`${p.referencia} (folio ${String(s.data().folio ?? '?')})`);
      }
      const cambioRef = datos.cambioId ? doc(db, COL_CAMBIOS, datos.cambioId) : null;
      const cambioSnap = cambioRef ? await tx.get(cambioRef) : null;
      // Tarjetas de regalo con que se paga (una puede venir en varios pagos).
      const usoTarjetas = new Map<string, number>();
      pagos.filter(p => p.metodo === METODO_TARJETA && p.tarjetaRegalo).forEach(p => usoTarjetas.set(p.tarjetaRegalo!, Math.round(((usoTarjetas.get(p.tarjetaRegalo!) ?? 0) + p.monto) * 100) / 100));
      const tarjetas = new Map<string, TarjetaRegalo | null>();
      for (const c of usoTarjetas.keys()) {
        const s = await tx.get(doc(db, COL_TARJETAS, c));
        tarjetas.set(c, s.exists() ? normalizarTarjeta(c, s.data()) : null);
      }
      const saldoRef = personaId ? doc(db, COL_SALDOS, personaId) : null;
      const saldoSnap = saldoRef ? await tx.get(saldoRef) : null;
      const garantias = new Map<string, Garantia | null>();
      for (const l of lineasGarantia) {
        const s = await tx.get(doc(db, COL_GARANTIAS, l.garantia!.folio));
        garantias.set(l.garantia!.folio, s.exists() ? (s.data() as Garantia) : null);
      }
      const indiceRef = personaId ? doc(db, COL_TICKETS_PERSONA, idIndicePersona(personaId, fechaDia)) : null;
      const indiceSnap = indiceRef ? await tx.get(indiceRef) : null;
      // Promociones aplicadas: su versión actual (fechas, usos) y si esta e/l ya usó las de un solo uso.
      const promosServidor: Promocion[] = [];
      const yaUsadas: string[] = [];
      for (const a of promos?.aplicadas ?? []) {
        const sp = await tx.get(doc(db, COL_PROMOCIONES, a.id));
        if (sp.exists()) promosServidor.push({ ...(sp.data() as Promocion), id: sp.id });
        if (personaId) {
          const su = await tx.get(doc(db, COL_USOS_PROMOCION, `${a.id}__${personaId}`));
          if (su.exists()) yaUsadas.push(a.id);
        }
      }

      // Apartados que se liquidan en este ticket (y los créditos, por si el depósito pasa a crédito).
      const ventanasAntes = new Map<string, Ventana | null>();
      for (const id of idsVentanas) {
        const s = await tx.get(doc(db, COL_VENTANAS, id));
        ventanasAntes.set(id, s.exists() ? normalizarVentana(s.id, s.data()) : null);
      }
      const refCreditos = idsVentanas.length ? doc(db, ...DOC_CREDITOS) : null;
      if (refCreditos) await tx.get(refCreditos);
      // Tarjeta de regalo que se vende: un código que no exista todavía.
      let codigoNuevo = '';
      if (especial?.tipo === 'tarjeta_regalo') {
        for (let i = 0; i < 5 && !codigoNuevo; i++) {
          const c = nuevoCodigo();
          if (!(await tx.get(doc(db, COL_TARJETAS, c))).exists()) codigoNuevo = c;
        }
        if (!codigoNuevo) throw new ErrorVenta('No se pudo generar el código de la tarjeta. Inténtalo otra vez.');
      }

      // 2) Validaciones con datos del servidor.
      if (promos) {
        const deNuevo = calcularPromociones(carrito, cliente, promosServidor, { hoy: fechaDia, cupones: datos.promociones!.cupones, yaUsadas });
        if (!mismoResultado(deNuevo, promos)) {
          throw new ErrorVenta(`Las promociones cambiaron (${[...deNuevo.avisos, 'alguna terminó, se pausó o llegó a su límite'].join(' ')}). Revisa el total y vuelve a cobrar.`);
        }
      }
      if (!turno.exists() || turno.data().estado !== 'abierta') {
        throw new ErrorVenta('Esta caja no está abierta. Si ya se hizo el corte de hoy, ya no se puede cobrar en ella.');
      }
      for (const [c, monto] of usoTarjetas) {
        const problema = problemaTarjeta(tarjetas.get(c) ?? null, monto, fechaDia);
        if (problema) throw new ErrorVenta(`Tarjeta de regalo ${codigoBonito(c)}: ${problema}`);
      }
      // Lo pagado (efectivo neto, tarjeta, transferencia, saldo, cambio físico…) debe sumar el total exacto
      // (más lo que sobró, si se guarda como saldo a favor).
      const sumaPagos = Math.round(pagos.reduce((s, p) => s + (Number(p.monto) || 0), 0) * 100);
      const esperado = Math.round(totales.total * 100) + Math.round(excedente * 100);
      if (sumaPagos !== esperado && !(totales.total <= 0 && sumaPagos === 0 && excedente === 0)) {
        throw new ErrorVenta(`Los pagos (${(sumaPagos / 100).toFixed(2)}) no cuadran con el total (${totales.total.toFixed(2)}${excedente > 0 ? ` + ${excedente.toFixed(2)} a saldo` : ''}). Cierra el cobro y vuelve a abrirlo.`);
      }
      if (pagos.some(p => !(Number(p.monto) > 0))) throw new ErrorVenta('Hay un pago en cero o negativo. Cierra el cobro y vuelve a abrirlo.');
      if (usadas.length) throw new ErrorVenta(`Esa referencia ya se registró antes: ${usadas.join(', ')}. Revisa el comprobante.`);
      // Piezas de apartado: siguen activas y con el mismo saldo; el depósito es el que toca.
      for (const l of lineasApartado) {
        const err = problemaPieza(ventanasAntes.get(l.apartado!.ventanaId) ?? null, { piezaId: l.apartado!.piezaId, precio: l.precioEtiqueta, nombre: l.descripcion });
        if (err) throw new ErrorVenta(`${err} No se cobró nada.`);
      }
      const depositos = depositosDelCarrito(carrito, [...ventanasAntes.values()].filter((x): x is Ventana => !!x));
      if (Math.round(totalDepositoAplicado(depositos) * 100) !== Math.round(pagoDeposito * 100)) {
        throw new ErrorVenta('El depósito del apartado cambió mientras cobrabas. Cierra el cobro y vuelve a abrirlo.');
      }
      const r = descontarExistencias(actuales, lineas, perfil.rol === 'encargado');
      if (!r.ok) throw new ErrorVenta(r.error);
      for (const l of lineasGarantia) {
        const g = l.garantia!;
        const err = validarCambio(g.numero, garantias.get(g.folio) ?? null, g.regresadas?.length ? g.regresadas.map(x => x.codigo) : g.regresada.codigo);
        if (err) throw new ErrorVenta(`Garantía ${l.garantia!.folio}: ${err}`);
      }
      // Cambio físico: se usa el que está guardado (alguien pudo agregar piezas).
      let cambio: CambioFisico | null = null;
      if (cambioRef) {
        if (!cambioSnap?.exists() || cambioSnap.data().estado !== 'abierto') throw new ErrorVenta('Ese cambio físico ya se cerró con otra venta.');
        cambio = { ...(cambioSnap.data() as CambioFisico), id: cambioSnap.id };
        if (cambio.personaId !== personaId) throw new ErrorVenta('El cambio físico es de otra persona.');
      }
      const valorDelCambio = cambio ? valorCambio(cambio.piezas) : 0;
      if (Math.round(usoCambio * 100) > Math.round(valorDelCambio * 100)) throw new ErrorVenta('El cambio físico cambió mientras cobrabas. Vuelve a abrir el cobro.');
      const saldoAntes = Number(saldoSnap?.exists() ? saldoSnap.data().saldo : 0) || 0;
      if (Math.round(usoSaldo * 100) > Math.round(saldoAntes * 100)) throw new ErrorVenta('Su saldo a favor cambió mientras cobrabas. Vuelve a abrir el cobro.');
      const aSaldoCambio = Math.round((valorDelCambio - usoCambio) * 100) / 100;
      const aSaldo = Math.round((aSaldoCambio + excedente + depositoSaldo) * 100) / 100;
      const saldoFinal = Math.round((saldoAntes - usoSaldo + aSaldo) * 100) / 100;

      // 3) Escrituras.
      const numero = Number(recibos.exists() ? recibos.data().siguiente : 1) || 1;
      const orden = Number(ordenes.exists() ? ordenes.data().siguiente : 1) || 1;
      const folio = formatoRecibo(fechaDia, numero);
      // La tarjeta vendida sale en el ticket con su código.
      const lineasV = codigoNuevo && especial?.tipo === 'tarjeta_regalo'
        ? lineas.map(l => (l.especial ? { ...l, descripcion: textoTarjeta(codigoNuevo), nombre: textoTarjeta(codigoNuevo), especial: { ...especial, codigo: codigoNuevo } } : l))
        : lineas;
      const v: VentaRegistrada = {
        id: folio,
        folio,
        orden,
        caja,
        turnoId,
        fechaDia,
        fechaLocal: new Date().toISOString(),
        cliente,
        lineas: lineasV,
        totales,
        pagos,
        recibido: datos.recibido,
        cambio: datos.cambio,
        cobradoPor: { uid: perfil.uid, nombre: perfil.nombre, rol: perfil.rol },
        equipo: datos.equipo,
        estado: 'completada',
        origen: 'pos',
        ...(datos.comentarios?.trim() ? { comentarios: datos.comentarios.trim().slice(0, 300) } : {}),
        ...(promos ? { promociones: promos.aplicadas } : {}),
        ...(cambio ? { cambioFisico: { id: cambio.id, piezas: cambio.piezas, valor: valorDelCambio, usado: usoCambio, aSaldo: aSaldoCambio, regresado: null } } : {}),
        ...(excedente > 0 ? { excedenteASaldo: excedente } : {}),
        ...(personaId && (usoSaldo > 0 || aSaldo > 0) ? { saldoAFavor: { usado: usoSaldo, guardado: aSaldo, saldoFinal } } : {}),
        ...(aConcesion > 0 ? { concesion: { id: `con-${folio}`, monto: aConcesion } } : {}),
        ...(idsVentanas.length ? {
          apartados: idsVentanas.map(id => {
            const d = depositos.find(x => x.ventanaId === id);
            return { ventanaId: id, usuarioNombre: ventanasAntes.get(id)?.usuarioNombre ?? '', piezas: lineasApartado.filter(l => l.apartado!.ventanaId === id).map(l => l.apartado!.piezaId), depositoAplicado: d?.aplicado ?? 0, depositoACredito: d?.aCredito ?? 0 };
          }),
          apartadosEntregados: datos.seLlevaApartados !== false
        } : {}),
        ...(codigoNuevo ? { tarjetasVendidas: [codigoNuevo] } : {}),
        ...(depositoSaldo > 0 ? { depositoSaldo } : {})
      };
      r.cambios.forEach((variantes, id) => {
        const cambio = { variantes, disponible: variantes.some(x => (Number(x.stock) || 0) > 0) };
        tx.update(doc(db, 'productos', id), cambio);
        const antes = actuales.get(id);
        if (antes) escribirEnResumen(tx, db, partesResumen, id, { ...antes, ...cambio });
      });
      for (const a of promos?.aplicadas ?? []) {
        const p = promosServidor.find(x => x.id === a.id)!;
        tx.update(doc(db, COL_PROMOCIONES, a.id), { usos: (Number(p.usos) || 0) + 1 });
        if (personaId && p.unUsoPorPersona) tx.set(doc(db, COL_USOS_PROMOCION, `${a.id}__${personaId}`), { promocionId: a.id, personaId, folio, fecha: v.fechaLocal });
      }
      // Historial de Stock: un movimiento por pieza vendida (con su existencia antes y después).
      {
        const corriendo = new Map<string, number>();
        for (const l of lineas) {
          if (l.esServicio || !l.productoId || !l.varianteId) continue;
          const crudo = actuales.get(l.productoId) ?? null;
          const clave = `${l.productoId}|${l.varianteId}`;
          const inicial = Number(((crudo?.variantes as Record<string, unknown>[] | undefined) ?? []).find(x => x.id === l.varianteId)?.stock) || 0;
          const antes = corriendo.get(clave) ?? inicial;
          corriendo.set(clave, antes - l.cantidad);
          anotarMovimiento(tx, db, { productoId: l.productoId, varianteId: l.varianteId, producto: crudo, tipo: 'venta', cantidad: -l.cantidad, antes, despues: antes - l.cantidad, referencia: folio, nota: l.garantia ? `Garantía ${l.garantia.folio}` : undefined, por: perfil.nombre }, new Date(v.fechaLocal));
        }
      }
      // Cuenta de ventas del turno: al cerrar la caja sirve para saber que el
      // corte incluye todas.
      tx.update(doc(db, COLECCION_TURNOS, turnoId), { numVentas: (Number(turno.data().numVentas) || 0) + 1 });
      tx.set(recibosRef, { siguiente: numero + 1 }, { merge: true });
      tx.set(ordenesRef, { siguiente: orden + 1 }, { merge: true });
      // Descuentos manuales: quedan en Actividad con su motivo.
      const conDescuento = v.lineas.filter(l => l.descuentoManual);
      if (conDescuento.length) {
        const texto = conDescuento.map(textoBitacoraDescuento).join('; ');
        const reg = nuevoRegistroActividad(perfil, 'caja', 'descuento_manual', conOrigen(`Ticket ${folio} a ${cliente.nombre}: descuento manual de ${v.totales.descuentoManual ?? 0} pesos — ${texto}`, datos.equipo), datos.equipo, new Date());
        tx.set(doc(db, 'auditoria', reg.id), reg);
      }
      // Precios cambiados a mano: quedan en Actividad con su motivo.
      const conPrecio = v.lineas.filter(l => l.precioCambiado);
      if (conPrecio.length) {
        const texto = conPrecio.map(l => `${l.nombre}: $${l.precioCambiado!.antes.toFixed(2)} → $${l.precioCambiado!.precio.toFixed(2)} (${l.precioCambiado!.motivo})`).join('; ');
        const reg = nuevoRegistroActividad(perfil, 'caja', 'cambio_precio', conOrigen(`Ticket ${folio} a ${cliente.nombre}: precio cambiado — ${texto}`, datos.equipo), datos.equipo, new Date());
        tx.set(doc(db, 'auditoria', `${reg.id}-precio`), reg);
      }
      tx.set(doc(db, COLECCION_VENTAS, folio), { ...v, fecha: serverTimestamp() });
      // Se vendió sin existencia (Encargado): aviso a Administración.
      if (r.negativos.length) {
        const n = nuevoAviso({
          texto: `${perfil.nombre} vendió sin existencia en el ticket ${folio}: ${r.negativos.map(x => `${x.descripcion}${x.codigo ? ` (${x.codigo})` : ''} — faltaban ${x.faltan}`).join('; ')}. El stock quedó en negativo: revisa el inventario.`,
          link: 'inventario', paraId: null, rolDestino: 'admin', origen: 'encargado'
        }, new Date(), 7);
        tx.set(doc(db, 'notificaciones', n.id), n);
        const reg = nuevoRegistroActividad(perfil, 'caja', 'venta_sin_existencia', conOrigen(`Ticket ${folio}: vendido sin existencia — ${r.negativos.map(x => x.descripcion).join(', ')}`, datos.equipo), datos.equipo, new Date());
        tx.set(doc(db, 'auditoria', `${reg.id}-neg`), reg);
      }
      // Concesión: crédito a su nombre por lo que no pagó en dinero (misma transacción).
      if (aConcesion > 0 && personaId) {
        tx.set(doc(db, COL_CONCESIONES, `con-${folio}`), nuevaConcesion({
          personaId, personaNombre: cliente.nombre, folioVenta: folio, fecha: v.fechaLocal,
          piezas: piezasDeVenta(lineas), total: aConcesion, creadaPor: perfil.nombre
        }));
      }
      // Apartados liquidados en caja: mismos efectos que liquidar() en Apartados.
      for (const id of idsVentanas) {
        const antes = ventanasAntes.get(id)!;
        const ids = lineasApartado.filter(l => l.apartado!.ventanaId === id).map(l => l.apartado!.piezaId);
        const decision = depositos.find(x => x.ventanaId === id)?.decision ?? null;
        const ahoraAp = new Date(v.fechaLocal);
        const ra = liquidarEnCaja(antes, ids, decision, folio, monto => repartoPorMetodo(pagos, monto), perfil.nombre, ahoraAp);
        if (!ra.ok) throw new ErrorVenta(`Apartado de ${antes.usuarioNombre}: ${ra.error}`);
        const nueva = ra.ventana;
        const quien = { nombre: perfil.nombre, rol: perfil.rol };
        tx.set(doc(db, COL_VENTANAS, id), nueva);
        // Plan MW: cada pieza cuenta UNA vez, como su pieza (lo pagado con saldo a favor no cuenta, igual que hoy).
        piezasRecienLiquidadas(antes, nueva).forEach(p => tx.set(doc(db, COL_COMPRAS, idCompraPieza(nueva.id, p.pieza.id)), docPieza(p, 'confirmada', 'brillo', quien, ahoraAp)));
        if (ra.efectos.credito && refCreditos) {
          const { usuarioId, monto } = ra.efectos.credito;
          tx.set(refCreditos, { [usuarioId]: monto > 0 ? monto : deleteField() }, { merge: true });
        }
        if (ra.efectos.pagadas?.length) {
          const pedido = pagadoDesdeApartado(nueva, ra.efectos.pagadas, quien, ahoraAp);
          if (datos.seLlevaApartados !== false) {
            pedido.estado = 'entregado';
            pedido.historial = [...pedido.historial, { estado: 'entregado', por: perfil.nombre, rol: perfil.rol, en: ahoraAp.toISOString(), nota: `Se lo llevó al pagar en caja (ticket ${folio})` }];
          }
          tx.set(doc(db, COL_PEDIDOS_PAGADOS, pedido.id), pedido);
        }
        const reg = nuevoRegistroActividad(perfil, 'apartados', ra.efectos.actividad.accion, conOrigen(ra.efectos.actividad.descripcion, datos.equipo), datos.equipo, ahoraAp);
        tx.set(doc(db, 'auditoria', `${reg.id}-${id}`), reg);
        (ra.efectos.avisos ?? []).forEach((a, i) => {
          const n = nuevoAviso(a, ahoraAp, 20 + i);
          tx.set(doc(db, 'notificaciones', n.id), n);
        });
      }
      // Venta a una emprendedora o líder: cuenta como su compra (comisiones,
      // rango, constancia, rifa) desde ya; la página la lee de comprasBrillo.
      const compra = compraDeVenta(v);
      if (compra) {
        const c: CompraVenta = {
          tipo: 'venta', folio, personaId: cliente.personaId!, personaNombre: cliente.nombre, ...compra,
          estado: 'confirmada', fechaCuenta: v.fechaLocal, origen: 'brillo', por: perfil.nombre, porRol: perfil.rol, en: v.fechaLocal
        };
        tx.set(doc(db, COL_COMPRAS, idCompraVenta(folio)), c);
      }
      for (const { p, ref } of refsPago) {
        tx.set(ref, { metodo: p.metodo, referencia: p.referencia, monto: p.monto, folio, fechaDia, fecha: serverTimestamp() });
      }
      for (const [c, monto] of usoTarjetas) {
        const t = tarjetas.get(c)!;
        tx.update(doc(db, COL_TARJETAS, c), { saldo: Math.round((t.saldo - monto) * 100) / 100, actualizadoEn: v.fechaLocal });
        anotarMovTarjeta(tx, db, { codigo: c, tipo: 'uso', monto, folio, nota: `Compra ${folio}`, fecha: v.fechaLocal, por: perfil.nombre }, `uso__${folio}`);
      }
      if (cambioRef && cambio) tx.update(cambioRef, { estado: 'cerrado', folioVenta: folio, actualizadoEn: v.fechaLocal });
      if (saldoRef && (usoSaldo > 0 || aSaldo > 0)) {
        tx.set(saldoRef, { personaId, personaNombre: cliente.nombre, saldo: saldoFinal, actualizadoEn: v.fechaLocal }, { merge: true });
        const mov = (id: string, tipo: 'uso' | 'abono', monto: number, origen?: string) =>
          tx.set(doc(db, COL_SALDO_MOVIMIENTOS, `${folio}__${id}`), { personaId, tipo, monto, folio, fecha: v.fechaLocal, por: perfil.nombre, ...(origen ? { origen } : {}) });
        if (usoSaldo > 0) mov('uso', 'uso', usoSaldo);
        if (aSaldoCambio > 0) mov('abono', 'abono', aSaldoCambio, 'cambio_fisico');
        if (excedente > 0) mov('excedente', 'abono', excedente, 'excedente');
        if (depositoSaldo > 0) mov('deposito', 'abono', depositoSaldo, 'deposito_caja');
      }
      // Tarjeta de regalo vendida: se crea aquí mismo, ligada a este ticket
      // (la regla del portal revisa que el ticket la traiga en tarjetasVendidas).
      if (codigoNuevo && especial?.tipo === 'tarjeta_regalo') {
        const monto = carrito[0].precioEtiqueta;
        tx.set(doc(db, COL_TARJETAS, codigoNuevo), {
          codigo: codigoNuevo, para: especial.para, personaId: personaId ?? null, saldoInicial: monto, saldo: monto,
          venceEl: especial.venceEl ?? null, activa: true, folioVenta: folio,
          creadaEn: v.fechaLocal, creadaPor: perfil.nombre, actualizadoEn: v.fechaLocal
        });
        anotarMovTarjeta(tx, db, { codigo: codigoNuevo, tipo: 'carga', monto, folio, nota: `Vendida en caja, ticket ${folio}`, fecha: v.fechaLocal, por: perfil.nombre }, `carga__${folio}`);
      }
      // Un solo cambio por garantía aunque se lleve varias piezas.
      const porFolio = new Map<string, typeof lineasGarantia>();
      lineasGarantia.forEach(l => porFolio.set(l.garantia!.folio, [...(porFolio.get(l.garantia!.folio) ?? []), l]));
      for (const ls of porFolio.values()) {
        const l = ls[0];
        const g = garantiaDespuesVarias(garantias.get(l.garantia!.folio) ?? null, ls, cliente, folio, perfil.nombre, v.fechaLocal);
        tx.set(doc(db, COL_GARANTIAS, l.garantia!.folio), g);
      }
      if (indiceRef) {
        const previos = (indiceSnap?.exists() ? (indiceSnap.data().tickets as ResumenTicket[]) : []) ?? [];
        tx.set(indiceRef, { personaId, mes: fechaDia.slice(0, 7), tickets: [...previos, resumenTicket(v)] });
      }
      return v;
    });
    if (personaId) avisarCompra(personaId, venta.fechaLocal);
    return { ok: true, venta };
  } catch (e) {
    if (e instanceof ErrorPrecioDesactualizado) {
      return { ok: false, error: e.message, preciosDesactualizados: e.cambios };
    }
    if (e instanceof ErrorVenta && /ya no existe en el catálogo/.test(e.message)) {
      // Se eliminó, pero seguía en la lista de productos: se quita de ahí.
      await quitarFantasmasDelResumen(db, lineas.map(l => l.productoId ?? '').filter(Boolean));
      return { ok: false, error: `${e.message} Lo eliminaron del catálogo. Quítalo de esta venta y vuelve a escanear la pieza (si la volvieron a dar de alta, saldrá la nueva).` };
    }
    if (e instanceof ErrorVenta) return { ok: false, error: e.message };
    if (e instanceof FirebaseError && e.code === 'permission-denied') {
      return { ok: false, error: 'Firebase rechazó la venta. Revisa que tu cuenta tenga permiso para cobrar.' };
    }
    if (e instanceof FirebaseError && (e.code === 'unavailable' || e.code === 'failed-precondition')) {
      return { ok: false, error: 'Sin conexión a internet. Por ahora, para cobrar se necesita conexión.' };
    }
    return { ok: false, error: 'No se pudo registrar la venta. No se cobró nada; inténtalo de nuevo.' };
  }
}
