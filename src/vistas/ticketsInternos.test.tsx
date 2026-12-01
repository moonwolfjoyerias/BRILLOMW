import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { TicketPresupuesto, TicketVerificacion } from './CajaExtras';
import { PUBLICO_GENERAL, type LineaCarrito } from '../venta/carrito';

const linea = (nombre: string, clave: string): LineaCarrito => ({
  clave, productoId: clave, varianteId: 'v', descripcion: nombre, nombre, categoria: 'Anillos', colorOro: '', variante: '', codigo: clave,
  material: 'oro-laminado', cantidad: 1, precioEtiqueta: 100, descuentoMayoreo: 60, esServicio: false, disponible: 5
});
const carrito = [linea('Zafiro', 'z'), linea('Anillo', 'a'), linea('Moño', 'm')];

describe('tickets que no son comprobante', () => {
  it('presupuesto: sin logo ni datos de la tienda, piezas en orden alfabético', () => {
    const html = renderToStaticMarkup(<TicketPresupuesto cliente={PUBLICO_GENERAL} carrito={carrito} cambio={[]} saldo={0} ancho={80} />);
    expect(html).toContain('PRESUPUESTO');
    expect(html).not.toContain('<img');
    const i = (t: string) => html.toUpperCase().indexOf(t);
    expect(i('ANILLO')).toBeLessThan(i('MOÑO'));
    expect(i('MOÑO')).toBeLessThan(i('ZAFIRO'));
  });
  it('verificación: sin logo, en orden alfabético', () => {
    const html = renderToStaticMarkup(<TicketVerificacion cliente={PUBLICO_GENERAL} carrito={carrito} ancho={80} />);
    expect(html).toContain('TICKET DE VERIFICACION');
    expect(html).not.toContain('<img');
    expect(html.toUpperCase().indexOf('ANILLO')).toBeLessThan(html.toUpperCase().indexOf('ZAFIRO'));
  });
});
