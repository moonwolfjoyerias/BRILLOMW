// Foto propia de una variante (sin límite de variantes): cada una se guarda
// en su propio documento, aparte de la galería del producto (que sigue con
// máximo 5 fotos). La variante lleva `fotoId: 'propia'` y la página la lee de
// productosFotosVariantes/{productoId}__{varianteId}.
import { doc, getDoc, writeBatch, type Firestore } from '../datos/firestore';

export const FOTO_PROPIA = 'propia';
export const COL_FOTOS_VARIANTES = 'productosFotosVariantes';
export const idFotoVariante = (productoId: string, varianteId: string) => `${productoId}__${varianteId}`;

export async function guardarFotosVariantes(db: Firestore, productoId: string, fotos: Record<string, string>): Promise<string | null> {
  const ids = Object.keys(fotos);
  if (!ids.length) return null;
  try {
    const lote = writeBatch(db);
    ids.forEach(varianteId => lote.set(doc(db, COL_FOTOS_VARIANTES, idFotoVariante(productoId, varianteId)), { productoId, varianteId, src: fotos[varianteId] }));
    await lote.commit();
    return null;
  } catch {
    return 'El producto se guardó, pero no se pudieron subir las fotos de las variantes. Vuelve a intentarlo.';
  }
}

export async function leerFotoVariante(db: Firestore, productoId: string, varianteId: string): Promise<string | null> {
  try {
    const s = await getDoc(doc(db, COL_FOTOS_VARIANTES, idFotoVariante(productoId, varianteId)));
    return s.exists() ? String(s.data().src || '') || null : null;
  } catch {
    return null;
  }
}
