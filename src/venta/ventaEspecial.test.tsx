// Depósito de saldo y tarjetas de regalo en la caja: reglas puras, ticket,
// botones (Staff no los ve), edición bloqueada y folio clicable. Datos "claude_prueba".
import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
vi.mock('../firebase', () => ({ db: {} }));
import { lineaDeposito, lineaTarjeta, problemaVentaEspecial, puedeVentaEspecial, metodosVentaEspecial } from './ventaEspecial';
import { compraDeVenta } from '../compras/modelo';
import { lineasVendidas, type VentaRegistrada } from './registrarVenta';
import { calcularTotales, type ClienteVenta } from './carrito';
import { soloComentarios } from './editarVenta';
import { Ticket } from './Ticket';
import { textoTicketWhatsapp } from './ticketWhatsapp';
import { ORIGENES_SALDO } from './saldoAFavor';
import { TIENDA } from './tienda';
const { BotonesVentaEspecial } = await import('../vistas/VentaEspecial');
const { FolioVenta } = await import('../vistas/FolioVenta');

const ANA: ClienteVenta = { tipo: 'emprendedora', personaId: 'claude_prueba_ana', nombre: 'Ana Demo', membresia: 'MW-DEMO' };
const PUBLICO = { tipo: 'publico', personaId: null, nombre: 'Público general' } as ClienteVenta;
const efectivo = (monto: number) => ({ metodo: 'efectivo', monto, referencia: null });

function venta(cliente: ClienteVenta, linea: ReturnType<typeof lineaDeposito>, extra: Partial<VentaRegistrada> = {}): VentaRegistrada {
  const lineas = lineasVendidas([linea], cliente);
  return {
    id: '26-200-000777', folio: '26-200-000777', orden: 7, caja: 'caja1', turnoId: 't', fechaDia: '2026-12-31', fechaLocal: '2026-12-31T18:00:00.000Z',
    cliente, lineas, totales: calcularTotales([linea], cliente), pagos: [efectivo(linea.precioEtiqueta)], recibido: linea.precioEtiqueta, cambio: 0,
    cobradoPor: { uid: 'u', nombre: 'Caja Demo', rol: 'encargado' }, equipo: 'tienda', estado: 'completada', origen: 'pos', ...extra
  } as VentaRegistrada;
}

describe('depósito de saldo y tarjeta de regalo: reglas', () => {
  it('solo Encargado y Administración', () => {
    expect(puedeVentaEspecial('encargado')).toBe(true);
    expect(puedeVentaEspecial('admin')).toBe(true);
    expect(puedeVentaEspecial('staff')).toBe(false);
    expect(problemaVentaEspecial({ carrito: [lineaDeposito(100)], pagos: [efectivo(100)], cliente: ANA, rol: 'staff' })).toMatch(/Solo Encargado/);
  });
  it('se cobra solo, con dinero, y el depósito necesita a la e/l', () => {
    const ok = { carrito: [lineaDeposito(100)], pagos: [efectivo(100)], cliente: ANA, rol: 'encargado' as const };
    expect(problemaVentaEspecial(ok)).toBeNull();
    expect(problemaVentaEspecial({ ...ok, carrito: [lineaDeposito(100), lineaTarjeta(50, 'X', null)] })).toMatch(/propio ticket/);
    expect(problemaVentaEspecial({ ...ok, pagos: [{ metodo: 'saldo_favor', monto: 100, referencia: null }] })).toMatch(/solo con dinero/);
    expect(problemaVentaEspecial({ ...ok, pagos: [{ metodo: 'tarjeta_regalo', monto: 100, referencia: null }] })).toMatch(/solo con dinero/);
    expect(problemaVentaEspecial({ ...ok, cliente: PUBLICO })).toMatch(/elige a la persona/);
    expect(problemaVentaEspecial({ ...ok, carrito: [lineaTarjeta(100, 'Carla Demo', null)], cliente: PUBLICO })).toBeNull();
    expect(problemaVentaEspecial({ ...ok, carrito: [lineaTarjeta(100, '  ', null)], cliente: PUBLICO })).toMatch(/para quién/);
    expect(metodosVentaEspecial()).toEqual(expect.arrayContaining(['efectivo', 'tarjeta', 'transferencia']));
    expect(metodosVentaEspecial()).not.toContain('tarjeta_regalo');
  });
  it('Plan MW: el depósito y la tarjeta a e/l cuentan como compra; a público no', () => {
    expect(compraDeVenta(venta(ANA, lineaDeposito(500)))).toEqual({ normal: 500, souvenir: 0 });
    expect(compraDeVenta(venta(ANA, lineaTarjeta(300, 'Carla Demo', null)))).toEqual({ normal: 300, souvenir: 0 });
    expect(compraDeVenta(venta(PUBLICO, lineaTarjeta(300, 'Carla Demo', null)))).toBeNull();
  });
  it('"Depósito en caja" es un origen nuevo del saldo', () => {
    expect(ORIGENES_SALDO.deposito_caja).toBe('Depósito en caja');
  });
  it('al editar el ticket solo se cambian los comentarios', () => {
    expect(soloComentarios(venta(ANA, lineaDeposito(500)))).toMatch(/depósito de saldo a favor/);
    expect(soloComentarios(venta(ANA, lineaTarjeta(500, 'Carla Demo', null)))).toMatch(/tarjeta de regalo/);
  });
});

describe('ticket', () => {
  it('el depósito sale como renglón con el saldo nuevo', () => {
    const html = renderToStaticMarkup(<Ticket venta={venta(ANA, lineaDeposito(500), { depositoSaldo: 500, saldoAFavor: { usado: 0, guardado: 500, saldoFinal: 650 } })} />);
    expect(html).toContain('DEPÓSITO DE SALDO A FAVOR');
    expect(html).toContain('SALDO DEPOSITADO:');
    expect(html).toContain('Tu saldo a favor:');
    expect(html).toContain('$650.00');
  });
  it('la tarjeta sale con su código y su QR (enlace a su página)', () => {
    const l = { ...lineaTarjeta(800, 'Carla Demo', null), descripcion: 'Tarjeta de regalo MW-ABCDE-FGHJK', nombre: 'Tarjeta de regalo MW-ABCDE-FGHJK' };
    const v = venta(ANA, l, { tarjetasVendidas: ['MWABCDEFGHJK'] });
    const html = renderToStaticMarkup(<Ticket venta={v} />);
    expect(html).toContain('TARJETA DE REGALO MW-ABCDE-FGHJK');
    expect(html).toContain('TARJETA DE REGALO');
    expect(html).toMatch(/t-tarjeta-vendida[\s\S]*<img/);
    expect(textoTicketWhatsapp(v)).toContain('https://mwjoyeriayaccesorios.com/tarjeta-regalo.html?c=MWABCDEFGHJK');
  });
});

describe('caja: botones', () => {
  it('Staff no ve los botones; Encargado sí (el depósito pide elegir a la e/l)', () => {
    expect(renderToStaticMarkup(<BotonesVentaEspecial rol="staff" cliente={ANA} onElegir={() => {}} />)).toBe('');
    const enc = renderToStaticMarkup(<BotonesVentaEspecial rol="encargado" cliente={PUBLICO} onElegir={() => {}} />);
    expect(enc).toContain('Depositar saldo a favor');
    expect(enc).toContain('Vender tarjeta de regalo');
    expect(enc).toMatch(/<button[^>]*disabled=""[^>]*title="Elige primero/);
    expect(renderToStaticMarkup(<BotonesVentaEspecial rol="admin" cliente={ANA} onElegir={() => {}} />)).not.toContain('disabled');
  });
});

describe('Concesiones: folio de la venta', () => {
  it('es un botón que abre el ticket', () => {
    const html = renderToStaticMarkup(<FolioVenta folio="26-200-000123" perfil={{ uid: 'a', usuario: 'a', nombre: 'Admin Demo', rol: 'admin' }} />);
    expect(html).toMatch(/<button type="button" class="btn-texto folio-venta" title="Ver el ticket">26-200-000123<\/button>/);
  });
  it('sin perfil queda como texto', () => {
    expect(renderToStaticMarkup(<FolioVenta folio="26-200-000123" />)).toBe('26-200-000123');
  });
});

describe('teléfonos del ticket', () => {
  it('6685151408 / 4448100805', () => {
    expect(TIENDA.lineasEncabezado).toContain('6685151408 / 4448100805');
  });
});
