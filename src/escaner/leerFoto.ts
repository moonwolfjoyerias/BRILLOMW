// "Leer código de una foto": el QR/código de barras de una foto de la galería.
// Todo pasa en el aparato: la foto NO se sube ni se guarda; se lee y se descarta.
// Aquí van los cálculos sobre píxeles (para probarlos sin navegador): reducir,
// recortar el área visible, escala de grises con más contraste y rotar.

export interface Pixeles { data: Uint8ClampedArray; width: number; height: number }
export interface Rect { x: number; y: number; w: number; h: number }
/** Lee un código de unos píxeles (jsQR o el lector del navegador). */
export type LectorPixeles = (p: Pixeles) => string | null | Promise<string | null>;

export const MAX_LADO_FOTO = 2000;
export const TEXTO_NO_SE_PUDO_LEER = 'No se pudo leer el código. Acerca más el QR o escribe el número del código en la barra.';

/** Medidas para que el lado mayor quede en `max` px como máximo (nunca se agranda). */
export function medidasReducidas(width: number, height: number, max = MAX_LADO_FOTO): { width: number; height: number; escala: number } {
  const escala = Math.min(1, max / Math.max(width, height, 1));
  return { width: Math.max(1, Math.round(width * escala)), height: Math.max(1, Math.round(height * escala)), escala };
}

/** Reduce (vecino más cercano). En el navegador lo hace el canvas; esto es para pruebas y respaldo. */
export function reducir(p: Pixeles, max = MAX_LADO_FOTO): Pixeles {
  const m = medidasReducidas(p.width, p.height, max);
  if (m.escala === 1) return p;
  return escalar(p, m.width, m.height);
}

export function escalar(p: Pixeles, width: number, height: number): Pixeles {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    const sy = Math.min(p.height - 1, Math.floor((y * p.height) / height));
    for (let x = 0; x < width; x++) {
      const sx = Math.min(p.width - 1, Math.floor((x * p.width) / width));
      const o = (sy * p.width + sx) * 4, d = (y * width + x) * 4;
      data[d] = p.data[o]; data[d + 1] = p.data[o + 1]; data[d + 2] = p.data[o + 2]; data[d + 3] = p.data[o + 3];
    }
  }
  return { data, width, height };
}

/** Rectángulo dentro de la imagen (redondeado y sin salirse). */
export function ajustarRect(r: Rect, width: number, height: number): Rect {
  const x = Math.max(0, Math.min(width - 1, Math.floor(r.x)));
  const y = Math.max(0, Math.min(height - 1, Math.floor(r.y)));
  const w = Math.max(1, Math.min(width - x, Math.ceil(r.w)));
  const h = Math.max(1, Math.min(height - y, Math.ceil(r.h)));
  return { x, y, w, h };
}

export function recortar(p: Pixeles, r0: Rect): Pixeles {
  const r = ajustarRect(r0, p.width, p.height);
  const data = new Uint8ClampedArray(r.w * r.h * 4);
  for (let y = 0; y < r.h; y++) {
    const o = ((r.y + y) * p.width + r.x) * 4;
    data.set(p.data.subarray(o, o + r.w * 4), y * r.w * 4);
  }
  return { data, width: r.w, height: r.h };
}

/** Escala de grises y más contraste (ayuda con fotos oscuras o con reflejo). */
export function grisesContraste(p: Pixeles, contraste = 1.8): Pixeles {
  const data = new Uint8ClampedArray(p.data.length);
  for (let i = 0; i < p.data.length; i += 4) {
    const g = 0.299 * p.data[i] + 0.587 * p.data[i + 1] + 0.114 * p.data[i + 2];
    const v = (g - 128) * contraste + 128;
    data[i] = data[i + 1] = data[i + 2] = v;
    data[i + 3] = 255;
  }
  return { data, width: p.width, height: p.height };
}

/** Gira 90, 180 o 270 grados (sentido del reloj). */
export function rotar(p: Pixeles, grados: 90 | 180 | 270): Pixeles {
  const ancho = grados === 180 ? p.width : p.height;
  const alto = grados === 180 ? p.height : p.width;
  const data = new Uint8ClampedArray(p.data.length);
  for (let y = 0; y < p.height; y++) {
    for (let x = 0; x < p.width; x++) {
      const [nx, ny] = grados === 90 ? [p.height - 1 - y, x] : grados === 180 ? [p.width - 1 - x, p.height - 1 - y] : [y, p.width - 1 - x];
      const o = (y * p.width + x) * 4, d = (ny * ancho + nx) * 4;
      data[d] = p.data[o]; data[d + 1] = p.data[o + 1]; data[d + 2] = p.data[o + 2]; data[d + 3] = p.data[o + 3];
    }
  }
  return { data, width: ancho, height: alto };
}

/** Las versiones que se prueban, en orden: tal cual, gris con contraste y giradas 90/180/270. */
export function versionesParaLeer(p: Pixeles): (() => Pixeles)[] {
  let gris: Pixeles | null = null;
  const g = () => (gris ??= grisesContraste(p));
  return [() => p, g, () => rotar(g(), 90), () => rotar(g(), 180), () => rotar(g(), 270)];
}

/** Prueba las versiones hasta leer algo. Un área chica se agranda (×2) para que el lector la vea. */
export async function leerPixeles(p0: Pixeles, lector: LectorPixeles): Promise<string | null> {
  const p = Math.max(p0.width, p0.height) < 500 ? escalar(p0, p0.width * 2, p0.height * 2) : p0;
  for (const version of versionesParaLeer(p)) {
    const t = (await lector(version()))?.trim();
    if (t) return t;
  }
  return null;
}

/** Lo que se ve en el visor, en píxeles de la imagen. `x`,`y` = posición de la imagen; `escala` = px de pantalla por px de imagen. */
export function areaVisible(vista: { ancho: number; alto: number }, t: { x: number; y: number; escala: number }, img: { width: number; height: number }): Rect {
  return ajustarRect({ x: -t.x / t.escala, y: -t.y / t.escala, w: vista.ancho / t.escala, h: vista.alto / t.escala }, img.width, img.height);
}

/** Lee la foto (ya reducida). Si encuentra el código lo entrega igual que un escaneo; si no, el mensaje. */
export async function leerFoto(p: Pixeles, lector: LectorPixeles, onCodigo: (texto: string) => void): Promise<{ ok: true; codigo: string } | { ok: false; mensaje: string }> {
  const codigo = await leerPixeles(p, lector);
  if (!codigo) return { ok: false, mensaje: TEXTO_NO_SE_PUDO_LEER };
  onCodigo(codigo);
  return { ok: true, codigo };
}

/** Lector con jsQR (se carga solo cuando se usa). */
export async function lectorJsQR(): Promise<LectorPixeles> {
  const { default: jsQR } = await import('jsqr');
  return p => jsQR(p.data, p.width, p.height, { inversionAttempts: 'attemptBoth' })?.data ?? null;
}
