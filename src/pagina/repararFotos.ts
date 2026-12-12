// Índice del catálogo → "Reparar fotos que no se ven" (solo Administración).
// Antes, BRILLO dejaba DENTRO del producto las galerías chicas (galeria +
// imagen, sin fotosIds). El resumen del catálogo quita las fotos, así que
// Catálogo, Productos, Compartir y la página no las encontraban. Esto las
// pasa aparte igual que hoy al guardar (guardarProducto.ts): productosFotos,
// miniatura y `fotosIds`, más el resumen y su registro en Actividad. No toca
// nada más del producto (ni precio, ni existencias, ni ultimaAccion).
import { collection, doc, getDoc, getDocs, runTransaction, type Firestore } from '../datos/firestore';
import type { PerfilUsuario } from '../sesion/perfil';
import { conOrigen, nuevoRegistroActividad } from './actividad';
import { escribirIndiceGaleria } from './galeriaAparte';
import { idsAparte, prepararGaleria, sinFotosAdentro } from './guardarProducto';
import { normalizarProducto, type FotoProducto } from './producto';
import { escribirEnResumen, partesResumenTx } from './resumenCatalogo';

type Crudo = Record<string, unknown>;

/** Las fotos que el producto trae DENTRO, si no tiene `fotosIds` con fotos (si ya lo tiene, se ve bien: no se toca). */
export function fotosDentro(datos: Crudo): FotoProducto[] {
  if (Array.isArray(datos.fotosIds) && datos.fotosIds.length) return [];
  const g = Array.isArray(datos.galeria) ? (datos.galeria as Crudo[]) : [];
  return g.filter(f => f && typeof f.src === 'string' && f.src).map((f, i) => ({ id: String(f.id ?? `foto-${i}`), src: String(f.src) }));
}

export interface FotosPorReparar { id: string; nombre: string; codigo: string; fotos: number }

/** Productos con fotos dentro y sin fotosIds (lee la colección productos, como la revisión del índice). */
export async function buscarFotosDentro(db: Firestore): Promise<FotosPorReparar[]> {
  const s = await getDocs(collection(db, 'productos'));
  return s.docs
    .map(d => ({ d, fotos: fotosDentro(d.data() as Crudo) }))
    .filter(x => x.fotos.length)
    .map(({ d, fotos }) => { const p = normalizarProducto(d.id, d.data()); return { id: d.id, nombre: p.nombre, codigo: p.codigo, fotos: fotos.length }; })
    .sort((a, b) => a.nombre.localeCompare(b.nombre));
}

/**
 * Pasa aparte las fotos de un producto. 'movidas', 'ya-estaba' (ya no
 * tenía fotos dentro) o lanza error. Si mientras tanto le cambiaron las
 * fotos, no escribe y avisa.
 */
export async function moverFotosAparte(db: Firestore, id: string, perfil: PerfilUsuario, equipo: string, ahora = new Date()): Promise<'movidas' | 'ya-estaba'> {
  const ref = doc(db, 'productos', id);
  const s = await getDoc(ref);
  if (!s.exists()) throw new Error('El producto ya no existe.');
  const fotos = fotosDentro(s.data() as Crudo);
  if (!fotos.length) return 'ya-estaba';
  const ids = fotos.map(f => f.id);
  const listas = await prepararGaleria(db, id, fotos);
  if (!listas) return 'ya-estaba';
  return runTransaction(db, async tx => {
    const snap = await tx.get(ref);
    const snapIndice = await tx.get(doc(db, 'productosFotos', id));
    if (!snap.exists()) throw new Error('El producto ya no existe.');
    const actual = snap.data() as Crudo;
    const ahoraDentro = fotosDentro(actual);
    if (!ahoraDentro.length) return 'ya-estaba' as const;
    if (ahoraDentro.map(f => f.id).join('|') !== ids.join('|')) throw new Error('Sus fotos cambiaron mientras se reparaba. Vuelve a intentarlo.');
    const partes = await partesResumenTx(tx, db);
    const nuevo = sinFotosAdentro(actual, ids);
    tx.set(ref, nuevo);
    escribirEnResumen(tx, db, partes, id, nuevo);
    escribirIndiceGaleria(tx, db, id, listas.indice, listas.miniatura, idsAparte(snapIndice.exists() ? (snapIndice.data() as Crudo) : null), ids);
    const p = normalizarProducto(id, actual);
    const reg = nuevoRegistroActividad(perfil, 'catalogo', 'fotos_aparte',
      conOrigen(`Fotos movidas aparte: ${p.nombre}${p.codigo ? ` (${p.codigo})` : ''}, ${ids.length} foto${ids.length === 1 ? '' : 's'}`, equipo), equipo, ahora);
    tx.set(doc(db, 'auditoria', reg.id), reg);
    return 'movidas' as const;
  });
}

export interface AvanceReparacion { hechos: number; total: number }
export interface ResultadoReparacion { movidos: string[]; yaEstaban: string[]; fallidos: { id: string; nombre: string; error: string }[] }

/** Repara una lista en lotes chicos; si uno falla sigue con los demás y al final dice cuáles fallaron. */
export async function repararFotos(
  db: Firestore, lista: FotosPorReparar[], perfil: PerfilUsuario, equipo: string,
  { tamanoLote = 5, alAvanzar }: { tamanoLote?: number; alAvanzar?: (a: AvanceReparacion) => void } = {}
): Promise<ResultadoReparacion> {
  const r: ResultadoReparacion = { movidos: [], yaEstaban: [], fallidos: [] };
  let hechos = 0;
  for (let i = 0; i < lista.length; i += tamanoLote) {
    await Promise.all(lista.slice(i, i + tamanoLote).map(async x => {
      try {
        const res = await moverFotosAparte(db, x.id, perfil, equipo);
        (res === 'movidas' ? r.movidos : r.yaEstaban).push(x.id);
      } catch (e) {
        r.fallidos.push({ id: x.id, nombre: x.nombre, error: String((e as Error)?.message ?? e) });
      }
      alAvanzar?.({ hechos: ++hechos, total: lista.length });
    }));
  }
  return r;
}
