// Resumen del catálogo de la página: `catalogoResumen/p0…pN` guarda todos
// los productos (sin fotos) en pocos documentos para que abrir el catálogo
// cueste ~12 lecturas en vez de una por producto (ver "RESUMEN DEL
// CATÁLOGO" en js/catalogo-firestore-sync.js de la página).
// `catalogoMeta/resumen` dice en cuántas partes está.
//
// Cada vez que BRILLO cambia un producto (venta, apartado, stock, alta o
// edición) escribe aquí el producto tal como quedó, en la misma
// transacción o lote. Así el catálogo de la página ve la existencia
// correcta sin tener que leer el producto aparte. Si ya existe el catálogo
// público (catalogoMeta/publico), también lo mantiene al día.
import { deleteField, doc, getDoc, runTransaction, type Firestore, type Transaction, type WriteBatch } from '../datos/firestore';
import { escribirEnCatalogoPublico } from './catalogoPublico';

export const COL_RESUMEN = 'catalogoResumen';
const CAMPOS_FOTO = ['galeria', 'imagen', 'fotosEditadas'];

/** Misma parte que calcula la página (parteResumenCatalogo). */
export function parteResumen(productoId: string, partes: number): string {
  const texto = String(productoId);
  let hash = 0;
  for (let i = 0; i < texto.length; i++) hash = (hash * 31 + texto.charCodeAt(i)) >>> 0;
  return 'p' + (hash % partes);
}

/** El producto sin fotos, como va en el resumen. */
export function productoLigero(p: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(p)) if (!CAMPOS_FOTO.includes(k) && v !== undefined) out[k] = v;
  return out;
}

const metaRef = (db: Firestore) => doc(db, 'catalogoMeta', 'resumen');
const metaPublicoRef = (db: Firestore) => doc(db, 'catalogoMeta', 'publico');
const partesDe = (d: Record<string, unknown> | undefined) => {
  const n = Number(d?.partes);
  return Number.isInteger(n) && n > 0 ? n : null;
};

/**
 * En cuántas partes está el resumen (catalogoMeta/resumen) y el catálogo
 * público (catalogoMeta/publico). Cada uno es null si no existe; si no
 * existe ninguno, todo es null y no se escribe nada.
 */
export interface PartesCatalogo { resumen: number | null; publico: number | null }

const armar = (resumen: number | null, publico: number | null): PartesCatalogo | null =>
  resumen || publico ? { resumen, publico } : null;

/** Partes leídas dentro de la transacción (antes de cualquier escritura); null si no hay ni resumen ni catálogo público. */
export async function partesResumenTx(tx: Transaction, db: Firestore): Promise<PartesCatalogo | null> {
  const leer = async (ref: ReturnType<typeof metaRef>) => {
    try {
      const s = await tx.get(ref);
      return s.exists() ? partesDe(s.data()) : null;
    } catch {
      return null;
    }
  };
  const resumen = await leer(metaRef(db));
  const publico = await leer(metaPublicoRef(db));
  return armar(resumen, publico);
}

/** Igual, fuera de transacción (para lotes). */
export async function partesResumen(db: Firestore): Promise<PartesCatalogo | null> {
  const leer = async (ref: ReturnType<typeof metaRef>) => {
    try {
      const s = await getDoc(ref);
      return s.exists() ? partesDe(s.data()) : null;
    } catch {
      return null;
    }
  };
  const [resumen, publico] = await Promise.all([leer(metaRef(db)), leer(metaPublicoRef(db))]);
  return armar(resumen, publico);
}

/** Ids que se pueden escribir como ruta "productos.<id>" sin ambigüedad. */
const idSeguro = (id: string) => /^[A-Za-z0-9_-]+$/.test(id);

/**
 * Escribe el producto completo (o lo quita con `null`) en su parte del
 * resumen y, si existe el catálogo público, también ahí (solo lo que ven
 * las páginas públicas; ver catalogoPublico.ts). Sin ninguno de los dos, o
 * con un id raro, no hace nada.
 */
export function escribirEnResumen(
  w: Pick<Transaction, 'set'> | Pick<WriteBatch, 'set'>,
  db: Firestore,
  partes: PartesCatalogo | null,
  id: string,
  producto: Record<string, unknown> | null
) {
  if (!partes || !idSeguro(id)) return;
  if (partes.resumen) {
    const valor = producto ? productoLigero({ ...producto, id }) : deleteField();
    (w as Transaction).set(doc(db, COL_RESUMEN, parteResumen(id, partes.resumen)), { productos: { [id]: valor } }, { mergeFields: [`productos.${id}`] });
  }
  if (partes.publico) escribirEnCatalogoPublico(w, db, partes.publico, id, producto);
}

/**
 * Quita del resumen los productos que ya no existen (se eliminaron pero
 * quedaron en el resumen: BRILLO los seguía mostrando y no se podían
 * cobrar ni editar). Solo quita los que de verdad ya no están en
 * `productos`. Regresa cuántos quitó; nunca lanza error.
 */
export async function quitarFantasmasDelResumen(db: Firestore, ids: string[]): Promise<number> {
  const unicos = [...new Set(ids.filter(id => id && idSeguro(id)))];
  if (!unicos.length) return 0;
  try {
    return await runTransaction(db, async tx => {
      const snaps = await Promise.all(unicos.map(id => tx.get(doc(db, 'productos', id))));
      const partes = await partesResumenTx(tx, db);
      const faltan = unicos.filter((_, i) => !snaps[i].exists());
      faltan.forEach(id => escribirEnResumen(tx, db, partes, id, null));
      return partes?.resumen ? faltan.length : 0;
    });
  } catch {
    return 0;
  }
}
