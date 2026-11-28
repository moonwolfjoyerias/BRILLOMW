// Qué hay que devolver al cancelar una venta, por forma de pago (para que
// quien cancela sepa cuánto efectivo sacar, qué reversar en la terminal, etc.).
import { nombreMetodo } from './carrito';
import type { VentaRegistrada } from './registrarVenta';

const MXN = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' });

export function devolucionesCancelacion(v: Pick<VentaRegistrada, 'pagos' | 'caja'>): string[] {
  const out: string[] = [];
  const porMetodo = new Map<string, { monto: number; refs: string[] }>();
  for (const p of v.pagos) {
    const x = porMetodo.get(p.metodo) ?? { monto: 0, refs: [] };
    x.monto = Math.round((x.monto + p.monto) * 100) / 100;
    if (p.referencia) x.refs.push(p.referencia);
    porMetodo.set(p.metodo, x);
  }
  porMetodo.forEach(({ monto, refs }, metodo) => {
    const ref = refs.length ? ` (ref. ${refs.join(', ')})` : '';
    if (metodo === 'efectivo') out.push(`Devuelve ${MXN.format(monto)} en efectivo de la caja.`);
    else if (metodo === 'tarjeta') out.push(`Reversa ${MXN.format(monto)} en la terminal${ref}.`);
    else if (metodo === 'transferencia') out.push(`Regresa ${MXN.format(monto)} por transferencia${ref}.`);
    else if (metodo === 'saldo_favor') out.push(`Se le regresan ${MXN.format(monto)} a su saldo a favor (automático).`);
    else if (metodo === 'cambio_fisico') out.push('Su cambio físico vuelve a quedar abierto (automático).');
    else out.push(`${nombreMetodo(metodo)}: ${MXN.format(monto)} (no es dinero de la caja).`);
  });
  if (!out.length) out.push('No se cobró dinero en esta venta.');
  return out;
}
