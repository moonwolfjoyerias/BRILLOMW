import { describe, expect, it } from 'vitest';
import { diferenciaCorteVenta, diferenciaPiezas, soloComentarios } from './editarVenta';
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
  it('permite editar ventas con cambio físico', () => {
    expect(soloComentarios({
      ...base,
      cambioFisico: { id: 'c1', piezas: [], valor: 0, usado: 0, aSaldo: 0, regresado: null },
      pagos: [{ metodo: 'cambio_fisico', monto: 1, referencia: null }]
    })).toBeNull();
  });
  it('con saldo a favor solo comentarios', () => {
    expect(soloComentarios({ ...base, saldoAFavor: { usado: 10, guardado: 0, saldoFinal: 0 } })).toMatch(/saldo/);
  });
});

describe('diferenciaCorteVenta', () => {
  it('calcula diferencias de venta y pagos para llevarlas al día de edición', () => {
    const venta = (total: number, efectivo: number) => ({
      totales: {
        piezas: 2,
        total,
        totalEtiqueta: total,
        descuentoMayoreo: 0,
        baseSinIva: Math.round((total / 1.16) * 100) / 100,
        iva: Math.round((total - total / 1.16) * 100) / 100,
        totalSouvenirs: 0
      },
      cliente: { tipo: 'publico' },
      pagos: [{ metodo: 'efectivo', monto: efectivo, referencia: null }],
      cambio: 0
    }) as unknown as VentaRegistrada;
    expect(diferenciaCorteVenta(venta(100, 100), venta(80, 80))).toMatchObject({
      total: -20,
      piezas: 0,
      porMetodo: { efectivo: -20 }
    });
  });
});
