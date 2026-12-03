import { describe, expect, it } from 'vitest';
import { buscarDuplicados, planFusion } from './duplicados';
import type { VentaRegistrada } from './registrarVenta';

const linea = (pid: string, importe: number, cantidad = 1) => ({
  productoId: pid, varianteId: 'v1', descripcion: `Pieza ${pid}`, nombre: pid, categoria: 'anillo', colorOro: '', variante: 'Única', codigo: pid,
  material: 'oro-laminado', cantidad, precioEtiqueta: importe * 2, precioUnitario: importe, descuentoAplicado: 50, importe, esServicio: false
});
const venta = (folio: string, d: Partial<VentaRegistrada> & { lineas: ReturnType<typeof linea>[] }) => ({
  folio, id: folio, caja: 'caja1', origen: 'pos', estado: 'completada', fechaDia: '2026-11-20', fechaLocal: '2026-11-20T12:00:00Z',
  cliente: { tipo: 'emprendedora', personaId: 'p1', nombre: 'Ana', membresia: 'MW0001' }, pagos: [], cambio: 0,
  totales: { piezas: 1, total: 0, totalEtiqueta: 0, descuentoMayoreo: 0, baseSinIva: 0, iva: 0, totalSouvenirs: 0 }, ...d
}) as unknown as VentaRegistrada;

describe('tickets dobles de pagos de la página', () => {
  const enLinea = venta('L1', { caja: 'en_linea', origen: 'en_linea', fechaDia: '2026-11-18', lineas: [linea('a', 500), linea('b', 300)] } as never);

  it('encuentra el ticket de la caja con piezas ya pagadas en la Caja en línea', () => {
    const doble = venta('C1', { lineas: [linea('a', 500), linea('c', 200)] });
    const otraPersona = venta('C2', { lineas: [linea('a', 500)], cliente: { tipo: 'emprendedora', personaId: 'p2', nombre: 'Bety', membresia: null } } as never);
    const antes = venta('C3', { fechaDia: '2026-09-01', lineas: [linea('b', 300)] });
    const pares = buscarDuplicados([enLinea, doble, otraPersona, antes]);
    expect(pares).toHaveLength(1);
    expect(pares[0]).toMatchObject({ linea: { folio: 'L1' }, caja: { folio: 'C1' }, repetidas: [{ indice: 0, cantidad: 1 }] });
  });

  it('no vuelve a sugerir lo marcado "No es doble" ni usa la misma pieza dos veces', () => {
    const c1 = venta('C1', { lineas: [linea('a', 500)] });
    const c2 = venta('C2', { lineas: [linea('a', 500)] });
    expect(buscarDuplicados([enLinea, c1, c2]).map(p => p.caja.folio)).toEqual(['C1']);
    const marcado = { ...c1, noDuplicadoDe: ['L1'] } as unknown as VentaRegistrada;
    expect(buscarDuplicados([enLinea, marcado, c2]).map(p => p.caja.folio)).toEqual(['C2']);
  });

  it('fusionar: quita las piezas repetidas y recorta primero la transferencia', () => {
    const doble = venta('C1', {
      lineas: [linea('a', 500), linea('c', 200)],
      pagos: [{ metodo: 'efectivo', monto: 200, referencia: null }, { metodo: 'transferencia', monto: 500, referencia: 'T1' }]
    } as never);
    const plan = planFusion(doble, [{ indice: 0, descripcion: '', cantidad: 1 }])!;
    expect(plan.carrito.map(l => l.clave)).toEqual(['c|v1']);
    expect(plan.total).toBe(200);
    expect(plan.pagos).toEqual([{ metodo: 'efectivo', monto: 200, referencia: null }]);
    expect(planFusion(doble, [{ indice: 0, descripcion: '', cantidad: 1 }, { indice: 1, descripcion: '', cantidad: 1 }])).toBeNull();
  });

  it('el caso real: cobrado en la caja ANTES de confirmar, piezas registradas distinto, mismo total', () => {
    const l = venta('26-200-000033', { caja: 'en_linea', origen: 'en_linea', fechaDia: '2026-12-01', lineas: [{ ...linea('x', 1316.4), productoId: null, varianteId: null, codigo: 'AN-1' }], totales: { piezas: 1, total: 1316.4 } } as never);
    const c = venta('26-200-000030', { fechaDia: '2026-12-01', lineas: [{ ...linea('otro', 1316.4), codigo: 'AN 1' }], totales: { piezas: 1, total: 1316.4 } } as never);
    expect(buscarDuplicados([l, c])).toEqual([expect.objectContaining({ linea: expect.objectContaining({ folio: '26-200-000033' }), caja: expect.objectContaining({ folio: '26-200-000030' }) })]);
    const c2 = venta('C9', { fechaDia: '2026-12-01', lineas: [linea('zz', 1316.4)], totales: { piezas: 1, total: 1316.4 } } as never);
    expect(buscarDuplicados([l, c2])[0]).toMatchObject({ porTotal: true });
  });
});
