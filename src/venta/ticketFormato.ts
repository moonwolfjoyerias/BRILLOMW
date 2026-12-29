// Formato de los renglones del ticket. Funciones puras, para probarlas.
import type { LineaVendida } from './registrarVenta';
import { precioMayoreo } from '../pagina/producto';

const p2 = (n: number) => String(n).padStart(2, '0');

/** "07/10/2026 11:42:04 a.m." */
export function fechaTicket(iso: string): string {
  const d = new Date(iso);
  const h = d.getHours();
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${p2(d.getDate())}/${p2(d.getMonth() + 1)}/${d.getFullYear()} ${h12}:${p2(d.getMinutes())}:${p2(d.getSeconds())} ${h < 12 ? 'a.m.' : 'p.m.'}`;
}

/**
 * Abreviaturas oficiales de la tienda (lista entregada en oct-2026, las
 * mismas de Aronium): tipo de pieza → [2 letras del ticket, 3 letras].
 * El ticket usa las de 2 letras ("AN BL CORAZON VIRGEN").
 */
export const ABREVIATURAS: Record<string, readonly [string, string]> = {
  ANILLO: ['AN', 'ANI'],
  ARETE: ['AE', 'ARE'],
  ARRACADA: ['AA', 'ARR'],
  BRAZALETE: ['BA', 'BRA'],
  BROQUEL: ['BO', 'BRO'],
  CADENA: ['CA', 'CAD'],
  CHAM: ['CH', 'CHA'],
  COLLAR: ['CO', 'COL'],
  DIJE: ['DI', 'DIJ'],
  EXIBIDOR: ['EX', 'EXB'],
  EXHIBIDOR: ['EX', 'EXB'],
  HUGGIE: ['HU', 'HUG'],
  JUEGO: ['JU', 'JUE'],
  PRENDEDOR: ['PR', 'PRE'],
  PULSERA: ['PU', 'PUL'],
  ROSARIO: ['RO', 'ROS'],
  SIMULADOR: ['SI', 'SIM'],
  TOBILLERA: ['TO', 'TOB'],
  ACERO: ['AC', 'ACE'],
  GOTICO: ['GO', 'GOT']
};

const limpiar = (texto: string) =>
  texto
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^A-Za-z]/g, '')
    .toUpperCase();

/** Entrada oficial de un tipo de pieza, en singular o plural ("Aretes", "Broqueles"). */
function oficial(texto: string): readonly [string, string] | null {
  const t = limpiar(texto);
  return ABREVIATURAS[t] ?? ABREVIATURAS[t.replace(/ES$/, '')] ?? ABREVIATURAS[t.replace(/S$/, '')] ?? null;
}

/** Colores de oro (confirmados por la tienda). */
export const ABREVIATURAS_COLOR: Record<string, string> = {
  BLANCO: 'BL',
  AMARILLO: 'AM',
  DORADO: 'DO',
  FLORENTINO: 'FL',
  NEGRO: 'NE',
  ROSA: 'RO'
};

/**
 * Abreviatura de 2 letras de un tipo de pieza: la oficial si viene en la
 * lista. Las categorías que no tienen (Fin de semana, Misterios,
 * Relicarios, Semanarios, Tiaras) no llevan abreviatura: cadena vacía.
 */
export function abreviatura(texto: string): string {
  return oficial(texto)?.[0] ?? '';
}

/** Abreviatura del color de oro: la confirmada, o sus primeras dos letras si es un color nuevo. */
export function abreviaturaColor(texto: string): string {
  const t = limpiar(texto);
  return ABREVIATURAS_COLOR[t] ?? t.slice(0, 2);
}

/** Abreviatura de 3 letras del tipo de pieza (la de la lista oficial), o null si no viene en la lista. */
export function abreviatura3(texto: string): string | null {
  return oficial(texto)?.[1] ?? null;
}

export interface DatosPieza {
  categoria: string;
  colorOro: string;
  nombre: string;
  /** Color de piedra y talla de la variante. */
  variante: string;
}

/** Tickets viejos guardaban las piezas de apartado como "APARTADO <pieza>". */
const PREFIJO_APARTADO = /^\s*APARTADO\s+/i;

/** Nombre sin el "APARTADO " del inicio (tickets viejos); los nuevos ya no lo llevan. */
export function nombreSinApartado(nombre: string): string {
  return nombre.replace(PREFIJO_APARTADO, '');
}

/** ¿La línea es una pieza de apartado? (campo `apartado`, o un ticket viejo con "APARTADO " al inicio). */
export function esDeApartado(l: { nombre: string; apartado?: unknown }): boolean {
  return !!l.apartado || PREFIJO_APARTADO.test(l.nombre);
}

/** Primer renglón de la pieza: TIPO COLOR NOMBRE MEDIDA, en mayúsculas. */
export function renglonPieza(d: DatosPieza): string {
  const nombre = nombreSinApartado(d.nombre);
  // Los nombres que vienen de Aronium ya traen "AA AM …": no se repiten las abreviaturas.
  const inicio = nombre.trim().toUpperCase().split(/\s+/).slice(0, 3);
  const prefijo = (a: string) => (a && inicio.includes(a.toUpperCase()) ? '' : a);
  return [prefijo(abreviatura(d.categoria)), prefijo(abreviaturaColor(d.colorOro)), nombre, d.variante]
    .map(s => s.trim())
    .filter(Boolean)
    .join(' ')
    .toUpperCase();
}

const MXN = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' });

/** Segundo renglón: "1 PZ x $289.00 (-60%)" (el importe va a la derecha). */
export function renglonCantidad(l: Pick<LineaVendida, 'cantidad' | 'precioEtiqueta' | 'descuentoAplicado' | 'esServicio'>): string {
  const unidad = l.esServicio ? 'SERV' : 'PZ';
  const desc = l.descuentoAplicado > 0 ? ` (-${l.descuentoAplicado}%)` : '';
  return `${l.cantidad} ${unidad} x ${MXN.format(l.precioEtiqueta)}${desc}`;
}

/** Piezas en orden alfabético, por como salen escritas en el ticket. */
export function alfabetico<T extends { categoria?: string; colorOro?: string; nombre: string; variante?: string }>(xs: T[]): T[] {
  const texto = (x: T) => renglonPieza({ categoria: x.categoria ?? '', colorOro: x.colorOro ?? '', nombre: x.nombre, variante: x.variante ?? '' });
  return [...xs].sort((a, b) => texto(a).localeCompare(texto(b), 'es', { numeric: true, sensitivity: 'base' }));
}

const MXN_TICKET = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' });

/** Precio de la pieza antes del descuento manual, con lo que guarda el ticket (precio cambiado, mayoreo o etiqueta). */
export function precioAntesDeDescuento(l: Pick<LineaVendida, 'precioEtiqueta' | 'descuentoAplicado' | 'precioCambiado'>): number {
  if (l.precioCambiado) return l.precioCambiado.precio;
  return l.descuentoAplicado ? precioMayoreo({ precioEtiqueta: l.precioEtiqueta, descuento: l.descuentoAplicado }) : l.precioEtiqueta;
}

/**
 * Renglón del descuento manual en el ticket. Con precio con descuento:
 * "Descuento −$301.00" (diferencia × cantidad). Con porcentaje: "Desc. 10%".
 */
export function textoDescuentoManual(l: Pick<LineaVendida, 'precioEtiqueta' | 'descuentoAplicado' | 'precioCambiado' | 'precioUnitario' | 'cantidad' | 'descuentoManual'>): string {
  const d = l.descuentoManual;
  if (!d) return '';
  if (d.precioFinal != null) {
    const monto = Math.round((precioAntesDeDescuento(l) - l.precioUnitario) * l.cantidad * 100) / 100;
    if (monto > 0) return `Descuento −${MXN_TICKET.format(monto)}`;
  }
  return `Desc. ${d.porcentaje}%`;
}
