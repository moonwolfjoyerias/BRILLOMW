// Resúmenes de equipo: SOLO el cálculo (sin Firebase ni la pantalla), para
// poder correrlo en un Web Worker (resumenEquipo.worker.ts) o en el hilo
// principal. Las funciones son las mismas de siempre: se movieron aquí sin
// cambiar nada; resumenEquipo.ts las vuelve a exportar.
import {
  comisionesDelMes,
  mesKey,
  mesesConPuntos,
  puntosPeriodo,
  rangoDelMes,
  reglasPlan,
  subarbolConLinea,
  type ComisionPeriodo,
  type Miembro,
  type PuntosMes,
  type RangoKey
} from './modelo';

export const COL_RESUMEN = 'resumenEquipo';
export const COL_RESUMEN_META = 'resumenEquipoMeta';
export const DOC_HASHES = 'hashes';
export const MESES_RESUMEN = 6;
export const MESES_SI_ES_GRANDE = 3;
/** Meses de pointsHistory que quedan en `arbol` si el documento es muy grande. */
export const MESES_ARBOL_SI_ES_GRANDE = 6;
export const MAX_BYTES = 800 * 1024;
export const LOTE = 400;
/** Espera para juntar guardados seguidos del árbol (varias ventas) en una sola vuelta. */
export const ESPERA_MS = 60_000;
export const SIN_CUENTA = 'Sin cuenta';

/** Lo único que se usa de la cuenta (personas/). */
/** baja: la cuenta está dada de baja (sigue contando en puntos y comisiones; el portal solo la esconde de las listas). */
export interface CuentaResumen { id: string; nombre: string; telefono?: string; baja?: true }

export interface ComisionLineaResumen { linea: string; personas: number; puntos: number; tasa: number; bruta: number; iva: number; neta: number }
export interface ComisionPeriodoResumen { porLinea: ComisionLineaResumen[]; bruta: number; iva: number; neta: number; sinCompraMinima: boolean; compraMinima: number }
/** Mes por quincenas (hasta 2026-12): igual que siempre. */
export interface MesResumenQuincenal {
  mes: string;
  modo?: undefined;
  p1: number;
  p2: number;
  /** El rango que Plan MW muestra para el mes (el que se paga): logrado el mes anterior o capturado a mano. */
  rango: { key: string; nombre: string; manual: boolean };
  /** Solo si tiene equipo. */
  rangoLogrado?: { key: string; nombre: string };
  activas?: number;
  calificadas?: number;
  produccion?: { p1: number; p2: number; total: number };
  compraLider?: { p1: number; p2: number };
  comision?: { p1: ComisionPeriodoResumen; p2: ComisionPeriodoResumen; bruta: number; iva: number; neta: number };
}
/**
 * Plan 2027 (desde 2027-01): el mes completo, SIN p1/p2. `puntos` = p1 + p2.
 * produccion y compraLider son números del mes; comision trae un solo
 * periodo (`mes`) y, si Admin marcó "No hizo acompañamiento", neta = 0 con
 * el motivo en `sinAcompanamiento` (netaCalculada = lo que daría sin la marca).
 */
export interface MesResumenMensual {
  mes: string;
  modo: 'mensual';
  puntos: number;
  rango: { key: string; nombre: string; manual: boolean };
  rangoLogrado?: { key: string; nombre: string };
  activas?: number;
  calificadas?: number;
  produccion?: number;
  compraLider?: number;
  comision?: ComisionMensualResumen;
}
/** Comisión de un mes mensual: un solo periodo. p1/p2 NO existen en estos meses (tipo never). */
export interface ComisionMensualResumen { mes: ComisionPeriodoResumen; bruta: number; iva: number; neta: number; netaCalculada: number; sinAcompanamiento?: { motivo: string }; p1: never; p2: never }
export type MesResumen = MesResumenQuincenal | MesResumenMensual;
export type MesIntegrante =
  | { mes: string; modo?: undefined; p1: number; p2: number; activa: boolean; calificada: { p1: boolean; p2: boolean } }
  | { mes: string; modo: 'mensual'; puntos: number; activa: boolean; calificada: boolean };
export interface IntegranteResumen {
  nombre: string;
  linea: number;
  lider: string;
  telefono?: string;
  meses: MesIntegrante[];
}
/**
 * Una persona del pedazo de árbol, en el mismo formato que brilloArbol/arbol
 * pero solo con lo que hace falta para calcular rangos, comisiones y boletos.
 */
export interface PersonaArbolResumen {
  id: string;
  /** null para la persona del resumen (la raíz). */
  leaderId: string | null;
  /** Nombre de la cuenta, o "Sin cuenta". */
  fullName: string;
  /** Solo si tiene cuenta. */
  portalPersonaId?: string;
  pointsHistory: Record<string, PuntosMes>;
  /** Solo si tiene. */
  manualRank?: Record<string, RangoKey>;
  /** Solo si su cuenta está dada de baja: el portal no la muestra en el árbol ni en las listas, pero sus puntos siguen contando igual. */
  baja?: true;
}
export interface ResumenEquipo {
  personaId: string;
  nombre: string;
  version: 2;
  actualizado: string;
  miLider: { nombre: string } | null;
  meses: MesResumen[];
  equipo?: IntegranteResumen[];
  /** La persona (raíz, leaderId null) y todo su subárbol. Nunca su línea de arriba ni otras ramas. */
  arbol: PersonaArbolResumen[];
  /** Solo si el documento era muy grande y el pointsHistory de `arbol` se recortó. */
  arbolRecortado?: { meses: number };
  /** Solo si el documento era muy grande y el equipo se recortó. */
  equipoRecortado?: { meses: number };
  /** Ya no tiene cuenta o ya no está en el árbol: el resumen se vació (las reglas no dejan borrar). */
  sinDatos?: true;
}

const r2 = (n: number) => Math.round(n * 100) / 100;

function periodo(p: ComisionPeriodo): ComisionPeriodoResumen {
  return {
    porLinea: p.resumenLineas.map(l => ({ linea: l.linea, personas: l.personas, puntos: r2(l.puntos), tasa: l.rate, bruta: r2(l.comisionBruta), iva: r2(l.comisionBruta - l.comision), neta: r2(l.comision) })),
    bruta: r2(p.totalBruta),
    iva: r2(p.totalIva),
    neta: r2(p.totalComision),
    sinCompraMinima: p.gated,
    compraMinima: p.minRequerido
  };
}

/**
 * Meses del resumen: los que tienen puntos (y los que tienen un rango manual,
 * que Plan MW respeta aunque no haya puntos), hasta el actual, máximo los
 * últimos 6, del más reciente al más antiguo.
 */
export function mesesDelResumen(miembros: Miembro[], hoy: Date): string[] {
  const actual = mesKey(hoy);
  const manuales = miembros.flatMap(m => Object.keys(m.manualRank ?? {})).filter(mk => /^\d{4}-\d{2}$/.test(mk));
  return [...new Set([...mesesConPuntos(miembros, hoy), ...manuales])].filter(mk => mk <= actual).sort().reverse().slice(0, MESES_RESUMEN);
}

const ES_MES = /^\d{4}-\d{2}$/;

/** pointsHistory con solo {p1, p2}, de los meses hasta `hasta` (incluido) y desde `desde` si se da. */
function puntosHasta(m: Miembro, hasta: string, desde = ''): Record<string, PuntosMes> {
  const ph = m.pointsHistory ?? {};
  return Object.fromEntries(
    Object.keys(ph).filter(mk => ES_MES.test(mk) && mk <= hasta && mk >= desde).sort()
      .map(mk => [mk, { p1: ph[mk]?.p1 ?? null, p2: ph[mk]?.p2 ?? null }])
  );
}

/**
 * Un resumen por cada miembro con una cuenta que existe. Si dos miembros
 * apuntan a la misma cuenta, cuenta el primero.
 */
export function armarResumenes(miembros: Miembro[], cuentas: Map<string, CuentaResumen>, hoy: Date): ResumenEquipo[] {
  const cuentaDe = (m: Miembro | undefined) => {
    const id = String(m?.portalPersonaId ?? '').trim();
    return id ? cuentas.get(id) ?? null : null;
  };
  const porId = new Map(miembros.map(m => [m.id, m]));
  const meses = mesesDelResumen(miembros, hoy);
  const mesActual = mesKey(hoy);
  const actualizado = hoy.toISOString();
  const vistas = new Set<string>();
  const out: ResumenEquipo[] = [];

  for (const m of miembros) {
    const cuenta = cuentaDe(m);
    if (!cuenta || vistas.has(cuenta.id)) continue;
    vistas.add(cuenta.id);

    const prof = subarbolConLinea(miembros, m.id);
    const tieneEquipo = prof.size > 1;
    const lider = m.leaderId ? porId.get(m.leaderId) : undefined;
    const cuentaLider = cuentaDe(lider);

    const mesesPersona: MesResumen[] = meses.map((mk): MesResumen => {
      const pt = puntosPeriodo(m, mk);
      const c = comisionesDelMes(miembros, m.id, mk)!;
      if (c.mensual) {
        const baseM: MesResumenMensual = { mes: mk, modo: 'mensual', puntos: pt.p1 + pt.p2, rango: { key: c.rangoInfo.rango.key, nombre: c.rangoInfo.rango.label, manual: c.esManual } };
        if (!tieneEquipo) return baseM;
        const infoM = rangoDelMes(miembros, m.id, mk);
        const pm = periodo(c.mes!);
        const sinAcomp = !!c.sinAcompanamiento;
        return {
          ...baseM,
          rangoLogrado: { key: infoM.rango.key, nombre: infoM.rango.label },
          activas: infoM.activas,
          calificadas: infoM.calificadas,
          produccion: r2(infoM.produccion),
          compraLider: infoM.compraMes,
          comision: {
            mes: pm,
            bruta: sinAcomp ? 0 : pm.bruta,
            iva: sinAcomp ? 0 : pm.iva,
            neta: r2(c.total),
            netaCalculada: r2(c.totalCalculado),
            ...(c.sinAcompanamiento ? { sinAcompanamiento: { motivo: c.sinAcompanamiento.motivo } } : {})
          } as ComisionMensualResumen
        };
      }
      const base: MesResumen = {
        mes: mk,
        p1: pt.p1,
        p2: pt.p2,
        rango: { key: c.rangoInfo.rango.key, nombre: c.rangoInfo.rango.label, manual: c.esManual }
      };
      if (!tieneEquipo) return base;
      const info = rangoDelMes(miembros, m.id, mk);
      const p1 = periodo(c.periodo1);
      const p2 = periodo(c.periodo2);
      return {
        ...base,
        rangoLogrado: { key: info.rango.key, nombre: info.rango.label },
        activas: info.activas,
        calificadas: info.calificadas,
        produccion: { p1: r2(info.produccionP1), p2: r2(info.produccionP2), total: r2(info.produccion) },
        compraLider: { p1: info.compraP1, p2: info.compraP2 },
        comision: { p1, p2, bruta: r2(p1.bruta + p2.bruta), iva: r2(p1.iva + p2.iva), neta: r2(c.total) }
      };
    });

    const resumen: ResumenEquipo = {
      personaId: cuenta.id,
      nombre: cuenta.nombre,
      version: 2,
      actualizado,
      miLider: lider ? { nombre: cuentaLider?.nombre ?? SIN_CUENTA } : null,
      meses: mesesPersona,
      // Ella primero (raíz), luego su subárbol en el orden del árbol.
      arbol: [m, ...miembros.filter(x => x.id !== m.id && prof.has(x.id))].map(x => {
        const cx = cuentaDe(x);
        const p: PersonaArbolResumen = {
          id: x.id,
          leaderId: x.id === m.id ? null : x.leaderId ?? null,
          fullName: cx?.nombre || SIN_CUENTA,
          ...(cx ? { portalPersonaId: cx.id } : {}),
          pointsHistory: puntosHasta(x, mesActual),
          ...(cx?.baja && x.id !== m.id ? { baja: true as const } : {})
        };
        if (x.manualRank && Object.keys(x.manualRank).length) p.manualRank = { ...x.manualRank };
        return p;
      })
    };

    if (tieneEquipo) {
      const reglas = new Map(meses.map(mk => [mk, reglasPlan(mk)]));
      // La lista del equipo, sin las cuentas dadas de baja (los números de arriba no cambian).
      resumen.equipo = miembros
        .filter(x => x.id !== m.id && prof.has(x.id) && !cuentaDe(x)?.baja)
        .map(x => {
          const linea = prof.get(x.id)!;
          const cx = cuentaDe(x);
          const integrante: IntegranteResumen = {
            nombre: cx?.nombre ?? SIN_CUENTA,
            linea,
            lider: cuentaDe(x.leaderId ? porId.get(x.leaderId) : undefined)?.nombre ?? SIN_CUENTA,
            meses: meses.map((mk): MesIntegrante => {
              const p = puntosPeriodo(x, mk);
              const R = reglas.get(mk)!;
              if (R.mensual) return { mes: mk, modo: 'mensual', puntos: p.p1 + p.p2, activa: p.p1 + p.p2 >= R.activaMes, calificada: p.p1 + p.p2 >= R.calificadaMes };
              return { mes: mk, p1: p.p1, p2: p.p2, activa: p.p1 + p.p2 >= R.activaMes, calificada: { p1: p.p1 >= R.calificadaP1, p2: p.p2 >= R.calificadaP2 } };
            })
          };
          // Teléfono: solo de su línea 1 (sus directas).
          if (linea === 1 && cx?.telefono) integrante.telefono = cx.telefono;
          return integrante;
        })
        .sort((a, b) => a.linea - b.linea || a.nombre.localeCompare(b.nombre));
    }
    out.push(resumen);
  }
  return out;
}

// ------------------------------------------------------------ tamaño y hash

export const bytesDe = (r: ResumenEquipo) => new TextEncoder().encode(JSON.stringify(r)).length;

/** Primer mes (AAAA-MM) de los últimos `n` meses que terminan en `mk`. */
const mesesAtras = (mk: string, n: number) => {
  const [a, m] = mk.split('-').map(Number);
  return mesKey(new Date(a, m - n, 1));
};

/**
 * Si pasaría de 800 KB: primero `arbol` queda con los últimos 6 meses de
 * pointsHistory (manualRank se queda completo); si aún no cabe, el equipo
 * queda con los últimos 3 meses.
 */
export function recortarSiEsGrande(r: ResumenEquipo): { resumen: ResumenEquipo; recortado: boolean } {
  if (bytesDe(r) <= MAX_BYTES) return { resumen: r, recortado: false };
  let out = r;
  if (r.arbol?.length) {
    const fecha = new Date(r.actualizado);
    const ultimo = !Number.isNaN(fecha.getTime())
      ? mesKey(fecha)
      : r.arbol.flatMap(x => Object.keys(x.pointsHistory)).sort().pop() ?? '';
    const desde = ultimo ? mesesAtras(ultimo, MESES_ARBOL_SI_ES_GRANDE) : '';
    out = {
      ...r,
      arbol: r.arbol.map(x => ({ ...x, pointsHistory: Object.fromEntries(Object.entries(x.pointsHistory).filter(([mk]) => mk >= desde)) })),
      arbolRecortado: { meses: MESES_ARBOL_SI_ES_GRANDE }
    };
    if (bytesDe(out) <= MAX_BYTES) return { resumen: out, recortado: true };
  }
  if (out.equipo) {
    out = { ...out, equipo: out.equipo.map(x => ({ ...x, meses: x.meses.slice(0, MESES_SI_ES_GRANDE) })), equipoRecortado: { meses: MESES_SI_ES_GRANDE } };
  }
  return { resumen: out, recortado: out !== r };
}

/** Hash del contenido (sin "actualizado", que cambia siempre). cyrb53. */
export function hashResumen(r: ResumenEquipo): string {
  const { actualizado: _, ...resto } = r;
  const s = JSON.stringify(resto);
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) {
    const ch = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

// ------------------------------------------------------------ escribir

/**
 * Marca vieja de "resumen ya vaciado" en el mapa de hashes. Ya no se escribe
 * (al vaciar, la llave se quita del mapa); si quedó alguna, se limpia.
 */
export const HASH_VACIO = 'vacio';

/** Resumen sin datos para quien ya no debe tener uno (sin cuenta o fuera del árbol). */
export const resumenVacio = (personaId: string, actualizado: string): ResumenEquipo =>
  ({ personaId, nombre: '', version: 2, actualizado, miLider: null, meses: [], arbol: [], sinDatos: true });

/** Lo que el worker regresa por persona: el resumen ya recortado, si se recortó y su hash. */
export interface ResumenCalculado { personaId: string; resumen: ResumenEquipo; hash: string; recortado: boolean }

/**
 * armarResumenes + recortarSiEsGrande + hashResumen, en el mismo orden que
 * escribirResumenes. Es lo que corre el worker; no lee ni escribe nada.
 */
export function calcularResumenes(miembros: Miembro[], cuentas: CuentaResumen[], hoy: Date): ResumenCalculado[] {
  return armarResumenes(miembros, new Map(cuentas.map(c => [c.id, c])), hoy).map(original => {
    const { resumen, recortado } = recortarSiEsGrande(original);
    return { personaId: resumen.personaId, resumen, hash: hashResumen(resumen), recortado };
  });
}
