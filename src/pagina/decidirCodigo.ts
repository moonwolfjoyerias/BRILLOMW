// Qué hacer con un código leído en el campo "código de la pieza" (CampoPieza:
// entrada de mercancía en Stock, reemplazo en Apartados, cambio físico y
// garantías). Puro, para probarlo:
//  - código de una variante (o código viejo con talla) → esa variante, directo;
//  - código del producto con una sola variante → esa, directo;
//  - código del producto con varias variantes → se pregunta cuál;
//  - el mismo código en dos o más productos → se pregunta qué producto.
import { coincidenciasPorCodigo, etiquetaVariante, type CoincidenciaCodigo, type Producto } from './producto';

export type DecisionCodigo =
  | { tipo: 'directo'; producto: Producto; varianteId: string }
  | { tipo: 'elegir_variante'; producto: Producto }
  | { tipo: 'repetido'; opciones: CoincidenciaCodigo<Producto>[] }
  | { tipo: 'sin_existencia'; mensaje: string }
  | { tipo: 'no_encontrado' };

export interface OpcionesDecidir {
  soloConExistencias?: boolean;
  /** Se puede escribir otra talla/medida/color: con una sola variante que tiene talla o color, se pregunta igual. */
  conOtra?: boolean;
}

/** Una coincidencia ya elegida (la única, o la que se escogió de un código repetido). */
export function decidirCoincidencia(c: CoincidenciaCodigo<Producto>, o: OpcionesDecidir = {}): DecisionCodigo {
  const p = c.producto;
  const exacta = c.varianteId ? p.variantes.find(v => v.id === c.varianteId) : undefined;
  if (exacta) {
    if (o.soloConExistencias && exacta.stock <= 0) return { tipo: 'sin_existencia', mensaje: `${p.nombre} · ${etiquetaVariante(exacta)} ya no tiene existencias.` };
    return { tipo: 'directo', producto: p, varianteId: exacta.id };
  }
  const vs = p.variantes.filter(v => !o.soloConExistencias || v.stock > 0);
  if (!vs.length) return { tipo: 'sin_existencia', mensaje: 'Ese producto ya no tiene existencias.' };
  if (vs.length === 1 && (!o.conOtra || (!vs[0].talla && !vs[0].color))) return { tipo: 'directo', producto: p, varianteId: vs[0].id };
  return { tipo: 'elegir_variante', producto: p };
}

export function decidirCodigo(productos: Producto[], codigo: string, o: OpcionesDecidir = {}): DecisionCodigo {
  const todas = coincidenciasPorCodigo(productos, codigo);
  if (!todas.length) return { tipo: 'no_encontrado' };
  if (todas.length > 1) return { tipo: 'repetido', opciones: todas };
  return decidirCoincidencia(todas[0], o);
}
