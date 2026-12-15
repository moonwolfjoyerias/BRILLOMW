// Nueva ventana de apartado: código leído con la cámara o el lector de mano.
import { describe, expect, it } from 'vitest';
import { resolverCodigoApartado } from './escanear';
import type { Producto } from '../pagina/producto';

const producto = (id: string, codigo: string, variantes: { id: string; stock: number; codigo?: string }[], codigosExtra: string[] = []) =>
  ({ id, nombre: `Producto ${id}`, codigo, codigosExtra, precioEtiqueta: 500, descuento: 30, variantes: variantes.map(v => ({ codigo: '', talla: '', color: '', ...v })) }) as unknown as Producto;

const productos = [
  producto('anillo', 'ANIX100', [{ id: 'v7', stock: 2, codigo: 'ANIX100-7' }, { id: 'v8', stock: 0, codigo: 'ANIX100-8' }], ['MW-ANILLO']),
  producto('arete', 'AREX200', [{ id: 'u', stock: 0 }])
];

describe('código escaneado en Nueva ventana de apartado', () => {
  it('código de variante con existencia: elige el producto y esa variante', () => {
    expect(resolverCodigoApartado(productos, ' anix100-7 \n')).toMatchObject({ tipo: 'encontrado', producto: { id: 'anillo' }, varianteId: 'v7' });
  });
  it('código del producto o código extra: elige el producto (la variante la decide elegirProducto)', () => {
    expect(resolverCodigoApartado(productos, 'ANIX100')).toMatchObject({ tipo: 'encontrado', producto: { id: 'anillo' }, varianteId: null });
    expect(resolverCodigoApartado(productos, 'MW-ANILLO')).toMatchObject({ tipo: 'encontrado', producto: { id: 'anillo' } });
  });
  it('sin existencia: la variante o el producto sin piezas no se eligen', () => {
    expect(resolverCodigoApartado(productos, 'ANIX100-8')).toMatchObject({ tipo: 'sin_existencia', producto: { id: 'anillo' } });
    expect(resolverCodigoApartado(productos, 'AREX200')).toMatchObject({ tipo: 'sin_existencia', producto: { id: 'arete' } });
  });
  it('no encontrado: regresa el código limpio para dejarlo en el buscador', () => {
    expect(resolverCodigoApartado(productos, 'XYZ999')).toEqual({ tipo: 'no_encontrado', codigo: 'XYZ999' });
  });
});
