// "Enviar ticket por WhatsApp" (botón): el ticket de una e/l ya NO sale solo
// por WhatsApp; lo manda el bot cuando el equipo aprieta el botón. Llama a la
// función de la página enviarTicketWhatsapp ({ folio }) → { ok, terminacion }.
// El correo sí sigue saliendo solo (ticketEmprendedoraLider en la página).
// En BRILLO PILOTO no se manda nada real.
import { auth, db } from '../firebase';
import { PILOTO } from '../piloto';
import { doc, setDoc } from '../datos/firestore';
import { equipoActual } from '../plataforma';
import type { PerfilUsuario } from '../sesion/perfil';
import { conOrigen, nuevoRegistroActividad } from '../pagina/actividad';
import type { VentaRegistrada } from './registrarVenta';

export interface RespuestaTicketWhatsapp { ok: boolean; terminacion: string }
export type LlamarTicket = (data: { folio: string }) => Promise<unknown>;

/** ¿Lleva el botón? Solo tickets completados de una emprendedora o líder. */
export function llevaBotonWhatsapp(venta: Pick<VentaRegistrada, 'estado' | 'cliente'>): boolean {
  return venta.estado === 'completada' && venta.cliente.tipo !== 'publico' && !!venta.cliente.personaId;
}

/** POST a la función con el token de la sesión (mismo patrón que piezasNuevas/acciones.ts). */
export const llamarTicketEnServidor: LlamarTicket = async (data) => {
  const usuario = auth.currentUser;
  if (!usuario) throw new Error('Tu sesión expiró. Vuelve a iniciar sesión.');
  const token = await usuario.getIdToken();
  let r: Response;
  try {
    r = await fetch(`https://us-central1-${auth.app.options.projectId}.cloudfunctions.net/enviarTicketWhatsapp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ data })
    });
  } catch {
    throw new Error('No hay conexión con el servidor. Revisa tu internet e inténtalo de nuevo.');
  }
  const cuerpo = (await r.json().catch(() => ({}))) as { result?: unknown; error?: { message?: string } };
  if (r.status === 404) throw new Error('La función todavía no está publicada en Firebase (ver functions/README.md de la página).');
  if (!r.ok || cuerpo.error) throw new Error(cuerpo.error?.message || 'No se pudo mandar el ticket. Inténtalo de nuevo.');
  return cuerpo.result;
};

export const textoEnviado = (terminacion: string) => (terminacion ? `Enviado al WhatsApp que termina en ${terminacion}.` : 'Enviado por WhatsApp.');
export const TEXTO_PILOTO = 'En BRILLO PILOTO no se manda nada real.';

/** Manda el ticket y lo anota en Actividad (quién y qué folio). Lanza con el mensaje de la función si no se pudo. */
export async function mandarTicketWhatsapp(
  venta: Pick<VentaRegistrada, 'folio' | 'cliente'>, perfil: PerfilUsuario,
  llamar: LlamarTicket = llamarTicketEnServidor, anotar: (perfil: PerfilUsuario, texto: string) => Promise<void> = anotarEnActividad, piloto = PILOTO
): Promise<{ terminacion: string; piloto: boolean }> {
  if (piloto) return { terminacion: '', piloto: true };
  const r = (await llamar({ folio: venta.folio })) as Partial<RespuestaTicketWhatsapp> | undefined;
  const terminacion = String(r?.terminacion ?? '').replace(/\D/g, '').slice(-4);
  await anotar(perfil, `Mandó por WhatsApp el ticket ${venta.folio} de ${venta.cliente.nombre}${terminacion ? ` (WhatsApp que termina en ${terminacion})` : ''}`).catch(() => {});
  return { terminacion, piloto: false };
}

async function anotarEnActividad(perfil: PerfilUsuario, texto: string): Promise<void> {
  const equipo = equipoActual();
  const r = nuevoRegistroActividad(perfil, 'caja', 'enviar_ticket_whatsapp', conOrigen(texto, equipo), equipo);
  await setDoc(doc(db, 'auditoria', r.id), r);
}
