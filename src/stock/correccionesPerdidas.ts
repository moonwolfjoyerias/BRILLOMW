// "Correcciones que se perdieron al igualar" (solo Administración).
//
// Antes, "Corregir existencia" en el escaneo seguido (Vitrinas y Revisión de
// inventario) subía la existencia pero NO ubicaba la pieza. Al aplicar
// "Igualar existencia a lo contado", esa pieza no estaba en ningún espacio
// y la existencia volvió a bajar. Aquí se buscan esos casos para que
// Administración decida, renglón por renglón, si suma la pieza de vuelta.
//
// Todo puro (se prueba sin Firebase). Esta pantalla NUNCA cambia nada sola.
import type { Celda, Hoja } from '../exportar/xlsx';
import { TIPO_CONTEO } from './igualar';
import type { MovimientoStock } from './modelo';

export const NOTAS_CORRECCION = ['Corrección desde escaneo seguido', 'Corrección desde revisión seguida'];
export const MOTIVO_RECUPERADO = 'Recuperado de corrección al escanear';
export const COL_REVISADAS = 'brilloCorreccionesRevisadas';
export const idRevisada = (productoId: string, varianteId: string) => `${productoId}__${varianteId}`;

export interface CorteParaRevisar { id: string; corteMs: number; estado: string; creadoEn: string; aplicadoEn?: string }
export interface Revisada { productoId: string; varianteId: string; corteId: string; por: string; en: string }

export interface CorreccionPerdida {
  productoId: string; varianteId: string; producto: string; codigo: string; variante: string;
  /** La última corrección antes del corte. */
  corrigioA: number; corrigioPor: string; corrigioEn: string;
  /** Lo que dejó Igualar y cuánto bajó. */
  igualarDejo: number; bajo: number;
  /** Lo que ya se sumó después con "Sumar a la existencia". */
  recuperado: number;
  /** Cantidad sugerida: lo que bajó menos lo ya sumado (0 o más). */
  sugerido: number;
}

/** El corte aplicado más reciente (null si no hay). */
export function corteAplicadoReciente<C extends CorteParaRevisar>(cortes: C[]): C | null {
  const aplicados = cortes.filter(c => c.estado === 'aplicado');
  aplicados.sort((a, b) => (b.aplicadoEn ?? b.creadoEn).localeCompare(a.aplicadoEn ?? a.creadoEn));
  return aplicados[0] ?? null;
}

const clave = (m: Pick<MovimientoStock, 'productoId' | 'varianteId'>) => idRevisada(m.productoId, m.varianteId);
const ms = (iso: string) => Date.parse(iso) || 0;
const textoTalla = (t: string) => { const n = Number(String(t).replace(/^.*?(\d+(?:[.,]\d+)?)\s*$/, '$1').replace(',', '.')); return Number.isFinite(n) ? n : Infinity; };

/**
 * Variantes con una corrección al escanear ANTES del corte y a las que el
 * ajuste de Igualar de ese corte BAJÓ. Una variante que Igualar subió o no
 * tocó no sale.
 */
export function correccionesPerdidas(corte: Pick<CorteParaRevisar, 'id' | 'corteMs'>, movimientos: MovimientoStock[]): CorreccionPerdida[] {
  const correcciones = new Map<string, MovimientoStock>();
  for (const m of movimientos) {
    if (!m.nota || !NOTAS_CORRECCION.includes(m.nota) || ms(m.fecha) >= corte.corteMs) continue;
    const k = clave(m);
    const antes = correcciones.get(k);
    if (!antes || ms(m.fecha) > ms(antes.fecha)) correcciones.set(k, m);
  }
  // Ajustes de Igualar de ese corte (si se continuó, puede haber más de uno por variante).
  const conteo = new Map<string, { cantidad: number; ultimo: MovimientoStock }>();
  for (const m of movimientos) {
    if (m.tipo !== TIPO_CONTEO || m.referencia !== corte.id) continue;
    const k = clave(m);
    const x = conteo.get(k);
    conteo.set(k, { cantidad: (x?.cantidad ?? 0) + (Number(m.cantidad) || 0), ultimo: !x || ms(m.fecha) >= ms(x.ultimo.fecha) ? m : x.ultimo });
  }
  const recuperado = new Map<string, number>();
  for (const m of movimientos) {
    if (m.tipo !== 'entrada' || m.motivo !== MOTIVO_RECUPERADO || ms(m.fecha) < corte.corteMs) continue;
    recuperado.set(clave(m), (recuperado.get(clave(m)) ?? 0) + (Number(m.cantidad) || 0));
  }
  const out: CorreccionPerdida[] = [];
  for (const [k, c] of conteo) {
    const corr = correcciones.get(k);
    if (!corr || c.cantidad >= 0) continue;
    const bajo = -c.cantidad;
    const yaSumado = recuperado.get(k) ?? 0;
    out.push({
      productoId: corr.productoId, varianteId: corr.varianteId, producto: corr.producto, codigo: corr.codigo, variante: corr.variante,
      corrigioA: Number(corr.despues ?? 0), corrigioPor: corr.por, corrigioEn: corr.fecha,
      igualarDejo: Number(c.ultimo.despues ?? 0), bajo, recuperado: yaSumado, sugerido: Math.max(0, bajo - yaSumado)
    });
  }
  return out.sort((a, b) => a.producto.localeCompare(b.producto, 'es') || textoTalla(a.variante) - textoTalla(b.variante) || a.variante.localeCompare(b.variante, 'es'));
}

/** Problema con "Sumar a la existencia" (null si se puede). */
export function problemaSumar(cantidad: number, motivo: string): string | null {
  if (!Number.isInteger(cantidad) || cantidad <= 0) return 'Escribe cuántas piezas sumar (número entero mayor a 0).';
  if (!motivo.trim()) return 'Escribe el motivo.';
  return null;
}

/** Lo de hoy de cada renglón (para la pantalla y el Excel). */
export interface HoyDeCorreccion { existencia: number | null; ubicadas: number; espacios: string[] }

/** Excel de la lista. */
export function hojaCorrecciones(filas: CorreccionPerdida[], hoy: (f: CorreccionPerdida) => HoyDeCorreccion, revisada: (f: CorreccionPerdida) => Revisada | undefined, fecha: (iso: string) => string): Hoja {
  return {
    nombre: 'Correcciones perdidas',
    columnas: [
      { titulo: 'Producto', ancho: 36 }, { titulo: 'Código', ancho: 16, texto: true }, { titulo: 'Variante', ancho: 16 },
      { titulo: 'Corrigió a', ancho: 11 }, { titulo: 'Quién corrigió', ancho: 18 }, { titulo: 'Cuándo', ancho: 18 },
      { titulo: 'Igualar la dejó en', ancho: 16 }, { titulo: 'Bajó', ancho: 8 }, { titulo: 'Ya sumado', ancho: 10 },
      { titulo: 'Existencia hoy', ancho: 14 }, { titulo: 'Ubicadas hoy', ancho: 13 }, { titulo: 'Espacios', ancho: 36 }, { titulo: 'Revisado', ancho: 26 }
    ],
    filas: filas.map((f): Celda[] => {
      const h = hoy(f); const r = revisada(f);
      return [f.producto, f.codigo, f.variante, f.corrigioA, f.corrigioPor, fecha(f.corrigioEn), f.igualarDejo, f.bajo, f.recuperado,
        h.existencia ?? '', h.ubicadas, h.espacios.join(', '), r ? `${r.por} · ${fecha(r.en)}` : ''];
    })
  };
}
