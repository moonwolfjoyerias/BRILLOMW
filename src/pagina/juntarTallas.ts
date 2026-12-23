// Inventario → "Juntar tallas" (con los botones del índice del catálogo): anillos que ya están
// separados (un producto por talla, con códigos "ANIX…#7XP", "ANIX…#8XP")
// se juntan en UN producto con una variante por talla. Todo puro para poder
// probarlo; la escritura está en pagina/tallas.ts (juntarTallas).
//
// - Se queda el producto con más fotos (empate: el más antiguo).
// - Cada talla pasa como variante con su existencia y su código completo; si
//   dos productos traen la misma talla (y color), se suman. El código viejo de
//   cada anillo ("…#8XP") queda en el código de su variante.
// - El que se queda toma el código base (sin "#talla"); los códigos extra de
//   los que se van pasan a sus códigos extra (las etiquetas viejas se siguen
//   leyendo).
// - La existencia total no cambia.
import { leerCodigoTalla, mismaTalla, normalTalla, nombreSinTalla, productosDelAnillo, variantesConTalla } from './codigoTalla';
import { marcaAlta, stockTotal, type Producto, type VarianteProducto } from './producto';

export interface GrupoTallas<P extends Producto = Producto> {
  base: string;
  productos: P[];
}

/** Cuántas fotos tiene (dentro del producto o aparte, según fotosIds). */
export const fotosDe = (p: Pick<Producto, 'galeria' | 'fotosIds'>) => Math.max(p.galeria.filter(f => f.src).length, p.fotosIds?.length ?? 0);

/** Grupos de 2 o más productos del mismo anillo (misma base), por base. */
export function gruposTallas<P extends Producto>(productos: P[]): GrupoTallas<P>[] {
  const bases = new Set<string>();
  for (const p of productos) {
    for (const c of [p.codigo, ...p.variantes.map(v => v.codigo ?? '')]) {
      const t = leerCodigoTalla(c ?? '');
      if (t) bases.add(t.base);
    }
  }
  const grupos: GrupoTallas<P>[] = [];
  const usados = new Set<string>();
  for (const base of [...bases].sort()) {
    const ps = productosDelAnillo(productos, base).filter(p => !p.servicio);
    if (ps.length < 2) continue;
    const llave = ps.map(p => p.id).sort().join('|');
    if (usados.has(llave)) continue;
    usados.add(llave);
    // En orden de talla (los que no la traen en el código, al final).
    const t = (p: P) => Number(leerCodigoTalla(p.codigo)?.talla ?? Infinity);
    grupos.push({ base, productos: [...ps].sort((a, b) => t(a) - t(b)) });
  }
  return grupos;
}

/** El que se propone conservar: más fotos; empate, el más antiguo. */
export function quedaTallas<P extends Producto>(ps: P[]): P {
  return [...ps].sort((a, b) => fotosDe(b) - fotosDe(a) || marcaAlta(a) - marcaAlta(b) || a.id.localeCompare(b.id))[0];
}

export interface TallaJunta {
  variante: VarianteProducto;
  /** De qué productos sale su existencia (id → piezas). */
  de: { productoId: string; varianteId: string; stock: number }[];
}

export interface PlanJuntar<P extends Producto = Producto> {
  base: string;
  queda: P;
  salen: P[];
  /** Variantes finales del que se queda, en orden de talla. */
  tallas: TallaJunta[];
  nombre: string;
  codigosExtra: string[];
  /** Fotos con que queda; `fotosPasan` = las de otro, si el que se queda no tiene. */
  fotos: number;
  fotosPasanDe: P | null;
  total: number;
}

const clave = (s: string) => s.trim().toUpperCase();
const ordenTalla = (a: string, b: string) => {
  const x = Number(normalTalla(a)), y = Number(normalTalla(b));
  if (Number.isFinite(x) && Number.isFinite(y)) return x - y;
  return a.localeCompare(b);
};

/**
 * Cómo quedaría el grupo junto. `nuevoId` da ids para variantes cuyo id ya
 * usa otra (por ejemplo dos "v-legado").
 */
export function planJuntar<P extends Producto>(grupo: GrupoTallas<P>, quedaId: string | null, nuevoId: () => string): PlanJuntar<P> {
  const queda = grupo.productos.find(p => p.id === quedaId) ?? quedaTallas(grupo.productos);
  const salen = grupo.productos.filter(p => p.id !== queda.id);
  const tallas: TallaJunta[] = [];
  const ids = new Set<string>();
  for (const p of [queda, ...salen]) {
    const esQueda = p.id === queda.id;
    for (const v of variantesConTalla(p)) {
      const igual = tallas.find(t => clave(t.variante.color) === clave(v.color) && (mismaTalla(t.variante.talla, v.talla) || (!t.variante.talla.trim() && !v.talla.trim())));
      if (igual) {
        igual.variante.stock += v.stock;
        if (!igual.variante.codigo && v.codigo) igual.variante.codigo = v.codigo;
        igual.de.push({ productoId: p.id, varianteId: v.id, stock: v.stock });
        continue;
      }
      const id = ids.has(v.id) ? nuevoId() : v.id;
      ids.add(id);
      tallas.push({
        variante: { ...v, id, talla: normalTalla(v.talla), fotoId: esQueda ? v.fotoId : null },
        de: [{ productoId: p.id, varianteId: v.id, stock: v.stock }]
      });
    }
  }
  tallas.sort((a, b) => ordenTalla(a.variante.talla, b.variante.talla) || a.variante.color.localeCompare(b.variante.color));
  // El código viejo de cada anillo ("ANIX…#8XP") va en el código de SU variante
  // (la de su talla), para que al escanear la etiqueta vieja se tome esa talla
  // directo. Si esa variante traía otro código, ese pasa a los códigos extra.
  const desplazados: string[] = [];
  const puestos = new Set<string>();
  for (const p of [queda, ...salen]) {
    const t = leerCodigoTalla(p.codigo);
    if (!t) continue;
    const destino = tallas.find(x => x.de.some(d => d.productoId === p.id) && mismaTalla(x.variante.talla, t.talla));
    if (!destino || puestos.has(destino.variante.id)) continue;
    puestos.add(destino.variante.id);
    const antes = destino.variante.codigo?.trim() ?? '';
    if (antes && clave(antes) !== clave(t.codigo)) desplazados.push(antes);
    destino.variante.codigo = t.codigo;
  }
  const codigoVariante = new Set(tallas.map(t => clave(t.variante.codigo ?? '')).filter(Boolean));
  const codigosExtra = [...new Set([...queda.codigosExtra, ...salen.flatMap(p => p.codigosExtra), ...salen.map(p => p.codigo), ...desplazados]
    .map(c => c.trim()).filter(c => c && clave(c) !== grupo.base && !codigoVariante.has(clave(c))))];
  const fotos = fotosDe(queda);
  const fotosPasanDe = fotos ? null : salen.find(p => fotosDe(p) > 0) ?? null;
  // Solo se le quita al nombre su propia talla ("… #7" → "…"); lo demás se queda como está.
  const tallaQueda = leerCodigoTalla(queda.codigo)?.talla;
  const nombre = tallaQueda ? nombreSinTalla([queda.nombre], [tallaQueda]) : queda.nombre;
  return {
    base: grupo.base, queda, salen, tallas, nombre, codigosExtra,
    fotos: fotos || (fotosPasanDe ? fotosDe(fotosPasanDe) : 0), fotosPasanDe,
    total: grupo.productos.reduce((s, p) => s + stockTotal(p), 0)
  };
}

/** Campos que cambian en el que se queda. */
export function cambiosQueda(plan: PlanJuntar): Record<string, unknown> {
  const variantes = plan.tallas.map(t => t.variante);
  return {
    codigo: plan.base,
    codigosExtra: plan.codigosExtra,
    variantes,
    disponible: variantes.some(v => v.stock > 0),
    ...(plan.nombre !== plan.queda.nombre ? { nombre: plan.nombre } : {}),
    ...(plan.queda.nombreNoem && leerCodigoTalla(plan.queda.codigo) ? { nombreNoem: nombreSinTalla([plan.queda.nombreNoem], [leerCodigoTalla(plan.queda.codigo)!.talla]) } : {})
  };
}
