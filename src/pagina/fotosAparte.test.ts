// Fotos SIEMPRE aparte (productosFotos, miniatura y fotosIds), del tamaño
// que sean, y la reparación de los productos que quedaron con las fotos
// dentro. Firestore de mentira: nada sale a Firebase.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as F from './firestoreFalsa';

vi.mock('../datos/firestore', () => import('./firestoreFalsa'));
vi.mock('../firebase', () => ({ db: {} }));

const { crearProducto, editarProducto } = await import('./guardarProducto');
const { borradorDesde, validarBorrador } = await import('./edicion');
const { normalizarProducto } = await import('./producto');
const { parteResumen } = await import('./resumenCatalogo');
const { buscarFotosDentro, fotosDentro, repararFotos } = await import('./repararFotos');
const { guardarFotosVariantes, FOTO_PROPIA, COL_FOTOS_VARIANTES } = await import('./fotosVariante');

const PERFIL = { uid: 'u', usuario: 'enc', nombre: 'Encargada', rol: 'encargado' } as never;
const PARTES = 3;
const FOTO = (id: string) => ({ id, src: `data:image/jpeg;base64,${id}` });
const pieza = (id: string, extra: Record<string, unknown> = {}) => ({
  id, nombre: `Pieza ${id}`, nombreNoem: `NOEM ${id}`, codigo: `C-${id}`, descripcion: 'Anillo', precioEtiqueta: 300, descuento: 60, material: 'plata', categoria: 'Anillos',
  colorOro: '', mostrarEnCatalogo: false, variantes: [{ id: 'v1', color: '', talla: '', stock: 3, fotoId: null }],
  ultimaAccion: { tipo: 'Agregado', empleado: 'Ana', fecha: '2026-12-11T00:00:00.000Z' }, ...extra
});
const enResumen = (id: string) => (F.datos.get(`catalogoResumen/${parteResumen(id, PARTES)}`)?.productos as Record<string, Record<string, unknown>> | undefined)?.[id];
const actividad = () => [...F.datos.entries()].filter(([k]) => k.startsWith('auditoria/')).map(([, v]) => String(v.descripcion));

/** Edita como el formulario: lo que se vio al abrir (`fotosAlAbrir`) y la galería que queda. */
async function editar(id: string, galeria: { id: string; src: string }[], fotosAlAbrir: { id: string; src: string }[], cambio: Record<string, unknown> = {}) {
  const alAbrir = normalizarProducto(id, F.datos.get(`productos/${id}`)!);
  const b = { ...borradorDesde(alAbrir), galeria, ...cambio };
  const r = validarBorrador(b as never, [alAbrir], id, alAbrir.codigo);
  if (!r.ok) throw new Error(r.error);
  return editarProducto({} as never, alAbrir, r.datos, PERFIL, 'PC', fotosAlAbrir);
}

beforeEach(() => {
  F.reiniciar();
  F.datos.set('catalogoMeta/resumen', { partes: PARTES });
});

describe('fotos siempre aparte al guardar', () => {
  it('editar con 1 foto (chica) deja fotosIds, productosFotos y miniatura; nada dentro del producto', async () => {
    F.datos.set('productos/p1', pieza('p1', { fotosIds: [] }));
    expect(await editar('p1', [FOTO('f1')], [])).toBeNull();
    expect(F.datos.get('productos/p1')).toMatchObject({ galeria: [], imagen: '', fotosIds: ['f1'] });
    expect(F.datos.get('productosFotos/p1')).toEqual({ galeria: [FOTO('f1')] });
    expect(F.datos.get('productosMiniaturas/p1')).toEqual({ src: FOTO('f1').src });
    expect(enResumen('p1')).toMatchObject({ fotosIds: ['f1'] });
  });

  it('crear con fotos también las deja aparte; sin fotos queda fotosIds: []', async () => {
    const datos = (codigo: string, galeria: { id: string; src: string }[]) => {
      const r = validarBorrador({ ...borradorDesde(normalizarProducto('x', pieza('x', { codigo }))), galeria } as never, [], undefined, undefined);
      if (!r.ok) throw new Error(r.error);
      return r.datos;
    };
    const con = await crearProducto({} as never, datos('NUEVO-1', [FOTO('a'), FOTO('b')]), PERFIL, 'PC');
    if (!con.ok) throw new Error(con.error);
    expect(F.datos.get(`productos/${con.id}`)).toMatchObject({ galeria: [], imagen: '', fotosIds: ['a', 'b'] });
    expect(F.datos.get(`productosFotos/${con.id}`)).toEqual({ galeria: [FOTO('a'), FOTO('b')] });
    await new Promise(r => setTimeout(r, 2)); // otro id (prod-<milisegundos>)
    const sin = await crearProducto({} as never, datos('NUEVO-2', []), PERFIL, 'PC');
    if (!sin.ok) throw new Error(sin.error);
    expect(F.datos.get(`productos/${sin.id}`)).toMatchObject({ galeria: [], fotosIds: [] });
    expect(F.datos.has(`productosFotos/${sin.id}`)).toBe(false);
  });

  it('quitar todas las fotos deja fotosIds: [] y borra productosFotos, la miniatura y las fotos aparte', async () => {
    F.datos.set('productos/p1', pieza('p1', { fotosIds: ['f1', 'f2'], galeria: [], imagen: '' }));
    F.datos.set('productosFotos/p1', { galeria: [FOTO('f1')], aparte: true, fotos: ['f1', 'f2'] });
    F.datos.set('productosFotosGaleria/p1__f2', { productoId: 'p1', fotoId: 'f2', src: FOTO('f2').src });
    F.datos.set('productosMiniaturas/p1', { src: 'mini' });
    expect(await editar('p1', [], [FOTO('f1'), FOTO('f2')])).toBeNull();
    expect(F.datos.get('productos/p1')).toMatchObject({ galeria: [], imagen: '', fotosIds: [] });
    expect(['productosFotos/p1', 'productosMiniaturas/p1', 'productosFotosGaleria/p1__f2'].filter(k => F.datos.has(k))).toEqual([]);
    expect(enResumen('p1')).toMatchObject({ fotosIds: [] });
    expect(actividad()).toEqual([expect.stringContaining('fotos')]);
  });

  it('si las fotos no se pudieron cargar (galería vacía al abrir), editar otra cosa no las borra', async () => {
    F.datos.set('productos/p1', pieza('p1', { fotosIds: ['f1'] }));
    F.datos.set('productosFotos/p1', { galeria: [FOTO('f1')] });
    F.datos.set('productosMiniaturas/p1', { src: 'mini' });
    expect(await editar('p1', [], [], { precioEtiqueta: '320' })).toBeNull();
    expect(F.datos.get('productos/p1')).toMatchObject({ precioEtiqueta: 320, fotosIds: ['f1'] });
    expect(F.datos.get('productosFotos/p1')).toEqual({ galeria: [FOTO('f1')] });
    expect(F.datos.has('productosMiniaturas/p1')).toBe(true);
  });

  it('las fotos propias de variante siguen en productosFotosVariantes y la variante las sigue usando', async () => {
    F.datos.set('productos/p1', pieza('p1', { fotosIds: [], variantes: [{ id: 'v1', color: 'Rojo', talla: '', stock: 1, fotoId: null }, { id: 'v2', color: 'Azul', talla: '', stock: 1, fotoId: null }] }));
    const alAbrir = normalizarProducto('p1', F.datos.get('productos/p1')!);
    const b = borradorDesde(alAbrir);
    b.galeria = [FOTO('f1')];
    b.variantes = b.variantes.map(v => (v.id === 'v1' ? { ...v, fotoId: FOTO_PROPIA } : { ...v, fotoId: 'f1' }));
    const r = validarBorrador(b, [alAbrir], 'p1', alAbrir.codigo);
    if (!r.ok) throw new Error(r.error);
    expect(await editarProducto({} as never, alAbrir, r.datos, PERFIL, 'PC', [])).toBeNull();
    expect(await guardarFotosVariantes({} as never, 'p1', { v1: 'data:propia' })).toBeNull();
    const vs = F.datos.get('productos/p1')!.variantes as { id: string; fotoId: string }[];
    expect(vs.map(v => [v.id, v.fotoId])).toEqual([['v1', FOTO_PROPIA], ['v2', 'f1']]);
    expect(F.datos.get(`${COL_FOTOS_VARIANTES}/p1__v1`)).toMatchObject({ src: 'data:propia' });
    expect(F.datos.get('productos/p1')!.fotosIds).toEqual(['f1']);
  });
});

describe('reparar fotos que no se ven', () => {
  it('encuentra los que tienen fotos dentro y sin fotosIds; no los que ya están bien', async () => {
    F.datos.set('productos/roto', pieza('roto', { galeria: [FOTO('a'), FOTO('b')], imagen: FOTO('a').src }));
    F.datos.set('productos/bien', pieza('bien', { fotosIds: ['x'], galeria: [] }));
    F.datos.set('productos/sin', pieza('sin', { fotosIds: [] }));
    expect(await buscarFotosDentro({} as never)).toEqual([{ id: 'roto', nombre: 'Pieza roto', codigo: 'C-roto', fotos: 2 }]);
    expect(fotosDentro({ fotosIds: ['x'], galeria: [FOTO('z')] })).toEqual([]);
  });

  it('mueve las fotos aparte y no cambia ningún otro campo; el que ya estaba bien no se toca', async () => {
    const roto: Record<string, unknown> = pieza('roto', { galeria: [FOTO('a'), FOTO('b')], imagen: FOTO('a').src, mostrarEnCatalogo: true });
    const bien = pieza('bien', { fotosIds: ['x'], galeria: [] });
    F.datos.set('productos/roto', roto);
    F.datos.set('productos/bien', bien);
    F.datos.set('productosFotos/bien', { galeria: [FOTO('x')] });
    const avance: string[] = [];
    const r = await repararFotos({} as never, [{ id: 'roto', nombre: 'Pieza roto', codigo: 'C-roto', fotos: 2 }, { id: 'bien', nombre: 'Pieza bien', codigo: 'C-bien', fotos: 1 }], PERFIL, 'PC',
      { tamanoLote: 1, alAvanzar: a => avance.push(`${a.hechos}/${a.total}`) });
    expect(r).toEqual({ movidos: ['roto'], yaEstaban: ['bien'], fallidos: [] });
    expect(avance).toEqual(['1/2', '2/2']);
    const { galeria: _g, imagen: _i, fotosIds, ...resto } = F.datos.get('productos/roto')!;
    const { galeria: _g0, imagen: _i0, ...restoAntes } = roto;
    expect([_g, _i, fotosIds]).toEqual([[], '', ['a', 'b']]);
    expect(resto).toEqual(restoAntes); // precio, existencias, mostrarEnCatalogo, ultimaAccion… igual
    expect(F.datos.get('productosFotos/roto')).toEqual({ galeria: [FOTO('a'), FOTO('b')] });
    expect(F.datos.get('productosMiniaturas/roto')).toEqual({ src: FOTO('a').src });
    expect(enResumen('roto')).toMatchObject({ fotosIds: ['a', 'b'], precioEtiqueta: 300 });
    expect(F.datos.get('productos/bien')).toEqual(bien);
    expect(F.datos.get('productosFotos/bien')).toEqual({ galeria: [FOTO('x')] });
    expect(actividad()).toEqual([expect.stringMatching(/^Fotos movidas aparte: Pieza roto \(C-roto\), 2 fotos/)]);
  });

  it('si uno falla sigue con los demás y dice cuál falló', async () => {
    F.datos.set('productos/a', pieza('a', { galeria: [FOTO('a1')] }));
    F.datos.set('productos/b', pieza('b', { galeria: [FOTO('b1')] }));
    const r = await repararFotos({} as never, [
      { id: 'borrado', nombre: 'Ya no existe', codigo: 'X', fotos: 1 },
      { id: 'a', nombre: 'Pieza a', codigo: 'C-a', fotos: 1 },
      { id: 'b', nombre: 'Pieza b', codigo: 'C-b', fotos: 1 }
    ], PERFIL, 'PC', { tamanoLote: 2 });
    expect(r.movidos.sort()).toEqual(['a', 'b']);
    expect(r.fallidos).toEqual([{ id: 'borrado', nombre: 'Ya no existe', error: 'El producto ya no existe.' }]);
  });
});
