import { describe, expect, it } from 'vitest';
import { devolucionesCancelacion } from './devolucion';

describe('qué devolver al cancelar', () => {
  it('por forma de pago', () => {
    const t = devolucionesCancelacion({ caja: 'caja1', pagos: [{ metodo: 'efectivo', monto: 200, referencia: null }, { metodo: 'tarjeta', monto: 299, referencia: '9999' }, { metodo: 'saldo_favor', monto: 50, referencia: null }] });
    expect(t[0]).toMatch(/Devuelve \$200\.00 en efectivo/);
    expect(t[1]).toMatch(/Reversa \$299\.00 en la terminal \(ref\. 9999\)/);
    expect(t[2]).toMatch(/saldo a favor/);
  });
});
