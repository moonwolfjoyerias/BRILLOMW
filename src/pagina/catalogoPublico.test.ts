import { describe, expect, it, vi } from 'vitest';
import { armarCatalogoPublico, marcaAltaProducto, productoPublico, regenerarCatalogoPublico } from './catalogoPublico';
import { parteResumen } from './resumenCatalogo';

const ops: unknown[][] = [];
let meta: Record<string, unknown> | null = null;
vi.mock('../datos/firestore', () => ({
  doc: (_db: unknown, col: string, id: string) => ({ path: `${col}/${id}` }),
  collection: (_db: unknown, col: string) => ({ path: col }),
  deleteField: () => 'BORRAR',
  getDoc: async () => ({ exists: () => !!meta, data: () => meta }),
  getDocs: async () => ({ docs: [{ id: 'prod-1', data: () => ({ nombre: 'Uno', variantes: [{ id: 'v', stock: 1 }] }) }] }),
  writeBatch: () => ({
    set: (...a: unknown[]) => ops.push(['set', ...a]),
    delete: (...a: unknown[]) => ops.push(['delete', ...a]),
    commit: async () => undefined
  })
}));

describe('catálogo público', () => {
  it('copia solo los campos públicos, como la página', () => {
    expect(productoPublico({ id: 'a', nombre: 'Cadena', codigo: 'C1', costo: 9, fechaAlta: 'x', stock: 4, disponible: true, variantes: [{ id: 'v', stock: 4, colorOro: 'Blanco', fotoId: 'f1' }] }))
      .toEqual({ nombre: 'Cadena', codigo: 'C1', disponible: true, colorOro: 'Blanco', variantes: [{ id: 'v', stock: 1, fotoId: 'f1' }] });
    expect(productoPublico({ id: 'b', nombre: 'Sin', variantes: [] })).toBeNull();
    // Sin variantes: usa stock/colorOro del producto.
    expect(productoPublico({ id: 'c', nombre: 'Viejo', stock: 2, colorOro: 'Rosa' })).toEqual({ nombre: 'Viejo', colorOro: 'Rosa', variantes: [{ id: 'unica', stock: 1 }] });
  });

  it('ordena de la más vieja (1) a la más nueva y reparte por partes', () => {
    const productos = new Map<string, Record<string, unknown>>([
      ['prod-1800000000000', { nombre: 'Nueva', variantes: [{ id: 'v', stock: 1 }] }],
      ['prod-1700000000000', { nombre: 'Vieja', variantes: [{ id: 'v', stock: 1 }] }],
      ['prod-agotada', { nombre: 'Agotada', variantes: [{ id: 'v', stock: 0 }] }]
    ]);
    const r = armarCatalogoPublico(productos);
    expect(r.total).toBe(2);
    expect(r.partes).toBe(1);
    expect(r.porParte[0]['prod-1700000000000']).toMatchObject({ orden: 1 });
    expect(r.porParte[0]['prod-1800000000000']).toMatchObject({ orden: 2 });
    expect(marcaAltaProducto({ id: 'x', fechaAlta: '2026-01-02T00:00:00Z' })).toBe(Date.parse('2026-01-02T00:00:00Z'));
  });

  it('sin catálogo público no lo crea, salvo con el botón', async () => {
    meta = null;
    ops.length = 0;
    expect(await regenerarCatalogoPublico({} as never)).toEqual({ ok: true, omitido: true });
    expect(ops).toHaveLength(0);
    const r = await regenerarCatalogoPublico({} as never, { crear: true, ahora: () => new Date('2026-12-21T10:00:00Z') });
    expect(r).toMatchObject({ ok: true, total: 1, partes: 1 });
    expect(ops[0]).toEqual(['set', { path: 'catalogoPublico/p0' }, { productos: { 'prod-1': { nombre: 'Uno', variantes: [{ id: 'v', stock: 1 }], orden: 1 } } }]);
    expect(ops.at(-1)).toEqual(['set', { path: 'catalogoMeta/publico' }, { partes: 1, total: 1, generadoEn: '2026-12-21T10:00:00.000Z' }]);
  });

  it('borra las partes que sobran de una versión más grande', async () => {
    meta = { partes: 3 };
    ops.length = 0;
    await regenerarCatalogoPublico({} as never);
    expect(ops.filter(o => o[0] === 'delete').map(o => o[1])).toEqual([{ path: 'catalogoPublico/p1' }, { path: 'catalogoPublico/p2' }]);
    expect(parteResumen('prod-1', 1)).toBe('p0');
  });
});
