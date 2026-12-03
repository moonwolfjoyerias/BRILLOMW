import { describe, expect, it } from 'vitest';
import { partesDelSaldo, type MovimientoSaldo } from './saldoAFavor';

const m = (id: string, tipo: string, monto: number, fecha: string, origen?: string) => ({ id, personaId: 'p', tipo, monto, fecha, por: 'x', ...(origen ? { origen } : {}) }) as MovimientoSaldo;

describe('de dónde viene el saldo a favor', () => {
  it('lo usado se descuenta de lo más viejo; cada parte con su fecha', () => {
    const p = partesDelSaldo([m('a', 'abono', 100, '2026-10-01', 'comision'), m('b', 'abono', 50, '2026-11-01', 'cambio_fisico'), m('c', 'uso', 120, '2026-11-15')], 30);
    expect(p).toEqual([expect.objectContaining({ id: 'b', monto: 30, fecha: '2026-11-01' })]);
  });
  it('saldo sin movimientos registrados sale "sin fecha"', () => {
    expect(partesDelSaldo([], 80)).toEqual([expect.objectContaining({ id: 'sin-fecha', monto: 80, fecha: null, editable: false })]);
  });
});
