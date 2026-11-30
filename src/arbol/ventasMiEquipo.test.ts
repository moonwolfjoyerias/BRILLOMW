import { describe, expect, it } from 'vitest';
import { columnaDePago, filasVentasMiEquipo } from './ventasMiEquipo';

describe('documento Ventas para mi-equipo', () => {
  it('columnas por método de pago', () => {
    expect([columnaDePago('efectivo'), columnaDePago('tarjeta'), columnaDePago('transferencia'), columnaDePago('aplazo'), columnaDePago('gala')]).toEqual(['EFECTIVO', 'TERMINAL', 'TRANSFERENCIA', 'APLAZO', null]);
  });
  it('una fila por e/l con su código, público general y cambio físico arriba; puntos de BRILLO', () => {
    const v = (cliente: Record<string, unknown>, pagos: [string, number][], estado = 'completada') => ({ estado, cliente, pagos: pagos.map(([metodo, monto]) => ({ metodo, monto, referencia: null })) }) as never;
    const filas = filasVentasMiEquipo([
      v({ tipo: 'publico', personaId: null, nombre: 'Público general' }, [['efectivo', 300], ['tarjeta', 200]]),
      v({ tipo: 'emprendedora', personaId: 'A', nombre: 'Ana' }, [['efectivo', 199.6], ['cambio_fisico', 80]]),
      v({ tipo: 'emprendedora', personaId: 'A', nombre: 'Ana' }, [['transferencia', 500]], 'cancelada'),
      v({ tipo: 'lider', personaId: 'B', nombre: 'Bety' }, [['aplazo', 1000]])
    ], new Map([['A', 279.6], ['B', 950], ['C', 100]]), new Map([['A', { nombre: 'Ana López', codigo: '000123' }], ['B', { nombre: 'Bety Ruiz', codigo: 'MW0007' }], ['C', { nombre: 'Carla', codigo: '' }]]));
    expect(filas.map(f => f.nombre)).toEqual(['CAMBIO FISICO (000002)', 'CLIENTE GENERAL (000001)', 'ANA LÓPEZ (000123)', 'BETY RUIZ (MW0007)', 'CARLA']);
    expect(filas[1]).toMatchObject({ EFECTIVO: 300, TERMINAL: 200, puntos: 500 });
    expect(filas[2]).toMatchObject({ EFECTIVO: 199.6, TRANSFERENCIA: 0, puntos: 279.6 });
    expect(filas[3]).toMatchObject({ APLAZO: 1000, puntos: 950 });
    expect(filas[0].puntos).toBe(80);
  });
});
