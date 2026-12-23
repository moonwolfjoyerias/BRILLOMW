// Imagen de una pieza para mandar por WhatsApp (Catálogo → Compartir por
// WhatsApp y Publicación del día). La reenvían las emprendedoras a sus
// clientas. Diseño de Camila, copiado tal cual. SIEMPRE cuadrada, 1080 x 1080:
// - Franja morada arriba (235 px), de orilla a orilla:
//   · izquierda (hasta el 42% del ancho): NOMBRE público en mayúsculas
//     (Poppins Medium 40, hasta 2 renglones) y el PRECIO debajo (Poppins Bold
//     68, "$1,229.00"), centrados en la franja;
//   · derecha (desde el 46%): material, color de oro (con la talla) y la
//     descripción corta, Poppins Regular 34, un dato por renglón;
//   · código chico arriba a la derecha (Poppins SemiBold 20).
// - Foto debajo (1080 x 845), a sangre, sin marcos. Si la pieza no cabe, se
//   recorta solo fondo y lo que falta se llena con el color de su orilla.
// - Isotipo MW blanco abajo a la izquierda (110 px) con sombra suave.
// - Ninguna letra a menos de 40 px de la orilla (recorte de WhatsApp).
// Se arma en el navegador; no se sube ni se guarda nada.
// La página tiene su propia imagen en js/compartir-pieza.js (formato anterior).
import type { Firestore } from '../datos/firestore';
import { leerGaleriaServidor } from '../pagina/galeriaAparte';
import { MATERIALES } from '../pagina/opciones';
import type { Producto, VarianteProducto } from '../pagina/producto';

/** Medidas de la imagen (px). */
export const LADO = 1080;
export const ALTO_FRANJA = 235;
export const ALTO_FOTO = LADO - ALTO_FRANJA;
/** Ninguna letra a menos de esto de las orillas. */
export const ORILLA = 40;
/** Columnas de la franja. */
export const MARGEN_IZQ = 56;
export const FIN_COL_IZQ = Math.round(LADO * 0.42);
export const INICIO_COL_DER = Math.round(LADO * 0.46);
export const FIN_COL_DER = LADO - 56;
/** Isotipo: alto y distancia a las orillas. */
export const ALTO_ISOTIPO = 110;
export const MARGEN_ISOTIPO = 40;
/** Lo más que se recorta de la foto por cada lado (el resto es fondo de su orilla). */
export const RECORTE_MAX = 0.15;
const MORADO = '#5E1A8A';
const MARFIL = '#F8F4EF';
const BLANCO = '#FFFFFF';

// Letras. El alto de mayúsculas y números de Poppins es ≈ 0.7 del tamaño.
const F_NOMBRE = '500 40px Poppins, sans-serif';
const F_PRECIO = '700 68px Poppins, sans-serif';
const F_DATO = '400 34px Poppins, sans-serif';
const F_CODIGO = '600 20px Poppins, sans-serif';
const MAYUS = 0.7;
/** Distancia entre renglones (de base a base). */
const PASO_NOMBRE = 46;
const PASO_DATO = 34 + 10;
const ESPACIO_NOMBRE_PRECIO = 24;
/** Alto de lo más alto de un renglón de datos (letras como "l" y "d"). */
const ALTO_DATO = Math.round(34 * 0.74);

export interface DatosImagen {
  /** Nombre público, en mayúsculas. */
  nombre: string;
  /** "$1,229.00" (siempre con centavos). */
  precio: string;
  /** Renglones de la columna derecha: material, color de oro (· talla), descripción. Sin vacíos. */
  datos: string[];
  /** Código de la pieza (o de la variante). */
  codigo: string;
}

/** "$1,229.00"; sin "MXN". */
export function precioImagen(n: number): string {
  const v = Math.round((Number(n) || 0) * 100) / 100;
  return `$${v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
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

/** "oro-laminado" → "Oro laminado"; "acero-inoxidable" → "Acero inoxidable". */
export function materialParaImagen(material: string): string {
  const m = material.trim();
  if (!m) return '';
  const etiqueta = MATERIALES.find(x => x.key === m)?.label ?? m;
  return etiqueta.charAt(0).toUpperCase() + etiqueta.slice(1).toLowerCase();
}

/** "Blanco" → "Oro Blanco" (si ya dice "Oro …" se deja). */
export function colorParaImagen(colorOro: string): string {
  const c = colorOro.trim();
  if (!c) return '';
  return /^oro\b/i.test(c) ? c : `Oro ${c.charAt(0).toUpperCase()}${c.slice(1)}`;
}

/** Lo que va escrito en la imagen. El precio es el de etiqueta, tal cual. */
export function datosImagen(
  p: Pick<Producto, 'nombre' | 'categoria' | 'nombrePublicoPendiente' | 'colorOro' | 'precioEtiqueta' | 'material' | 'descripcion' | 'codigo'>,
  v: Pick<VarianteProducto, 'color' | 'talla' | 'codigo'> | null
): DatosImagen {
  const color = [colorParaImagen(p.colorOro), v?.color?.trim() ?? '', v?.talla?.trim() ? `Talla ${v.talla.trim()}` : ''].filter(Boolean).join(' · ');
  return {
    nombre: nombreParaImagen(p).toLocaleUpperCase('es-MX'),
    precio: precioImagen(p.precioEtiqueta),
    datos: [materialParaImagen(String(p.material ?? '')), color, (p.descripcion ?? '').replace(/\s+/g, ' ').trim()].filter(Boolean),
    codigo: (v?.codigo?.trim() || p.codigo || '').trim()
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
export type Lienzo = Pick<CanvasRenderingContext2D, 'fillRect' | 'fillText' | 'measureText' | 'drawImage' | 'save' | 'restore'> & {
  fillStyle: string | CanvasGradient | CanvasPattern;
  font: string;
  textAlign: CanvasTextAlign;
  textBaseline: CanvasTextBaseline;
  shadowColor: string;
  shadowBlur: number;
  shadowOffsetY: number;
};

export interface Caja { x: number; y: number; w: number; h: number }
/** Dónde quedó cada cosa (para las pruebas). Las cajas de texto van del alto de las letras a la base. */
export interface Disposicion {
  foto: Caja | null;
  nombre: Caja;
  renglonesNombre: string[];
  precio: Caja;
  datos: Caja | null;
  renglonesDatos: string[];
  codigo: Caja | null;
  isotipo: Caja | null;
}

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
  const medir = (s: string) => x.measureText(s).width;

  // Foto a sangre, debajo de la franja.
  const area = { x: 0, y: ALTO_FRANJA, w: LADO, h: ALTO_FOTO };
  let cajaFoto: Caja | null = null;
  x.fillStyle = foto ? fondo : MARFIL;
  x.fillRect(area.x, area.y, area.w, area.h);
  if (foto && foto.width && foto.height) {
    cajaFoto = aSangre(foto.width, foto.height, area);
    // Lo que sale hacia arriba lo tapa la franja (se pinta después).
    x.drawImage(foto, cajaFoto.x, cajaFoto.y, cajaFoto.w, cajaFoto.h);
  } else {
    x.fillStyle = MORADO;
    x.font = '500 34px Poppins, sans-serif';
    x.textAlign = 'center';
    x.textBaseline = 'middle';
    x.fillText('Sin foto', LADO / 2, ALTO_FRANJA + ALTO_FOTO / 2);
  }

  // Franja morada, de orilla a orilla.
  x.fillStyle = MORADO;
  x.fillRect(0, 0, LADO, ALTO_FRANJA);
  x.fillStyle = BLANCO;
  x.textBaseline = 'alphabetic';

  // Columna izquierda: nombre (hasta 2 renglones) y precio, centrados en la franja.
  x.textAlign = 'left';
  x.font = F_NOMBRE;
  const lineas = renglones(medir, d.nombre, FIN_COL_IZQ - MARGEN_IZQ, 2);
  const capNombre = 40 * MAYUS;
  const capPrecio = 68 * MAYUS;
  const altoIzq = capNombre + (lineas.length - 1) * PASO_NOMBRE + ESPACIO_NOMBRE_PRECIO + capPrecio;
  const arribaIzq = Math.max(ORILLA, (ALTO_FRANJA - altoIzq) / 2);
  const baseNombre = arribaIzq + capNombre;
  lineas.forEach((l, i) => x.fillText(l, MARGEN_IZQ, baseNombre + i * PASO_NOMBRE));
  const cajaNombre = { x: MARGEN_IZQ, y: arribaIzq, w: Math.max(...lineas.map(medir)), h: capNombre + (lineas.length - 1) * PASO_NOMBRE };
  x.font = F_PRECIO;
  const basePrecio = baseNombre + (lineas.length - 1) * PASO_NOMBRE + ESPACIO_NOMBRE_PRECIO + capPrecio;
  x.fillText(d.precio, MARGEN_IZQ, basePrecio);
  const cajaPrecio = { x: MARGEN_IZQ, y: basePrecio - capPrecio, w: medir(d.precio), h: capPrecio };

  // Código chico arriba a la derecha (a 40 px de las orillas: regla del recorte).
  let cajaCodigo: Caja | null = null;
  if (d.codigo) {
    x.font = F_CODIGO;
    x.textAlign = 'right';
    const capCodigo = 20 * MAYUS;
    const texto = recortarRenglon(medir, d.codigo, FIN_COL_DER - INICIO_COL_DER);
    x.fillText(texto, LADO - ORILLA, ORILLA + capCodigo);
    const w = medir(texto);
    cajaCodigo = { x: LADO - ORILLA - w, y: ORILLA, w, h: capCodigo };
  }

  // Columna derecha: un dato por renglón, centrados en lo que queda de la franja
  // (debajo del código). Sin descripción no queda hueco: se centran los que hay.
  let cajaDatos: Caja | null = null;
  const renglonesDatos: string[] = [];
  if (d.datos.length) {
    x.font = F_DATO;
    x.textAlign = 'left';
    d.datos.forEach(t => renglonesDatos.push(recortarRenglon(medir, t, FIN_COL_DER - INICIO_COL_DER)));
    const techo = cajaCodigo ? cajaCodigo.y + cajaCodigo.h + 14 : ORILLA;
    const piso = ALTO_FRANJA - ORILLA;
    const alto = ALTO_DATO + (renglonesDatos.length - 1) * PASO_DATO;
    const arriba = Math.max(techo, techo + (piso - techo - alto) / 2);
    renglonesDatos.forEach((t, i) => x.fillText(t, INICIO_COL_DER, arriba + ALTO_DATO + i * PASO_DATO));
    cajaDatos = { x: INICIO_COL_DER, y: arriba, w: Math.max(...renglonesDatos.map(medir)), h: alto };
  }

  // Isotipo blanco abajo a la izquierda, sobre la foto, con sombra muy suave.
  let isotipo: Caja | null = null;
  if (iso) {
    const h = ALTO_ISOTIPO;
    const w = h * (iso.sw / iso.sh);
    isotipo = { x: MARGEN_ISOTIPO, y: LADO - MARGEN_ISOTIPO - h, w, h };
    x.save();
    x.shadowColor = 'rgba(30, 10, 45, 0.28)';
    x.shadowBlur = 12;
    x.shadowOffsetY = 1;
    x.drawImage(iso.img, iso.sx, iso.sy, iso.sw, iso.sh, isotipo.x, isotipo.y, isotipo.w, isotipo.h);
    x.restore();
  }

  return { foto: cajaFoto, nombre: cajaNombre, renglonesNombre: lineas, precio: cajaPrecio, datos: cajaDatos, renglonesDatos, codigo: cajaCodigo, isotipo };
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
    await Promise.all(['500 40px Poppins', '700 68px Poppins', '400 34px Poppins', '600 20px Poppins', '500 34px Poppins'].map(f => document.fonts.load(f)));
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
