// "Link para apartar" (Productos → Inventario e incompletos): piezas que NO
// están en el catálogo se apartan solo con un link
// mwjoyeriayaccesorios.com/apartar?l=<token>. El token es aleatorio (no es el
// productoId) y vive en linksPieza/{token} (reglas del portal: solo personal
// interno; la página lo resuelve con la función piezaPorLink). No cambia
// mostrarEnCatalogo: la pieza sigue fuera del catálogo.
import { useEffect, useState } from 'react';
import { collection, doc, getDocs, limit, onSnapshot, query, runTransaction, setDoc, where, type Firestore } from '../datos/firestore';
import type { PerfilUsuario } from '../sesion/perfil';

export const COL_LINKS_PIEZA = 'linksPieza';
export const urlLinkPieza = (token: string) => `https://mwjoyeriayaccesorios.com/apartar?l=${encodeURIComponent(token)}`;

export interface LinkPieza { productoId: string; activo: boolean; creadoPor: string; creadoEn: string; apagadoPor?: string; apagadoEn?: string }

const ALFABETO = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
/** Token aleatorio de 22 caracteres (letras y números; ~128 bits). */
export function tokenAleatorio(largo = 22, azar: (n: number) => Uint8Array = n => crypto.getRandomValues(new Uint8Array(n))): string {
  const bytes = azar(largo);
  let t = '';
  for (let i = 0; i < largo; i++) t += ALFABETO[bytes[i] % ALFABETO.length];
  return t;
}

/** Link activo de la pieza (o null). */
export async function linkActivoDe(db: Firestore, productoId: string): Promise<{ token: string; link: LinkPieza } | null> {
  const s = await getDocs(query(collection(db, COL_LINKS_PIEZA), where('productoId', '==', productoId), where('activo', '==', true), limit(1)));
  const d = s.docs[0];
  return d ? { token: d.id, link: d.data() as LinkPieza } : null;
}

type ResultadoLink = { ok: true; token: string; nuevo: boolean } | { ok: false; error: string };
// Si se pide dos veces a la vez (doble toque, o React en desarrollo) se comparte
// la misma petición: así no salen dos links activos para la misma pieza.
const enCurso = new Map<string, Promise<ResultadoLink>>();

/** Reutiliza el link activo de la pieza o crea uno nuevo. Cualquier personal interno. */
export function crearOReutilizarLink(db: Firestore, productoId: string, perfil: Pick<PerfilUsuario, 'nombre'>, ahora = new Date()): Promise<ResultadoLink> {
  const ya = enCurso.get(productoId);
  if (ya) return ya;
  const p = crear(db, productoId, perfil, ahora).finally(() => enCurso.delete(productoId));
  enCurso.set(productoId, p);
  return p;
}

async function crear(db: Firestore, productoId: string, perfil: Pick<PerfilUsuario, 'nombre'>, ahora: Date): Promise<ResultadoLink> {
  try {
    const ya = await linkActivoDe(db, productoId);
    if (ya) return { ok: true, token: ya.token, nuevo: false };
    const token = tokenAleatorio();
    const link: LinkPieza = { productoId, activo: true, creadoPor: perfil.nombre, creadoEn: ahora.toISOString() };
    await setDoc(doc(db, COL_LINKS_PIEZA, token), link);
    return { ok: true, token, nuevo: true };
  } catch {
    return { ok: false, error: 'No se pudo crear el link. Revisa la conexión e inténtalo de nuevo.' };
  }
}

/** Apaga el link (activo false, quién y cuándo). La página ya no muestra la pieza. */
export async function apagarLink(db: Firestore, token: string, perfil: Pick<PerfilUsuario, 'nombre'>, ahora = new Date()): Promise<string | null> {
  try {
    await runTransaction(db, async tx => {
      const ref = doc(db, COL_LINKS_PIEZA, token);
      const s = await tx.get(ref);
      if (!s.exists()) throw new Error('Ese link ya no existe.');
      tx.update(ref, { activo: false, apagadoPor: perfil.nombre, apagadoEn: ahora.toISOString() });
    });
    return null;
  } catch (e) {
    return e instanceof Error && e.message === 'Ese link ya no existe.' ? e.message : 'No se pudo apagar el link. Revisa la conexión.';
  }
}

/** Apaga TODOS los links activos de la pieza (por si quedó más de uno). */
export async function apagarLinksDe(db: Firestore, productoId: string, perfil: Pick<PerfilUsuario, 'nombre'>, ahora = new Date()): Promise<string | null> {
  try {
    const s = await getDocs(query(collection(db, COL_LINKS_PIEZA), where('productoId', '==', productoId), where('activo', '==', true)));
    for (const d of s.docs) { const e = await apagarLink(db, d.id, perfil, ahora); if (e) return e; }
    return null;
  } catch {
    return 'No se pudo apagar el link. Revisa la conexión.';
  }
}

/** productoId → token de los links activos (en vivo), para marcar "Link activo" en la lista. */
export function useLinksActivos(db: Firestore): Map<string, string> {
  const [m, setM] = useState<Map<string, string>>(new Map());
  useEffect(() => onSnapshot(query(collection(db, COL_LINKS_PIEZA), where('activo', '==', true)),
    s => setM(new Map(s.docs.map(d => [String(d.data().productoId), d.id]))), () => setM(new Map())), [db]);
  return m;
}
