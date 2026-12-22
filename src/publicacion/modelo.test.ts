import { describe, expect, it } from 'vitest';
import { normalizarProducto } from '../pagina/producto';
import { elegible, motivoNoElegible, publicadasRecientes, textoBitacora, textoHace, textoPublicacion, varianteParaPublicar, type Publicacion } from './modelo';

const prod = (id: string, d: Record<string, unknown> = {}) =>
  normalizarProducto(id, { nombre: 'Pieza ' + id, colorOro: 'Dorado', precioEtiqueta: 349, mostrarEnCatalogo: true, fotosIds: ['f1'], variantes: [{ id: 'v1', stock: 2 }], ...d });

describe('texto de cada pieza', () => {
  it('lleva el link correcto de cada pieza (y no repite el precio)', () => {
    const a = prod('prod-1700000000001', { nombre: 'Anillo Luna' });
    const b = prod('prod-1700000000002', { nombre: 'Arracadas Sol', colorOro: 'Rosa' });
    expect(textoPublicacion(a, varianteParaPublicar(a))).toBe('✨ Anillo Luna\nDorado\n💜 Apártala aquí 👉 mwjoyeriayaccesorios.com/apartar?p=prod-1700000000001');
    expect(textoPublicacion(b, varianteParaPublicar(b))).toContain('mwjoyeriayaccesorios.com/apartar?p=prod-1700000000002');
    expect(textoPublicacion(a, varianteParaPublicar(a))).not.toMatch(/\$|349/);
  });
  it('color de la variante y talla si tiene; la variante es la primera con existencia', () => {
    const p = prod('p3', { nombre: 'Anillo Promesa', variantes: [{ id: 'v7', talla: '7', color: 'Zirconia blanca', stock: 0 }, { id: 'v8', talla: '8', color: 'Zirconia blanca', stock: 1 }] });
    const v = varianteParaPublicar(p);
    expect(v?.id).toBe('v8');
    expect(textoPublicacion(p, v).split('\n')[1]).toBe('Zirconia blanca · Talla 8');
  });
  it('el link escapa el id', () => {
    expect(textoPublicacion(prod('a b'), null)).toContain('apartar?p=a%20b');
  });
});

describe('qué piezas se pueden elegir', () => {
  it('solo visibles en catálogo, con existencia y con foto', () => {
    expect(elegible(prod('ok'))).toBe(true);
    expect(motivoNoElegible(prod('sinfoto', { fotosIds: [], galeria: [], imagen: '' }))).toBe('Sin foto');
    expect(motivoNoElegible(prod('agotada', { variantes: [{ id: 'v', stock: 0 }] }))).toBe('Sin existencia');
    expect(motivoNoElegible(prod('tienda', { mostrarEnCatalogo: false }))).toBe('Solo tienda');
    expect(motivoNoElegible(prod('servicio', { servicio: true }))).toBe('Sin existencia');
  });
});

describe('para no repetir', () => {
  const ahora = new Date('2026-12-22T18:00:00Z');
  const pubs: Publicacion[] = [
    { id: '1', fecha: '2026-12-21T17:00:00Z', por: 'Staff Demo', piezas: ['a', 'b'] },
    { id: '2', fecha: '2026-12-17T17:00:00Z', por: 'Staff Demo', piezas: ['c', 'a'] },
    { id: '3', fecha: '2026-12-10T17:00:00Z', por: 'Staff Demo', piezas: ['d'] }
  ];
  it('las publicadas hace menos de 7 días salen marcadas (con la fecha más reciente)', () => {
    const r = publicadasRecientes(pubs, ahora);
    expect([...r.keys()].sort()).toEqual(['a', 'b', 'c']);
    expect(r.get('a')).toBe('2026-12-21T17:00:00Z');
    expect(r.has('d')).toBe(false);
    expect(textoHace(r.get('a')!, ahora)).toBe('Publicada ayer');
    expect(textoHace(r.get('c')!, ahora)).toBe('Publicada hace 5 días');
    expect(textoHace('2026-12-22T15:00:00Z', ahora)).toBe('Publicada hoy');
  });
  it('bitácora', () => {
    expect(textoBitacora(5)).toBe('Publicación del día: 5 piezas');
    expect(textoBitacora(1)).toBe('Publicación del día: 1 pieza');
  });
});
