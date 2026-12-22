// Códigos de anillo que traen la talla: lo que va entre "#" y las letras
// finales es la talla.
//
//   ANIX001258088#8XP   →  base ANIX001258088XP · talla 8
//   ANIR2611180001#6.5XP →  base ANIR2611180001XP · talla 6.5
//
// La base es el código del anillo sin "#talla": así se juntan todas sus
// tallas en un solo producto (una variante por talla, con su código completo).
import { quitarPrefijoAim } from './codigoProducto';
import type { Producto, VarianteProducto } from './producto';

export interface CodigoTalla {
  /** Código del anillo sin la talla (en mayúsculas, sin espacios). */
  base: string;
  /** La talla como se guarda en la variante ("8", "6.5"). */
  talla: string;
  /** El código completo, limpio (mayúsculas, sin espacios). */
  codigo: string;
}

const CON_TALLA = /^(.+?)#(\d{1,2}(?:[.,]\d{1,2})?)([A-Z]*)$/;

/** null si el código no trae talla ("#"). Sin importar mayúsculas, espacios ni el prefijo del lector. */
export function leerCodigoTalla(texto: string): CodigoTalla | null {
  const codigo = quitarPrefijoAim(texto ?? '').replace(/\s+/g, '').toUpperCase();
  const m = CON_TALLA.exec(codigo);
  if (!m) return null;
  return { base: m[1] + m[3], talla: normalTalla(m[2]), codigo };
}

/** La base de cualquier código: sin talla si la trae; si no, el código limpio. */
export const baseDeCodigo = (c: string) => leerCodigoTalla(c)?.base ?? quitarPrefijoAim(c ?? '').replace(/\s+/g, '').toUpperCase();

/** "Talla 8", "8,0", "08" → "8"; "6,5" → "6.5". Lo que no es número se deja como está. */
export function normalTalla(t: string): string {
  const s = String(t ?? '').trim().replace(/^talla\s*/i, '').replace(',', '.');
  if (/^\d+(\.\d+)?$/.test(s)) return String(Number(s));
  return s;
}

/** ¿Las dos son la misma talla? ("8" = "8.0" = "Talla 8"). Vacía nunca coincide. */
export const mismaTalla = (a: string, b: string) => {
  const x = normalTalla(a);
  return !!x && x.toUpperCase() === normalTalla(b).toUpperCase();
};

type ConCodigos = Pick<Producto, 'codigo' | 'codigosExtra' | 'variantes'> & { codigoAronium?: string };

/** ¿Este producto es (o tiene tallas de) el anillo con esa base? */
export function esDelAnillo(p: ConCodigos, base: string): boolean {
  const b = base.toUpperCase();
  if (!b) return false;
  const codigos = [p.codigo, ...(p.codigosExtra ?? []), p.codigoAronium ?? '', ...p.variantes.map(v => v.codigo ?? '')];
  return codigos.some(c => !!c?.trim() && baseDeCodigo(c) === b);
}

/** Productos de BRILLO del anillo con esa base (más de uno = está separado por talla). */
export const productosDelAnillo = <P extends ConCodigos>(productos: P[], base: string): P[] => productos.filter(p => esDelAnillo(p, base));

/** La talla que dice el código del producto (separado por talla: "ANIX…#7XP"). */
export const tallaDeProducto = (p: Pick<Producto, 'codigo'>) => leerCodigoTalla(p.codigo)?.talla ?? '';

/**
 * Las variantes del producto con su talla: si es un producto de una sola
 * talla (su código la trae) y su única variante no tiene talla, esa variante
 * es de esa talla (y su código, el del producto).
 */
export function variantesConTalla(p: Pick<Producto, 'codigo' | 'variantes'>): VarianteProducto[] {
  const t = leerCodigoTalla(p.codigo);
  if (t && p.variantes.length === 1 && !p.variantes[0].talla.trim()) {
    const v = p.variantes[0];
    return [{ ...v, talla: t.talla, codigo: v.codigo || t.codigo }];
  }
  return p.variantes.map(v => ({ ...v }));
}

/** La variante de esa talla (por su código completo o por la talla). */
export function varianteDeTalla(variantes: VarianteProducto[], t: CodigoTalla): VarianteProducto | undefined {
  return variantes.find(v => v.codigo && quitarPrefijoAim(v.codigo).replace(/\s+/g, '').toUpperCase() === t.codigo)
    ?? variantes.find(v => mismaTalla(v.talla, t.talla) && (!v.codigo || baseDeCodigo(v.codigo) === t.base));
}

/**
 * Nombre del anillo sin la talla. Con varios renglones: las palabras que
 * comparten todos. Al final se quita "#8", "T8", "TALLA 8" o un "8" suelto.
 */
export function nombreSinTalla(nombres: string[], tallas: string[]): string {
  const limpios = nombres.map(n => n.trim().replace(/\s+/g, ' ')).filter(Boolean);
  if (!limpios.length) return '';
  let nombre = limpios[0];
  if (limpios.length > 1) {
    const palabras = limpios.map(n => n.split(' '));
    const comun: string[] = [];
    for (let i = 0; i < palabras[0].length; i++) {
      const w = palabras[0][i];
      if (palabras.every(p => p[i]?.toUpperCase() === w.toUpperCase())) comun.push(w);
      else break;
    }
    if (comun.length) nombre = comun.join(' ');
  }
  const ts = [...new Set(tallas.map(normalTalla).filter(Boolean))];
  const quitar = (n: string) => {
    for (const t of ts) {
      const tt = t.replace('.', '[.,]');
      const r = new RegExp(`\\s*(?:#|\\bT(?:ALLA)?\\.?\\s*|\\bNO\\.?\\s*)?0*${tt}$`, 'i');
      if (r.test(n) && n.replace(r, '').trim()) return n.replace(r, '');
    }
    return n;
  };
  nombre = quitar(nombre).replace(/\s*(?:#|\bT(?:ALLA)?\.?)$/i, '').trim();
  return nombre || limpios[0];
}

export interface TallaFaltante<P> {
  /** El anillo (si está separado por talla, el primero; ver `productos`). */
  producto: P;
  /** Todos los productos de ese anillo en BRILLO. */
  productos: P[];
  talla: string;
  codigo: string;
}

/**
 * El código trae talla, el anillo existe en BRILLO, pero no tiene esa talla
 * (úsese cuando buscarPorCodigo no encontró nada).
 */
export function tallaFaltante<P extends ConCodigos>(productos: P[], texto: string): TallaFaltante<P> | null {
  const t = leerCodigoTalla(texto);
  if (!t) return null;
  const del = productosDelAnillo(productos, t.base);
  if (!del.length) return null;
  if (del.some(p => varianteDeTalla(variantesConTalla(p), t))) return null;
  return { producto: del[0], productos: del, talla: t.talla, codigo: t.codigo };
}

export const textoFaltaTalla = (talla: string) => `Este anillo no tiene talla ${talla} dada de alta.`;
