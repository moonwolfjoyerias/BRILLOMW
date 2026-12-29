// Apartados que se cobran EN CAJA (decisión de Camila): todo pago en tienda
// de un apartado pasa por la caja (sale ticket y entra al corte).
//
// - En Vender, al elegir a la e/l salen sus piezas activas de ventanas
//   abiertas; las que se eligen entran al carrito como renglones "Apartado"
//   con precio = su saldo, sin volver a descontar existencia.
// - El depósito solo se usa si se pagan TODAS las piezas activas de esa
//   ventana (misma regla que calcularLiquidar). Si se usa, es un pago
//   "Depósito de apartado": sale en el ticket pero no es dinero que entra hoy.
// - Al cobrar, en la misma transacción que la venta, las piezas pasan a
//   liquidada con los mismos efectos que liquidar() (pedido, cierre de la
//   ventana, depósito aplicado o a crédito). Para Plan MW cuenta cada pieza
//   una sola vez (su comprasBrillo pz__, como hoy); la venta no la vuelve a
//   contar (compraDeVenta se salta estos renglones).
//
// Todo puro, para probarlo.
import { calcularLiquidar, piezasActivas, type Pieza, type Ventana } from './modelo';
import { VENTANA_ABIERTA } from './enCaja';
import type { LineaCarrito, PagoRegistrado } from '../venta/carrito';

const r2 = (n: number) => Math.round(n * 100) / 100;

export const METODO_DEPOSITO = 'deposito_apartado';

/** Formas de pago que se pueden usar en un ticket con piezas de apartado (dinero y saldo a favor). */
export const PAGOS_NO_PERMITIDOS_CON_APARTADO = ['gala', 'regalo', 'souvenir', 'cambio_fisico', 'concesion', 'tarjeta_regalo'];

export interface ApartadosDeCliente {
  ventana: Ventana;
  piezas: Pieza[];
}

/** Ventanas abiertas de la persona con piezas activas (lo que puede pagar en caja). */
export function apartadosDeCliente(ventanas: Ventana[], personaId: string | null | undefined): ApartadosDeCliente[] {
  if (!personaId) return [];
  return ventanas
    .filter(v => v.usuarioId === personaId && VENTANA_ABIERTA.includes(v.estado))
    .map(ventana => ({ ventana, piezas: piezasActivas(ventana) }))
    .filter(x => x.piezas.length > 0)
    .sort((a, b) => a.ventana.fechaInicio.localeCompare(b.ventana.fechaInicio));
}

export const claveApartado = (ventanaId: string, piezaId: string) => `apartado-${ventanaId}-${piezaId}`;

/** Renglón del carrito para una pieza apartada: precio = lo que le falta por pagar. */
/** Precio de etiqueta del producto en catálogo (null si no está). Solo para mostrar. */
export function etiquetaDeProducto(productos: { id: string; precioEtiqueta: number }[], productoId: string | null | undefined): number | null {
  if (!productoId) return null;
  const p = productos.find(x => x.id === productoId);
  return p && p.precioEtiqueta > 0 ? r2(p.precioEtiqueta) : null;
}

/** Pone etiquetaOriginal a las piezas de apartado que no la tienen (p. ej. el catálogo cargó después). */
export function conEtiquetaOriginal(carrito: LineaCarrito[], productos: { id: string; precioEtiqueta: number }[]): LineaCarrito[] {
  return carrito.map(l => (l.apartado && l.etiquetaOriginal == null ? { ...l, etiquetaOriginal: etiquetaDeProducto(productos, l.apartado.productoId) } : l));
}

/**
 * Pieza de apartado como línea del carrito. precioEtiqueta = su saldo (lo que
 * se cobra; NO cambia). `etiquetaOriginal`: la etiqueta del producto, solo
 * para el ticket de verificación.
 */
export function lineaDeApartado(v: Ventana, p: Pieza, usarDeposito = true, etiquetaOriginal?: number | null): LineaCarrito {
  return {
    ...(etiquetaOriginal !== undefined ? { etiquetaOriginal } : {}),
    clave: claveApartado(v.id, p.id),
    // Sin producto: la existencia ya se descontó al apartar (no se vuelve a mover).
    productoId: null,
    varianteId: null,
    descripcion: `Apartado · ${p.producto}${p.variante ? ` · ${p.variante}` : ''}`,
    // Sin "APARTADO " al inicio: el ticket pone "(apartado)" al final, más chico (usa `apartado`).
    nombre: p.producto,
    categoria: '',
    // Sin color: el ticket lo abreviaría al inicio; ya va en la variante.
    colorOro: '',
    variante: p.variante || '',
    codigo: '',
    material: p.material || '',
    cantidad: 1,
    precioEtiqueta: r2(p.saldo),
    descuentoMayoreo: 0,
    esServicio: false,
    disponible: 1,
    apartado: {
      ventanaId: v.id, piezaId: p.id, usuarioId: v.usuarioId, usuarioNombre: v.usuarioNombre,
      productoId: p.productoId || null, varianteId: p.varianteId || null,
      deposito: r2(Number(v.depositoApartadoDisponible) || 0), usarDeposito, vence: v.fechaVencimiento ?? null
    }
  };
}

export interface DepositoVentana {
  ventanaId: string;
  usuarioNombre: string;
  /** Depósito disponible de la ventana. */
  disponible: number;
  /** ¿Se pagan todas las piezas activas? (solo así se puede usar el depósito) */
  cubreTodo: boolean;
  usar: boolean;
  /** Lo que se aplica a este ticket (0 si no se usa o no cubre todo). */
  aplicado: number;
  /** Lo que pasa a crédito al cerrar la ventana (cubre todo y no se usa). */
  aCredito: number;
  /** Decisión para liquidar(): null si la ventana no tiene depósito o no se pagan todas. */
  decision: 'aplicar' | 'credito' | null;
}

/** Piezas de apartado del carrito, por ventana. */
export function apartadosEnCarrito(carrito: Pick<LineaCarrito, 'apartado' | 'precioEtiqueta'>[]): Map<string, { piezaIds: string[]; usar: boolean; total: number; usuarioNombre: string }> {
  const m = new Map<string, { piezaIds: string[]; usar: boolean; total: number; usuarioNombre: string }>();
  for (const l of carrito) {
    if (!l.apartado) continue;
    const g = m.get(l.apartado.ventanaId) ?? { piezaIds: [], usar: true, total: 0, usuarioNombre: l.apartado.usuarioNombre };
    g.piezaIds.push(l.apartado.piezaId);
    g.usar = g.usar && l.apartado.usarDeposito;
    g.total = r2(g.total + l.precioEtiqueta);
    m.set(l.apartado.ventanaId, g);
  }
  return m;
}

/** Depósito de cada ventana del carrito con las ventanas ACTUALES (misma regla que calcularLiquidar). */
export function depositosDelCarrito(carrito: Pick<LineaCarrito, 'apartado' | 'precioEtiqueta'>[], ventanas: Ventana[]): DepositoVentana[] {
  const out: DepositoVentana[] = [];
  for (const [ventanaId, g] of apartadosEnCarrito(carrito)) {
    const v = ventanas.find(x => x.id === ventanaId);
    if (!v) continue;
    const c = calcularLiquidar(v, g.piezaIds, g.usar ? 'aplicar' : 'credito');
    const disponible = r2(Number(v.depositoApartadoDisponible) || 0);
    const aplicado = c.hayDeposito && g.usar ? r2(Math.min(disponible, c.total)) : 0;
    out.push({
      ventanaId, usuarioNombre: v.usuarioNombre, disponible, cubreTodo: c.cubreTodo, usar: g.usar, aplicado,
      aCredito: c.hayDeposito && !g.usar ? disponible : 0,
      decision: c.hayDeposito ? (g.usar ? 'aplicar' : 'credito') : null
    });
  }
  return out;
}

export const totalDepositoAplicado = (ds: DepositoVentana[]) => r2(ds.reduce((s, d) => s + d.aplicado, 0));

/** Elegir si se usa el depósito de esa ventana (en todos sus renglones del carrito). */
export const conDeposito = (carrito: LineaCarrito[], ventanaId: string, usar: boolean): LineaCarrito[] =>
  carrito.map(l => (l.apartado?.ventanaId === ventanaId ? { ...l, apartado: { ...l.apartado, usarDeposito: usar } } : l));

/** null si se puede cobrar así; si no, por qué. */
export function problemaPagosConApartado(pagos: Pick<PagoRegistrado, 'metodo'>[]): string | null {
  const malo = pagos.find(p => PAGOS_NO_PERMITIDOS_CON_APARTADO.includes(p.metodo));
  return malo ? 'Las piezas de apartado se pagan con dinero (efectivo, terminal o transferencia) o con saldo a favor. Quita esa forma de pago o cobra el apartado en otro ticket.' : null;
}

/**
 * Cómo se pagó cada pieza (para su historial y para Plan MW): lo que no
 * cubrió el depósito se reparte entre las formas de pago del ticket
 * (sin el depósito), en proporción. Así lo pagado con saldo a favor queda
 * marcado como tal en la pieza y no cuenta para Plan MW, igual que hoy.
 */
export function repartoPorMetodo(pagos: Pick<PagoRegistrado, 'metodo' | 'monto'>[], monto: number): { metodo: string; monto: number }[] {
  const base = pagos.filter(p => p.metodo !== METODO_DEPOSITO && p.monto > 0);
  const total = base.reduce((s, p) => s + p.monto, 0);
  if (monto <= 0 || total <= 0) return [];
  const porMetodo = new Map<string, number>();
  base.forEach(p => porMetodo.set(p.metodo, (porMetodo.get(p.metodo) ?? 0) + p.monto));
  const lista = [...porMetodo].map(([metodo, m]) => ({ metodo, monto: r2((monto * m) / total) }));
  // Lo que se pierde al redondear va al último.
  const dif = r2(monto - lista.reduce((s, x) => s + x.monto, 0));
  if (lista.length) lista[lista.length - 1].monto = r2(lista[lista.length - 1].monto + dif);
  return lista.filter(x => x.monto !== 0);
}

/** Por qué no se puede cobrar esa pieza (cambió el apartado mientras estaba en el carrito); null si sigue igual. */
export function problemaPieza(v: Ventana | null, l: { piezaId: string; precio: number; nombre: string }): string | null {
  if (!v) return `El apartado de ${l.nombre} ya no existe.`;
  if (!VENTANA_ABIERTA.includes(v.estado)) return `El apartado de ${v.usuarioNombre} ya no está abierto.`;
  const p = v.apartados.find(x => x.id === l.piezaId);
  if (!p || p.estado !== 'activa') return `${l.nombre} ya no está activa en el apartado de ${v.usuarioNombre} (alguien la liquidó o la quitó).`;
  if (Math.round(p.saldo * 100) !== Math.round(l.precio * 100)) return `Lo que falta por pagar de ${p.producto} cambió (ahora $${p.saldo}). Quítala y vuelve a agregarla.`;
  return null;
}

/** Ventanas con piezas mandadas a caja desde Apartados ("Mandar a caja"). */
export interface MandadoACaja {
  ventana: Ventana;
  piezas: Pieza[];
  monto: number;
  por: string;
  fecha: string;
}

export function mandadosACaja(ventanas: Ventana[]): MandadoACaja[] {
  const out: MandadoACaja[] = [];
  for (const v of ventanas) {
    const m = v.porCobrarEnCaja;
    if (!m || !VENTANA_ABIERTA.includes(v.estado)) continue;
    const piezas = piezasActivas(v).filter(p => m.piezas.includes(p.id));
    if (!piezas.length) continue;
    out.push({ ventana: v, piezas, monto: r2(piezas.reduce((s, p) => s + p.saldo, 0)), por: m.por, fecha: m.fecha });
  }
  return out.sort((a, b) => a.fecha.localeCompare(b.fecha));
}

/**
 * Pieza apartada que corresponde a un código escaneado (producto + variante),
 * de la e/l elegida y que todavía no está en el carrito. Si hay varias iguales,
 * primero la que vence antes (sin vencimiento = al final); si vencen igual, la
 * más vieja. null si no hay ninguna: entonces se vende normal (como siempre).
 */
export function piezaApartadaPorEscaneo(
  grupos: ApartadosDeCliente[],
  carrito: Pick<LineaCarrito, 'clave'>[],
  productoId: string,
  varianteId: string | null
): { ventana: Ventana; pieza: Pieza } | null {
  const enCarrito = new Set(carrito.map(l => l.clave));
  const vence = (v: Ventana) => (v.fechaVencimiento ? new Date(v.fechaVencimiento).getTime() : Number.POSITIVE_INFINITY);
  const candidatas = grupos
    .flatMap(g => g.piezas.map(pieza => ({ ventana: g.ventana, pieza })))
    .filter(x => x.pieza.productoId === productoId)
    // Código del producto (sin variante): cualquier variante; código de variante: esa.
    .filter(x => !varianteId || !x.pieza.varianteId || x.pieza.varianteId === varianteId)
    .filter(x => !enCarrito.has(claveApartado(x.ventana.id, x.pieza.id)));
  candidatas.sort((a, b) => vence(a.ventana) - vence(b.ventana) || (a.pieza.fechaSolicitud || '').localeCompare(b.pieza.fechaSolicitud || ''));
  return candidatas[0] ?? null;
}
