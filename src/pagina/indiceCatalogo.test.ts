import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as F from './firestoreFalsa';

vi.mock('../datos/firestore', () => import('./firestoreFalsa'));
vi.mock('../firebase', () => ({ db: {} }));

const { compararIndice, revisarIndiceCatalogo } = await import('./revisarIndice');
const { parteResumen, productoLigero } = await import('./resumenCatalogo');
const { buscarFotosPorRecuperar, claveCodigo, gruposDuplicados, motivoNoEliminar, recuperarFotos, resolverDuplicado, COL_RESPALDOS } = await import('./duplicados');
const { aplicarMachote } = await import('../importar/aplicar');
const { limpiarCodigo, normalCodigo, quitarPrefijoAim } = await import('./codigoProducto');
const { buscarPorCodigo, normalizarProducto } = await import('./producto');

const PARTES = 3;
const prod = (id: string, extra: Record<string, unknown> = {}) => ({
  id, nombre: id, codigo: `C-${id}`, precioEtiqueta: 100, descuento: 60, material: 'oro-laminado', categoria: 'Anillos',
  variantes: [{ id: 'v1', color: '', talla: '', stock: 2, fotoId: null }], ultimaAccion: { tipo: 'Agregado', empleado: 'Ana', fecha: '2026-12-01T00:00:00.000Z' }, ...extra
});
const PERFIL = { uid: 'u', usuario: 'admin', nombre: 'Admin', rol: 'admin' } as never;

/** Productos y su índice; `fuera` no se indexa, `viejo` queda con otro precio. */
function sembrar({ fuera = [] as string[], viejo = [] as string[], fantasmas = [] as string[] } = {}) {
  F.reiniciar();
  F.datos.set('catalogoMeta/resumen', { partes: PARTES, generadoEn: '2026-12-09T01:20:00.000Z' });
  const ids = ['prod-1', 'prod-2', 'prod-3', 'prod-1796757067769', 'prod-1796764295574'];
  const partes: Record<string, Record<string, unknown>> = {};
  for (const id of ids) {
    const p = prod(id);
    F.datos.set(`productos/${id}`, p);
    if (fuera.includes(id)) continue;
    const ligero = productoLigero(viejo.includes(id) ? { ...p, precioEtiqueta: 1 } : p);
    const parte = parteResumen(id, PARTES);
    partes[parte] = { ...(partes[parte] ?? {}), [id]: ligero };
  }
  for (const id of fantasmas) { const parte = parteResumen(id, PARTES); partes[parte] = { ...(partes[parte] ?? {}), [id]: { id, nombre: 'Fantasma' } }; }
  Object.entries(partes).forEach(([parte, productos]) => F.datos.set(`catalogoResumen/${parte}`, { productos }));
}
const enIndice = (id: string) => (F.datos.get(`catalogoResumen/${parteResumen(id, PARTES)}`)?.productos as Record<string, unknown> | undefined)?.[id];

beforeEach(() => F.reiniciar());

describe('índice del catálogo contra productos', () => {
  it('encuentra faltantes, fantasmas y desactualizados', () => {
    const productos = new Map([['a', prod('a')], ['b', prod('b')], ['c', prod('c')]]);
    const indice = new Map<string, Record<string, unknown>>();
    const poner = (id: string, v: unknown) => { const pt = parteResumen(id, PARTES); indice.set(pt, { ...(indice.get(pt) ?? {}), [id]: v }); };
    poner('a', productoLigero(prod('a')));          // igual
    poner('b', productoLigero({ ...prod('b'), precioEtiqueta: 5 })); // desactualizado
    poner('fantasma', { id: 'fantasma' });           // ya no existe
    // 'c' falta
    const r = compararIndice(productos, indice, PARTES);
    expect([r.agregados, r.quitados, r.corregidos]).toEqual([1, 1, 1]);
    expect(r.cambios.map(c => `${c.tipo}:${c.id}`).sort()).toEqual(['agregar:c', 'corregir:b', 'quitar:fantasma']);
  });

  it('la revisión completa recupera los productos que no estaban y mueve generadoEn a la hora en que empezó', async () => {
    sembrar({ fuera: ['prod-1796757067769', 'prod-1796764295574'], viejo: ['prod-2'], fantasmas: ['prod-borrado'] });
    const r = await revisarIndiceCatalogo({} as never, { ahora: () => new Date('2026-12-09T15:00:00.000Z') });
    if (!r.ok) throw new Error(r.error);
    expect([r.agregados, r.quitados, r.corregidos]).toEqual([2, 1, 1]);
    expect(enIndice('prod-1796757067769')).toMatchObject({ nombre: 'prod-1796757067769' });
    expect(enIndice('prod-borrado')).toBeUndefined();
    expect(enIndice('prod-2')).toMatchObject({ precioEtiqueta: 100 });
    expect(F.datos.get('catalogoMeta/resumen')).toEqual({ partes: PARTES, generadoEn: '2026-12-09T15:00:00.000Z' });
  });

  it('si un lote falla, se detiene, avisa y NO mueve generadoEn', async () => {
    sembrar({ fuera: ['prod-1', 'prod-2', 'prod-3'] });
    F.control.fallarEnCommit = 2;
    const r = await revisarIndiceCatalogo({} as never, { tamanoLote: 1 });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error).toMatch(/Se detuvo la revisión del índice después de 1 de 3/);
    expect(F.datos.get('catalogoMeta/resumen')!.generadoEn).toBe('2026-12-09T01:20:00.000Z');
  });

  it('la carga masiva ya no toca generadoEn', async () => {
    sembrar();
    F.datos.set('catalogoMeta/resumen', { partes: PARTES, generadoEn: '2026-12-01T00:00:00.000Z' });
    const p = normalizarProducto('prod-1', prod('prod-1'));
    const r = await aplicarMachote({} as never, [{ tipo: 'actualizar', p: { codigo: p.codigo, nombre: '', nombreNoem: '', descripcion: '', material: '', categoria: '', colorOro: '', precio: 120, descuento: null, mostrar: null, variantes: [], renglon: 2 }, producto: p, variantes: p.variantes, cambios: ['precio'] }], PERFIL, 'PC');
    expect(r.ok).toBe(true);
    expect(F.datos.get('catalogoMeta/resumen')!.generadoEn).toBe('2026-12-01T00:00:00.000Z');
    expect(F.control.escrituras).not.toContain('catalogoMeta/resumen');
  });
});

describe('prefijo del lector ("]C1")', () => {
  it('se quita al limpiar, comparar y buscar', () => {
    expect(limpiarCodigo(']C1EXY22-10T62')).toBe('EXY22-10T62');
    expect(limpiarCodigo('  ]Q1 anix 1 ')).toBe('ANIX1');
    expect(quitarPrefijoAim('EXY22]C1')).toBe('EXY22]C1'); // solo al inicio
    expect(normalCodigo(']C1EXY22-10T62')).toBe(normalCodigo('exy22-10t62'));
    const productos = [normalizarProducto('a', prod('a', { codigo: ']C1EXY22-10T62' })), normalizarProducto('b', prod('b', { codigo: 'OTRO' }))];
    expect(buscarPorCodigo(productos, 'EXY22-10T62')?.producto.id).toBe('a');
    expect(buscarPorCodigo(productos, ']C1OTRO')?.producto.id).toBe('b');
  });
});

describe('productos duplicados', () => {
  it('agrupa por código normalizado e ignora los vacíos', () => {
    const g = gruposDuplicados([
      { id: '1', codigo: 'EXMANTADOBLE' }, { id: '2', codigo: 'exmantadoble ' }, { id: '3', codigo: ']C1EXY22-10T62' },
      { id: '4', codigo: 'EXY22-10T62' }, { id: '5', codigo: '' }, { id: '6', codigo: '' }, { id: '7', codigo: 'UNICO' }
    ]);
    expect(g.map(x => [x.clave, x.productos.map(p => p.id)])).toEqual([['EXMANTADOBLE', ['1', '2']], ['EXY22-10T62', ['3', '4']]]);
    expect(claveCodigo(' ]C1 abc ')).toBe('ABC');
  });

  it('no elimina un duplicado que tiene ventas (ni respalda ni toca nada)', async () => {
    sembrar();
    F.datos.set('productos/dup', prod('dup', { codigo: 'C-prod-1' }));
    F.datos.set('brilloMovimientosStock/m1', { productoId: 'dup', tipo: 'venta', cantidad: -1 });
    const err = await resolverDuplicado({} as never, { quedaId: 'prod-1', saleId: 'dup', existencia: {}, limpiarCodigo: false }, PERFIL, 'PC');
    expect(err).toMatch(/tiene 1 venta\. Conviene quedarse con ese/);
    expect(F.datos.has('productos/dup')).toBe(true);
    expect([...F.datos.keys()].some(k => k.startsWith(COL_RESPALDOS))).toBe(false);
    expect(motivoNoEliminar('X', { ventas: 0, apartados: 2, movimientos: 0 })).toMatch(/2 apartados/);
    expect(motivoNoEliminar('X', { ventas: 0, apartados: 0, movimientos: 5 })).toBeNull();
  });

  it('sin ventas: respalda, ajusta la existencia del que se queda (con movimiento) y elimina el otro', async () => {
    sembrar();
    F.datos.set('productos/dup', prod('dup', { codigo: ']C1C-prod-1' }));
    F.datos.set('ventanasApartado/v1', { estado: 'activa', apartados: [] });
    const err = await resolverDuplicado({} as never, { quedaId: 'prod-1', saleId: 'dup', existencia: { v1: 5 }, limpiarCodigo: false }, PERFIL, 'PC');
    expect(err).toBeNull();
    expect(F.datos.has('productos/dup')).toBe(false);
    expect([...F.datos.keys()].filter(k => k.startsWith(COL_RESPALDOS))).toHaveLength(1); // sin fotos: solo el del producto
    expect((F.datos.get('productos/prod-1')!.variantes as { stock: number }[])[0].stock).toBe(5);
    const movs = [...F.datos.entries()].filter(([k]) => k.startsWith('brilloMovimientosStock/')).map(([, v]) => v);
    expect(movs).toEqual([expect.objectContaining({ productoId: 'prod-1', tipo: 'ajuste', antes: 2, despues: 5, cantidad: 3 })]);
  });

  describe('fotos del que se elimina', () => {
    const FOTOS = [{ id: 'f1', src: 'data:image/jpeg;base64,AAA' }, { id: 'f2', src: 'data:image/jpeg;base64,BBB' }];
    const conDuplicadoConFotos = (galeria = FOTOS) => {
      sembrar();
      F.datos.set('productos/prod-1', prod('prod-1', { fotosIds: [] }));
      F.datos.set('productos/dup', prod('dup', { codigo: 'C-prod-1', fotosIds: galeria.map(f => f.id) }));
      F.datos.set('productosFotos/dup', { galeria });
      F.datos.set('productosMiniaturas/dup', { src: 'mini-dup' });
    };
    const resolver = () => resolverDuplicado({} as never, { quedaId: 'prod-1', saleId: 'dup', existencia: { v1: 2 }, limpiarCodigo: false }, PERFIL, 'PC');
    const auditoria = () => [...F.datos.entries()].filter(([k]) => k.startsWith('auditoria/')).map(([, v]) => String(v.descripcion));

    it('el que se queda no tiene fotos: recibe las del que se elimina (índice, miniatura, fotosIds y resumen)', async () => {
      conDuplicadoConFotos();
      expect(await resolver()).toBeNull();
      expect(F.datos.has('productos/dup')).toBe(false);
      expect(F.datos.get('productos/prod-1')).toMatchObject({ fotosIds: ['f1', 'f2'], galeria: [], imagen: '' });
      expect(F.datos.get('productosFotos/prod-1')).toEqual({ galeria: FOTOS });
      expect(F.datos.get('productosMiniaturas/prod-1')).toEqual({ src: 'mini-dup' });
      expect(enIndice('prod-1')).toMatchObject({ fotosIds: ['f1', 'f2'] });
      expect(auditoria().some(d => /Fotos de duplicado: prod-1 .* recibe 2 fotos de dup/.test(d))).toBe(true);
    });

    it('galería grande: las fotos aparte también pasan', async () => {
      const grandes = ['g1', 'g2', 'g3'].map(id => ({ id, src: 'data:image/jpeg;base64,' + id.repeat(150000) }));
      conDuplicadoConFotos(grandes);
      F.datos.set('productosFotos/dup', { galeria: grandes.slice(0, 1), aparte: true, fotos: ['g1', 'g2', 'g3'] });
      grandes.slice(1).forEach(f => F.datos.set(`productosFotosGaleria/dup__${f.id}`, { productoId: 'dup', fotoId: f.id, src: f.src }));
      expect(await resolver()).toBeNull();
      expect(F.datos.get('productosFotos/prod-1')).toEqual({ galeria: grandes.slice(0, 1), aparte: true, fotos: ['g1', 'g2', 'g3'] });
      expect(F.datos.get('productosFotosGaleria/prod-1__g3')).toMatchObject({ productoId: 'prod-1', src: grandes[2].src });
    });

    it('si el que se queda ya tiene fotos, no se juntan: se quedan las suyas', async () => {
      conDuplicadoConFotos();
      F.datos.set('productos/prod-1', prod('prod-1', { fotosIds: ['x'] }));
      F.datos.set('productosFotos/prod-1', { galeria: [{ id: 'x', src: 'data:x' }] });
      expect(await resolver()).toBeNull();
      expect(F.datos.has('productos/dup')).toBe(false);
      expect(F.datos.get('productos/prod-1')!.fotosIds).toEqual(['x']);
      expect(F.datos.get('productosFotos/prod-1')).toEqual({ galeria: [{ id: 'x', src: 'data:x' }] });
      expect(F.datos.has('productosMiniaturas/prod-1')).toBe(false);
      expect(auditoria().some(d => d.includes('Fotos de duplicado'))).toBe(false);
    });

    it('si no se pueden pasar las fotos, no elimina nada', async () => {
      const grandes = ['g1', 'g2'].map(id => ({ id, src: 'data:image/jpeg;base64,' + id.repeat(200000) }));
      conDuplicadoConFotos(grandes);
      F.control.fallarEnCommit = 1; // la escritura de las fotos aparte
      const err = await resolver();
      expect(err).toMatch(/No se pudieron pasar las fotos al que se queda, así que no se eliminó nada/);
      expect(F.datos.has('productos/dup')).toBe(true);
      expect(F.datos.get('productos/prod-1')!.fotosIds).toEqual([]);
      expect(F.datos.has('productosFotos/prod-1')).toBe(false);
    });

    it('recuperar: encuentra el respaldo cuyo producto que se quedó no tiene fotos, las copia y no borra el respaldo', async () => {
      sembrar();
      F.datos.set('productos/prod-1', prod('prod-1', { fotosIds: [] }));
      F.datos.set('productos/prod-2', prod('prod-2', { fotosIds: ['y'] })); // ya tiene: no sale
      const respaldo = (sale: string, queda: string) => ({ productoId: sale, motivo: `Duplicado de ${queda} (código X)`, por: 'Admin', fecha: '2026-12-10T00:00:00.000Z', fotos: JSON.stringify({ galeria: FOTOS }) });
      F.datos.set(`${COL_RESPALDOS}/dup__1__fotos`, respaldo('dup', 'prod-1'));
      F.datos.set(`${COL_RESPALDOS}/dup__1`, { productoId: 'dup', motivo: 'Duplicado de prod-1', producto: '{}' });
      F.datos.set(`${COL_RESPALDOS}/otro__1__fotos`, respaldo('otro', 'prod-2'));
      F.datos.set(`${COL_RESPALDOS}/borrado__1__fotos`, respaldo('borrado', 'prod-no-existe'));
      F.datos.set('productosMiniaturas/dup', { src: 'mini-dup' });
      const lista = await buscarFotosPorRecuperar({} as never);
      expect(lista).toEqual([{ respaldoId: 'dup__1__fotos', quedaId: 'prod-1', saleId: 'dup', nombre: 'prod-1', codigo: 'C-prod-1', fotos: 2 }]);
      expect(await recuperarFotos({} as never, lista[0], PERFIL, 'PC')).toBeNull();
      expect(F.datos.get('productos/prod-1')!.fotosIds).toEqual(['f1', 'f2']);
      expect(F.datos.get('productosFotos/prod-1')).toEqual({ galeria: FOTOS });
      expect(F.datos.get('productosMiniaturas/prod-1')).toEqual({ src: 'mini-dup' });
      expect(auditoria().some(d => d.startsWith('Fotos recuperadas de duplicado: prod-1'))).toBe(true);
      expect(F.datos.has(`${COL_RESPALDOS}/dup__1__fotos`)).toBe(true);
      expect(await buscarFotosPorRecuperar({} as never)).toEqual([]);
    });
  });
});
