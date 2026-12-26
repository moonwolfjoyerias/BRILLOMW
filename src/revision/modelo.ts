// Revisión de inventario: contar la tienda vitrina por vitrina (escaneando o
// tecleando el código) y comparar contra la existencia TOTAL de la tienda.
//
// brilloRevisionesInventario/{id}               la revisión y el estado de cada mueble
// brilloRevisionesInventario/{id}/conteos/{productoId}__{varianteId}
//                                                lo contado de esa variante, por espacio
// brilloRevisionesInventario/_actual            { abierta: id | null } — solo UNA abierta
//
// Cada escaneo se guarda al momento en Firestore (no en el aparato).
//
// Compensación por ventas: con cada escaneo se guarda la existencia del
// sistema en ese momento (por espacio y la última). La diferencia NO se
// calcula contra la existencia al cerrar: una venta después de contar no
// crea una diferencia falsa. Si la misma pieza se contó en varios espacios
// en momentos distintos y entre esos conteos se vendió (o entró) algo, no hay
// forma de saber si salió de lo ya contado o de lo que faltaba contar: el
// total correcto puede ser cualquiera entre la existencia más baja y la más
// alta de esos momentos. BRILLO acepta cualquier total dentro de ese rango y
// solo marca como diferencia lo que queda fuera (ver diferenciaDeConteo).
import type { Mueble, Plano } from '../ubicaciones/modelo';
import { esTallaNueva, type TallaNueva } from '../pagina/tallaNueva';

export const COL_REVISIONES = 'brilloRevisionesInventario';
export const SUB_CONTEOS = 'conteos';
export const DOC_ACTUAL = '_actual';

export type EstadoRevision = 'abierta' | 'cerrada' | 'cancelada';
export type EstadoMueble = 'pendiente' | 'contando' | 'terminada';

export interface MuebleRevision { estado: EstadoMueble; por?: string; terminadaEn?: string }

export interface Revision {
  id: string;
  estado: EstadoRevision;
  iniciadaPor: string;
  iniciadaEn: string;
  cerradaPor?: string;
  cerradaEn?: string;
  muebles: Record<string, MuebleRevision>;
}

export interface Conteo {
  productoId: string;
  varianteId: string;
  codigo: string;
  nombre: string;
  /** Color/talla de la variante ("" si es única). */
  variante: string;
  /** espacioId (o "{mueble}__todo") → piezas contadas. */
  porEspacio: Record<string, number>;
  /** Existencia del sistema en el último escaneo de cada espacio. */
  existenciaPorEspacio: Record<string, number>;
  /** Hora del último escaneo de cada espacio. */
  contadoEnPorEspacio: Record<string, string>;
  total: number;
  /** Último escaneo (de cualquier espacio). */
  contadoEn: string;
  contadoPor: string;
  /** Existencia del sistema en el último escaneo. */
  existenciaAlContar: number;
  /** "Talla por revisar": varianteId provisional ("nueva__8"); la talla como se escribió o venía en el código. */
  tallaNueva?: TallaNueva;
  /** Talla por revisar ya resuelta por Administración (el conteo quedó en 0 y pasó a `varianteId`, si aplica). */
  tallaResuelta?: { como: 'creada' | 'existente' | 'descartada'; varianteId?: string; motivo?: string; por: string; en: string };
}

export const idConteo = (productoId: string, varianteId: string) => `${productoId}__${varianteId}`;

/** "Todo el mueble": para contar sin ir espacio por espacio. */
export const SUFIJO_TODO = '__todo';
export const espacioTodo = (muebleId: string) => `${muebleId}${SUFIJO_TODO}`;
export const esEspacioTodo = (id: string) => id.endsWith(SUFIJO_TODO);

export type CambioConteo = { sumar: number } | { fijar: number };

export interface DatosPieza { productoId: string; varianteId: string; codigo: string; nombre: string; variante: string; tallaNueva?: TallaNueva }

/** Talla por revisar con piezas contadas (sin resolver). */
export const esTallaPorRevisar = (c: Pick<Conteo, 'varianteId' | 'total'>) => esTallaNueva(c.varianteId) && c.total > 0;

/** Aplica un escaneo (+1), un −/+ o una cantidad escrita a un espacio. Pura. */
export function aplicarCambio(
  actual: Conteo | null, pieza: DatosPieza, espacioId: string, cambio: CambioConteo,
  existencia: number, ahoraIso: string, por: string
): { ok: true; conteo: Conteo } | { ok: false; error: string } {
  const porEspacio = { ...(actual?.porEspacio ?? {}) };
  const antes = Number(porEspacio[espacioId]) || 0;
  const nuevo = 'sumar' in cambio ? antes + cambio.sumar : cambio.fijar;
  if (!Number.isInteger(nuevo) || ('sumar' in cambio && !Number.isInteger(cambio.sumar))) return { ok: false, error: 'Escribe un número entero.' };
  if (nuevo < 0) return { ok: false, error: 'No puede quedar en menos de 0.' };
  if (nuevo > 9999) return { ok: false, error: 'Revisa la cantidad.' };
  if (nuevo === 0) delete porEspacio[espacioId]; else porEspacio[espacioId] = nuevo;
  const existenciaPorEspacio = { ...(actual?.existenciaPorEspacio ?? {}) };
  const contadoEnPorEspacio = { ...(actual?.contadoEnPorEspacio ?? {}) };
  if (nuevo === 0) { delete existenciaPorEspacio[espacioId]; delete contadoEnPorEspacio[espacioId]; }
  else { existenciaPorEspacio[espacioId] = existencia; contadoEnPorEspacio[espacioId] = ahoraIso; }
  const total = Object.values(porEspacio).reduce((s, n) => s + n, 0);
  return {
    ok: true,
    conteo: {
      // Lo que ya tenía (p. ej. "¿Dónde está?" del reporte) se conserva.
      ...(actual ?? {}), ...pieza, porEspacio, existenciaPorEspacio, contadoEnPorEspacio, total,
      contadoEn: ahoraIso, contadoPor: por, existenciaAlContar: existencia
    }
  };
}

/** Color en pantalla: lo contado en toda la revisión contra lo que hay en el sistema ahora. */
export type ColorConteo = 'ok' | 'falta' | 'sobra';
export function colorConteo(totalContado: number, sistema: number): ColorConteo {
  return totalContado === sistema ? 'ok' : totalContado < sistema ? 'falta' : 'sobra';
}

/**
 * Diferencia de una variante contada, con la compensación por ventas (ver el
 * comentario de arriba). `esperadoMin`/`esperadoMax`: la existencia más baja y
 * más alta en los momentos en que se contó cada espacio.
 */
export function diferenciaDeConteo(c: Pick<Conteo, 'total' | 'porEspacio' | 'existenciaPorEspacio' | 'existenciaAlContar'>): {
  diferencia: number; esperado: number; esperadoMin: number; esperadoMax: number; compensada: boolean;
} {
  const momentos = Object.keys(c.porEspacio)
    .filter(e => (c.porEspacio[e] ?? 0) > 0 && Number.isFinite(c.existenciaPorEspacio?.[e]))
    .map(e => Number(c.existenciaPorEspacio[e]));
  const valores = momentos.length ? momentos : [Number(c.existenciaAlContar) || 0];
  const min = Math.min(...valores);
  const max = Math.max(...valores);
  const esperado = c.total < min ? min : c.total > max ? max : c.total;
  return { diferencia: c.total - esperado, esperado, esperadoMin: min, esperadoMax: max, compensada: min !== max };
}

/** Revisión nueva: todos los muebles del plano en "pendiente". */
export function nuevaRevision(id: string, plano: Pick<Plano, 'muebles'>, por: string, ahoraIso: string): Revision {
  return {
    id, estado: 'abierta', iniciadaPor: por, iniciadaEn: ahoraIso,
    muebles: Object.fromEntries(plano.muebles.map(m => [m.id, { estado: 'pendiente' as const }]))
  };
}

/** Piezas contadas en un mueble (todos sus espacios y "todo el mueble"). */
export function piezasContadasEnMueble(m: Pick<Mueble, 'id' | 'espacios'>, conteos: Pick<Conteo, 'porEspacio'>[]): number {
  const ids = new Set([...m.espacios.map(e => e.id), espacioTodo(m.id)]);
  return conteos.reduce((s, c) => s + Object.entries(c.porEspacio).reduce((x, [e, n]) => x + (ids.has(e) ? n : 0), 0), 0);
}

/** Texto del botón cuando hay una revisión abierta: "Continuar revisión (Vitrina 3 · 2 de 11 terminadas)". */
export function textoContinuar(plano: Pick<Plano, 'muebles'>, r: Pick<Revision, 'muebles'>): string {
  const total = plano.muebles.length;
  const terminadas = plano.muebles.filter(m => r.muebles[m.id]?.estado === 'terminada').length;
  const actual = plano.muebles.find(m => r.muebles[m.id]?.estado === 'contando') ?? plano.muebles.find(m => r.muebles[m.id]?.estado !== 'terminada');
  return actual
    ? `Continuar revisión (${actual.nombre} · ${terminadas} de ${total} terminadas)`
    : `Continuar revisión (${terminadas} de ${total} terminadas)`;
}

export const NOMBRE_ESTADO_MUEBLE: Record<EstadoMueble, string> = { pendiente: 'Pendiente', contando: 'Contando', terminada: 'Terminada' };

/** Lo contado en un mueble, por pieza y espacio real (sin "todo el mueble"), para guardarlo en el plano. */
export function ubicacionesDeMueble(m: Pick<Mueble, 'espacios'>, conteos: Conteo[]): { productoId: string; varianteId: string; porEspacio: Record<string, number> }[] {
  const ids = new Set(m.espacios.map(e => e.id));
  return conteos
    // Las tallas por revisar no tienen variante todavía: se ubican cuando Administración las resuelve.
    .filter(c => !esTallaNueva(c.varianteId))
    .map(c => ({ productoId: c.productoId, varianteId: c.varianteId, porEspacio: Object.fromEntries(Object.entries(c.porEspacio).filter(([e, n]) => ids.has(e) && n > 0)) }))
    .filter(x => Object.keys(x.porEspacio).length > 0);
}

/** Revisión leída de Firestore (tolerante). */
export function normalizarRevision(id: string, d: Record<string, unknown> | undefined): Revision | null {
  if (!d || !['abierta', 'cerrada', 'cancelada'].includes(String(d.estado))) return null;
  const muebles = (d.muebles && typeof d.muebles === 'object' ? d.muebles : {}) as Record<string, MuebleRevision>;
  return {
    id, estado: d.estado as EstadoRevision, iniciadaPor: String(d.iniciadaPor ?? ''), iniciadaEn: String(d.iniciadaEn ?? ''),
    ...(d.cerradaPor ? { cerradaPor: String(d.cerradaPor) } : {}), ...(d.cerradaEn ? { cerradaEn: String(d.cerradaEn) } : {}),
    muebles
  };
}
