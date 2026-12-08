import { describe, expect, it } from 'vitest';
import { PUBLICO_GENERAL, clienteSinAlta, lineaDeProducto } from './carrito';
import { aplicarPreciosVigentesAlCarrito, detectarPreciosDesactualizados } from './preciosVigentes';
import { normalizarProducto } from '../pagina/producto';

const actual = (precioEtiqueta: number, descuento = 60) => ({
  nombre: 'Anillo', codigo: 'AN-1', precioEtiqueta, descuento,
  variantes: [{ id: 'v1', talla: '7', stock: 4 }]
});

describe('precios vigentes al cerrar una venta', () => {
  it('detecta cambios de catálogo con precio público y precio de mayoreo', () => {
    const previo = normalizarProducto('p1', actual(500, 50));
    const linea = lineaDeProducto(previo, 'v1');
    const servidor = new Map([['p1', actual(600, 60) as Record<string, unknown>]]);

    expect(detectarPreciosDesactualizados([linea], PUBLICO_GENERAL, servidor).map(x => [x.precioAnterior, x.precioVigente])).toEqual([[500, 600]]);
    const cliente = clienteSinAlta('Cliente', '5551234567');
    expect(detectarPreciosDesactualizados([linea], cliente, servidor).map(x => [x.precioAnterior, x.precioVigente])).toEqual([[250, 240]]);
  });

  it('no marca precios iguales y actualiza solo el carrito local', () => {
    const producto = normalizarProducto('p1', actual(500));
    const linea = lineaDeProducto(producto, 'v1');
    const servidor = new Map([['p1', actual(500) as Record<string, unknown>]]);
    expect(detectarPreciosDesactualizados([linea], PUBLICO_GENERAL, servidor)).toEqual([]);

    const cambios = detectarPreciosDesactualizados([linea], PUBLICO_GENERAL, new Map([['p1', actual(600) as Record<string, unknown>]]));
    const result = aplicarPreciosVigentesAlCarrito([linea], PUBLICO_GENERAL, cambios);
    expect(result[0].precioEtiqueta).toBe(600);
    expect(linea.precioEtiqueta).toBe(500);
  });
});
