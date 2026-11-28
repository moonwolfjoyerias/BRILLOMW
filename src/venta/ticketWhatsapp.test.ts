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

import { pdfConImagen } from './ticketPdf';
describe('PDF del ticket', () => {
  it('arma un PDF válido de una página con la imagen', async () => {
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);
    const b = pdfConImagen(jpeg, 300, 900, 80);
    const t = new TextDecoder('latin1').decode(new Uint8Array(await b.arrayBuffer()));
    expect(t.startsWith('%PDF-1.4')).toBe(true);
    expect(t).toMatch(/\/MediaBox \[0 0 226\.77 680\.31\]/);
    expect(t).toMatch(/\/Filter \/DCTDecode \/Length 4/);
    const xref = Number(t.match(/startxref\n(\d+)/)![1]);
    expect(t.slice(xref, xref + 4)).toBe('xref');
  });
});
