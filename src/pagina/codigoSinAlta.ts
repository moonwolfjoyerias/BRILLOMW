// Códigos sin alta: al escanear (Revisión del inventario o Vitrinas → Agregar)
// un código que no es de ningún producto, se guarda para que Administración lo
// resuelva: dar de alta el producto, ligar el código a uno que ya existe o
// descartarlo. A quien escanea solo se le pide apartar la pieza.
import { limpiarCodigo, normalCodigo } from './codigoProducto';
import { codigosDe, type Producto } from './producto';

export const PREFIJO_SIN_ALTA = 'sinalta__';
export const textoSinAlta = (codigo: string) => `Código sin registrar: ${codigo}. Aparta esta pieza y entrégala a Admin.`;

/** Lo escrito o leído parece un código y no un nombre: sin espacios, con algún número y de 4 o más letras. */
export const pareceCodigo = (t: string) => { const x = t.trim(); return x.length >= 4 && !/\s/.test(x) && /\d/.test(x); };

/** El código como se guarda (sin prefijo del lector, sin espacios, en mayúsculas). */
export const codigoSinAlta = (texto: string) => limpiarCodigo(texto).slice(0, 60);

/** Parte segura para un id de documento (mismo código = mismo id). */
export const claveCodigo = (codigo: string) => codigoSinAlta(codigo).replace(/[^A-Z0-9._#-]+/g, '-') || 'SIN-CODIGO';

export type ComoSeResolvio = 'alta' | 'ligado' | 'descartado';
export interface ResueltoSinAlta { como: ComoSeResolvio; productoId?: string; varianteId?: string; motivo?: string; por: string; en: string }

/** Revisión: brilloRevisionesInventario/{rev}/conteos/sinalta__{código}. No es un producto. */
export interface ConteoSinAlta {
  tipo: 'sin_alta';
  codigo: string;
  /** Veces que se escaneó (en total). */
  total: number;
  /** espacioId (o "{mueble}__todo") → veces. */
  porEspacio: Record<string, number>;
  contadoEnPorEspacio: Record<string, string>;
  primeraVez: { por: string; en: string };
  contadoPor: string;
  contadoEn: string;
  resuelto?: ResueltoSinAlta;
}

export const idConteoSinAlta = (codigo: string) => `${PREFIJO_SIN_ALTA}${claveCodigo(codigo)}`;
export const esSinAlta = (d: unknown): d is ConteoSinAlta => !!d && typeof d === 'object' && (d as { tipo?: unknown }).tipo === 'sin_alta';
export const sinAltaPendiente = (d: Pick<ConteoSinAlta, 'total' | 'resuelto'>) => !d.resuelto && d.total > 0;

/** Suma un escaneo al renglón (o lo crea). Pura. */
export function sumarSinAlta(actual: ConteoSinAlta | null, codigo: string, espacioId: string, por: string, ahoraIso: string): ConteoSinAlta {
  const previo = actual && !actual.resuelto ? actual : null;
  const porEspacio = { ...(previo?.porEspacio ?? {}) };
  porEspacio[espacioId] = (porEspacio[espacioId] ?? 0) + 1;
  return {
    tipo: 'sin_alta', codigo: codigoSinAlta(codigo), porEspacio,
    contadoEnPorEspacio: { ...(previo?.contadoEnPorEspacio ?? {}), [espacioId]: ahoraIso },
    total: Object.values(porEspacio).reduce((a, b) => a + b, 0),
    primeraVez: previo?.primeraVez ?? { por, en: ahoraIso },
    contadoPor: por, contadoEn: ahoraIso
  };
}

/** ¿El producto ya tiene ese código (en el código, los extra o una variante)? */
export const tieneCodigo = (p: Pick<Producto, 'codigo' | 'codigosExtra' | 'variantes'>, codigo: string) =>
  codigosDe(p).some(c => normalCodigo(c) === normalCodigo(codigo));

/**
 * Cambios para ligar el código al producto (Pura):
 * - 'extra': se agrega a codigosExtra.
 * - 'variante': queda como código de esa variante (solo si la variante no tiene uno).
 * null = el producto ya tiene ese código (no hay que cambiar nada).
 */
export function ligarCodigo(
  p: Pick<Producto, 'codigo' | 'codigosExtra' | 'variantes'>, crudo: Record<string, unknown>, codigo: string, donde: 'extra' | 'variante', varianteId?: string
): { codigosExtra: string[] } | { variantes: Record<string, unknown>[] } | null | { error: string } {
  const c = codigoSinAlta(codigo);
  if (!c) return { error: 'Falta el código.' };
  if (tieneCodigo(p, c)) return null;
  if (donde === 'extra') return { codigosExtra: [...(p.codigosExtra ?? []), c] };
  const v = p.variantes.find(x => x.id === varianteId);
  if (!v) return { error: 'Elige la variante.' };
  if ((v.codigo ?? '').trim()) return { error: `Esa variante ya tiene el código ${v.codigo}: agrégalo en códigos extra.` };
  const crudas = Array.isArray(crudo.variantes) ? (crudo.variantes as Record<string, unknown>[]) : [];
  return { variantes: crudas.map(x => (x.id === varianteId ? { ...x, codigo: c } : x)) };
}

/** Variante donde se cuentan las piezas: la elegida, la que tiene ese código, la única o la primera. */
export function varianteParaCodigo(p: Pick<Producto, 'codigo' | 'codigosExtra' | 'variantes'>, codigo: string, elegida?: string): string | null {
  if (elegida && p.variantes.some(v => v.id === elegida)) return elegida;
  const porCodigo = p.variantes.find(v => v.codigo && normalCodigo(v.codigo) === normalCodigo(codigo));
  return porCodigo?.id ?? p.variantes[0]?.id ?? null;
}
