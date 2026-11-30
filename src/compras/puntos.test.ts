import { describe, expect, it } from 'vitest';
import { cuentaConBrillo, montoQueCuenta, puntosDelMesPorPersona, quincenaDe, quincenaEmpezo, rangoConsultaMes } from './puntos';

describe('puntos desde las compras de BRILLO', () => {
  it('quincena con la hora de San Luis Potosí', () => {
    expect(quincenaDe('2026-12-16T05:30:00.000Z')).toEqual({ mk: '2026-12', periodo: 1 }); // 15 dic, 11:30 p.m.
    expect(quincenaDe('2026-12-16T06:30:00.000Z')).toEqual({ mk: '2026-12', periodo: 2 });
    expect(quincenaDe('2027-01-01T05:00:00.000Z')).toEqual({ mk: '2026-12', periodo: 2 }); // 31 dic, 11 p.m.
  });

  it('cuenta lo pagado sin souvenirs; rechazadas no cuentan', () => {
    expect(montoQueCuenta({ tipo: 'venta', estado: 'confirmada', fechaCuenta: 'x', normal: 300, souvenir: 80 })).toBe(300);
    expect(montoQueCuenta({ tipo: 'apartado', estado: 'confirmada', fechaCuenta: 'x', monto: 150 })).toBe(150);
    expect(montoQueCuenta({ tipo: 'apartado', estado: 'rechazada', fechaCuenta: null, monto: 150 })).toBe(0);
  });

  it('suma por persona y quincena del mes', () => {
    const m = puntosDelMesPorPersona([
      { tipo: 'venta', personaId: 'A', personaNombre: 'Ana', estado: 'confirmada', fechaCuenta: '2026-12-03T18:00:00.000Z', normal: 199.6, souvenir: 0 },
      { tipo: 'venta', personaId: 'A', estado: 'confirmada', fechaCuenta: '2026-12-20T18:00:00.000Z', normal: 500, souvenir: 40 },
      { tipo: 'apartado', personaId: 'A', estado: 'confirmada', fechaCuenta: '2026-12-10T18:00:00.000Z', monto: 100 },
      { tipo: 'venta', personaId: 'B', estado: 'confirmada', fechaCuenta: '2026-11-30T18:00:00.000Z', normal: 999, souvenir: 0 }
    ], '2026-12');
    expect(m.get('A')).toEqual({ personaId: 'A', personaNombre: 'Ana', p1: 299.6, p2: 500, mes: 799.6 });
    expect(m.has('B')).toBe(false);
  });

  it('solo desde diciembre de 2026; rangos y quincenas', () => {
    expect(cuentaConBrillo('2026-11')).toBe(false);
    expect(cuentaConBrillo('2026-12')).toBe(true);
    expect(rangoConsultaMes('2026-12')).toEqual({ desde: '2026-12-01T00:00:00.000Z', hasta: '2027-01-01T12:00:00.000Z' });
    expect(quincenaEmpezo('2026-12', 2, '2026-12-10T18:00:00.000Z')).toBe(false);
    expect(quincenaEmpezo('2026-12', 2, '2026-12-16T18:00:00.000Z')).toBe(true);
  });
});
