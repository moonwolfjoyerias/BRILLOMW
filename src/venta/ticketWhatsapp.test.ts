import { describe, expect, it } from 'vitest';
import { numeroWhatsappTicket, textoTicketWhatsapp } from './ticketWhatsapp';
import type { VentaRegistrada } from './registrarVenta';

describe('ticket por WhatsApp', () => {
  it('número con lada', () => {
    expect(numeroWhatsappTicket('444 123 4567')).toBe('524441234567');
    expect(numeroWhatsappTicket('+52 444 123 4567')).toBe('524441234567');
    expect(numeroWhatsappTicket('12345')).toBe('');
  });
  it('texto con folio, piezas, total, pagos y cambio', () => {
    const v = { folio: '26-200-000001', fechaLocal: '2026-11-28T18:00:00.000Z', cliente: { tipo: 'emprendedora', personaId: 'p', nombre: 'Ana López', membresia: null },
      lineas: [{ categoria: 'Anillos', colorOro: 'Dorado', nombre: 'Corazón', variante: '7', cantidad: 1, importe: 200 }],
      totales: { total: 200, totalEtiqueta: 499 }, pagos: [{ metodo: 'efectivo', monto: 200, referencia: null }], cambio: 50 } as unknown as VentaRegistrada;
    const t = textoTicketWhatsapp(v);
    expect(t).toMatch(/Hola, Ana/);
    expect(t).toMatch(/Ticket 26-200-000001/);
    expect(t).toMatch(/CORAZÓN 7 — \$200\.00/);
    expect(t).toMatch(/\*Total: \$200\.00\*/);
    expect(t).toMatch(/Cambio: \$50\.00/);
    expect(t).toMatch(/Ahorraste: \$299\.00/);
  });
});
