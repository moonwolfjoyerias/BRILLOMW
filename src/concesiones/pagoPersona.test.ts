// "Recibir pago" a nombre de la persona y "Pasar concesiones anteriores" con
// el método viejo 'credito'. Solo cálculos; datos inventados "claude_prueba".
import { describe, expect, it } from 'vitest';
import {
  agruparPorPersona, concesionesAnteriores, conAbono, montoACredito, problemaPagoPersona, repartirPago, textoReparto,
  type Concesion, type VentaConConcesion
} from './modelo';

const con = (id: string, fecha: string, saldo: number, personaId = 'claude-prueba-ana', personaNombre = 'Ana Demo'): Concesion => ({
  id, personaId, personaNombre, folioVenta: id.replace('con-', ''), fecha, piezas: [], total: saldo, abonos: [], pagado: 0, saldo, estado: 'abierta', creadaPor: 'Admin Demo', notas: ''
});
const DINERO = ['efectivo', 'tarjeta', 'transferencia'];
const $ = (n: number) => `$${n.toFixed(2)}`;

describe('agruparPorPersona', () => {
  it('un renglón por persona, ordenado por deuda, con la fecha de la más vieja', () => {
    const g = agruparPorPersona([
      con('con-B1', '2026-11-20', 300, 'claude-prueba-bea', 'Bea Demo'),
      con('con-A2', '2026-12-01', 400),
      con('con-A1', '2026-10-05', 250),
      { ...con('con-A0', '2026-09-01', 0), estado: 'pagada' }
    ]);
    expect(g.map(x => [x.personaNombre, x.abiertas, x.deuda, x.masVieja])).toEqual([['Ana Demo', 2, 650, '2026-10-05'], ['Bea Demo', 1, 300, '2026-11-20']]);
    expect(g[0].concesiones.map(c => c.id)).toEqual(['con-A1', 'con-A2']);
  });
});

describe('repartirPago', () => {
  const dos = [con('con-NUEVA', '2026-12-10', 500), con('con-VIEJA', '2026-11-01', 300)];
  const tres = [con('con-3', '2026-12-15', 200), con('con-1', '2026-10-01', 150.5), con('con-2', '2026-11-01', 400)];

  it('2 concesiones: primero salda la más vieja y lo demás va a la siguiente', () => {
    expect(repartirPago(dos, 450)).toEqual([
      { concesionId: 'con-VIEJA', folioVenta: 'VIEJA', saldoAntes: 300, monto: 300, saldoQueda: 0 },
      { concesionId: 'con-NUEVA', folioVenta: 'NUEVA', saldoAntes: 500, monto: 150, saldoQueda: 350 }
    ]);
  });

  it('3 concesiones: en orden de fecha, con centavos', () => {
    expect(repartirPago(tres, 600).map(r => [r.concesionId, r.monto, r.saldoQueda])).toEqual([['con-1', 150.5, 0], ['con-2', 400, 0], ['con-3', 49.5, 150.5]]);
  });

  it('pago parcial: solo toca la más vieja', () => {
    const r = repartirPago(tres, 100);
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ concesionId: 'con-1', monto: 100, saldoQueda: 50.5 });
    expect(textoReparto(r[0], $)).toBe('con-1: $100.00, queda $50.50');
  });

  it('pago exacto: salda todas y cada abono pasa la cuenta de la regla (pagada)', () => {
    const r = repartirPago(tres, 750.5);
    expect(r.map(x => x.saldoQueda)).toEqual([0, 0, 0]);
    expect(r.reduce((s, x) => s + x.monto, 0)).toBeCloseTo(750.5, 2);
    for (const x of r) {
      const c = tres.find(t => t.id === x.concesionId)!;
      expect(conAbono(c, { monto: x.monto, metodo: 'efectivo', folioAbono: 'AB-000001', caja: 'x', por: 'Staff Demo', fecha: '' })).toMatchObject({ saldo: 0, estado: 'pagada' });
    }
  });

  it('no deja pagar más que la deuda total', () => {
    expect(problemaPagoPersona(750.5, 751, 'efectivo', DINERO)).toMatch(/más de lo que debe/);
    expect(problemaPagoPersona(750.5, 750.5, 'efectivo', DINERO)).toBeNull();
    expect(problemaPagoPersona(750.5, 0, 'efectivo', DINERO)).toMatch(/cuánto paga/);
    expect(problemaPagoPersona(750.5, 100, 'concesion', DINERO)).toMatch(/solo se recibe en dinero/);
    // Aunque llegue de más, el reparto nunca pasa de los saldos.
    expect(repartirPago(tres, 9999).reduce((s, x) => s + x.monto, 0)).toBeCloseTo(750.5, 2);
  });
});

describe('Pasar concesiones anteriores con el método viejo «Crédito»', () => {
  const venta = (folio: string, pagos: VentaConConcesion['pagos']): VentaConConcesion => ({
    folio, fechaLocal: '2026-08-01', estado: 'completada', cliente: { tipo: 'emprendedora', personaId: 'claude-prueba-ana', nombre: 'Ana Demo' }, pagos,
    lineas: [{ productoId: 'claude-prueba-p1', codigo: 'P1', nombre: 'Cadena Prueba', descripcion: '', importe: 800, cantidad: 2, esServicio: false }]
  });

  it('aparece con el monto pagado a crédito y sus piezas; no se duplica si ya existe', () => {
    const ventas = [
      venta('V-CRED', [{ metodo: 'efectivo', monto: 200 }, { metodo: 'credito', monto: 600 }]),
      venta('V-CONC', [{ metodo: 'concesion', monto: 800 }]),
      venta('V-YA', [{ metodo: 'credito', monto: 800 }]),
      venta('V-EFE', [{ metodo: 'efectivo', monto: 800 }])
    ];
    const r = concesionesAnteriores(ventas, new Set(['V-YA']));
    expect(r.map(x => [x.folio, x.monto])).toEqual([['V-CRED', 600], ['V-CONC', 800]]);
    expect(r[0].piezas).toEqual([{ id: 'claude-prueba-p1', nombre: 'Cadena Prueba', precio: 400 }, { id: 'claude-prueba-p1', nombre: 'Cadena Prueba', precio: 400 }]);
  });

  it('montoACredito: Concesión si hay, si no Crédito', () => {
    expect(montoACredito([{ metodo: 'credito', monto: 300 }, { metodo: 'efectivo', monto: 100 }])).toBe(300);
    expect(montoACredito([{ metodo: 'concesion', monto: 250 }])).toBe(250);
    expect(montoACredito([{ metodo: 'efectivo', monto: 100 }])).toBe(0);
  });
});
