// El comprobante llega por WhatsApp: el equipo registra el pago (referencia,
// monto y saldo a favor) y lo manda a caja. Firestore de mentira.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import * as F from '../pagina/firestoreFalsa';

vi.mock('../datos/firestore', async () => ({ ...(await import('../pagina/firestoreFalsa')), sistema: await import('../pagina/firestoreFalsa'), serverTimestamp: () => 'HORA', onSnapshot: () => () => {} }));
vi.mock('../firebase', () => ({ app: {}, db: {}, auth: {} }));
vi.mock('../piloto', () => ({ PILOTO: false }));

const { mandarACaja, puedeRegistrarPago, revisarPagoPedido, COL_PEDIDOS_PAGADOS } = await import('./pagados');
const { COL_SALDOS } = await import('../venta/cambios');
const { COLECCION_REFERENCIAS } = await import('../venta/registrarVenta');
const { Pagados } = await import('../vistas/Pagados');
import type { PedidoPagado } from './pagados';
import type { PerfilUsuario } from '../sesion/perfil';

const STAFF: PerfilUsuario = { uid: 's', usuario: 'staff1', nombre: 'Staff Demo', rol: 'staff' };
const AHORA = new Date('2026-12-21T18:00:00Z');

function pedido(estado: PedidoPagado['estado'], extra: Partial<PedidoPagado> = {}): PedidoPagado {
  return {
    id: 'PG-1', personaId: 'p-ana', personaNombre: 'Ana Demo', usuario: 'MW0100', tipoPersona: 'emprendedora', telefono: '', categoria: 'normal', origen: 'carrito',
    piezas: [
      { id: 'a', productoId: 'prod1', varianteId: 'v1', producto: 'Anillo', variante: '7', colorOro: '', material: 'oro_laminado', precioEtiqueta: 500, total: 500 },
      { id: 'b', productoId: 'prod2', varianteId: 'v1', producto: 'Cadena', variante: '', colorOro: '', material: 'oro_laminado', precioEtiqueta: 500, total: 500 }
    ],
    subtotal: 1000, envio: 0, total: 1000, estado, historial: [], dia: '2026-12-21', creadoEn: 'x', actualizadoEn: 'x', ...extra
  };
}
const guardar = (p: PedidoPagado) => F.datos.set(`${COL_PEDIDOS_PAGADOS}/${p.id}`, structuredClone(p) as never);
const leer = () => F.datos.get(`${COL_PEDIDOS_PAGADOS}/PG-1`) as unknown as PedidoPagado;

beforeEach(() => {
  F.reiniciar();
  F.datos.set(`${COL_SALDOS}/p-ana`, { personaId: 'p-ana', saldo: 300 });
});

describe('registrar pago que llegó por WhatsApp y mandarlo a caja', () => {
  it('desde "Listo para pagar", con 300 de saldo a favor de 1000: transfiere 700 y pasa a caja', async () => {
    const p = pedido('pago_disponible');
    guardar(p);
    expect(await mandarACaja({} as never, p, 'caja1', ' abc 123 ', STAFF, 'PC', AHORA, 700, 300)).toBeNull();
    const d = leer();
    expect(d.estado).toBe('en_caja');
    expect(d.comprobante).toEqual({ referencia: 'ABC123', saldoSolicitado: 300, registradoPor: 'Staff Demo', registradoEn: AHORA.toISOString(), via: 'whatsapp' });
    expect(d.enCaja).toMatchObject({ caja: 'caja1', referencia: 'ABC123', monto: 700 });
    expect(d.historial.at(-1)?.nota).toMatch(/Pago recibido por WhatsApp · mandado a/);
    // El saldo NO se descuenta aquí: lo hace el cajero al terminar el ticket.
    expect((F.datos.get(`${COL_SALDOS}/p-ana`) as { saldo: number }).saldo).toBe(300);
    // Al terminar en caja se usa el saldo guardado en el comprobante.
    expect(revisarPagoPedido(d, 'ABC123', d.enCaja?.monto)).toMatchObject({ saldoUsado: 300, porTransferir: 700, excedente: 0 });
  });

  it('conserva lo que ya traía el comprobante y acepta "rechazado" y "por confirmar"', async () => {
    for (const estado of ['por_confirmar', 'rechazado'] as const) {
      F.reiniciar();
      const p = pedido(estado, { comprobante: { referencia: 'VIEJA', subidoEn: '2026-12-20T10:00:00Z' } });
      guardar(p);
      expect(await mandarACaja({} as never, p, 'caja1', 'NUEVA1', STAFF, 'PC', AHORA, 1000, 0)).toBeNull();
      expect(leer().comprobante).toMatchObject({ referencia: 'NUEVA1', subidoEn: '2026-12-20T10:00:00Z', via: 'whatsapp' });
      expect(leer().comprobante?.saldoSolicitado).toBeUndefined();
    }
  });

  it('si el saldo a favor ya no alcanza, da error y no cambia nada', async () => {
    const p = pedido('pago_disponible');
    guardar(p);
    F.datos.set(`${COL_SALDOS}/p-ana`, { personaId: 'p-ana', saldo: 200 });
    expect(await mandarACaja({} as never, p, 'caja1', 'ABC123', STAFF, 'PC', AHORA, 700, 300)).toMatch(/ya solo es de \$200/);
    expect(leer().estado).toBe('pago_disponible');
  });

  it('una referencia ya usada da error', async () => {
    const p = pedido('pago_disponible');
    guardar(p);
    F.datos.set(`${COLECCION_REFERENCIAS}/transferencia_ABC123`, { folio: 'B-20261220-004' });
    expect(await mandarACaja({} as never, p, 'caja1', 'abc123', STAFF, 'PC', AHORA, 1000, 0)).toMatch(/ya se registró antes \(folio B-20261220-004\)/);
    expect(leer().estado).toBe('pago_disponible');
  });

  it('pide referencia si queda algo por transferir, y no deja usar más saldo que el total', () => {
    const p = pedido('pago_disponible');
    expect(revisarPagoPedido(p, '', 700, 300)).toHaveProperty('error');
    expect(revisarPagoPedido(p, '', undefined, 1000)).toMatchObject({ saldoUsado: 1000, porTransferir: 0 });
    expect(revisarPagoPedido(p, '', undefined, 1200)).toHaveProperty('error');
    expect(revisarPagoPedido(p, 'ABC123', 600, 300)).toHaveProperty('error'); // depositó menos
  });

  it('el botón sale en Listo para pagar, Por confirmar y Rechazado; no en Entregado', () => {
    expect(['pago_disponible', 'por_confirmar', 'rechazado'].every(e => puedeRegistrarPago({ estado: e as never }))).toBe(true);
    expect(['entregado', 'en_caja', 'confirmado', 'esperando_bolsita'].some(e => puedeRegistrarPago({ estado: e as never }))).toBe(false);
    const html = (estado: PedidoPagado['estado']) => renderToStaticMarkup(createElement(Pagados, { pedidos: [pedido(estado)], perfil: STAFF }));
    expect(html('pago_disponible')).toContain('Registrar pago y mandar a caja');
    expect(html('pago_disponible')).toContain('Esperando su comprobante por WhatsApp (444 810 0805)');
    expect(html('entregado')).not.toContain('Registrar pago y mandar a caja');
  });
});
