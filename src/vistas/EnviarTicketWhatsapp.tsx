// "Enviar por WhatsApp" del ticket: toma el teléfono de la e/l (o el de la
// emprendedora sin alta); si no hay, lo pide. Abre WhatsApp con el ticket escrito.
import { useState } from 'react';
import { usePersonas } from '../pagina/persona';
import type { VentaRegistrada } from '../venta/registrarVenta';
import { numeroWhatsappTicket, textoTicketWhatsapp } from '../venta/ticketWhatsapp';

export function EnviarTicketWhatsapp({ venta }: { venta: VentaRegistrada }) {
  const personas = usePersonas();
  const conocido = venta.cliente.sinAlta?.telefono
    || (venta.cliente.personaId && personas.estado === 'listo' ? personas.personas.find(p => p.id === venta.cliente.personaId)?.telefono ?? '' : '');
  const [pidiendo, setPidiendo] = useState(false);
  const [telefono, setTelefono] = useState('');
  const [error, setError] = useState<string | null>(null);

  function abrir(tel: string) {
    const numero = numeroWhatsappTicket(tel);
    if (!numero) { setError('Escribe un teléfono de 10 dígitos.'); setPidiendo(true); return; }
    setError(null);
    window.open(`https://wa.me/${numero}?text=${encodeURIComponent(textoTicketWhatsapp(venta))}`, '_blank', 'noopener');
    setPidiendo(false);
  }

  if (pidiendo) {
    return (
      <form className="whatsapp-ticket" onSubmit={e => { e.preventDefault(); abrir(telefono); }}>
        <label className="campo">
          <span>Teléfono de WhatsApp de la clienta</span>
          <input inputMode="tel" value={telefono} onChange={e => { setTelefono(e.target.value); setError(null); }} placeholder="10 dígitos" autoFocus aria-label="Teléfono de WhatsApp" />
        </label>
        {error && <p className="error" role="alert">{error}</p>}
        <div className="acciones">
          <button type="button" className="btn" onClick={() => setPidiendo(false)}>Cancelar</button>
          <button type="submit" className="btn whatsapp">Abrir WhatsApp</button>
        </div>
      </form>
    );
  }
  return (
    <button type="button" className="btn whatsapp" onClick={() => (numeroWhatsappTicket(conocido) ? abrir(conocido) : (setTelefono(''), setPidiendo(true)))}
      title={numeroWhatsappTicket(conocido) ? `Se envía a ${conocido}` : 'Se pide el número'}>
      Enviar por WhatsApp
    </button>
  );
}
