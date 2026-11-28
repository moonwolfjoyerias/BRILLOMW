// "Enviar por WhatsApp" del ticket: se crea el PDF del ticket y se abre el
// menú Compartir del equipo (eligen WhatsApp y el contacto). Si el equipo no
// permite compartir archivos, se descarga el PDF y se abre el chat con el
// número de la e/l (o el que se escriba) para adjuntarlo ahí.
import { useEffect, useRef, useState, type RefObject } from 'react';
import { usePersonas } from '../pagina/persona';
import type { VentaRegistrada } from '../venta/registrarVenta';
import { numeroWhatsappTicket, textoTicketWhatsapp } from '../venta/ticketWhatsapp';
import { ticketAPdf } from '../venta/ticketPdf';

export function EnviarTicketWhatsapp({ venta, ticket, ancho }: { venta: VentaRegistrada; ticket: RefObject<HTMLElement | null>; ancho: 58 | 80 }) {
  const personas = usePersonas();
  const conocido = venta.cliente.sinAlta?.telefono
    || (venta.cliente.personaId && personas.estado === 'listo' ? personas.personas.find(p => p.id === venta.cliente.personaId)?.telefono ?? '' : '');
  const [pidiendo, setPidiendo] = useState(false);
  const [telefono, setTelefono] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [trabajando, setTrabajando] = useState(false);
  const [aviso, setAviso] = useState<string | null>(null);
  const pdf = useRef<{ clave: string; archivo: Promise<File> } | null>(null);
  const nombreArchivo = `Ticket ${venta.folio}.pdf`;

  // El PDF se prepara en cuanto se ve el ticket: al tocar el botón ya está listo
  // (compartir debe abrirse justo después del toque).
  const preparar = () => {
    const clave = `${venta.folio}|${ancho}|${venta.estado}`;
    if (pdf.current?.clave !== clave && ticket.current) {
      const el = ticket.current.querySelector<HTMLElement>('.ticket') ?? ticket.current;
      pdf.current = { clave, archivo: ticketAPdf(el, ancho).then(b => new File([b], nombreArchivo, { type: 'application/pdf' })) };
    }
    return pdf.current?.archivo ?? null;
  };
  useEffect(() => {
    const t = setTimeout(() => void preparar()?.catch(() => {}), 400);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [venta.folio, ancho, venta.estado]);

  function descargar(archivo: File) {
    const url = URL.createObjectURL(archivo);
    const a = document.createElement('a');
    a.href = url;
    a.download = archivo.name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  }

  function abrirChat(tel: string) {
    const numero = numeroWhatsappTicket(tel);
    if (!numero) { setError('Escribe un teléfono de 10 dígitos.'); setPidiendo(true); return false; }
    setError(null);
    window.open(`https://wa.me/${numero}?text=${encodeURIComponent(textoTicketWhatsapp(venta))}`, '_blank', 'noopener');
    setPidiendo(false);
    return true;
  }

  async function enviar() {
    setError(null);
    setAviso(null);
    setTrabajando(true);
    try {
      const archivo = await preparar();
      if (!archivo) throw new Error('sin-ticket');
      const listo = await archivo;
      if (navigator.canShare?.({ files: [listo] })) {
        try {
          await navigator.share({ files: [listo], title: `Ticket ${venta.folio}`, text: `Tu ticket de MW Joyería (${venta.folio}).` });
        } catch (e) {
          if ((e as Error)?.name !== 'AbortError') throw e;
        }
        return;
      }
      // Sin "Compartir" de archivos: se descarga y se abre el chat para adjuntarlo.
      descargar(listo);
      setAviso(`Se descargó "${listo.name}". Adjúntalo en el chat de WhatsApp (clip 📎 → Documento).`);
      if (!numeroWhatsappTicket(conocido)) { setTelefono(''); setPidiendo(true); return; }
      abrirChat(conocido);
    } catch {
      setError('No se pudo crear el PDF del ticket. Inténtalo otra vez.');
    } finally {
      setTrabajando(false);
    }
  }

  return (
    <div className="whatsapp-ticket">
      {pidiendo ? (
        <form onSubmit={e => { e.preventDefault(); abrirChat(telefono); }}>
          <label className="campo">
            <span>Teléfono de WhatsApp de la clienta</span>
            <input inputMode="tel" value={telefono} onChange={e => { setTelefono(e.target.value); setError(null); }} placeholder="10 dígitos" autoFocus aria-label="Teléfono de WhatsApp" />
          </label>
          <div className="acciones">
            <button type="button" className="btn" onClick={() => setPidiendo(false)}>Cancelar</button>
            <button type="submit" className="btn whatsapp">Abrir WhatsApp</button>
          </div>
        </form>
      ) : (
        <button type="button" className="btn whatsapp" disabled={trabajando} onClick={() => void enviar()}>
          {trabajando ? 'Creando PDF…' : 'Enviar PDF por WhatsApp'}
        </button>
      )}
      {aviso && <p className="small muted" role="status">{aviso}</p>}
      {error && <p className="error" role="alert">{error}</p>}
    </div>
  );
}
