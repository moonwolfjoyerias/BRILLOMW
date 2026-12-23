import { describe, expect, it } from 'vitest';
import type { Firestore } from '../datos/firestore';
import { calcularCorte, sumarCortes } from '../caja/corte';
import { compraDeVenta } from '../compras/modelo';
import { normalizarProducto } from '../pagina/producto';
import type { PerfilUsuario } from '../sesion/perfil';
import { calcularTotales, lineaDeProducto, type ClienteVenta, type PagoRegistrado } from '../venta/carrito';
import { lineasVendidas, registrarVenta } from '../venta/registrarVenta';
import {
  abonosEnCorte, conAbono, concesionesAnteriores, deudaDe, filtrarConcesiones, folioAbono, montoConcesion, nuevaConcesion,
  piezasDeVenta, problemaAbono, puedeUsarConcesion, type AbonoConcesion, type AbonoTurno
} from './modelo';

// Datos inventados "claude_prueba".
const ANA: ClienteVenta = { tipo: 'emprendedora', personaId: 'claude-prueba-ana', nombre: 'Ana Demo', membresia: 'MW-DEMO-1' };
const crudo = { nombre: 'Cadena Prueba', material: 'oro-laminado', precioEtiqueta: 1000, descuento: 0, variantes: [{ id: 'v1', stock: 5 }] };
const producto = normalizarProducto('claude-prueba-p1', crudo);
const carrito = [{ ...lineaDeProducto(producto, 'v1'), cantidad: 2 }];
const lineas = lineasVendidas(carrito, ANA);
const abono = (monto: number, metodo = 'efectivo'): AbonoConcesion => ({ monto, metodo, folioAbono: `AB-${monto}`, caja: '2026-12-22_caja1', por: 'Staff Demo', fecha: '2026-12-22T10:00:00.000Z' });
const DINERO = ['efectivo', 'tarjeta', 'transferencia'];
const perfil = (rol: 'admin' | 'encargado' | 'staff'): PerfilUsuario => ({ uid: `claude-uid-${rol}`, usuario: `${rol}.demo`, nombre: `${rol} Demo`, rol }) as PerfilUsuario;

describe('concesión: saldo y abonos', () => {
  const c = nuevaConcesion({ personaId: 'claude-prueba-ana', personaNombre: 'Ana Demo', folioVenta: 'V-CLAUDE-1', fecha: '2026-12-20T12:00:00.000Z', piezas: piezasDeVenta(lineas), total: 2000, creadaPor: 'Admin Demo' });

  it('nace abierta, sin abonos, con saldo = total', () => {
    expect(c).toMatchObject({ total: 2000, pagado: 0, saldo: 2000, estado: 'abierta', abonos: [] });
    expect(c.piezas).toEqual([{ id: 'claude-prueba-p1', nombre: 'Cadena Prueba', precio: 1000 }, { id: 'claude-prueba-p1', nombre: 'Cadena Prueba', precio: 1000 }]);
  });
  it('abono parcial: sube lo pagado, baja el saldo y sigue abierta', () => {
    const d = conAbono(c, abono(750));
    expect(d).toMatchObject({ pagado: 750, saldo: 1250, estado: 'abierta' });
    expect(d.abonos).toHaveLength(1);
  });
  it('el abono que la liquida la deja en 0 y "pagada"', () => {
    const d = conAbono(conAbono(c, abono(750)), abono(1250, 'tarjeta'));
    expect(d).toMatchObject({ pagado: 2000, saldo: 0, estado: 'pagada' });
  });
  it('centavos: 0.1 + 0.2 sobre 0.30 la liquida (sin quedar en 0.0000001)', () => {
    const chica = nuevaConcesion({ ...c, total: 0.3 });
    expect(conAbono(conAbono(chica, abono(0.1)), abono(0.2))).toMatchObject({ saldo: 0, estado: 'pagada' });
  });
  it('no se puede abonar de más, en cero, sin dinero ni a una pagada o cancelada', () => {
    expect(problemaAbono(c, 2000.01, 'efectivo', DINERO)).toMatch(/mayor que el saldo/);
    expect(problemaAbono(c, 0, 'efectivo', DINERO)).toMatch(/cuánto abona/);
    expect(problemaAbono(c, 100, 'concesion', DINERO)).toMatch(/solo se recibe en dinero/);
    expect(problemaAbono(c, 100, 'regalo', DINERO)).toMatch(/solo se recibe en dinero/);
    expect(problemaAbono({ estado: 'pagada', saldo: 0 }, 1, 'efectivo', DINERO)).toMatch(/ya está pagada/);
    expect(problemaAbono({ estado: 'cancelada', saldo: 10 }, 1, 'efectivo', DINERO)).toMatch(/cancelada/);
    expect(problemaAbono(c, 2000, 'transferencia', DINERO)).toBeNull();
  });
  it('lo que debe una persona: solo las abiertas', () => {
    expect(deudaDe([{ estado: 'abierta', saldo: 1250 }, { estado: 'pagada', saldo: 0 }, { estado: 'cancelada', saldo: 400 }, { estado: 'abierta', saldo: 99.5 }])).toBe(1349.5);
  });
  it('folio de abono y buscador por nombre o teléfono', () => {
    expect(folioAbono(31)).toBe('AB-000031');
    const lista = [{ personaId: 'a', personaNombre: 'Ana Demo' }, { personaId: 'b', personaNombre: 'Líder Demo' }];
    expect(filtrarConcesiones(lista, 'lider')).toEqual([lista[1]]);
    expect(filtrarConcesiones(lista, '444 000', { a: '444 000 0000' })).toEqual([lista[0]]);
  });
});

describe('venta con concesión', () => {
  it('solo Administración puede usar "Concesión"', () => {
    expect(puedeUsarConcesion('admin')).toBe(true);
    expect(puedeUsarConcesion('encargado')).toBe(false);
    expect(puedeUsarConcesion('staff')).toBe(false);
  });
  it('registrarVenta la rechaza a Staff y a Encargado aunque llegue el método (no toca Firestore)', async () => {
    const pagos: PagoRegistrado[] = [{ metodo: 'concesion', monto: 2000, referencia: null }];
    for (const rol of ['staff', 'encargado'] as const) {
      const r = await registrarVenta({} as Firestore, { caja: 'caja1', fechaDia: '2026-12-22', cliente: ANA, carrito, pagos, recibido: 2000, cambio: 0, perfil: perfil(rol), equipo: 'claude_prueba' });
      expect(r).toEqual({ ok: false, error: 'Solo Administración puede vender a concesión.' });
    }
  });
  it('pide una persona registrada', async () => {
    const r = await registrarVenta({} as Firestore, { caja: 'caja1', fechaDia: '2026-12-22', cliente: { tipo: 'publico', personaId: null, nombre: 'Público general', membresia: null }, carrito, pagos: [{ metodo: 'concesion', monto: 2000, referencia: null }], recibido: 2000, cambio: 0, perfil: perfil('admin'), equipo: 'claude_prueba' });
    expect(r.ok).toBe(false);
    expect(!r.ok && r.error).toMatch(/emprendedora o líder registrada/);
  });
  it('si pagó una parte en efectivo, a concesión va solo el resto', () => {
    expect(montoConcesion([{ metodo: 'efectivo', monto: 500 }, { metodo: 'concesion', monto: 1500 }])).toBe(1500);
  });
  it('NO crea compra que cuente (ni lo que pagó en efectivo en ese ticket)', () => {
    const totales = calcularTotales(carrito, ANA);
    const conConcesion = { cliente: ANA, lineas, totales, pagos: [{ metodo: 'efectivo', monto: 500, referencia: null }, { metodo: 'concesion', monto: totales.total - 500, referencia: null }] };
    expect(compraDeVenta(conConcesion)).toBeNull();
    // La misma venta pagada en efectivo sí cuenta (no cambió nada más).
    expect(compraDeVenta({ ...conConcesion, pagos: [{ metodo: 'efectivo', monto: totales.total, referencia: null }] })).not.toBeNull();
  });
});

describe('corte con abonos a concesión', () => {
  const turno = (abonos: Partial<AbonoTurno>[]) => ({
    fondoInicial: 500, movimientos: [],
    abonosConcesion: abonos.map((a, i) => ({ folioAbono: `AB-00000${i}`, concesionId: 'con-x', personaNombre: 'Ana Demo', saldoQueda: 0, por: 'Staff Demo', fecha: '2026-12-22T10:00:00.000Z', monto: 0, metodo: 'efectivo', ...a }))
  });
  it('un abono parcial en efectivo suma al dinero que entró y al efectivo esperado, no a lo vendido', () => {
    const r = calcularCorte(turno([{ monto: 750, saldoQueda: 1250 }]), []);
    expect(r.abonosConcesion).toEqual({ monto: 750, abonos: 1, porMetodo: { efectivo: 750 } });
    expect(r.total).toBe(0);
    expect(r.ventas).toBe(0);
    expect(r.porMetodo.efectivo.monto).toBe(0);
    expect(r.efectivoEsperado).toBe(1250); // 500 de fondo + 750 del abono
  });
  it('el abono que liquida con tarjeta: entra como dinero con su referencia, no al efectivo', () => {
    const r = calcularCorte(turno([{ monto: 750 }, { monto: 1250, metodo: 'tarjeta', referencia: 'T-CLAUDE-9', saldoQueda: 0 }]), []);
    expect(r.abonosConcesion).toEqual({ monto: 2000, abonos: 2, porMetodo: { efectivo: 750, tarjeta: 1250 } });
    expect(r.efectivoEsperado).toBe(1250);
    expect(r.referencias).toEqual([{ metodo: 'tarjeta', referencia: 'T-CLAUDE-9', monto: 1250, folio: 'AB-000001' }]);
  });
  it('corte general: suma los abonos de cada caja', () => {
    const g = sumarCortes([calcularCorte(turno([{ monto: 100 }]), []), calcularCorte(turno([{ monto: 50, metodo: 'transferencia', referencia: 'X' }]), [])]);
    expect(g.abonosConcesion).toEqual({ monto: 150, abonos: 2, porMetodo: { efectivo: 100, transferencia: 50 } });
  });
  it('turno sin abonos (o de antes): nada cambia', () => {
    expect(abonosEnCorte(undefined)).toEqual({ monto: 0, abonos: 0, porMetodo: {} });
    expect(calcularCorte({ fondoInicial: 300, movimientos: [] }, []).efectivoEsperado).toBe(300);
  });
});

describe('pasar concesiones anteriores', () => {
  const venta = (folio: string, extra: object = {}) => ({
    folio, fechaLocal: '2026-11-0' + folio.slice(-1) + 'T12:00:00.000Z', estado: 'completada', cliente: ANA, lineas,
    pagos: [{ metodo: 'efectivo', monto: 200 }, { metodo: 'concesion', monto: 1800 }], ...extra
  });
  it('vista previa: solo ventas con concesión, sin las ya pasadas ni las canceladas; marca las de público', () => {
    const r = concesionesAnteriores([
      venta('V-1'), venta('V-2'), venta('V-3', { estado: 'cancelada' }), venta('V-4', { pagos: [{ metodo: 'efectivo', monto: 2000 }] }),
      venta('V-5', { cliente: { tipo: 'publico', personaId: null, nombre: 'Público general' } })
    ], new Set(['V-2']));
    expect(r.map(x => [x.folio, x.personaId, x.monto, !!x.problema])).toEqual([['V-1', 'claude-prueba-ana', 1800, false], ['V-5', null, 1800, true]]);
  });
});
