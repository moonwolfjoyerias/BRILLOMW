// Cuentas de "Mayoreo sin alta": agrupar, crear (con líder obligatoria) y
// ligar sus compras con la fecha original. Firestore de mentira: nada sale a Firebase.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as F from '../pagina/firestoreFalsa';

vi.mock('../datos/firestore', () => import('../pagina/firestoreFalsa'));
vi.mock('../compras/sincronizar', () => ({ sincronizarPuntos: vi.fn(async () => ({ ok: true })) }));
const crearCuentaEL = vi.fn(async () => ({ ok: true, personaId: 'p-nueva', nombre: 'Rosa Pérez', usuario: 'MW0100', password: 'Clave123' }));
vi.mock('../cuentas/acciones', () => ({ crearCuentaEL }));

const { agruparSinAlta, ventaLigada, resumenPorMes } = await import('./sinAlta');
const { crearCuentaSinAlta, ligarVentas } = await import('./accionesSinAlta');
const { COL_COMPRAS, idCompraVenta } = await import('../compras/modelo');
const { COL_TICKETS_PERSONA, idIndicePersona } = await import('../venta/historial');
import type { VentaRegistrada } from '../venta/registrarVenta';
import type { PerfilUsuario } from '../sesion/perfil';
import type { PersonaAdmin } from './modelo';

const ADMIN: PerfilUsuario = { uid: 'uid-admin', usuario: 'admin', nombre: 'Administración', rol: 'admin' };
const CUENTA = { id: 'p-rosa', nombre: 'Rosa Pérez', usuario: 'MW0100', tipo: 'emprendedora' as const };

function venta(folio: string, fechaLocal: string, nombre: string, telefono: string, extra: Partial<VentaRegistrada> = {}): VentaRegistrada {
  return {
    id: folio, folio, orden: 1, caja: 'caja1', turnoId: 't', fechaDia: fechaLocal.slice(0, 10), fechaLocal,
    cliente: { tipo: 'emprendedora', personaId: null, nombre, membresia: null, sinAlta: { telefono } },
    lineas: [{
      productoId: 'prod1', varianteId: 'v1', descripcion: 'ANILLO LUNA', nombre: 'ANILLO LUNA', categoria: 'anillos', colorOro: 'amarillo', variante: '',
      codigo: 'MW001', material: 'oro_laminado', cantidad: 2, precioEtiqueta: 500, descuentoAplicado: 30, precioUnitario: 350, importe: 700, esServicio: false
    }],
    totales: { subtotal: 700, descuento: 0, total: 700, iva: 96.55, piezas: 2 },
    pagos: [{ metodo: 'efectivo', monto: 700, referencia: null }],
    recibido: 700, cambio: 0,
    cobradoPor: { uid: 'u', nombre: 'Caja', rol: 'encargado' }, equipo: 'tienda', estado: 'completada', origen: 'pos',
    ...extra
  } as unknown as VentaRegistrada;
}
const persona = (id: string, nombre: string, telefono: string, tipo: 'emprendedora' | 'lider' = 'emprendedora', estado = 'activa') =>
  ({ id, nombre, apellidos: '', usuario: `U-${id}`, telefono, tipo, estado } as unknown as PersonaAdmin);

beforeEach(() => { F.reiniciar(); crearCuentaEL.mockClear(); });

describe('agrupar las ventas de Mayoreo sin alta', () => {
  it('junta por teléfono (solo dígitos) y suma compras y total', () => {
    const g = agruparSinAlta([
      venta('A1', '2026-12-03T18:00:00.000Z', 'Rosa Pérez', '444 123 4567'),
      venta('A2', '2026-12-10T18:00:00.000Z', 'rosa perez', '+52 (444) 123-4567'),
      venta('B1', '2026-12-05T18:00:00.000Z', 'Luz Díaz', '4449998877')
    ], []);
    const rosa = g.find(x => x.clave === '4441234567')!;
    expect(rosa.compras).toBe(2);
    expect(rosa.total).toBe(1400);
    expect(rosa.folios).toEqual(['A1', 'A2']);
    expect(rosa.ultima).toBe('2026-12-10');
    expect(rosa.revisar).toBeNull();
    expect(g).toHaveLength(2);
  });

  it('si el teléfono ya es de una cuenta, la marca y no propone crear otra', () => {
    const [g] = agruparSinAlta([venta('A1', '2026-12-03T18:00:00.000Z', 'Rosa Pérez', '4441234567')], [
      { id: 'p-rosa', nombre: 'Rosa Pérez', usuario: 'MW0100', telefono: '444-123-4567', tipo: 'emprendedora', estado: 'activa' }
    ]);
    expect(g.cuenta?.id).toBe('p-rosa');
  });

  it('sin teléfono, o el mismo teléfono con nombres distintos: a revisar', () => {
    const g = agruparSinAlta([
      venta('A1', '2026-12-03T18:00:00.000Z', 'Rosa Pérez', '4441234567'),
      venta('A2', '2026-12-04T18:00:00.000Z', 'Marta Gil', '4441234567'),
      venta('C1', '2026-12-04T18:00:00.000Z', 'Sin Tel', '')
    ], []);
    expect(g.find(x => x.telefono === '4441234567')!.revisar).toMatch(/nombres distintos/);
    expect(g.find(x => !x.telefono)!.revisar).toMatch(/Sin teléfono/);
  });

  it('las ventas que ya tienen personaId o canceladas no aparecen', () => {
    const ligada = venta('A1', '2026-12-03T18:00:00.000Z', 'Rosa', '4441234567');
    ligada.cliente = { ...ligada.cliente, personaId: 'p-x' };
    const cancelada = venta('A2', '2026-12-03T18:00:00.000Z', 'Rosa', '4441234567', { estado: 'cancelada' } as Partial<VentaRegistrada>);
    expect(agruparSinAlta([ligada, cancelada], [])).toEqual([]);
  });
});

describe('la compra ligada', () => {
  it('usa la fecha ORIGINAL y el mismo formato que editarVenta', () => {
    const v = venta('A1', '2026-12-03T18:00:00.000Z', 'Rosa Pérez', '4441234567');
    const l = ventaLigada(v, CUENTA, ADMIN, '2027-01-15T10:00:00.000Z');
    expect(l.cliente).toMatchObject({ personaId: 'p-rosa', tipo: 'emprendedora', membresia: 'MW0100', sinAlta: { telefono: '4441234567' } });
    expect(l.compra).toMatchObject({ tipo: 'venta', folio: 'A1', personaId: 'p-rosa', estado: 'confirmada', fechaCuenta: v.fechaLocal, origen: 'brillo', por: 'Administración', porRol: 'admin' });
    expect(l.compra!.normal).toBeGreaterThan(0);
  });

  it('respeta las reglas de qué cuenta (una garantía no suma)', () => {
    const v = venta('A1', '2026-12-03T18:00:00.000Z', 'Rosa', '4441234567');
    const g = { ...v, lineas: v.lineas.map(x => ({ ...x, garantia: true })) } as unknown as VentaRegistrada;
    expect(ventaLigada(v, CUENTA, ADMIN, 'x').compra?.normal).toBe(700);
    expect(ventaLigada(g, CUENTA, ADMIN, 'x').compra).toBeNull();
    // Pagado con vales: no cuenta
    const vales = { ...v, pagos: [{ metodo: 'vales', monto: 700, referencia: null }] } as unknown as VentaRegistrada;
    expect(ventaLigada(vales, CUENTA, ADMIN, 'x').compra).toBeNull();
  });

  it('noviembre se liga pero no cuenta para el Plan MW', () => {
    const v = venta('N1', '2026-11-28T18:00:00.000Z', 'Rosa', '4441234567');
    const l = ventaLigada(v, CUENTA, ADMIN, 'x');
    expect(l.cliente.personaId).toBe('p-rosa');
    expect(l.compra).toBeNull();
    const [m] = resumenPorMes([v], CUENTA, ADMIN, 'x');
    expect(m).toMatchObject({ mk: '2026-11', compras: 1, cuenta: 0, cuentaEnPlan: false });
  });
});

describe('ligar sus compras', () => {
  it('liga, escribe la compra con fecha original y el historial; no toca las que ya tienen personaId', async () => {
    const a = venta('A1', '2026-12-03T18:00:00.000Z', 'Rosa', '4441234567');
    const b = venta('A2', '2026-12-04T18:00:00.000Z', 'Rosa', '4441234567');
    b.cliente = { ...b.cliente, personaId: 'p-otra' };
    F.datos.set('brilloVentas/A1', structuredClone(a) as never);
    F.datos.set('brilloVentas/A2', structuredClone(b) as never);
    const r = await ligarVentas(null as never, ['A1', 'A2'], CUENTA, ADMIN, 'tienda');
    expect(r.ligadas).toEqual(['A1']);
    expect(r.sinCambios).toEqual(['A2']);
    expect((F.datos.get('brilloVentas/A1')!.cliente as { personaId: string }).personaId).toBe('p-rosa');
    expect(F.datos.get('brilloVentas/A2')).toEqual(structuredClone(b));
    expect(F.datos.get(`${COL_COMPRAS}/${idCompraVenta('A1')}`)).toMatchObject({ fechaCuenta: a.fechaLocal, personaId: 'p-rosa' });
    expect(F.datos.has(`${COL_COMPRAS}/${idCompraVenta('A2')}`)).toBe(false);
    expect((F.datos.get(`${COL_TICKETS_PERSONA}/${idIndicePersona('p-rosa', a.fechaDia)}`)!.tickets as { folio: string }[]).map(t => t.folio)).toEqual(['A1']);
    expect([...F.datos.keys()].some(k => k.startsWith('auditoria/'))).toBe(true);
  });
});

describe('crear la cuenta', () => {
  const LIDER = persona('p-lider', 'Gloria', '4440000000', 'lider');
  it('sin líder no se crea', async () => {
    const r = await crearCuentaSinAlta(null as never, null as never, { nombre: 'Rosa Pérez', telefono: '4441234567', liderId: '', folios: [] }, [LIDER], ADMIN, 'tienda');
    expect(r.ok).toBe(false);
    expect(crearCuentaEL).not.toHaveBeenCalled();
  });
  it('la líder debe ser una cuenta activa de Líder', async () => {
    const emp = persona('p-emp', 'Ana', '4441111111');
    const r = await crearCuentaSinAlta(null as never, null as never, { nombre: 'Rosa', telefono: '4441234567', liderId: 'p-emp', folios: [] }, [emp], ADMIN, 'tienda');
    expect(r.ok).toBe(false);
    expect(crearCuentaEL).not.toHaveBeenCalled();
  });
  it('si el teléfono ya tiene cuenta, no se crea otra', async () => {
    const r = await crearCuentaSinAlta(null as never, null as never, { nombre: 'Rosa', telefono: '444 123 4567', liderId: 'p-lider', folios: [] }, [LIDER, persona('p-rosa', 'Rosa', '+52 444-123-4567')], ADMIN, 'tienda');
    expect(r.ok).toBe(false);
    expect(crearCuentaEL).not.toHaveBeenCalled();
  });
  it('crea como Emprendedora normal sin correo, con su líder, y liga sus compras', async () => {
    F.datos.set('brilloVentas/A1', structuredClone(venta('A1', '2026-12-03T18:00:00.000Z', 'Rosa Pérez', '4441234567')) as never);
    const r = await crearCuentaSinAlta(null as never, null as never, { nombre: 'Rosa Pérez', telefono: '4441234567', liderId: 'p-lider', folios: ['A1'] }, [LIDER], ADMIN, 'tienda');
    expect(r.ok).toBe(true);
    expect(crearCuentaEL).toHaveBeenCalledWith(null, null, expect.objectContaining({ tipo: 'emprendedora', categoria: 'normal', correo: '', liderId: 'p-lider', nombre: 'Rosa', apellidos: 'Pérez' }), [LIDER], ADMIN, 'tienda');
    if (r.ok) expect(r.cuenta).toMatchObject({ usuario: 'MW0100', password: 'Clave123', lider: 'Gloria', ligadas: 1 });
    expect((F.datos.get('brilloVentas/A1')!.cliente as { personaId: string }).personaId).toBe('p-nueva');
  });
});
