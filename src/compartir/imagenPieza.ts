// Imagen de una pieza para mandar por WhatsApp (Catálogo → Compartir por
// WhatsApp y Publicación del día). SIEMPRE cuadrada, 1080 x 1080, para que la
// vista previa de WhatsApp no la recorte y se vea el precio sin abrirla:
// - Arriba (1080 x 800): la foto completa (sin cortarla) sobre marfil, con
//   el isotipo MW chico en una esquina.
// - Abajo (280): franja morada con una línea dorada fina: nombre (Cinzel, un
//   renglón con "…"), color de oro / color / talla (Poppins) y el PRECIO
//   grande (Cinzel). El código, chico en una esquina.
// - Nombre, precio e isotipo van dentro del 80% central (de 108 a 972 px).
// Se arma en el navegador; no se sube ni se guarda nada.
// La página tenía la misma imagen en js/compartir-pieza.js (formato
// anterior): si se quiere igual allá, hay que cambiarla también.
import type { Firestore } from '../datos/firestore';
import { leerGaleriaServidor } from '../pagina/galeriaAparte';
import type { Producto, VarianteProducto } from '../pagina/producto';

/** Medidas de la imagen (px). */
export const LADO = 1080;
export const ALTO_FOTO = 800;
/** El 80% central: lo importante va de MARGEN_SEGURO a LADO - MARGEN_SEGURO, en los dos ejes. */
export const MARGEN_SEGURO = LADO * 0.1;
const MORADO = '#5E1A8A';
const DORADO = '#CB924F';
const MARFIL = '#F8F4EF';
const LILA = '#C5ABF6';
const MXN = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN', minimumFractionDigits: 2 });

export interface DatosImagen { nombre: string; detalle: string; codigo: string; precio: string }

/** Lo que va escrito en la imagen. El precio es el de etiqueta, tal cual. */
export function datosImagen(p: Pick<Producto, 'nombre' | 'codigo' | 'colorOro' | 'precioEtiqueta'>, v: Pick<VarianteProducto, 'color' | 'talla'> | null): DatosImagen {
  return {
    nombre: p.nombre.trim() || 'Pieza MW',
    detalle: [p.colorOro.trim(), v?.color?.trim() ?? '', v?.talla?.trim() ? `Talla ${v.talla.trim()}` : ''].filter(Boolean).join(' · '),
    codigo: p.codigo.trim(),
    precio: `${MXN.format(p.precioEtiqueta || 0)} MXN`
  };
}

/** Un renglón que quepa en `ancho`; si no, se corta con "…". */
export function recortarRenglon(medir: (s: string) => number, texto: string, ancho: number): string {
  if (medir(texto) <= ancho) return texto;
  let t = texto;
  while (t.length > 1 && medir(`${t.trimEnd()}…`) > ancho) t = t.slice(0, -1);
  return `${t.trimEnd()}…`;
}

/** Lo que necesita `dibujarImagen` del canvas (así se prueba sin navegador). */
export type Lienzo = Pick<CanvasRenderingContext2D, 'fillRect' | 'fillText' | 'measureText' | 'drawImage' | 'save' | 'restore'> & {
  fillStyle: string | CanvasGradient | CanvasPattern;
  font: string;
  textAlign: CanvasTextAlign;
  textBaseline: CanvasTextBaseline;
  globalAlpha: number;
  letterSpacing?: string;
};

export interface Caja { x: number; y: number; w: number; h: number }
/** Dónde quedó cada cosa (para la prueba del 80% central). */
export interface Disposicion { nombre: Caja; precio: Caja; isotipo: Caja | null; detalle: Caja | null; codigo: Caja | null }

type ImagenDibujable = CanvasImageSource & { width: number; height: number };

/** La pieza completa dentro de la caja (contain), centrada. */
export function encajar(w: number, h: number, caja: Caja): Caja {
  const k = Math.min(caja.w / w, caja.h / h);
  const ww = w * k, hh = h * k;
  return { x: caja.x + (caja.w - ww) / 2, y: caja.y + (caja.h - hh) / 2, w: ww, h: hh };
}

/** Dibuja la imagen cuadrada en un lienzo de LADO x LADO. */
export function dibujarImagen(x: Lienzo, d: DatosImagen, foto: ImagenDibujable | null, iso: { img: CanvasImageSource; sx: number; sy: number; sw: number; sh: number } | null): Disposicion {
  const seguro = MARGEN_SEGURO;
  const util = LADO - seguro * 2;

  // Foto: marfil y la pieza completa, con aire alrededor.
  x.fillStyle = MARFIL;
  x.fillRect(0, 0, LADO, ALTO_FOTO);
  if (foto && foto.width && foto.height) {
    const r = encajar(foto.width, foto.height, { x: 40, y: 32, w: LADO - 80, h: ALTO_FOTO - 64 });
    x.drawImage(foto, r.x, r.y, r.w, r.h);
  } else {
    x.fillStyle = MORADO;
    x.font = '500 40px Poppins, sans-serif';
    x.textAlign = 'center';
    x.textBaseline = 'middle';
    x.fillText('Sin foto', LADO / 2, ALTO_FOTO / 2);
  }

  // Isotipo chico, abajo a la derecha de la foto, dentro del 80% central.
  let isotipo: Caja | null = null;
  if (iso) {
    const h = 84;
    const w = h * (iso.sw / iso.sh);
    isotipo = { x: LADO - seguro - w, y: ALTO_FOTO - h - 28, w, h };
    x.save();
    x.globalAlpha = 0.9;
    x.drawImage(iso.img, iso.sx, iso.sy, iso.sw, iso.sh, isotipo.x, isotipo.y, isotipo.w, isotipo.h);
    x.restore();
  }

  // Franja morada con la línea dorada fina.
  x.fillStyle = MORADO;
  x.fillRect(0, ALTO_FOTO, LADO, LADO - ALTO_FOTO);
  x.fillStyle = DORADO;
  x.fillRect(0, ALTO_FOTO, LADO, 3);

  x.textAlign = 'left';
  x.textBaseline = 'top';
  // Nombre: un renglón.
  x.fillStyle = '#FFFFFF';
  x.font = '600 42px Cinzel, Georgia, serif';
  const nombre = recortarRenglon(s => x.measureText(s).width, d.nombre, util);
  x.fillText(nombre, seguro, ALTO_FOTO + 26);
  const cajaNombre = { x: seguro, y: ALTO_FOTO + 26, w: x.measureText(nombre).width, h: 46 };

  // Color de oro / color / talla.
  let cajaDetalle: Caja | null = null;
  if (d.detalle) {
    x.fillStyle = LILA;
    x.font = '500 26px Poppins, sans-serif';
    const det = recortarRenglon(s => x.measureText(s).width, d.detalle, util);
    x.fillText(det, seguro, ALTO_FOTO + 80);
    cajaDetalle = { x: seguro, y: ALTO_FOTO + 80, w: x.measureText(det).width, h: 32 };
  }

  // Precio: lo más visible de la franja (termina antes del 90% del alto).
  x.fillStyle = '#FFFFFF';
  x.font = '700 70px Cinzel, Georgia, serif';
  x.textBaseline = 'alphabetic';
  const yPrecio = LADO - seguro - 6;
  x.fillText(d.precio, seguro, yPrecio);
  const cajaPrecio = { x: seguro, y: yPrecio - 56, w: x.measureText(d.precio).width, h: 56 };

  // Código chico en la esquina.
  let cajaCodigo: Caja | null = null;
  if (d.codigo) {
    x.fillStyle = 'rgba(255, 255, 255, 0.62)';
    x.font = '500 20px Poppins, sans-serif';
    x.textAlign = 'right';
    x.textBaseline = 'alphabetic';
    x.fillText(d.codigo, LADO - 36, LADO - 30);
    const w = x.measureText(d.codigo).width;
    cajaCodigo = { x: LADO - 36 - w, y: LADO - 50, w, h: 20 };
    x.textAlign = 'left';
  }
  return { nombre: cajaNombre, precio: cajaPrecio, isotipo, detalle: cajaDetalle, codigo: cajaCodigo };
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
/** El PNG del isotipo trae mucho margen transparente: se recorta una vez. Morado, porque va sobre marfil. */
function isotipoRecortado(): Promise<Isotipo | null> {
  isotipo ??= cargarImagen('./Isotipo%20Morado.png').then(img => {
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
    await Promise.all(['600 42px Cinzel', '700 70px Cinzel', '500 26px Poppins', '500 40px Poppins'].map(f => document.fonts.load(f)));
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

export async function crearImagen(db: Firestore, p: Producto, v: VarianteProducto | null): Promise<Blob> {
  const [src, iso] = await Promise.all([fotoDe(db, p, v), isotipoRecortado(), fuentesListas()]);
  const foto = src ? await cargarImagen(src).catch(() => null) : null;
  const c = document.createElement('canvas');
  c.width = LADO;
  c.height = LADO;
  dibujarImagen(c.getContext('2d')! as Lienzo, datosImagen(p, v), foto, iso);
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
