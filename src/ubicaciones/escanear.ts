// Escanear en Vitrinas (cámara o lector de mano): qué pieza y variante quedan
// elegidas. Solo cálculos, para probarlos. No cambia ubicaciones ni existencias.
import { buscarPorCodigo, type Producto } from '../pagina/producto';
import { limpiarCodigo } from '../pagina/codigoProducto';

export const TEXTO_NO_ENCONTRE = 'No encontré ese código';

export type EscaneoVitrina<P> =
  | { tipo: 'no_encontrado' }
  /** Pieza elegida; varianteId '' = hay que elegirla (producto con varias variantes y código del producto). */
  | { tipo: 'elegida'; producto: P; varianteId: string }
  /** La misma pieza que ya estaba elegida: suma 1 a "Piezas". */
  | { tipo: 'sumar'; producto: P; varianteId: string };

/**
 * Lo que pasa al escanear `codigo` en "Agregar a {espacio}". Usa buscarPorCodigo
 * (código de variante, códigos extra y talla). Si el código es de una variante
 * se elige sola; si el producto tiene una sola variante, también. Si ya estaba
 * elegida la misma pieza (y la misma variante, o el código no dice variante),
 * suma 1 para escanear varias iguales seguido.
 */
export function escanearParaAgregar<P extends Pick<Producto, 'id' | 'codigo' | 'codigosExtra' | 'variantes'> & { servicio?: boolean }>(
  productos: P[], codigo: string, actual: { productoId: string; varianteId: string } | null
): EscaneoVitrina<P> {
  const c = buscarPorCodigo(productos.filter(p => !p.servicio), limpiarCodigo(codigo));
  if (!c) return { tipo: 'no_encontrado' };
  const varianteId = c.varianteId ?? (c.producto.variantes.length === 1 ? c.producto.variantes[0].id : '');
  if (actual && actual.productoId === c.producto.id && (actual.varianteId === varianteId || (!c.varianteId && !!actual.varianteId))) {
    return { tipo: 'sumar', producto: c.producto, varianteId: actual.varianteId || varianteId };
  }
  return { tipo: 'elegida', producto: c.producto, varianteId };
}

/** "Piezas" + 1 (si lo escrito no es un número válido, empieza en 2: ya había una). */
export const sumarUna = (cantidad: string) => {
  const n = Number(cantidad);
  return String(Number.isInteger(n) && n >= 1 ? n + 1 : 2);
};
