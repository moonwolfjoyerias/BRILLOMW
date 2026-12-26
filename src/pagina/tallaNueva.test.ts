// "Otra talla o medida": id provisional, talla que ya existe y lista de Vitrinas. Datos inventados.
import { describe, expect, it } from 'vitest';
import { destinoTalla, esTallaNueva, idTallaNueva, limpiarTallaLibre, variantesConTallaNueva } from './tallaNueva';
import { agregarALista, elegirVarianteRenglon } from '../ubicaciones/listaEscaneo';
import type { Producto } from './producto';

const anillo = { codigo: 'ANIX900000001XP', variantes: [{ id: 't7', color: '', talla: '7', stock: 1, fotoId: null, codigo: '' }] } as never as Producto;

describe('talla por revisar', () => {
  it('el mismo texto da el mismo id provisional', () => {
    expect(idTallaNueva('8')).toBe('nueva__8');
    expect(idTallaNueva('Talla 8,0')).toBe('nueva__8');
    expect(idTallaNueva(' 45  CM ')).toBe('nueva__45-cm');
    expect(idTallaNueva('Única grande')).toBe('nueva__unica-grande');
    expect(esTallaNueva('nueva__8')).toBe(true);
    expect(esTallaNueva('t7')).toBe(false);
    expect(limpiarTallaLibre('x'.repeat(40))).toHaveLength(20);
  });
  it('si la talla escrita ya existe se cuenta en esa variante; si no, en la provisional', () => {
    expect(destinoTalla(anillo, '7.0')).toEqual({ varianteId: 't7', nueva: false, talla: '7' });
    expect(destinoTalla(anillo, '8')).toEqual({ varianteId: 'nueva__8', nueva: true, talla: '8' });
    expect(destinoTalla(anillo, '   ')).toBeNull();
  });
  it('crear la talla agrega la variante con lo contado; si ya existe, no', () => {
    expect(variantesConTallaNueva(anillo, [{ id: 't7', talla: '7', stock: 1 }], '8', 2, 'v-nueva', 'ANIX900000001#8XP')).toEqual([{ id: 't7', talla: '7', stock: 1 }, { id: 'v-nueva', color: '', talla: '8', stock: 2, fotoId: null, codigo: 'ANIX900000001#8XP' }]);
    expect(variantesConTallaNueva(anillo, [], '7', 1, 'x')).toEqual({ error: expect.stringMatching(/ya tiene la talla 7/) });
  });
  it('Vitrinas: la misma talla nueva suma al mismo renglón; elegir otra talla en un renglón', () => {
    let l = agregarALista([], { productoId: 'p', varianteId: 'nueva__8', nombre: 'Anillo', talla: '8' }).lista;
    l = agregarALista(l, { productoId: 'p', varianteId: 'nueva__8', nombre: 'Anillo', talla: '8' }).lista;
    expect(l.map(r => [r.varianteId, r.talla, r.cantidad])).toEqual([['nueva__8', '8', 2]]);
    l = agregarALista(l, { productoId: 'p', varianteId: '', nombre: 'Anillo' }).lista;
    l = elegirVarianteRenglon(l, l[0].clave, 'nueva__45-cm', '45 cm');
    expect(l[0]).toMatchObject({ varianteId: 'nueva__45-cm', talla: '45 cm' });
    l = elegirVarianteRenglon(l, l[0].clave, 't7');
    expect(l[0].talla).toBeUndefined();
  });
});
