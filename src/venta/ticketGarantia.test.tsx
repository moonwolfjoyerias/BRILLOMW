// Bloque GARANTIA del ticket: valor de la pieza nueva, valor que ya pagó y
// diferencia (solo cómo se imprime). Datos de prueba "claude_prueba".
import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { Ticket } from './Ticket';
import { garantiaTicket, TEXTO_GARANTIA_SIN_COBRO } from './ticketGarantia';
import type { VentaRegistrada } from './registrarVenta';

const pieza = (nombre: string, codigo: string, valor: number) => ({ productoId: null, varianteId: null, codigo, nombre, variante: '', precioEtiqueta: valor, valor });
const linea = (o: { nombre: string; etiqueta: number; importe: number; numero?: 1 | 2; valorNueva: number; valorOriginal: number; regresada: ReturnType<typeof pieza>; regresadas?: ReturnType<typeof pieza>[] }) => ({
  productoId: 'claude_prueba_p', varianteId: 'v', descripcion: o.nombre, nombre: o.nombre, categoria: '', colorOro: '', variante: '', codigo: '', material: '',
  cantidad: 1, precioEtiqueta: o.etiqueta, descuentoAplicado: 0, precioUnitario: o.importe, importe: o.importe, esServicio: false,
  garantia: { folio: '6291', numero: o.numero ?? 1, regresada: o.regresada, valorOriginal: o.valorOriginal, valorNueva: o.valorNueva, diferencia: o.importe, ...(o.regresadas ? { regresadas: o.regresadas } : {}) }
});
function venta(lineas: unknown[]): VentaRegistrada {
  const total = (lineas as { importe: number }[]).reduce((s, l) => s + l.importe, 0);
  return {
    id: 'claude_prueba_g', folio: '26-999-000777', orden: 1, caja: 'caja1', turnoId: 't', fechaDia: '2026-12-29', fechaLocal: '2026-12-29T18:00:00.000Z',
    cliente: { tipo: 'publico', nombre: 'Público general' }, lineas,
    totales: { subtotal: total, descuento: 0, total, totalEtiqueta: total, iva: 0, piezas: lineas.length },
    pagos: total ? [{ metodo: 'efectivo', monto: total, referencia: null }] : [], recibido: total, cambio: 0,
    cobradoPor: { uid: 'u', nombre: 'Caja Demo', rol: 'encargado' }, equipo: 'tienda', estado: 'completada', origen: 'pos'
  } as unknown as VentaRegistrada;
}
const texto = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

const sinCobro = linea({ nombre: 'Cadena Corazones Demo', etiqueta: 189, importe: 0, valorNueva: 189, valorOriginal: 189, regresada: pieza('Tuerca Demo 16MM', 'CLAUDE001', 189) });
const conCobro = linea({ nombre: 'Anillo Luna Demo', etiqueta: 520, importe: 100, valorNueva: 364, valorOriginal: 264, regresada: pieza('Arete Sol Demo', 'CLAUDE002', 264) });

describe('ticket: bloque GARANTIA', () => {
  it('diferencia $0: los dos valores, "Diferencia a pagar $0.00" en negritas y "no se cobra"', () => {
    const html = renderToStaticMarkup(<Ticket venta={venta([sinCobro])} />);
    const t = texto(html);
    expect(t).toContain('Folio cert.: 6291 · 1er cambio');
    expect(t).toContain('Se lleva: CADENA CORAZONES DEMO');
    expect(t).toMatch(/Valor de la pieza nueva \$189\.00/);
    expect(t).toContain('Regresa: Tuerca Demo 16MM (CLAUDE001)');
    expect(t).toMatch(/Valor que ya pagó −\$189\.00/);
    expect(html).toMatch(/<div class="t-fila t-fuerte"><span>Diferencia a pagar<\/span><span>\$0\.00<\/span><\/div>/);
    expect(t).toContain(TEXTO_GARANTIA_SIN_COBRO);
    expect(t).not.toContain('Precio etiqueta');
    // El orden: se lleva → valor nueva → regresa → ya pagó → diferencia.
    const orden = ['Se lleva:', 'Valor de la pieza nueva', 'Regresa:', 'Valor que ya pagó', 'Diferencia a pagar'].map(x => t.indexOf(x));
    expect([...orden].sort((a, b) => a - b)).toEqual(orden);
  });
  it('diferencia positiva: muestra el cargo, "(etiqueta $X)" si cambia el valor, sin "no se cobra"', () => {
    const t = texto(renderToStaticMarkup(<Ticket venta={venta([conCobro])} />));
    expect(t).toMatch(/Valor de la pieza nueva \(etiqueta \$520\.00\) \$364\.00/);
    expect(t).toMatch(/Valor que ya pagó −\$264\.00/);
    expect(t).toMatch(/Diferencia a pagar \$100\.00/);
    expect(t).not.toContain(TEXTO_GARANTIA_SIN_COBRO);
  });
  it('segundo cambio con varias regresadas: cada una con su valor y el total que ya pagó', () => {
    const l = linea({ nombre: 'Collar Estrella Demo', etiqueta: 500, importe: 50, numero: 2, valorNueva: 500, valorOriginal: 450,
      regresada: pieza('Pulsera A Demo', 'CLAUDE003', 300), regresadas: [pieza('Pulsera A Demo', 'CLAUDE003', 300), pieza('Pulsera B Demo', 'CLAUDE004', 150)] });
    const t = texto(renderToStaticMarkup(<Ticket venta={venta([l])} />));
    expect(t).toContain('2o cambio');
    expect(t).toMatch(/Regresa: Pulsera A Demo \(CLAUDE003\) Valor \$300\.00/);
    expect(t).toMatch(/Regresa: Pulsera B Demo \(CLAUDE004\) Valor \$150\.00/);
    expect(t).toMatch(/Valor que ya pagó −\$450\.00/);
    expect(t).toMatch(/Diferencia a pagar \$50\.00/);
  });
  it('no cambia montos: la diferencia es el importe guardado; ticket viejo sin valorNueva usa la etiqueta', () => {
    expect(garantiaTicket(conCobro)).toMatchObject({ valorNueva: 364, valorYaPagado: 264, diferencia: 100, sinCobro: false, etiqueta: 520 });
    const vieja = { ...sinCobro, garantia: { folio: '1', numero: 1 as const, regresada: pieza('Arete Demo', '', 150) } };
    expect(garantiaTicket(vieja)).toMatchObject({ valorNueva: 189, valorYaPagado: 150, diferencia: 0, sinCobro: true, etiqueta: null });
  });
});
