// Lee en vivo la configuración de cajas y la guarda (solo Administración).
// Cada cambio se aplica sobre lo que hay en el servidor en ese momento (en una
// transacción): si dos personas cambian a la vez, no se pisan.
import { useEffect } from 'react';
import { collection, doc, getDocs, onSnapshot, query, runTransaction, where, type Firestore } from '../datos/firestore';
import type { PerfilUsuario } from '../sesion/perfil';
import { conOrigen, nuevoRegistroActividad } from '../pagina/actividad';
import { COLECCION_TURNOS } from './turno';
import { DOC_CAJAS, documentoCajas, fijarCajas, normalizarCajas, type ConfigCajas, type Resultado } from './cajas';

/** Escucha brilloConfig/cajas para toda la app (una vez, en Principal). */
export function useEscucharCajas(db: Firestore) {
  useEffect(
    () => onSnapshot(doc(db, ...DOC_CAJAS), s => fijarCajas(normalizarCajas(s.exists() ? s.data() : null)), () => {}),
    [db]
  );
}

/** Cajas con un turno abierto (de cualquier día). */
export async function cajasConTurnoAbierto(db: Firestore): Promise<string[]> {
  const s = await getDocs(query(collection(db, COLECCION_TURNOS), where('estado', '==', 'abierta')));
  return [...new Set(s.docs.map(d => String(d.data().caja)))];
}

class ErrorCajas extends Error {}

/**
 * Aplica un cambio (ver cajas.ts: agregarCaja, activarCaja…) y lo guarda con
 * su registro en la bitácora. Regresa el error para mostrar, o null.
 */
export async function guardarCambioCajas(
  db: Firestore,
  cambio: (actual: ConfigCajas, abiertas: string[]) => Resultado,
  perfil: PerfilUsuario,
  equipo: string
): Promise<string | null> {
  if (perfil.rol !== 'admin') return 'Solo Administración puede cambiar las cajas.';
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return 'Sin conexión a internet. Para guardar se necesita conexión.';
  try {
    const abiertas = await cajasConTurnoAbierto(db);
    await runTransaction(db, async tx => {
      const ref = doc(db, ...DOC_CAJAS);
      const s = await tx.get(ref);
      const actual = normalizarCajas(s.exists() ? s.data() : null);
      const r = cambio(actual, abiertas);
      if (!r.ok) throw new ErrorCajas(r.error);
      const ahora = new Date();
      tx.set(ref, { ...documentoCajas(r.config), actualizado: ahora.toISOString(), por: perfil.nombre });
      const reg = nuevoRegistroActividad(perfil, 'configuracion', 'cajas', conOrigen(`Cajas: ${r.cambio}`, equipo), equipo, ahora);
      tx.set(doc(db, 'auditoria', reg.id), reg);
    });
    return null;
  } catch (e) {
    if (e instanceof ErrorCajas) return e.message;
    const code = (e as { code?: string })?.code ?? '';
    if (code === 'permission-denied') return 'Solo Administración puede cambiar las cajas.';
    if (code === 'unavailable') return 'Sin conexión. No se guardó nada; inténtalo de nuevo.';
    return 'No se pudo guardar. No se cambió nada; inténtalo de nuevo.';
  }
}
