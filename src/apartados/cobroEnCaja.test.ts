import { describe, expect, it } from 'vitest';
import { normalizarVentana } from './modelo';
import { apartadosDeCliente, conDeposito, depositosDelCarrito, lineaDeApartado, problemaPagosConApartado, repartoPorMetodo } from './cobroEnCaja';
import { compraDeVenta } from '../compras/modelo';
import { lineasVendidas } from '../venta/registrarVenta';

const pz = (id: string, total: number, estado = 'activa') => ({ id, productoId: 'p', varianteId: 'v', producto: `Pieza ${id}`, variante: 'Dorado', colorOro: '', material: null, precio: total, total, pagos: [], saldo: estado === 'activa' ? total : 0, estado, fechaSolicitud: '2026-12-20T00:00:00.000Z' });
const v = normalizarVentana('V1', { usuarioId: 'ana', usuarioNombre: 'Ana Demo', estado: 'activa', fechaInicio: '2026-12-20', depositoApartadoDisponible: 150, apartados: [pz('a', 600), pz('b', 300), pz('c', 200, 'liquidada')] });

describe('cobro de apartados en caja (puro)', () => {
  it('piezas activas de la clienta, renglón con su saldo y sin producto (no mueve existencia)', () => {
    expect(apartadosDeCliente([v], 'ana')[0].piezas.map(p => p.id)).toEqual(['a', 'b']);
    expect(apartadosDeCliente([v], 'otra')).toEqual([]);
    const l = lineaDeApartado(v, v.apartados[0]);
    expect(l).toMatchObject({ productoId: null, varianteId: null, precioEtiqueta: 600, descuentoMayoreo: 0, apartado: { ventanaId: 'V1', piezaId: 'a', deposito: 150 } });
  });
  it('el depósito solo se usa si se pagan TODAS las activas', () => {
    expect(depositosDelCarrito([lineaDeApartado(v, v.apartados[0])], [v])[0]).toMatchObject({ cubreTodo: false, aplicado: 0, decision: null });
    const todas = [lineaDeApartado(v, v.apartados[0]), lineaDeApartado(v, v.apartados[1])];
    expect(depositosDelCarrito(todas, [v])[0]).toMatchObject({ cubreTodo: true, aplicado: 150, decision: 'aplicar' });
    expect(depositosDelCarrito(conDeposito(todas, 'V1', false), [v])[0]).toMatchObject({ aplicado: 0, aCredito: 150, decision: 'credito' });
  });
  it('reparto de lo pagado por forma de pago (sin el depósito)', () => {
    expect(repartoPorMetodo([{ metodo: 'deposito_apartado', monto: 150 }, { metodo: 'efectivo', monto: 600 }, { metodo: 'saldo_favor', monto: 200 }], 400)).toEqual([{ metodo: 'efectivo', monto: 300 }, { metodo: 'saldo_favor', monto: 100 }]);
  });
  it('solo dinero o saldo a favor', () => {
    expect(problemaPagosConApartado([{ metodo: 'efectivo' }, { metodo: 'saldo_favor' }, { metodo: 'deposito_apartado' }])).toBeNull();
    expect(problemaPagosConApartado([{ metodo: 'regalo' }])).toMatch(/con dinero/);
  });
  it('la venta no cuenta la pieza de apartado para Plan MW (cuenta su pieza)', () => {
    const cliente = { tipo: 'emprendedora' as const, personaId: 'ana', nombre: 'Ana Demo', membresia: null };
    const lineas = lineasVendidas([lineaDeApartado(v, v.apartados[0])], cliente);
    expect(compraDeVenta({ cliente, lineas, totales: { total: 600 } as never, pagos: [{ metodo: 'efectivo', monto: 600, referencia: null }] })).toBeNull();
  });
});
