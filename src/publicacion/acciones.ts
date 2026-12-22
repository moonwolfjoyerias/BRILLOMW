// Publicación del día: leer las publicaciones recientes (para no repetir) y
// guardar la de hoy con su registro en la Bitácora, en un solo lote.
import { collection, doc, getDocs, query, where, writeBatch, type Firestore } from '../datos/firestore';
import type { PerfilUsuario } from '../sesion/perfil';
import { conOrigen, nuevoRegistroActividad } from '../pagina/actividad';
import { COL_PUBLICACIONES, DIAS_RECIENTE, nuevaPublicacion, textoBitacora, type Publicacion } from './modelo';

export async function leerPublicacionesRecientes(db: Firestore, ahora = new Date(), dias = DIAS_RECIENTE): Promise<Publicacion[]> {
  const desde = new Date(ahora.getTime() - dias * 86_400_000).toISOString();
  const s = await getDocs(query(collection(db, COL_PUBLICACIONES), where('fecha', '>=', desde)));
  return s.docs.map(d => {
    const x = d.data() as Partial<Publicacion>;
    return { id: d.id, fecha: String(x.fecha ?? ''), por: String(x.por ?? ''), piezas: Array.isArray(x.piezas) ? x.piezas.map(String) : [] };
  });
}

/** Guarda la publicación (solo las piezas que sí se mandaron) y la Bitácora. null = listo. */
export async function guardarPublicacion(db: Firestore, perfil: PerfilUsuario, equipo: string, piezas: string[], ahora = new Date()): Promise<string | null> {
  if (!piezas.length) return null;
  const pub = nuevaPublicacion(piezas, perfil.nombre, ahora);
  try {
    const lote = writeBatch(db);
    const { id, ...datos } = pub;
    lote.set(doc(db, COL_PUBLICACIONES, id), datos);
    const reg = nuevoRegistroActividad(perfil, 'catalogo', 'publicacion_del_dia', conOrigen(textoBitacora(pub.piezas.length), equipo), equipo, ahora);
    lote.set(doc(db, 'auditoria', reg.id), reg);
    await lote.commit();
    return null;
  } catch (e) {
    const m = String((e as Error)?.message ?? e);
    return /permission/i.test(m) ? 'Firebase no dejó guardar la publicación (sin permiso).' : 'No se pudo guardar la publicación; las piezas sí se mandaron.';
  }
}
