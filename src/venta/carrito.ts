// Carrito y cobro de la caja. Funciones puras (sin Firebase) para probarlas.
import { leerCodigo, METODO_TARJETA } from '../tarjetas/modelo';
import { nombreTipo, pideReferencia } from '../pagos/tipos';
import { precioMayoreo, type Producto } from '../pagina/producto';
import type { Persona } from '../pagina/persona';

export const IVA_TASA = 0.16;

export type TipoCliente = 'publico' | 'emprendedora' | 'lider';

export interface ClienteVenta {
  tipo: TipoCliente;
  personaId: string | null;
  nombre: string;
  /** Membresía (usuario de la página), si es emprendedora o líder. */
  membresia: string | null;
  /** Código de su tarjeta de cliente (el número de cliente de Aronium, ej. 000188). */
  codigoTarjeta?: string | null;
  /** Emprendedora que todavía no está dada de alta: lleva precio de mayoreo pero no cuenta para comisiones. */
  sinAlta?: { telefono: string };
}

/** Emprendedora sin alta: precio de mayoreo; queda su nombre y teléfono en el ticket. */
export function clienteSinAlta(nombre: string, telefono: string): ClienteVenta {
  return { tipo: 'emprendedora', personaId: null, nombre: nombre.trim(), membresia: null, sinAlta: { telefono: telefono.trim() } };
}

/** Precio de una pieza cambiado a mano solo en esta venta. `antes` = el que le tocaba. */
export interface PrecioCambiado { precio: number; antes: number; motivo: string; por: string }

/** Descuento manual de una pieza (Encargado/Admin), sobre el precio que ya le toca. */
export interface DescuentoManual { porcentaje: number; motivo: string; por: string }
export const PORCENTAJES_DESCUENTO = [5, 10, 15, 20, 30, 40, 60];
export const MOTIVOS_DESCUENTO = ['Clienta frecuente', 'Pieza con detalle', 'Autorizado por Administración', 'Promoción en tienda', 'Otro'];

export const PUBLICO_GENERAL: ClienteVenta = { tipo: 'publico', personaId: null, nombre: 'Público general', membresia: null };

export function clienteDesdePersona(p: Persona, nombre: string): ClienteVenta {
  return { tipo: p.tipo, personaId: p.id, nombre, membresia: p.usuario || null, codigoTarjeta: p.codigoTarjeta };
}

export interface LineaCarrito {
  /** Identifica la línea: productoId|varianteId, o servicio-<id>. */
  clave: string;
  productoId: string | null;
  varianteId: string | null;
  descripcion: string;
  /** Partes de la descripción, para el ticket ("AN BL CORAZON VIRGEN 7"). */
  nombre: string;
  categoria: string;
  colorOro: string;
  variante: string;
  codigo: string;
  material: string;
  cantidad: number;
  precioEtiqueta: number;
  /** Descuento de mayoreo del producto (se aplica solo si la clienta es emprendedora o líder). */
  descuentoMayoreo: number;
  /** Servicio o artículo sin inventario (grabado, reparación, ajuste...). */
  esServicio: boolean;
  /** Qué servicio es: el grabado no cuenta como compra de la e/l (reparaciones y ajustes sí). */
  tipoServicio?: TipoServicio;
  /** Existencias de la variante al agregarla (tope de cantidad). null en servicios. */
  disponible: number | null;
  /** No cuenta para comisiones ni compras del Plan MW. */
  noComisionable?: boolean;
  /** Descuento manual sobre el precio (etiqueta o mayoreo). */
  descuentoManual?: DescuentoManual;
  /** Precio cambiado a mano en esta venta (Admin o Encargado con permiso): reemplaza etiqueta/mayoreo. */
  precioCambiado?: PrecioCambiado;
  /** Cambio por garantía: la pieza nueva sale del inventario y solo se paga la diferencia. */
  garantia?: LineaGarantia;
}

/** Datos de garantía de una línea (ver venta/garantias.ts). */
export interface LineaGarantia {
  /** Folio del certificado de garantía (identifica la garantía en los dos cambios). */
  folio: string;
  numero: 1 | 2;
  /** Pieza que regresa (defectuosa): se guarda, no vuelve a la venta. */
  regresada: { productoId: string | null; varianteId: string | null; codigo: string; nombre: string; variante: string; precioEtiqueta: number; valor: number };
  /** Valor de la pieza que se llevó primero: siempre es la base de la diferencia. */
  valorOriginal: number;
  /** Valor de la pieza nueva para esta clienta (con su descuento si es e/l). */
  valorNueva: number;
  diferencia: number;
  /** En un segundo cambio: todas las piezas que regresa (si se llevó varias en el primero). */
  regresadas?: { productoId: string | null; varianteId: string | null; codigo: string; nombre: string; variante: string; precioEtiqueta: number; valor: number }[];
}

export function lineaDeProducto(p: Producto, varianteId: string): LineaCarrito {
  const v = p.variantes.find(x => x.id === varianteId);
  if (!v) throw new Error('Variante inexistente');
  const etiqueta = [v.color, v.talla].filter(Boolean).join(' · ');
  return {
    clave: `${p.id}|${v.id}`,
    productoId: p.id,
    varianteId: v.id,
    descripcion: [p.nombre, p.colorOro, etiqueta].filter(Boolean).join(' · '),
    nombre: p.nombre,
    categoria: p.categoria,
    colorOro: p.colorOro,
    variante: etiqueta,
    codigo: p.codigo,
    material: p.material,
    cantidad: 1,
    precioEtiqueta: p.precioEtiqueta,
    descuentoMayoreo: p.descuento,
    // Servicios del inventario (reparaciones): se cobran sin existencia.
    esServicio: p.servicio === true,
    ...(p.servicio ? { tipoServicio: 'reparacion' as const } : {}),
    disponible: p.servicio ? null : v.stock,
    ...(p.noComisionable ? { noComisionable: true } : {})
  };
}

export type TipoServicio = 'reparacion' | 'ajuste' | 'grabado' | 'articulo' | 'envio';
export const TIPOS_SERVICIO: Record<TipoServicio, string> = {
  reparacion: 'Reparación',
  ajuste: 'Ajuste',
  grabado: 'Grabado',
  articulo: 'Artículo sin inventario',
  envio: 'Envío (paquetería)'
};

export function lineaDeServicio(id: string, descripcion: string, precio: number, tipoServicio: TipoServicio = 'articulo'): LineaCarrito {
  return {
    clave: `servicio-${id}`,
    productoId: null,
    varianteId: null,
    descripcion,
    nombre: descripcion,
    categoria: '',
    colorOro: '',
    variante: '',
    codigo: '',
    material: 'servicio',
    cantidad: 1,
    precioEtiqueta: precio,
    descuentoMayoreo: 0,
    esServicio: true,
    tipoServicio,
    disponible: null
  };
}

/** Agrega al carrito; si ya estaba, suma 1 sin pasar de las existencias. */
export function agregarLinea(carrito: LineaCarrito[], nueva: LineaCarrito): { carrito: LineaCarrito[]; error?: string } {
  const existente = carrito.find(l => l.clave === nueva.clave);
  if (!existente) {
    if (nueva.disponible !== null && nueva.disponible < 1) return { carrito, error: 'No hay existencias de esa variante.' };
    return { carrito: [...carrito, nueva] };
  }
  return cambiarCantidad(carrito, nueva.clave, existente.cantidad + 1);
}

export function cambiarCantidad(carrito: LineaCarrito[], clave: string, cantidad: number): { carrito: LineaCarrito[]; error?: string } {
  const l = carrito.find(x => x.clave === clave);
  if (!l) return { carrito };
  if (cantidad < 1) return { carrito: carrito.filter(x => x.clave !== clave) };
  if (l.disponible !== null && cantidad > l.disponible) {
    return { carrito, error: `Solo hay ${l.disponible} en existencia de ${l.descripcion}.` };
  }
  return { carrito: carrito.map(x => (x.clave === clave ? { ...x, cantidad } : x)) };
}

/** Precio unitario para esta clienta: mayoreo automático si es emprendedora o líder. */
/** Precio antes del descuento manual: etiqueta (público, servicios) o mayoreo (e/l). */
export function precioSinManual(l: LineaCarrito, cliente: ClienteVenta): number {
  if (l.garantia) return l.garantia.diferencia;
  if (l.precioCambiado) return l.precioCambiado.precio;
  return precioOriginal(l, cliente);
}

/** Lo que le toca a la pieza sin cambios a mano: etiqueta (público, servicios) o mayoreo (e/l). */
export function precioOriginal(l: LineaCarrito, cliente: ClienteVenta): number {
  if (l.garantia) return l.garantia.diferencia;
  if (cliente.tipo === 'publico' || l.esServicio) return l.precioEtiqueta;
  return precioMayoreo({ precioEtiqueta: l.precioEtiqueta, descuento: l.descuentoMayoreo });
}

export function precioUnitario(l: LineaCarrito, cliente: ClienteVenta): number {
  const base = precioSinManual(l, cliente);
  if (l.garantia || !l.descuentoManual) return base;
  return r2(base * (1 - Math.min(100, Math.max(0, l.descuentoManual.porcentaje)) / 100));
}

/** Pone (o quita, con null) el descuento manual a unas piezas; las garantías no llevan descuento. */
export function aplicarDescuento(carrito: LineaCarrito[], claves: string[] | 'todas', d: DescuentoManual | null): LineaCarrito[] {
  return carrito.map(l => {
    if (l.garantia || (claves !== 'todas' && !claves.includes(l.clave))) return l;
    if (!d) { const { descuentoManual: _, ...resto } = l; return resto; }
    return { ...l, descuentoManual: d };
  });
}

/** Valida un descuento escrito: porcentaje 1–100 y motivo. */
export function validarDescuento(porcentaje: number, motivo: string): string | null {
  if (!Number.isFinite(porcentaje) || porcentaje <= 0 || porcentaje > 100) return 'Escribe un porcentaje entre 1 y 100.';
  if (!motivo.trim()) return 'Escribe el motivo del descuento.';
  return null;
}

function r2(n: number) { return Math.round(n * 100) / 100; }

export interface Totales {
  piezas: number;
  /** Suma a precio etiqueta (antes de mayoreo). */
  totalEtiqueta: number;
  /** Total a pagar (IVA incluido). */
  total: number;
  descuentoMayoreo: number;
  /** Desglose del IVA incluido en el total. */
  baseSinIva: number;
  iva: number;
  /** Parte del total que es Souvenirs (no cuenta para comisiones; requisitos 4.2). */
  totalSouvenirs: number;
  /** Descuento de promociones (ya restado del total). */
  descuentoPromociones?: number;
  /** Descuentos manuales (ya restados del total). */
  descuentoManual?: number;
  /** Diferencia por precios cambiados a mano (+ subió, − bajó; ya en el total). */
  cambioPrecio?: number;
}

/** promos: descuento de promociones por renglón (ver promociones/modelo.ts). */
export function calcularTotales(carrito: LineaCarrito[], cliente: ClienteVenta, promos?: { porLinea: Record<string, number>; total: number }): Totales {
  const descPromo = (l: LineaCarrito) => promos?.porLinea[l.clave] ?? 0;
  const total = r2(carrito.reduce((s, l) => s + precioUnitario(l, cliente) * l.cantidad - descPromo(l), 0));
  // Una garantía no es "ahorro": cuenta a precio etiqueta solo lo que se paga de diferencia.
  const totalEtiqueta = r2(carrito.reduce((s, l) => s + (l.garantia ? l.garantia.diferencia : l.precioEtiqueta) * l.cantidad, 0));
  const baseSinIva = r2(total / (1 + IVA_TASA));
  const totalSouvenirs = r2(
    carrito.filter(l => l.material === 'souvenirs').reduce((s, l) => s + precioUnitario(l, cliente) * l.cantidad - descPromo(l), 0)
  );
  const manual = r2(carrito.reduce((s, l) => s + (precioSinManual(l, cliente) - precioUnitario(l, cliente)) * l.cantidad, 0));
  // Cambio de precio a mano (+ si se subió, − si se bajó): no es descuento de mayoreo.
  const cambioPrecio = r2(carrito.reduce((s, l) => s + (l.precioCambiado ? (l.precioCambiado.precio - precioOriginal(l, cliente)) * l.cantidad : 0), 0));
  return {
    piezas: carrito.reduce((s, l) => s + l.cantidad, 0),
    totalEtiqueta,
    total,
    descuentoMayoreo: r2(totalEtiqueta - total - (promos?.total ?? 0) - manual + cambioPrecio),
    ...(manual > 0 ? { descuentoManual: manual } : {}),
    ...(cambioPrecio !== 0 ? { cambioPrecio } : {}),
    baseSinIva,
    iva: r2(total - baseSinIva),
    totalSouvenirs,
    ...(promos && promos.total > 0 ? { descuentoPromociones: r2(promos.total) } : {})
  };
}

// ---------------------------------------------------------------- pagos

/**
 * Formas de pago de la tienda (las mismas del reporte de Aronium). Gala,
 * Regalo y Souvenir se usan cuando el cajero lo indica; no llevan
 * referencia ni dan cambio. Para comisiones y recompensas solo cuentan
 * efectivo, tarjeta (terminal) y transferencia.
 */
export type MetodoBase = 'efectivo' | 'tarjeta' | 'transferencia' | 'gala' | 'regalo' | 'souvenir' | 'cambio_fisico' | 'saldo_favor';
/** Los de siempre o uno agregado en Tipos de pago (ver pagos/tipos.ts). */
export type MetodoPago = MetodoBase | (string & {});

export const NOMBRE_METODO: Record<MetodoBase, string> = {
  efectivo: 'Efectivo',
  tarjeta: 'Tarjeta (terminal)',
  transferencia: 'Transferencia',
  gala: 'Gala',
  regalo: 'Regalo',
  souvenir: 'Souvenir',
  cambio_fisico: 'Cambio físico',
  saldo_favor: 'Saldo a favor'
};

/**
 * Las que el cajero escribe al cobrar. Cambio físico y saldo a favor no se
 * capturan a mano: salen del cambio abierto y del saldo guardado de la e/l.
 */
export const METODOS_CAPTURABLES: MetodoPago[] = ['efectivo', 'tarjeta', 'transferencia', 'gala', 'regalo', 'souvenir'];

/** Los que guardan su número de referencia (y no se repite): por omisión tarjeta y transferencia; se configura en Tipos de pago. */
export const LLEVA_REFERENCIA: readonly MetodoPago[] = ['tarjeta', 'transferencia'];
export const llevaReferencia = (m: MetodoPago) => pideReferencia(m);

/** Nombre para mostrar de una forma de pago (también las agregadas en Tipos de pago). */
export function nombreMetodo(m: MetodoPago): string {
  return (NOMBRE_METODO as Record<string, string>)[m] ?? nombreTipo(m) ?? m.replace(/_/g, ' ').replace(/^./, c => c.toUpperCase());
}

export interface PagoCaptura {
  metodo: MetodoPago;
  monto: number;
  /** Obligatoria en tarjeta y transferencia (en las demás se ignora). */
  referencia: string;
}

export interface PagoRegistrado {
  metodo: MetodoPago;
  monto: number;
  referencia: string | null;
  /** Código de la tarjeta de regalo con que se pagó (metodo tarjeta_regalo). */
  tarjetaRegalo?: string;
}

export type ResultadoPagos =
  | { ok: true; pagos: PagoRegistrado[]; cambio: number; recibido: number; excedente: number }
  | { ok: false; error: string };

export const normalizarReferencia = (r: string) => r.trim().toUpperCase().replace(/\s+/g, '');

/**
 * Valida los pagos contra el total. Solo el efectivo puede exceder (da
 * cambio); tarjeta y transferencia van exactas y con referencia.
 */
const registrar = (p: PagoCaptura): PagoRegistrado => p.metodo === METODO_TARJETA
  ? { metodo: p.metodo, monto: r2(p.monto), referencia: null, tarjetaRegalo: leerCodigo(p.referencia) }
  : { metodo: p.metodo, monto: r2(p.monto), referencia: llevaReferencia(p.metodo) ? normalizarReferencia(p.referencia) : null };

export function validarPagos(total: number, capturados: PagoCaptura[], excedenteASaldo = false): ResultadoPagos {
  const pagos = capturados.filter(p => p.monto > 0);
  // Todo quedó cubierto con cambio físico o saldo a favor: no hay nada que cobrar.
  if (total <= 0 && !pagos.length) return { ok: true, recibido: 0, cambio: 0, excedente: 0, pagos: [] };
  if (!pagos.length) return { ok: false, error: 'Agrega al menos un pago.' };
  for (const p of pagos) {
    if (llevaReferencia(p.metodo) && !normalizarReferencia(p.referencia)) {
      return { ok: false, error: `Falta el número de referencia del pago con ${nombreMetodo(p.metodo).toLowerCase()}.` };
    }
  }
  for (const p of pagos) {
    if (p.metodo === METODO_TARJETA && leerCodigo(p.referencia).length < 6) return { ok: false, error: 'Escanea el QR de la tarjeta de regalo o escribe su código.' };
  }
  const refs = pagos.filter(p => llevaReferencia(p.metodo)).map(p => `${p.metodo}_${normalizarReferencia(p.referencia)}`);
  if (new Set(refs).size !== refs.length) return { ok: false, error: 'Hay dos pagos con la misma referencia.' };

  const recibido = r2(pagos.reduce((s, p) => s + p.monto, 0));
  const noEfectivo = r2(pagos.filter(p => p.metodo !== 'efectivo').reduce((s, p) => s + p.monto, 0));
  if (recibido < total) return { ok: false, error: `Faltan ${(total - recibido).toFixed(2)} por cobrar.` };
  // Lo que sobra se guarda como saldo a favor de la e/l: no hay cambio y
  // cada pago se registra completo (el dinero sí entró).
  const sinDinero = r2(pagos.filter(p => ['gala', 'regalo', 'souvenir', 'concesion', METODO_TARJETA].includes(p.metodo)).reduce((s, p) => s + p.monto, 0));
  if (excedenteASaldo && recibido > total && sinDinero <= total) {
    const registradosCompletos: PagoRegistrado[] = pagos.map(registrar);
    return { ok: true, recibido, cambio: 0, excedente: r2(recibido - total), pagos: registradosCompletos };
  }
  if (noEfectivo > total) return { ok: false, error: 'Los pagos que no son en efectivo no pueden pasar del total (solo el efectivo da cambio). Si es emprendedora o líder, guarda lo que sobra como saldo a favor.' };
  const cambio = r2(recibido - total);

  // El efectivo se registra por lo que REALMENTE entra a la caja (lo
  // recibido menos el cambio), en un solo renglón; así el corte cuadra.
  const efectivoRecibido = r2(pagos.filter(p => p.metodo === 'efectivo').reduce((s, p) => s + p.monto, 0));
  const efectivoNeto = r2(efectivoRecibido - cambio);
  const registrados: PagoRegistrado[] = pagos
    .filter(p => p.metodo !== 'efectivo')
    .map(registrar);
  if (efectivoNeto > 0) registrados.unshift({ metodo: 'efectivo', monto: efectivoNeto, referencia: null });

  return { ok: true, recibido, cambio, excedente: 0, pagos: registrados };
}

/** Operación 200 = salida (venta), como en Aronium. */
export const OPERACION_VENTA = 200;

/**
 * N° de recibo con el formato de Aronium: año (2 dígitos) - operación -
 * consecutivo de 6 dígitos. Ej. 2026, venta 3944 → "26-200-003944".
 */
export function formatoRecibo(fechaDia: string, numero: number): string {
  return `${fechaDia.slice(2, 4)}-${OPERACION_VENTA}-${String(numero).padStart(6, '0')}`;
}
