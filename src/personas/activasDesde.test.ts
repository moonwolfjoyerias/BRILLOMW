import { describe, expect, it } from 'vitest';
import { filtrarPersonas, normalizarPersonaAdmin } from './modelo';
import { rangoFechaMexico, resumirComprasDesde, type CompraActivaDesde } from './activasDesde';

const compras: CompraActivaDesde[] = [
  { personaId: 'ana', tipo: 'venta', estado: 'confirmada', fechaCuenta: '2026-12-05T06:00:00.000Z', normal: 50 },
  { personaId: 'ana', tipo: 'venta', estado: 'confirmada', fechaCuenta: '2026-12-05T18:00:00.000Z', normal: 300 },
  { personaId: 'ana', tipo: 'apartado', estado: 'confirmada', fechaCuenta: '2026-12-07T18:00:00.000Z', monto: 120 },
  { personaId: 'bety', tipo: 'venta', estado: 'rechazada', fechaCuenta: '2026-12-06T18:00:00.000Z', normal: 500 },
  { personaId: 'carla', tipo: 'venta', estado: 'confirmada', fechaCuenta: '2026-12-04T18:00:00.000Z', normal: 700 },
  { personaId: 'ana', tipo: 'apartado', estado: 'confirmada', fechaCuenta: '2026-12-09T05:59:59.999Z', monto: 25 },
  { personaId: 'dora', tipo: 'venta', estado: 'confirmada', fechaCuenta: '2026-12-09T06:00:00.000Z', normal: 900 }
];

describe('compras desde una fecha', () => {
  it('solo agrega compras confirmadas dentro del rango y conserva monto y última fecha', () => {
    const resultado = resumirComprasDesde(compras, '2026-12-05T06:00:00.000Z', '2026-12-09T05:59:59.999Z');
    expect(resultado.get('ana')).toEqual({ compras: 4, monto: 495, ultimaCompra: '2026-12-09T05:59:59.999Z' });
    expect(resultado.has('bety')).toBe(false);
    expect(resultado.has('carla')).toBe(false);
    expect(resultado.has('dora')).toBe(false);
  });

  it('convierte medianoche de Ciudad de México a UTC y respeta el día actual', () => {
    expect(rangoFechaMexico('2026-12-05', new Date('2026-12-08T15:00:00.000Z'))).toEqual({
      hoy: '2026-12-08',
      desde: '2026-12-05T06:00:00.000Z',
      hasta: '2026-12-09T05:59:59.999Z'
    });
  });

  it('se combina con el filtro Tipo ya existente', () => {
    const personas = [
      normalizarPersonaAdmin('ana', { nombre: 'Ana', apellidos: 'Luz', tipo: 'lider' }),
      normalizarPersonaAdmin('carla', { nombre: 'Carla', apellidos: 'Sol', tipo: 'emprendedora' })
    ];
    const resumen = resumirComprasDesde(compras, '2026-12-05T06:00:00.000Z', '2026-12-09T05:59:59.999Z');
    const porTipo = filtrarPersonas(personas, { texto: '', tipo: 'lider', estado: '', categoria: '', liderId: '', rango: '' });
    expect(porTipo.filter(p => resumen.has(p.id)).map(p => p.id)).toEqual(['ana']);
  });
});
