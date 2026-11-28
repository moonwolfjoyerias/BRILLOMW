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
});
