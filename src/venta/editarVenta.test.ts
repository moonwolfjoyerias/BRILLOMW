import { describe, expect, it } from 'vitest';
import { datosCambioFisicoEditado, diferenciaCorteVenta, diferenciaPiezas, promosEdicion, saldoDeTicket, soloComentarios } from './editarVenta';
import type { ClienteVenta } from './carrito';
import type { PiezaCambio } from './cambios';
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
  it('todo ticket se edita completo (saldo, promociones, garantía, en línea); solo las canceladas no', () => {
    expect(soloComentarios({ ...base, saldoAFavor: { usado: 10, guardado: 0, saldoFinal: 0 } })).toBeNull();
    expect(soloComentarios({ ...base, origen: 'en_linea' } as never)).toBeNull();
    expect(soloComentarios({ ...base, estado: 'cancelada' })).toMatch(/cancelada/);
  });
});

describe('promosEdicion y saldoDeTicket', () => {
  const v = { lineas: [
    { productoId: 'a', varianteId: '1', cantidad: 2, descuentoPromocion: 40 },
    { productoId: 'b', varianteId: '1', cantidad: 1 }
  ] } as unknown as VentaRegistrada;
  it('cada pieza que se queda conserva su promoción; las nuevas van sin', () => {
    expect(promosEdicion(v, [{ clave: 'a|1', cantidad: 1 }, { clave: 'b|1', cantidad: 1 }, { clave: 'c|1', cantidad: 3 }])).toEqual({ porLinea: { 'a|1': 20 }, total: 20 });
  });
  it('saldo usado y guardado del ticket', () => {
    expect(saldoDeTicket([{ metodo: 'saldo_favor', monto: 30 }, { metodo: 'efectivo', monto: 10 }], { aSaldo: 5 }, 2.5)).toEqual({ usado: 30, guardado: 7.5 });
  });
});

describe('datosCambioFisicoEditado', () => {
  it('reasigna el cambio a otra e/l sin quitar las piezas físicas', () => {
    const cliente: ClienteVenta = { tipo: 'lider', personaId: 'nueva', nombre: 'Luz', membresia: null };
    const piezas: PiezaCambio[] = [{
      clave: 'anillo|7|1', productoId: 'anillo', varianteId: '7', codigo: 'AN-1',
      nombre: 'Anillo', categoria: 'anillos', colorOro: 'Dorado', variante: '7',
      precioEtiqueta: 250, descuento: 0, valor: 250
    }];
    expect(datosCambioFisicoEditado(cliente, {
      id: 'cambio-1', piezas, valor: 250, usado: 200, aSaldo: 50, regresado: null
    }, 'ahora')).toEqual({
      personaId: 'nueva',
      cliente,
      piezas,
      actualizadoEn: 'ahora'
    });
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
