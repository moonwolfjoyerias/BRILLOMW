// Alertas de seguridad (brilloAlertasSeguridad): las escribe solo el servidor
// (Cloud Functions del portal: stock sin movimiento y árbol sospechoso).
// Administración las lee y las marca como revisadas; nada más (reglas).
import { useEffect, useState } from 'react';
import { collection, doc, onSnapshot, updateDoc, type Firestore } from '../datos/firestore';

export const COL_ALERTAS = 'brilloAlertasSeguridad';

export interface CambioArbol { personaId: string; nombre?: string; mes: string; antes: number; despues: number }
export interface AlertaSeguridad {
  id: string;
  tipo: string;
  /** Quién lo hizo (nombre si se conoce, si no el uid). */
  quien: string;
  /** Qué pasó, en palabras. */
  que: string;
  /** Cuándo (ISO). */
  en: string;
  revisada: boolean;
  revisadaPor: string;
}

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : Number(v) || 0);
const fmt = (n: number) => n.toLocaleString('es-MX');
const fecha = (v: unknown): string => {
  if (typeof v === 'string') return v;
  const t = v as { toDate?: () => Date } | null;
  return t && typeof t.toDate === 'function' ? t.toDate().toISOString() : '';
};

/** El "qué" de cada tipo de alerta. */
export function textoAlerta(d: Record<string, unknown>): string {
  if (d.tipo === 'stock_sin_movimiento') {
    const v = d.varianteId ? ` (variante ${String(d.varianteId)})` : '';
    return `Cambió el stock del producto ${String(d.productoId ?? '¿?')}${v} de ${fmt(num(d.antes))} a ${fmt(num(d.despues))} sin registrar un movimiento.`;
  }
  if (d.tipo === 'arbol_sospechoso') {
    const cambios = Array.isArray(d.cambios) ? (d.cambios as CambioArbol[]) : [];
    const lista = cambios.slice(0, 3).map(c => `${c.nombre || c.personaId} ${c.mes}: ${fmt(num(c.antes))} → ${fmt(num(c.despues))}`).join('; ');
    const motivo = typeof d.motivo === 'string' && d.motivo ? `${d.motivo}. ` : '';
    const mas = cambios.length > 3 ? ` y ${cambios.length - 3} más` : '';
    return `Árbol de equipo: ${motivo}Cambió los puntos de ${num(d.personasCambiadas) || cambios.length} persona(s)${lista ? `: ${lista}${mas}` : ''}.`;
  }
  return `Alerta "${String(d.tipo ?? 'desconocida')}".`;
}

export function leerAlerta(id: string, d: Record<string, unknown>): AlertaSeguridad {
  const nombre = typeof d.nombre === 'string' && d.nombre ? d.nombre : '';
  return {
    id,
    tipo: String(d.tipo ?? ''),
    quien: nombre || (typeof d.uid === 'string' && d.uid ? `cuenta ${d.uid}` : 'desconocido'),
    que: textoAlerta(d),
    en: fecha(d.en),
    revisada: d.revisada === true,
    revisadaPor: typeof d.revisadaPor === 'string' ? d.revisadaPor : ''
  };
}

/** Sin revisar primero; dentro, más nuevas primero. */
export const ordenarAlertas = (a: AlertaSeguridad[]) =>
  [...a].sort((x, y) => Number(x.revisada) - Number(y.revisada) || y.en.localeCompare(x.en));

export const sinRevisar = (a: AlertaSeguridad[] | null) => (a ?? []).filter(x => !x.revisada).length;

/** Escucha las alertas (solo Administración: `activo` false no lee nada). */
export function useAlertasSeguridad(db: Firestore, activo: boolean): AlertaSeguridad[] | null {
  const [alertas, setAlertas] = useState<AlertaSeguridad[] | null>(null);
  useEffect(() => {
    if (!activo) { setAlertas([]); return; }
    return onSnapshot(
      collection(db, COL_ALERTAS),
      s => setAlertas(ordenarAlertas(s.docs.map(d => leerAlerta(d.id, d.data())))),
      () => setAlertas([])
    );
  }, [db, activo]);
  return alertas;
}

/** Marcar como revisada: solo estos tres campos (las reglas no dejan cambiar nada más). */
export async function marcarRevisada(db: Firestore, id: string, quien: string): Promise<string | null> {
  try {
    await updateDoc(doc(db, COL_ALERTAS, id), { revisada: true, revisadaPor: quien, revisadaEn: new Date().toISOString() });
    return null;
  } catch {
    return 'No se pudo marcar como revisada. Revisa tu conexión.';
  }
}
