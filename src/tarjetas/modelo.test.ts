import { describe, expect, it } from 'vitest';
import { codigoBonito, enlaceTarjeta, leerCodigo, nuevoCodigo, problemaTarjeta } from './modelo';
import { validarPagos } from '../venta/carrito';

describe('tarjetas de regalo', () => {
  it('código: se lee del QR (enlace), con guiones o en minúsculas', () => {
    const c = nuevoCodigo(() => 0);
    expect(c).toMatch(/^MW[A-Z0-9]{10}$/);
    expect(leerCodigo(enlaceTarjeta('MWABCDE23456'))).toBe('MWABCDE23456');
    expect(leerCodigo('mw-abcde-23456')).toBe('MWABCDE23456');
    expect(codigoBonito('MWABCDE23456')).toBe('MW-ABCDE-23456');
  });
  it('no se usa si no existe, está desactivada, venció o no alcanza', () => {
    const t = { activa: true, venceEl: '2026-12-31', saldo: 500 };
    expect(problemaTarjeta(t, 300, '2026-12-05')).toBeNull();
    expect(problemaTarjeta(null, 1, '2026-12-05')).toMatch(/No existe/);
    expect(problemaTarjeta({ ...t, activa: false }, 1, '2026-12-05')).toMatch(/desactivada/);
    expect(problemaTarjeta(t, 1, '2027-01-01')).toMatch(/venció/);
    expect(problemaTarjeta(t, 600, '2026-12-05')).toMatch(/solo tiene/);
  });
  it('en el cobro pide el código y lo guarda aparte (no como referencia)', () => {
    expect(validarPagos(300, [{ metodo: 'tarjeta_regalo', monto: 300, referencia: '' }])).toMatchObject({ ok: false });
    const r = validarPagos(300, [{ metodo: 'tarjeta_regalo', monto: 200, referencia: 'mw-abcde-23456' }, { metodo: 'efectivo', monto: 100, referencia: '' }]);
    expect(r).toMatchObject({ ok: true });
    if (r.ok) expect(r.pagos.find(p => p.metodo === 'tarjeta_regalo')).toEqual({ metodo: 'tarjeta_regalo', monto: 200, referencia: null, tarjetaRegalo: 'MWABCDE23456' });
  });
});
