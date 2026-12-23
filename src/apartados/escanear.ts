// Nueva ventana de apartado: qué hacer con un código leído (cámara o lector
// de mano). Mismo criterio que la Caja: se limpia con limpiarCodigo y se busca
// con buscarPorCodigo (código del producto, códigos extra y de variante).
import { limpiarCodigo } from '../pagina/codigoProducto';
import { coincidenciasPorCodigo, stockTotal, type CoincidenciaCodigo, type Producto } from '../pagina/producto';
import { tallaFaltante, type TallaFaltante } from '../pagina/codigoTalla';

export type CodigoEscaneado =
  | { tipo: 'encontrado'; producto: Producto; varianteId: string | null }
  | { tipo: 'sin_existencia'; producto: Producto; codigo: string }
  /** El anillo existe pero no tiene la talla del código ("…#8XP"). */
  | { tipo: 'falta_talla'; falta: TallaFaltante<Producto> }
  /** El mismo código está en dos o más productos: se pregunta cuál. */
  | { tipo: 'repetido'; opciones: CoincidenciaCodigo<Producto>[] }
  | { tipo: 'no_encontrado'; codigo: string };

export const TEXTO_SIN_EXISTENCIA = 'Esa pieza no tiene existencia disponible.';
export const TEXTO_NO_ENCONTRADO = 'No se encontró ese código. Búscala por nombre.';

export function resolverCodigoApartado(productos: Producto[], texto: string): CodigoEscaneado {
  const codigo = limpiarCodigo(texto);
  const todas = coincidenciasPorCodigo(productos, codigo);
  if (!todas.length) {
    const falta = tallaFaltante(productos, codigo);
    return falta ? { tipo: 'falta_talla', falta } : { tipo: 'no_encontrado', codigo };
  }
  if (todas.length > 1) return { tipo: 'repetido', opciones: todas };
  return elegidaParaApartado(todas[0], codigo);
}

/** Una coincidencia (la única, o la que se eligió de un código repetido): ¿hay existencia? */
export function elegidaParaApartado(r: CoincidenciaCodigo<Producto>, codigo = ''): CodigoEscaneado {
  const hay = r.varianteId
    ? (r.producto.variantes.find(v => v.id === r.varianteId)?.stock ?? 0) > 0
    : stockTotal(r.producto) > 0;
  return hay ? { tipo: 'encontrado', producto: r.producto, varianteId: r.varianteId } : { tipo: 'sin_existencia', producto: r.producto, codigo };
}

/**
 * Revisión de inventario: mismo lector, pero sin pedir existencia (se cuenta
 * lo que hay físicamente, aunque el sistema diga 0). varianteId null = código
 * del producto con varias variantes (hay que elegir cuál).
 */
export type CodigoConteo =
  | { tipo: 'encontrado'; producto: Producto; varianteId: string | null }
  | { tipo: 'servicio'; producto: Producto }
  | { tipo: 'falta_talla'; falta: TallaFaltante<Producto> }
  | { tipo: 'repetido'; opciones: CoincidenciaCodigo<Producto>[] }
  | { tipo: 'no_encontrado'; codigo: string };

export function resolverCodigoConteo(productos: Producto[], texto: string): CodigoConteo {
  const codigo = limpiarCodigo(texto);
  const todas = codigo ? coincidenciasPorCodigo(productos, codigo) : [];
  if (!todas.length) {
    const falta = codigo ? tallaFaltante(productos, codigo) : null;
    return falta ? { tipo: 'falta_talla', falta } : { tipo: 'no_encontrado', codigo };
  }
  if (todas.length > 1) return { tipo: 'repetido', opciones: todas };
  return elegidaParaConteo(todas[0]);
}

/** Una coincidencia (la única, o la elegida de un código repetido) para contar. */
export function elegidaParaConteo(r: CoincidenciaCodigo<Producto>): CodigoConteo {
  if (r.producto.servicio) return { tipo: 'servicio', producto: r.producto };
  const unica = r.producto.variantes.length === 1 ? r.producto.variantes[0].id : null;
  return { tipo: 'encontrado', producto: r.producto, varianteId: r.varianteId ?? unica };
}
