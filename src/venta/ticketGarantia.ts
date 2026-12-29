// Bloque GARANTIA del ticket: cómo se IMPRIME un cambio por garantía, con lo
// que ya trae la línea (l.garantia). No cambia montos ni lo que se guarda.
// Orden: Se lleva (valor de la pieza nueva) → Regresa (valor que ya pagó) →
// Diferencia a pagar. Así nadie cree que se cobró el precio de etiqueta.
import type { LineaGarantia } from './carrito';

const r2 = (n: number) => Math.round(n * 100) / 100;

export const TEXTO_GARANTIA_SIN_COBRO = 'Cambio por garantía: no se cobra la pieza nueva.';

export interface PiezaRegresaTicket { nombre: string; codigo: string; valor: number }

export interface GarantiaTicket {
  folio: string;
  cambio: '1er' | '2o';
  /** Lo que vale la pieza nueva para esta clienta (con su descuento si es e/l). */
  valorNueva: number;
  /** Precio de etiqueta, solo si es distinto de valorNueva (se imprime "(etiqueta $X)"). */
  etiqueta: number | null;
  regresan: PiezaRegresaTicket[];
  /** Lo que ya pagó por la pieza original (base de la diferencia). */
  valorYaPagado: number;
  /** Lo que se cobra (el importe de la línea, tal como se guardó). */
  diferencia: number;
  sinCobro: boolean;
}

/** Datos para imprimir una línea de garantía. Tickets viejos sin algún campo usan lo que sí traen. */
export function garantiaTicket(l: { precioEtiqueta: number; importe: number; garantia?: Partial<LineaGarantia> & Pick<LineaGarantia, 'folio' | 'numero' | 'regresada'> }): GarantiaTicket | null {
  const g = l.garantia;
  if (!g) return null;
  const valorNueva = r2(Number(g.valorNueva ?? l.precioEtiqueta) || 0);
  const etiqueta = r2(Number(l.precioEtiqueta) || 0);
  const lista = g.regresadas?.length ? g.regresadas : [g.regresada];
  const regresan = lista.map(x => ({ nombre: x.nombre, codigo: x.codigo || '', valor: r2(Number(x.valor) || 0) }));
  const valorYaPagado = r2(Number(g.valorOriginal ?? regresan.reduce((s, x) => s + x.valor, 0)) || 0);
  const diferencia = r2(Number(l.importe) || 0);
  return {
    folio: g.folio, cambio: g.numero === 2 ? '2o' : '1er', valorNueva,
    etiqueta: Math.abs(etiqueta - valorNueva) > 0.005 ? etiqueta : null,
    regresan, valorYaPagado, diferencia, sinCobro: diferencia <= 0.005
  };
}
