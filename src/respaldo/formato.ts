// Formato del archivo .mwrespaldo: sin Firebase y sin pantalla, para que lo
// use igual BRILLO en el navegador que el programa de escritorio (respaldo
// nocturno) y las pruebas.
//
//   archivo = "MWR1" (4 bytes) + sal (16) + iv (12) + AES-GCM( gzip( JSON ) )
//   llave   = PBKDF2-SHA-256(contraseña, sal, 310,000 vueltas) → AES-GCM 256
//
// La contraseña nunca se guarda: solo se usa para sacar la llave en memoria.

/** Bytes respaldados por un ArrayBuffer normal (lo que pide Web Crypto). */
export type Bytes = Uint8Array<ArrayBuffer>;

export const VERSION_FORMATO = 1;
export const VUELTAS_PBKDF2 = 310_000;
export const MIN_CONTRASENA = 10;
const MAGIA = new TextEncoder().encode('MWR1');
const LARGO_SAL = 16;
const LARGO_IV = 12;

export interface DocRespaldo {
  /** Id del documento (en subcolecciones: "padre/id"). */
  id: string;
  datos: unknown;
}

export interface MetaRespaldo {
  formato: number;
  fecha: string;
  proyecto: string;
  versionBrillo: string;
  hechoPor: { usuario: string; nombre: string; rol: string };
  incluyeFotos: boolean;
  /** Documentos por colección (lo que realmente quedó en el archivo). */
  conteos: Record<string, number>;
  /** Colecciones que no se pudieron leer, con el motivo. */
  errores: Record<string, string>;
}

export interface Respaldo {
  meta: MetaRespaldo;
  colecciones: Record<string, DocRespaldo[]>;
}

export interface ResumenRespaldo {
  fecha: string;
  versionBrillo: string;
  hechoPor: MetaRespaldo['hechoPor'];
  incluyeFotos: boolean;
  colecciones: { nombre: string; documentos: number }[];
  totalDocumentos: number;
  errores: Record<string, string>;
  /** Los conteos guardados coinciden con los documentos que trae el archivo. */
  cuadra: boolean;
}

// ------------------------------------------------------------ valores de Firestore → JSON

type Plano = null | boolean | number | string | Plano[] | { [k: string]: Plano };

/**
 * Convierte los datos de un documento a JSON sin perder tipos: fechas de
 * Firestore, referencias, puntos geográficos y bytes quedan marcados con
 * "__mw" para poder reconocerlos al restaurar.
 */
export function aPlano(v: unknown): Plano {
  if (v === null || v === undefined) return null;
  if (typeof v === 'boolean' || typeof v === 'string') return v;
  if (typeof v === 'number') return Number.isFinite(v) ? v : { __mw: 'numero', valor: String(v) };
  if (Array.isArray(v)) return v.map(aPlano);
  if (v instanceof Date) return { __mw: 'fecha', iso: v.toISOString() };
  if (typeof v === 'object') {
    const o = v as Record<string, unknown>;
    if (typeof o.seconds === 'number' && typeof o.nanoseconds === 'number' && typeof o.toMillis === 'function') {
      return { __mw: 'timestamp', s: o.seconds, ns: o.nanoseconds };
    }
    if (typeof o.latitude === 'number' && typeof o.longitude === 'number' && typeof o.isEqual === 'function') {
      return { __mw: 'geo', lat: o.latitude, lng: o.longitude };
    }
    if (typeof o.path === 'string' && typeof o.id === 'string' && 'firestore' in o) return { __mw: 'ref', ruta: o.path };
    if (typeof o.toBase64 === 'function') return { __mw: 'bytes', base64: String((o.toBase64 as () => string)()) };
    return Object.fromEntries(Object.entries(o).map(([k, x]) => [k, aPlano(x)]));
  }
  return String(v);
}

// ------------------------------------------------------------ comprimir

async function porFlujo(datos: Bytes, flujo: CompressionStream | DecompressionStream): Promise<Bytes> {
  const salida = new Blob([datos]).stream().pipeThrough(flujo);
  return new Uint8Array(await new Response(salida).arrayBuffer());
}
export const comprimir = (d: Bytes) => porFlujo(d, new CompressionStream('gzip'));
export const descomprimir = (d: Bytes) => porFlujo(d, new DecompressionStream('gzip'));

// ------------------------------------------------------------ cifrar

async function llaveDe(contrasena: string, sal: Bytes): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey('raw', new Uint8Array(new TextEncoder().encode(contrasena)), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt: sal, iterations: VUELTAS_PBKDF2, hash: 'SHA-256' },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

export async function cifrar(datos: Bytes, contrasena: string): Promise<Bytes> {
  const sal = crypto.getRandomValues(new Uint8Array(LARGO_SAL));
  const iv = crypto.getRandomValues(new Uint8Array(LARGO_IV));
  const llave = await llaveDe(contrasena, sal);
  const cifrado = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, llave, datos));
  const out = new Uint8Array(MAGIA.length + LARGO_SAL + LARGO_IV + cifrado.length);
  out.set(MAGIA, 0);
  out.set(sal, MAGIA.length);
  out.set(iv, MAGIA.length + LARGO_SAL);
  out.set(cifrado, MAGIA.length + LARGO_SAL + LARGO_IV);
  return out;
}

export class ErrorRespaldo extends Error {}

export async function descifrar(archivo: Bytes, contrasena: string): Promise<Bytes> {
  const inicio = MAGIA.length + LARGO_SAL + LARGO_IV;
  if (archivo.length <= inicio || !MAGIA.every((b, i) => archivo[i] === b)) throw new ErrorRespaldo('Este archivo no es un respaldo de MW.');
  const sal = archivo.slice(MAGIA.length, MAGIA.length + LARGO_SAL);
  const iv = archivo.slice(MAGIA.length + LARGO_SAL, inicio);
  const llave = await llaveDe(contrasena, sal);
  try {
    return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, llave, archivo.slice(inicio)));
  } catch {
    throw new ErrorRespaldo('La contraseña no es correcta o el archivo está dañado.');
  }
}

// ------------------------------------------------------------ armar y abrir el archivo

export function validarContrasena(contrasena: string, repetida: string): string | null {
  if (contrasena.length < MIN_CONTRASENA) return `La contraseña debe tener al menos ${MIN_CONTRASENA} caracteres.`;
  if (contrasena !== repetida) return 'Las dos contraseñas no son iguales.';
  return null;
}

/** respaldo-MW-AAAA-MM-DD-HHmm.mwrespaldo (hora local). */
export function nombreArchivo(fecha: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `respaldo-MW-${fecha.getFullYear()}-${p(fecha.getMonth() + 1)}-${p(fecha.getDate())}-${p(fecha.getHours())}${p(fecha.getMinutes())}.mwrespaldo`;
}

/** Respaldo → bytes del archivo (JSON → gzip → AES-GCM). */
export async function empaquetar(r: Respaldo, contrasena: string): Promise<Bytes> {
  const json = new Uint8Array(new TextEncoder().encode(JSON.stringify(r)));
  return cifrar(await comprimir(json), contrasena);
}

/** Bytes del archivo → respaldo. Solo lee; no escribe en ningún lado. */
export async function abrir(archivo: Bytes, contrasena: string): Promise<Respaldo> {
  const plano = await descomprimir(await descifrar(archivo, contrasena));
  const r = JSON.parse(new TextDecoder().decode(plano)) as Respaldo;
  if (!r?.meta || r.meta.formato !== VERSION_FORMATO || typeof r.colecciones !== 'object') throw new ErrorRespaldo('El respaldo tiene un formato que esta versión de BRILLO no conoce.');
  return r;
}

export function resumir(r: Respaldo): ResumenRespaldo {
  const colecciones = Object.entries(r.colecciones).map(([nombre, docs]) => ({ nombre, documentos: docs.length }));
  const enMeta = Object.entries(r.meta.conteos);
  const cuadra = enMeta.length === colecciones.length && enMeta.every(([n, k]) => r.colecciones[n]?.length === k);
  return {
    fecha: r.meta.fecha,
    versionBrillo: r.meta.versionBrillo,
    hechoPor: r.meta.hechoPor,
    incluyeFotos: r.meta.incluyeFotos,
    colecciones,
    totalDocumentos: colecciones.reduce((t, x) => t + x.documentos, 0),
    errores: r.meta.errores ?? {},
    cuadra
  };
}
