// Búsqueda por foto: lo que no depende del modelo ni de Firebase.
//
// - Una "huella" es el vector que el modelo de imágenes saca de una foto
//   (DINOv2 small, 384 números). Se guarda normalizado y cuantizado a 8 bits
//   (Int8, en base64) para que pese poco: ~512 caracteres por pieza.
// - Se compara con similitud coseno (la escala de la cuantización no importa).
// - Cada huella guarda también categoría, subcategoría, color y material de la
//   pieza, para filtrar sin leer los productos.

/** Modelo de huellas (transformers.js, corre en el aparato). */
export const MODELO_ID = 'Xenova/dinov2-small';
/** Si cambia el modelo o la forma de sacar la huella, se cambia esto y se regeneran todas. */
export const MODELO_VERSION = 'dinov2-small-q8-cls-v1';
/** Por debajo de esto no se considera "parecida" (medido con el modelo real: la pieza correcta sale arriba de 0.8; ruido, degradados u objetos oscuros, por debajo de 0.5). Se puede ajustar con fotos reales. */
export const UMBRAL_PARECIDA = 0.52;
export const RESULTADOS = 12;

export interface MetaPieza {
  categoria: string;
  subcategoria: string;
  colorOro: string;
  /** Colores de sus variantes (y el del producto), para el filtro de color. */
  colores: string[];
  material: string;
}

export interface EntradaHuella extends MetaPieza {
  productoId: string;
  fotoId: string;
  /** Int8 normalizado, en base64. */
  huella: string;
  version: string;
  en: string;
}

export interface FiltrosFoto {
  /** Valor de enCategoriaFiltro: "Anillos", "Dijes" o "Dijes:cruces". */
  categoria: string;
  colorOro: string;
  /** "oro-laminado" o "acero-inoxidable". */
  material: string;
}

export const SIN_FILTROS: FiltrosFoto = { categoria: '', colorOro: '', material: '' };
export const hayFiltros = (f: FiltrosFoto) => !!(f.categoria || f.colorOro || f.material);

/** Material del producto sin variantes de escritura ("oro_laminado" → "oro-laminado"). */
export const normalizarMaterial = (m: string) => String(m ?? '').trim().toLowerCase().replace(/[_\s]+/g, '-');

/** Lo que se guarda de la pieza junto a su huella. */
export function metaDeProducto(p: { categoria?: string; subcategoria?: string; colorOro?: string; material?: string; variantes?: readonly unknown[] }): MetaPieza {
  const colores = [...new Set([p.colorOro ?? '', ...(p.variantes ?? []).map(v => String((v as { colorOro?: unknown })?.colorOro ?? ''))].map(c => c.trim()).filter(Boolean))];
  return {
    categoria: p.categoria ?? '',
    subcategoria: p.categoria === 'Dijes' ? p.subcategoria ?? '' : '',
    colorOro: p.colorOro ?? '',
    colores,
    material: normalizarMaterial(p.material ?? '')
  };
}

const subDije = (m: Pick<MetaPieza, 'categoria' | 'subcategoria'>) =>
  m.categoria !== 'Dijes' ? '' : m.subcategoria === 'religiosos' || m.subcategoria === 'cruces' ? m.subcategoria : 'otros';

/** ¿La pieza cumple los filtros? (sin filtros, todas). */
export function cumpleFiltros(m: MetaPieza, f: FiltrosFoto): boolean {
  if (f.categoria) {
    const [cat, sub] = f.categoria.split(':');
    if (m.categoria !== cat) return false;
    if (sub && subDije(m) !== sub) return false;
  }
  if (f.colorOro && !(m.colores ?? [m.colorOro]).concat(m.colorOro).includes(f.colorOro)) return false;
  if (f.material && normalizarMaterial(m.material) !== f.material) return false;
  return true;
}

// ------------------------------------------------------------ vectores

export function normalizar(v: ArrayLike<number>): Float32Array {
  let s = 0;
  for (let i = 0; i < v.length; i++) s += v[i] * v[i];
  const n = Math.sqrt(s) || 1;
  const out = new Float32Array(v.length);
  for (let i = 0; i < v.length; i++) out[i] = v[i] / n;
  return out;
}

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
function bytesABase64(b: Uint8Array): string {
  let s = '';
  for (let i = 0; i < b.length; i += 3) {
    const n = (b[i] << 16) | ((b[i + 1] ?? 0) << 8) | (b[i + 2] ?? 0);
    s += B64[(n >> 18) & 63] + B64[(n >> 12) & 63] + (i + 1 < b.length ? B64[(n >> 6) & 63] : '=') + (i + 2 < b.length ? B64[n & 63] : '=');
  }
  return s;
}
function base64ABytes(s: string): Uint8Array {
  const limpio = s.replace(/=+$/, '');
  const out = new Uint8Array(Math.floor((limpio.length * 3) / 4));
  let j = 0;
  for (let i = 0; i < limpio.length; i += 4) {
    const n = (B64.indexOf(limpio[i]) << 18) | (B64.indexOf(limpio[i + 1]) << 12) | ((B64.indexOf(limpio[i + 2] ?? 'A') & 63) << 6) | (B64.indexOf(limpio[i + 3] ?? 'A') & 63);
    if (j < out.length) out[j++] = (n >> 16) & 255;
    if (j < out.length) out[j++] = (n >> 8) & 255;
    if (j < out.length) out[j++] = n & 255;
  }
  return out;
}

/** Vector → Int8 (escala por el valor más grande) → base64. */
export function cuantizar(v: ArrayLike<number>): string {
  let max = 0;
  for (let i = 0; i < v.length; i++) max = Math.max(max, Math.abs(v[i]));
  const q = new Int8Array(v.length);
  for (let i = 0; i < v.length; i++) q[i] = max ? Math.round((v[i] / max) * 127) : 0;
  return bytesABase64(new Uint8Array(q.buffer));
}

/** base64 → vector normalizado. */
export function descuantizar(s: string): Float32Array {
  const b = base64ABytes(s);
  return normalizar(new Int8Array(b.buffer, b.byteOffset, b.length));
}

export function coseno(a: Float32Array, b: Float32Array): number {
  let s = 0;
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) s += a[i] * b[i];
  return s;
}

// ------------------------------------------------------------ índice en memoria

export interface PiezaIndice { productoId: string; fotoId: string; meta: MetaPieza; vector: Float32Array }
export interface Parecida { productoId: string; fotoId: string; similitud: number }

export function armarIndice(entradas: EntradaHuella[], version = MODELO_VERSION): PiezaIndice[] {
  return entradas
    .filter(e => e && e.version === version && typeof e.huella === 'string' && e.huella)
    .map(e => ({ productoId: e.productoId, fotoId: e.fotoId, meta: e, vector: descuantizar(e.huella) }));
}

export type ResultadoBusqueda =
  | { tipo: 'ok'; parecidas: Parecida[] }
  | { tipo: 'nada-parecido' }
  | { tipo: 'sin-piezas-filtro' }
  | { tipo: 'sin-huellas' };

/** Las `n` más parecidas entre las que cumplen los filtros. */
export function buscarParecidas(consulta: Float32Array, indice: PiezaIndice[], filtros: FiltrosFoto = SIN_FILTROS, n = RESULTADOS, umbral = UMBRAL_PARECIDA): ResultadoBusqueda {
  if (!indice.length) return { tipo: 'sin-huellas' };
  const candidatas = hayFiltros(filtros) ? indice.filter(p => cumpleFiltros(p.meta, filtros)) : indice;
  if (!candidatas.length) return { tipo: 'sin-piezas-filtro' };
  const q = normalizar(consulta);
  const parecidas = candidatas
    .map(p => ({ productoId: p.productoId, fotoId: p.fotoId, similitud: coseno(q, p.vector) }))
    .filter(p => p.similitud >= umbral)
    .sort((a, b) => b.similitud - a.similitud)
    .slice(0, n);
  return parecidas.length ? { tipo: 'ok', parecidas } : { tipo: 'nada-parecido' };
}

// ------------------------------------------------------------ partes en Firestore

export const COL_HUELLAS = 'huellasCatalogo';
/** Partes fijas: con ~650 bytes por pieza, 8 partes caben ~11,000 piezas antes de 900 KB por parte. */
export const PARTES_HUELLAS = 8;
export const MAX_BYTES_PARTE = 900_000;

/** Misma cuenta que el resumen del catálogo (parteResumen), con 8 partes. */
export function parteHuella(productoId: string, partes = PARTES_HUELLAS): string {
  let hash = 0;
  for (let i = 0; i < productoId.length; i++) hash = (hash * 31 + productoId.charCodeAt(i)) >>> 0;
  return 'p' + (hash % partes);
}

/** ¿Hay que (re)generar su huella? Sin huella, de otra versión o de otra foto. */
export function faltaHuella(e: EntradaHuella | undefined, fotoId: string, version = MODELO_VERSION): boolean {
  return !e || e.version !== version || e.fotoId !== fotoId;
}
