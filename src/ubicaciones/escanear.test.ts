// Escanear en Vitrinas: qué pieza y variante quedan elegidas. Datos inventados "claude_prueba".
import { describe, expect, it } from 'vitest';
import { normalizarProducto } from '../pagina/producto';
import { TEXTO_NO_ENCONTRE, escanearParaAgregar, sumarUna } from './escanear';

const base = { categoria: 'Anillos', material: 'oro-laminado', precioEtiqueta: 650, descuento: 40, mostrarEnCatalogo: true, claude_prueba: true };
const productos = [
  normalizarProducto('claude_prueba_cadena', { ...base, nombre: 'Cadena Demo', codigo: 'MWCAD01', variantes: [{ id: 'u', stock: 4 }] }),
  normalizarProducto('claude_prueba_aretes', { ...base, nombre: 'Aretes Demo', codigo: 'MWARE01', variantes: [{ id: 'blanca', color: 'Blanca', stock: 2, codigo: 'MWARE01-BL' }, { id: 'roja', color: 'Roja', stock: 3, codigo: 'MWARE01-RO' }] }),
  normalizarProducto('claude_prueba_anillo', { ...base, nombre: 'Anillo Corona Demo', codigo: 'ANIX009990001XP', codigosExtra: ['ANIX009990001#7XP', 'ANIX009990001#8XP'], variantes: [{ id: 't7', talla: '7', stock: 2 }, { id: 't8', talla: '8', stock: 1 }] }),
  normalizarProducto('claude_prueba_servicio', { ...base, nombre: 'Grabado Demo', codigo: 'MWSERV', servicio: true, variantes: [{ id: 'u', stock: 0 }] })
];

describe('escanear en "Agregar a {espacio}"', () => {
  it('código de producto: lo elige (con una sola variante, también la variante)', () => {
    const r = escanearParaAgregar(productos, 'mwcad01', null);
    expect(r).toMatchObject({ tipo: 'elegida', varianteId: 'u' });
    expect(r.tipo !== 'no_encontrado' && r.producto.id).toBe('claude_prueba_cadena');
    // Producto con varias variantes y código del producto: hay que elegir la variante.
    expect(escanearParaAgregar(productos, 'MWARE01', null)).toMatchObject({ tipo: 'elegida', varianteId: '' });
  });
  it('código de variante: elige el producto Y su variante sin preguntar', () => {
    const r = escanearParaAgregar(productos, ']C1MWARE01-RO', null); // con prefijo del lector
    expect(r).toMatchObject({ tipo: 'elegida', varianteId: 'roja' });
    expect(r.tipo !== 'no_encontrado' && r.producto.nombre).toBe('Aretes Demo');
  });
  it('código de talla: la variante de esa talla', () => {
    expect(escanearParaAgregar(productos, 'ANIX009990001#8XP', null)).toMatchObject({ tipo: 'elegida', varianteId: 't8' });
  });
  it('no encontrado (ni servicios)', () => {
    expect(escanearParaAgregar(productos, 'NOEXISTE123', null)).toEqual({ tipo: 'no_encontrado' });
    expect(escanearParaAgregar(productos, 'MWSERV', null)).toEqual({ tipo: 'no_encontrado' });
    expect(TEXTO_NO_ENCONTRE).toBe('No encontré ese código');
  });
  it('escanear la misma dos veces suma 1; otra variante u otra pieza cambia la elegida', () => {
    expect(escanearParaAgregar(productos, 'MWARE01-RO', { productoId: 'claude_prueba_aretes', varianteId: 'roja' })).toMatchObject({ tipo: 'sumar', varianteId: 'roja' });
    expect(escanearParaAgregar(productos, 'MWARE01', { productoId: 'claude_prueba_aretes', varianteId: 'roja' })).toMatchObject({ tipo: 'sumar', varianteId: 'roja' });
    expect(escanearParaAgregar(productos, 'MWARE01-BL', { productoId: 'claude_prueba_aretes', varianteId: 'roja' })).toMatchObject({ tipo: 'elegida', varianteId: 'blanca' });
    expect(escanearParaAgregar(productos, 'MWCAD01', { productoId: 'claude_prueba_aretes', varianteId: 'roja' })).toMatchObject({ tipo: 'elegida', varianteId: 'u' });
    expect(sumarUna('1')).toBe('2');
    expect(sumarUna('5')).toBe('6');
    expect(sumarUna('')).toBe('2');
  });
});
