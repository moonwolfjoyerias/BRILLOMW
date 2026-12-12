// Cancelar un pedido de la página desde BRILLO (antes del ticket): piezas al
// catálogo, lo pagado a saldo a favor, motivo obligatorio. Firestore de mentira.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as F from '../pagina/firestoreFalsa';

vi.mock('../datos/firestore', async () => ({ ...(await import('../pagina/firestoreFalsa')), sistema: await import('../pagina/firestoreFalsa'), serverTimestamp: () => 'HORA', onSnapshot: () => () => {} }));
vi.mock('../piloto', () => ({ PILOTO: false }));

const { abonoSugerido, cancelarPedido, puedeCancelarEquipo, COL_PEDIDOS_PAGADOS } = await import('./pagados');
const { COL_SALDOS, COL_SALDO_MOVIMIENTOS } = await import('../venta/cambios');
import type { PedidoPagado } from './pagados';
import type { PerfilUsuario } from '../sesion/perfil';

const STAFF: PerfilUsuario = { uid: 's', usuario: 'staff1', nombre: 'Karla', rol: 'staff' };
const STAFF_SIN_SALDO = { ...STAFF, permisosBrillo: { acciones: { abonarSaldo: false } } } as PerfilUsuario;
const EMP = { uid: 'e', usuario: 'MW0100', nombre: 'Rosa', rol: 'emprendedora' } as unknown as PerfilUsuario;

function pedido(estado: PedidoPagado['estado'], extra: Partial<PedidoPagado> = {}): PedidoPagado {
  return {
    id: 'PG-1', personaId: 'p-rosa', personaNombre: 'Rosa Pérez', usuario: 'MW0100', tipoPersona: 'emprendedora', telefono: '', categoria: 'normal', origen: 'carrito',
    piezas: [
      { id: 'a', productoId: 'prod1', varianteId: 'v1', producto: 'Anillo', variante: '7', colorOro: '', material: 'oro_laminado', precioEtiqueta: 500, total: 350 },
      { id: 'b', productoId: 'prod1', varianteId: 'v1', producto: 'Anillo', variante: '7', colorOro: '', material: 'oro_laminado', precioEtiqueta: 500, total: 350 }
    ],
    subtotal: 700, envio: 0, total: 700, estado, historial: [], dia: '2026-12-12', creadoEn: 'x', actualizadoEn: 'x', ...extra
  };
}
const guardar = (p: PedidoPagado) => F.datos.set(`${COL_PEDIDOS_PAGADOS}/${p.id}`, structuredClone(p) as never);

beforeEach(() => {
  F.reiniciar();
  F.datos.set('productos/prod1', { nombre: 'Anillo', variantes: [{ id: 'v1', stock: 0 }], disponible: false });
});

describe('quién y cuándo se puede cancelar', () => {
  it('antes del ticket sí; con ticket, terminado o de apartado no', () => {
    for (const e of ['esperando_bolsita', 'pago_disponible', 'por_confirmar', 'en_caja', 'rechazado'] as const) expect(puedeCancelarEquipo(pedido(e))).toBe(true);
    for (const e of ['confirmado', 'en_bolsita', 'enviado', 'entregado', 'vencido', 'cancelado'] as const) expect(puedeCancelarEquipo(pedido(e))).toBe(false);
    expect(puedeCancelarEquipo(pedido('en_caja', { venta: { folio: 'T1', en: 'x', por: 'x' } }))).toBe(false);
    expect(puedeCancelarEquipo(pedido('rechazado', { origen: 'apartado' }))).toBe(false);
  });
  it('motivo obligatorio y solo el equipo', async () => {
    guardar(pedido('pago_disponible'));
    expect(await cancelarPedido(null as never, pedido('pago_disponible'), '  ', 0, STAFF, 'tienda')).toMatch(/motivo/);
    expect(await cancelarPedido(null as never, pedido('pago_disponible'), 'Lo pidió', 0, EMP, 'tienda')).toMatch(/equipo/);
    expect(F.datos.get(`${COL_PEDIDOS_PAGADOS}/PG-1`)!.estado).toBe('pago_disponible');
  });
});

describe('cancelar', () => {
  it('antes de pagar: piezas al catálogo, sin saldo, aviso y bitácora', async () => {
    guardar(pedido('pago_disponible'));
    expect(await cancelarPedido(null as never, pedido('pago_disponible'), 'Ella lo pidió', 0, STAFF, 'tienda')).toBeNull();
    const p = F.datos.get(`${COL_PEDIDOS_PAGADOS}/PG-1`)!;
    expect(p.estado).toBe('cancelado');
    expect(p.cancelacion).toMatchObject({ motivo: 'Ella lo pidió', por: 'Karla', abono: 0 });
    expect((F.datos.get('productos/prod1')!.variantes as { stock: number }[])[0].stock).toBe(2);
    expect(F.datos.get('productos/prod1')!.disponible).toBe(true);
    expect(F.datos.has(`${COL_SALDOS}/p-rosa`)).toBe(false);
    const keys = [...F.datos.keys()];
    expect(keys.some(k => k.startsWith('notificaciones/'))).toBe(true);
    expect([...F.datos.entries()].some(([k, v]) => k.startsWith('auditoria/') && v.accion === 'cancelar_pedido')).toBe(true);
  });

  it('en caja: lo que llegó queda como saldo a favor (sumado al que tenía)', async () => {
    const p = pedido('en_caja', { enCaja: { caja: 'caja1', referencia: 'R1', monto: 700, por: 'x', en: 'x' } });
    guardar(p);
    F.datos.set(`${COL_SALDOS}/p-rosa`, { personaId: 'p-rosa', saldo: 100 });
    expect(abonoSugerido(p)).toBe(700);
    expect(await cancelarPedido(null as never, p, 'Pieza dañada', 700, STAFF, 'tienda')).toBeNull();
    expect(F.datos.get(`${COL_SALDOS}/p-rosa`)!.saldo).toBe(800);
    expect(F.datos.get(`${COL_SALDO_MOVIMIENTOS}/PG-1__cancelacion`)).toMatchObject({ tipo: 'abono', origen: 'cancelacion_pedido', monto: 700 });
  });

  it('por confirmar: sugiere lo transferido (sin lo que pidió pagar con saldo)', () => {
    expect(abonoSugerido(pedido('por_confirmar', { comprobante: { referencia: 'R', subidoEn: 'x', saldoSolicitado: 200 } }))).toBe(500);
    expect(abonoSugerido(pedido('rechazado'))).toBe(0);
  });

  it('Staff sin permiso de agregar saldo no puede abonar', async () => {
    const p = pedido('en_caja', { enCaja: { caja: 'caja1', referencia: 'R1', monto: 700, por: 'x', en: 'x' } });
    guardar(p);
    expect(await cancelarPedido(null as never, p, 'Pieza dañada', 700, STAFF_SIN_SALDO, 'tienda')).toMatch(/permiso/);
    expect(await cancelarPedido(null as never, p, 'Pieza dañada', 0, STAFF_SIN_SALDO, 'tienda')).toBeNull();
  });

  it('una pieza que no estaba en bolsita no regresa; si ya se cobró, no se cancela', async () => {
    const p = pedido('esperando_bolsita');
    p.piezas[1].bolsita = { estado: 'no', por: 'x', en: 'x' };
    guardar(p);
    expect(await cancelarPedido(null as never, p, 'No hay piezas', 0, STAFF, 'tienda')).toBeNull();
    expect((F.datos.get('productos/prod1')!.variantes as { stock: number }[])[0].stock).toBe(1);

    F.reiniciar();
    F.datos.set('productos/prod1', { nombre: 'Anillo', variantes: [{ id: 'v1', stock: 0 }] });
    guardar(pedido('confirmado', { venta: { folio: 'T1', en: 'x', por: 'x' } }));
    expect(await cancelarPedido(null as never, pedido('en_caja'), 'Tarde', 0, STAFF, 'tienda')).toMatch(/ya cambió/);
    expect((F.datos.get('productos/prod1')!.variantes as { stock: number }[])[0].stock).toBe(0);
  });
});
