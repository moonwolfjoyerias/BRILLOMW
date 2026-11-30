import { describe, expect, it } from 'vitest';
import { calcularReporte } from './reportes';
import type { VentaRegistrada } from '../venta/registrarVenta';

const v = (folio: string, tipo: string, usuario: string, pagos: [string, number][], extra: Partial<VentaRegistrada> = {}): VentaRegistrada => ({
  folio, caja: 'caja1', estado: 'completada', cliente: { tipo, personaId: tipo === 'publico' ? null : 'p', nombre: 'x', membresia: null }, cobradoPor: { uid: 'u', nombre: usuario, rol: 'staff' },
  pagos: pagos.map(([metodo, monto]) => ({ metodo, monto, referencia: null })), totales: { total: pagos.reduce((s, p) => s + p[1], 0), piezas: 1 },
  lineas: [{ productoId: 'A', nombre: 'Anillo', codigo: 'AN1', cantidad: 1, importe: 100, esServicio: false }], ...extra
} as unknown as VentaRegistrada);

describe('reportes de documentos', () => {
  it('tipo de pago, por cliente y por usuario', () => {
    const r = calcularReporte([
      v('1', 'publico', 'Ana', [['tarjeta', 100]]),
      v('2', 'emprendedora', 'Ana', [['efectivo', 50], ['tarjeta', 50]]),
      v('3', 'publico', 'Luis', [['efectivo', 80]]),
      v('4', 'publico', 'Luis', [['efectivo', 80]], { estado: 'cancelada' })
    ]);
    expect(r).toMatchObject({ ventas: 3, canceladas: 1, total: 280 });
    expect(r.porMetodo.find(m => m.metodo === 'tarjeta')).toEqual({ metodo: 'tarjeta', tickets: 2, monto: 150 });
    expect(r.porCliente.find(g => g.nombre === 'Público general')).toMatchObject({ tickets: 2, total: 180 });
    expect(r.porUsuario.find(g => g.nombre === 'Ana')!.porMetodo.tarjeta).toEqual({ tickets: 2, monto: 150 });
    expect(r.masVendidas[0]).toMatchObject({ nombre: 'Anillo', piezas: 3 });
  });

  it('relación de "Mayoreo sin alta": agrupa por teléfono', () => {
    const sa = (folio: string, nombre: string, telefono: string, fechaDia: string, total: number, estado = 'completada') =>
      v(folio, 'emprendedora', 'Ana', [['efectivo', total]], { fechaDia, estado, cliente: { tipo: 'emprendedora', personaId: null, nombre, membresia: null, sinAlta: { telefono } } } as Partial<VentaRegistrada>);
    const r = calcularReporte([
      sa('1', 'Rosa', '444 123 4567', '2026-11-02', 300),
      sa('2', 'Rosa M.', '4441234567', '2026-11-20', 200),
      sa('3', 'Lupe', '4449998877', '2026-11-10', 150),
      sa('4', 'Lupe', '4449998877', '2026-11-11', 999, 'cancelada'),
      v('5', 'emprendedora', 'Ana', [['efectivo', 80]])
    ]);
    expect(r.sinAlta).toEqual([
      { nombre: 'Rosa M.', telefono: '444 123 4567', compras: 2, piezas: 2, total: 500, ultima: '2026-11-20', folios: ['1', '2'] },
      { nombre: 'Lupe', telefono: '4449998877', compras: 1, piezas: 1, total: 150, ultima: '2026-11-10', folios: ['3'] }
    ]);
    expect(r.porCliente.find(g => g.nombre === 'Emprendedora sin alta')).toMatchObject({ tickets: 3, total: 650 });
  });
});
