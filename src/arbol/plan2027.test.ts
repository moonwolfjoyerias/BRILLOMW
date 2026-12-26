// Plan de compensación 2027: desde 2027-01 se calcula por MES completo.
// Hasta 2026-12 todo sigue igual (P1/P2). Datos inventados "claude_prueba".
import { afterEach, describe, expect, it } from 'vitest';
import {
  comisionesDelMes,
  esMesMensual,
  fijarSinAcompanamiento,
  IVA,
  personasDeLinea,
  rangoDelMes,
  reglasPlan,
  usarConfiguracionPlan,
  type Miembro,
  type PuntosMes
} from './modelo';
import { ascensoPrimeraVez, logrosDelMes, requisitosPara } from './planmw';
import { armarResumenes, type MesResumenMensual } from './resumenEquipoCalculo';
import { clavePago, infoSubPeriodo, montoBonoRango, periodoPorPagar, periodosDePago, textoPeriodoPago } from '../comisiones/modelo';
import { periodoComision } from '../concesiones/reventa';

const persona = (id: string, leaderId: string | null, pts: Record<string, [number, number]>, extra: Partial<Miembro> = {}): Miembro => ({
  id,
  fullName: `Claude Prueba ${id}`,
  leaderId,
  pointsHistory: Object.fromEntries(Object.entries(pts).map(([mk, [p1, p2]]) => [mk, { p1, p2 } as PuntosMes])),
  ...extra
});

/** Líder con `n` directas de `cada` puntos (mitad en cada quincena) en el mes `mk`, y su propia compra. */
function arbolRango(mk: string, n: number, cada: number, compra: [number, number], extraMeses: Record<string, [number, number]> = {}): Miembro[] {
  const lider = persona('claude_prueba_lider', null, { [mk]: compra, ...extraMeses });
  const directas = Array.from({ length: n }, (_, i) => persona(`claude_prueba_d${i}`, lider.id, { [mk]: [cada / 2, cada / 2], ...Object.fromEntries(Object.keys(extraMeses).map(k => [k, [cada / 2, cada / 2]])) }));
  return [lider, ...directas];
}

afterEach(() => usarConfiguracionPlan((_t, _p, d) => d));

describe('qué meses son mensuales', () => {
  it('desde 2027-01 (inclusive); 2026-12 sigue por quincenas', () => {
    expect(esMesMensual('2026-12')).toBe(false);
    expect(esMesMensual('2026-01')).toBe(false);
    expect(esMesMensual('2027-01')).toBe(true);
    expect(esMesMensual('2027-06')).toBe(true);
    const r26 = reglasPlan('2026-12');
    expect([r26.calificadaP1, r26.calificadaP2, r26.mensual]).toEqual([1500, 1500, false]);
    expect(r26.rangos.map(r => r.compraLider)).toEqual([3000, 3000, 1500, 1500]);
    const r27 = reglasPlan('2027-01');
    expect([r27.calificadaMes, r27.activaMes, r27.mensual]).toEqual([3000, 500, true]);
    expect(r27.compraMes).toEqual({ sinRango: 3000, plata: 3000, oro: 3000, diamante: 6000, corona: 6000 });
    // Rangos: mismas metas; la compra del rango es la del mes.
    expect(r27.rangos.map(r => [r.key, r.produccion, r.activas, r.calificadas, r.compraLider])).toEqual([
      ['corona', 180000, 30, 15, 6000], ['diamante', 75000, 15, 9, 6000], ['oro', 52500, 10, 6, 3000], ['plata', 22500, 5, 3, 3000]
    ]);
    // Tasas iguales (sin rango 10/5 incluida).
    expect([1, 2, 3].map(l => r27.tasas[l].sinRango)).toEqual([10, 5, 0]);
    expect(r27.tasas).toEqual(r26.tasas);
  });

  it('Configuración con fecha cambia las cifras mensuales solo en meses mensuales', () => {
    usarConfiguracionPlan((t, p, d, fecha) => (t === 'plan' && p === 'calificada_min_mes' && fecha && fecha >= '2027-03-01' ? 3500 : d));
    expect(reglasPlan('2027-02').calificadaMes).toBe(3000);
    expect(reglasPlan('2027-03').calificadaMes).toBe(3500);
    // 2026 no lee las cifras mensuales.
    usarConfiguracionPlan((_t, p, d) => (p.endsWith('_mes') && p !== 'activa_min_mes' ? 1 : d));
    expect(reglasPlan('2026-12').rangos.map(r => r.compraLider)).toEqual([3000, 3000, 1500, 1500]);
    expect(reglasPlan('2027-01').compraMes.plata).toBe(1);
  });
});

describe('calificadas y rango en 2027-01 (mes completo)', () => {
  it('calificada con 3,000 en el mes partido en dos quincenas; en 2026 cuenta por periodo', () => {
    const ms = [
      persona('claude_prueba_l', null, { '2026-12': [0, 0], '2027-01': [0, 0] }),
      persona('claude_prueba_a', 'claude_prueba_l', { '2026-12': [2000, 1000], '2027-01': [2000, 1000] }),
      persona('claude_prueba_b', 'claude_prueba_l', { '2026-12': [1500, 1499], '2027-01': [1500, 1499] })
    ];
    const ene = rangoDelMes(ms, 'claude_prueba_l', '2027-01');
    expect(ene.mensual).toBe(true);
    expect(ene.calificadas).toBe(1); // a: 3,000; b: 2,999 no
    const dic = rangoDelMes(ms, 'claude_prueba_l', '2026-12');
    expect(dic.mensual).toBe(false);
    expect([dic.calificadasP1, dic.calificadasP2, dic.calificadas]).toEqual([2, 0, 0]); // como hoy
    const lineaA = personasDeLinea(ms, 'claude_prueba_a', '2027-01')[0];
    expect([lineaA.calificadaP1, lineaA.calificadaP2, lineaA.estado]).toEqual([true, true, 'calificada']);
    expect(personasDeLinea(ms, 'claude_prueba_a', '2026-12')[0].estado).toBe('calificada_un_periodo');
  });

  it('Plata: compra del mes de 3,000 sí, 2,999 no', () => {
    const si = rangoDelMes(arbolRango('2027-01', 5, 5000, [2000, 1000]), 'claude_prueba_lider', '2027-01');
    expect(si.rango.key).toBe('plata');
    expect(si.consolidaEn).toBe('mes');
    const no = rangoDelMes(arbolRango('2027-01', 5, 5000, [2000, 999]), 'claude_prueba_lider', '2027-01');
    expect(no.rango.key).toBe('sinRango');
    const e = no.evaluaciones.find(x => x.rango.key === 'plata')!;
    expect([e.okProduccion, e.okActivas, e.okCalificadas, e.okCompra, e.valorCompra]).toEqual([true, true, true, false, 2999]);
    expect(requisitosPara(no, e.rango).map(r => r.nombre)).toEqual(['Producción válida del equipo (mes)', 'Activas (al mes)', 'Calificadas (al mes)', 'Compra de la líder (mes)']);
    // En 2026 la misma compra (2,000 / 999) no llega a 1,500 en cada periodo, como hoy.
    expect(rangoDelMes(arbolRango('2026-12', 5, 5000, [2000, 999]), 'claude_prueba_lider', '2026-12').rango.key).toBe('sinRango');
    expect(rangoDelMes(arbolRango('2026-12', 5, 5000, [1500, 1500]), 'claude_prueba_lider', '2026-12').rango.key).toBe('plata');
  });

  it('Diamante pide 6,000 en el mes (con 5,999 se queda en Oro)', () => {
    expect(rangoDelMes(arbolRango('2027-01', 15, 6000, [3000, 2999]), 'claude_prueba_lider', '2027-01').rango.key).toBe('oro');
    expect(rangoDelMes(arbolRango('2027-01', 15, 6000, [3000, 3000]), 'claude_prueba_lider', '2027-01').rango.key).toBe('diamante');
    // En 2026 Diamante pedía 3,000 en una quincena.
    expect(rangoDelMes(arbolRango('2026-12', 15, 6000, [3000, 0]), 'claude_prueba_lider', '2026-12').rango.key).toBe('diamante');
  });

  it('regla del 50% igual que hoy: el equipo de la línea más fuerte cuenta a la mitad', () => {
    const pts = (a: [number, number]) => ({ '2026-12': a, '2027-01': a });
    const ms = [
      persona('claude_prueba_l', null, pts([0, 0])),
      persona('claude_prueba_fuerte', 'claude_prueba_l', pts([500, 500])),
      persona('claude_prueba_equipo', 'claude_prueba_fuerte', pts([20000, 20000])),
      persona('claude_prueba_otra', 'claude_prueba_l', pts([2500, 2500]))
    ];
    const ene = rangoDelMes(ms, 'claude_prueba_l', '2027-01');
    // 1,000 propia + 40,000 × 50% + 5,000 = 26,000
    expect(ene.validaMes).toBe(26000);
    expect(ene.produccion).toBe(46000);
    expect(rangoDelMes(ms, 'claude_prueba_l', '2026-12').validaMes).toBe(26000);
  });

  it('bono por nuevo rango: primera vez (BONOS_RANGO igual)', () => {
    const ms = arbolRango('2027-01', 5, 5000, [1500, 1500], { '2027-02': [1500, 1500] });
    expect(ascensoPrimeraVez(ms, 'claude_prueba_lider', '2027-01')?.key).toBe('plata');
    expect(ascensoPrimeraVez(ms, 'claude_prueba_lider', '2027-02')).toBeNull();
    expect(logrosDelMes(ms, '2027-01').map(l => [l.ahora.key, l.primeraVez])).toEqual([['plata', true]]);
    expect(montoBonoRango('plata', '2027-01')).toBe(2500);
    expect(montoBonoRango('diamante', '2027-01')).toBe(5000);
  });
});

describe('comisión mensual (una sola por mes)', () => {
  /** Líder sin rango con A (línea 1) y B (línea 2) en 2027-01. */
  const equipoChico = (compra: [number, number], extra: Partial<Miembro> = {}) => [
    persona('claude_prueba_l', null, { '2027-01': compra }, extra),
    persona('claude_prueba_a', 'claude_prueba_l', { '2027-01': [2000, 2000] }),
    persona('claude_prueba_b', 'claude_prueba_a', { '2027-01': [1000, 1000] })
  ];

  it('sin rango cobra 10/5 si compra 3,000 en el mes (sobre subtotal sin IVA)', () => {
    const c = comisionesDelMes(equipoChico([1000, 2000]), 'claude_prueba_l', '2027-01')!;
    expect(c.mensual).toBe(true);
    expect(c.rangoInfo.rango.key).toBe('sinRango');
    expect(c.mes).toBe(c.periodo1);
    expect(c.periodo2.totalComision).toBe(0);
    expect(c.mes!.minRequerido).toBe(3000);
    expect(c.mes!.gated).toBe(false);
    expect(c.mes!.detalle.map(d => [d.linea, d.rate])).toEqual([[1, 10], [2, 5]]);
    // 4,000 × 10% + 2,000 × 5% = 500 bruto; neto = 500 / 1.16
    expect(c.mes!.totalBruta).toBeCloseTo(500, 6);
    expect(c.total).toBeCloseTo(500 / (1 + IVA), 6);
    const sinCompra = comisionesDelMes(equipoChico([1000, 1999]), 'claude_prueba_l', '2027-01')!;
    expect([sinCompra.mes!.gated, sinCompra.total]).toEqual([true, 0]);
  });

  it('Plata cobra con 3,000 en el mes y no con 2,999; Diamante pide 6,000', () => {
    const conRango = (k: 'plata' | 'diamante', compra: [number, number]) => equipoChico(compra, { manualRank: { '2027-01': k } });
    expect(comisionesDelMes(conRango('plata', [3000, 0]), 'claude_prueba_l', '2027-01')!.mes!.gated).toBe(false);
    expect(comisionesDelMes(conRango('plata', [2999, 0]), 'claude_prueba_l', '2027-01')!.total).toBe(0);
    const d1 = comisionesDelMes(conRango('diamante', [3000, 2999]), 'claude_prueba_l', '2027-01')!;
    expect([d1.mes!.minRequerido, d1.mes!.gated, d1.total]).toEqual([6000, true, 0]);
    const d2 = comisionesDelMes(conRango('diamante', [3000, 3000]), 'claude_prueba_l', '2027-01')!;
    expect(d2.mes!.gated).toBe(false);
    expect(d2.mes!.totalBruta).toBeCloseTo(4000 * 0.1 + 2000 * 0.1, 6);
  });

  it('"No hizo acompañamiento" deja la comisión del mes en $0 con su motivo; se puede quitar', () => {
    const ms = equipoChico([1500, 1500]);
    const antes = comisionesDelMes(ms, 'claude_prueba_l', '2027-01')!.total;
    expect(antes).toBeGreaterThan(0);
    expect(fijarSinAcompanamiento(ms, 'claude_prueba_l', '2027-01', '  ', 'Admin Prueba')).toBe('Escribe el motivo.');
    expect(fijarSinAcompanamiento(ms, 'claude_prueba_l', '2027-01', 'No acompañó a su línea 1', 'Admin Prueba', new Date('2027-02-01T10:00:00Z'))).toBeNull();
    const c = comisionesDelMes(ms, 'claude_prueba_l', '2027-01')!;
    expect(c.total).toBe(0);
    expect(c.totalCalculado).toBeCloseTo(antes, 6);
    expect(c.sinAcompanamiento).toEqual({ motivo: 'No acompañó a su línea 1', por: 'Admin Prueba', en: '2027-02-01T10:00:00.000Z' });
    expect(fijarSinAcompanamiento(ms, 'claude_prueba_l', '2027-01', null, 'Admin Prueba')).toBeNull();
    expect(comisionesDelMes(ms, 'claude_prueba_l', '2027-01')!.total).toBeCloseTo(antes, 6);
    expect(ms[0].sinAcompanamiento).toBeUndefined();
    // Solo en meses mensuales.
    expect(fijarSinAcompanamiento(ms, 'claude_prueba_l', '2026-12', 'x', 'Admin Prueba')).toMatch(/enero 2027/);
  });
});

describe('pagos: un solo pago por mes desde 2027-01', () => {
  it('periodos, claves y fechas de pago', () => {
    expect(periodosDePago('2026-12')).toEqual(['p1', 'p2']);
    expect(periodosDePago('2027-01')).toEqual(['mes']);
    expect(clavePago('cp_claude', '2027-01', 'mes')).toBe('cp_claude__2027-01__mes');
    expect(textoPeriodoPago('2027-01', 'mes')).toBe('2027-01');
    expect(infoSubPeriodo('2027-01', 'mes')).toEqual({ label: 'Mes completo · 1–31', rango: '1–31 de enero', fechaPago: '5 de febrero 2027' });
    expect(infoSubPeriodo('2027-02', 'mes').label).toBe('Mes completo · 1–28');
    expect(infoSubPeriodo('2027-12', 'mes').fechaPago).toBe('5 de enero 2028');
  });

  it('la fecha de pago no decide las reglas: manda el mes de las comisiones', () => {
    const en = (iso: string) => periodoPorPagar(new Date(iso));
    expect(en('2026-12-20T18:00:00Z')).toEqual({ mk: '2026-12', sub: 'p1' });
    expect(en('2027-01-04T18:00:00Z')).toEqual({ mk: '2026-12', sub: 'p2' }); // se paga el 5 de enero, como hoy
    expect(en('2027-01-20T18:00:00Z')).toEqual({ mk: '2026-12', sub: 'p2' }); // enero no tiene Periodo 1
    expect(en('2027-02-03T18:00:00Z')).toEqual({ mk: '2027-01', sub: 'mes' });
    expect(en('2027-02-20T18:00:00Z')).toEqual({ mk: '2027-01', sub: 'mes' });
    expect(periodoComision('2026-12-20T18:00:00.000Z')).toBe('2026-12-p2');
    expect(periodoComision('2027-01-20T18:00:00.000Z')).toBe('2027-01');
  });

  it('2026-12 P2 (pagado en enero 2027) se calcula exactamente como hoy', () => {
    const ms = [
      persona('claude_prueba_l', null, { '2026-12': [1500, 1400] }, { manualRank: { '2026-12': 'plata' } }),
      persona('claude_prueba_a', 'claude_prueba_l', { '2026-12': [1000, 2000] }),
      persona('claude_prueba_b', 'claude_prueba_a', { '2026-12': [500, 700] })
    ];
    const c = comisionesDelMes(ms, 'claude_prueba_l', '2026-12')!;
    expect([c.mensual, c.mes, c.sinAcompanamiento]).toEqual([false, null, null]);
    expect([c.periodo1.minRequerido, c.periodo2.minRequerido]).toEqual([1500, 1500]);
    expect(c.periodo1.totalBruta).toBeCloseTo(150, 6);
    expect([c.periodo2.gated, c.periodo2.totalComision]).toEqual([true, 0]); // 1,400 < 1,500 en P2
    ms[0].pointsHistory!['2026-12'] = { p1: 1500, p2: 1500 };
    const c2 = comisionesDelMes(ms, 'claude_prueba_l', '2026-12')!;
    expect(c2.periodo2.totalBruta).toBeCloseTo(270, 6);
    expect(c2.total).toBeCloseTo((150 + 270) / (1 + IVA), 6);
    expect(infoSubPeriodo('2026-12', 'p2')).toEqual({ label: 'Periodo 2 · 16–31', rango: '16–31 de diciembre', fechaPago: '5 de enero 2027' });
    expect([clavePago('cp_claude', '2026-12', 'p2'), textoPeriodoPago('2026-12', 'p2')]).toEqual(['cp_claude__2026-12__p2', '2026-12-p2']);
  });
});

describe('resumenEquipo (lo que lee el portal)', () => {
  it('meses ≥ 2027-01: modo mensual, sin p1/p2; 2026-12 igual que siempre', () => {
    const ms = arbolRango('2027-01', 5, 5000, [1500, 1500], { '2026-12': [1500, 1500] }).map(m => ({ ...m, portalPersonaId: `c_${m.id}` }));
    fijarSinAcompanamiento(ms, 'claude_prueba_lider', '2027-01', 'Sin acompañamiento (prueba)', 'Admin Prueba');
    const cuentas = new Map(ms.map(m => [`c_${m.id}`, { id: `c_${m.id}`, nombre: m.fullName }]));
    const r = armarResumenes(ms, cuentas, new Date(2027, 0, 25, 12)).find(x => x.personaId === 'c_claude_prueba_lider')!;
    const ene = r.meses.find(m => m.mes === '2027-01') as MesResumenMensual;
    expect(ene.modo).toBe('mensual');
    expect('p1' in ene || 'p2' in ene).toBe(false);
    expect(ene.puntos).toBe(3000);
    expect(ene.compraLider).toBe(3000);
    expect(typeof ene.produccion).toBe('number');
    expect(ene.comision!.neta).toBe(0);
    expect(ene.comision!.netaCalculada).toBeGreaterThan(0);
    expect(ene.comision!.sinAcompanamiento).toEqual({ motivo: 'Sin acompañamiento (prueba)' });
    expect(Object.keys(ene.comision!).sort()).toEqual(['bruta', 'iva', 'mes', 'neta', 'netaCalculada', 'sinAcompanamiento']);
    const dic = r.meses.find(m => m.mes === '2026-12')!;
    expect(dic.modo).toBeUndefined();
    expect(dic).toMatchObject({ p1: 1500, p2: 1500 });
    const integ = r.equipo![0].meses.find(m => m.mes === '2027-01')!;
    expect(integ).toEqual({ mes: '2027-01', modo: 'mensual', puntos: 5000, activa: true, calificada: true });
    expect(r.equipo![0].meses.find(m => m.mes === '2026-12')).toEqual({ mes: '2026-12', p1: 2500, p2: 2500, activa: true, calificada: { p1: true, p2: true } });
  });
});
