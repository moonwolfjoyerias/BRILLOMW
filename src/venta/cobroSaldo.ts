// Cobro en caja con saldo a favor: se puede usar SOLO UNA PARTE del saldo y
// cobrar el resto con otro método (aunque el saldo alcance para todo). Puro,
// sin pantalla, para probarlo: el componente Cobro (vistas/Vender.tsx) lo usa
// tal cual al confirmar.
import { leerMonto } from '../caja/turno';
import { aplicarCreditos, pagosDeCreditos } from './cambios';
import { validarPagos, type PagoCaptura, type PagoRegistrado } from './carrito';

const MXN = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' });
const dinero = (n: number) => MXN.format(n);

/** Lo más que se puede usar del saldo: lo que falta después del cambio físico, sin pasar del saldo. */
export const maximoSaldo = (totalVenta: number, aFavor: number, saldo: number) => aplicarCreditos(totalVenta, aFavor, saldo, true).usarSaldo;

/** Cuánto escribió el cajero en "Cuánto usar del saldo": vacío = 0; texto inválido = null. */
export const leerTopeSaldo = (texto: string): number | null => leerMonto(texto);

/** Error del campo "Cuánto usar del saldo", o null si está bien (0 o vacío = no usar saldo). */
export function errorSaldoParcial(texto: string, maximo: number): string | null {
  const t = leerTopeSaldo(texto);
  if (t === null || t < 0) return 'Escribe el monto del saldo como 150 o 1,250.50.';
  if (t > maximo + 0.001) return `Máximo ${dinero(maximo)}`;
  return null;
}

export interface DatosCobro {
  totalVenta: number;
  aFavor: number;
  saldo: number;
  usarSaldo: boolean;
  /** Texto de "Cuánto usar del saldo". */
  montoSaldo: string;
  capturados: PagoCaptura[];
  excedenteASaldo: boolean;
  puedeGuardarSaldo: boolean;
}

/** Créditos (cambio físico y saldo) con el monto de saldo que escribió el cajero. */
export function creditosDelCobro(d: Pick<DatosCobro, 'totalVenta' | 'aFavor' | 'saldo' | 'usarSaldo' | 'montoSaldo'>) {
  const tope = leerTopeSaldo(d.montoSaldo);
  return aplicarCreditos(d.totalVenta, d.aFavor, d.saldo, d.usarSaldo, tope ?? 0);
}

/**
 * Lo que se manda a registrar al confirmar: los pagos (cambio físico, saldo
 * a favor por la parte elegida y los demás métodos), lo recibido, el cambio
 * y el excedente. Mismo armado que antes; solo cambia cuánto saldo se usa.
 */
export function armarCobro(d: DatosCobro): { ok: true; pagos: PagoRegistrado[]; recibido: number; cambio: number; excedente: number } | { ok: false; error: string } {
  if (d.usarSaldo && d.saldo > 0) {
    const err = errorSaldoParcial(d.montoSaldo, maximoSaldo(d.totalVenta, d.aFavor, d.saldo));
    if (err) return { ok: false, error: err };
  }
  if (!d.capturados.every(p => Number.isFinite(p.monto))) return { ok: false, error: 'Revisa los montos: escribe cantidades como 500 o 1,250.50.' };
  const creditos = creditosDelCobro(d);
  const total = creditos.porPagar;
  const recibidoCaptura = d.capturados.reduce((s, p) => s + p.monto, 0);
  const diferencia = Math.round((recibidoCaptura - total) * 100) / 100;
  const guardar = d.excedenteASaldo && d.puedeGuardarSaldo && diferencia > 0;
  const r = validarPagos(total, d.capturados, guardar);
  if (!r.ok) return r;
  const recibido = Math.round((r.recibido + creditos.usarCambio + creditos.usarSaldo) * 100) / 100;
  return { ok: true, pagos: [...pagosDeCreditos(creditos), ...r.pagos], recibido, cambio: r.cambio, excedente: r.excedente };
}
