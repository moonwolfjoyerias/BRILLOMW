// Imagen de una pieza para mandar por WhatsApp (Catálogo → Compartir por
// WhatsApp y Publicación del día). La reenvían las emprendedoras a sus
// clientas: tiene que verse como pieza de catálogo de joyería. SIEMPRE
// cuadrada, 1080 x 1080 (la vista previa de WhatsApp no la recorta):
// - Foto a sangre (1080 x 790): llena todo el ancho, centrada. Si la foto es
//   muy horizontal o vertical, solo se recorta un poco de fondo y lo demás
//   se llena con el color de su orilla (la pieza nunca se corta). Isotipo MW
//   chico arriba a la derecha, con sombra suave.
// - Franja morada (290) con línea dorada de 2 px: nombre PÚBLICO (Poppins
//   SemiBold 40, hasta 2 renglones), color de oro / talla como etiqueta lila
//   y el PRECIO a la derecha (Cinzel Bold 72, "$1,019"). Sin código.
// - Nada queda a menos de 60 px de las orillas.
// Se arma en el navegador; no se sube ni se guarda nada.
// La página tiene su propia imagen en js/compartir-pieza.js (formato anterior).
import type { Firestore } from '../datos/firestore';
import { leerGaleriaServidor } from '../pagina/galeriaAparte';
import type { Producto, VarianteProducto } from '../pagina/producto';

/** Medidas de la imagen (px). */
export const LADO = 1080;
export const ALTO_FOTO = 790;
/** Nada (texto, etiqueta, precio, isotipo) a menos de esto de las orillas. */
export const ORILLA = 60;
/** Márgenes de la franja: 72 a los lados, 48 arriba (abajo manda ORILLA). */
export const MARGEN_LADO = 72;
export const MARGEN_ARRIBA = 48;
/** Lo más que se recorta de la foto por cada lado (el resto es fondo de su orilla). */
export const RECORTE_MAX = 0.15;
const MORADO = '#5E1A8A';
const DORADO = '#CB924F';
const LILA = '#C5ABF6';
const MARFIL = '#F8F4EF';

export interface DatosImagen {
  /** Nombre público, legible, en tipo título. */
  nombre: string;
  /** Color de oro (y talla si tiene): va en la etiqueta lila. */
  etiqueta: string;
  /** "$1,019" (con centavos solo si los hay). */
  precio: string;
}

/** "$1,019" o "$1,019.50"; sin "MXN". */
export function precioCorto(n: number): string {
  const v = Math.round((Number(n) || 0) * 100) / 100;
  const entero = Number.isInteger(v);
  return `$${v.toLocaleString('en-US', { minimumFractionDigits: entero ? 0 : 2, maximumFractionDigits: 2 })}`;
}

const MINUSCULAS = new Set(['de', 'del', 'con', 'y', 'e', 'en', 'a', 'para', 'la', 'el', 'los', 'las', 'sin']);
/** "CADENA CUBANA 60.5 CM" → "Cadena Cubana 60.5 cm". Lo que ya trae mayúsculas y minúsculas se respeta. */
export function tipoTitulo(texto: string): string {
  const t = texto.replace(/\s+/g, ' ').trim();
  if (!t) return t;
  const mixto = /[a-záéíóúñ]/.test(t) && /[A-ZÁÉÍÓÚÑ]/.test(t);
  if (mixto) return t;
  return t.toLowerCase().split(' ').map((w, i) => {
    if (/^\d/.test(w)) return w.replace(/(\d)(mm|cm)$/, '$1 $2');
    if (w === 'cm' || w === 'mm') return w;
    if (i > 0 && MINUSCULAS.has(w)) return w;
    return w.charAt(0).toUpperCase() + w.slice(1);
  }).join(' ');
}

/** ¿Parece código de tienda ("CA AM CUBANA 60.5", "AN BL PROMESA 1Z 7.2MM") y no nombre? */
export function pareceCodigo(nombre: string): boolean {
  const t = nombre.trim();
  if (!t) return true;
  if (/[a-záéíóúñ]/.test(t)) return false; // tiene minúsculas: es un nombre escrito por alguien
  const palabras = t.split(/\s+/);
  const abreviaturas = palabras.filter(w => /^[A-ZÑ]{1,2}$/.test(w)).length;
  return abreviaturas >= 1 || /\d[A-Z]{1,2}\b/.test(t);
}

/** Singular sencillo de la categoría: "Cadenas" → "Cadena", "Collares" → "Collar". */
function singular(c: string): string {
  const w = c.trim();
  if (/[rlnd]es$/i.test(w)) return w.slice(0, -2);
  if (/s$/i.test(w) && !/^arracadas$/i.test(w)) return w.slice(0, -1);
  return w;
}

const CON_MEDIDA_CM = /cadena|pulsera|collar|tobillera|esclava|gargantilla/i;

/**
 * Nombre legible desde un código de tienda: categoría + modelo + medida, sin
 * las abreviaturas. "CA AM CUBANA 60.5" (Cadenas) → "Cadena Cubana 60.5 cm".
 */
export function nombreLegible(codigoNombre: string, categoria: string): string {
  const modelo: string[] = [];
  let medida = '';
  for (const w of codigoNombre.trim().split(/\s+/)) {
    if (/^[A-ZÑ]{1,2}$/i.test(w)) continue; // abreviatura (CA, AM, BL…)
    const m = /^(\d+(?:[.,]\d+)?)(MM|CM)?$/i.exec(w);
    if (m) { medida = `${m[1].replace(',', '.')} ${m[2] ? m[2].toLowerCase() : CON_MEDIDA_CM.test(categoria) ? 'cm' : ''}`.trim(); continue; }
    if (/\d/.test(w)) continue; // "1Z" y parecidos
    modelo.push(w);
  }
  const cat = singular(categoria);
  const partes = [cat, ...modelo.filter(w => w.toLowerCase() !== cat.toLowerCase()), medida].filter(Boolean);
  return tipoTitulo(partes.join(' ').toUpperCase()) || cat || 'Pieza MW';
}

/** El nombre que va en la imagen: el PÚBLICO (nunca el NOEM), legible. */
export function nombreParaImagen(p: Pick<Producto, 'nombre' | 'categoria' | 'nombrePublicoPendiente'>): string {
  const n = p.nombre.trim();
  if (!n) return singular(p.categoria) || 'Pieza MW';
  if (p.nombrePublicoPendiente || pareceCodigo(n)) return nombreLegible(n, p.categoria);
  return tipoTitulo(n);
}

/** Lo que va escrito en la imagen. El precio es el de etiqueta, tal cual. */
export function datosImagen(p: Pick<Producto, 'nombre' | 'categoria' | 'nombrePublicoPendiente' | 'colorOro' | 'precioEtiqueta'>, v: Pick<VarianteProducto, 'color' | 'talla'> | null): DatosImagen {
  return {
    nombre: nombreParaImagen(p),
    etiqueta: [p.colorOro.trim(), v?.color?.trim() ?? '', v?.talla?.trim() ? `Talla ${v.talla.trim()}` : ''].filter(Boolean).join(' · '),
    precio: precioCorto(p.precioEtiqueta)
  };
}

/** Un renglón que quepa en `ancho`; si no, se corta con "…". */
export function recortarRenglon(medir: (s: string) => number, texto: string, ancho: number): string {
  if (medir(texto) <= ancho) return texto;
  let t = texto;
  while (t.length > 1 && medir(`${t.trimEnd()}…`) > ancho) t = t.slice(0, -1);
  return `${t.trimEnd()}…`;
}

/** Hasta `max` renglones por palabras; el último con "…" si sobra. */
export function renglones(medir: (s: string) => number, texto: string, ancho: number, max: number): string[] {
  const palabras = texto.split(/\s+/).filter(Boolean);
  const out: string[] = [];
  let actual = '';
  for (let i = 0; i < palabras.length; i++) {
    const prueba = actual ? `${actual} ${palabras[i]}` : palabras[i];
    if (medir(prueba) <= ancho || !actual) { actual = prueba; continue; }
    out.push(actual);
    actual = palabras[i];
    if (out.length === max - 1) { actual = palabras.slice(i).join(' '); break; }
  }
  if (actual) out.push(actual);
  if (out.length > max) out.length = max;
  out[out.length - 1] = recortarRenglon(medir, out[out.length - 1], ancho);
  return out;
}

/** Lo que necesita `dibujarImagen` del canvas (así se prueba sin navegador). */
export type Lienzo = Pick<CanvasRenderingContext2D, 'fillRect' | 'fillText' | 'measureText' | 'drawImage' | 'save' | 'restore' | 'beginPath' | 'stroke' | 'roundRect'> & {
  fillStyle: string | CanvasGradient | CanvasPattern;
  strokeStyle: string | CanvasGradient | CanvasPattern;
  lineWidth: number;
  font: string;
  textAlign: CanvasTextAlign;
  textBaseline: CanvasTextBaseline;
  shadowColor: string;
  shadowBlur: number;
  shadowOffsetY: number;
};

export interface Caja { x: number; y: number; w: number; h: number }
/** Dónde quedó cada cosa (para las pruebas). */
export interface Disposicion { foto: Caja | null; nombre: Caja; renglonesNombre: string[]; etiqueta: Caja | null; precio: Caja; isotipo: Caja | null }

type ImagenDibujable = CanvasImageSource & { width: number; height: number };

/** La pieza completa dentro de la caja (contain), centrada. */
export function encajar(w: number, h: number, caja: Caja): Caja {
  const k = Math.min(caja.w / w, caja.h / h);
  const ww = w * k, hh = h * k;
  return { x: caja.x + (caja.w - ww) / 2, y: caja.y + (caja.h - hh) / 2, w: ww, h: hh };
}

/**
 * Foto a sangre: cubre la caja (cover, centrada), pero sin recortar más de
 * `recorteMax` de la foto por cada lado. Si la foto es muy horizontal o
 * vertical queda un poco de espacio, que se llena con el color de su orilla.
 */
export function aSangre(w: number, h: number, caja: Caja, recorteMax = RECORTE_MAX): Caja {
  const cubrir = Math.max(caja.w / w, caja.h / h);
  const contener = Math.min(caja.w / w, caja.h / h);
  // Escala más grande que deja ver al menos (1 - 2·recorteMax) de cada lado de la foto.
  const limite = Math.min(caja.w / (w * (1 - 2 * recorteMax)), caja.h / (h * (1 - 2 * recorteMax)));
  const k = Math.max(contener, Math.min(cubrir, limite));
  const ww = w * k, hh = h * k;
  return { x: caja.x + (caja.w - ww) / 2, y: caja.y + (caja.h - hh) / 2, w: ww, h: hh };
}

/** Dibuja la imagen en un lienzo de LADO x LADO. `fondo` = color de la orilla de la foto. */
export function dibujarImagen(
  x: Lienzo, d: DatosImagen, foto: ImagenDibujable | null,
  iso: { img: CanvasImageSource; sx: number; sy: number; sw: number; sh: number } | null, fondo = MARFIL
): Disposicion {
  // Foto a sangre.
  const area = { x: 0, y: 0, w: LADO, h: ALTO_FOTO };
  let cajaFoto: Caja | null = null;
  x.fillStyle = foto ? fondo : MARFIL;
  x.fillRect(0, 0, LADO, ALTO_FOTO);
  if (foto && foto.width && foto.height) {
    cajaFoto = aSangre(foto.width, foto.height, area);
    // Lo que sale de la foto hacia abajo lo tapa la franja.
    x.drawImage(foto, cajaFoto.x, cajaFoto.y, cajaFoto.w, cajaFoto.h);
  } else {
    x.fillStyle = MORADO;
    x.font = '500 34px Poppins, sans-serif';
    x.textAlign = 'center';
    x.textBaseline = 'middle';
    x.fillText('Sin foto', LADO / 2, ALTO_FOTO / 2);
  }

  // Isotipo chico arriba a la derecha, con sombra suave.
  let isotipo: Caja | null = null;
  if (iso) {
    const h = 64;
    const w = h * (iso.sw / iso.sh);
    isotipo = { x: LADO - MARGEN_LADO - w, y: MARGEN_LADO, w, h };
    x.save();
    x.shadowColor = 'rgba(40, 10, 60, 0.45)';
    x.shadowBlur = 14;
    x.shadowOffsetY = 2;
    x.drawImage(iso.img, iso.sx, iso.sy, iso.sw, iso.sh, isotipo.x, isotipo.y, isotipo.w, isotipo.h);
    x.restore();
  }

  // Franja morada con la línea dorada de 2 px.
  x.fillStyle = MORADO;
  x.fillRect(0, ALTO_FOTO, LADO, LADO - ALTO_FOTO);
  x.fillStyle = DORADO;
  x.fillRect(0, ALTO_FOTO, LADO, 2);

  const izq = MARGEN_LADO;
  const der = LADO - MARGEN_LADO;
  const abajo = LADO - ORILLA;

  // Precio a la derecha, abajo (alineado con la etiqueta).
  x.font = '700 72px Cinzel, Georgia, serif';
  const anchoPrecio = x.measureText(d.precio).width;
  const altoPrecio = 52; // altura de las mayúsculas y números de Cinzel a 72 px
  x.fillStyle = '#FFFFFF';
  x.textAlign = 'right';
  x.textBaseline = 'alphabetic';
  x.fillText(d.precio, der, abajo);
  const cajaPrecio = { x: der - anchoPrecio, y: abajo - altoPrecio, w: anchoPrecio, h: altoPrecio };

  // Etiqueta lila (color de oro / talla), abajo a la izquierda.
  const altoEtiqueta = 48;
  let cajaEtiqueta: Caja | null = null;
  if (d.etiqueta) {
    x.font = '500 26px Poppins, sans-serif';
    const maxTexto = der - izq - anchoPrecio - 40 - 44;
    const t = recortarRenglon(s => x.measureText(s).width, d.etiqueta, maxTexto);
    const w = x.measureText(t).width + 44;
    cajaEtiqueta = { x: izq, y: abajo - altoEtiqueta, w, h: altoEtiqueta };
    x.strokeStyle = LILA;
    x.lineWidth = 2;
    x.beginPath();
    x.roundRect(cajaEtiqueta.x + 1, cajaEtiqueta.y + 1, w - 2, altoEtiqueta - 2, altoEtiqueta / 2);
    x.stroke();
    x.fillStyle = LILA;
    x.textAlign = 'left';
    x.textBaseline = 'middle';
    x.fillText(t, izq + 22, cajaEtiqueta.y + altoEtiqueta / 2 + 1);
  }

  // Nombre: hasta 2 renglones, arriba de la franja. Termina al menos 20 px antes de la etiqueta.
  x.font = '600 40px Poppins, sans-serif';
  x.fillStyle = '#FFFFFF';
  x.textAlign = 'left';
  x.textBaseline = 'top';
  const lineas = renglones(s => x.measureText(s).width, d.nombre, der - izq, 2);
  const yNombre = ALTO_FOTO + MARGEN_ARRIBA;
  lineas.forEach((l, i) => x.fillText(l, izq, yNombre + i * 52));
  const anchoNombre = Math.max(...lineas.map(l => x.measureText(l).width));
  const cajaNombre = { x: izq, y: yNombre, w: anchoNombre, h: lineas.length * 52 - 8 };

  return { foto: cajaFoto, nombre: cajaNombre, renglonesNombre: lineas, etiqueta: cajaEtiqueta, precio: cajaPrecio, isotipo };
}

export function nombreArchivo(p: Pick<Producto, 'codigo' | 'nombre'>, v: Pick<VarianteProducto, 'color' | 'talla'> | null): string {
  const base = ['mw', p.codigo || p.nombre || 'pieza', v?.color, v?.talla].filter(Boolean).join('-')
    .normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').toLowerCase();
  return `${base || 'mw-pieza'}.jpg`;
}

function cargarImagen(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('No se pudo leer la imagen'));
    img.src = src;
  });
}

interface Isotipo { img: HTMLImageElement; sx: number; sy: number; sw: number; sh: number }
let isotipo: Promise<Isotipo | null> | null = null;
/** El PNG del isotipo trae mucho margen transparente: se recorta una vez. Blanco, con sombra, sobre la foto. */
function isotipoRecortado(): Promise<Isotipo | null> {
  isotipo ??= cargarImagen('./isotipo-blanco.png').then(img => {
    const k = 4;
    const w = Math.ceil(img.width / k);
    const h = Math.ceil(img.height / k);
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const x = c.getContext('2d')!;
    x.drawImage(img, 0, 0, w, h);
    const d = x.getImageData(0, 0, w, h).data;
    let x0 = w, y0 = h, x1 = -1, y1 = -1;
    for (let y = 0; y < h; y++) for (let i = 0; i < w; i++) {
      if (d[(y * w + i) * 4 + 3] > 16) { x0 = Math.min(x0, i); x1 = Math.max(x1, i); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
    }
    if (x1 < 0) return { img, sx: 0, sy: 0, sw: img.width, sh: img.height };
    const sx = Math.max(0, (x0 - 1) * k), sy = Math.max(0, (y0 - 1) * k);
    return { img, sx, sy, sw: Math.min(img.width - sx, (x1 - x0 + 3) * k), sh: Math.min(img.height - sy, (y1 - y0 + 3) * k) };
  }).catch(() => null);
  return isotipo;
}

async function fuentesListas() {
  try {
    await Promise.all(['700 72px Cinzel', '600 40px Poppins', '500 26px Poppins', '500 34px Poppins'].map(f => document.fonts.load(f)));
  } catch { /* sin fuentes de Google se usan las del sistema */ }
}

/**
 * Foto en tamaño completo de la variante (o la principal). Si la página ya
 * movió las fotos a productosFotos/{id}, se leen de ahí.
 */
export async function fotoDe(db: Firestore, p: Producto, v: VarianteProducto | null): Promise<string> {
  let galeria = p.galeria.filter(f => f.src);
  if (!galeria.length) {
    try {
      galeria = await leerGaleriaServidor(db, p.id);
    } catch {
      galeria = [];
    }
  }
  return ((v?.fotoId && galeria.find(f => f.id === v.fotoId)) || galeria[0])?.src ?? '';
}

/** Color promedio de la orilla de la foto (para llenar lo que la foto no cubre). */
function colorDeOrilla(img: HTMLImageElement): string {
  try {
    const n = 48;
    const c = document.createElement('canvas');
    c.width = n;
    c.height = n;
    const x = c.getContext('2d', { willReadFrequently: true })!;
    x.drawImage(img, 0, 0, n, n);
    const d = x.getImageData(0, 0, n, n).data;
    let r = 0, g = 0, b = 0, k = 0;
    for (let y = 0; y < n; y++) for (let i = 0; i < n; i++) {
      if (y > 1 && y < n - 2 && i > 1 && i < n - 2) continue;
      const o = (y * n + i) * 4;
      r += d[o]; g += d[o + 1]; b += d[o + 2]; k++;
    }
    return `rgb(${Math.round(r / k)}, ${Math.round(g / k)}, ${Math.round(b / k)})`;
  } catch {
    return MARFIL;
  }
}

export async function crearImagen(db: Firestore, p: Producto, v: VarianteProducto | null): Promise<Blob> {
  const [src, iso] = await Promise.all([fotoDe(db, p, v), isotipoRecortado(), fuentesListas()]);
  const foto = src ? await cargarImagen(src).catch(() => null) : null;
  const c = document.createElement('canvas');
  c.width = LADO;
  c.height = LADO;
  dibujarImagen(c.getContext('2d')! as unknown as Lienzo, datosImagen(p, v), foto, iso, foto ? colorDeOrilla(foto) : undefined);
  const blob = await new Promise<Blob | null>(r => c.toBlob(r, 'image/jpeg', 0.92));
  if (!blob) throw new Error('No se pudo crear la imagen');
  return blob;
}

/** Tablet o celular: se abre el menú de compartir; en la PC se descarga. */
export const enCelular = () =>
  !!window.matchMedia?.('(pointer: coarse)').matches && /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent);

export function descargarImagen(blob: Blob, nombre: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = nombre;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1500);
}

export async function compartirImagen(blob: Blob, nombre: string) {
  const archivo = new File([blob], nombre, { type: 'image/jpeg' });
  if (enCelular() && navigator.canShare?.({ files: [archivo] })) {
    try {
      await navigator.share({ files: [archivo] });
    } catch (e) {
      if ((e as Error)?.name !== 'AbortError') descargarImagen(blob, nombre);
    }
  } else descargarImagen(blob, nombre);
}
