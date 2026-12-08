import { normalizarProducto, type Producto } from '../pagina/producto';
import { precioOriginal, type ClienteVenta, type LineaCarrito } from './carrito';
import { diferenciaGarantia, garantiaParaCliente, repartirGarantias, valorPara } from './garantias';

export interface PrecioDesactualizado {
  clave: string;
  productoId: string;
  nombre: string;
  codigo: string;
  variante: string;
  precioAnterior: number;
  precioVigente: number;
  precioEtiqueta: number;
  descuento: number;
  esGarantia: boolean;
}

const r2 = (n: number) => Math.round(n * 100) / 100;

/** Detecta productos del carrito cuyo precio por pieza ya no coincide con el catálogo leído en la transacción. */
export function detectarPreciosDesactualizados(
  carrito: LineaCarrito[],
  cliente: ClienteVenta,
  actuales: Map<string, Record<string, unknown> | undefined>
): PrecioDesactualizado[] {
  const cambios: PrecioDesactualizado[] = [];

  for (const linea of carrito) {
    if (linea.esServicio || !linea.productoId) continue;
    const crudo = actuales.get(linea.productoId);
    if (!crudo) continue; // El flujo de inventario informa por separado si el producto desapareció.

    const producto = normalizarProducto(linea.productoId, crudo);
    const actualizada: LineaCarrito = {
      ...linea,
      precioEtiqueta: producto.precioEtiqueta,
      descuentoMayoreo: producto.descuento
    };
    const precioAnterior = linea.garantia ? linea.garantia.valorNueva : precioOriginal(linea, cliente);
    const precioVigente = linea.garantia ? valorPara(producto, cliente) : precioOriginal(actualizada, cliente);

    if (r2(precioAnterior) === r2(precioVigente)) continue;
    cambios.push({
      clave: linea.clave,
      productoId: producto.id,
      nombre: producto.nombre || linea.nombre,
      codigo: producto.codigo || linea.codigo,
      variante: linea.variante,
      precioAnterior: r2(precioAnterior),
      precioVigente: r2(precioVigente),
      precioEtiqueta: producto.precioEtiqueta,
      descuento: producto.descuento,
      esGarantia: !!linea.garantia
    });
  }

  return cambios;
}

/** Actualiza solo la copia del carrito. No modifica el catálogo ni guarda la venta. */
export function aplicarPreciosVigentesAlCarrito(
  carrito: LineaCarrito[],
  cliente: ClienteVenta,
  cambios: PrecioDesactualizado[]
): LineaCarrito[] {
  const porClave = new Map(cambios.map(c => [c.clave, c]));
  const productos: Pick<Producto, 'id' | 'precioEtiqueta' | 'descuento'>[] = cambios.map(c => ({
    id: c.productoId,
    precioEtiqueta: c.precioEtiqueta,
    descuento: c.descuento
  }));

  const actualizadas = carrito.map(linea => {
    const cambio = porClave.get(linea.clave);
    if (!cambio) return linea;

    const base: LineaCarrito = {
      ...linea,
      precioEtiqueta: cambio.precioEtiqueta,
      descuentoMayoreo: cambio.descuento
    };
    if (linea.precioCambiado && !linea.garantia) {
      base.precioCambiado = { ...linea.precioCambiado, antes: precioOriginal(base, cliente) };
    }

    if (!base.garantia) return base;
    if (base.garantia.numero === 1) return garantiaParaCliente(base, cliente, productos);
    return {
      ...base,
      garantia: {
        ...base.garantia,
        valorNueva: cambio.precioVigente,
        diferencia: diferenciaGarantia(cambio.precioVigente, base.garantia.valorOriginal)
      }
    };
  });

  return repartirGarantias(actualizadas);
}
