// Cobro sin sorpresas: el pago empieza SIN método. Al tocar un método se llena
// lo que falta; sin método no se puede cobrar (ni con Enter). Si el cambio se ve
// raro (más de $1,000 o recibieron más del doble), se pide confirmarlo.
import type { MetodoPago } from './carrito';

export interface FilaCobro { metodo: MetodoPago | ''; monto: string; referencia: string }

const r2 = (n: number) => Math.round(n * 100) / 100;
const leer = (s: string) => {
  const n = Number(String(s).replace(/,/g, '').trim());
  return String(s).trim() !== '' && Number.isFinite(n) ? n : 0;
};

/** La fila con la que se abre el cobro: sin método y sin monto. */
export const filaVacia = (): FilaCobro => ({ metodo: '', monto: '', referencia: '' });

/** Lo que falta por cubrir sin contar la fila `i`. */
export function faltaSinFila(total: number, filas: FilaCobro[], i: number): number {
  const otros = filas.reduce((s, f, j) => (j === i ? s : s + leer(f.monto)), 0);
  return Math.max(0, r2(total - otros));
}

/**
 * Elegir el método de la fila `i`. Si la fila no tenía método o no tenía monto,
 * se llena con lo que falta; si ya tenía un monto escrito, se respeta.
 */
export function elegirMetodo(filas: FilaCobro[], i: number, metodo: MetodoPago, total: number): FilaCobro[] {
  return filas.map((f, j) => {
    if (j !== i) return f;
    const llenar = !f.metodo || f.monto.trim() === '';
    return { ...f, metodo, monto: llenar ? String(faltaSinFila(total, filas, i)) : f.monto };
  });
}

/** Todas las filas tienen método: solo así se puede cobrar. */
export const todasConMetodo = (filas: FilaCobro[]) => filas.length > 0 && filas.every(f => !!f.metodo);

export const AVISO_CAMBIO_MAS_DE = 1000;

/** ¿El cambio se ve raro? Más de $1,000 de cambio o recibieron más del doble del total. */
export function cambioRaro(recibido: number, total: number, cambio: number): boolean {
  if (!(cambio > 0)) return false;
  return cambio > AVISO_CAMBIO_MAS_DE || (total > 0 && recibido > 2 * total);
}

export const textoAvisoCambio = (cambio: number, recibido: number, $: (n: number) => string) =>
  `Vas a dar ${$(cambio)} de cambio. ¿Recibiste ${$(recibido)}?`;
