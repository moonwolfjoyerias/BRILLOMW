// "(apartado)" al final del renglón y más chico. Datos de prueba "claude_prueba".
import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { Ticket } from './Ticket';
import { esDeApartado, nombreSinApartado, renglonPieza } from './ticketFormato';
import { lineaDeApartado } from '../apartados/cobroEnCaja';
import { normalizarVentana } from '../apartados/modelo';
import { TicketVerificacion } from '../vistas/CajaExtras';
import { PUBLICO_GENERAL } from './carrito';
import { textoTicketWhatsapp } from './ticketWhatsapp';
import type { VentaRegistrada } from './registrarVenta';

const ventana = normalizarVentana('claude_prueba_V1', {
  usuarioId: 'claude_prueba_ana', usuarioNombre: 'Ana Demo', estado: 'activa', fechaInicio: '2026-12-20', depositoApartadoDisponible: 0,
  apartados: [{ id: 'a', productoId: 'p', varianteId: 'v', producto: 'Anillo Mariposa Demo', variante: '6', colorOro: '', material: null, precio: 789, total: 789, pagos: [], saldo: 789, estado: 'activa', fechaSolicitud: '2026-12-20T00:00:00.000Z' }]
});

const base = { productoId: 'p1', varianteId: 'v1', categoria: '', colorOro: '', variante: '', codigo: '', material: '', cantidad: 1, precioEtiqueta: 789, descuentoAplicado: 0, precioUnitario: 789, importe: 789, esServicio: false };
const normal = { ...base, descripcion: 'Arete Luna Demo', nombre: 'Arete Luna Demo', precioEtiqueta: 300, precioUnitario: 300, importe: 300 };
const apartadoNuevo = { ...base, productoId: null, descripcion: 'Apartado · Anillo Mariposa Demo · 6', nombre: 'Anillo Mariposa Demo', variante: '6', apartado: { ventanaId: 'claude_prueba_V1', piezaId: 'a' } };
const apartadoViejo = { ...base, productoId: null, descripcion: 'Apartado · Collar Sol Demo', nombre: 'APARTADO Collar Sol Demo' };

function venta(lineas: unknown[]): VentaRegistrada {
  return {
    id: 'claude_prueba_1', folio: '26-999-000001', orden: 1, caja: 'caja1', turnoId: 't', fechaDia: '2026-12-29', fechaLocal: '2026-12-29T18:00:00.000Z',
    cliente: { tipo: 'publico', nombre: 'Público general' }, lineas,
    totales: { subtotal: 1089, descuento: 0, total: 1089, totalEtiqueta: 1089, iva: 0, piezas: lineas.length },
    pagos: [{ metodo: 'efectivo', monto: 1089, referencia: null }], recibido: 1089, cambio: 0,
    cobradoPor: { uid: 'u', nombre: 'Caja Demo', rol: 'encargado' }, equipo: 'tienda', estado: 'completada', origen: 'pos'
  } as unknown as VentaRegistrada;
}
const texto = (html: string) => html.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ');

describe('ticket: "(apartado)" al final', () => {
  it('línea de apartado nueva: nombre sin "APARTADO" y conserva lo que se guarda', () => {
    const l = lineaDeApartado(ventana, ventana.apartados[0]);
    expect(l.nombre).toBe('Anillo Mariposa Demo');
    expect(l.descripcion).toBe('Apartado · Anillo Mariposa Demo · 6');
    expect(l.precioEtiqueta).toBe(789);
    expect(l.apartado).toMatchObject({ ventanaId: 'claude_prueba_V1', piezaId: 'a' });
    expect(esDeApartado(l)).toBe(true);
  });
  it('ticket impreso: nombre y "(apartado)" al final, más chico; la normal sin cambios', () => {
    const html = renderToStaticMarkup(<Ticket venta={venta([normal, apartadoNuevo])} />);
    expect(texto(html)).toContain('ANILLO MARIPOSA DEMO 6 (apartado)');
    expect(html).toContain('<span class="t-apartado">(apartado)</span>');
    expect(html).not.toContain('APARTADO ANILLO');
    expect(texto(html)).toContain('ARETE LUNA DEMO');
    expect(html.match(/t-apartado/g)).toHaveLength(1);
  });
  it('ticket viejo con "APARTADO X": se ve "X (apartado)" (no reescribe la venta)', () => {
    const v = venta([apartadoViejo]);
    const html = renderToStaticMarkup(<Ticket venta={v} />);
    expect(texto(html)).toContain('COLLAR SOL DEMO (apartado)');
    expect(texto(html)).not.toContain('APARTADO COLLAR');
    expect((v.lineas[0] as { nombre: string }).nombre).toBe('APARTADO Collar Sol Demo');
    expect(nombreSinApartado('APARTADO Collar Sol Demo')).toBe('Collar Sol Demo');
    expect(renglonPieza({ categoria: '', colorOro: '', nombre: 'APARTADO Collar Sol Demo', variante: '' })).toBe('COLLAR SOL DEMO');
  });
  it('línea normal: sin "(apartado)"', () => {
    expect(esDeApartado(normal)).toBe(false);
    expect(renderToStaticMarkup(<Ticket venta={venta([normal])} />)).not.toContain('apartado)');
  });
  it('ticket de verificación y WhatsApp: igual', () => {
    const l = lineaDeApartado(ventana, ventana.apartados[0]);
    const html = renderToStaticMarkup(<TicketVerificacion cliente={PUBLICO_GENERAL} carrito={[l]} ancho={80} />);
    expect(texto(html)).toContain('ANILLO MARIPOSA DEMO 6 (apartado)');
    expect(textoTicketWhatsapp(venta([apartadoViejo]))).toContain('COLLAR SOL DEMO (apartado)');
  });
});
