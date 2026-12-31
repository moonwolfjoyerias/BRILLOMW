// Pase de rango de Admin: el mes cuenta COMO SI hubiera logrado el rango,
// sin cambiar puntos, compras ni el árbol. Datos inventados "claude_prueba".
import { describe, expect, it } from 'vitest';
import { comisionesDelMes, fijarPaseRango, rangoDelMes, rangoHistorico, type Miembro, type PaseRango } from './modelo';
import { ascensoPrimeraVez, ascensosPorConfirmar, logrosDelMes, rangosParaPase, vistaPreviaPase } from './planmw';
import { calcularResumenes } from './resumenEquipoCalculo';

/** Líder con 5 directas (con una nieta cada una). `cerca`: le falta producción para Plata; `plata`: la logra. */
function equipo(meses: Record<string, 'cerca' | 'plata'>): Miembro[] {
  const ph = (f: (t: 'cerca' | 'plata') => [number, number]) => Object.fromEntries(Object.entries(meses).map(([mk, t]) => [mk, { p1: f(t)[0], p2: f(t)[1] }]));
  const l: Miembro[] = [{ id: 'L', fullName: 'Lucía Demo', leaderId: null, clientCode: 'MW-DEMO-1', pointsHistory: ph(() => [2000, 2000]) }];
  for (let i = 1; i <= 5; i++) {
    l.push({ id: `d${i}`, fullName: `Directa Demo ${i}`, leaderId: 'L', pointsHistory: ph(() => [1600, 1600]) });
    l.push({ id: `n${i}`, fullName: `Nieta Demo ${i}`, leaderId: `d${i}`, pointsHistory: ph(t => (t === 'plata' ? [800, 800] : [600, 600])) });
  }
  return l;
}
const PASE: PaseRango = { rango: 'plata', motivo: 'Le faltó un punto (claude_prueba)', por: 'Admin Demo', en: '2027-01-05T10:00:00.000Z' };
const conPase = (l: Miembro[], mk: string, p: PaseRango | null = PASE) => { const c = structuredClone(l); expect(fijarPaseRango(c, 'L', mk, p)).toBeNull(); return c; };
const puntos = (l: Miembro[]) => l.map(m => [m.id, m.leaderId, JSON.stringify(m.pointsHistory)]);

describe.each([
  ['diciembre 2026 (quincenas)', '2026-12', '2027-01'],
  ['2027 (mensual)', '2027-02', '2027-03']
])('pase de rango · %s', (_t, mk, sig) => {
  const base = () => equipo({ [mk]: 'cerca', [sig]: 'cerca' });

  it('sin pase le falta Plata; con pase el mes cuenta como Plata y guarda lo que le faltó', () => {
    const l = base();
    const real = rangoDelMes(l, 'L', mk);
    expect(real.rango.key).toBe('sinRango');
    const info = rangoDelMes(conPase(l, mk), 'L', mk);
    expect(info.rango.key).toBe('plata');
    expect(info.pase).toMatchObject({ motivo: PASE.motivo, por: 'Admin Demo', calculado: { key: 'sinRango' } });
    // Las evaluaciones reales no cambian (Admin ve qué le faltó).
    expect(info.evaluaciones).toEqual(real.evaluaciones);
    expect(info.evaluaciones.find(e => e.rango.key === 'plata')!.califica).toBe(false);
  });

  it('comisiones del mes siguiente con tasas Plata y bono Plata de primera vez', () => {
    const l = base();
    const antes = comisionesDelMes(l, 'L', sig)!;
    const despues = comisionesDelMes(conPase(l, mk), 'L', sig)!;
    expect(antes.rangoInfo.rango.key).toBe('sinRango');
    expect(despues.rangoInfo.rango.key).toBe('plata');
    expect(despues.total).toBeGreaterThan(antes.total);
    expect(ascensoPrimeraVez(l, 'L', mk)).toBeNull();
    expect(ascensoPrimeraVez(conPase(l, mk), 'L', mk)?.key).toBe('plata');
    expect(logrosDelMes(conPase(l, mk), mk)).toEqual([expect.objectContaining({ primeraVez: true, ahora: expect.objectContaining({ key: 'plata' }) })]);
    expect(rangoHistorico(conPase(l, mk), 'L', mk).key).toBe('plata');
    const v = vistaPreviaPase(l, 'L', mk, 'plata');
    expect([v.calculado.key, v.conPase.key, v.mesComision, v.bono?.key]).toEqual(['sinRango', 'plata', sig, 'plata']);
    expect([v.comisionAntes, v.comisionDespues]).toEqual([antes.total, despues.total]);
    expect(v.falto.map(q => q.nombre)[0]).toMatch(/Producción/);
  });

  it('si después logra Plata de verdad, ya no hay bono otra vez', () => {
    const l = conPase(equipo({ [mk]: 'cerca', [sig]: 'plata' }), mk);
    expect(rangoDelMes(l, 'L', sig).rango.key).toBe('plata');
    expect(ascensoPrimeraVez(l, 'L', sig)).toBeNull();
    // Sin el pase, el bono sería en el mes siguiente.
    expect(ascensoPrimeraVez(conPase(l, mk, null), 'L', sig)?.key).toBe('plata');
  });

  it('un pase menor o igual al calculado no cambia nada', () => {
    const l = equipo({ [mk]: 'plata', [sig]: 'cerca' });
    const conIgual = conPase(l, mk);
    expect(rangoDelMes(conIgual, 'L', mk)).toEqual(rangoDelMes(l, 'L', mk));
    expect(comisionesDelMes(conIgual, 'L', sig)!.total).toBe(comisionesDelMes(l, 'L', sig)!.total);
    expect(rangosParaPase(l, 'L', mk).map(r => r.key)).toEqual(['oro', 'diamante', 'corona']);
  });

  it('quitar el pase regresa todo', () => {
    const l = base();
    const quitado = conPase(conPase(l, mk), mk, null);
    expect(quitado.find(m => m.id === 'L')!.pasesRango).toBeUndefined();
    expect(rangoDelMes(quitado, 'L', mk)).toEqual(rangoDelMes(l, 'L', mk));
    expect(comisionesDelMes(quitado, 'L', sig)!.total).toBe(comisionesDelMes(l, 'L', sig)!.total);
  });

  it('los puntos, compras y el árbol quedan idénticos', () => {
    const l = base();
    const c = conPase(l, mk);
    expect(puntos(c)).toEqual(puntos(l));
    const a = rangoDelMes(l, 'L', mk), b = rangoDelMes(c, 'L', mk);
    expect([b.produccion, b.activas, b.calificadas, b.compraP1, b.compraP2, b.validaMes]).toEqual([a.produccion, a.activas, a.calificadas, a.compraP1, a.compraP2, a.validaMes]);
  });

  it('el selector "Rango que se paga (a mano)" sigue ganando', () => {
    const l = conPase(base(), mk);
    l[0].manualRank = { [sig]: 'oro' };
    expect(comisionesDelMes(l, 'L', sig)!.rangoInfo.rango.key).toBe('oro');
  });

  it('ascensos por confirmar toma el rango del pase', () => {
    const personas = [{ id: 'P-L', usuario: 'MW-DEMO-1', nombre: 'Lucía', apellidos: 'Demo', tipo: 'lider', rangoActualKey: 'sin_rango' }];
    expect(ascensosPorConfirmar(base(), personas, [mk])).toEqual([]);
    expect(ascensosPorConfirmar(conPase(base(), mk), personas, [mk])[0].nuevo).toBe('plata');
  });

  it('resumenEquipo: la líder ve Plata, sin datos del pase', () => {
    const l = conPase(base(), mk);
    l[0].portalPersonaId = 'P-L';
    const r = calcularResumenes(l, [{ id: 'P-L', nombre: 'Lucía Demo' }], new Date(`${sig}-20T12:00:00`));
    const texto = JSON.stringify(r);
    expect(texto).not.toMatch(/pasesRango|pase|claude_prueba|Admin Demo/);
    const mes = r.find(x => x.personaId === 'P-L')!.resumen.meses.find(m => m.mes === mk)!;
    expect((mes as { rangoLogrado?: { key: string } }).rangoLogrado?.key).toBe('plata');
  });
});

it('fijarPaseRango valida rango y motivo', () => {
  const l = equipo({ '2026-12': 'cerca' });
  expect(fijarPaseRango(l, 'L', '2026-12', { ...PASE, motivo: '  ' })).toMatch(/motivo/);
  expect(fijarPaseRango(l, 'L', '2026-12', { ...PASE, rango: 'sinRango' })).toMatch(/rango/);
  expect(fijarPaseRango(l, 'X', '2026-12', PASE)).toMatch(/ya no existe/);
});
