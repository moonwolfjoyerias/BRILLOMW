// "Enviar ticket por WhatsApp": lo manda el bot de la tienda (ver
// venta/ticketWhatsappBoton.ts). Sale al cerrar la venta y donde se abre un
// ticket de e/l ya hecho (Tickets de hoy, Documentos, Historial de ventas).
// Se puede volver a mandar.
import { useState } from 'react';
import type { PerfilUsuario } from '../sesion/perfil';
import type { VentaRegistrada } from '../venta/registrarVenta';
import { llevaBotonWhatsapp, mandarTicketWhatsapp, textoEnviado, TEXTO_PILOTO, type LlamarTicket } from '../venta/ticketWhatsappBoton';

export function BotonTicketWhatsapp({ venta, perfil, llamar }: { venta: VentaRegistrada; perfil: PerfilUsuario; llamar?: LlamarTicket }) {
  const [estado, setEstado] = useState<{ tipo: 'listo' | 'enviando' | 'ok' | 'error'; texto?: string }>({ tipo: 'listo' });
  if (!llevaBotonWhatsapp(venta)) return null;
  async function enviar() {
    setEstado({ tipo: 'enviando' });
    try {
      const r = await mandarTicketWhatsapp(venta, perfil, llamar);
      setEstado({ tipo: 'ok', texto: r.piloto ? TEXTO_PILOTO : textoEnviado(r.terminacion) });
    } catch (e) {
      setEstado({ tipo: 'error', texto: e instanceof Error ? e.message : 'No se pudo mandar el ticket.' });
    }
  }
  const enviando = estado.tipo === 'enviando';
  return (
    <div className="boton-ticket-whatsapp">
      <button type="button" className="btn whatsapp" disabled={enviando} onClick={() => void enviar()}>
        {enviando ? 'Enviando…' : estado.tipo === 'ok' ? 'Volver a enviar por WhatsApp' : 'Enviar ticket por WhatsApp'}
      </button>
      {estado.tipo === 'ok' && <p className="aviso-ok small" role="status">{estado.texto}</p>}
      {estado.tipo === 'error' && <p className="error small" role="alert">{estado.texto}</p>}
    </div>
  );
}
