// COPIA de js/busqueda-sinonimos.js de la página (repo -mw-joyeria-portal).
//
// ⚠️ Deben quedar IGUALES: las mismas listas y la misma regla, para que
// "Contestar con link de búsqueda" cuente las mismas piezas que la e/l ve al
// abrir mwjoyeriayaccesorios.com/buscar?q=… Si cambias algo en la página,
// cópialo aquí (y al revés). Solo se agregaron los tipos de TypeScript.
//
// Para editar: agrega una línea a SINONIMOS_BUSQUEDA (las palabras de una
// misma línea cuentan igual) o una palabra a PALABRAS_IGNORADAS_BUSQUEDA.

export interface Busqueda {
  /** Una por pieza pedida ("y", "o", comas); en cada una, las alternativas de cada palabra. */
  partes: string[][][];
  /** Las palabras que quedaron, como se escribieron (para mostrar y para el link). */
  palabras: string[];
  texto: string;
}

export const SINONIMOS_BUSQUEDA: string[][] = [
  ['niño', 'niña', 'infantil', 'bebé'],
  ['hombre', 'caballero'],
  ['mujer', 'dama'],
  ['virgen', 'guadalupe', 'religioso'],
  ['cruz', 'cruces'],
  ['búho', 'buho'],
  ['dije', 'colgante'],
  ['cadena', 'cadenas'],
  ['pulsera', 'esclava', 'brazalete'],
  ['arete', 'aretes', 'broquel'],
  ['premium', 'oro laminado premium']
];

export const PALABRAS_IGNORADAS_BUSQUEDA: string[] = [
  'tienen', 'tienes', 'tendran', 'tendras', 'tendra', 'hay', 'habra', 'para', 'de', 'del', 'la', 'el', 'los', 'las',
  'un', 'una', 'unos', 'unas', 'buen', 'buenos', 'buena', 'buenas', 'dia', 'dias', 'tarde', 'tardes', 'noche', 'noches',
  'hola', 'que', 'con', 'en', 'por', 'favor', 'gracias', 'me', 'mi', 'su', 'algo', 'alguna', 'alguno', 'algun',
  'pieza', 'piezas', 'busco', 'buscan', 'quiero', 'disponible', 'disponibles', 'si', 'como', 'tipo', 'a', 'al'
];

/** Sin acentos ni mayúsculas (la ñ se queda como n). */
export function normalizarBusqueda(texto: string | null | undefined): string {
  return String(texto || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

/** Singular sencillo: "pulseras" → "pulsera", "collares" → "collar", "cruces" → "cruz". */
export function singularBusqueda(w: string): string {
  if (w.length > 4 && /[nlrdz]es$/.test(w)) return w.slice(0, -2);
  if (w.length > 4 && /ces$/.test(w)) return w.slice(0, -3) + 'z';
  if (w.length > 3 && w.endsWith('s')) return w.slice(0, -1);
  return w;
}

const _ignoradasBusqueda = new Set(PALABRAS_IGNORADAS_BUSQUEDA.map(normalizarBusqueda));
const _gruposBusqueda = SINONIMOS_BUSQUEDA.map(g => [...new Set(g.map(x => singularBusqueda(normalizarBusqueda(x).trim())))]);

/** Las alternativas de una palabra (ella misma y sus sinónimos), ya normalizadas. */
export function sinonimosDe(palabra: string): string[] {
  const w = singularBusqueda(normalizarBusqueda(palabra));
  const grupo = _gruposBusqueda.find(g => g.includes(w));
  return grupo ? grupo : [w];
}

/**
 * Lo que se busca. "y", "o" y las comas separan piezas distintas ("dije de
 * cruz y medalla de la Virgen" = dos búsquedas). En cada una, la pieza debe
 * cumplir TODAS sus palabras (cada palabra con sus sinónimos).
 *   palabras: las que quedaron, tal como se escribieron (para mostrar y para el link).
 *   partes: [[ [alternativas de la palabra 1], [de la palabra 2], … ], …]
 */
export function interpretarBusqueda(texto: string | null | undefined): Busqueda {
  const partesTexto = String(texto || '').replace(/[¿?¡!.;:"“”«»()]/g, ' ').split(/,|\s+y\s+|\s+o\s+/i);
  const partes: string[][][] = [];
  const palabras: string[] = [];
  partesTexto.forEach((parte) => {
    const grupos: string[][] = [];
    const vistas = new Set<string>();
    parte.split(/\s+/).filter(Boolean).forEach(original => {
      const w = normalizarBusqueda(original).replace(/[^a-z0-9ñ#-]/g, '');
      if (!w || _ignoradasBusqueda.has(w)) return;
      const alternativas = sinonimosDe(w);
      const llave = alternativas.join('|');
      if (vistas.has(llave)) return;
      vistas.add(llave);
      grupos.push(alternativas);
      palabras.push(original.replace(/[^\p{L}\p{N}#-]/gu, ''));
    });
    if (grupos.length) {
      if (partes.length && palabras.length > grupos.length) palabras.splice(palabras.length - grupos.length, 0, 'y');
      partes.push(grupos);
    }
  });
  return { partes, palabras, texto: palabras.join(' ') };
}

/** ¿El texto de la pieza cumple la búsqueda? (vacía = sí) */
export function coincideBusqueda(textoPieza: string, busqueda: Busqueda | null | undefined): boolean {
  if (!busqueda || !busqueda.partes.length) return true;
  const donde = normalizarBusqueda(textoPieza);
  return busqueda.partes.some(grupos => grupos.every(alternativas => alternativas.some(a => donde.includes(a))));
}
