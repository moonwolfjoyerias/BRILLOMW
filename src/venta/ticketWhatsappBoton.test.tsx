// "Enviar ticket por WhatsApp" con botón: cuándo sale, la llamada a la
// función, el aviso y Actividad. Nada sale a Firebase: la llamada va
// simulada. Datos de prueba "claude_prueba".
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { llevaBotonWhatsapp, mandarTicketWhatsapp, textoEnviado, TEXTO_PILOTO } from './ticketWhatsappBoton';
import { BotonTicketWhatsapp } from '../vistas/BotonTicketWhatsapp';
import type { VentaRegistrada } from './registrarVenta';
import type { PerfilUsuario } from '../sesion/perfil';

const perfil = { uid: 'claude-uid', nombre: 'Caja Demo', rol: 'encargado' } as PerfilUsuario;
const venta = (extra: Partial<VentaRegistrada> = {}) => ({
  folio: 'claude_prueba_26-200-000901', estado: 'completada', cliente: { tipo: 'emprendedora', personaId: 'claude_prueba_ana', nombre: 'Ana Demo' }, ...extra
}) as VentaRegistrada;

describe('ticket por WhatsApp con botón', () => {
  it('solo en tickets completados de una emprendedora o líder', () => {
    expect(llevaBotonWhatsapp(venta())).toBe(true);
    expect(llevaBotonWhatsapp(venta({ cliente: { tipo: 'lider', personaId: 'claude_prueba_lider', nombre: 'Líder Demo' } } as Partial<VentaRegistrada>))).toBe(true);
    expect(llevaBotonWhatsapp(venta({ estado: 'cancelada' } as Partial<VentaRegistrada>))).toBe(false);
    expect(llevaBotonWhatsapp(venta({ cliente: { tipo: 'publico', personaId: null, nombre: 'Público general' } } as Partial<VentaRegistrada>))).toBe(false);
    expect(renderToStaticMarkup(<BotonTicketWhatsapp venta={venta()} perfil={perfil} />)).toContain('Enviar ticket por WhatsApp');
    expect(renderToStaticMarkup(<BotonTicketWhatsapp venta={venta({ estado: 'cancelada' } as Partial<VentaRegistrada>)} perfil={perfil} />)).toBe('');
  });
  it('llama con { folio }, regresa la terminación y lo anota en Actividad (quién y el folio)', async () => {
    const llamar = vi.fn(async () => ({ ok: true, terminacion: '1234' }));
    const anotar = vi.fn(async () => {});
    const r = await mandarTicketWhatsapp(venta(), perfil, llamar, anotar, false);
    expect(llamar).toHaveBeenCalledWith({ folio: 'claude_prueba_26-200-000901' });
    expect(r).toEqual({ terminacion: '1234', piloto: false });
    expect(textoEnviado(r.terminacion)).toBe('Enviado al WhatsApp que termina en 1234.');
    expect(anotar).toHaveBeenCalledWith(perfil, 'Mandó por WhatsApp el ticket claude_prueba_26-200-000901 de Ana Demo (WhatsApp que termina en 1234)');
  });
  it('se puede volver a mandar', async () => {
    const llamar = vi.fn(async () => ({ ok: true, terminacion: '1234' }));
    await mandarTicketWhatsapp(venta(), perfil, llamar, async () => {}, false);
    await mandarTicketWhatsapp(venta(), perfil, llamar, async () => {}, false);
    expect(llamar).toHaveBeenCalledTimes(2);
  });
  it('el error de la función llega tal cual y no se anota nada', async () => {
    const anotar = vi.fn(async () => {});
    const llamar = vi.fn(async () => { throw new Error('No tiene un WhatsApp válido en su ficha.'); });
    await expect(mandarTicketWhatsapp(venta(), perfil, llamar, anotar, false)).rejects.toThrow('No tiene un WhatsApp válido en su ficha.');
    expect(anotar).not.toHaveBeenCalled();
  });
  it('BRILLO PILOTO no manda nada real', async () => {
    const llamar = vi.fn(async () => ({ ok: true, terminacion: '1234' }));
    const anotar = vi.fn(async () => {});
    expect(await mandarTicketWhatsapp(venta(), perfil, llamar, anotar, true)).toEqual({ terminacion: '', piloto: true });
    expect(llamar).not.toHaveBeenCalled();
    expect(anotar).not.toHaveBeenCalled();
    expect(TEXTO_PILOTO).toMatch(/no se manda nada real/);
  });
  it('la llamada usa la función enviarTicketWhatsapp y avisa si no está publicada; el botón está al cerrar la venta y al abrir un ticket', () => {
    const fuente = readFileSync('src/venta/ticketWhatsappBoton.ts', 'utf8');
    expect(fuente).toContain('.cloudfunctions.net/enviarTicketWhatsapp');
    expect(fuente).toContain("'La función todavía no está publicada en Firebase");
    expect(fuente).toContain('body: JSON.stringify({ data })');
    const vender = readFileSync('src/vistas/Vender.tsx', 'utf8');
    expect(vender).toMatch(/<EnviarTicketWhatsapp venta=\{venta\} ticket=\{ticketRef\} ancho=\{ancho\} subirAlMostrar soloAutomatico \/>\s*<BotonTicketWhatsapp venta=\{venta\} perfil=\{perfil\} \/>/);
    // Tickets de hoy, Documentos e Historial abren DetalleVenta.
    expect(readFileSync('src/vistas/HistorialVentas.tsx', 'utf8')).toContain('<BotonTicketWhatsapp venta={venta} perfil={perfil} />');
    for (const v of ['TicketsDeHoy.tsx', 'Documentos.tsx', 'HistorialComprasPersona.tsx']) expect(readFileSync(`src/vistas/${v}`, 'utf8')).toContain('<DetalleVenta');
  });
});
