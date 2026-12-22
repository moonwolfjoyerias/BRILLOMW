// "Publicación del día" (Catálogo): Staff elige piezas DEL catálogo y las
// manda al grupo de WhatsApp de emprendedoras, cada una con su imagen (la
// misma de Compartir, que ya trae el precio) y su link para apartarla en la
// página. Para no repetir, cada publicación se guarda en
// publicacionesGrupo/{id} = { fecha, por, piezas: [productoId] }.
// Todo puro para poder probarlo.
import { stockTotal, type Producto, type VarianteProducto } from '../pagina/producto';
import { linkApartar } from '../piezasNuevas/modelo';

export const COL_PUBLICACIONES = 'publicacionesGrupo';
/** Una pieza publicada en estos días sale marcada en la selección. */
export const DIAS_RECIENTE = 7;
const DIA_MS = 86_400_000;

export interface Publicacion { id: string; fecha: string; por: string; piezas: string[] }

/** ¿Tiene foto? (dentro del producto o aparte, según fotosIds). */
export const tieneFoto = (p: Pick<Producto, 'galeria' | 'fotosIds' | 'imagen'>) =>
  p.galeria.some(f => f.src) || (p.fotosIds?.length ?? 0) > 0 || !!p.imagen;

/** Por qué no se puede elegir (null = sí se puede). Solo visibles en catálogo, con existencia y con foto. */
export function motivoNoElegible(p: Producto): string | null {
  if (!p.mostrarEnCatalogo) return 'Solo tienda';
  if (p.servicio || stockTotal(p) <= 0) return 'Sin existencia';
  if (!tieneFoto(p)) return 'Sin foto';
  return null;
}
export const elegible = (p: Producto) => motivoNoElegible(p) === null;

/** La variante que se publica: la primera con existencia. */
export const varianteParaPublicar = (p: Producto): VarianteProducto | null => p.variantes.find(v => v.stock > 0) ?? null;

/** El link sin "https://" (así se ve en el pie de la foto). */
export const linkCorto = (productoId: string) => linkApartar(productoId).replace(/^https?:\/\//, '');

/**
 * Pie de la foto para WhatsApp. El precio ya va en la imagen; aquí no se repite.
 *   ✨ {Nombre}
 *   {Color} · Talla {talla}
 *   💜 Apártala aquí 👉 mwjoyeriayaccesorios.com/apartar?p={id}
 */
export function textoPublicacion(p: Pick<Producto, 'id' | 'nombre' | 'colorOro'>, v: Pick<VarianteProducto, 'color' | 'talla'> | null): string {
  const color = (v?.color || p.colorOro || '').trim();
  const talla = (v?.talla || '').trim();
  const detalle = [color, talla ? `Talla ${talla}` : ''].filter(Boolean).join(' · ');
  return [`✨ ${p.nombre.trim() || 'Pieza MW'}`, detalle, `💜 Apártala aquí 👉 ${linkCorto(p.id)}`].filter(Boolean).join('\n');
}

/** Cuándo salió por última vez cada pieza en los últimos `dias` días (productoId → fecha ISO). */
export function publicadasRecientes(publicaciones: Publicacion[], ahora = new Date(), dias = DIAS_RECIENTE): Map<string, string> {
  const desde = ahora.getTime() - dias * DIA_MS;
  const m = new Map<string, string>();
  for (const pub of publicaciones) {
    const t = Date.parse(pub.fecha);
    if (!(t >= desde) || t > ahora.getTime() + 60_000) continue;
    for (const id of pub.piezas) if (!m.has(id) || m.get(id)! < pub.fecha) m.set(id, pub.fecha);
  }
  return m;
}

/** "Publicada hoy", "Publicada ayer", "Publicada hace 3 días" (por día de calendario en México). */
export function textoHace(fecha: string, ahora = new Date()): string {
  const dia = (d: Date) => d.toLocaleDateString('en-CA', { timeZone: 'America/Mexico_City' });
  const dias = Math.round((Date.parse(dia(ahora)) - Date.parse(dia(new Date(fecha)))) / DIA_MS);
  if (dias <= 0) return 'Publicada hoy';
  if (dias === 1) return 'Publicada ayer';
  return `Publicada hace ${dias} días`;
}

export const textoBitacora = (n: number) => `Publicación del día: ${n} ${n === 1 ? 'pieza' : 'piezas'}`;

export function nuevaPublicacion(piezas: string[], por: string, ahora = new Date()): Publicacion {
  return { id: `pub-${ahora.getTime()}-${Math.random().toString(36).slice(2, 6)}`, fecha: ahora.toISOString(), por, piezas: [...new Set(piezas)] };
}
