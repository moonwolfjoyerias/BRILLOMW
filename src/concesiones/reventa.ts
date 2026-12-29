// "¿Esta venta es de otra emprendedora?": la titular de una concesión repartió
// las piezas a otras e/l, que las vendieron y le pagaron. Cuando la titular
// abona, lo abonado puede contar como COMPRA de esas e/l (no de la titular:
// su concesión sigue sin contar, como siempre).
//
// Cada renglón crea en comprasBrillo una compra normal de caja:
//   ab__{folioAbono}__{personaId}
//   { tipo: 'venta', folio: folioAbono, personaId, personaNombre, normal: monto,
//     souvenir: 0, estado: 'confirmada', fechaCuenta: fecha del abono, origen: 'brillo',
//     por, porRol, en, concesion: { titularId, titularNombre, folioAbono, foliosVenta, concesionIds } }
// Con tipo 'venta' y `normal`, cuenta EXACTAMENTE como una compra de caja en
// todo lo que lee comprasBrillo (puntos y árbol, Plan MW, comisiones, rangos,
// constancia, resumenEquipo, Mis compras del portal).
//
// brilloReventaAbonos/{folioAbono}: cuánto se abonó y cuánto ya se asignó a
// emprendedoras (así "Pasar a emprendedora" nunca pasa del monto del abono).
import type { CompraVenta, FechaCuentaManual } from '../compras/modelo';
import { quincenaDe } from '../compras/puntos';
import { esMesMensual } from '../arbol/modelo';

export const COL_REVENTA_ABONOS = 'brilloReventaAbonos';
export const idCompraReventa = (folioAbono: string, personaId: string) => `ab__${folioAbono}__${personaId}`;
export const TEXTO_SIN_ALTA = 'Primero dala de alta en Emprendedoras.';

const r2 = (n: number) => Math.round(n * 100) / 100;
const CASI_CERO = 0.005;

export interface RenglonReventa { personaId: string; personaNombre: string; monto: number }

/** Cómo quedó guardado cada renglón en brilloReventaAbonos (para la lista de abonos). */
export interface RenglonGuardado extends RenglonReventa {
  en: string; por: string;
  /** "Le cuenta a ella misma": la titular pagó joyería para vender. */
  paraTitular?: boolean;
  /** Periodo de comisiones en que cuenta (AAAA-MM-p1|p2 o AAAA-MM). */
  periodo?: string;
  /** Periodo de la fecha del abono (si se eligió otro). */
  periodoAbono?: string;
}

/** De dónde viene la compra (se guarda en la compra y en Actividad). */
export interface OrigenConcesion { titularId: string; titularNombre: string; folioAbono: string; foliosVenta: string[]; concesionIds: string[] }

/** Compra de una e/l por la concesión de otra (tipo 'venta': cuenta igual que una compra de caja). */
export type CompraReventa = Omit<CompraVenta, 'estado'> & {
  estado: 'confirmada' | 'rechazada';
  concesion: OrigenConcesion;
  noCuenta?: { motivo: string; por: string; porRol: string; en: string; fechaCuentaAntes: string | null };
  motivo?: string;
  /** "Le cuenta a ella misma": compra de la titular por joyería que pagó para vender. */
  paraTitular?: true;
  /** Se eligió a mano el periodo en que cuenta (fechaCuenta = su primer día; ningún recálculo la regresa). */
  fechaCuentaManual?: FechaCuentaManual;
  periodoElegido?: string;
};

export const esCompraReventa = (d: unknown): d is CompraReventa =>
  !!d && typeof d === 'object' && (d as { tipo?: string }).tipo === 'venta' && !!(d as { concesion?: unknown }).concesion;

/** Registro del abono: monto, lo ya asignado y a quién. */
export interface ReventaAbono {
  folioAbono: string; titularId: string; titularNombre: string; monto: number; asignado: number;
  renglones: RenglonGuardado[]; foliosVenta: string[]; concesionIds: string[]; fecha: string;
}

/**
 * Las e/l que se pueden elegir: activas y sin dadas de baja. La titular NO,
 * salvo en "Le cuenta a ella misma" (`incluirTitular`, explícito).
 */
export function personasParaReventa<P extends { id: string; estado: string }>(personas: P[], titularId: string, incluirTitular = false): P[] {
  return personas.filter(p => p.estado === 'activa' && (incluirTitular || p.id !== titularId));
}

/** Solo los renglones llenos (con persona y monto). */
export const renglonesLlenos = (rs: RenglonReventa[]) => rs.filter(r => r.personaId && Number(r.monto) > 0).map(r => ({ ...r, monto: r2(r.monto) }));
export const sumaReventa = (rs: Pick<RenglonReventa, 'monto'>[]) => r2(rs.reduce((s, r) => s + (Number(r.monto) || 0), 0));

/**
 * Problema con los renglones (null si se puede). `disponible`: el monto del
 * abono (o lo que falta por asignar de un abono ya hecho).
 */
export function problemaReventa(rs: RenglonReventa[], disponible: number, titularId: string, activas?: Set<string>, incluirTitular = false): string | null {
  const llenos = renglonesLlenos(rs);
  if (rs.some(r => !r.personaId && Number(r.monto) > 0)) return 'Elige la emprendedora de cada renglón.';
  if (rs.some(r => r.personaId && !(Number(r.monto) > 0))) return 'Escribe el monto de cada emprendedora.';
  if (!incluirTitular && llenos.some(r => r.personaId === titularId)) return 'La titular de la concesión no puede ser una de las emprendedoras.';
  if (new Set(llenos.map(r => r.personaId)).size !== llenos.length) return 'Cada emprendedora va una sola vez.';
  if (activas && llenos.some(r => !activas.has(r.personaId))) return `Esa emprendedora no está activa. ${TEXTO_SIN_ALTA}`;
  if (sumaReventa(llenos) > disponible + CASI_CERO) return `La suma de las emprendedoras (${sumaReventa(llenos).toFixed(2)}) no puede pasar de ${disponible.toFixed(2)}.`;
  return null;
}

/** La compra de una e/l (misma forma que la de una venta de caja, más de dónde viene). */
export function compraDeReventa(r: RenglonReventa, d: { origen: OrigenConcesion; fechaAbono: string; por: string; porRol: string; en: string; periodo?: string | null }): CompraReventa {
  const paraTitular = r.personaId === d.origen.titularId;
  // Periodo elegido distinto al del abono: cuenta el primer día de ese periodo, guardado como fecha manual.
  const delAbono = periodoComision(d.fechaAbono);
  const elegido = d.periodo && d.periodo !== delAbono ? d.periodo : null;
  const fechaCuenta = elegido ? primerDiaPeriodo(elegido) : d.fechaAbono;
  return {
    tipo: 'venta', folio: d.origen.folioAbono, personaId: r.personaId, personaNombre: r.personaNombre,
    normal: r2(r.monto), souvenir: 0, estado: 'confirmada', fechaCuenta, origen: 'brillo',
    por: d.por, porRol: d.porRol, en: d.en, concesion: d.origen,
    ...(paraTitular ? { paraTitular: true as const } : {}),
    ...(elegido ? {
      periodoElegido: elegido,
      fechaCuentaManual: { fecha: fechaCuenta, motivo: `Periodo elegido al pasar el abono ${d.origen.folioAbono}`, por: d.por, porRol: d.porRol, en: d.en, fechaAntes: d.fechaAbono }
    } : {})
  };
}

/** Motivo que sale en Actividad cuando el abono le cuenta a la titular. */
export const MOTIVO_ELLA_MISMA = 'joyería pagada para vender';
export const TEXTO_ELLA_MISMA = 'Este abono fue joyería que ella pagó para vender: cuenta como su compra (Plan MW, puntos, comisiones y rangos).';

const MESES = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];

/** "Ene 2027" (mes) o "Dic 2026 P1" (quincena). */
export function etiquetaPeriodo(periodo: string): string {
  const [a, m, p] = periodo.split('-');
  const base = `${MESES[Number(m) - 1] ?? m} ${a}`;
  return p ? `${base} ${p.toUpperCase()}` : base;
}

/** Primer día del periodo, a mediodía en San Luis Potosí (cuenta dentro de ese periodo). */
export function primerDiaPeriodo(periodo: string): string {
  const [a, m, p] = periodo.split('-');
  return `${a}-${m}-${p === 'p2' ? '16' : '01'}T18:00:00.000Z`;
}

/** Periodos del Plan MW entre dos fechas (quincenas hasta dic 2026, meses desde ene 2027), del más viejo al más nuevo. */
export function periodosPlan(desdeIso: string, hastaIso: string): { id: string; etiqueta: string }[] {
  const out: { id: string; etiqueta: string }[] = [];
  const desde = periodoComision(desdeIso);
  const hasta = periodoComision(hastaIso);
  if (!desde || !hasta) return out;
  let [a, m] = desde.split('-').map(Number);
  const [ha, hm] = hasta.split('-').map(Number);
  while (a < ha || (a === ha && m <= hm)) {
    const mk = `${a}-${String(m).padStart(2, '0')}`;
    const ids = esMesMensual(mk) ? [mk] : [`${mk}-p1`, `${mk}-p2`];
    for (const id of ids) if (id >= desde && id <= hasta) out.push({ id, etiqueta: etiquetaPeriodo(id) });
    m += 1;
    if (m > 12) { m = 1; a += 1; }
  }
  return out;
}

/** Texto del periodo de un renglón: "(periodo Ene 2027)" y, si se eligió otro, "(elegido; el abono fue del Dic 2026 P2)". */
export function textoPeriodo(periodo: string | null | undefined, periodoAbono: string | null | undefined): string {
  if (!periodo) return '';
  const elegido = periodoAbono && periodoAbono !== periodo ? ` (elegido; el abono fue del ${etiquetaPeriodo(periodoAbono)})` : '';
  return ` (periodo ${etiquetaPeriodo(periodo)})${elegido}`;
}

/** "Le cuenta a: Ana Demo (ella misma) $600.00 (periodo Ene 2027), Bea Demo $400.00 (periodo Ene 2027)" */
export function textoLeCuenta(rs: Pick<RenglonGuardado, 'personaNombre' | 'monto' | 'paraTitular' | 'periodo' | 'periodoAbono'>[], $: (n: number) => string): string {
  if (!rs.length) return '';
  return `Le cuenta a: ${rs.map(r => `${r.personaNombre}${r.paraTitular ? ' (ella misma)' : ''} ${$(r.monto)}${textoPeriodo(r.periodo, r.periodoAbono)}`).join(', ')}`;
}

/** "Venta de: Ana Demo $300.00, Bea Demo $150.00" */
export const textoVentaDe = (rs: Pick<RenglonReventa, 'personaNombre' | 'monto'>[], $: (n: number) => string) =>
  rs.length ? `Venta de: ${rs.map(r => `${r.personaNombre} ${$(r.monto)}`).join(', ')}` : '';

/** Cómo sale en el historial de la e/l (no tiene piezas). */
export const textoHistorialReventa = (c: Pick<CompraReventa, 'concesion'>) => `Compra por concesión de ${c.concesion.titularNombre}, abono ${c.concesion.folioAbono}`;

/** Periodo de comisiones en que cuenta una fecha: AAAA-MM-p1|p2 (hasta 2026-12) o AAAA-MM (mes completo, desde 2027-01). */
export function periodoComision(fechaIso: string): string | null {
  const q = quincenaDe(fechaIso);
  if (!q) return null;
  return esMesMensual(q.mk) ? q.mk : `${q.mk}-p${q.periodo}`;
}

/** Un abono de la titular (puede tocar varias concesiones con el mismo folio). */
export interface AbonoDeTitular { folioAbono: string; fecha: string; monto: number; metodo: string; foliosVenta: string[]; concesionIds: string[] }

/** Junta los abonos de las concesiones de una persona por folio (el más reciente primero). */
export function abonosPorFolio(cs: { id: string; folioVenta: string; abonos: { folioAbono: string; fecha: string; monto: number; metodo: string }[] }[]): AbonoDeTitular[] {
  const m = new Map<string, AbonoDeTitular>();
  for (const c of cs) for (const a of c.abonos) {
    const x = m.get(a.folioAbono) ?? { folioAbono: a.folioAbono, fecha: a.fecha, monto: 0, metodo: a.metodo, foliosVenta: [], concesionIds: [] };
    x.monto = r2(x.monto + a.monto);
    if (!x.foliosVenta.includes(c.folioVenta)) x.foliosVenta.push(c.folioVenta);
    if (!x.concesionIds.includes(c.id)) x.concesionIds.push(c.id);
    m.set(a.folioAbono, x);
  }
  return [...m.values()].sort((a, b) => b.fecha.localeCompare(a.fecha) || b.folioAbono.localeCompare(a.folioAbono));
}
