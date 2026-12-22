// Después de guardar un producto: su huella para la búsqueda por foto.
// - Fotos nuevas → huella nueva de la miniatura (en el worker, sin mandar la foto fuera).
// - Sin fotos nuevas → solo se ponen al día tipo, color y material de su huella.
// - Sin fotos o eliminado → se quita su huella.
// Nunca detiene ni cambia el guardado: si algo falla, "Generar huellas que
// faltan" (Admin → Catálogo) la pone después.
import type { Firestore } from '../datos/firestore';
import { actualizarMetaHuella, entradaHuella, guardarHuellas, quitarHuella } from './huellasCatalogo';

type ProductoHuella = { id: string; categoria?: string; subcategoria?: string; colorOro?: string; material?: string; variantes?: readonly unknown[] };
export type CambioFotos = { miniatura: string; fotoId: string } | 'quitar' | null;

export async function huellaTrasGuardar(db: Firestore, p: ProductoHuella, fotos: CambioFotos): Promise<void> {
  if (fotos === 'quitar') { await quitarHuella(db, p.id); return; }
  if (fotos && fotos.miniatura && fotos.fotoId) {
    if (typeof Worker === 'undefined' || typeof document === 'undefined') return;
    const { huellaDeImagen, imagenDeSrc, ponerPiezaEnIndice } = await import('./cliente');
    const huella = await huellaDeImagen(await imagenDeSrc(fotos.miniatura));
    const e = entradaHuella(p, fotos.fotoId, huella);
    await guardarHuellas(db, [e]);
    void ponerPiezaEnIndice(e).catch(() => undefined);
    return;
  }
  await actualizarMetaHuella(db, p);
}

/** Lanza la huella en segundo plano (no espera ni falla). */
export function huellaEnSegundoPlano(db: Firestore, p: ProductoHuella, fotos: CambioFotos) {
  void huellaTrasGuardar(db, p, fotos).catch(() => undefined);
}
