// Huellas de los deseos pendientes (huellasDeseos) y sus fotos
// (listaDeseosFotos, las sube la e/l desde la página). Solo cuentas
// internas leen y escriben huellasDeseos (ver reglas). Ver ./parecidos.ts.
import { useEffect, useState } from 'react';
import { collection, doc, getDoc, getDocs, sistema, type Firestore } from '../datos/firestore';
import {
  COL_FOTOS_DESEOS, COL_HUELLAS_DESEOS, faltaHuellaDeseo, fotoIdDe, huellaDeFoto, huellaDeTexto, idHuellaDeseo, type HuellaDeseo
} from './parecidos';
import type { SolicitudDeseo } from './modelo';

const idSeguro = (id: string) => /^[A-Za-z0-9_-]+$/.test(id);

export async function leerHuellasDeseos(db: Firestore): Promise<Map<string, HuellaDeseo>> {
  const s = await getDocs(collection(db, COL_HUELLAS_DESEOS));
  return new Map(s.docs.map(d => [d.id, d.data() as HuellaDeseo]));
}

export async function guardarHuellasDeseos(db: Firestore, huellas: HuellaDeseo[]): Promise<void> {
  const validas = huellas.filter(h => idSeguro(idHuellaDeseo(h.deseoId, h.piezaId)));
  for (let i = 0; i < validas.length; i += 400) {
    const lote = sistema.writeBatch(db);
    validas.slice(i, i + 400).forEach(h => lote.set(doc(db, COL_HUELLAS_DESEOS, idHuellaDeseo(h.deseoId, h.piezaId)), h));
    await lote.commit();
  }
}

/** La foto de una pieza del deseo (data URL) o '' si no hay. */
const cacheFotos = new Map<string, Promise<string>>();
export function leerFotoDeseo(db: Firestore, fotoId: string): Promise<string> {
  if (!fotoId || !idSeguro(fotoId)) return Promise.resolve('');
  if (!cacheFotos.has(fotoId)) {
    cacheFotos.set(fotoId, getDoc(doc(db, COL_FOTOS_DESEOS, fotoId))
      .then(s => {
        const src = s.exists() ? s.data().src : '';
        return typeof src === 'string' && /^data:image\/(jpeg|png|webp);/.test(src) ? src : '';
      })
      .catch(() => { cacheFotos.delete(fotoId); return ''; }));
  }
  return cacheFotos.get(fotoId)!;
}

export const esPendiente = (s: SolicitudDeseo) => s.estado === 'pendiente' || s.estado === 'en_seguimiento';

/**
 * Saca y guarda las huellas que faltan de las solicitudes pendientes. Las de
 * texto se sacan al momento; las de foto con `deFoto` (el modelo del Web
 * Worker). Si una foto falla, esa pieza se compara por palabras.
 */
export async function completarHuellas(
  db: Firestore,
  solicitudes: SolicitudDeseo[],
  actuales: Map<string, HuellaDeseo>,
  deFoto: (src: string) => Promise<string>,
  ahora = new Date()
): Promise<{ huellas: Map<string, HuellaDeseo>; nuevas: number }> {
  const nuevas: HuellaDeseo[] = [];
  for (const s of solicitudes.filter(esPendiente)) {
    for (const p of s.piezas) {
      const id = idHuellaDeseo(s.id, p.id);
      if (!faltaHuellaDeseo(p, actuales.get(id))) continue;
      const fotoId = fotoIdDe(p);
      let h: HuellaDeseo = huellaDeTexto(s.id, p, ahora);
      if (fotoId) {
        const src = await leerFotoDeseo(db, fotoId);
        if (src) {
          try { h = huellaDeFoto(s.id, p, await deFoto(src), ahora); } catch { /* se queda con las palabras */ }
        }
      }
      // Una de texto que ya estaba igual (foto que no se pudo leer) no se vuelve a guardar.
      const antes = actuales.get(id);
      if (h.tipo === 'texto' && antes?.tipo === 'texto' && antes.palabras.join(' ') === h.palabras.join(' ') && antes.version === h.version) continue;
      nuevas.push(h);
    }
  }
  const huellas = new Map(actuales);
  nuevas.forEach(h => huellas.set(idHuellaDeseo(h.deseoId, h.piezaId), h));
  if (nuevas.length) await guardarHuellasDeseos(db, nuevas);
  return { huellas, nuevas: nuevas.length };
}

/** Huella de imagen con el modelo del aparato (Web Worker de la búsqueda por foto). */
export async function huellaDeFotoEnAparato(src: string): Promise<string> {
  const c = await import('../busquedaFoto/cliente');
  await c.prepararModelo();
  return c.huellaDeImagen(await c.imagenDeSrc(src));
}

/**
 * Huellas de los deseos: al abrir las lee y completa las que faltan.
 * `estado` dice si se están sacando (para un aviso discreto).
 */
export function useHuellasDeseos(db: Firestore, solicitudes: SolicitudDeseo[] | null) {
  const [huellas, setHuellas] = useState<Map<string, HuellaDeseo>>(new Map());
  const [estado, setEstado] = useState<'cargando' | 'sacando' | 'listo' | 'error'>('cargando');
  const llave = solicitudes ? solicitudes.filter(esPendiente).map(s => `${s.id}:${s.piezas.map(p => `${p.id}/${fotoIdDe(p)}/${p.producto}`).join(',')}`).join('|') : null;
  useEffect(() => {
    if (llave === null || !solicitudes) return;
    let vivo = true;
    void (async () => {
      try {
        const actuales = await leerHuellasDeseos(db);
        if (!vivo) return;
        setHuellas(actuales);
        setEstado('sacando');
        const r = await completarHuellas(db, solicitudes, actuales, huellaDeFotoEnAparato);
        if (vivo) { setHuellas(r.huellas); setEstado('listo'); }
      } catch {
        if (vivo) setEstado('error');
      }
    })();
    return () => { vivo = false; };
  }, [db, llave]); // eslint-disable-line react-hooks/exhaustive-deps
  return { huellas, estado };
}
