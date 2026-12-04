// Cambios al árbol de equipo desde las pantallas de BRILLO. Cómo se lee y
// guarda el árbol (solo en la Firebase de MW) lo decide arbol/fuente.ts; aquí
// solo se traduce el resultado a mensajes y se deja el registro en Actividad.
import { doc, setDoc, type Firestore } from '../datos/firestore';
import type { PerfilUsuario } from '../sesion/perfil';
import { conOrigen, nuevoRegistroActividad } from '../pagina/actividad';
import type { Miembro } from './modelo';
import { conexionesBrillo, esErrorLecturaArbol, modificarArbol, type Conexiones } from './fuente';

export { leerMeta, useArbol, type EstadoArbol, type MetaArbol } from './fuente';

export const SIN_PERMISO_GUARDAR_ARBOL = 'Tu cuenta no tiene permiso para guardar el árbol en la Firebase de MW. No se guardó nada; avisa a Administración.';

export type ResultadoArbol = { ok: true } | { ok: false; error: string };

/**
 * Aplica un cambio al árbol más reciente. `cambiar` modifica la lista que
 * recibe y regresa null, o un texto de error para no guardar nada.
 */
export async function cambiarArbol(
  dbPortal: Firestore,
  cambiar: (miembros: Miembro[]) => string | null | void,
  tipo: 'arbol' | 'puntos' | 'pagos',
  perfil: PerfilUsuario,
  equipo: string,
  /** descripcion puede ser una función: se arma DESPUÉS de guardar (con lo que de verdad cambió). */
  actividad: { accion: string; descripcion: string | (() => string) },
  opciones: { conexiones?: Conexiones } = {}
): Promise<ResultadoArbol> {
  try {
    const ahora = new Date().toISOString();
    await modificarArbol(
      cambiar,
      tipo !== 'pagos' ? { meta: m => { if (tipo === 'arbol') m.lastTreeUpdate = ahora; else m.lastPointsUpdate = ahora; } } : {},
      opciones.conexiones ?? conexionesBrillo()
    );
  } catch (e) {
    const m = (e as Error)?.message;
    const code = String((e as { code?: string })?.code ?? '');
    // Sin permiso para ESCRIBIR (la lectura ya trae su propio texto): decirlo, no culpar a la conexión.
    if (/permission/i.test(code) && !esErrorLecturaArbol(e)) return { ok: false, error: SIN_PERMISO_GUARDAR_ARBOL };
    return { ok: false, error: m && !/permission|network|unavailable|offline/i.test(m) ? m : 'No se pudo guardar el árbol. Revisa la conexión e inténtalo de nuevo.' };
  }
  try {
    const reg = nuevoRegistroActividad(perfil, 'arbol_equipo', actividad.accion, conOrigen(typeof actividad.descripcion === 'function' ? actividad.descripcion() : actividad.descripcion, equipo), equipo);
    await setDoc(doc(dbPortal, 'auditoria', reg.id), reg);
  } catch {
    // El árbol ya quedó guardado; el registro no es indispensable.
  }
  return { ok: true };
}
