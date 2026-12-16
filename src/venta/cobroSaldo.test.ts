import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { createElement } from 'react';
import { armarCobro, maximoSaldo, type DatosCobro } from './cobroSaldo';
import { CampoSaldoParcial } from '../vistas/Vender';

const base: DatosCobro = {
  totalVenta: 400, aFavor: 0, saldo: 1000, usarSaldo: true, montoSaldo: '400',
  capturados: [], excedenteASaldo: false, puedeGuardarSaldo: true,
};

describe('Cobro con una parte del saldo a favor', () => {
  it('por omisión el máximo es lo que falta (o el saldo, si es menor)', () => {
    expect(maximoSaldo(400, 0, 1000)).toBe(400);
    expect(maximoSaldo(400, 100, 1000)).toBe(300);
    expect(maximoSaldo(400, 0, 120)).toBe(120);
  });

  it('150 de saldo + 250 en efectivo → pagos [saldo_favor 150, efectivo 250]', () => {
    const r = armarCobro({ ...base, montoSaldo: '150', capturados: [{ metodo: 'efectivo', monto: 250, referencia: '' }] });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.pagos.map(p => [p.metodo, p.monto])).toEqual([['saldo_favor', 150], ['efectivo', 250]]);
    expect(r.recibido).toBe(400);
  });

  it('más que el máximo → "Máximo $400.00" y no confirma', () => {
    const r = armarCobro({ ...base, montoSaldo: '500', capturados: [{ metodo: 'efectivo', monto: 0, referencia: '' }] });
    expect(r).toEqual({ ok: false, error: 'Máximo $400.00' });
    const html = renderToStaticMarkup(createElement(CampoSaldoParcial, { valor: '500', maximo: 400, onCambio: () => {} }));
    expect(html).toContain('Máximo $400.00');
    expect(html).toContain('Cuánto usar del saldo');
  });

  it('0 o vacío = como no usar saldo', () => {
    for (const montoSaldo of ['0', '']) {
      const r = armarCobro({ ...base, montoSaldo, capturados: [{ metodo: 'tarjeta', monto: 400, referencia: '1234' }] });
      expect(r.ok && r.pagos.map(p => p.metodo)).toEqual(['tarjeta']);
    }
  });

  it('el campo muestra la ayuda cuando el monto es válido', () => {
    const html = renderToStaticMarkup(createElement(CampoSaldoParcial, { valor: '150', maximo: 400, onCambio: () => {} }));
    expect(html).toContain('Puedes usar solo una parte del saldo y cobrar el resto con otro método.');
  });
});
