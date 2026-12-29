// Documentos: buscar un abono de concesión por su folio ("AB-000004", "ab-4",
// "AB4"). Se leen las concesiones y se busca en el aparato dentro de abonos[]
// (no se agregan campos a concesiones: sus reglas solo dejan sumar abonos).
import { folioAbono } from './modelo';
import type { TicketAbono } from './acciones';

const r2 = (n: number) => Math.round(n * 100) / 100;

/** "AB-000004", "ab-4", "AB4", "ab 4" → "AB-000004"; null si no parece folio de abono. */
export function leerFolioAbono(texto: string): string | null {
  const m = /^\s*ab[\s-]*0*(\d{1,6})\s*$/i.exec(texto);
  if (!m) return null;
  const n = Number(m[1]);
  return n > 0 ? folioAbono(n) : null;
}

interface ConcesionParaBuscar {
  id: string; personaId: string; personaNombre: string; folioVenta: string; total: number;
  abonos: { folioAbono: string; fecha: string; monto: number; metodo: string; caja: string; por: string }[];
}

export interface AbonoEncontrado {
  folioAbono: string; titularId: string; titularNombre: string; fecha: string; monto: number; metodo: string;
  /** Turno de caja donde se cobró (brilloTurnosCaja/{id}). */
  turnoId: string; por: string; foliosVenta: string[]; concesionIds: string[];
  /** Total, abonado antes y saldo que quedó (para el mismo ticket que en caja). */
  total: number; pagadoAntes: number; saldoQueda: number;
}

/** El abono con ese folio (puede tocar varias concesiones si fue un pago a nombre de la persona). */
export function buscarAbono(cs: ConcesionParaBuscar[], folio: string): AbonoEncontrado | null {
  let x: AbonoEncontrado | null = null;
  for (const c of cs) {
    let antes = 0;
    for (const a of c.abonos) {
      if (a.folioAbono !== folio) { antes = r2(antes + (Number(a.monto) || 0)); continue; }
      const monto = Number(a.monto) || 0;
      if (!x) x = { folioAbono: folio, titularId: c.personaId, titularNombre: c.personaNombre, fecha: a.fecha, monto: 0, metodo: a.metodo, turnoId: a.caja, por: a.por, foliosVenta: [], concesionIds: [], total: 0, pagadoAntes: 0, saldoQueda: 0 };
      x.monto = r2(x.monto + monto);
      if (!x.foliosVenta.includes(c.folioVenta)) x.foliosVenta.push(c.folioVenta);
      if (!x.concesionIds.includes(c.id)) {
        x.concesionIds.push(c.id);
        x.total = r2(x.total + c.total);
        x.pagadoAntes = r2(x.pagadoAntes + antes);
      }
      antes = r2(antes + monto);
    }
  }
  if (x) x.saldoQueda = r2(Math.max(0, x.total - x.pagadoAntes - x.monto));
  return x;
}

/** "Abono AB-000004 · Ana Demo · 20 dic 2026 · $1,000.00 · Efectivo · venta(s) V-1, V-2" */
export function textoAbonoEncontrado(a: AbonoEncontrado, $: (n: number) => string, fecha: (iso: string) => string, metodo: (m: string) => string): string {
  return `Abono ${a.folioAbono} · ${a.titularNombre} · ${fecha(a.fecha)} · ${$(a.monto)} · ${metodo(a.metodo)} · venta${a.foliosVenta.length === 1 ? '' : 's'} ${a.foliosVenta.join(', ')}`;
}

export const TEXTO_SIN_ABONO = 'No hay un abono con ese folio.';

/** Quién ve abonos de concesión (igual que hoy: el personal interno, que es quien ve Caja → Concesiones). */
export const puedeVerAbonos = (rol: string) => rol === 'admin' || rol === 'encargado' || rol === 'staff';

/** El ticket del abono, igual al que se imprime en caja. `extra`: lo que vive en el turno y en el registro de reventa. */
export function ticketDeAbono(a: AbonoEncontrado, extra: { caja: TicketAbono['caja']; referencia?: string; ventaDe?: TicketAbono['ventaDe'] }): TicketAbono {
  return {
    folioAbono: a.folioAbono, fecha: a.fecha, caja: extra.caja, personaNombre: a.titularNombre, folioVenta: a.foliosVenta.join(', '),
    total: a.total, monto: a.monto, metodo: a.metodo, ...(extra.referencia ? { referencia: extra.referencia } : {}),
    pagadoAntes: a.pagadoAntes, saldoQueda: a.saldoQueda, liquidada: a.saldoQueda <= 0.005, por: a.por,
    ...(extra.ventaDe?.length ? { ventaDe: extra.ventaDe } : {})
  };
}
