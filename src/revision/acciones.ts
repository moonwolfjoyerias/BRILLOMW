// Revisión de inventario en Firestore (ver modelo.ts). Cada escaneo es una
// transacción que guarda el conteo al momento, con la existencia del sistema
// leída del producto real en ese instante (para la compensación por ventas).
import { useEffect, useState } from 'react';
import { FirebaseError } from 'firebase/app';
import { collection, doc, getDocs, onSnapshot, runTransaction, type Firestore } from '../datos/firestore';
import type { PerfilUsuario } from '../sesion/perfil';
import { conOrigen, nuevoRegistroActividad } from '../pagina/actividad';
import { guardarConteoEnEspacios } from '../ubicaciones/acciones';
import type { Mueble, Plano } from '../ubicaciones/modelo';
import {
  COL_REVISIONES, DOC_ACTUAL, SUB_CONTEOS, aplicarCambio, idConteo, normalizarRevision, nuevaRevision, ubicacionesDeMueble,
  espacioTodo, type CambioConteo, type Conteo, type DatosPieza, type Revision
} from './modelo';

class ErrorRevision extends Error {}

export const puedeContar = (p: Pick<PerfilUsuario, 'rol'>) => p.rol === 'staff' || p.rol === 'encargado' || p.rol === 'admin';

function mensaje(e: unknown): string {
  if (e instanceof ErrorRevision) return e.message;
  if (e instanceof FirebaseError && e.code === 'permission-denied') return 'Firebase rechazó el cambio: tu cuenta no tiene permiso.';
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return 'Sin conexión a internet. Para guardar se necesita conexión.';
  return 'No se pudo guardar. Inténtalo de nuevo.';
}

const refActual = (db: Firestore) => doc(db, COL_REVISIONES, DOC_ACTUAL);
const refRevision = (db: Firestore, id: string) => doc(db, COL_REVISIONES, id);
const refConteo = (db: Firestore, revId: string, productoId: string, varianteId: string) => doc(db, COL_REVISIONES, revId, SUB_CONTEOS, idConteo(productoId, varianteId));

/** La revisión abierta (o null si no hay), en vivo. undefined = cargando. */
export function useRevisionAbierta(db: Firestore): Revision | null | undefined {
  const [id, setId] = useState<string | null | undefined>(undefined);
  const [rev, setRev] = useState<Revision | null | undefined>(undefined);
  useEffect(() => onSnapshot(refActual(db), s => setId(s.exists() ? (s.data().abierta as string | null) ?? null : null), () => setId(null)), [db]);
  useEffect(() => {
    if (id === undefined) return;
    if (!id) { setRev(null); return; }
    return onSnapshot(refRevision(db, id), s => {
      const r = s.exists() ? normalizarRevision(s.id, s.data()) : null;
      setRev(r && r.estado === 'abierta' ? r : null);
    }, () => setRev(null));
  }, [db, id]);
  return id === undefined ? undefined : rev;
}

/** Los conteos de una revisión, en vivo. */
export function useConteos(db: Firestore, revId: string | null): Conteo[] | null {
  const [lista, setLista] = useState<Conteo[] | null>(null);
  useEffect(() => {
    if (!revId) { setLista(null); return; }
    return onSnapshot(collection(db, COL_REVISIONES, revId, SUB_CONTEOS), s => setLista(s.docs.map(d => d.data() as Conteo)), () => setLista([]));
  }, [db, revId]);
  return lista;
}

export async function leerConteos(db: Firestore, revId: string): Promise<Conteo[]> {
  const s = await getDocs(collection(db, COL_REVISIONES, revId, SUB_CONTEOS));
  return s.docs.map(d => d.data() as Conteo);
}

/** Empieza una revisión (o regresa la que ya está abierta: solo puede haber una). */
export async function iniciarRevision(db: Firestore, plano: Pick<Plano, 'muebles'>, perfil: PerfilUsuario, equipo: string): Promise<{ id: string } | { error: string }> {
  if (!puedeContar(perfil)) return { error: 'Tu cuenta no puede hacer revisiones de inventario.' };
  try {
    const id = await runTransaction(db, async tx => {
      const s = await tx.get(refActual(db));
      const abierta = s.exists() ? (s.data().abierta as string | null) : null;
      if (abierta) {
        const r = await tx.get(refRevision(db, abierta));
        if (r.exists() && r.data().estado === 'abierta') return abierta;
      }
      const ahora = new Date();
      const nuevo = `rev-${ahora.toISOString().slice(0, 10)}-${ahora.getTime().toString(36)}`;
      tx.set(refRevision(db, nuevo), nuevaRevision(nuevo, plano, perfil.nombre, ahora.toISOString()));
      tx.set(refActual(db), { abierta: nuevo, en: ahora.toISOString() });
      const reg = nuevoRegistroActividad(perfil, 'inventario', 'revision_iniciada', conOrigen(`Revisión de inventario iniciada (${nuevo})`, equipo), equipo, ahora);
      tx.set(doc(db, 'auditoria', reg.id), reg);
      return nuevo;
    });
    return { id };
  } catch (e) {
    return { error: mensaje(e) };
  }
}

/**
 * Un escaneo (+1), un −/+ o una cantidad escrita en un espacio. Lee la
 * existencia real de la variante en ese momento y la guarda con el conteo.
 */
export async function registrarConteo(
  db: Firestore, revId: string, pieza: DatosPieza, espacioId: string, cambio: CambioConteo, muebleId: string, perfil: PerfilUsuario
): Promise<{ error: string | null; conteo?: Conteo }> {
  try {
    const conteo = await runTransaction(db, async tx => {
      const rRef = refRevision(db, revId);
      const cRef = refConteo(db, revId, pieza.productoId, pieza.varianteId);
      const [sr, sp, sc] = [await tx.get(rRef), await tx.get(doc(db, 'productos', pieza.productoId)), await tx.get(cRef)];
      const rev = sr.exists() ? normalizarRevision(sr.id, sr.data()) : null;
      if (!rev || rev.estado !== 'abierta') throw new ErrorRevision('La revisión ya no está abierta.');
      if (!sp.exists()) throw new ErrorRevision('Ese artículo ya no existe en el inventario.');
      const v = ((sp.data().variantes as Record<string, unknown>[]) ?? []).find(x => x.id === pieza.varianteId);
      if (!v) throw new ErrorRevision('Esa variante ya no existe.');
      const existencia = Math.max(0, Number(v.stock) || 0);
      const ahora = new Date().toISOString();
      const r = aplicarCambio(sc.exists() ? (sc.data() as Conteo) : null, pieza, espacioId, cambio, existencia, ahora, perfil.nombre);
      if (!r.ok) throw new ErrorRevision(r.error);
      tx.set(cRef, r.conteo);
      if ((rev.muebles[muebleId]?.estado ?? 'pendiente') === 'pendiente') {
        tx.update(rRef, { [`muebles.${muebleId}`]: { estado: 'contando', por: perfil.nombre } });
      }
      return r.conteo;
    });
    return { error: null, conteo };
  } catch (e) {
    return { error: mensaje(e) };
  }
}

/**
 * Termina un mueble: lo contado en sus espacios queda como la ubicación de cada
 * pieza en el plano (src/ubicaciones). No toca existencias.
 */
export async function terminarMueble(db: Firestore, revId: string, mueble: Mueble, perfil: PerfilUsuario, equipo: string): Promise<string | null> {
  try {
    const conteos = await leerConteos(db, revId);
    const piezas = ubicacionesDeMueble(mueble, conteos);
    const err = await guardarConteoEnEspacios(db, mueble.espacios.map(e => e.id), piezas, perfil, equipo, `revisión ${revId}: ${mueble.nombre} contado (${piezas.reduce((s, p) => s + Object.values(p.porEspacio).reduce((a, b) => a + b, 0), 0)} piezas ubicadas)`);
    if (err) return err;
    await runTransaction(db, async tx => {
      const sr = await tx.get(refRevision(db, revId));
      if (!sr.exists() || sr.data().estado !== 'abierta') throw new ErrorRevision('La revisión ya no está abierta.');
      tx.update(refRevision(db, revId), { [`muebles.${mueble.id}`]: { estado: 'terminada', por: perfil.nombre, terminadaEn: new Date().toISOString() } });
    });
    return null;
  } catch (e) {
    return mensaje(e);
  }
}

/** Reabre un mueble terminado para seguir contando. */
export async function reabrirMueble(db: Firestore, revId: string, muebleId: string, perfil: PerfilUsuario): Promise<string | null> {
  try {
    await runTransaction(db, async tx => {
      const sr = await tx.get(refRevision(db, revId));
      if (!sr.exists() || sr.data().estado !== 'abierta') throw new ErrorRevision('La revisión ya no está abierta.');
      tx.update(refRevision(db, revId), { [`muebles.${muebleId}`]: { estado: 'contando', por: perfil.nombre } });
    });
    return null;
  } catch (e) {
    return mensaje(e);
  }
}

export { espacioTodo };
