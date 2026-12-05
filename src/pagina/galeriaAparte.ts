// Galerías grandes (sin límite de fotos). Una galería que cabe en un solo
// documento se guarda como siempre. Si no cabe:
//   productosFotos/{id}                 → { galeria: [primera foto], aparte: true, fotos: [ids en orden] }
//   productosFotosGaleria/{id}__{fotoId} → { productoId, fotoId, src }   (una foto por documento)
//   productosMiniaturas/{id}            → { src }                         (foto principal chica)
// y el producto solo trae `fotosIds` (sin fotos adentro). Misma forma que
// repartirGaleriaProducto() / galeriaDesdeDocumento() de la página
// (js/catalogo-variantes-modelo.js): si cambia uno, cambia el otro.
import { doc, getDoc, writeBatch, type Firestore, type Transaction, type WriteBatch } from '../datos/firestore';
import { GALERIA_TAMANO_MAX } from './opciones';
import type { FotoProducto } from './producto';

export const COL_FOTOS_GALERIA = 'productosFotosGaleria';
export const idFotoGaleria = (productoId: string, fotoId: string) => `${productoId}__${fotoId}`;

const pesoDe = (g: FotoProducto[]) => g.reduce((s, f) => s + (f.src?.length || 0), 0);

/** ¿La galería ya no cabe dentro del producto? */
export const galeriaGrande = (g: FotoProducto[]) => pesoDe(g) > GALERIA_TAMANO_MAX;

/** El índice de productosFotos/{id} y las fotos que van en su propio documento. */
export function repartirGaleria(galeria: FotoProducto[]): { indice: Record<string, unknown>; aparte: FotoProducto[] } {
  if (!galeriaGrande(galeria)) return { indice: { galeria }, aparte: [] };
  return { indice: { galeria: galeria.slice(0, 1), aparte: true, fotos: galeria.map(f => f.id) }, aparte: galeria.slice(1) };
}

const limpia = (f: unknown, i: number): FotoProducto | null => {
  const x = f as { id?: unknown; src?: unknown } | null;
  return x && typeof x.src === 'string' && x.src ? { id: String(x.id ?? `foto-${i}`), src: x.src } : null;
};

/** Galería completa a partir del documento de productosFotos (con o sin fotos aparte). */
export async function galeriaDeDocumento(db: Firestore, productoId: string, datos: Record<string, unknown> | undefined): Promise<FotoProducto[]> {
  const dentro = (Array.isArray(datos?.galeria) ? (datos!.galeria as unknown[]) : []).map(limpia).filter((f): f is FotoProducto => !!f);
  if (!datos?.aparte || !Array.isArray(datos.fotos)) return dentro;
  const porId = new Map(dentro.map(f => [f.id, f]));
  const orden = (datos.fotos as unknown[]).map(String);
  const faltan = orden.filter(id => !porId.has(id));
  const snaps = await Promise.all(faltan.map(id => getDoc(doc(db, COL_FOTOS_GALERIA, idFotoGaleria(productoId, id)))));
  snaps.forEach((s, i) => { const src = s.exists() ? s.data().src : null; if (typeof src === 'string' && src) porId.set(faltan[i], { id: faltan[i], src }); });
  return orden.map(id => porId.get(id)).filter((f): f is FotoProducto => !!f);
}

/** Lee la galería del servidor (productosFotos/{id}). */
export async function leerGaleriaServidor(db: Firestore, productoId: string): Promise<FotoProducto[]> {
  const s = await getDoc(doc(db, 'productosFotos', productoId));
  return s.exists() ? galeriaDeDocumento(db, productoId, s.data()) : [];
}

/** Escribe las fotos que van aparte, en lotes de ~5 MB (antes que el producto). */
export async function escribirFotosAparte(db: Firestore, productoId: string, fotos: FotoProducto[]): Promise<void> {
  for (let i = 0; i < fotos.length;) {
    const lote = writeBatch(db);
    let peso = 0;
    for (; i < fotos.length && (peso === 0 || peso + fotos[i].src.length < 5000000); i++) {
      lote.set(doc(db, COL_FOTOS_GALERIA, idFotoGaleria(productoId, fotos[i].id)), { productoId, fotoId: fotos[i].id, src: fotos[i].src });
      peso += fotos[i].src.length;
    }
    await lote.commit();
  }
}

/** Índice, miniatura y borrado de las fotos aparte que ya no están (dentro de la transacción o lote del producto). */
export function escribirIndiceGaleria(
  w: Pick<Transaction, 'set' | 'delete'> | Pick<WriteBatch, 'set' | 'delete'>,
  db: Firestore,
  productoId: string,
  indice: Record<string, unknown>,
  miniatura: string,
  idsAntes: string[],
  idsAhora: string[]
) {
  const t = w as Transaction;
  t.set(doc(db, 'productosFotos', productoId), indice);
  if (miniatura) t.set(doc(db, 'productosMiniaturas', productoId), { src: miniatura });
  idsAntes.filter(id => !idsAhora.includes(id)).forEach(id => t.delete(doc(db, COL_FOTOS_GALERIA, idFotoGaleria(productoId, id))));
}

/** Miniatura (360 px, como la página) de una foto en data URL; '' si no se pudo. */
export function miniaturaDe(src: string): Promise<string> {
  if (!src || !src.startsWith('data:') || typeof document === 'undefined') return Promise.resolve(src || '');
  return new Promise(resolve => {
    const img = new Image();
    img.onerror = () => resolve('');
    img.onload = () => {
      const escala = Math.min(1, 360 / Math.max(img.width, img.height));
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(img.width * escala));
      c.height = Math.max(1, Math.round(img.height * escala));
      c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
      try { resolve(c.toDataURL('image/jpeg', 0.7)); } catch { resolve(''); }
    };
    img.src = src;
  });
}
