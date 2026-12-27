// Revisión de inventario en Firestore (ver modelo.ts). Cada escaneo es una
// transacción que guarda el conteo al momento, con la existencia del sistema
// leída del producto real en ese instante (para la compensación por ventas).
import { useEffect, useState } from 'react';
import { FirebaseError } from 'firebase/app';
import { collection, doc, getDoc, getDocs, onSnapshot, query, runTransaction, setDoc, updateDoc, where, type Firestore } from '../datos/firestore';
import { COL_RESPALDO_UBICACIONES, armarRespaldo, deRespaldo, idRespaldo, planTerminar, quitadasAlTerminar, type RespaldoUbicaciones } from './terminar';
import { escribirEnResumen, partesResumenTx } from '../pagina/resumenCatalogo';
import { anotarMovimiento, leerHistorial } from '../stock/acciones';
import { cambiarExistencia } from '../stock/modelo';
import { COLECCION_VENTAS } from '../venta/registrarVenta';
import { ESPACIO_FUERA, historialVariante, type ConteoRevision, type Decision, type EventoHistorial } from './reporte';
import type { PerfilUsuario } from '../sesion/perfil';
import { conOrigen, nuevoRegistroActividad } from '../pagina/actividad';
import { MENSAJE_CHOQUE, escribirConteoTx, esChoque, guardarConteoEnEspacios, leerConteoTx } from '../ubicaciones/acciones';
import { COL_PLANO, COL_UBICACION, DOC_PLANO, idUbicacion, normalizarPlano, type Mueble, type Plano, type UbicacionPieza } from '../ubicaciones/modelo';
import { MOTIVO_TALLA_ENCONTRADA, esTallaNueva, variantesConTallaNueva } from '../pagina/tallaNueva';
import { leerCodigoTalla, mismaTalla } from '../pagina/codigoTalla';
import { esSinAlta, idConteoSinAlta, ligarCodigo, sinAltaPendiente, sumarSinAlta, varianteParaCodigo, type ConteoSinAlta } from '../pagina/codigoSinAlta';
import { nuevoIdVariante } from '../pagina/edicion';
import { etiquetaVariante, normalizarProducto } from '../pagina/producto';
import {
  COL_REVISIONES, DOC_ACTUAL, SUB_CONTEOS, aplicarCambio, idConteo, normalizarRevision, nuevaRevision,
  espacioTodo, esEspacioTodo, esTallaPorRevisar, type CambioConteo, type Conteo, type DatosPieza, type Revision
} from './modelo';

class ErrorRevision extends Error {}

export const puedeContar = (p: Pick<PerfilUsuario, 'rol'>) => p.rol === 'staff' || p.rol === 'encargado' || p.rol === 'admin';

function mensaje(e: unknown): string {
  if (e instanceof ErrorRevision) return e.message;
  if (e instanceof FirebaseError && e.code === 'permission-denied') return 'Firebase rechazó el cambio: tu cuenta no tiene permiso.';
  if (esChoque(e)) return MENSAJE_CHOQUE;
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
    // Los códigos sin alta viven en la misma subcolección pero NO son productos: van aparte (useSinAltaRevision).
    return onSnapshot(collection(db, COL_REVISIONES, revId, SUB_CONTEOS), s => setLista(s.docs.map(d => d.data()).filter(d => !esSinAlta(d)) as Conteo[]), () => setLista([]));
  }, [db, revId]);
  return lista;
}

export async function leerConteos(db: Firestore, revId: string): Promise<Conteo[]> {
  const s = await getDocs(collection(db, COL_REVISIONES, revId, SUB_CONTEOS));
  return s.docs.map(d => d.data()).filter(d => !esSinAlta(d)) as Conteo[];
}

/** Códigos sin alta de la revisión (en vivo). */
export function useSinAltaRevision(db: Firestore, revId: string | null): ConteoSinAlta[] | null {
  const [lista, setLista] = useState<ConteoSinAlta[] | null>(null);
  useEffect(() => {
    if (!revId) { setLista(null); return; }
    return onSnapshot(collection(db, COL_REVISIONES, revId, SUB_CONTEOS), s => setLista(s.docs.map(d => d.data()).filter(esSinAlta)), () => setLista([]));
  }, [db, revId]);
  return lista;
}

export async function leerSinAltaRevision(db: Firestore, revId: string): Promise<ConteoSinAlta[]> {
  const s = await getDocs(collection(db, COL_REVISIONES, revId, SUB_CONTEOS));
  return s.docs.map(d => d.data()).filter(esSinAlta);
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
      const previo = sc.exists() ? (sc.data() as Conteo) : null;
      const nueva = esTallaNueva(pieza.varianteId);
      // Talla por revisar: todavía no es variante del producto (existencia 0); se queda la primera marca.
      const v = nueva ? null : ((sp.data().variantes as Record<string, unknown>[]) ?? []).find(x => x.id === pieza.varianteId);
      if (!nueva && !v) throw new ErrorRevision('Esa variante ya no existe.');
      if (nueva && !pieza.tallaNueva && !previo?.tallaNueva) throw new ErrorRevision('Falta la talla.');
      const existencia = v ? Math.max(0, Number(v.stock) || 0) : 0;
      const ahora = new Date().toISOString();
      const datos: DatosPieza = nueva ? { ...pieza, tallaNueva: previo?.tallaNueva ?? pieza.tallaNueva } : pieza;
      const r = aplicarCambio(previo?.tallaResuelta ? null : previo, datos, espacioId, cambio, existencia, ahora, perfil.nombre);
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
/** Piezas ubicadas hoy en esos espacios (las transacciones no consultan: se leen antes). */
async function ubicacionesEnEspacios(db: Firestore, espacioIds: string[]): Promise<UbicacionPieza[]> {
  const docs = new Map<string, UbicacionPieza>();
  for (let i = 0; i < espacioIds.length; i += 30) {
    const s = await getDocs(query(collection(db, COL_UBICACION), where('espacios', 'array-contains-any', espacioIds.slice(i, i + 30))));
    s.docs.forEach(d => docs.set(d.id, d.data() as UbicacionPieza));
  }
  return [...docs.values()];
}

/** Muebles con respaldo de ubicaciones en esta revisión (en vivo): muebleId → ¿ya se regresó? */
export function useRespaldosRevision(db: Firestore, revId: string, activo: boolean): Map<string, boolean> | null {
  const [mapa, setMapa] = useState<Map<string, boolean> | null>(null);
  useEffect(() => {
    if (!activo) return;
    return onSnapshot(query(collection(db, COL_RESPALDO_UBICACIONES), where('revId', '==', revId)), s => {
      const m = new Map<string, boolean>();
      s.docs.forEach(d => { const r = d.data() as RespaldoUbicaciones; m.set(r.muebleId, (m.get(r.muebleId) ?? true) && !!r.regresadoEn); });
      setMapa(m);
    }, () => setMapa(new Map()));
  }, [db, revId, activo]);
  return mapa;
}

/** Respaldos de ubicaciones de un mueble en esta revisión (todas las partes). */
export async function leerRespaldoUbicaciones(db: Firestore, revId: string, muebleId: string): Promise<RespaldoUbicaciones[]> {
  const s = await getDocs(query(collection(db, COL_RESPALDO_UBICACIONES), where('revId', '==', revId), where('muebleId', '==', muebleId)));
  return s.docs.map(d => d.data() as RespaldoUbicaciones).sort((a, b) => a.parte - b.parte);
}

/**
 * Antes de Terminar: qué espacios se reemplazan y cuántas piezas ubicadas se
 * quitarían porque no se contaron ahí (para pedir confirmación). Sin existencias.
 */
export async function vistaPreviaTerminar(db: Firestore, revId: string, mueble: Mueble): Promise<{ espacios: string[]; soloTodoElMueble: boolean; quitar: number; porEspacio: Record<string, number> } | string> {
  try {
    const plan = planTerminar(mueble, await leerConteos(db, revId));
    if (plan.soloTodoElMueble) return { espacios: [], soloTodoElMueble: true, quitar: 0, porEspacio: {} };
    const q = quitadasAlTerminar(await ubicacionesEnEspacios(db, plan.espacios), plan.espacios, plan.piezas);
    return { espacios: plan.espacios, soloTodoElMueble: false, quitar: q.total, porEspacio: q.porEspacio };
  } catch (e) {
    return mensaje(e);
  }
}

/**
 * Termina un mueble. Solo los espacios que se contaron uno por uno pasan a ser la
 * ubicación de cada pieza; lo contado en "Todo el mueble" y los espacios sin
 * conteo NO cambian ninguna ubicación. Antes de cambiar, se respalda cómo estaban
 * (brilloRespaldosUbicaciones). No toca existencias.
 */
export async function terminarMueble(db: Firestore, revId: string, mueble: Mueble, perfil: PerfilUsuario, equipo: string): Promise<string | null> {
  try {
    const plan = planTerminar(mueble, await leerConteos(db, revId));
    if (!plan.soloTodoElMueble) {
      // Respaldo (solo de los espacios que todavía no estaban respaldados: así queda como estaba ANTES del primer Terminar).
      const previos = await leerRespaldoUbicaciones(db, revId, mueble.id);
      const yaRespaldados = new Set(previos.flatMap(p => p.espacios));
      const nuevos = plan.espacios.filter(e => !yaRespaldados.has(e));
      if (nuevos.length) {
        const partes = armarRespaldo(revId, mueble.id, nuevos, await ubicacionesEnEspacios(db, nuevos), perfil.nombre, new Date().toISOString(), previos.length ? Math.max(...previos.map(p => p.parte)) + 1 : 0);
        for (const r of partes) await setDoc(doc(db, COL_RESPALDO_UBICACIONES, idRespaldo(revId, mueble.id, r.parte)), r);
      }
      const n = plan.piezas.reduce((s, p) => s + Object.values(p.porEspacio).reduce((a, b) => a + b, 0), 0);
      const err = await guardarConteoEnEspacios(db, plan.espacios, plan.piezas, perfil, equipo, `revisión ${revId}: ${mueble.nombre} contado (${n} piezas ubicadas en ${plan.espacios.length} espacio(s) contados uno por uno; los demás no cambian)`);
      if (err) return err;
    }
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

/** Vista previa de "Regresar ubicaciones": por espacio, cuántas piezas hay hoy y cuántas había antes de Terminar. */
export async function vistaPreviaRegresar(db: Firestore, revId: string, mueble: Mueble): Promise<{ espacios: { id: string; nombre: string; ahora: number; antes: number }[]; total: number } | null | string> {
  try {
    const partes = await leerRespaldoUbicaciones(db, revId, mueble.id);
    if (!partes.length) return null;
    const r = deRespaldo(partes);
    const hoy = await ubicacionesEnEspacios(db, r.espacios);
    const suma = (e: string, lista: { lugares?: Record<string, number>; porEspacio?: Record<string, number> }[]) => lista.reduce((s, x) => s + (Number((x.lugares ?? x.porEspacio)?.[e]) || 0), 0);
    return {
      espacios: r.espacios.map(id => ({ id, nombre: mueble.espacios.find(e => e.id === id)?.nombre ?? id, ahora: suma(id, hoy), antes: suma(id, r.piezas) })),
      total: r.total
    };
  } catch (e) {
    return mensaje(e);
  }
}

/** "Regresar ubicaciones a como estaban antes de Terminar" (solo Administración). No toca existencias. */
export async function regresarUbicaciones(db: Firestore, revId: string, mueble: Mueble, perfil: PerfilUsuario, equipo: string): Promise<string | null> {
  if (!puedeAjustar(perfil)) return 'Solo Administración regresa las ubicaciones.';
  try {
    const partes = await leerRespaldoUbicaciones(db, revId, mueble.id);
    if (!partes.length) return 'No hay respaldo de ubicaciones de este mueble en esta revisión.';
    const r = deRespaldo(partes);
    const err = await guardarConteoEnEspacios(db, r.espacios, r.piezas, perfil, equipo, `revisión ${revId}: ubicaciones de ${mueble.nombre} regresadas a como estaban antes de Terminar (${r.total} piezas en ${r.espacios.length} espacio(s))`);
    if (err) return err;
    const en = new Date().toISOString();
    for (const p of partes) await updateDoc(doc(db, COL_RESPALDO_UBICACIONES, idRespaldo(revId, mueble.id, p.parte)), { regresadoEn: en, regresadoPor: perfil.nombre });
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

// ------------------------------------------------------------ Parte 2: reporte y ajustes

export const puedeAjustar = (p: Pick<PerfilUsuario, 'rol'>) => p.rol === 'admin';
/** Revisión a ciegas: solo Administración ve la existencia del sistema mientras se cuenta. */
export const veSistemaEnRevision = (p: Pick<PerfilUsuario, 'rol'>) => p.rol === 'admin';
const SUB_AJUSTES = 'ajustes';

/** "No se encontraron": ¿dónde está y cuántas hay? (cuenta como pieza contada fuera de vitrina). */
export async function registrarFuera(db: Firestore, revId: string, pieza: DatosPieza, lugar: string, cantidad: number, perfil: PerfilUsuario): Promise<string | null> {
  if (!lugar.trim()) return 'Escribe dónde está.';
  if (!Number.isInteger(cantidad) || cantidad < 0) return 'Escribe cuántas hay (0 o más).';
  try {
    await runTransaction(db, async tx => {
      const rRef = refRevision(db, revId);
      const cRef = refConteo(db, revId, pieza.productoId, pieza.varianteId);
      const [sr, sp, sc] = [await tx.get(rRef), await tx.get(doc(db, 'productos', pieza.productoId)), await tx.get(cRef)];
      if (!sr.exists() || sr.data().estado !== 'abierta') throw new ErrorRevision('La revisión ya no está abierta.');
      const v = sp.exists() ? ((sp.data().variantes as Record<string, unknown>[]) ?? []).find(x => x.id === pieza.varianteId) : null;
      if (!v) throw new ErrorRevision('Esa variante ya no existe.');
      const existencia = Math.max(0, Number(v.stock) || 0);
      const r = aplicarCambio(sc.exists() ? (sc.data() as Conteo) : null, pieza, ESPACIO_FUERA, { fijar: cantidad }, existencia, new Date().toISOString(), perfil.nombre);
      if (!r.ok) throw new ErrorRevision(r.error);
      tx.set(cRef, { ...r.conteo, lugarFuera: lugar.trim().slice(0, 80), fueraCantidad: cantidad });
    });
    return null;
  } catch (e) {
    return mensaje(e);
  }
}

/** Decisiones de Administración por variante (ajustada / se deja como está), en vivo. */
export function useDecisiones(db: Firestore, revId: string | null): Map<string, Decision> {
  const [m, setM] = useState<Map<string, Decision>>(new Map());
  useEffect(() => {
    if (!revId) return;
    return onSnapshot(collection(db, COL_REVISIONES, revId, SUB_AJUSTES), s => setM(new Map(s.docs.map(d => [d.id, d.data() as Decision]))), () => undefined);
  }, [db, revId]);
  return m;
}

/**
 * Solo Administración, pieza por pieza. "Ajustar al conteo": la existencia
 * pasa a (existencia actual + diferencia) en una transacción, con su
 * movimiento (tipo 'ajuste', referencia = la revisión, antes/después y
 * motivo) y la bitácora. "Dejar como está": solo queda la decisión.
 */
export async function decidirDiferencia(
  db: Firestore, revId: string,
  fila: { productoId: string; varianteId: string; nombre: string; variante: string; diferencia: number },
  decision: Decision['decision'], motivo: string, perfil: PerfilUsuario, equipo: string, ahora = new Date()
): Promise<string | null> {
  if (!puedeAjustar(perfil)) return 'Solo Administración ajusta existencias.';
  if (!motivo.trim()) return 'Escribe el motivo.';
  if (!Number.isInteger(fila.diferencia) || fila.diferencia === 0) return 'Esa pieza no tiene diferencia.';
  try {
    await runTransaction(db, async tx => {
      const aRef = doc(db, COL_REVISIONES, revId, SUB_AJUSTES, idConteo(fila.productoId, fila.varianteId));
      const pRef = doc(db, 'productos', fila.productoId);
      const [sa, sr, sp] = [await tx.get(aRef), await tx.get(refRevision(db, revId)), await tx.get(pRef)];
      if (sa.exists()) throw new ErrorRevision('Esa diferencia ya se resolvió.');
      if (!sr.exists() || sr.data().estado !== 'abierta') throw new ErrorRevision('La revisión ya está cerrada.');
      const nombre = `${fila.nombre}${fila.variante ? ` (${fila.variante})` : ''}`;
      const dec: Decision = { decision, motivo: motivo.trim(), por: perfil.nombre, en: ahora.toISOString(), diferencia: fila.diferencia };
      let texto = `Revisión ${revId}: ${nombre} se deja como está (diferencia ${fila.diferencia > 0 ? '+' : ''}${fila.diferencia}). Motivo: ${motivo.trim()}`;
      if (decision === 'ajustada') {
        if (!sp.exists()) throw new ErrorRevision('Ese artículo ya no existe en el inventario.');
        const datos = sp.data();
        const partes = await partesResumenTx(tx, db);
        const variantes = Array.isArray(datos.variantes) ? datos.variantes : [];
        const v = (variantes as Record<string, unknown>[]).find(x => x.id === fila.varianteId);
        if (!v) throw new ErrorRevision('Esa variante ya no existe.');
        const actual = Math.max(0, Number(v.stock) || 0);
        const nueva = actual + fila.diferencia;
        if (nueva < 0) throw new ErrorRevision(`No se puede: la existencia quedaría en ${nueva}.`);
        const r = cambiarExistencia(variantes, fila.varianteId, { fijar: nueva });
        if ('error' in r) throw new ErrorRevision(r.error);
        const cambio = { variantes: r.variantes, disponible: r.variantes.some(x => (Number(x.stock) || 0) > 0), ultimaAccion: { tipo: 'Existencia modificada', empleado: perfil.nombre, fecha: ahora.toISOString(), origen: `BRILLO (${equipo})` } };
        tx.update(pRef, cambio);
        escribirEnResumen(tx, db, partes, fila.productoId, { ...datos, ...cambio });
        anotarMovimiento(tx, db, { productoId: fila.productoId, varianteId: fila.varianteId, producto: datos, tipo: 'ajuste', cantidad: r.despues - r.antes, antes: r.antes, despues: r.despues, motivo: 'Conteo físico', nota: motivo.trim(), referencia: revId, por: perfil.nombre }, ahora);
        dec.antes = r.antes;
        dec.despues = r.despues;
        texto = `Revisión ${revId}: ajuste de ${nombre} al conteo: ${r.antes} → ${r.despues}. Motivo: ${motivo.trim()}`;
      }
      tx.set(aRef, dec);
      const reg = nuevoRegistroActividad(perfil, 'stock', decision === 'ajustada' ? 'ajuste_por_revision' : 'revision_sin_ajuste', conOrigen(texto, equipo), equipo, ahora);
      tx.set(doc(db, 'auditoria', reg.id), reg);
    });
    return null;
  } catch (e) {
    return mensaje(e);
  }
}

/** Cierra (o cancela) la revisión: queda de solo lectura en "Revisiones anteriores". Solo Administración. */
export async function cerrarRevision(db: Firestore, revId: string, estado: 'cerrada' | 'cancelada', perfil: PerfilUsuario, equipo: string): Promise<string | null> {
  if (!puedeAjustar(perfil)) return 'Solo Administración cierra la revisión.';
  try {
    if (estado === 'cerrada') {
      const tallas = (await leerConteos(db, revId)).filter(esTallaPorRevisar).length;
      if (tallas) return `Primero resuelve ${tallas === 1 ? 'la talla' : `las ${tallas} tallas`} por revisar.`;
      const sinAlta = (await leerSinAltaRevision(db, revId)).filter(sinAltaPendiente).length;
      if (sinAlta) return `Primero resuelve ${sinAlta === 1 ? 'el código' : `los ${sinAlta} códigos`} sin alta (dar de alta, ligar o descartar).`;
    }
    await runTransaction(db, async tx => {
      const [sr, sa] = [await tx.get(refRevision(db, revId)), await tx.get(refActual(db))];
      if (!sr.exists() || sr.data().estado !== 'abierta') throw new ErrorRevision('La revisión ya está cerrada.');
      const ahora = new Date();
      tx.update(refRevision(db, revId), { estado, cerradaPor: perfil.nombre, cerradaEn: ahora.toISOString() });
      if (!sa.exists() || sa.data().abierta === revId) tx.set(refActual(db), { abierta: null, en: ahora.toISOString() });
      const reg = nuevoRegistroActividad(perfil, 'inventario', estado === 'cerrada' ? 'revision_cerrada' : 'revision_cancelada', conOrigen(`Revisión de inventario ${revId} ${estado}`, equipo), equipo, ahora);
      tx.set(doc(db, 'auditoria', reg.id), reg);
    });
    return null;
  } catch (e) {
    return mensaje(e);
  }
}

/** Revisiones cerradas o canceladas, la más reciente primero. */
export async function leerRevisionesAnteriores(db: Firestore): Promise<Revision[]> {
  const s = await getDocs(collection(db, COL_REVISIONES));
  return s.docs.map(d => normalizarRevision(d.id, d.data())).filter((r): r is Revision => !!r && r.estado !== 'abierta')
    .sort((a, b) => (b.cerradaEn ?? b.iniciadaEn).localeCompare(a.cerradaEn ?? a.iniciadaEn));
}

/** Historial de una variante para entender por qué no cuadra (ver reporte.ts). */
export async function leerHistorialVariante(db: Firestore, d: {
  productoId: string; varianteId: string; fechaAlta?: string;
  piezasApartado: { fecha: string; estado: string; persona: string; ventanaId: string }[];
  piezasPedido: { fecha: string; estado: string; persona: string; id: string }[];
}, ahora = new Date()): Promise<EventoHistorial[]> {
  const movimientos = await leerHistorial(db, d.productoId);
  const folios = [...new Set(movimientos.filter(m => m.varianteId === d.varianteId && (m.tipo === 'venta' || m.tipo === 'cancelacion_venta') && m.referencia).map(m => m.referencia!))].slice(0, 40);
  const ventas = new Map<string, { estado: string; editada: boolean }>();
  await Promise.all(folios.map(async f => {
    const s = await getDoc(doc(db, COLECCION_VENTAS, f)).catch(() => null);
    if (s?.exists()) ventas.set(f, { estado: String(s.data().estado ?? ''), editada: Array.isArray(s.data().ediciones) && s.data().ediciones.length > 0 });
  }));
  return historialVariante({ varianteId: d.varianteId, movimientos, ventas, piezasApartado: d.piezasApartado, piezasPedido: d.piezasPedido, ahora, fechaAlta: d.fechaAlta });
}

export type { ConteoRevision };

// ------------------------------------------------------------ Parte 3: tallas por revisar

export type ResolverTalla = { tipo: 'crear' } | { tipo: 'existente'; varianteId: string } | { tipo: 'descartar'; motivo: string };

/**
 * Administración resuelve una talla por revisar de la revisión (todo en una transacción):
 * - crear: la variante nueva entra al producto con su talla y la existencia contada
 *   (movimiento "Talla encontrada en revisión"); el conteo pasa a esa variante.
 * - existente: el conteo se suma al de esa variante (con la existencia que tiene).
 * - descartar: el conteo queda en 0, con motivo.
 * Lo contado en muebles ya terminados queda ubicado en la variante final.
 */
export async function resolverTallaRevision(db: Firestore, revId: string, productoId: string, varianteProvisional: string, accion: ResolverTalla, perfil: PerfilUsuario, equipo: string): Promise<string | null> {
  if (!puedeAjustar(perfil)) return 'Solo Administración resuelve tallas por revisar.';
  if (!esTallaNueva(varianteProvisional)) return 'Ese conteo no es una talla por revisar.';
  if (accion.tipo === 'descartar' && !accion.motivo.trim()) return 'Escribe el motivo.';
  try {
    await runTransaction(db, async tx => {
      const refP = refConteo(db, revId, productoId, varianteProvisional);
      const refProd = doc(db, 'productos', productoId);
      const [sr, sc, sp, spl] = [await tx.get(refRevision(db, revId)), await tx.get(refP), await tx.get(refProd), await tx.get(doc(db, COL_PLANO, DOC_PLANO))];
      const rev = sr.exists() ? normalizarRevision(sr.id, sr.data()) : null;
      if (!rev || rev.estado !== 'abierta') throw new ErrorRevision('La revisión ya no está abierta.');
      const prov = sc.exists() ? (sc.data() as Conteo) : null;
      if (!prov || !esTallaPorRevisar(prov)) throw new ErrorRevision('Esa talla ya se resolvió.');
      if (!sp.exists()) throw new ErrorRevision('Ese artículo ya no existe en el inventario.');
      const datos = sp.data() as Record<string, unknown>;
      const producto = normalizarProducto(productoId, datos);
      const talla = prov.tallaNueva?.texto ?? prov.variante;
      const ahora = new Date();
      const en = ahora.toISOString();
      if (accion.tipo === 'descartar') {
        tx.set(refP, { ...prov, porEspacio: {}, existenciaPorEspacio: {}, contadoEnPorEspacio: {}, total: 0, tallaResuelta: { como: 'descartada', motivo: accion.motivo.trim(), por: perfil.nombre, en } });
        const reg = nuevoRegistroActividad(perfil, 'inventario', 'descartar_talla_revision', conOrigen(`Revisión ${revId}: talla por revisar ${talla} de ${prov.nombre} (${prov.total} pza) descartada. Motivo: ${accion.motivo.trim()}. La contó ${prov.contadoPor}.`, equipo), equipo, ahora);
        tx.set(doc(db, 'auditoria', reg.id), reg);
        return;
      }
      const varianteId = accion.tipo === 'crear' ? nuevoIdVariante() : accion.varianteId;
      const refDestino = refConteo(db, revId, productoId, varianteId);
      const refU = doc(db, COL_UBICACION, idUbicacion(productoId, varianteId));
      const [sd, su] = [await tx.get(refDestino), await tx.get(refU)];
      const partes = accion.tipo === 'crear' ? await partesResumenTx(tx, db) : null;
      // Muebles ya terminados: lo contado ahí queda ubicado en la variante final (se lee su conteo antes de escribir).
      const plano = spl.exists() ? normalizarPlano(spl.data()) : null;
      const terminado = (espacioId: string) => !!plano && plano.muebles.some(m => m.espacios.some(x => x.id === espacioId) && rev.muebles[m.id]?.estado === 'terminada');
      const ubicar = Object.entries(prov.porEspacio).filter(([e, n]) => n > 0 && !esEspacioTodo(e) && terminado(e));
      const conteoPlano = plano && ubicar.length ? await leerConteoTx(tx, db, plano, ubicar.map(([e]) => e)) : null;
      // ---- solo escrituras a partir de aquí
      let stockFinal: number;
      let etiqueta: string;
      if (accion.tipo === 'crear') {
        const ct = leerCodigoTalla(prov.codigo);
        const codigo = ct && mismaTalla(ct.talla, talla) ? ct.codigo : '';
        const variantes = variantesConTallaNueva(producto, Array.isArray(datos.variantes) ? (datos.variantes as Record<string, unknown>[]) : [], talla, prov.total, varianteId, codigo);
        if ('error' in variantes) throw new ErrorRevision(variantes.error);
        const cambio = { variantes, disponible: true, ultimaAccion: { tipo: 'Existencia modificada', empleado: perfil.nombre, fecha: en, origen: `BRILLO (${equipo}) · talla encontrada en revisión` } };
        tx.update(refProd, cambio);
        escribirEnResumen(tx, db, partes!, productoId, { ...datos, ...cambio });
        anotarMovimiento(tx, db, { productoId, varianteId, producto: { ...datos, ...cambio }, tipo: 'entrada', cantidad: prov.total, antes: 0, despues: prov.total, motivo: MOTIVO_TALLA_ENCONTRADA, nota: `Revisión ${revId}`, por: perfil.nombre }, ahora);
        stockFinal = prov.total;
        etiqueta = etiquetaVariante({ color: '', talla });
      } else {
        const v = producto.variantes.find(x => x.id === varianteId);
        if (!v) throw new ErrorRevision('Elige una talla que exista en el producto.');
        stockFinal = Math.max(0, Number(v.stock) || 0);
        etiqueta = etiquetaVariante(v);
      }
      // El conteo pasa a la variante final (sumando a lo que ya tenía contado).
      const destino = sd.exists() ? (sd.data() as Conteo) : null;
      const porEspacio = { ...(destino?.porEspacio ?? {}) };
      const existenciaPorEspacio = { ...(destino?.existenciaPorEspacio ?? {}) };
      const contadoEnPorEspacio = { ...(destino?.contadoEnPorEspacio ?? {}) };
      for (const [e, n] of Object.entries(prov.porEspacio)) {
        porEspacio[e] = (porEspacio[e] ?? 0) + n;
        if (!(e in existenciaPorEspacio) || accion.tipo === 'crear') existenciaPorEspacio[e] = stockFinal;
        contadoEnPorEspacio[e] = prov.contadoEnPorEspacio?.[e] ?? prov.contadoEn;
      }
      const { tallaNueva: _t, tallaResuelta: _r, ...base } = { ...prov, ...(destino ?? {}) };
      tx.set(refDestino, {
        ...base, productoId, varianteId, codigo: destino?.codigo ?? (accion.tipo === 'crear' ? (leerCodigoTalla(prov.codigo) ? prov.codigo : producto.codigo) : (producto.variantes.find(x => x.id === varianteId)?.codigo || producto.codigo)),
        nombre: prov.nombre, variante: etiqueta, porEspacio, existenciaPorEspacio, contadoEnPorEspacio,
        total: Object.values(porEspacio).reduce((a, b) => a + b, 0), contadoEn: en, contadoPor: destino?.contadoPor ?? prov.contadoPor,
        existenciaAlContar: stockFinal
      });
      tx.set(refP, { ...prov, porEspacio: {}, existenciaPorEspacio: {}, contadoEnPorEspacio: {}, total: 0, tallaResuelta: { como: accion.tipo === 'crear' ? 'creada' : 'existente', varianteId, por: perfil.nombre, en } });
      if (conteoPlano) {
        const u: UbicacionPieza = su.exists() ? (su.data() as UbicacionPieza) : { productoId, varianteId, lugares: {}, espacios: [] };
        const lugares = { ...u.lugares };
        for (const [e, n] of ubicar) { lugares[e] = (Number(lugares[e]) || 0) + n; conteoPlano.sumar(e, n); }
        tx.set(refU, { ...u, productoId, varianteId, lugares, espacios: Object.keys(lugares), actualizadoEn: en });
        escribirConteoTx(tx, db, conteoPlano, en);
      }
      const texto = accion.tipo === 'crear'
        ? `Revisión ${revId}: talla ${talla} creada en ${prov.nombre} con existencia ${prov.total} (${MOTIVO_TALLA_ENCONTRADA}). La contó ${prov.contadoPor}.`
        : `Revisión ${revId}: talla por revisar ${talla} de ${prov.nombre} (${prov.total} pza) pasó a la talla ${etiqueta}. La contó ${prov.contadoPor}.`;
      const reg = nuevoRegistroActividad(perfil, 'inventario', accion.tipo === 'crear' ? 'crear_talla_revision' : 'pasar_talla_revision', conOrigen(texto, equipo), equipo, ahora);
      tx.set(doc(db, 'auditoria', reg.id), reg);
    });
    return null;
  } catch (e) {
    return mensaje(e);
  }
}

// ------------------------------------------------------------ Parte 4: códigos sin alta

/** Un código que no es de ningún producto: se guarda (o suma 1) en la revisión abierta. No es un producto ni una diferencia. */
export async function registrarSinAlta(db: Firestore, revId: string, codigo: string, espacioId: string, muebleId: string, perfil: PerfilUsuario): Promise<string | null> {
  try {
    await runTransaction(db, async tx => {
      const rRef = refRevision(db, revId);
      const cRef = doc(db, COL_REVISIONES, revId, SUB_CONTEOS, idConteoSinAlta(codigo));
      const [sr, sc] = [await tx.get(rRef), await tx.get(cRef)];
      const rev = sr.exists() ? normalizarRevision(sr.id, sr.data()) : null;
      if (!rev || rev.estado !== 'abierta') throw new ErrorRevision('La revisión ya no está abierta.');
      tx.set(cRef, sumarSinAlta(sc.exists() && esSinAlta(sc.data()) ? (sc.data() as ConteoSinAlta) : null, codigo, espacioId, perfil.nombre, new Date().toISOString()));
      if ((rev.muebles[muebleId]?.estado ?? 'pendiente') === 'pendiente') {
        tx.update(rRef, { [`muebles.${muebleId}`]: { estado: 'contando', por: perfil.nombre } });
      }
    });
    return null;
  } catch (e) {
    return mensaje(e);
  }
}

export type ResolverSinAlta =
  /** El producto se acaba de dar de alta con ese código (formulario de producto nuevo). */
  | { tipo: 'alta'; productoId: string }
  /** Ligar a un producto que ya existe: en códigos extra o como código de la variante. */
  | { tipo: 'ligar'; productoId: string; varianteId?: string; donde: 'extra' | 'variante' }
  | { tipo: 'descartar'; motivo: string };

/**
 * Administración resuelve un código sin alta de la revisión (una transacción).
 * Al dar de alta o ligar, las piezas escaneadas pasan a contarse en ese
 * producto (variante: la elegida, la del código, o la primera); lo que estaba
 * en muebles ya terminados queda ubicado ahí.
 */
export async function resolverSinAltaRevision(db: Firestore, revId: string, codigo: string, accion: ResolverSinAlta, perfil: PerfilUsuario, equipo: string): Promise<string | null> {
  if (!puedeAjustar(perfil)) return 'Solo Administración resuelve códigos sin alta.';
  if (accion.tipo === 'descartar' && !accion.motivo.trim()) return 'Escribe el motivo.';
  try {
    await runTransaction(db, async tx => {
      const sRef = doc(db, COL_REVISIONES, revId, SUB_CONTEOS, idConteoSinAlta(codigo));
      const [sr, ss, spl] = [await tx.get(refRevision(db, revId)), await tx.get(sRef), await tx.get(doc(db, COL_PLANO, DOC_PLANO))];
      const rev = sr.exists() ? normalizarRevision(sr.id, sr.data()) : null;
      if (!rev || rev.estado !== 'abierta') throw new ErrorRevision('La revisión ya no está abierta.');
      const s = ss.exists() && esSinAlta(ss.data()) ? (ss.data() as ConteoSinAlta) : null;
      if (!s || !sinAltaPendiente(s)) throw new ErrorRevision('Ese código ya se resolvió.');
      const ahora = new Date();
      const en = ahora.toISOString();
      if (accion.tipo === 'descartar') {
        tx.set(sRef, { ...s, resuelto: { como: 'descartado', motivo: accion.motivo.trim(), por: perfil.nombre, en } });
        const reg = nuevoRegistroActividad(perfil, 'inventario', 'descartar_codigo_sin_alta', conOrigen(`Revisión ${revId}: código sin alta ${s.codigo} (${s.total} escaneo(s)) descartado. Motivo: ${accion.motivo.trim()}. Lo escaneó ${s.primeraVez.por}.`, equipo), equipo, ahora);
        tx.set(doc(db, 'auditoria', reg.id), reg);
        return;
      }
      const refProd = doc(db, 'productos', accion.productoId);
      const sp = await tx.get(refProd);
      if (!sp.exists()) throw new ErrorRevision('Ese producto ya no existe.');
      const datos = sp.data() as Record<string, unknown>;
      const producto = normalizarProducto(accion.productoId, datos);
      const cambioCodigo = accion.tipo === 'ligar' ? ligarCodigo(producto, datos, s.codigo, accion.donde, accion.varianteId) : null;
      if (cambioCodigo && 'error' in cambioCodigo) throw new ErrorRevision(cambioCodigo.error);
      const varianteId = varianteParaCodigo(producto, s.codigo, accion.tipo === 'ligar' ? accion.varianteId : undefined);
      if (!varianteId) throw new ErrorRevision('Ese producto no tiene variantes.');
      const v = producto.variantes.find(x => x.id === varianteId)!;
      const refDestino = refConteo(db, revId, accion.productoId, varianteId);
      const refU = doc(db, COL_UBICACION, idUbicacion(accion.productoId, varianteId));
      const [sd, su] = [await tx.get(refDestino), await tx.get(refU)];
      const partes = cambioCodigo ? await partesResumenTx(tx, db) : null;
      // Muebles ya terminados: lo contado ahí queda ubicado (se lee su conteo antes de escribir).
      const plano = spl.exists() ? normalizarPlano(spl.data()) : null;
      const terminado = (e: string) => !!plano && plano.muebles.some(m => m.espacios.some(x => x.id === e) && rev.muebles[m.id]?.estado === 'terminada');
      const ubicar = Object.entries(s.porEspacio).filter(([e, n]) => n > 0 && !esEspacioTodo(e) && terminado(e));
      const conteoPlano = plano && ubicar.length ? await leerConteoTx(tx, db, plano, ubicar.map(([e]) => e)) : null;
      // ---- solo escrituras a partir de aquí
      if (cambioCodigo) {
        const nuevo = { ...cambioCodigo, ultimaAccion: { tipo: 'Editado', empleado: perfil.nombre, fecha: en, origen: `BRILLO (${equipo}) · código ligado en revisión` } };
        tx.update(refProd, nuevo);
        escribirEnResumen(tx, db, partes!, accion.productoId, { ...datos, ...nuevo });
      }
      const existencia = Math.max(0, Number(v.stock) || 0);
      const destino = sd.exists() ? (sd.data() as Conteo) : null;
      const porEspacio = { ...(destino?.porEspacio ?? {}) };
      const existenciaPorEspacio = { ...(destino?.existenciaPorEspacio ?? {}) };
      const contadoEnPorEspacio = { ...(destino?.contadoEnPorEspacio ?? {}) };
      for (const [e, n] of Object.entries(s.porEspacio)) {
        porEspacio[e] = (porEspacio[e] ?? 0) + n;
        if (!(e in existenciaPorEspacio)) existenciaPorEspacio[e] = existencia;
        contadoEnPorEspacio[e] = s.contadoEnPorEspacio?.[e] ?? s.contadoEn;
      }
      tx.set(refDestino, {
        ...(destino ?? {}), productoId: accion.productoId, varianteId, codigo: destino?.codigo ?? s.codigo, nombre: producto.nombre, variante: etiquetaVariante(v),
        porEspacio, existenciaPorEspacio, contadoEnPorEspacio, total: Object.values(porEspacio).reduce((a, b) => a + b, 0),
        contadoEn: en, contadoPor: destino?.contadoPor ?? s.contadoPor, existenciaAlContar: existencia
      });
      tx.set(sRef, { ...s, resuelto: { como: accion.tipo === 'alta' ? 'alta' : 'ligado', productoId: accion.productoId, varianteId, por: perfil.nombre, en } });
      if (conteoPlano) {
        const u: UbicacionPieza = su.exists() ? (su.data() as UbicacionPieza) : { productoId: accion.productoId, varianteId, lugares: {}, espacios: [] };
        const lugares = { ...u.lugares };
        for (const [e, n] of ubicar) { lugares[e] = (Number(lugares[e]) || 0) + n; conteoPlano.sumar(e, n); }
        tx.set(refU, { ...u, productoId: accion.productoId, varianteId, lugares, espacios: Object.keys(lugares), actualizadoEn: en });
        escribirConteoTx(tx, db, conteoPlano, en);
      }
      const texto = accion.tipo === 'alta'
        ? `Revisión ${revId}: código sin alta ${s.codigo} dado de alta como ${producto.nombre}; ${s.total} pieza(s) pasan a contarse ahí. Lo escaneó ${s.primeraVez.por}.`
        : `Revisión ${revId}: código sin alta ${s.codigo} ligado a ${producto.nombre} (${etiquetaVariante(v)}${cambioCodigo ? `, ${accion.donde === 'extra' ? 'en códigos extra' : 'como código de la variante'}` : ', ya tenía el código'}); ${s.total} pieza(s) pasan a contarse ahí. Lo escaneó ${s.primeraVez.por}.`;
      const reg = nuevoRegistroActividad(perfil, 'inventario', accion.tipo === 'alta' ? 'alta_codigo_sin_alta' : 'ligar_codigo_sin_alta', conOrigen(texto, equipo), equipo, ahora);
      tx.set(doc(db, 'auditoria', reg.id), reg);
    });
    return null;
  } catch (e) {
    return mensaje(e);
  }
}
