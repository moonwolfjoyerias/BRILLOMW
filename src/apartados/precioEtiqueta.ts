// Precio etiqueta de una pieza de apartado, solo para MOSTRARLO al equipo
// (Staff, Encargado y Administración). La pieza guarda su precio de mayoreo
// (lo que se cobra); el precio etiqueta sale del catálogo. No cambia nada de
// dinero: lo que debe y lo que se cobra siguen con su descuento.
import type { Pieza } from './modelo';
import type { Producto } from '../pagina/producto';

export function precioEtiquetaPieza(p: Pick<Pieza, 'total'> & { precioEtiqueta?: unknown }, producto?: Pick<Producto, 'precioEtiqueta'> | null): number {
  const propio = Number(p.precioEtiqueta);
  if (Number.isFinite(propio) && propio > 0) return propio;
  const delCatalogo = Number(producto?.precioEtiqueta);
  if (Number.isFinite(delCatalogo) && delCatalogo > 0) return delCatalogo;
  return Number(p.total) || 0;
}
