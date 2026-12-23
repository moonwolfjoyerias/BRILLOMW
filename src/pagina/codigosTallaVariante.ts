// Inventario → "Pasar códigos de talla a su variante" (solo Admin).
//
// Al juntar tallas antes, el código viejo de cada anillo ("ANIX001258088#8XP")
// quedó en los códigos extra del producto y no en su variante. Esto propone
// ponerlo en el código de la variante de esa talla (vista previa) y solo al
// confirmar lo escribe. No toca existencias, precios ni ventas.
//
// Solo se pasa a variantes SIN código propio: si la variante ya tiene uno
// (del mismo anillo), se deja como está y el código extra se sigue leyendo
// igual (buscarPorCodigo lo resuelve a esa talla).
import { leerCodigoTalla, variantesConTalla, varianteDeTalla, baseDeCodigo } from './codigoTalla';
import { etiquetaVariante, type Producto } from './producto';

export interface CodigoPorPasar {
  productoId: string;
  nombre: string;
  varianteId: string;
  talla: string;
  codigo: string;
}

const limpio = (c: string) => c.trim().toUpperCase();

export function planCodigosTalla(productos: Pick<Producto, 'id' | 'nombre' | 'codigo' | 'codigosExtra' | 'variantes' | 'servicio'>[]): CodigoPorPasar[] {
  const out: CodigoPorPasar[] = [];
  for (const p of productos) {
    if (p.servicio || !p.codigosExtra?.length) continue;
    const base = baseDeCodigo(p.codigo);
    const usadas = new Set<string>();
    for (const extra of p.codigosExtra) {
      const t = leerCodigoTalla(extra);
      if (!t || t.base !== base) continue;
      const v = varianteDeTalla(variantesConTalla(p), t);
      // Solo variantes de verdad con talla (no la "única" de un producto de una talla).
      const real = v ? p.variantes.find(x => x.id === v.id) : undefined;
      if (!real || !real.talla.trim() || (real.codigo ?? '').trim() || usadas.has(real.id)) continue;
      usadas.add(real.id);
      out.push({ productoId: p.id, nombre: p.nombre, varianteId: real.id, talla: etiquetaVariante(real), codigo: limpio(extra) });
    }
  }
  return out;
}

/** Variantes y códigos extra con los códigos pasados (sobre los datos crudos; existencia igual). */
export function aplicarCodigosTalla(
  crudas: Record<string, unknown>[],
  codigosExtra: string[],
  pasar: Pick<CodigoPorPasar, 'varianteId' | 'codigo'>[]
): { variantes: Record<string, unknown>[]; codigosExtra: string[]; pasados: number } {
  let pasados = 0;
  const hechos = new Set<string>();
  const variantes = crudas.map(v => {
    const c = pasar.find(x => x.varianteId === v.id);
    if (!c || String(v.codigo ?? '').trim()) return v;
    pasados++;
    hechos.add(limpio(c.codigo));
    return { ...v, codigo: c.codigo };
  });
  return { variantes, codigosExtra: codigosExtra.filter(x => !hechos.has(limpio(x))), pasados };
}
