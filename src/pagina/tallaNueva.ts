// "Otra talla o medida" (Revisión del inventario y Vitrinas → Agregar):
// una talla que el producto todavía no tiene se cuenta/ubica con una variante
// PROVISIONAL ("nueva__8", "nueva__45-cm") y queda como "talla por revisar".
// Solo Administración la resuelve: crear la talla en el catálogo, pasarla a
// una talla que ya existe o descartarla. Staff nunca crea variantes.
import { mismaTalla, normalTalla, variantesConTalla } from './codigoTalla';
import type { Producto } from './producto';

export const PREFIJO_TALLA_NUEVA = 'nueva__';
export const MOTIVO_TALLA_ENCONTRADA = 'Talla encontrada en revisión';
export const LARGO_TALLA = 20;

export interface TallaNueva { texto: string; por: string; en: string }

/** Lo que se escribió, limpio: sin espacios de más, máximo 20 letras ("45 cm", "8"). */
export function limpiarTallaLibre(texto: string): string {
  return normalTalla(String(texto ?? '').replace(/\s+/g, ' ')).slice(0, LARGO_TALLA).trim();
}

/** Id provisional de la talla: el mismo texto (sin importar mayúsculas, acentos ni "Talla") da el mismo id. */
export function idTallaNueva(texto: string): string {
  const slug = limpiarTallaLibre(texto).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9.]+/g, '-').replace(/^-+|-+$/g, '');
  return `${PREFIJO_TALLA_NUEVA}${slug || 'sin-talla'}`;
}

export const esTallaNueva = (varianteId: string | null | undefined) => String(varianteId ?? '').startsWith(PREFIJO_TALLA_NUEVA);

/** Si la talla escrita ya existe en el producto, esa variante (para contar ahí directamente). */
export function varianteConEsaTalla(p: Pick<Producto, 'codigo' | 'variantes'>, texto: string): string | null {
  const t = limpiarTallaLibre(texto);
  if (!t) return null;
  const v = variantesConTalla(p).find(x => mismaTalla(x.talla, t));
  return v?.id ?? null;
}

/** Variante a la que se cuenta lo escrito: la que ya tiene esa talla, o la provisional. */
export function destinoTalla(p: Pick<Producto, 'codigo' | 'variantes'>, texto: string): { varianteId: string; nueva: boolean; talla: string } | null {
  const talla = limpiarTallaLibre(texto);
  if (!talla) return null;
  const existe = varianteConEsaTalla(p, talla);
  return existe ? { varianteId: existe, nueva: false, talla } : { varianteId: idTallaNueva(talla), nueva: true, talla };
}

/**
 * Variantes del producto con la talla nueva agregada (stock = lo contado). Pura.
 * Error si el producto ya tiene esa talla (entonces se usa "Es una talla que ya existe").
 */
export function variantesConTallaNueva(
  p: Pick<Producto, 'codigo' | 'variantes'>, crudas: Record<string, unknown>[], talla: string, stock: number, varianteId: string, codigo = ''
): Record<string, unknown>[] | { error: string } {
  const t = limpiarTallaLibre(talla);
  if (!t) return { error: 'Falta la talla.' };
  if (varianteConEsaTalla(p, t)) return { error: `Ese producto ya tiene la talla ${t}: usa «Es una talla que ya existe».` };
  if (!Number.isInteger(stock) || stock < 0) return { error: 'Revisa la cantidad.' };
  return [...crudas, { id: varianteId, color: '', talla: t, stock, fotoId: null, ...(codigo ? { codigo } : {}) }];
}

/** Confirmación de "Es una talla que ya existe": "Pasar 3 piezas de talla 8 a talla 7 de Anillo Luna". */
export const textoPasarTalla = (n: number, de: string, a: string, producto: string) => `Pasar ${n} ${n === 1 ? 'pieza' : 'piezas'} de talla ${de} a talla ${a} de ${producto}`;
