import { describe, expect, it } from 'vitest';
import { primeraQuincenaAronium, quincenaDeFecha, totalesInvertidos } from './totalInvertido';
import { ComprasBrillo, idCompraPieza } from './modelo';
import type { Ventana } from '../apartados/modelo';

const venta = (folio: string, personaId: string, fechaCuenta: string, normal: number, souvenir = 0, estado = 'confirmada') =>
  [`vt__${folio}`, { tipo: 'venta', folio, personaId, personaNombre: '', normal, souvenir, estado, fechaCuenta, origen: 'brillo', por: '', porRol: '', en: fechaCuenta }] as const;
const pieza = (ventanaId: string, piezaId: string, personaId: string, estado: string, fechaCuenta: string | null, extra: Record<string, unknown> = {}) =>
  [idCompraPieza(ventanaId, piezaId), { tipo: 'apartado', ventanaId, piezaId, personaId, personaNombre: '', producto: '', monto: 0, estado, fechaCuenta, fechaLiquidacion: fechaCuenta ?? '', ...extra }] as const;
const ventana = (id: string, usuarioId: string, piezas: { id: string; total: number }[]) =>
  ({ id, usuarioId, apartados: piezas.map(p => ({ ...p, estado: 'liquidada', pagos: [{ fecha: '2026-12-01T10:00:00Z' }] })) }) as unknown as Ventana;

describe('total invertido con MW', () => {
  const aronium = {
    importadas: new Set(['2026-10-p1', '2026-10-p2', '2026-11-p1']),
    montos: { '2026-10-p1': { ana: 3000 }, '2026-10-p2': { ana: 2000 }, '2026-11-p1': { ana: 1500, otra: 999 }, '2026-09-p2': { ana: 7777 } }
  };
  const compras = new ComprasBrillo(new Map<string, never>([
    venta('B-1', 'ana', '2026-12-03T18:00:00Z', 1000, 200) as never, // tienda: 1,200
    venta('B-2', 'ana', '2026-11-10T18:00:00Z', 500) as never, // 1ª de nov: ya viene de Aronium → no se suma
    venta('B-3', 'ana', '2026-12-05T18:00:00Z', 900, 0, 'cancelada') as never, // cancelada → no suma
    pieza('V1', 'a', 'ana', 'confirmada', '2026-12-08T18:00:00Z') as never, // 800
    pieza('V1', 'b', 'ana', 'rechazada', null) as never, // rechazada → no suma
    pieza('V1', 'c', 'ana', 'confirmada', '2026-12-09T18:00:00Z', { noCuenta: { motivo: 'regalo' } }) as never, // "No cuenta" → no suma
    pieza('V1', 'd', 'ana', 'pendiente', null) as never // pendiente → no suma
  ]));
  const ventanas = [ventana('V1', 'ana', [{ id: 'a', total: 800 }, { id: 'b', total: 400 }, { id: 'c', total: 300 }, { id: 'd', total: 250 }])];

  it('suma Aronium + tickets + apartados confirmados', () => {
    const t = totalesInvertidos(ventanas, compras, aronium).get('ana')!;
    expect(t).toEqual({ aronium: 6500, tienda: 1200, apartados: 800, cubiertoPorAronium: 500, total: 8500 });
  });

  it('una quincena con Aronium y compras de BRILLO no se cuenta doble', () => {
    expect(quincenaDeFecha('2026-11-10T18:00:00Z')).toBe('2026-11-p1');
    expect(quincenaDeFecha('2026-11-16T18:00:00Z')).toBe('2026-11-p2');
    const t = totalesInvertidos(ventanas, compras, aronium).get('ana')!;
    expect(t.aronium).toBe(6500); // 2026-09-p2 no está importada: no cuenta
    expect(t.cubiertoPorAronium).toBe(500);
  });

  it('los tickets cancelados y los apartados rechazados o "No cuenta" no suman', () => {
    const solo = totalesInvertidos(ventanas, compras, { importadas: new Set<string>(), montos: {} }).get('ana')!;
    expect(solo.tienda).toBe(1700); // 1,200 + 500 (sin Aronium esa quincena sí cuenta); la cancelada no
    expect(solo.apartados).toBe(800);
  });

  it('cada persona por separado y la primera quincena importada', () => {
    expect(totalesInvertidos(ventanas, compras, aronium).get('otra')?.total).toBe(999);
    expect(primeraQuincenaAronium(aronium)).toBe('1ª quincena de octubre 2026');
    expect(primeraQuincenaAronium({ importadas: new Set(), montos: {} })).toBeNull();
  });
});
