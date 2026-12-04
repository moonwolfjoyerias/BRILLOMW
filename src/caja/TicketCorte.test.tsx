import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { TicketCorte } from './TicketCorte';
import { calcularCorte } from './corte';
import { diferenciaEfectivo } from '../venta/editarVenta';
import type { AjusteVentaCorte } from './turno';

const venta = (folio: string, monto: number) => ({
  folio, cambio: 0, estado: 'completada' as const,
  cliente: { tipo: 'publico' as const, personaId: null, nombre: 'Público general', membresia: null },
  totales: { piezas: 1, totalEtiqueta: monto, total: monto, descuentoMayoreo: 0, baseSinIva: monto / 1.16, iva: monto - monto / 1.16, totalSouvenirs: 0 },
  pagos: [{ metodo: 'efectivo' as const, monto, referencia: null }]
});
const ajuste = (folio: string, fechaVenta: string, efectivo: number): AjusteVentaCorte => ({
  id: folio, fechaDia: '2026-12-04', fechaVenta, caja: 'caja1', folio, por: 'Admin', en: '',
  diferencia: { piezas: 0, total: efectivo, totalEtiqueta: efectivo, descuentoMayoreo: 0, descuentoManual: 0, baseSinIva: 0, iva: 0, souvenirs: 0, totalMayoreo: 0, totalPublico: efectivo, cambioEntregado: 0, excedenteASaldo: 0, porMetodo: { efectivo } }
});
const texto = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ');

describe('ticket de corte: "Tickets editados" en EFECTIVO EN CAJA', () => {
  it('caso del 4-dic: los renglones cuadran con el esperado (2,650 + 1,694 − 144 − 191.60 = 4,008.40)', () => {
    const r = calcularCorte(
      { fondoInicial: 2650, movimientos: [{ id: 'm', tipo: 'retiro', monto: 144, motivo: 'Garrafones', por: { uid: '', nombre: '', rol: '' }, fecha: '' }] },
      [venta('26-200-000020', 1000), venta('26-200-000021', 502.4)],
      [ajuste('26-200-000021', '2026-12-04', -191.6)]
    );
    const t = texto(renderToStaticMarkup(<TicketCorte titulo="CORTE CAJA 1" fecha="2026-12-04" resumen={r} />));
    expect(t).toContain('Ventas en efectivo (como se cobraron): $1,694.00');
    expect(t).toContain('Salidas: -$144.00');
    expect(t).toContain('Tickets editados: -$191.60');
    expect(t).toContain('26-200-000021 · -$191.60');
    expect(t).toContain('Esperado: $4,008.40');
  });

  it('una anulación sale como "(anulado)" y el renglón dice "editados o anulados"; sigue cuadrando', () => {
    const anul = { ...ajuste('26-200-000009', '2026-11-30', -300), tipo: 'anulacion' as const };
    const r = calcularCorte({ fondoInicial: 1000, movimientos: [] }, [venta('26-200-000020', 500)], [anul]);
    const t = texto(renderToStaticMarkup(<TicketCorte titulo="CORTE CAJA 1" fecha="2026-12-04" resumen={r} />));
    expect(t).toContain('Ventas en efectivo (como se cobraron): $500.00');
    expect(t).toContain('Tickets editados o anulados: -$300.00');
    expect(t).toContain('26-200-000009 · -$300.00 (anulado)');
    expect(t).toContain('Esperado: $1,200.00');
  });

  it('sin ediciones en efectivo no sale el renglón y "Ventas en efectivo" es el de siempre', () => {
    const r = calcularCorte({ fondoInicial: 100, movimientos: [] }, [venta('26-200-000001', 50)]);
    const t = texto(renderToStaticMarkup(<TicketCorte titulo="CORTE CAJA 1" fecha="2026-12-04" resumen={r} />));
    expect(t).not.toContain('Tickets editados');
    expect(t).toContain('Ventas en efectivo: $50.00');
  });

  it('un corte guardado antes (sin la lista de editados) se sigue mostrando igual', () => {
    const r = calcularCorte({ fondoInicial: 100, movimientos: [] }, [venta('26-200-000001', 50)]);
    delete r.edicionesEfectivo;
    expect(texto(renderToStaticMarkup(<TicketCorte titulo="CORTE CAJA 1" fecha="2026-12-04" resumen={r} />))).toContain('Esperado: $150.00');
  });
});

describe('editar ticket: diferencia en efectivo (para el aviso amarillo)', () => {
  it('baja, sube, pasa a tarjeta o no cambia', () => {
    expect(diferenciaEfectivo([{ metodo: 'efectivo', monto: 694 }], [{ metodo: 'efectivo', monto: 502.4 }])).toBe(-191.6);
    expect(diferenciaEfectivo([{ metodo: 'efectivo', monto: 100 }], [{ metodo: 'efectivo', monto: 250 }])).toBe(150);
    expect(diferenciaEfectivo([{ metodo: 'efectivo', monto: 200 }], [{ metodo: 'tarjeta', monto: 200 }])).toBe(-200);
    expect(diferenciaEfectivo([{ metodo: 'tarjeta', monto: 200 }], [{ metodo: 'tarjeta', monto: 180 }])).toBe(0);
  });
});
