// Llamada a la función enviarPiezasNuevas (Cloud Function de la página), la
// bitácora y el historial de envíos (avisosPiezasNuevas, solo lectura).
// Igual que cambiarPasswordEnServidor (cuentas/acciones.ts): POST a la
// función con el token de la sesión; misma región que las demás (us-central1).
import { useEffect, useState } from 'react';
import { auth, db } from '../firebase';
import { PILOTO } from '../piloto';
import { collection, doc, limit, onSnapshot, orderBy, query, setDoc } from '../datos/firestore';
import { equipoActual } from '../plataforma';
import type { PerfilUsuario } from '../sesion/perfil';
import { conOrigen, nuevoRegistroActividad } from '../pagina/actividad';
import { nombreAudiencia, normalizarEnvio, type Audiencia, type EnvioPiezas } from './modelo';

export interface PedidoPiezas {
  productoIds: string[];
  audiencia: Audiencia;
  soloContar?: boolean;
}
export interface ResumenEnvio {
  id?: string;
  enviados: number;
  destinatarios: number;
  fallidos: { personaId: string; telefono?: string; motivo: string }[];
  detenido?: { motivo: string; faltaron: number };
}

export type LlamarFuncion = (data: PedidoPiezas) => Promise<unknown>;

/** POST a la función con el token de la sesión. Regresa `result` o lanza con el mensaje de la función. */
export const llamarEnServidor: LlamarFuncion = async (data) => {
  const usuario = auth.currentUser;
  if (!usuario) throw new Error('Tu sesión expiró. Vuelve a iniciar sesión.');
  const token = await usuario.getIdToken();
  let r: Response;
  try {
    r = await fetch(`https://us-central1-${auth.app.options.projectId}.cloudfunctions.net/enviarPiezasNuevas`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ data })
    });
  } catch {
    throw new Error('No hay conexión con el servidor. Revisa tu internet e inténtalo de nuevo.');
  }
  const cuerpo = (await r.json().catch(() => ({}))) as { result?: unknown; error?: { message?: string } };
  if (r.status === 404) throw new Error('La función para avisar piezas nuevas todavía no está publicada en Firebase (ver functions/README.md de la página).');
  if (!r.ok || cuerpo.error) throw new Error(cuerpo.error?.message || 'No se pudo completar. Inténtalo de nuevo.');
  return cuerpo.result;
};

/** Vista previa: cuántas personas lo recibirían (no manda nada). */
export async function contarDestinatarios(productoIds: string[], audiencia: Audiencia, llamar: LlamarFuncion = llamarEnServidor): Promise<number> {
  const r = (await llamar({ productoIds, audiencia, soloContar: true })) as { destinatarios?: number };
  return Number(r?.destinatarios) || 0;
}

/** Manda el carrusel. BRILLO PILOTO no manda nada real. */
export async function mandarPiezasNuevas(productoIds: string[], audiencia: Audiencia, llamar: LlamarFuncion = llamarEnServidor): Promise<ResumenEnvio> {
  if (PILOTO) return { enviados: 0, destinatarios: 0, fallidos: [] };
  const r = (await llamar({ productoIds, audiencia })) as Partial<ResumenEnvio>;
  return {
    id: r?.id,
    enviados: Number(r?.enviados) || 0,
    destinatarios: Number(r?.destinatarios) || 0,
    fallidos: Array.isArray(r?.fallidos) ? r.fallidos : [],
    ...(r?.detenido ? { detenido: r.detenido } : {})
  };
}

/** Bitácora de BRILLO (Actividad): quién lo mandó, cuántas piezas y a cuántas personas. */
export async function registrarEnvioEnBitacora(perfil: PerfilUsuario, piezas: number, audiencia: Audiencia, resumen: ResumenEnvio): Promise<void> {
  if (PILOTO) return;
  const equipo = equipoActual();
  const texto = `Avisó ${piezas} piezas nuevas por WhatsApp a ${resumen.enviados} de ${resumen.destinatarios} personas (${nombreAudiencia(audiencia)})${resumen.fallidos.length ? `; ${resumen.fallidos.length} no se pudieron mandar` : ''}`;
  const r = nuevoRegistroActividad(perfil, 'catalogo', 'avisar_piezas_nuevas', conOrigen(texto, equipo), equipo);
  await setDoc(doc(db, 'auditoria', r.id), r);
}

/** Últimos 20 envíos (solo lectura). */
export function useHistorialEnvios(): EnvioPiezas[] | null {
  const [lista, setLista] = useState<EnvioPiezas[] | null>(null);
  useEffect(
    () =>
      onSnapshot(
        query(collection(db, 'avisosPiezasNuevas'), orderBy('fecha', 'desc'), limit(20)),
        s => setLista(s.docs.map(d => normalizarEnvio(d.id, d.data()))),
        () => setLista([])
      ),
    []
  );
  return lista;
}
