import { describe, expect, it } from 'vitest';
import { calcularCorte, metodosDelCorte, diferenciaCierre, sumarCortes, textoDiferencia, totalEdicionesEfectivo, validarMovimiento } from './corte';
import type { AjusteVentaCorte, MovimientoEfectivo } from './turno';

const tot = (total: number, extra: Partial<Record<string, number>> = {}) => ({
  piezas: 1, totalEtiqueta: total, total, descuentoMayoreo: 0, baseSinIva: Math.round((total / 1.16) * 100) / 100, iva: Math.round((total - total / 1.16) * 100) / 100, totalSouvenirs: 0, ...extra
});
const publico = { tipo: 'publico' as const, personaId: null, nombre: 'Público general', membresia: null };
const emp = { tipo: 'emprendedora' as const, personaId: 'p1', nombre: 'Vale', membresia: 'MW1' };
const ventas = [
  { folio: '26-200-000002', totales: tot(300), pagos: [{ metodo: 'tarjeta' as const, monto: 300, referencia: 'A1' }], cambio: 0, cliente: publico, estado: 'completada' as const },
  { folio: '26-200-000001', totales: tot(450, { totalEtiqueta: 1000, descuentoMayoreo: 550, piezas: 3 }), pagos: [{ metodo: 'efectivo' as const, monto: 450, referencia: null }], cambio: 50, cliente: emp, estado: 'completada' as const },
  { folio: '26-200-000003', totales: tot(200), pagos: [{ metodo: 'efectivo' as const, monto: 100, referencia: null }, { metodo: 'transferencia' as const, monto: 100, referencia: 'T9' }], cambio: 0, cliente: publico, estado: 'completada' as const }
];
const mov = (tipo: 'retiro' | 'ingreso', monto: number): MovimientoEfectivo => ({ id: tipo + monto, tipo, monto, motivo: 'x', por: { uid: 'u', nombre: 'n', rol: 'encargado' }, fecha: '' });
const ajuste = (fechaVenta: string, total: number, efectivo: number, porMetodo: Record<string, number> = { efectivo }, folio = '26-200-000001'): AjusteVentaCorte => ({
  id: 'ajuste-1',
  fechaDia: '2026-12-02',
  fechaVenta,
  caja: 'caja1',
  folio,
  por: 'Admin',
  en: '2026-12-02T12:00:00.000Z',
  diferencia: {
    piezas: -1,
    total,
    totalEtiqueta: total,
    descuentoMayoreo: 0,
    descuentoManual: 0,
    baseSinIva: Math.round((total / 1.16) * 100) / 100,
    iva: Math.round((total - total / 1.16) * 100) / 100,
    souvenirs: 0,
    totalMayoreo: 0,
    totalPublico: total,
    cambioEntregado: 0,
    excedenteASaldo: 0,
    porMetodo
  }
});

describe('corte de caja', () => {
  it('suma ventas, métodos de pago, referencias y folios', () => {
    const c = calcularCorte({ fondoInicial: 500, movimientos: [] }, ventas);
    expect(c).toMatchObject({ ventas: 3, piezas: 5, total: 950, totalEtiqueta: 1500, descuentoMayoreo: 550, totalMayoreo: 450, totalPublico: 500, cambioEntregado: 50, primerFolio: '26-200-000001', ultimoFolio: '26-200-000003' });
    expect(c.porMetodo).toMatchObject({ efectivo: { monto: 550, pagos: 2 }, tarjeta: { monto: 300, pagos: 1 }, transferencia: { monto: 100, pagos: 1 }, gala: { monto: 0, pagos: 0 } });
    expect(metodosDelCorte(c)).toEqual(['efectivo', 'tarjeta', 'transferencia']);
    // Un corte guardado antes de Gala/Regalo/Souvenir sigue mostrándose.
    expect(metodosDelCorte({ porMetodo: { efectivo: c.porMetodo.efectivo, tarjeta: c.porMetodo.tarjeta, transferencia: c.porMetodo.transferencia } as typeof c.porMetodo })).toEqual(['efectivo', 'tarjeta', 'transferencia']);
    expect(c.referencias.map(r => r.referencia)).toEqual(['A1', 'T9']);
    expect(c.efectivoEsperado).toBe(1050);
  });

  it('el efectivo esperado incluye entradas y salidas', () => {
    const c = calcularCorte({ fondoInicial: 500, movimientos: [mov('retiro', 300), mov('ingreso', 100)] }, ventas);
    expect(c).toMatchObject({ retiros: 300, ingresos: 100, efectivoEsperado: 850 });
  });

  it('un depósito de efectivo (botón de la caja) suma al efectivo esperado', () => {
    const c = calcularCorte({ fondoInicial: 1255, movimientos: [mov('ingreso', 500)] }, []);
    expect(c).toMatchObject({ ingresos: 500, efectivoEsperado: 1755 });
  });

  it('lo pagado de más a saldo a favor: entra completo a la caja y se ve aparte', () => {
    const v = { folio: '26-200-000009', totales: tot(300), pagos: [{ metodo: 'efectivo' as const, monto: 350, referencia: null }], cambio: 0, cliente: emp, estado: 'completada' as const, excedenteASaldo: 50 };
    const c = calcularCorte({ fondoInicial: 500, movimientos: [] }, [v]);
    expect(c).toMatchObject({ total: 300, excedenteASaldo: 50, efectivoEsperado: 850 });
    expect(sumarCortes([c, c]).excedenteASaldo).toBe(100);
  });

  it('sin ventas: solo el fondo', () => {
    const c = calcularCorte({ fondoInicial: 500, movimientos: [] }, []);
    expect(c).toMatchObject({ ventas: 0, total: 0, efectivoEsperado: 500, primerFolio: null });
  });

  it('lleva la corrección retroactiva al corte del día de edición, también en el efectivo', () => {
    // Regla nueva: el reembolso en efectivo baja el esperado de hoy sin registrar Salida.
    const r = calcularCorte({ fondoInicial: 100, movimientos: [] }, [], [ajuste('2026-12-01', -20, -20)]);
    expect(r).toMatchObject({ total: -20, piezas: -1, ajustesEdicion: 1, efectivoEsperado: 80 });
    expect(r.porMetodo.efectivo).toMatchObject({ monto: -20, pagos: 0 });
  });

  it('edición del mismo día: no descuenta dos veces (la venta ya trae sus pagos nuevos) y no hace falta Salida', () => {
    // La venta se cobró en 100 y se editó a 80: ya trae 80 en efectivo; el ajuste −20 solo se lista.
    const venta = { ...ventas[0], folio: '26-200-000004', totales: tot(80), pagos: [{ metodo: 'efectivo' as const, monto: 80, referencia: null }] };
    const r = calcularCorte({ fondoInicial: 0, movimientos: [] }, [venta], [ajuste('2026-12-02', -20, -20, undefined, '26-200-000004')]);
    expect(r).toMatchObject({ total: 80, efectivoEsperado: 80, ajustesEdicion: 1 });
    expect(r.edicionesEfectivo).toEqual([{ folio: '26-200-000004', monto: -20 }]);
    expect(sumarCortes([r]).efectivoEsperado).toBe(80);
  });

  describe('ediciones: la diferencia de cada forma de pago va al corte del día de edición (también el efectivo)', () => {
    const efectivo = (monto: number, folio = '26-200-000010') => ({ ...ventas[0], folio, totales: tot(monto), pagos: [{ metodo: 'efectivo' as const, monto, referencia: null }] });
    const base = calcularCorte({ fondoInicial: 1000, movimientos: [] }, [efectivo(500)]);

    it('a) mismo día, baja el efectivo 191.60 → el esperado baja 191.60', () => {
      // Antes de editar: 500 en efectivo. Después: la venta trae 308.40.
      const r = calcularCorte({ fondoInicial: 1000, movimientos: [] }, [efectivo(308.4)], [ajuste('2026-12-02', -191.6, -191.6, undefined, '26-200-000010')]);
      expect(base.efectivoEsperado - r.efectivoEsperado).toBeCloseTo(191.6, 2);
      expect(r.efectivoEsperado).toBe(1308.4);
      expect(totalEdicionesEfectivo(r)).toBe(-191.6);
    });

    it('b) ticket de otro día que baja el efectivo → baja el esperado de hoy', () => {
      const r = calcularCorte({ fondoInicial: 1000, movimientos: [] }, [efectivo(500)], [ajuste('2026-11-28', -191.6, -191.6, undefined, '26-200-000001')]);
      expect(r.efectivoEsperado).toBe(1308.4);
      expect(r.porMetodo.efectivo.monto).toBe(308.4);
      expect(r.edicionesEfectivo).toEqual([{ folio: '26-200-000001', monto: -191.6 }]);
    });

    it('c) pasa de efectivo a tarjeta → baja el esperado y sube tarjeta', () => {
      const r = calcularCorte({ fondoInicial: 1000, movimientos: [] }, [efectivo(500)], [ajuste('2026-11-28', 0, -200, { efectivo: -200, tarjeta: 200 })]);
      expect(r.efectivoEsperado).toBe(1300);
      expect(r.porMetodo.tarjeta.monto).toBe(200);
      expect(r.total).toBe(500);
    });

    it('d) sube el efectivo → sube el esperado', () => {
      const r = calcularCorte({ fondoInicial: 1000, movimientos: [] }, [efectivo(500)], [ajuste('2026-11-28', 150, 150)]);
      expect(r.efectivoEsperado).toBe(1650);
    });

    it('e) caso real del 4-dic: fondo 2650, efectivo 1502.40, salida 144, edición del mismo día −191.60 → 4008.40', () => {
      // 1502.40 es el efectivo de las ventas ya con el ticket editado (antes eran 1694.00).
      const v = [efectivo(1000, '26-200-000020'), efectivo(502.4, '26-200-000021')];
      const r = calcularCorte({ fondoInicial: 2650, movimientos: [mov('retiro', 144)] }, v, [ajuste('2026-12-02', -191.6, -191.6, undefined, '26-200-000021')]);
      expect(r.porMetodo.efectivo.monto).toBe(1502.4);
      expect(r.efectivoEsperado).toBe(4008.4);
      // Los renglones del ticket cuadran: fondo + ventas antes de editar + entradas − salidas + editados = esperado.
      expect(r.fondoInicial + (r.porMetodo.efectivo.monto - totalEdicionesEfectivo(r)) + r.ingresos - r.retiros + totalEdicionesEfectivo(r)).toBeCloseTo(4008.4, 2);
      expect(r.porMetodo.efectivo.monto - totalEdicionesEfectivo(r)).toBeCloseTo(1694, 2);
    });

    it('anular un ticket de otro día pagado en efectivo: baja el esperado de hoy UNA sola vez y se marca "anulado"', () => {
      // La app pide "Devuelve $X en efectivo de la caja": ese dinero sale hoy. La venta original contó en su día.
      const anul = { ...ajuste('2026-11-28', -500, -500, undefined, '26-200-000001'), tipo: 'anulacion' as const };
      const r = calcularCorte({ fondoInicial: 1000, movimientos: [] }, [efectivo(500)], [anul]);
      expect(r.efectivoEsperado).toBe(1000);          // 1000 + 500 − 500 (no 1000 − 500 − 500)
      expect(r.porMetodo.efectivo.monto).toBe(0);
      expect(r.edicionesEfectivo).toEqual([{ folio: '26-200-000001', monto: -500, anulado: true }]);
    });

    it('anular el mismo día: cuadra con el dinero real (se cobró 300 y se devolvió 300 → no cambia la caja)', () => {
      // Caja real: fondo 1000 + A 500 + B 300 (cobro) − B 300 (devolución) = 1500.
      const b = { ...efectivo(300, '26-200-000011'), estado: 'cancelada' as const };
      const anul = { ...ajuste('2026-12-02', -300, -300, undefined, '26-200-000011'), tipo: 'anulacion' as const };
      const r = calcularCorte({ fondoInicial: 1000, movimientos: [] }, [efectivo(500), b], [anul]);
      expect(r.efectivoEsperado).toBe(1000 + 500 + 300 - 300);
      // Restar también la devolución (1200) la contaría dos veces: el cobro de B ya no está sumado.
      expect(r.efectivoEsperado).not.toBe(1200);
    });

    it('anular un ticket del mismo día (caja ya cerrada o anulación): la venta sale y el ajuste solo se lista; baja una vez', () => {
      const cancelada = { ...efectivo(300, '26-200-000011'), estado: 'cancelada' as const };
      // Ajuste guardado antes de que llevara "tipo": se reconoce por la venta cancelada.
      const r = calcularCorte({ fondoInicial: 1000, movimientos: [] }, [efectivo(500), cancelada], [ajuste('2026-12-02', -300, -300, undefined, '26-200-000011')]);
      expect(r.efectivoEsperado).toBe(1500);          // la cancelada nunca entra; no se resta otra vez
      expect(r.edicionesEfectivo).toEqual([{ folio: '26-200-000011', monto: -300, anulado: true }]);
      // Los renglones del ticket cuadran: ventas como se cobraron (800) − anulado (300) = 500 en efectivo.
      expect(r.porMetodo.efectivo.monto - totalEdicionesEfectivo(r)).toBe(800);
    });

    it('el corte general junta los tickets editados de las cajas', () => {
      const c1 = calcularCorte({ fondoInicial: 0, movimientos: [] }, [], [ajuste('2026-11-28', -10, -10, undefined, 'A')]);
      const c2 = calcularCorte({ fondoInicial: 0, movimientos: [] }, [], [ajuste('2026-11-28', -5, -5, undefined, 'B')]);
      expect(sumarCortes([c1, c2]).edicionesEfectivo).toEqual([{ folio: 'A', monto: -10 }, { folio: 'B', monto: -5 }]);
      expect(totalEdicionesEfectivo({})).toBe(0); // cortes guardados antes: sin la lista
    });
  });

  it('el corte general suma las dos cajas', () => {
    const c1 = calcularCorte({ fondoInicial: 500, movimientos: [] }, [ventas[0], ventas[1]]);
    const c2 = calcularCorte({ fondoInicial: 300, movimientos: [mov('retiro', 50)] }, [ventas[2]]);
    const g = sumarCortes([c1, c2]);
    expect(g).toMatchObject({ ventas: 3, total: 950, fondoInicial: 800, retiros: 50, efectivoEsperado: 800 + 550 - 50, primerFolio: '26-200-000001', ultimoFolio: '26-200-000003' });
    expect(g.porMetodo.tarjeta).toEqual({ monto: 300, pagos: 1 });
    expect(g.referencias).toHaveLength(2);
  });

  it('diferencia: sobrante, faltante o exacto', () => {
    const d = (n: number) => `$${n}`;
    expect(textoDiferencia(diferenciaCierre(1060, 1050), d)).toBe('Sobrante de $10');
    expect(textoDiferencia(diferenciaCierre(1000.5, 1050), d)).toBe('Faltante de $49.5');
    expect(textoDiferencia(diferenciaCierre(1050, 1050), d)).toBe('Cuadra exacto');
  });

  it('valida los movimientos de efectivo', () => {
    expect(validarMovimiento('retiro', 0, 'x')).toMatch(/monto/);
    expect(validarMovimiento('retiro', 100, ' ')).toMatch(/motivo/);
    expect(validarMovimiento('ingreso', 100, 'más cambio')).toBeNull();
  });
});

describe('salidas de efectivo con límite y anuladas', () => {
  it('no deja sacar más de lo que hay; las anuladas no cuentan', async () => {
    const { validarMovimiento, calcularCorte } = await import('./corte');
    expect(validarMovimiento('retiro', 50000, 'x', 1699)).toMatch(/no puede salir más/);
    expect(validarMovimiento('retiro', 1699, 'x', 1699)).toBeNull();
    const r = calcularCorte({ fondoInicial: 1000, movimientos: [
      { id: 'a', tipo: 'retiro', monto: 500, motivo: 'x', por: { uid: '', nombre: '', rol: '' }, fecha: '', anulado: { por: 'A', en: '', motivo: 'error' } },
      { id: 'b', tipo: 'retiro', monto: 50, motivo: 'x', por: { uid: '', nombre: '', rol: '' }, fecha: '' }
    ] }, []);
    expect(r.retiros).toBe(50);
    expect(r.efectivoEsperado).toBe(950);
  });
});
