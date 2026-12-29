// Cobro sin sorpresas: el pago empieza SIN método (lista en "Elige cómo paga…"). Al elegir un método se llena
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

/** Primera opción de la lista: no es un método. */
export const ELIGE_COMO_PAGA = 'Elige cómo paga…';

/**
 * Lo que se ve abajo del cobro. Las filas SIN método no cuentan en "recibido",
 * pero tampoco invalidan las demás (antes se mostraba el total completo).
 */
export function resumenCobro(total: number, filas: FilaCobro[]): { recibido: number; montosValidos: boolean; sinMetodo: number[]; diferencia: number } {
  const conM = filas.filter(f => !!f.metodo);
  const montosValidos = conM.every(f => { const t = String(f.monto).replace(/,/g, '').trim(); return t !== '' && Number.isFinite(Number(t)) && Number(t) >= 0; });
  const recibido = montosValidos ? r2(conM.reduce((s, f) => s + leer(f.monto), 0)) : 0;
  const sinMetodo = filas.flatMap((f, i) => (f.metodo ? [] : [i + 1]));
  return { recibido, montosValidos, sinMetodo, diferencia: r2(recibido - total) };
}

const lista = (ns: number[]) => (ns.length === 1 ? `la fila ${ns[0]}` : `las filas ${ns.slice(0, -1).join(', ')} y ${ns[ns.length - 1]}`);

/** "Faltan $175.00 · elige cómo paga la fila 2", "Faltan $X", "Revisa los montos.", "Cambio: $X"… (el texto del saldo lo pone la pantalla). */
export function textoResumenCobro(r: ReturnType<typeof resumenCobro>, $: (n: number) => string): string | null {
  if (!r.montosValidos) return 'Revisa los montos.';
  const elige = r.sinMetodo.length ? `elige cómo paga ${lista(r.sinMetodo)}` : '';
  if (r.diferencia < 0) return `Faltan ${$(-r.diferencia)}${elige ? ` · ${elige}` : ''}`;
  if (elige) return elige.charAt(0).toUpperCase() + elige.slice(1);
  return null; // pago exacto o con cambio: lo decide la pantalla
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
