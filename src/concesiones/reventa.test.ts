// "¿Esta venta es de otra emprendedora?": lo abonado cuenta como compra de
// las e/l que vendieron, nunca de la titular. Datos inventados "claude_prueba".
import { describe, expect, it } from 'vitest';
import * as C from '../comisiones/modelo';
import * as M from '../planmw/modelo';
import { ComprasBrillo, type DocCompra } from '../compras/modelo';
import { puntosDelMesPorPersona } from '../compras/puntos';
import { resumirComprasDesde } from '../personas/activasDesde';
import { normalizarPersonaAdmin } from '../personas/modelo';
import { planMWAntesDespues } from '../apartados/correcciones';
import {
  abonosPorFolio, compraDeReventa, esCompraReventa, idCompraReventa, periodoComision, personasParaReventa, problemaReventa,
  renglonesLlenos, sumaReventa, textoHistorialReventa, textoVentaDe, type OrigenConcesion
} from './reventa';

const $ = (n: number) => `$${n.toFixed(2)}`;
const TITULAR = 'claude-prueba-titular';
const origen: OrigenConcesion = { titularId: TITULAR, titularNombre: 'Titular Demo', folioAbono: 'AB-000070', foliosVenta: ['26-200-009001'], concesionIds: ['con-26-200-009001'] };
const FECHA = '2026-12-10T18:00:00.000Z'; // quincena 1 de diciembre
const quien = { origen, fechaAbono: FECHA, por: 'Staff Demo', porRol: 'staff', en: FECHA };
const ana = { personaId: 'claude-prueba-ana', personaNombre: 'Ana Demo', monto: 600 };
const bea = { personaId: 'claude-prueba-bea', personaNombre: 'Bea Demo', monto: 400 };

describe('renglones', () => {
  it('1 y 2 emprendedoras: dentro del monto pasan', () => {
    expect(problemaReventa([ana], 1000, TITULAR)).toBeNull();
    expect(problemaReventa([ana, bea], 1000, TITULAR)).toBeNull();
    expect(sumaReventa([ana, bea])).toBe(1000);
    expect(textoVentaDe([ana, bea], $)).toBe('Venta de: Ana Demo $600.00, Bea Demo $400.00');
  });
  it('la suma no puede pasar del abono (lo que sobra no cuenta para nadie)', () => {
    expect(problemaReventa([ana, bea], 999.99, TITULAR)).toMatch(/no puede pasar de 999.99/);
    expect(problemaReventa([ana], 1000, TITULAR)).toBeNull(); // sobran 400: no cuentan
  });
  it('ni la titular, ni repetidas, ni renglones a medias', () => {
    expect(problemaReventa([{ ...ana, personaId: TITULAR }], 1000, TITULAR)).toMatch(/titular/);
    expect(problemaReventa([ana, { ...ana, monto: 10 }], 1000, TITULAR)).toMatch(/una sola vez/);
    expect(problemaReventa([{ personaId: '', personaNombre: '', monto: 50 }], 1000, TITULAR)).toMatch(/Elige la emprendedora/);
    expect(problemaReventa([{ ...ana, monto: 0 }], 1000, TITULAR)).toMatch(/Escribe el monto/);
    expect(renglonesLlenos([ana, { personaId: '', personaNombre: '', monto: 0 }])).toEqual([ana]);
  });
  it('el buscador solo da e/l activas, sin bajas ni la titular', () => {
    const ps = [{ id: TITULAR, estado: 'activa' }, { id: 'a', estado: 'activa' }, { id: 'b', estado: 'baja' }, { id: 'c', estado: 'inactiva' }];
    expect(personasParaReventa(ps, TITULAR).map(p => p.id)).toEqual(['a']);
  });
});

describe('la compra cuenta igual que una compra de caja', () => {
  const compraAna = compraDeReventa(ana, quien);
  const compraBea = compraDeReventa(bea, quien);
  const docs = new Map<string, DocCompra>([
    [idCompraReventa('AB-000070', ana.personaId), compraAna as unknown as DocCompra],
    [idCompraReventa('AB-000070', bea.personaId), compraBea as unknown as DocCompra]
  ]);
  const libroBrillo = new ComprasBrillo(docs);

  it('forma: tipo venta, de la e/l, por ese monto, confirmada, origen brillo, fecha del abono, de dónde viene', () => {
    expect(idCompraReventa('AB-000070', 'claude-prueba-ana')).toBe('ab__AB-000070__claude-prueba-ana');
    expect(compraAna).toEqual({
      tipo: 'venta', folio: 'AB-000070', personaId: 'claude-prueba-ana', personaNombre: 'Ana Demo', normal: 600, souvenir: 0,
      estado: 'confirmada', fechaCuenta: FECHA, origen: 'brillo', por: 'Staff Demo', porRol: 'staff', en: FECHA, concesion: origen
    });
    expect(esCompraReventa(compraAna)).toBe(true);
    expect(textoHistorialReventa(compraAna)).toBe('Compra por concesión de Titular Demo, abono AB-000070');
  });

  it('puntos (árbol, resumenEquipo, constancia): cuenta para Ana y Bea, la titular no', () => {
    const m = puntosDelMesPorPersona([...docs.values()], '2026-12');
    expect(m.get('claude-prueba-ana')).toMatchObject({ p1: 600, p2: 0, mes: 600 });
    expect(m.get('claude-prueba-bea')).toMatchObject({ mes: 400 });
    expect(m.has(TITULAR)).toBe(false);
    expect(libroBrillo.ventasDe(TITULAR)).toEqual([]);
    expect(resumirComprasDesde([...docs.values()] as never, '2026-12-01', '2026-12-31T23:59:59Z').get('claude-prueba-ana')).toMatchObject({ compras: 1, monto: 600 });
  });

  it('Plan MW y comisiones de la líder de Ana', () => {
    const per = (id: string, d: Record<string, unknown> = {}) => normalizarPersonaAdmin(id, { nombre: id, tipo: 'emprendedora', estado: 'activa', ...d });
    const L = per('claude-prueba-lider', { tipo: 'lider', rangoActualKey: 'plata' });
    const A = per('claude-prueba-ana', { liderId: 'claude-prueba-lider' });
    const T = per(TITULAR, { liderId: 'claude-prueba-lider' });
    const libro = new M.LibroCompras([], { importadas: new Set(), montos: {} }, libroBrillo);
    expect(libro.subPeriodo('claude-prueba-ana', '2026-12', 'p1')).toEqual({ normal: 600, souvenir: 0, total: 600 });
    expect(libro.mes(TITULAR, '2026-12').total).toBe(0);
    const r = C.comisionesLider([L, A, T], libro, { ajustes: {}, historial: [], pagos: {}, bonos: {}, rangoManual: {} }, L, '2026-12', 'p1');
    const fila = r.niveles[0].filas.find(f => f.persona.id === 'claude-prueba-ana')!;
    expect(fila.compraNormal).toBe(600);
    expect(fila.comisionCalculada).toBeCloseTo((600 / 1.16) * (fila.pct / 100), 6);
    expect(r.niveles[0].filas.find(f => f.persona.id === TITULAR)!.compraNormal).toBe(0);
  });

  it('No cuenta: con el mismo mecanismo, deja de sumar en Plan MW', () => {
    const id = idCompraReventa('AB-000070', ana.personaId);
    expect(planMWAntesDespues(docs, id, false)).toEqual({ mk: '2026-12', antes: 600, despues: 0 });
    const rechazada = { ...compraAna, estado: 'rechazada' as const, fechaCuenta: null, noCuenta: { motivo: 'prueba', por: 'Admin Demo', porRol: 'admin', en: FECHA, fechaCuentaAntes: FECHA } };
    expect(puntosDelMesPorPersona([rechazada as never], '2026-12').has('claude-prueba-ana')).toBe(false);
    expect(planMWAntesDespues(new Map([[id, rechazada as unknown as DocCompra]]), id, true)).toEqual({ mk: '2026-12', antes: 0, despues: 600 });
  });
});

describe('Pasar a emprendedora', () => {
  it('junta el abono por folio aunque haya tocado varias concesiones', () => {
    const a = (monto: number, folioAbono = 'AB-000080') => ({ monto, metodo: 'efectivo', folioAbono, fecha: '2026-12-11T17:00:00.000Z' });
    const r = abonosPorFolio([
      { id: 'con-1', folioVenta: 'V1', abonos: [a(150.5), a(50, 'AB-000010')] },
      { id: 'con-2', folioVenta: 'V2', abonos: [a(149.5)] }
    ]);
    expect(r.find(x => x.folioAbono === 'AB-000080')).toEqual({ folioAbono: 'AB-000080', fecha: '2026-12-11T17:00:00.000Z', monto: 300, metodo: 'efectivo', foliosVenta: ['V1', 'V2'], concesionIds: ['con-1', 'con-2'] });
  });
  it('no pasa del monto menos lo ya asignado', () => {
    expect(problemaReventa([bea], 1000 - 600, TITULAR)).toBeNull();
    expect(problemaReventa([{ ...bea, monto: 400.01 }], 1000 - 600, TITULAR)).toMatch(/no puede pasar de 400.00/);
  });
  it('quincena de comisiones de la fecha del abono', () => {
    expect(periodoComision('2026-12-10T18:00:00.000Z')).toBe('2026-12-p1');
    expect(periodoComision('2026-12-16T18:00:00.000Z')).toBe('2026-12-p2');
  });
});
