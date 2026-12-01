import { describe, expect, it } from 'vitest';
import { diferenciaPiezas, soloComentarios } from './editarVenta';
import type { LineaVendida, VentaRegistrada } from './registrarVenta';

const l = (productoId: string, varianteId: string, cantidad: number, esServicio = false) => ({ productoId, varianteId, cantidad, esServicio }) as LineaVendida;

describe('diferenciaPiezas', () => {
  it('lo que se quita regresa (+) y lo que se agrega sale (−)', () => {
    const d = diferenciaPiezas([l('a', '1', 2), l('b', '1', 1)], [l('a', '1', 1), l('c', '2', 3)]);
    expect([...d]).toEqual([['a|1', 1], ['b|1', 1], ['c|2', -3]]);
  });
  it('sin cambios ni servicios no mueve nada', () => {
    expect(diferenciaPiezas([l('a', '1', 2), l('s', 's', 1, true)], [l('a', '1', 2)]).size).toBe(0);
  });
});

describe('soloComentarios', () => {
  const base = { estado: 'completada', origen: 'pos', lineas: [], pagos: [{ metodo: 'efectivo', monto: 1, referencia: null }] } as unknown as VentaRegistrada;
  it('una venta normal se edita completa', () => expect(soloComentarios(base)).toBeNull());
  it('con saldo a favor o cambio físico solo comentarios', () => {
    expect(soloComentarios({ ...base, saldoAFavor: { usado: 10, guardado: 0, saldoFinal: 0 } })).toMatch(/saldo/);
    expect(soloComentarios({ ...base, pagos: [{ metodo: 'cambio_fisico', monto: 1, referencia: null }] })).toMatch(/cambio físico/);
  });
});
