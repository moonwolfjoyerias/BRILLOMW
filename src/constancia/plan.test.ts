import { describe, expect, it } from 'vitest';
import { aplicarMonto, calcularPlan, leerHojaConstancia, planNuevo } from './plan';
import { fueraDesdePrevio, planAgregado, planConEsteMes } from './plan';

const HITOS = [{ meses: 6, premio: 'Tablet' }, { meses: 8, premio: 'Pantalla' }, { meses: 10, premio: 'Laptop' }, { meses: 12, premio: 'Viaje' }];
const plan = (inicio: string, montos: (number | 'libre' | 'x')[]) => {
  const meses: Record<string, { monto: number; libre?: boolean; sinCompra?: boolean }> = {};
  montos.forEach((m, i) => {
    const [y, mm] = inicio.split('-').map(Number);
    const d = new Date(y, mm - 1 + i, 1);
    const k = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    meses[k] = m === 'libre' ? { monto: 0, libre: true } : m === 'x' ? { monto: 0, sinCompra: true } : { monto: m };
  });
  return { inicio, meses, entregados: {} };
};

describe('Plan de constancia', () => {
  it('cuenta compras de $8,000 acumuladas y el excedente cubre un mes bajo', () => {
    // Carmen: un mes de $7,733 se cubre con lo que sobró antes.
    const r = calcularPlan(plan('2025-10', [8247, 8116, 8000, 8425, 8081, 7733, 0]), HITOS, '2026-04');
    expect([r.estado, r.compras, r.acumulado, r.mesDelReto]).toEqual(['activa', 6, 48602, 7]);
    expect(r.hitosAlcanzados.map(h => h.premio)).toEqual(['Tablet']);
    expect([r.siguiente?.premio, r.faltaSiguiente, r.faltaMes]).toEqual(['Pantalla', 15398, 7398]);
  });
  it('el premio sale por compras aunque sean menos meses', () => {
    const r = calcularPlan(plan('2026-04', [19547, 30114, 2330]), HITOS, '2026-06');
    expect([r.compras, r.hitosAlcanzados.length]).toEqual([6, 1]);
  });
  it('se cae si un mes no compra nada, aunque tenga acumulado', () => {
    const r = calcularPlan(plan('2026-05', [30000, 0, 9000]), HITOS, '2026-08');
    expect([r.estado, r.caidaEn]).toEqual(['caida', '2026-06']);
    expect(calcularPlan(plan('2026-05', [30000, 'x', 9000]), HITOS, '2026-08').caidaEn).toBe('2026-06');
  });
  it('se cae si el acumulado no alcanza lo que pide el reto', () => {
    const r = calcularPlan(plan('2026-07', [10979, 1679]), HITOS, '2026-09');
    expect([r.estado, r.caidaEn]).toEqual(['caida', '2026-08']);
  });
  it('un mes libre no se exige y quien completó sigue acumulando sin caerse', () => {
    const r = calcularPlan(plan('2026-04', [8655, 10015, 'libre', 5986]), HITOS, '2026-08');
    expect([r.estado, r.mesDelReto, r.faltaMes]).toEqual(['activa', 4, 8000 * 4 - 24656]);
    const listo = calcularPlan(plan('2025-11', [...Array(12).fill(9000), 0, 500]), HITOS, '2027-01');
    expect([listo.estado, listo.completado, listo.compras, listo.faltaMes]).toEqual(['activa', true, 13, 0]);
  });
  it('cada carga reemplaza lo que va del mes', () => {
    let p = planNuevo('P1', 'Ana', '2026-11');
    p = aplicarMonto(p, '2026-11', 3000, 'corte 14');
    p = aplicarMonto(p, '2026-11', 8200, 'cierre');
    expect(calcularPlan(p, HITOS, '2026-11')).toMatchObject({ montoMesActual: 8200, compras: 1, faltaMes: 0 });
  });
});

describe('Lectura de la hoja del Excel', () => {
  // Renglones como los trae la hoja: premios, números 1–12, y por persona su nombre y montos.
  const f = (...v: (string | number | null)[]) => v;
  const filas = [
    f(null, null, null, null, null, null, 48000, null, 64000),
    f(null, null, null, null, null, null, 'TABLET', null, 'TELE'),
    f(null, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 'suma total'),
    f('CARMEN MATA', null, null, null, null, null, 'ENTREGADO', null, null, 'junio', 'julio'),
    f(null, 8247, 8116, 8000, 8425, 8081, 7733, 8025, 8185, 8198, 8017),
    f('TERESA MARGARITA MW25075 (MW25075)', 'ABRIL', 'JUNIO', 'JULIO'),
    f(null, 8655, 10015, 'LIBRE'),
    f('MARIA LUISA'),
    f('INICIO AGOSTO', 8159, 3551)
  ];
  it('ubica cada columna en su mes del calendario y marca entregas, libres y huecos', () => {
    const r = leerHojaConstancia(filas, '2026-11');
    if (typeof r === 'string') throw new Error(r);
    expect(r.map(x => [x.nombreExcel, x.codigo, x.inicio])).toEqual([
      ['CARMEN MATA', '', '2025-10'],
      ['TERESA MARGARITA MW25075 (MW25075)', 'MW25075', '2026-04'],
      ['MARIA LUISA', '', '2026-08']
    ]);
    expect(Object.keys(r[0].entregados)).toEqual(['6']);
    expect(r[0].meses['2026-07'].monto).toBe(8017);
    expect(r[1].meses['2026-05']).toMatchObject({ libre: true, origen: 'excel-hueco' });
    expect(r[1].meses['2026-07']).toMatchObject({ libre: true });
    expect(r[1].avisos[0]).toMatch(/brinca Mayo 2026/);
    expect(r[2].meses['2026-09'].monto).toBe(3551);
  });
});

describe('agregar persona con lo que llevaba antes de BRILLO', () => {
  const H = [{ meses: 6, premio: 'Tablet' }, { meses: 8, premio: 'Pantalla' }, { meses: 10, premio: 'Laptop' }, { meses: 12, premio: 'Viaje' }];
  const HOY = '2026-12';
  const base = { personaId: 'p1', personaNombre: 'Ana Demo', inicio: '2026-07', incluyeEsteMes: false, compraEsteMes: 0, entregados: [], porNombre: 'Admin Demo' };
  const armar = (d: Partial<Parameters<typeof planAgregado>[0]>) => {
    const r = planAgregado({ ...base, monto: 0, ...d }, HOY, new Date('2026-12-22T12:00:00Z'));
    if ('error' in r) throw new Error(r.error);
    return r.plan;
  };

  it('sin incluir este mes: el previo es lo escrito, hasta el mes pasado, y este mes lo llena BRILLO', () => {
    const plan = armar({ monto: 45000, compraEsteMes: 2000 });
    expect(plan.previo).toMatchObject({ monto: 45000, hasta: '2026-11', registradoPor: 'Admin Demo' });
    const r = calcularPlan(planConEsteMes(plan, HOY, 2000), H, HOY);
    expect(r.estado).toBe('activa');
    expect(r.acumulado).toBe(47000);
    expect(r.compras).toBe(5);
    expect(r.mesDelReto).toBe(6);
    expect(r.faltaMes).toBe(1000);
    expect(r.meses.filter(m => m.previo).map(m => m.mesKey)).toEqual(['2026-07', '2026-08', '2026-09', '2026-10', '2026-11']);
    expect(r.meses.find(m => m.mesKey === '2026-11')).toMatchObject({ cumplido: true, acumulado: 45000 });
  });

  it('incluyendo este mes: se le resta lo que BRILLO ya tiene de este mes', () => {
    const plan = armar({ monto: 45000, incluyeEsteMes: true, compraEsteMes: 5000 });
    expect(plan.previo?.monto).toBe(40000);
    expect(calcularPlan(planConEsteMes(plan, HOY, 5000), H, HOY).acumulado).toBe(45000);
    expect(planAgregado({ ...base, monto: 3000, incluyeEsteMes: true, compraEsteMes: 5000 }, HOY)).toEqual({ error: expect.stringMatching(/menor que lo que BRILLO ya tiene/) });
  });

  it('un monto que no alcanza avisa desde qué mes estaría fuera', () => {
    const plan = armar({ monto: 30000 });
    expect(fueraDesdePrevio(plan, HOY)).toBe('2026-10'); // 4 × 8,000 = 32,000 > 30,000
    expect(fueraDesdePrevio(armar({ monto: 40000 }), HOY)).toBeNull();
  });

  it('los premios marcados como entregados no salen en "por entregar"', () => {
    const plan = armar({ monto: 50000, entregados: [6] });
    expect(plan.entregados['6']).toMatchObject({ porNombre: 'Admin Demo', nota: 'Entregado antes de BRILLO' });
    const r = calcularPlan(plan, H, HOY);
    expect(r.hitosAlcanzados.map(h => h.premio)).toEqual(['Tablet']);
    expect(r.porEntregar).toEqual([]);
    expect(calcularPlan(armar({ monto: 50000 }), H, HOY).porEntregar.map(h => h.premio)).toEqual(['Tablet']);
  });

  it('un mes libre en medio del previo no se exige', () => {
    const conLibre = { ...armar({ monto: 32000 }), meses: { '2026-09': { monto: 0, libre: true } } };
    expect(fueraDesdePrevio(conLibre, HOY)).toBeNull(); // solo 4 meses exigidos
    const r = calcularPlan(planConEsteMes(conLibre, HOY, 8000), H, HOY);
    expect(r.mesDelReto).toBe(5);
    expect(r.meses.find(m => m.mesKey === '2026-09')).toMatchObject({ libre: true, previo: true, numero: null });
    expect(r.faltaMes).toBe(0);
    expect(fueraDesdePrevio(armar({ monto: 32000 }), HOY)).toBe('2026-11');
  });

  it('si empezó este mes no hay previo, y no puede empezar después', () => {
    expect(armar({ inicio: HOY, monto: 9999 }).previo).toBeUndefined();
    expect(planAgregado({ ...base, inicio: '2027-01', monto: 0 }, HOY)).toEqual({ error: expect.stringMatching(/después de este mes/) });
  });

  it('después del previo sigue la regla normal: un mes sin compras la saca', () => {
    const plan = { ...armar({ monto: 40000 }), previo: { monto: 40000, hasta: '2026-10' } };
    const r = calcularPlan(plan, H, HOY);
    expect(r.estado).toBe('caida');
    expect(r.caidaEn).toBe('2026-11');
  });
});
