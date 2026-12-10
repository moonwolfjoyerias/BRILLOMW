// Checador: la selfie se toma EN VIVO con la cámara frontal. No hay forma de
// subir una foto de archivo: registrarChecada solo acepta una FotoEnVivo,
// que únicamente sale de capturarFoto() (el cuadro actual de la cámara).

const EN_VIVO: unique symbol = Symbol('foto-en-vivo');

export interface FotoEnVivo {
  readonly [EN_VIVO]: true;
  blob: Blob;
  tomadaEn: number;
}

/** ¿Es una foto tomada con la cámara en este momento? (un archivo cualquiera, no). */
export const esFotoEnVivo = (x: unknown): x is FotoEnVivo =>
  !!x && typeof x === 'object' && (x as Record<symbol, unknown>)[EN_VIVO] === true && (x as FotoEnVivo).blob instanceof Blob;

/** Lado mayor de la foto, en píxeles. */
export const LADO_MAX = 480;
/** Tamaño buscado (~50 KB). */
export const BYTES_META = 55_000;

/** Ancho y alto para que el lado mayor no pase de LADO_MAX. */
export function medidasFoto(ancho: number, alto: number, max = LADO_MAX): { ancho: number; alto: number } {
  const escala = Math.min(1, max / Math.max(ancho, alto, 1));
  return { ancho: Math.round(ancho * escala), alto: Math.round(alto * escala) };
}

export async function abrirCamaraFrontal(): Promise<MediaStream> {
  if (!navigator.mediaDevices?.getUserMedia) throw new Error('Este equipo no permite usar la cámara desde BRILLO.');
  try {
    return await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 640 } }, audio: false });
  } catch (e) {
    const n = (e as { name?: string })?.name;
    if (n === 'NotAllowedError' || n === 'SecurityError') throw new Error('BRILLO no tiene permiso de usar la cámara. Actívalo en el navegador para poder checar.');
    if (n === 'NotFoundError' || n === 'OverconstrainedError') throw new Error('No se encontró una cámara en este equipo.');
    throw new Error('No se pudo abrir la cámara. Inténtalo de nuevo.');
  }
}

export function cerrarCamara(s: MediaStream | null) {
  s?.getTracks().forEach(t => t.stop());
}

const aBlob = (c: HTMLCanvasElement, calidad: number) =>
  new Promise<Blob | null>(r => c.toBlob(r, 'image/jpeg', calidad));

/** Toma el cuadro actual de la cámara, de máximo 480 px y unos 50 KB (JPEG). */
export async function capturarFoto(video: HTMLVideoElement): Promise<FotoEnVivo> {
  if (!video.videoWidth || !video.videoHeight) throw new Error('La cámara todavía no está lista. Espera un segundo.');
  const { ancho, alto } = medidasFoto(video.videoWidth, video.videoHeight);
  const c = document.createElement('canvas');
  c.width = ancho;
  c.height = alto;
  const ctx = c.getContext('2d');
  if (!ctx) throw new Error('No se pudo tomar la foto.');
  // Como espejo, igual que se ve en pantalla.
  ctx.translate(ancho, 0);
  ctx.scale(-1, 1);
  ctx.drawImage(video, 0, 0, ancho, alto);
  let calidad = 0.72;
  let blob = await aBlob(c, calidad);
  while (blob && blob.size > BYTES_META && calidad > 0.35) {
    calidad -= 0.1;
    blob = await aBlob(c, calidad);
  }
  if (!blob) throw new Error('No se pudo tomar la foto.');
  return { [EN_VIVO]: true, blob, tomadaEn: Date.now() } as FotoEnVivo;
}

/** Ubicación del equipo (máximo 10 s). null si no hay permiso o falla: SÍ se deja checar. */
export function leerUbicacion(espera = 10_000): Promise<{ lat: number; lng: number; precision: number } | null> {
  return new Promise(resolver => {
    if (!navigator.geolocation) return resolver(null);
    let listo = false;
    const fin = (v: { lat: number; lng: number; precision: number } | null) => { if (!listo) { listo = true; resolver(v); } };
    const reloj = setTimeout(() => fin(null), espera + 500);
    navigator.geolocation.getCurrentPosition(
      p => { clearTimeout(reloj); fin({ lat: p.coords.latitude, lng: p.coords.longitude, precision: Math.round(p.coords.accuracy) }); },
      () => { clearTimeout(reloj); fin(null); },
      { enableHighAccuracy: true, timeout: espera, maximumAge: 60_000 }
    );
  });
}
