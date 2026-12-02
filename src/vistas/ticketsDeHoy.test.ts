import { describe, expect, it } from 'vitest';
import { filtrarTicketsHoy } from './TicketsDeHoy';
import type { VentaRegistrada } from '../venta/registrarVenta';

const v = (folio: string, caja: string, hora: string, nombre: string) =>
  ({ folio, caja, fechaLocal: `2026-12-02T${hora}:00`, cliente: { nombre }, totales: { total: 100, piezas: 1 }, estado: 'completada' }) as unknown as VentaRegistrada;

describe('tickets de hoy', () => {
  const ventas = [v('26-1', 'caja1', '10:00', 'Valeria Ramírez'), v('26-2', 'caja2', '12:00', 'Ana'), v('26-3', 'en_linea', '11:00', 'Público')];
  it('todas las cajas, del más reciente al más viejo', () => {
    expect(filtrarTicketsHoy(ventas, null, '').map(x => x.folio)).toEqual(['26-2', '26-3', '26-1']);
  });
  it('solo esta caja y búsqueda sin acentos', () => {
    expect(filtrarTicketsHoy(ventas, 'caja1', '').map(x => x.folio)).toEqual(['26-1']);
    expect(filtrarTicketsHoy(ventas, null, 'ramirez').map(x => x.folio)).toEqual(['26-1']);
    expect(filtrarTicketsHoy(ventas, null, '26-3').map(x => x.folio)).toEqual(['26-3']);
  });
});
