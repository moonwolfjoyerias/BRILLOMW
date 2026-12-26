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
import type { CompraVenta } from '../compras/modelo';
import { quincenaDe } from '../compras/puntos';
import { esMesMensual } from '../arbol/modelo';

export const COL_REVENTA_ABONOS = 'brilloReventaAbonos';
export const idCompraReventa = (folioAbono: string, personaId: string) => `ab__${folioAbono}__${personaId}`;
export const TEXTO_SIN_ALTA = 'Primero dala de alta en Emprendedoras.';

const r2 = (n: number) => Math.round(n * 100) / 100;
const CASI_CERO = 0.005;

export interface RenglonReventa { personaId: string; personaNombre: string; monto: number }

/** De dónde viene la compra (se guarda en la compra y en Actividad). */
export interface OrigenConcesion { titularId: string; titularNombre: string; folioAbono: string; foliosVenta: string[]; concesionIds: string[] }

/** Compra de una e/l por la concesión de otra (tipo 'venta': cuenta igual que una compra de caja). */
export type CompraReventa = Omit<CompraVenta, 'estado'> & {
  estado: 'confirmada' | 'rechazada';
  concesion: OrigenConcesion;
  noCuenta?: { motivo: string; por: string; porRol: string; en: string; fechaCuentaAntes: string | null };
  motivo?: string;
};

export const esCompraReventa = (d: unknown): d is CompraReventa =>
  !!d && typeof d === 'object' && (d as { tipo?: string }).tipo === 'venta' && !!(d as { concesion?: unknown }).concesion;

/** Registro del abono: monto, lo ya asignado y a quién. */
export interface ReventaAbono {
  folioAbono: string; titularId: string; titularNombre: string; monto: number; asignado: number;
  renglones: (RenglonReventa & { en: string; por: string })[]; foliosVenta: string[]; concesionIds: string[]; fecha: string;
}

/** Las e/l que se pueden elegir: activas, sin dadas de baja y sin la titular. */
export function personasParaReventa<P extends { id: string; estado: string }>(personas: P[], titularId: string): P[] {
  return personas.filter(p => p.estado === 'activa' && p.id !== titularId);
}

/** Solo los renglones llenos (con persona y monto). */
export const renglonesLlenos = (rs: RenglonReventa[]) => rs.filter(r => r.personaId && Number(r.monto) > 0).map(r => ({ ...r, monto: r2(r.monto) }));
export const sumaReventa = (rs: Pick<RenglonReventa, 'monto'>[]) => r2(rs.reduce((s, r) => s + (Number(r.monto) || 0), 0));

/**
 * Problema con los renglones (null si se puede). `disponible`: el monto del
 * abono (o lo que falta por asignar de un abono ya hecho).
 */
export function problemaReventa(rs: RenglonReventa[], disponible: number, titularId: string, activas?: Set<string>): string | null {
  const llenos = renglonesLlenos(rs);
  if (rs.some(r => !r.personaId && Number(r.monto) > 0)) return 'Elige la emprendedora de cada renglón.';
  if (rs.some(r => r.personaId && !(Number(r.monto) > 0))) return 'Escribe el monto de cada emprendedora.';
  if (llenos.some(r => r.personaId === titularId)) return 'La titular de la concesión no puede ser una de las emprendedoras.';
  if (new Set(llenos.map(r => r.personaId)).size !== llenos.length) return 'Cada emprendedora va una sola vez.';
  if (activas && llenos.some(r => !activas.has(r.personaId))) return `Esa emprendedora no está activa. ${TEXTO_SIN_ALTA}`;
  if (sumaReventa(llenos) > disponible + CASI_CERO) return `La suma de las emprendedoras (${sumaReventa(llenos).toFixed(2)}) no puede pasar de ${disponible.toFixed(2)}.`;
  return null;
}

/** La compra de una e/l (misma forma que la de una venta de caja, más de dónde viene). */
export function compraDeReventa(r: RenglonReventa, d: { origen: OrigenConcesion; fechaAbono: string; por: string; porRol: string; en: string }): CompraReventa {
  return {
    tipo: 'venta', folio: d.origen.folioAbono, personaId: r.personaId, personaNombre: r.personaNombre,
    normal: r2(r.monto), souvenir: 0, estado: 'confirmada', fechaCuenta: d.fechaAbono, origen: 'brillo',
    por: d.por, porRol: d.porRol, en: d.en, concesion: d.origen
  };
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
