// Lista de deseos: qué tan parecida es una solicitud a una pieza. BRILLO
// solo SUGIERE: el orden y las etiquetas ayudan a Staff, pero nada se marca
// solo (se confirma con cambiarEstado, como siempre).
//
// Huella del deseo (huellasDeseos/{deseoId}__{piezaId}):
// - Con foto (listaDeseosFotos): la huella de imagen del mismo modelo que
//   "Buscar por foto" (DINOv2, ver busquedaFoto/modelo.ts), así se compara
//   directo con las huellas del catálogo.
// - Sin foto: DINOv2 no tiene versión de texto, así que se usan las
//   palabras de la descripción (sin acentos, singular = plural) y se
//   comparan con el nombre, la categoría, el color y la descripción de la pieza.
// Todo puro para poder probarlo.
import { MODELO_VERSION, UMBRAL_PARECIDA, coseno, descuantizar, type EntradaHuella } from '../busquedaFoto/modelo';
import type { PiezaDeseo, SolicitudDeseo } from './modelo';

export const COL_HUELLAS_DESEOS = 'huellasDeseos';
export const COL_FOTOS_DESEOS = 'listaDeseosFotos';
export const VERSION_PALABRAS = 'palabras-v1';
/** Por foto: desde aquí es "Muy parecida" (debajo de UMBRAL_PARECIDA no se marca). */
export const UMBRAL_MUY_PARECIDA_FOTO = 0.75;
/** Por palabras: parte de las palabras del deseo que tiene la pieza. */
export const UMBRAL_PARECIDA_TEXTO = 0.34;
export const UMBRAL_MUY_PARECIDA_TEXTO = 0.67;
export const PARECIDAS_POR_DESEO = 8;

export type HuellaDeseo =
  | { deseoId: string; piezaId: string; tipo: 'foto'; fotoId: string; huella: string; version: string; en: string }
  | { deseoId: string; piezaId: string; tipo: 'texto'; palabras: string[]; version: string; en: string };

export const idHuellaDeseo = (deseoId: string, piezaId: string) => `${deseoId}__${piezaId}`;

const VACIAS = new Set(['de', 'del', 'la', 'el', 'los', 'las', 'un', 'una', 'unos', 'unas', 'con', 'sin', 'y', 'o', 'en', 'para', 'por', 'que', 'mas', 'muy', 'tipo', 'como', 'algo', 'pieza', 'quiero', 'busco', 'me', 'mi', 'al', 'a', 'cantidad']);

/** Raíz simple: "collares" = "collar", "aretes" = "arete", "luces" = "luz". */
function raiz(w: string): string {
  if (w.length > 4 && /[nlrdz]es$/.test(w)) return w.slice(0, -2);
  if (w.length > 4 && /ces$/.test(w)) return w.slice(0, -3) + 'z';
  if (w.length > 3 && w.endsWith('s')) return w.slice(0, -1);
  return w;
}

/** Palabras que cuentan (mismo criterio que la página, js/deseos-fotos.js). */
export function palabras(texto: string): string[] {
  return [...new Set(String(texto ?? '')
    .toLowerCase()
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .split(/[^a-z0-9ñ]+/)
    .filter(w => w.length >= 3 && !VACIAS.has(w))
    .map(raiz))];
}

/** Texto de la pieza del deseo que se compara. */
export const textoPieza = (p: Pick<PiezaDeseo, 'producto' | 'variante' | 'observaciones'>) => [p.producto, p.variante, p.observaciones].filter(Boolean).join(' ');

export const fotoIdDe = (p: PiezaDeseo): string => (typeof (p as { fotoId?: unknown }).fotoId === 'string' ? String((p as { fotoId?: string }).fotoId) : '');

/** ¿Hay que (re)sacar la huella de esta pieza? */
export function faltaHuellaDeseo(p: PiezaDeseo, actual: HuellaDeseo | undefined): boolean {
  const fotoId = fotoIdDe(p);
  if (fotoId) return !actual || actual.tipo !== 'foto' || actual.fotoId !== fotoId || actual.version !== MODELO_VERSION;
  if (!actual || actual.tipo !== 'texto' || actual.version !== VERSION_PALABRAS) return true;
  return actual.palabras.join(' ') !== palabras(textoPieza(p)).join(' ');
}

export function huellaDeTexto(deseoId: string, p: PiezaDeseo, ahora = new Date()): HuellaDeseo {
  return { deseoId, piezaId: p.id, tipo: 'texto', palabras: palabras(textoPieza(p)), version: VERSION_PALABRAS, en: ahora.toISOString() };
}

export function huellaDeFoto(deseoId: string, p: PiezaDeseo, huella: string, ahora = new Date()): HuellaDeseo {
  return { deseoId, piezaId: p.id, tipo: 'foto', fotoId: fotoIdDe(p), huella, version: MODELO_VERSION, en: ahora.toISOString() };
}

/** Lo que se sabe de una pieza del catálogo para compararla. */
export interface PiezaComparable {
  id: string;
  /** Nombre, NOEM, categoría, color, material y descripción. */
  texto: string;
  /** Huella de su foto (huellasCatalogo), si tiene. */
  huella?: string | null;
}

export const textoProducto = (p: { nombre?: string; nombreNoem?: string; categoria?: string; subcategoria?: string; colorOro?: string; material?: string; descripcion?: string; variantes?: readonly { color?: string }[] }) =>
  [p.nombre, p.nombreNoem, p.categoria, p.subcategoria, p.colorOro, p.material, p.descripcion, ...(p.variantes ?? []).map(v => v.color)].filter(Boolean).join(' ');

/** Parte de las palabras del deseo que tiene la pieza (0–1). */
export function parecidoTexto(palabrasDeseo: string[], textoDePieza: string): number {
  if (!palabrasDeseo.length) return 0;
  const tiene = new Set(palabras(textoDePieza));
  return palabrasDeseo.filter(w => tiene.has(w)).length / palabrasDeseo.length;
}

export type Etiqueta = 'Muy parecida' | 'Parecida' | null;

export interface Parecido { similitud: number; etiqueta: Etiqueta; por: 'foto' | 'texto' }

const etiquetaFoto = (s: number): Etiqueta => (s >= UMBRAL_MUY_PARECIDA_FOTO ? 'Muy parecida' : s >= UMBRAL_PARECIDA ? 'Parecida' : null);
const etiquetaTexto = (s: number): Etiqueta => (s >= UMBRAL_MUY_PARECIDA_TEXTO ? 'Muy parecida' : s >= UMBRAL_PARECIDA_TEXTO ? 'Parecida' : null);

/**
 * Qué tan parecida es la huella del deseo a la pieza. Foto contra foto si los
 * dos tienen; si no, por palabras (el deseo con foto también trae texto).
 */
export function parecido(h: HuellaDeseo | undefined, textoDeseo: string, pieza: PiezaComparable): Parecido {
  if (h?.tipo === 'foto' && h.version === MODELO_VERSION && pieza.huella) {
    const s = coseno(descuantizar(h.huella), descuantizar(pieza.huella));
    return { similitud: s, etiqueta: etiquetaFoto(s), por: 'foto' };
  }
  const ps = h?.tipo === 'texto' ? h.palabras : palabras(textoDeseo);
  const s = parecidoTexto(ps, pieza.texto);
  return { similitud: s, etiqueta: etiquetaTexto(s), por: 'texto' };
}

/**
 * Rango para ordenar juntas fotos y palabras: primero la etiqueta; con la
 * misma etiqueta, la foto antes que las palabras; luego la similitud.
 */
const rango = (p: Parecido) => (p.etiqueta === 'Muy parecida' ? 4 : p.etiqueta === 'Parecida' ? 2 : 0) + (p.etiqueta && p.por === 'foto' ? 1 : 0) + p.similitud / 10;

export interface SolicitudOrdenada {
  solicitud: SolicitudDeseo;
  parecido: Parecido;
  /** La pieza del deseo que más se parece (para enseñar su foto). */
  pieza: PiezaDeseo;
}

/**
 * "¿Alguien pedía algo como esto?": las solicitudes de la más parecida a
 * la menos. Una solicitud vale lo que su pieza más parecida.
 */
export function ordenarSolicitudes(solicitudes: SolicitudDeseo[], huellas: Map<string, HuellaDeseo>, producto: PiezaComparable): SolicitudOrdenada[] {
  return solicitudes
    .map((s, i) => {
      let mejor: { parecido: Parecido; pieza: PiezaDeseo } | null = null;
      for (const p of s.piezas) {
        const r = parecido(huellas.get(idHuellaDeseo(s.id, p.id)), textoPieza(p), producto);
        if (!mejor || rango(r) > rango(mejor.parecido)) mejor = { parecido: r, pieza: p };
      }
      return { solicitud: s, parecido: mejor?.parecido ?? { similitud: 0, etiqueta: null as Etiqueta, por: 'texto' as const }, pieza: mejor?.pieza ?? s.piezas[0], i };
    })
    .sort((a, b) => rango(b.parecido) - rango(a.parecido) || a.i - b.i)
    .map(({ i: _i, ...r }) => r);
}

/**
 * "Buscar parecidas que ya tenemos": las `n` piezas con existencia más
 * parecidas a la pieza del deseo (solo las que tienen algo en común).
 */
export function parecidasADeseo<P extends PiezaComparable>(h: HuellaDeseo | undefined, textoDeseo: string, piezas: P[], n = PARECIDAS_POR_DESEO): (P & { parecido: Parecido })[] {
  return piezas
    .map(p => ({ ...p, parecido: parecido(h, textoDeseo, p) }))
    .filter(p => (p.parecido.por === 'foto' ? p.parecido.similitud >= UMBRAL_PARECIDA : p.parecido.similitud > 0))
    .sort((a, b) => rango(b.parecido) - rango(a.parecido))
    .slice(0, n);
}

/** Huella de foto de cada producto (versión actual), por id. */
export function huellasPorProducto(entradas: Map<string, EntradaHuella>): Map<string, string> {
  const m = new Map<string, string>();
  entradas.forEach((e, id) => { if (e.version === MODELO_VERSION && e.huella) m.set(id, e.huella); });
  return m;
}
