// Huellas del catálogo en Firestore: huellasCatalogo/p0…p7, cada parte
// { huellas: { [productoId]: EntradaHuella } }. Solo números y datos de la
// pieza: NUNCA se guarda la foto. Escriben las cuentas internas (reglas).
import { collection, deleteField, doc, getDoc, getDocs, sistema, type Firestore } from '../datos/firestore';
import {
  COL_HUELLAS, MODELO_VERSION, faltaHuella, metaDeProducto, parteHuella, type EntradaHuella, type MetaPieza
} from './modelo';

type ProductoHuella = { id: string; categoria?: string; subcategoria?: string; colorOro?: string; material?: string; variantes?: readonly unknown[] };

const idSeguro = (id: string) => /^[A-Za-z0-9_-]+$/.test(id);

/** Todas las huellas guardadas (8 lecturas). */
export async function leerHuellas(db: Firestore): Promise<Map<string, EntradaHuella>> {
  const s = await getDocs(collection(db, COL_HUELLAS));
  const out = new Map<string, EntradaHuella>();
  s.docs.forEach(d => Object.values((d.data().huellas ?? {}) as Record<string, EntradaHuella>).forEach(e => { if (e?.productoId) out.set(e.productoId, e); }));
  return out;
}

/** Guarda varias huellas en un lote (agrupadas por parte). Sistema: no pide identificarse. */
export async function guardarHuellas(db: Firestore, entradas: EntradaHuella[]): Promise<void> {
  const porParte = new Map<string, EntradaHuella[]>();
  entradas.filter(e => idSeguro(e.productoId)).forEach(e => { const p = parteHuella(e.productoId); porParte.set(p, [...(porParte.get(p) ?? []), e]); });
  if (!porParte.size) return;
  const lote = sistema.writeBatch(db);
  porParte.forEach((lista, parte) => lote.set(
    doc(db, COL_HUELLAS, parte),
    { huellas: Object.fromEntries(lista.map(e => [e.productoId, e])) },
    { mergeFields: lista.map(e => `huellas.${e.productoId}`) }
  ));
  await lote.commit();
}

export function entradaHuella(p: ProductoHuella, fotoId: string, huella: string, ahora = new Date()): EntradaHuella {
  return { productoId: p.id, fotoId, huella, version: MODELO_VERSION, en: ahora.toISOString(), ...metaDeProducto(p) };
}

/** Quita la huella de un producto eliminado. */
export async function quitarHuella(db: Firestore, productoId: string): Promise<void> {
  if (!idSeguro(productoId)) return;
  await sistema.setDoc(doc(db, COL_HUELLAS, parteHuella(productoId)), { huellas: { [productoId]: deleteField() } }, { mergeFields: [`huellas.${productoId}`] });
}

const CAMPOS_META: (keyof MetaPieza)[] = ['categoria', 'subcategoria', 'colorOro', 'colores', 'material'];

/** Si ya tiene huella y cambió su tipo, color o material, los pone al día (sin tocar la huella). */
export async function actualizarMetaHuella(db: Firestore, p: ProductoHuella): Promise<boolean> {
  if (!idSeguro(p.id)) return false;
  const ref = doc(db, COL_HUELLAS, parteHuella(p.id));
  const s = await getDoc(ref);
  const actual = s.exists() ? ((s.data().huellas ?? {}) as Record<string, EntradaHuella>)[p.id] : undefined;
  if (!actual) return false;
  const meta = metaDeProducto(p);
  const cambia = CAMPOS_META.filter(k => JSON.stringify(actual[k] ?? '') !== JSON.stringify(meta[k]));
  if (!cambia.length) return false;
  await sistema.setDoc(ref, { huellas: { [p.id]: meta } }, { mergeFields: cambia.map(k => `huellas.${p.id}.${k}`) });
  return true;
}

export { faltaHuella };
