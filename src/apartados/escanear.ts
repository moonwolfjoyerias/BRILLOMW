// Nueva ventana de apartado: qué hacer con un código leído (cámara o lector
// de mano). Mismo criterio que la Caja: se limpia con limpiarCodigo y se busca
// con buscarPorCodigo (código del producto, códigos extra y de variante).
import { limpiarCodigo } from '../pagina/codigoProducto';
import { buscarPorCodigo, stockTotal, type Producto } from '../pagina/producto';

export type CodigoEscaneado =
  | { tipo: 'encontrado'; producto: Producto; varianteId: string | null }
  | { tipo: 'sin_existencia'; producto: Producto; codigo: string }
  | { tipo: 'no_encontrado'; codigo: string };

export const TEXTO_SIN_EXISTENCIA = 'Esa pieza no tiene existencia disponible.';
export const TEXTO_NO_ENCONTRADO = 'No se encontró ese código. Búscala por nombre.';

export function resolverCodigoApartado(productos: Producto[], texto: string): CodigoEscaneado {
  const codigo = limpiarCodigo(texto);
  const r = buscarPorCodigo(productos, codigo);
  if (!r) return { tipo: 'no_encontrado', codigo };
  const hay = r.varianteId
    ? (r.producto.variantes.find(v => v.id === r.varianteId)?.stock ?? 0) > 0
    : stockTotal(r.producto) > 0;
  return hay ? { tipo: 'encontrado', producto: r.producto, varianteId: r.varianteId } : { tipo: 'sin_existencia', producto: r.producto, codigo };
}
