// Nueva ventana de apartado con VARIAS piezas: la lista que se arma al
// buscar/escanear, y su revisión antes de guardar (puro, para probarlo).
import { etiquetaVariante, type Producto } from '../pagina/producto';
import type { DatosPieza } from './modelo';

export interface RenglonPieza {
  /** Llave del renglón (dos renglones pueden ser la misma variante). */
  clave: string;
  productoId: string;
  varianteId: string;
  /** Texto del precio como se escribió (mayoreo ya aplicado al agregarlo). */
  precio: string;
}

/** Cuántas piezas de esa variante ya están en la lista. */
export const enLista = (lista: Pick<RenglonPieza, 'productoId' | 'varianteId'>[], productoId: string, varianteId: string) =>
  lista.filter(r => r.productoId === productoId && r.varianteId === varianteId).length;

/** null si se puede agregar una más de esa variante; si no, por qué. */
export function puedeAgregar(lista: RenglonPieza[], p: Producto | undefined, varianteId: string): string | null {
  const v = p?.variantes.find(x => x.id === varianteId);
  if (!p || !v) return 'Elige el producto y su variante.';
  const ya = enLista(lista, p.id, varianteId);
  if (ya + 1 > v.stock) return v.stock <= 0
    ? `${p.nombre} · ${etiquetaVariante(v)} no tiene existencia.`
    : `Solo hay ${v.stock} de ${p.nombre} · ${etiquetaVariante(v)} y ya ${ya === 1 ? 'está 1' : `están ${ya}`} en la lista.`;
  return null;
}

/**
 * La lista lista para guardar: cada renglón con existencia, la suma de la
 * misma variante sin pasar de su existencia y precio válido.
 */
export function piezasParaGuardar(lista: RenglonPieza[], productos: Producto[], leerMonto: (t: string) => number | null): { ok: true; piezas: DatosPieza[] } | { ok: false; error: string } {
  if (!lista.length) return { ok: false, error: 'Agrega al menos una pieza a la lista.' };
  const piezas: DatosPieza[] = [];
  const cuenta = new Map<string, number>();
  for (const r of lista) {
    const p = productos.find(x => x.id === r.productoId);
    const v = p?.variantes.find(x => x.id === r.varianteId);
    if (!p || !v) return { ok: false, error: 'Una pieza de la lista ya no existe en el catálogo. Quítala.' };
    const k = `${p.id}|${v.id}`;
    const n = (cuenta.get(k) ?? 0) + 1;
    cuenta.set(k, n);
    if (n > v.stock) return { ok: false, error: `Solo hay ${v.stock} de ${p.nombre} · ${etiquetaVariante(v)} y la lista tiene ${lista.filter(x => x.productoId === p.id && x.varianteId === v.id).length}.` };
    const total = leerMonto(r.precio);
    if (total === null || total <= 0) return { ok: false, error: `Escribe un precio válido para ${p.nombre}.` };
    piezas.push({ productoId: p.id, varianteId: v.id, producto: p.nombre, variante: etiquetaVariante(v), colorOro: p.colorOro || '', material: p.material || null, total });
  }
  return { ok: true, piezas };
}

export const totalLista = (lista: RenglonPieza[], leerMonto: (t: string) => number | null) =>
  Math.round(lista.reduce((s, r) => s + (leerMonto(r.precio) ?? 0), 0) * 100) / 100;
