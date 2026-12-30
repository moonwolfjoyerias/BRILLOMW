// "Enviar por WhatsApp" del ticket: se crea el PDF del ticket, se guarda en
// Firebase Storage y se abre el chat de la clienta (su número, o el que se
// escriba) con un mensaje que trae el enlace al PDF: solo hay que dar Enviar.
// Además "Compartir PDF" / "Descargar PDF" por si se quiere mandar el archivo.
// Con `subirAlMostrar` (al cerrar una venta de una e/l) el PDF se guarda solo
// en tickets/{folio}.pdf: la función de Firebase (ticketEmprendedoraLider) lo
// manda por correo, idéntico al impreso. Por WhatsApp ya NO sale solo: lo manda
// el bot con el botón "Enviar ticket por WhatsApp" (BotonTicketWhatsapp.tsx),
// que usa este mismo PDF.
import { useEffect, useRef, useState, type RefObject } from 'react';
import { getDownloadURL, ref as refArchivo, uploadBytes } from 'firebase/storage';
import { storage } from '../firebase';
import { PILOTO } from '../piloto';
import { usePersonas } from '../pagina/persona';
import type { VentaRegistrada } from '../venta/registrarVenta';
import { numeroWhatsappTicket, textoEnlaceTicket, textoTicketWhatsapp } from '../venta/ticketWhatsapp';
import { ticketAPdf } from '../venta/ticketPdf';

/** Ruta del PDF en Storage. */
export const rutaTicketPdf = (folio: string) => `tickets/${folio}.pdf`;

/** ¿Se guarda solo el PDF de esta venta? Solo ventas completadas de una e/l (fuera de PILOTO). */
export function subeTicketSolo(venta: Pick<VentaRegistrada, 'estado' | 'cliente'>, piloto = PILOTO): boolean {
  return !piloto && venta.estado === 'completada' && venta.cliente.tipo !== 'publico' && !!venta.cliente.personaId;
}

export function EnviarTicketWhatsapp({ venta, ticket, ancho, subirAlMostrar = false, soloAutomatico = false }: { venta: VentaRegistrada; ticket: RefObject<HTMLElement | null>; ancho: 58 | 80; subirAlMostrar?: boolean; soloAutomatico?: boolean }) {
  const personas = usePersonas();
  const conocido = venta.cliente.sinAlta?.telefono
    || (venta.cliente.personaId && personas.estado === 'listo' ? personas.personas.find(p => p.id === venta.cliente.personaId)?.telefono ?? '' : '');
  const [pidiendo, setPidiendo] = useState(false);
  const [telefono, setTelefono] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [trabajando, setTrabajando] = useState(false);
  const [aviso, setAviso] = useState<string | null>(null);
  const pdf = useRef<{ clave: string; archivo: Promise<File> } | null>(null);
  const enlace = useRef<{ folio: string; url: string } | null>(null);

  // El PDF se prepara en cuanto se ve el ticket, para que el envío sea rápido.
  const preparar = () => {
    const clave = `${venta.folio}|${ancho}|${venta.estado}`;
    if (pdf.current?.clave !== clave && ticket.current) {
      const el = ticket.current.querySelector<HTMLElement>('.ticket') ?? ticket.current;
      pdf.current = { clave, archivo: ticketAPdf(el, ancho).then(b => new File([b], `Ticket ${venta.folio}.pdf`, { type: 'application/pdf' })) };
    }
    return pdf.current?.archivo ?? null;
  };
  useEffect(() => {
    const t = setTimeout(() => {
      if (subirAlMostrar && subeTicketSolo(venta)) void subirPdf().catch(() => {}); // si falla, Firebase usa su PDF de respaldo
      else void preparar()?.catch(() => {});
    }, 400);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [venta.folio, ancho, venta.estado]);

  async function subirPdf(): Promise<string> {
    if (enlace.current?.folio === venta.folio) return enlace.current.url;
    const archivo = await preparar();
    if (!archivo) throw new Error('sin-ticket');
    const r = refArchivo(storage, rutaTicketPdf(venta.folio));
    await uploadBytes(r, await archivo, { contentType: 'application/pdf', contentDisposition: `inline; filename="Ticket-${venta.folio}.pdf"` });
    const url = await getDownloadURL(r);
    enlace.current = { folio: venta.folio, url };
    return url;
  }

  async function enviar(tel: string) {
    const numero = numeroWhatsappTicket(tel);
    if (!numero) { setError('Escribe un teléfono de 10 dígitos.'); setPidiendo(true); return; }
    setError(null); setAviso(null); setPidiendo(false); setTrabajando(true);
    // La ventana se abre YA (en el toque); el chat se carga cuando el PDF esté guardado.
    const ventana = window.open('', '_blank');
    const ir = (texto: string) => {
      const url = `https://wa.me/${numero}?text=${encodeURIComponent(texto)}`;
      if (ventana && !ventana.closed) ventana.location.href = url; else window.open(url, '_blank', 'noopener');
    };
    try {
      if (PILOTO) {
        ir(textoTicketWhatsapp(venta));
        setAviso('En BRILLO PILOTO no se guarda el PDF: el mensaje va con el ticket escrito.');
        return;
      }
      ir(textoEnlaceTicket(venta, await subirPdf()));
    } catch {
      // Sin Storage (sin conexión o sin permiso): va el ticket escrito.
      ir(textoTicketWhatsapp(venta));
      setAviso('No se pudo guardar el PDF; se mandó el ticket escrito. Puedes descargar el PDF y adjuntarlo en el chat.');
    } finally {
      setTrabajando(false);
    }
  }

  async function compartirODescargar() {
    setError(null);
    try {
      const archivo = await preparar();
      if (!archivo) throw new Error('sin-ticket');
      const listo = await archivo;
      if (navigator.canShare?.({ files: [listo] })) {
        await navigator.share({ files: [listo], title: `Ticket ${venta.folio}` }).catch(e => { if ((e as Error)?.name !== 'AbortError') throw e; });
        return;
      }
      const url = URL.createObjectURL(listo);
      const a = document.createElement('a');
      a.href = url; a.download = listo.name;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
    } catch {
      setError('No se pudo crear el PDF del ticket. Inténtalo otra vez.');
    }
  }

  const puedeCompartir = typeof navigator !== 'undefined' && typeof navigator.canShare === 'function';
  if (soloAutomatico) return null;
  return (
    <div className="whatsapp-ticket">
      {pidiendo ? (
        <form onSubmit={e => { e.preventDefault(); void enviar(telefono); }}>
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
        <div className="acciones">
          <button type="button" className="btn whatsapp" disabled={trabajando}
            onClick={() => (numeroWhatsappTicket(conocido) ? void enviar(conocido) : (setTelefono(''), setPidiendo(true)))}>
            {trabajando ? 'Preparando…' : 'Enviar por WhatsApp'}
          </button>
          <button type="button" className="btn" onClick={() => void compartirODescargar()}>{puedeCompartir ? 'Compartir PDF' : 'Descargar PDF'}</button>
        </div>
      )}
      {aviso && <p className="small muted" role="status">{aviso}</p>}
      {error && <p className="error" role="alert">{error}</p>}
    </div>
  );
}
