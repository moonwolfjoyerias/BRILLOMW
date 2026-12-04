// Cambios al árbol de equipo desde las pantallas de BRILLO. Dónde vive el
// árbol (Firebase de MW o mi-equipo) y cómo se lee y guarda lo decide
// arbol/fuente.ts; aquí solo se traduce el resultado a mensajes y se deja el
// registro en Actividad.
import { doc, setDoc, type Firestore } from '../datos/firestore';
import type { PerfilUsuario } from '../sesion/perfil';
import { conOrigen, nuevoRegistroActividad } from '../pagina/actividad';
import type { Miembro } from './modelo';
import { conexionesBrillo, modificarArbol, type Conexiones } from './fuente';

export { leerMeta, useArbol, type EstadoArbol, type MetaArbol } from './fuente';

export type ResultadoArbol = { ok: true; aviso: string | null } | { ok: false; error: string };

/**
 * Aplica un cambio al árbol más reciente. `cambiar` modifica la lista que
 * recibe y regresa null, o un texto de error para no guardar nada.
 * Con `soloMiEquipo` se guarda solo en mi-equipo (contraseñas de vista).
 */
export async function cambiarArbol(
  dbPortal: Firestore,
  cambiar: (miembros: Miembro[]) => string | null | void,
  tipo: 'arbol' | 'puntos' | 'pagos',
  perfil: PerfilUsuario,
  equipo: string,
  /** descripcion puede ser una función: se arma DESPUÉS de guardar (con lo que de verdad cambió). */
  actividad: { accion: string; descripcion: string | (() => string) },
  opciones: { soloMiEquipo?: boolean; conexiones?: Conexiones } = {}
): Promise<ResultadoArbol> {
  let aviso: string | null = null;
  try {
    const ahora = new Date().toISOString();
    const r = await modificarArbol(
      cambiar,
      {
        ...(tipo !== 'pagos' ? { meta: m => { if (tipo === 'arbol') m.lastTreeUpdate = ahora; else m.lastPointsUpdate = ahora; } } : {}),
        ...(opciones.soloMiEquipo ? { destino: 'mi-equipo' as const } : {})
      },
      opciones.conexiones ?? conexionesBrillo()
    );
    aviso = r.aviso;
  } catch (e) {
    const m = (e as Error)?.message;
    return { ok: false, error: m && !/permission|network|unavailable|offline/i.test(m) ? m : 'No se pudo guardar el árbol. Revisa la conexión e inténtalo de nuevo.' };
  }
  try {
    const reg = nuevoRegistroActividad(perfil, 'arbol_equipo', actividad.accion, conOrigen(typeof actividad.descripcion === 'function' ? actividad.descripcion() : actividad.descripcion, equipo), equipo);
    await setDoc(doc(dbPortal, 'auditoria', reg.id), reg);
  } catch {
    // El árbol ya quedó guardado; el registro no es indispensable.
  }
  return { ok: true, aviso };
}
