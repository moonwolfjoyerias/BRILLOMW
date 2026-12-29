// "Buscar en la cuenta": filtra lo que SE VE en "Lo que lleva". Los totales,
// el cobro y el ticket siguen con todas las piezas (no usan este filtro).

/** Desde cuántas piezas sale el buscador. */
export const PIEZAS_PARA_BUSCAR = 5;

const normal = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();

/** Líneas que coinciden con el texto (nombre, código o variante; sin acentos ni mayúsculas). Todas las palabras deben estar. */
export function filtrarCuenta<T extends { descripcion: string; nombre: string; codigo?: string; variante?: string }>(lineas: T[], q: string): T[] {
  const palabras = normal(q).split(/\s+/).filter(Boolean);
  if (!palabras.length) return lineas;
  return lineas.filter(l => {
    const h = normal(`${l.descripcion} ${l.nombre} ${l.codigo ?? ''} ${l.variante ?? ''}`);
    return palabras.every(w => h.includes(w));
  });
}
