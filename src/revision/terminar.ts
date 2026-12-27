// "Terminar" un mueble en la Revisión del inventario, sin borrar lo que no se contó.
//
// Antes: Terminar reemplazaba las ubicaciones de TODOS los espacios del mueble con
// lo contado espacio por espacio; lo contado en "Todo el mueble" no cuenta como
// ubicación, así que un mueble contado solo así quedaba VACÍO en Vitrinas.
//
// Ahora: solo se reemplazan los espacios que SÍ se contaron uno por uno (algún
// conteo > 0 ahí). Lo contado en "Todo el mueble" y los espacios sin conteo no
// tocan las ubicaciones. Antes de cambiar nada se guarda un respaldo de cómo
// estaban esas piezas, para poder regresarlas (solo Administración).
import type { Mueble, UbicacionPieza } from '../ubicaciones/modelo';
import { ubicacionesDeMueble, type Conteo } from './modelo';

/** Respaldo de ubicaciones (fuera de la revisión: la regla general brillo[A-Z]* ya lo permite). */
export const COL_RESPALDO_UBICACIONES = 'brilloRespaldosUbicaciones';
export const idRespaldo = (revId: string, muebleId: string, parte: number) => `${revId}__${muebleId}__${parte}`;
/** Piezas (renglones) por documento de respaldo. */
export const PIEZAS_POR_PARTE = 300;

export interface PiezaRespaldo { productoId: string; varianteId: string; lugares: Record<string, number> }
export interface RespaldoUbicaciones {
  revId: string;
  muebleId: string;
  parte: number;
  /** Espacios respaldados en esta parte (como estaban antes de Terminar). */
  espacios: string[];
  piezas: PiezaRespaldo[];
  en: string;
  por: string;
  regresadoEn?: string;
  regresadoPor?: string;
}

/** Espacios del mueble que se contaron uno por uno en esta revisión (algún conteo > 0 ahí). */
export function espaciosContados(m: Pick<Mueble, 'espacios'>, conteos: Pick<Conteo, 'porEspacio'>[]): string[] {
  return m.espacios.map(e => e.id).filter(id => conteos.some(c => (Number(c.porEspacio?.[id]) || 0) > 0));
}

/** Lo que Terminar va a hacer: qué espacios reemplaza y con qué piezas. */
export function planTerminar(m: Pick<Mueble, 'espacios'>, conteos: Conteo[]) {
  const espacios = espaciosContados(m, conteos);
  const enEspacios = new Set(espacios);
  const piezas = ubicacionesDeMueble({ espacios: m.espacios.filter(e => enEspacios.has(e.id)) }, conteos);
  return { espacios, piezas, soloTodoElMueble: espacios.length === 0 };
}

/** Piezas ubicadas hoy en esos espacios que NO se contaron ahí (se quitarían al Terminar), por espacio. */
export function quitadasAlTerminar(
  actuales: Pick<UbicacionPieza, 'productoId' | 'varianteId' | 'lugares'>[],
  espacios: string[],
  piezas: { productoId: string; varianteId: string; porEspacio: Record<string, number> }[]
): { total: number; porEspacio: Record<string, number> } {
  const nuevas = new Map(piezas.map(p => [`${p.productoId}__${p.varianteId}`, p.porEspacio]));
  const porEspacio: Record<string, number> = {};
  for (const u of actuales) {
    const n = nuevas.get(`${u.productoId}__${u.varianteId}`) ?? {};
    for (const e of espacios) {
      const menos = (Number(u.lugares?.[e]) || 0) - (Number(n[e]) || 0);
      if (menos > 0) porEspacio[e] = (porEspacio[e] ?? 0) + menos;
    }
  }
  return { total: Object.values(porEspacio).reduce((s, n) => s + n, 0), porEspacio };
}

/** Respaldo de cómo estaban las piezas en esos espacios, en partes. */
export function armarRespaldo(
  revId: string, muebleId: string, espacios: string[], actuales: Pick<UbicacionPieza, 'productoId' | 'varianteId' | 'lugares'>[],
  por: string, en: string, primeraParte = 0
): RespaldoUbicaciones[] {
  const dentro = new Set(espacios);
  const piezas: PiezaRespaldo[] = actuales.flatMap(u => {
    const lugares = Object.fromEntries(Object.entries(u.lugares ?? {}).filter(([e, n]) => dentro.has(e) && (Number(n) || 0) > 0).map(([e, n]) => [e, Number(n)]));
    return Object.keys(lugares).length ? [{ productoId: u.productoId, varianteId: u.varianteId, lugares }] : [];
  });
  const partes: RespaldoUbicaciones[] = [];
  for (let i = 0; i === 0 || i < piezas.length; i += PIEZAS_POR_PARTE) {
    const parte = primeraParte + partes.length;
    partes.push({ revId, muebleId, parte, espacios: partes.length ? [] : espacios, piezas: piezas.slice(i, i + PIEZAS_POR_PARTE), en, por });
  }
  // Los espacios van en todas las partes del mismo lote (para saber cuáles regresar aunque falte una).
  return partes.map(p => ({ ...p, espacios }));
}

/** Junta las partes: qué espacios regresar y cómo estaba cada pieza ahí. */
export function deRespaldo(partes: Pick<RespaldoUbicaciones, 'espacios' | 'piezas'>[]): {
  espacios: string[]; piezas: { productoId: string; varianteId: string; porEspacio: Record<string, number> }[]; total: number;
} {
  const espacios = [...new Set(partes.flatMap(p => p.espacios))];
  const porPieza = new Map<string, { productoId: string; varianteId: string; porEspacio: Record<string, number> }>();
  for (const p of partes) for (const x of p.piezas) {
    const k = `${x.productoId}__${x.varianteId}`;
    const y = porPieza.get(k) ?? { productoId: x.productoId, varianteId: x.varianteId, porEspacio: {} };
    for (const [e, n] of Object.entries(x.lugares)) y.porEspacio[e] = (y.porEspacio[e] ?? 0) + n;
    porPieza.set(k, y);
  }
  const piezas = [...porPieza.values()];
  return { espacios, piezas, total: piezas.reduce((s, p) => s + Object.values(p.porEspacio).reduce((a, b) => a + b, 0), 0) };
}
