// Buscar abonos por folio, "Le cuenta a ella misma" y elegir el periodo (puro). Datos "claude_prueba".
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { TEXTO_SIN_ABONO, buscarAbono, leerFolioAbono, puedeVerAbonos, textoAbonoEncontrado, ticketDeAbono } from './buscarAbono';
import {
  compraDeReventa, etiquetaPeriodo, periodoComision, periodosPlan, personasParaReventa, primerDiaPeriodo, problemaReventa, textoLeCuenta, textoPeriodo
} from './reventa';
import { fechaCuentaDe } from '../compras/modelo';

const $ = (n: number) => `$${n.toFixed(2)}`;
const T = 'claude-prueba-titular';
const con = (id: string, folioVenta: string, total: number, abonos: { folioAbono: string; monto: number; fecha: string }[]) => ({
  id, personaId: T, personaNombre: 'Titular Demo', folioVenta, total,
  abonos: abonos.map(a => ({ ...a, metodo: 'efectivo', caja: '2026-12-20_caja1', por: 'Staff Demo' }))
});
const cs = [
  con('c1', 'V-T1', 1500, [{ folioAbono: 'AB-000003', monto: 200, fecha: '2026-12-10T18:00:00.000Z' }, { folioAbono: 'AB-000004', monto: 1000, fecha: '2026-12-20T18:00:00.000Z' }]),
  con('c2', 'V-T2', 800, [{ folioAbono: 'AB-000009', monto: 300, fecha: '2026-12-21T18:00:00.000Z' }])
];

describe('buscar abono por folio', () => {
  it('lee "AB-000004", "ab-4", "AB4" y "ab 0004"; lo demás no', () => {
    for (const t of ['AB-000004', 'ab-4', 'AB4', ' ab 0004 ']) expect(leerFolioAbono(t)).toBe('AB-000004');
    for (const t of ['V-000004', 'ana', 'AB-', 'AB-0', '']) expect(leerFolioAbono(t)).toBeNull();
  });
  it('encuentra el abono dentro de abonos[] con titular, fecha, monto, método, ventas y el ticket de caja', () => {
    const a = buscarAbono(cs, leerFolioAbono('ab-4')!)!;
    expect(a).toMatchObject({ folioAbono: 'AB-000004', titularNombre: 'Titular Demo', monto: 1000, metodo: 'efectivo', foliosVenta: ['V-T1'], pagadoAntes: 200, saldoQueda: 300 });
    expect(textoAbonoEncontrado(a, $, iso => iso.slice(0, 10), m => m)).toBe('Abono AB-000004 · Titular Demo · 2026-12-20 · $1000.00 · efectivo · venta V-T1');
    expect(ticketDeAbono(a, { caja: 'caja1' as never, referencia: 'claude_prueba' })).toMatchObject({ folioAbono: 'AB-000004', monto: 1000, pagadoAntes: 200, saldoQueda: 300, liquidada: false, referencia: 'claude_prueba' });
  });
  it('folio inexistente → no hay abono', () => {
    expect(buscarAbono(cs, 'AB-000077')).toBeNull();
    expect(TEXTO_SIN_ABONO).toBe('No hay un abono con ese folio.');
  });
  it('lo ve quien hoy ve concesiones (personal interno), no una e/l', () => {
    expect(['admin', 'encargado', 'staff'].every(puedeVerAbonos)).toBe(true);
    expect(puedeVerAbonos('emprendedora_lider')).toBe(false);
    const fuente = readFileSync('src/vistas/Documentos.tsx', 'utf8');
    expect(fuente).toContain('leerFolioAbono(texto) && <AbonoPorFolio');
  });
});

describe('"Le cuenta a ella misma"', () => {
  const personas = [{ id: T, estado: 'activa' }, { id: 'claude-prueba-ana', estado: 'activa' }, { id: 'claude-prueba-baja', estado: 'baja' }];
  it('la titular solo se puede elegir con incluirTitular (en el resto sigue igual)', () => {
    expect(personasParaReventa(personas, T).map(p => p.id)).toEqual(['claude-prueba-ana']);
    expect(personasParaReventa(personas, T, true).map(p => p.id)).toEqual([T, 'claude-prueba-ana']);
    const rs = [{ personaId: T, personaNombre: 'Titular Demo', monto: 600 }, { personaId: 'claude-prueba-ana', personaNombre: 'Ana Demo', monto: 400 }];
    expect(problemaReventa(rs, 1000, T)).toMatch(/titular/);
    expect(problemaReventa(rs, 1000, T, undefined, true)).toBeNull();
    expect(problemaReventa(rs, 999, T, undefined, true)).toMatch(/no puede pasar de 999.00/);
  });
  it('se guarda igual que un renglón de reventa, más paraTitular: true', () => {
    const origen = { titularId: T, titularNombre: 'Titular Demo', folioAbono: 'AB-000004', foliosVenta: ['V-T1'], concesionIds: ['c1'] };
    const base = { origen, fechaAbono: '2026-12-20T18:00:00.000Z', por: 'Admin Demo', porRol: 'admin', en: '2026-12-29T18:00:00.000Z' };
    const suya = compraDeReventa({ personaId: T, personaNombre: 'Titular Demo', monto: 600 }, base);
    expect(suya).toMatchObject({ tipo: 'venta', folio: 'AB-000004', personaId: T, normal: 600, souvenir: 0, estado: 'confirmada', fechaCuenta: base.fechaAbono, paraTitular: true, concesion: origen });
    expect(suya.fechaCuentaManual).toBeUndefined();
    expect(compraDeReventa({ personaId: 'claude-prueba-ana', personaNombre: 'Ana Demo', monto: 400 }, base).paraTitular).toBeUndefined();
  });
  it('lista de abonos: "Le cuenta a: Titular Demo (ella misma) $600.00, Ana Demo $400.00" y el periodo', () => {
    expect(textoLeCuenta([{ personaNombre: 'Titular Demo', monto: 600, paraTitular: true }, { personaNombre: 'Ana Demo', monto: 400 }], $)).toBe('Le cuenta a: Titular Demo (ella misma) $600.00, Ana Demo $400.00');
    expect(textoLeCuenta([{ personaNombre: 'Titular Demo', monto: 600, paraTitular: true, periodo: '2027-01', periodoAbono: '2026-12-p2' }], $))
      .toBe('Le cuenta a: Titular Demo (ella misma) $600.00 (periodo Ene 2027) (elegido; el abono fue del Dic 2026 P2)');
    expect(textoPeriodo('2026-12-p2', '2026-12-p2')).toBe(' (periodo Dic 2026 P2)');
  });
  it('el botón solo es para Administración', () => {
    const fuente = readFileSync('src/vistas/Concesiones.tsx', 'utf8');
    expect(fuente).toMatch(/esAdmin && asignado < a\.monto - 0\.005 && \([\s\S]*Le cuenta a ella misma/);
  });
});

describe('Cuenta para el periodo', () => {
  it('periodos: quincenas P1/P2 hasta dic 2026 y meses desde ene 2027', () => {
    expect(periodosPlan('2026-11-20T18:00:00.000Z', '2027-02-05T18:00:00.000Z').map(p => p.id)).toEqual(['2026-11-p2', '2026-12-p1', '2026-12-p2', '2027-01', '2027-02']);
    expect(etiquetaPeriodo('2026-12-p1')).toBe('Dic 2026 P1');
    expect(etiquetaPeriodo('2027-01')).toBe('Ene 2027');
  });
  it('sin tocar nada cuenta en el periodo del abono', () => {
    const origen = { titularId: T, titularNombre: 'Titular Demo', folioAbono: 'AB-000004', foliosVenta: ['V-T1'], concesionIds: ['c1'] };
    const fechaAbono = '2026-12-20T18:00:00.000Z';
    const c = compraDeReventa({ personaId: T, personaNombre: 'Titular Demo', monto: 600 }, { origen, fechaAbono, por: 'Admin Demo', porRol: 'admin', en: fechaAbono, periodo: periodoComision(fechaAbono) });
    expect(c.fechaCuenta).toBe(fechaAbono);
    expect(periodoComision(c.fechaCuenta!)).toBe('2026-12-p2');
  });
  it('eligiendo otro periodo cae en ese (primer día) y no se mueve al recalcular', () => {
    const origen = { titularId: T, titularNombre: 'Titular Demo', folioAbono: 'AB-000004', foliosVenta: ['V-T1'], concesionIds: ['c1'] };
    const fechaAbono = '2026-12-20T18:00:00.000Z';
    const c = compraDeReventa({ personaId: T, personaNombre: 'Titular Demo', monto: 600 }, { origen, fechaAbono, por: 'Admin Demo', porRol: 'admin', en: fechaAbono, periodo: '2027-01' });
    expect(c.fechaCuenta).toBe(primerDiaPeriodo('2027-01'));
    expect(periodoComision(c.fechaCuenta!)).toBe('2027-01');
    expect(c).toMatchObject({ periodoElegido: '2027-01', fechaCuentaManual: { fecha: '2027-01-01T18:00:00.000Z', fechaAntes: fechaAbono } });
    // La regla de siempre de los recálculos (editarVenta.ts, saldoCuenta.ts, Volver a contar): gana la fecha manual.
    expect(fechaCuentaDe(c, fechaAbono)).toBe('2027-01-01T18:00:00.000Z');
    expect(primerDiaPeriodo('2026-12-p2')).toBe('2026-12-16T18:00:00.000Z');
  });
});
