// Editar un ticket cobrado para cambiar a la emprendedora: la compra del
// Plan MW (comprasBrillo/vt__folio) y su historial de tickets pasan de la
// anterior a la nueva. Firestore de mentira: nada sale a Firebase.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const datos = new Map<string, Record<string, unknown>>();
vi.mock('../piloto', () => ({ PILOTO: false }));
vi.mock('firebase/firestore', async importOriginal => {
  const original = await importOriginal<Record<string, unknown>>();
  let n = 0;
  const snap = (path: string) => ({ exists: () => datos.has(path), data: () => structuredClone(datos.get(path)), id: path.split('/').pop() });
  return {
    ...original,
    collection: (_db: unknown, c: string) => ({ path: c }),
    doc: (a: { path?: string }, c?: string, id?: string) => (c ? { path: `${c}/${id}`, id } : { path: `${a.path}/auto${++n}`, id: `auto${n}` }),
    getDoc: async (r: { path: string }) => snap(r.path),
    runTransaction: async (_db: unknown, fn: (tx: unknown) => Promise<unknown>) => {
      const ops: (() => void)[] = [];
      const tx = {
        get: async (r: { path: string }) => snap(r.path),
        set: (r: { path: string }, d: Record<string, unknown>, o?: { merge?: boolean }) => { ops.push(() => datos.set(r.path, o?.merge ? { ...(datos.get(r.path) ?? {}), ...d } : d)); return tx; },
        update: (r: { path: string }, d: Record<string, unknown>) => { ops.push(() => datos.set(r.path, { ...(datos.get(r.path) ?? {}), ...d })); return tx; },
        delete: (r: { path: string }) => { ops.push(() => datos.delete(r.path)); return tx; }
      };
      const res = await fn(tx);
      ops.forEach(f => f());
      return res;
    },
    serverTimestamp: () => 'HORA'
  };
});

const { editarVenta, carritoDesdeVenta } = await import('./editarVenta');
const { idCompraVenta, COL_COMPRAS } = await import('../compras/modelo');
const { COL_TICKETS_PERSONA, idIndicePersona } = await import('./historial');
import type { VentaRegistrada } from './registrarVenta';
import type { PerfilUsuario } from '../sesion/perfil';

const ADMIN: PerfilUsuario = { uid: 'uid-admin', usuario: 'admin', nombre: 'Administración', rol: 'admin' };
const FOLIO = '26-200-000123';
const ANA = { tipo: 'emprendedora' as const, personaId: 'p-ana', nombre: 'Ana López', membresia: 'MW0010' };
const BETY = { tipo: 'emprendedora' as const, personaId: 'p-bety', nombre: 'Bety Ruiz', membresia: 'MW0020' };

function venta(): VentaRegistrada {
  return {
    id: FOLIO, folio: FOLIO, orden: 1, caja: 'caja1', turnoId: 't', fechaDia: '2026-12-09', fechaLocal: '2026-12-09T18:00:00.000Z',
    cliente: ANA,
    lineas: [{
      productoId: 'prod1', varianteId: 'v1', descripcion: 'ANILLO LUNA', nombre: 'ANILLO LUNA', categoria: 'anillos', colorOro: 'amarillo', variante: '',
      codigo: 'MW001', material: 'oro_laminado', cantidad: 1, precioEtiqueta: 500, descuentoAplicado: 30, precioUnitario: 350, importe: 350, esServicio: false
    }],
    totales: { subtotal: 350, descuento: 0, total: 350, iva: 48.28 },
    pagos: [{ metodo: 'efectivo', monto: 350, referencia: null }],
    recibido: 350, cambio: 0,
    cobradoPor: { uid: 'u', nombre: 'Caja', rol: 'encargado' }, equipo: 'tienda', estado: 'completada', origen: 'pos'
  } as unknown as VentaRegistrada;
}

beforeEach(() => {
  datos.clear();
  const v = venta();
  datos.set(`brilloVentas/${FOLIO}`, v as unknown as Record<string, unknown>);
  datos.set(`${COL_COMPRAS}/${idCompraVenta(FOLIO)}`, { tipo: 'venta', folio: FOLIO, personaId: ANA.personaId, personaNombre: ANA.nombre, normal: 350, souvenir: 0, estado: 'confirmada', fechaCuenta: v.fechaLocal });
  datos.set(`${COL_TICKETS_PERSONA}/${idIndicePersona(ANA.personaId, v.fechaDia)}`, { personaId: ANA.personaId, mes: '2026-12', tickets: [{ folio: FOLIO }] });
});

describe('editar el ticket para cambiar de emprendedora', () => {
  it('la compra del Plan MW y el historial pasan de la anterior a la nueva', async () => {
    const v = venta();
    const r = await editarVenta(null as never, FOLIO, { cliente: BETY, carrito: carritoDesdeVenta(v, () => 30), pagos: v.pagos, comentarios: '', motivo: 'Era de Bety' }, ADMIN, 'tienda');
    expect(r.ok).toBe(true);
    const compra = datos.get(`${COL_COMPRAS}/${idCompraVenta(FOLIO)}`);
    expect(compra).toMatchObject({ personaId: BETY.personaId, personaNombre: BETY.nombre, estado: 'confirmada' });
    expect(compra?.normal).toBeGreaterThan(0);
    expect((datos.get(`${COL_TICKETS_PERSONA}/${idIndicePersona(ANA.personaId, v.fechaDia)}`)?.tickets as unknown[]).length).toBe(0);
    expect((datos.get(`${COL_TICKETS_PERSONA}/${idIndicePersona(BETY.personaId, v.fechaDia)}`)?.tickets as { folio: string }[]).map(t => t.folio)).toEqual([FOLIO]);
  });
});
