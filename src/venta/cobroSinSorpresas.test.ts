// Cobro sin sorpresas + rifa con parámetros + estadísticas mensuales (datos inventados).
import { afterEach, describe, expect, it } from 'vitest';
import { cambioRaro, elegirMetodo, faltaSinFila, filaVacia, textoAvisoCambio, todasConMetodo } from './cobroMetodo';
import { armarCobro } from './cobroSaldo';
import { boletosPorPuntos, metaBoleto, reglasRifa, usarConfiguracionPlan } from '../arbol/modelo';
import { faltanParaBoleto } from '../rifa/mesEnCurso';
import { resumenComisiones } from '../estadisticas/modelo';
import { clavePago } from '../comisiones/modelo';
import { LibroCompras, type Aronium } from '../planmw/modelo';
import { normalizarVentana } from '../apartados/modelo';
import { normalizarPersonaAdmin } from '../personas/modelo';

const $ = (n: number) => `$${n.toLocaleString('es-MX')}`;

describe('Cobro: empieza sin método', () => {
  it('sin método no se puede cobrar', () => {
    const filas = [filaVacia()];
    expect(filas[0]).toEqual({ metodo: '', monto: '', referencia: '' });
    expect(todasConMetodo(filas)).toBe(false);
    // Una segunda fila sin método tampoco deja cobrar.
    expect(todasConMetodo([{ metodo: 'efectivo', monto: '500', referencia: '' }, filaVacia()])).toBe(false);
    expect(todasConMetodo([{ metodo: 'efectivo', monto: '500', referencia: '' }])).toBe(true);
  });

  it('tocar un método llena el total (o lo que falta)', () => {
    const una = elegirMetodo([filaVacia()], 0, 'efectivo', 1250);
    expect(una[0]).toMatchObject({ metodo: 'efectivo', monto: '1250' });
    // Segunda fila: lo que falta después de la primera.
    const dos = elegirMetodo([{ metodo: 'efectivo', monto: '1000', referencia: '' }, filaVacia()], 1, 'transferencia', 1250);
    expect(dos[1]).toMatchObject({ metodo: 'transferencia', monto: '250' });
    expect(faltaSinFila(1250, dos, 1)).toBe(250);
    // Cambiar de método respeta el monto ya escrito.
    expect(elegirMetodo([{ metodo: 'efectivo', monto: '2000', referencia: '' }], 0, 'transferencia', 1250)[0].monto).toBe('2000');
  });

  it('aviso de cambio raro: 4,500 de cambio pide confirmar', () => {
    const r = armarCobro({ totalVenta: 500, aFavor: 0, saldo: 0, usarSaldo: false, montoSaldo: '', capturados: [{ metodo: 'efectivo', monto: 5000, referencia: '' }], excedenteASaldo: false, puedeGuardarSaldo: false });
    expect(r.ok && r.cambio).toBe(4500);
    expect(cambioRaro(5000, 500, 4500)).toBe(true);
    expect(textoAvisoCambio(4500, 5000, $)).toBe('Vas a dar $4,500 de cambio. ¿Recibiste $5,000?');
    // Normal: pagan 1,000 por 800 (cambio 200) → sin aviso.
    expect(cambioRaro(1000, 800, 200)).toBe(false);
    // Más del doble aunque el cambio sea chico: 300 por 120.
    expect(cambioRaro(300, 120, 180)).toBe(true);
    // Sin cambio, nunca.
    expect(cambioRaro(5000, 5000, 0)).toBe(false);
  });
});

describe('Rifa con los parámetros de Configuración', () => {
  afterEach(() => usarConfiguracionPlan((_t, _p, d) => d));

  it('con los valores de hoy (3,000 y 1,000) da lo mismo que antes', () => {
    const antes = (t: number) => (t < 3000 ? 0 : Math.floor((t - 3000) / 1000) + 1);
    const metaAntes = (t: number) => (t < 3000 ? 3000 : 3000 + antes(t) * 1000);
    usarConfiguracionPlan((tipo, parametro, d) => (tipo === 'rifa' && parametro === 'meta_mensual' ? 3000 : tipo === 'rifa' ? 1000 : d));
    for (const t of [0, 1, 2999, 3000, 3001, 3999, 4000, 6500, 12000, 25999]) {
      expect(boletosPorPuntos(t, '2027-01')).toBe(antes(t));
      expect(metaBoleto(t, '2027-01')).toBe(metaAntes(t));
      expect(faltanParaBoleto(t, '2027-01')).toBe(metaAntes(t) - t);
    }
    // Sin configuración guardada: los valores de siempre.
    usarConfiguracionPlan((_t, _p, d) => d);
    expect(reglasRifa()).toEqual({ meta: 3000, porBoletoExtra: 1000 });
    expect([2999, 3000, 4000, 6500].map(t => boletosPorPuntos(t))).toEqual([0, 1, 2, 4]);
  });

  it('si Administración cambia los parámetros, se usan', () => {
    usarConfiguracionPlan((tipo, parametro, d) => (tipo === 'rifa' && parametro === 'meta_mensual' ? 4000 : tipo === 'rifa' ? 500 : d));
    expect(boletosPorPuntos(3999, '2027-02')).toBe(0);
    expect(boletosPorPuntos(5000, '2027-02')).toBe(3);
    expect(faltanParaBoleto(5000, '2027-02')).toBe(500);
  });
});

describe('Estadísticas: comisiones por quincena (2026) y por mes (desde 2027-01)', () => {
  const per = (id: string, d: Record<string, unknown> = {}) => normalizarPersonaAdmin(id, { nombre: id, tipo: 'emprendedora', estado: 'activa', ...d });
  const pieza = (total: number, fecha: string) => ({ id: `${total}-${fecha}`, producto: 'x', estado: 'liquidada', total, pagos: [{ monto: total, fecha }] });
  const sinAronium: Aronium = { importadas: new Set(), montos: {} };
  const L = per('L', { tipo: 'lider', rangoActualKey: 'plata' });
  const a = per('a', { liderId: 'L' });
  const libro = new LibroCompras([
    normalizarVentana('V1', { usuarioId: 'a', apartados: [pieza(1160, '2026-12-05T18:00:00Z'), pieza(2320, '2026-12-20T18:00:00Z'), pieza(1160, '2027-01-05T18:00:00Z'), pieza(1160, '2027-01-25T18:00:00Z')] })
  ], sinAronium, null);

  it('diciembre 2026 igual que antes: dos quincenas, cada una con su pago', () => {
    const d = { ajustes: {}, historial: [], pagos: { [clavePago('L', '2026-12', 'p1')]: { estado: 'pagada' } }, bonos: {}, rangoManual: {} } as never;
    const r = resumenComisiones([L, a], libro, d, { desde: '2026-12-01', hasta: '2026-12-31' }, '');
    // 10 % de (1160 + 2320) / 1.16 = 300; pagada solo la p1 (100).
    expect(r.total).toBeCloseTo(300);
    expect(r.pagado).toBeCloseTo(100);
  });

  it('enero 2027 mensual: un solo pago {id}__2027-01__mes', () => {
    const sinPagar = { ajustes: {}, historial: [], pagos: {}, bonos: {}, rangoManual: {} } as never;
    const r = resumenComisiones([L, a], libro, sinPagar, { desde: '2027-01-01', hasta: '2027-01-31' }, '');
    expect(r.total).toBeCloseTo(200);
    expect(r.pagado).toBe(0);
    const pagado = { ajustes: {}, historial: [], pagos: { [clavePago('L', '2027-01', 'mes')]: { estado: 'pagada' } }, bonos: {}, rangoManual: {} } as never;
    expect(resumenComisiones([L, a], libro, pagado, { desde: '2027-01-01', hasta: '2027-01-31' }, '').pagado).toBeCloseTo(200);
    // Un pago quincenal viejo de enero ya no cuenta.
    const viejo = { ajustes: {}, historial: [], pagos: { [clavePago('L', '2027-01', 'p1')]: { estado: 'pagada' } }, bonos: {}, rangoManual: {} } as never;
    expect(resumenComisiones([L, a], libro, viejo, { desde: '2027-01-01', hasta: '2027-01-31' }, '').pagado).toBe(0);
  });
});
