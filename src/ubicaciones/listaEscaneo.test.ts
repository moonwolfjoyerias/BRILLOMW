// Lista de escaneo en "Agregar a {espacio}". Datos inventados "claude_prueba".
import { describe, expect, it } from 'vitest';
import { normalizarProducto } from '../pagina/producto';
import { escanearParaAgregar } from './escanear';
import {
  agregarALista, avisoSinUbicar, cambiarCantidad, elegirVarianteRenglon, guardarLista, guardarListaLocal, leerListaLocal, problemaLista,
  quitarRenglon, textoTotales, totalesLista, type RenglonLista
} from './listaEscaneo';

const base = { categoria: 'Anillos', material: 'oro-laminado', precioEtiqueta: 650, descuento: 40, mostrarEnCatalogo: true, claude_prueba: true };
const productos = [
  normalizarProducto('claude_prueba_cadena', { ...base, nombre: 'Cadena Demo', codigo: 'MWCAD01', variantes: [{ id: 'u', stock: 4 }] }),
  normalizarProducto('claude_prueba_aretes', { ...base, nombre: 'Aretes Demo', codigo: 'MWARE01', variantes: [{ id: 'blanca', color: 'Blanca', stock: 2, codigo: 'MWARE01-BL' }, { id: 'roja', color: 'Roja', stock: 3, codigo: 'MWARE01-RO' }] }),
  normalizarProducto('claude_prueba_dije', { ...base, nombre: 'Dije Demo', codigo: 'MWDIJ01', variantes: [{ id: 'u', stock: 1 }] })
];
/** Lo que hace la pantalla al escanear: buscar el código y agregarlo a la lista. */
function escanear(lista: RenglonLista[], codigo: string) {
  const r = escanearParaAgregar(productos, codigo, null);
  if (r.tipo === 'no_encontrado') return { lista, sumado: false, encontrado: false };
  return { ...agregarALista(lista, { productoId: r.producto.id, varianteId: r.varianteId, nombre: r.producto.nombre }), encontrado: true };
}

describe('lista de escaneo', () => {
  it('3 productos distintos: 3 renglones, el más reciente arriba', () => {
    let l: RenglonLista[] = [];
    for (const c of ['MWCAD01', 'MWARE01-RO', 'MWDIJ01']) l = escanear(l, c).lista;
    expect(l.map(r => r.nombre)).toEqual(['Dije Demo', 'Aretes Demo', 'Cadena Demo']);
    expect(textoTotales(totalesLista(l))).toBe('Piezas: 3 · Productos: 3');
  });
  it('repetir el mismo producto y variante suma 1 a su renglón y lo sube', () => {
    let l: RenglonLista[] = [];
    for (const c of ['MWCAD01', 'MWARE01-RO', 'MWDIJ01']) l = escanear(l, c).lista;
    const r = escanear(l, 'MWCAD01');
    expect(r.sumado).toBe(true);
    expect(r.lista).toHaveLength(3);
    expect(r.lista[0]).toMatchObject({ nombre: 'Cadena Demo', cantidad: 2 });
    expect(textoTotales(totalesLista(r.lista))).toBe('Piezas: 4 · Productos: 3');
    // Otra variante del mismo producto: renglón aparte.
    const otra = escanear(r.lista, 'MWARE01-BL').lista;
    expect(otra).toHaveLength(4);
    expect(textoTotales(totalesLista(otra))).toBe('Piezas: 5 · Productos: 3');
  });
  it('código del producto con varias variantes: el renglón pide la variante; al elegirla se junta si ya estaba', () => {
    let l = escanear([], 'MWARE01-RO').lista;
    l = escanear(l, 'MWARE01').lista;
    expect(l[0]).toMatchObject({ productoId: 'claude_prueba_aretes', varianteId: '' });
    expect(problemaLista(l)).toMatch(/Elige la variante/);
    l = escanear(l, 'MWARE01').lista; // suma al pendiente
    expect(l[0].cantidad).toBe(2);
    const junta = elegirVarianteRenglon(l, l[0].clave, 'roja');
    expect(junta).toHaveLength(1);
    expect(junta[0]).toMatchObject({ varianteId: 'roja', cantidad: 3 });
    expect(problemaLista(junta)).toBeNull();
    const aparte = elegirVarianteRenglon(l, l[0].clave, 'blanca');
    expect(aparte.map(r => [r.varianteId, r.cantidad])).toEqual([['blanca', 2], ['roja', 1]]);
  });
  it('− y + (mínimo 1) y quitar', () => {
    let l = escanear([], 'MWCAD01').lista;
    const k = l[0].clave;
    l = cambiarCantidad(l, k, +1); l = cambiarCantidad(l, k, +1);
    expect(l[0].cantidad).toBe(3);
    l = cambiarCantidad(cambiarCantidad(cambiarCantidad(cambiarCantidad(l, k, -1), k, -1), k, -1), k, -1);
    expect(l[0].cantidad).toBe(1);
    expect(quitarRenglon(l, k)).toEqual([]);
  });
  it('avisa "Hay N sin ubicar" si pide más; no si son piezas nuevas que llegaron', () => {
    let l = escanear([], 'MWARE01-RO').lista;
    l = cambiarCantidad(l, l[0].clave, +2); // 3
    expect(avisoSinUbicar(l, l[0].clave, 3, false)).toBeNull();
    l = cambiarCantidad(l, l[0].clave, +1); // 4
    expect(avisoSinUbicar(l, l[0].clave, 3, false)).toBe('Hay 3 sin ubicar');
    expect(avisoSinUbicar(l, l[0].clave, 3, true)).toBeNull();
    expect(avisoSinUbicar(l, l[0].clave, null, false)).toBeNull();
  });
});

describe('guardar todo', () => {
  it('guardado parcial: los guardados salen, los que fallan se quedan con su error (y su entrada no se repite)', async () => {
    let l: RenglonLista[] = [];
    for (const c of ['MWCAD01', 'MWARE01-RO', 'MWDIJ01']) l = escanear(l, c).lista;
    const llamadas: string[] = [];
    const r = await guardarLista(l, async x => {
      llamadas.push(x.nombre);
      return x.nombre === 'Aretes Demo' ? { error: 'Solo hay 3 sin ubicar.', entradaHecha: true } : { error: null };
    });
    expect(llamadas).toEqual(['Dije Demo', 'Aretes Demo', 'Cadena Demo']);
    expect(r.guardados.map(x => x.nombre)).toEqual(['Dije Demo', 'Cadena Demo']);
    expect(r.fallidos).toEqual([{ renglon: expect.objectContaining({ nombre: 'Aretes Demo', entradaHecha: true }), error: 'Solo hay 3 sin ubicar.' }]);
    expect(r.restantes.map(x => x.nombre)).toEqual(['Aretes Demo']);
  });
  it('si guardarUno truena, ese renglón cuenta como fallido y sigue con los demás', async () => {
    const l = escanear(escanear([], 'MWCAD01').lista, 'MWDIJ01').lista;
    const r = await guardarLista(l, async x => { if (x.nombre === 'Dije Demo') throw new Error('Sin conexión'); return { error: null }; });
    expect(r.fallidos[0].error).toBe('Sin conexión');
    expect(r.guardados).toHaveLength(1);
  });
});

describe('la lista se queda en el aparato', () => {
  const almacen = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); }, removeItem: (k: string) => { m.delete(k); }, m }; };
  it('se recupera al volver a abrir el espacio, y se borra al guardar o descartar', () => {
    const a = almacen();
    let l: RenglonLista[] = [];
    for (const c of ['MWCAD01', 'MWCAD01', 'MWARE01']) l = escanear(l, c).lista;
    guardarListaLocal('esp-claude-1', l, a);
    const recuperada = leerListaLocal('esp-claude-1', a);
    expect(recuperada).toEqual(l);
    expect(totalesLista(recuperada).piezas).toBe(3);
    expect(leerListaLocal('esp-otro', a)).toEqual([]);
    guardarListaLocal('esp-claude-1', [], a);
    expect(leerListaLocal('esp-claude-1', a)).toEqual([]);
  });
  it('datos dañados o sin almacenamiento: lista vacía, sin tronar', () => {
    const a = almacen();
    a.setItem('brillo.vitrinaLista.esp-x', '{no es json');
    expect(leerListaLocal('esp-x', a)).toEqual([]);
    expect(leerListaLocal('esp-x', null)).toEqual([]);
    expect(() => guardarListaLocal('esp-x', [], null)).not.toThrow();
  });
});
