// Lado de BRILLO de la búsqueda por foto: habla con el Web Worker (worker.ts)
// y prepara las imágenes (recorte al centro). Un solo worker para toda la app.
import type { EntradaHuella, FiltrosFoto, ResultadoBusqueda } from './modelo';
import type { ImagenPlana } from './motor';
import type { Entrada, Salida } from './mensajes';

type SinId<T> = T extends unknown ? Omit<T, 'id'> : never;

let worker: Worker | null = null;
let siguiente = 1;
const pendientes = new Map<number, { ok: (s: Salida) => void; mal: (e: Error) => void }>();
const oyentesAvance = new Set<(p: number) => void>();
let listoModelo: Promise<void> | null = null;

const CLAVE_LISTO = 'brillo.modeloFotoListo';
/** ¿Ya se bajó el modelo alguna vez en este aparato? (para el aviso de "solo la primera vez"). */
export function modeloYaBajado(): boolean {
  try { return localStorage.getItem(CLAVE_LISTO) === '1'; } catch { return false; }
}

function elWorker(): Worker {
  if (!worker) {
    worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (e: MessageEvent<Salida>) => {
      const m = e.data;
      if (m.tipo === 'avance') { oyentesAvance.forEach(f => f(m.porcentaje)); return; }
      const p = pendientes.get(m.id);
      if (!p) return;
      pendientes.delete(m.id);
      if (m.tipo === 'error') p.mal(new Error(m.error)); else p.ok(m);
    };
    worker.onerror = () => {
      pendientes.forEach(p => p.mal(new Error('La búsqueda por foto se detuvo.')));
      pendientes.clear();
      worker = null;
      listoModelo = null;
    };
  }
  return worker;
}

function pedir(m: SinId<Entrada>, transferir: Transferable[] = []): Promise<Salida> {
  const id = siguiente++;
  return new Promise((ok, mal) => {
    pendientes.set(id, { ok, mal });
    elWorker().postMessage({ ...m, id }, transferir);
  });
}

/** Baja (la primera vez) y carga el modelo. `alAvanzar` recibe 0–100. */
export function prepararModelo(alAvanzar?: (p: number) => void): Promise<void> {
  if (alAvanzar) oyentesAvance.add(alAvanzar);
  if (!listoModelo) {
    listoModelo = pedir({ tipo: 'cargar' }).then(() => {
      try { localStorage.setItem(CLAVE_LISTO, '1'); } catch { /* sin almacenamiento */ }
    });
    listoModelo.catch(() => { listoModelo = null; });
  }
  return listoModelo.finally(() => { if (alAvanzar) oyentesAvance.delete(alAvanzar); });
}

export const ponerIndice = (entradas: EntradaHuella[]) => pedir({ tipo: 'indice', entradas });
export const ponerPiezaEnIndice = (entrada: EntradaHuella) => pedir({ tipo: 'poner', entrada });
export const quitarDelIndice = (productoId: string) => pedir({ tipo: 'quitar', productoId });
export async function contarCandidatas(filtros: FiltrosFoto): Promise<number> {
  const r = await pedir({ tipo: 'contar', filtros });
  return r.tipo === 'cuenta' ? r.cuenta : 0;
}
export async function huellaDeImagen(img: ImagenPlana): Promise<string> {
  const r = await pedir({ tipo: 'huella', imagen: img }, [img.data.buffer]);
  if (r.tipo !== 'huella') throw new Error('No se pudo sacar la huella.');
  return r.huella;
}
export async function buscarPorImagen(img: ImagenPlana, filtros: FiltrosFoto): Promise<ResultadoBusqueda> {
  const r = await pedir({ tipo: 'buscar', imagen: img, filtros }, [img.data.buffer]);
  if (r.tipo !== 'resultado') throw new Error('No se pudo buscar.');
  return r.resultado;
}

// ------------------------------------------------------------ imágenes

/**
 * Recorta un cuadrado al centro (`recorte` = parte del lado corto que se
 * toma) y lo reduce a `lado` px. Mismo trato para las fotos del catálogo y
 * para la de la cámara, así se comparan igual.
 */
export function imagenPlana(fuente: CanvasImageSource & { width?: number; height?: number; videoWidth?: number; videoHeight?: number; naturalWidth?: number; naturalHeight?: number }, recorte = 1, lado = 256): ImagenPlana {
  const w = fuente.videoWidth || fuente.naturalWidth || Number(fuente.width) || 0;
  const h = fuente.videoHeight || fuente.naturalHeight || Number(fuente.height) || 0;
  const corto = Math.min(w, h) * recorte;
  const canvas = document.createElement('canvas');
  canvas.width = lado;
  canvas.height = lado;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, lado, lado);
  ctx.drawImage(fuente, (w - corto) / 2, (h - corto) / 2, corto, corto, 0, 0, lado, lado);
  const d = ctx.getImageData(0, 0, lado, lado);
  return { data: d.data, width: lado, height: lado };
}

/** Imagen (data URL o URL) → ImagenPlana recortada al centro. */
export function imagenDeSrc(src: string, recorte = 1): Promise<ImagenPlana> {
  return new Promise((ok, mal) => {
    const img = new Image();
    img.onload = () => { try { ok(imagenPlana(img, recorte)); } catch (e) { mal(e as Error); } };
    img.onerror = () => mal(new Error('No se pudo leer la imagen.'));
    img.src = src;
  });
}

/** Archivo elegido (o foto de la cámara del aparato) → ImagenPlana. */
export async function imagenDeArchivo(f: Blob, recorte = 0.85): Promise<ImagenPlana> {
  const url = URL.createObjectURL(f);
  try { return await imagenDeSrc(url, recorte); } finally { URL.revokeObjectURL(url); }
}
