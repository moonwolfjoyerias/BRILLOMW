// Líder por omisión: todas las emprendedoras y líderes deben tener líder.
// Admin elige a una (brilloConfig/plan.liderPorOmision); quien no tenga
// líder (nuevas, importadas, reactivadas o de un equipo reasignado "sin
// líder") queda debajo de ella. Solo ella puede no tener líder.
// La página usa el mismo dato al aprobar inscripciones sin líder.
import { useEffect, useState } from 'react';
import { doc, onSnapshot, setDoc, writeBatch, type Firestore } from '../datos/firestore';
import type { PerfilUsuario } from '../sesion/perfil';
import { nuevoRegistroActividad, conOrigen } from '../pagina/actividad';
import type { PersonaAdmin } from './modelo';

export const DOC_PLAN = ['brilloConfig', 'plan'] as const;

export function useLiderPorOmision(db: Firestore): string | null | undefined {
  const [id, setId] = useState<string | null | undefined>(undefined);
  useEffect(() => onSnapshot(doc(db, ...DOC_PLAN), s => setId(s.exists() ? (s.data().liderPorOmision as string) || null : null), () => setId(null)), [db]);
  return id;
}

export async function guardarLiderPorOmision(db: Firestore, liderId: string, perfil: PerfilUsuario): Promise<string | null> {
  if (perfil.rol !== 'admin') return 'Solo Administración elige la líder por omisión.';
  try {
    await setDoc(doc(db, ...DOC_PLAN), { liderPorOmision: liderId, actualizadoEn: new Date().toISOString(), actualizadoPor: perfil.nombre }, { merge: true });
    return null;
  } catch {
    return 'No se pudo guardar. Revisa la conexión.';
  }
}

/** Quiénes no tienen líder (sin contar a la líder por omisión ni a las de baja). */
export const sinLider = (personas: PersonaAdmin[], liderId: string) =>
  personas.filter(p => !p.liderId && p.id !== liderId && p.estado !== 'baja');

/** Pone debajo de la líder por omisión a todas las que no tienen líder. */
export async function asignarSinLider(db: Firestore, personas: PersonaAdmin[], liderId: string, perfil: PerfilUsuario, equipo: string): Promise<number> {
  const faltan = sinLider(personas, liderId);
  if (!faltan.length || !personas.some(p => p.id === liderId)) return 0;
  for (let i = 0; i < faltan.length; i += 400) {
    const b = writeBatch(db);
    faltan.slice(i, i + 400).forEach(p => b.update(doc(db, 'personas', p.id), { liderId }));
    await b.commit();
  }
  const lider = personas.find(p => p.id === liderId);
  const reg = nuevoRegistroActividad(perfil, 'emprendedoras', 'asignar_lider_por_omision', conOrigen(`${faltan.length} persona(s) sin líder quedaron debajo de ${lider ? [lider.nombre, lider.apellidos].filter(Boolean).join(' ') : liderId} (líder por omisión)`, equipo), equipo, new Date());
  await setDoc(doc(db, 'auditoria', reg.id), reg);
  return faltan.length;
}
