// Texto de un archivo CSV en UTF-8 o en Windows-1252 (el de Excel y Aronium
// en Windows): se detecta solo. Si los bytes son UTF-8 válido se lee así; si
// no, como Windows-1252, para que los acentos y la Ñ salgan bien.

/** Windows-1252 de 0x80 a 0x9F (lo demás es igual a Latin-1). */
const W1252_80: (number | null)[] = [
  0x20ac, null, 0x201a, 0x0192, 0x201e, 0x2026, 0x2020, 0x2021, 0x02c6, 0x2030, 0x0160, 0x2039, 0x0152, null, 0x017d, null,
  null, 0x2018, 0x2019, 0x201c, 0x201d, 0x2022, 0x2013, 0x2014, 0x02dc, 0x2122, 0x0161, 0x203a, 0x0153, null, 0x017e, 0x0178
];

export function decodificarWindows1252(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i];
    s += String.fromCharCode(b >= 0x80 && b < 0xa0 ? W1252_80[b - 0x80] ?? b : b);
  }
  return s;
}

export type Codificacion = 'utf-8' | 'windows-1252';

/** El texto del archivo y en qué codificación venía. */
export function textoDeArchivo(datos: ArrayBuffer | Uint8Array): { texto: string; codificacion: Codificacion } {
  const bytes = datos instanceof Uint8Array ? datos : new Uint8Array(datos);
  try {
    const texto = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    return { texto: texto.replace(/^\uFEFF/, ''), codificacion: 'utf-8' };
  } catch {
    return { texto: decodificarWindows1252(bytes), codificacion: 'windows-1252' };
  }
}

/** Lee un archivo (File) como texto, detectando la codificación. */
export async function leerTextoArchivo(f: Blob): Promise<string> {
  return textoDeArchivo(await f.arrayBuffer()).texto;
}
