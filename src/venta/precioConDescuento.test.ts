import { describe, expect, it } from 'vitest';
import {
  aplicarDescuento, calcularTotales, clienteSinAlta, descuentoPorPrecio, lineaDeServicio, precioSinManual, precioUnitario,
  PUBLICO_GENERAL, repartirPrecioFinal, totalSinManual, validarPrecioFinal, type LineaCarrito
} from './carrito';
import { lineasVendidas, textoBitacoraDescuento, type VentaRegistrada } from './registrarVenta';
import { textoDescuentoManual } from './ticketFormato';
import { textoTicketWhatsapp } from './ticketWhatsapp';
import { compraDeVenta } from '../compras/modelo';

const pieza = (clave: string, precio: number, desc = 0, cantidad = 1): LineaCarrito => ({
  ...lineaDeServicio(clave, clave, precio), clave, nombre: `Pieza ${clave}`, productoId: clave, varianteId: 'v', esServicio: false,
  tipoServicio: undefined, material: 'oro-laminado', descuentoMayoreo: desc, disponible: 5, cantidad
});
const centavos = (n: number) => Math.round(n * 100);

describe('precio con descuento', () => {
  it('$1,300 → $999: precio exacto y descuento de $301.00', () => {
    const [l] = aplicarDescuento([pieza('a', 1300)], ['a'], descuentoPorPrecio(999, 1300, 'Clienta frecuente', 'Ana'));
    expect(l.descuentoManual).toMatchObject({ precioFinal: 999, porcentaje: 23.15, motivo: 'Clienta frecuente', por: 'Ana' });
    expect(precioUnitario(l, PUBLICO_GENERAL)).toBe(999);
    // Con el porcentaje redondeado saldría $999.05: no se usa.
    expect(Math.round(1300 * (1 - 23.15 / 100) * 100) / 100).not.toBe(999);
    const t = calcularTotales([l], PUBLICO_GENERAL);
    expect(t).toMatchObject({ total: 999, descuentoManual: 301, descuentoMayoreo: 0 });
    const [v] = lineasVendidas([l], PUBLICO_GENERAL);
    expect(v).toMatchObject({ precioUnitario: 999, importe: 999 });
  });

  it('con cantidad 2, el descuento es diferencia × cantidad', () => {
    const [l] = aplicarDescuento([pieza('a', 1300, 0, 2)], ['a'], descuentoPorPrecio(999, 1300, 'Otro', 'Ana'));
    expect(calcularTotales([l], PUBLICO_GENERAL)).toMatchObject({ total: 1998, descuentoManual: 602 });
    expect(textoDescuentoManual(lineasVendidas([l], PUBLICO_GENERAL)[0])).toBe('Descuento −$602.00');
  });

  it('emprendedora: sobre su precio de mayoreo', () => {
    const el = clienteSinAlta('Ana', '4441234567');
    const base = pieza('a', 1000, 40);
    expect(precioSinManual(base, el)).toBe(600);
    expect(validarPrecioFinal(600, 600, 'x')).toMatch(/menor/);
    const [l] = aplicarDescuento([base], ['a'], descuentoPorPrecio(499, 600, 'Clienta frecuente', 'Ana'));
    expect(precioUnitario(l, el)).toBe(499);
    expect(calcularTotales([l], el)).toMatchObject({ total: 499, descuentoManual: 101, descuentoMayoreo: 400 });
    const [v] = lineasVendidas([l], el);
    expect(textoDescuentoManual(v)).toBe('Descuento −$101.00');
    expect(textoBitacoraDescuento(v)).toBe('Pieza a precio $600 → $499 (Clienta frecuente)');
  });

  it('si después cambia la clienta, el precio escrito ya no aplica: queda su porcentaje', () => {
    const [l] = aplicarDescuento([pieza('a', 1000, 40)], ['a'], descuentoPorPrecio(499, 600, 'x', 'Ana'));
    // A público: $1,000 con 16.83% (no $499).
    expect(precioUnitario(l, PUBLICO_GENERAL)).toBe(831.7);
  });

  it('rechaza precio mayor o igual al actual, en cero o sin motivo', () => {
    expect(validarPrecioFinal(1300, 1300, 'x')).toMatch(/menor/);
    expect(validarPrecioFinal(1500, 1300, 'x')).toMatch(/menor/);
    expect(validarPrecioFinal(0, 1300, 'x')).toMatch(/mayor a \$0/);
    expect(validarPrecioFinal(-5, 1300, 'x')).toMatch(/mayor a \$0/);
    expect(validarPrecioFinal(999.999, 1300, 'x')).toMatch(/centavos/);
    expect(validarPrecioFinal(999, 1300, ' ')).toMatch(/motivo/);
    expect(validarPrecioFinal(999, 1300, 'Otro')).toBeNull();
    const c = [pieza('a', 700), pieza('b', 600)];
    const r = repartirPrecioFinal(c, PUBLICO_GENERAL, 1300, 'x', 'Ana');
    expect(r.ok).toBe(false);
  });

  it('toda la compra: se reparte en proporción y suma exacto el precio escrito', () => {
    const c = [pieza('a', 1300), pieza('b', 450), pieza('c', 179.9), pieza('d', 89.5, 0, 3)];
    const actual = totalSinManual(c, PUBLICO_GENERAL);
    expect(actual).toBe(2198.4);
    for (const precio of [999, 1500.01, 2198.39, 1234.57, 100]) {
      const r = repartirPrecioFinal(c, PUBLICO_GENERAL, precio, 'Promoción en tienda', 'Ana');
      if (!r.ok) throw new Error(r.error);
      const t = calcularTotales(r.carrito, PUBLICO_GENERAL);
      expect(t.total).toBe(precio);
      expect(centavos(t.descuentoManual ?? 0)).toBe(centavos(actual) - centavos(precio));
      // En proporción: cada pieza queda a centavos de su parte.
      r.carrito.forEach(l => {
        const parte = (precioSinManual(l, PUBLICO_GENERAL) * precio) / actual;
        expect(Math.abs(precioUnitario(l, PUBLICO_GENERAL) - parte)).toBeLessThanOrEqual(0.02);
        expect(precioUnitario(l, PUBLICO_GENERAL)).toBeGreaterThan(0);
      });
      expect(lineasVendidas(r.carrito, PUBLICO_GENERAL).reduce((s, l) => s + centavos(l.importe), 0)).toBe(centavos(precio));
    }
  });

  it('toda la compra no toca las garantías y respeta el mayoreo', () => {
    const el = clienteSinAlta('Ana', '4441234567');
    const garantia = { ...pieza('g', 800), garantia: { folio: 'G1', numero: 1, diferencia: 150 } } as unknown as LineaCarrito;
    const c = [pieza('a', 1000, 40), pieza('b', 500, 40), garantia];
    expect(totalSinManual(c, el)).toBe(900);
    const r = repartirPrecioFinal(c, el, 750, 'x', 'Ana');
    if (!r.ok) throw new Error(r.error);
    expect(r.carrito[2]).toBe(garantia);
    expect(precioUnitario(r.carrito[0], el)).toBe(500);
    expect(precioUnitario(r.carrito[1], el)).toBe(250);
    expect(calcularTotales(r.carrito, el).total).toBe(900);
  });

  it('comisiones y Plan MW usan el precio final real (el importe guardado)', () => {
    const el = { tipo: 'emprendedora' as const, personaId: 'p1', nombre: 'Ana', membresia: 'MW0001' };
    const [l] = aplicarDescuento([pieza('a', 1000, 40)], ['a'], descuentoPorPrecio(499, 600, 'x', 'Ana'));
    const totales = calcularTotales([l], el);
    const compra = compraDeVenta({ cliente: el, lineas: lineasVendidas([l], el), totales, pagos: [{ metodo: 'efectivo', monto: 499, referencia: null }] });
    expect(compra).not.toBeNull();
    expect(JSON.stringify(compra)).toMatch(/499/);
    expect(JSON.stringify(compra)).not.toMatch(/499\.0[1-9]|498\.9/);
  });

  it('ticket viejo con porcentaje sigue igual', () => {
    const viejo = { porcentaje: 10, motivo: 'Clienta frecuente', por: 'X' };
    const [l] = aplicarDescuento([pieza('a', 1300)], ['a'], viejo);
    expect(precioUnitario(l, PUBLICO_GENERAL)).toBe(1170);
    expect(calcularTotales([l], PUBLICO_GENERAL)).toMatchObject({ total: 1170, descuentoManual: 130 });
    const [v] = lineasVendidas([l], PUBLICO_GENERAL);
    expect(textoDescuentoManual(v)).toBe('Desc. 10%');
    expect(textoBitacoraDescuento(v)).toBe('Pieza a −10% (Clienta frecuente)');
  });

  it('texto del ticket y de WhatsApp: "Descuento −$301.00"', () => {
    const [l] = aplicarDescuento([pieza('a', 1300)], ['a'], descuentoPorPrecio(999, 1300, 'Clienta frecuente', 'Ana'));
    const lineas = lineasVendidas([l], PUBLICO_GENERAL);
    expect(textoDescuentoManual(lineas[0])).toBe('Descuento −$301.00');
    expect(textoBitacoraDescuento(lineas[0])).toBe('Pieza a precio $1,300 → $999 (Clienta frecuente)');
    const v = { folio: '26-200-000001', fechaLocal: '2026-12-11T18:00:00.000Z', cliente: PUBLICO_GENERAL, lineas,
      totales: calcularTotales([l], PUBLICO_GENERAL), pagos: [{ metodo: 'efectivo', monto: 999, referencia: null }], cambio: 0 } as unknown as VentaRegistrada;
    const t = textoTicketWhatsapp(v);
    expect(t).toMatch(/— \$999\.00\n {3}Descuento −\$301\.00/);
    expect(t).not.toMatch(/Desc\. /);
  });
});
