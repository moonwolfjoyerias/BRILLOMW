// Ticket: correo nuevo en el encabezado y piezas en dos columnas (nombre a la
// izquierda, importe a la derecha). Solo cómo se imprime. Datos "claude_prueba".
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { Ticket } from './Ticket';
import { TIENDA } from './tienda';
import type { VentaRegistrada } from './registrarVenta';

const pieza = (i: number, nombre: string, extra: Record<string, unknown> = {}) => ({
  productoId: `claude_prueba_${i}`, varianteId: 'v', descripcion: nombre, nombre, categoria: '', colorOro: '', variante: '', codigo: `CLAUDE${i}`, material: 'oro-laminado',
  cantidad: 1, precioEtiqueta: 520, descuentoAplicado: 60, precioUnitario: 208, importe: 208, esServicio: false, ...extra
});
function venta(lineas: unknown[]): VentaRegistrada {
  return {
    id: 'claude_prueba_c', folio: '26-999-000555', orden: 1, caja: 'caja1', turnoId: 't', fechaDia: '2026-12-30', fechaLocal: '2026-12-30T18:00:00.000Z',
    cliente: { tipo: 'emprendedora', personaId: 'claude_prueba_ana', nombre: 'Ana Demo', membresia: 'MW0100' }, lineas,
    totales: { subtotal: 179.31, baseSinIva: 179.31, descuento: 0, total: 208, totalEtiqueta: 520, iva: 28.69, piezas: lineas.length },
    pagos: [{ metodo: 'efectivo', monto: 208, referencia: null }], recibido: 208, cambio: 0,
    cobradoPor: { uid: 'u', nombre: 'Caja Demo', rol: 'encargado' }, equipo: 'tienda', estado: 'completada', origen: 'pos'
  } as unknown as VentaRegistrada;
}

describe('ticket: correo y columnas', () => {
  it('el encabezado trae el correo nuevo y ya no el viejo; los teléfonos igual', () => {
    const html = renderToStaticMarkup(<Ticket venta={venta([pieza(1, 'Anillo Demo')])} />);
    expect(html).toContain('<div class="t-correo">HOLA@<wbr/>MWJOYERIAYACCESORIOS.COM</div>');
    expect(html.replace(/<wbr\/>/g, '')).toContain('HOLA@MWJOYERIAYACCESORIOS.COM');
    expect(html).not.toMatch(/ZAVECDIGITAL/i);
    expect(html).toContain('6685151408 / 4448100805');
    expect(TIENDA.lineasEncabezado.join(' ')).not.toMatch(/ZAVECDIGITAL/i);
  });
  it('cada pieza es un bloque de dos columnas: nombre y "1 PZ x" a la izquierda, importe a la derecha', () => {
    const largo = 'HU AM HUGGIE AMARILLO COLGANTE TRIPLE GOTA 45MM';
    const html = renderToStaticMarkup(<Ticket venta={venta([pieza(1, largo, { descuentoManual: { porcentaje: 10, motivo: 'claude_prueba', por: 'Caja Demo' } })])} />);
    const bloque = /<div class="t-art t-pieza"><div class="t-pieza-nombre">([^<]*)<\/div><div class="t-pieza-cantidad">([^<]*)<\/div><div class="t-pieza-importe">([^<]*)<\/div><div class="t-pieza-nota">([^<]*)<\/div><\/div>/.exec(html);
    expect(bloque).not.toBeNull();
    expect(bloque![1]).toBe(largo);
    expect(bloque![2]).toBe('1 PZ x $520.00 (-60%)');
    expect(bloque![3]).toBe('$208.00');
    expect(bloque![4]).toContain('claude_prueba');
  });
  it('pieza de apartado: "(apartado)" en la columna del nombre', () => {
    const html = renderToStaticMarkup(<Ticket venta={venta([pieza(2, 'Collar Demo', { productoId: null, descuentoAplicado: 0, apartado: { ventanaId: 'claude_prueba_v', piezaId: 'a' } })])} />);
    expect(html).toMatch(/<div class="t-pieza-nombre">COLLAR DEMO <span class="t-apartado">\(apartado\)<\/span><\/div>/);
  });
  it('estilos: la izquierda puede encogerse (min-width 0) y el importe nunca baja de renglón; también en 58 mm', () => {
    const css = readFileSync('src/estilos/base.css', 'utf8');
    expect(css).toMatch(/\.t-pieza \{ display: grid; grid-template-columns: minmax\(0, 1fr\) minmax\(10ch, max-content\);/);
    expect(css).toMatch(/\.t-pieza-nombre, \.t-pieza-cantidad, \.t-pieza-nota \{ grid-column: 1; min-width: 0;/);
    expect(css).toMatch(/\.t-pieza-importe \{ grid-column: 2; grid-row: 2; text-align: right; white-space: nowrap; \}/);
    expect(css).toMatch(/\.t58 \.t-pieza \{ grid-template-columns: minmax\(0, 1fr\) minmax\(9ch, max-content\);/);
  });
});
