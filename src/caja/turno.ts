// Turnos de caja: una apertura y un corte por caja y por día (PLAN.md,
// "Corte de caja"). Se guardan en `brilloTurnosCaja`, colección propia de
// BRILLO; la página no la conoce ni la toca.

import { configCajas, nombreDeCaja } from './cajas';

import type { AbonoTurno } from '../concesiones/modelo';

export const COLECCION_TURNOS = 'brilloTurnosCaja';
export const COLECCION_AJUSTES_VENTA = 'brilloAjustesVentas';

/** Id de una caja: caja1, caja2… (configurables en Configuración → Cajas; ver cajas.ts). */
export type IdCaja = string;

/** Nombre de cualquier caja (también desactivadas) según la configuración; 'en_linea' = Caja en línea. */
export function nombreCaja(id: string): string {
  return nombreDeCaja(configCajas(), id);
}

export interface PersonaTurno {
  uid: string;
  nombre: string;
  rol: string;
}

export interface TurnoCaja {
  id: string;
  /** Día de operación en hora local de la tienda, 'YYYY-MM-DD'. */
  fecha: string;
  caja: IdCaja;
  estado: 'abierta' | 'cerrada';
  /** Efectivo con el que abre la caja. */
  fondoInicial: number;
  /** Billetes y monedas con los que se abrió (si se contaron). */
  denominacionesApertura?: Record<string, number>;
  abiertaPor: PersonaTurno;
  /** Hora de apertura según el servidor (ISO); null mientras se confirma. */
  abiertaEn: string | null;
  /** Ventas cobradas en este turno (lo suma cada venta; sirve para cerrar sin perder ninguna). */
  numVentas: number;
  numAjustesVenta?: number;
  /** Entradas y salidas de efectivo durante el día. */
  movimientos: MovimientoEfectivo[];
  /** Abonos a concesión cobrados en esta caja (src/concesiones): entran a su corte. */
  abonosConcesion?: AbonoTurno[];
  /** Datos del cierre (corte final); null mientras la caja sigue abierta. */
  cierre: CierreCaja | null;
}

export interface AjusteVentaCorte {
  id: string;
  fechaDia: string;
  fechaVenta: string;
  caja: IdCaja;
  folio: string;
  por: string;
  en: string;
  /** 'anulacion' = el ticket completo se anuló (se le devolvió todo). Sin él: edición. */
  tipo?: 'anulacion';
  diferencia: {
    piezas: number;
    total: number;
    totalEtiqueta: number;
    descuentoMayoreo: number;
    descuentoManual: number;
    baseSinIva: number;
    iva: number;
    souvenirs: number;
    totalMayoreo: number;
    totalPublico: number;
    cambioEntregado: number;
    excedenteASaldo: number;
    porMetodo: Record<string, number>;
  };
}

export interface MovimientoEfectivo {
  id: string;
  /** retiro = sale efectivo de la caja; ingreso = entra (por ejemplo, más cambio). */
  tipo: 'retiro' | 'ingreso';
  monto: number;
  motivo: string;
  por: PersonaTurno;
  /** Hora del equipo (ISO). */
  fecha: string;
  /** Si es una comisión de reparación, queda vinculada al ticket. */
  folioVenta?: string;
  comisionVentaId?: string;
  /** Capturado por error: queda en el historial pero no cuenta en el corte. */
  anulado?: { por: string; en: string; motivo: string };
}

export interface CierreCaja {
  cerradaPor: PersonaTurno;
  /** Hora del equipo al cerrar (ISO). */
  cerradaEnLocal: string;
  efectivoContado: number;
  efectivoEsperado: number;
  /** contado − esperado: positivo = sobrante, negativo = faltante. */
  diferencia: number;
  nota: string;
  /** Billetes y monedas contados al cerrar. */
  denominaciones?: Record<string, number>;
}

/** 'YYYY-MM-DD' en la hora local del equipo (la tienda), no en UTC. */
export function fechaLocal(d: Date = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** Un turno por caja y por día: el id lo garantiza (abrir dos veces choca). */
export function idTurno(fecha: string, caja: IdCaja): string {
  return `${fecha}_${caja}`;
}

/**
 * Lee el monto del fondo tal como lo escribe la persona ("500", "$1,250.50",
 * "1250,5"). Devuelve null si no es un monto válido. Vacío = $0.
 */
export function leerMonto(texto: string): number | null {
  const limpio = texto.replace(/[$\s]/g, '');
  if (limpio === '') return 0;
  // "1,250.50" → miles con coma; "1250,5" → coma decimal.
  const normal = /,\d{1,2}$/.test(limpio) && !limpio.includes('.')
    ? limpio.replace(',', '.')
    : limpio.replace(/,/g, '');
  if (!/^\d+(\.\d{1,2})?$/.test(normal)) return null;
  const n = Number(normal);
  return Number.isFinite(n) ? n : null;
}
