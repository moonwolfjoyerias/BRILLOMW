import { describe, expect, it } from 'vitest';
import { buscarPorCodigo, codigosDe, normalizarProducto } from './producto';
import { borradorDesde, productoConCodigo, separarCodigos, validarBorrador } from './edicion';

const anillo = normalizarProducto('p1', {
  nombre: 'Anillo', nombreNoem: 'AN 1', codigo: 'AN-1', codigosExtra: ['AX-100', 'anix 200'], descripcion: 'd', material: 'oro-laminado',
  precioEtiqueta: 100, descuento: 60, variantes: [{ id: 'v6', talla: '6', stock: 1 }, { id: 'v7', talla: '7', stock: 1, codigo: 'AX-107' }]
});
const otro = normalizarProducto('p2', { nombre: 'Arete', nombreNoem: 'AR 1', codigo: 'AR-1', descripcion: 'd', material: 'oro-laminado', precioEtiqueta: 50, descuento: 60, variantes: [{ id: 'v', stock: 1 }] });

describe('varios códigos por artículo', () => {
  it('cualquier código encuentra el artículo; el de variante dice cuál variante', () => {
    expect(buscarPorCodigo([otro, anillo], 'ax-100')).toEqual({ producto: anillo, varianteId: null });
    expect(buscarPorCodigo([otro, anillo], 'ANIX200')).toEqual({ producto: anillo, varianteId: null });
    expect(buscarPorCodigo([otro, anillo], 'AX-107')).toEqual({ producto: anillo, varianteId: 'v7' });
    expect(buscarPorCodigo([otro, anillo], 'AN-1')?.varianteId).toBeNull();
    expect(buscarPorCodigo([otro, anillo], 'NO-EXISTE')).toBeNull();
    expect(codigosDe(anillo)).toEqual(['AN-1', 'AX-100', 'anix 200', 'AX-107']);
  });
  it('separa los códigos escritos con comas o espacios, sin repetir', () => {
    expect(separarCodigos('AX-1, AX-2;AX-3  AX-1')).toEqual(['AX-1', 'AX-2', 'AX-3']);
  });
  it('un código adicional o de variante no puede repetirse en otro artículo ni en el mismo', () => {
    expect(productoConCodigo([anillo], 'ax-107', 'p2')?.id).toBe('p1');
    const b = borradorDesde(otro);
    b.codigosExtra = 'AX-100';
    const r = validarBorrador(b, [anillo, otro], 'p2');
    expect(r.ok ? '' : r.error).toMatch(/AX-100.*Anillo/);
    b.codigosExtra = 'AR-1';
    const r2 = validarBorrador(b, [anillo, otro], 'p2');
    expect(r2.ok ? '' : r2.error).toMatch(/repetido/);
    b.codigosExtra = 'AR-ALT';
    b.variantes[0].codigo = 'AR-V1';
    const r3 = validarBorrador(b, [anillo, otro], 'p2');
    expect(r3.ok && r3.datos.codigosExtra).toEqual(['AR-ALT']);
    expect(r3.ok && r3.datos.variantes[0].codigo).toBe('AR-V1');
  });
});
