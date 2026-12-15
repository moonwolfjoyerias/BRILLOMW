// Fuente del árbol de equipo: la ÚNICA puerta por donde BRILLO lee y guarda
// el árbol (personas, líderes, puntos, rangos manuales, comisiones pagadas).
// Ningún otro archivo usa los documentos del árbol directo (lo revisa
// arbol/fuente.test.ts).
//
// El árbol vive SOLO en la Firebase de MW (la de BRILLO, `db`):
//   brilloArbol/arbol { value: JSON de la lista, updatedAt }
//   brilloArbol/meta  { value: JSON { lastTreeUpdate, lastPointsUpdate }, updatedAt }
// Aquí NUNCA se guarda viewPassword ni otro campo de contraseña.
//
// BRILLO ya no se conecta con mi-equipo (gala-mw-2026) para nada: ni lo lee
// ni lo escribe. Si brilloArbol/arbol no existe o no se puede leer, se
// muestra SIN_ARBOL_MW y no se guarda nada.
//
// Historial de mi-equipo (historialMiEquipo / historialMiEquipoMiembros, en
// la Firebase de MW): es SOLO un respaldo congelado. Ningún cálculo de BRILLO
// (puntos, rangos, comisiones, constancia, rifa) lo lee.
//
// Solo usa Firestore (por datos/firestore.ts): nada propio del navegador,
// así que funciona igual en la app de escritorio y en la tablet.
import { useEffect, useState } from 'react';
import { programarResumenes, TIPOS_CONFIG_RESUMEN } from './resumenEquipo';
import { db } from '../firebase';
import { doc, getDoc, onSnapshot, runTransaction, serverTimestamp, type Firestore } from '../datos/firestore';
import { leerMiembros, type Miembro } from './modelo';

/** La base donde vive el árbol (la de MW). Se puede cambiar en pruebas. */
export interface Conexiones { mw: Firestore }

export const UBICACION = { col: 'brilloArbol', arbol: 'arbol', meta: 'meta' } as const;

/** Error cuando brilloArbol/arbol no existe o no se puede leer: no se guarda nada. */
export const SIN_ARBOL_MW = 'No se pudo leer el árbol de MW';

/** Mismo error, pero cuando las reglas de Firebase no dejan leerlo: hay que arreglar permisos, no el árbol. */
export const SIN_PERMISO_ARBOL_MW = `${SIN_ARBOL_MW}: tu cuenta no tiene permiso para leer brilloArbol (revisa las reglas de Firebase o avisa a Administración).`;

const esPermiso = (e: unknown) => /permission/i.test(`${(e as { code?: string })?.code ?? ''} ${(e as Error)?.message ?? ''}`);

/**
 * Error de lectura del árbol que conserva la causa: si fue por permisos, lo
 * dice (y guarda el código original, p. ej. 'permission-denied'); si fue la
 * red u otra cosa, queda SIN_ARBOL_MW con el error original como `cause`.
 */
export function errorLecturaArbol(e: unknown): Error & { code?: string } {
  const code = (e as { code?: string })?.code;
  return Object.assign(new Error(esPermiso(e) ? SIN_PERMISO_ARBOL_MW : SIN_ARBOL_MW, { cause: e }), code ? { code } : {});
}

/** Texto para la pantalla cuando no se pudo escuchar el árbol en vivo. */
export const mensajeErrorArbol = (e: unknown) => (esPermiso(e) ? SIN_PERMISO_ARBOL_MW : `${SIN_ARBOL_MW}. Revisa la conexión.`);

/** ¿Este error quiere decir que el árbol de MW no se pudo leer (y no se guardó nada)? */
export const esErrorLecturaArbol = (e: unknown) => String((e as Error)?.message ?? '').startsWith(SIN_ARBOL_MW);

/** Conexiones reales de BRILLO. */
export const conexionesBrillo = (): Conexiones => ({ mw: db });

const refArbol = (c: Conexiones) => doc(c.mw, UBICACION.col, UBICACION.arbol);
const refMeta = (c: Conexiones) => doc(c.mw, UBICACION.col, UBICACION.meta);

// ------------------------------------------------------------ meta

export interface MetaArbol { lastTreeUpdate: string | null; lastPointsUpdate: string | null }

export function leerMeta(v: unknown): MetaArbol {
  try {
    const o = typeof v === 'string' ? JSON.parse(v) : null;
    return { lastTreeUpdate: o?.lastTreeUpdate ?? null, lastPointsUpdate: o?.lastPointsUpdate ?? null };
  } catch {
    return { lastTreeUpdate: null, lastPointsUpdate: null };
  }
}

// ------------------------------------------------------------ contraseñas

/** viewPassword y cualquier otro campo que sea una contraseña. */
export const esCampoContrasena = (k: string) => /pass(word)?|contrase(ñ|n)a|^clave/i.test(k);

/** Copia de la lista sin contraseñas (lo único que se guarda en la Firebase de MW). */
export function sinContrasenas(lista: Miembro[]): Miembro[] {
  return lista.map(m => Object.fromEntries(Object.entries(m).filter(([k]) => !esCampoContrasena(k))) as Miembro);
}

// ------------------------------------------------------------ lectura

/** El texto guardado en brilloArbol/arbol, si es una lista que se puede leer. */
function listaMW(valor: unknown): Miembro[] | null {
  if (typeof valor !== 'string' || !valor.trim()) return null;
  const l = leerMiembros(valor);
  return l.length || valor.trim() === '[]' ? l : null;
}

/** Lee el árbol una vez. Lanza SIN_ARBOL_MW si no existe o no se puede leer. */
export async function leerArbol(c: Conexiones = conexionesBrillo()): Promise<{ miembros: Miembro[]; meta: MetaArbol }> {
  let s, sm;
  try {
    [s, sm] = await Promise.all([getDoc(refArbol(c)), getDoc(refMeta(c))]);
  } catch (e) {
    throw errorLecturaArbol(e);
  }
  const miembros = s.exists() ? listaMW(s.data().value) : null;
  if (!miembros) throw new Error(SIN_ARBOL_MW);
  return { miembros, meta: leerMeta(sm.exists() ? sm.data().value : '') };
}

export type EstadoArbol =
  | { estado: 'cargando' }
  | { estado: 'error'; mensaje: string }
  | { estado: 'listo'; miembros: Miembro[]; meta: MetaArbol };

/** El árbol en vivo desde la Firebase de MW. */
export function useArbol(c?: Conexiones): EstadoArbol {
  const con = c ?? conexionesBrillo();
  const [estado, setEstado] = useState<EstadoArbol>({ estado: 'cargando' });
  const [meta, setMeta] = useState<MetaArbol>({ lastTreeUpdate: null, lastPointsUpdate: null });

  useEffect(() => onSnapshot(
    refArbol(con),
    s => {
      const l = s.exists() ? listaMW(s.data().value) : null;
      setEstado(l ? { estado: 'listo', miembros: l, meta: { lastTreeUpdate: null, lastPointsUpdate: null } } : { estado: 'error', mensaje: `${SIN_ARBOL_MW}. No cambies nada y avisa a soporte.` });
    },
    e => setEstado({ estado: 'error', mensaje: mensajeErrorArbol(e) })
  ), [con.mw]);

  useEffect(() => onSnapshot(
    refMeta(con),
    s => setMeta(leerMeta(s.exists() ? s.data().value : '')),
    () => undefined
  ), [con.mw]);

  return estado.estado === 'listo' ? { ...estado, meta } : estado;
}

// ------------------------------------------------------------ escritura

/** Lo que regresa `cambiar` en modificarArbol. */
export const SIN_CAMBIOS = Symbol('sin-cambios');
export type ResultadoCambio = string | null | void | typeof SIN_CAMBIOS;

export interface OpcionesModificar {
  /** Qué hacer con la meta (lastTreeUpdate / lastPointsUpdate). Sin esto, no se toca. */
  meta?: (m: MetaArbol) => void;
}

export interface ResultadoModificar {
  /** Si se escribió algo. */
  escrito: boolean;
}

/**
 * Aplica un cambio sobre el árbol más reciente de la Firebase de MW, dentro
 * de una transacción. `cambiar` modifica la lista y regresa null (guardar),
 * SIN_CAMBIOS (no guardar) o un texto de error (se lanza como Error).
 * Si brilloArbol/arbol no existe o no se puede leer, lanza SIN_ARBOL_MW (o
 * SIN_PERMISO_ARBOL_MW si las reglas no dejan leerlo) y no
 * guarda nada (nunca lo crea). Los demás errores de Firestore se lanzan tal
 * cual: cada quien los traduce a su mensaje.
 */
export async function modificarArbol(
  cambiar: (lista: Miembro[]) => ResultadoCambio,
  opciones: OpcionesModificar = {},
  c: Conexiones = conexionesBrillo()
): Promise<ResultadoModificar> {
  const escrito = await runTransaction(c.mw, async (tx): Promise<string | null> => {
    let s, sm;
    try {
      s = await tx.get(refArbol(c));
      // La meta se lee siempre que se va a cambiar: si brilloArbol/meta aún no
      // existe, se crea con los valores en blanco más el cambio.
      sm = opciones.meta ? await tx.get(refMeta(c)) : null;
    } catch (e) {
      throw errorLecturaArbol(e);
    }
    const lista = s.exists() ? listaMW(s.data().value) : null;
    if (!lista) throw new Error(SIN_ARBOL_MW);
    const r = cambiar(lista);
    if (typeof r === 'string') throw new Error(r);
    if (r === SIN_CAMBIOS) return null;
    const texto = JSON.stringify(sinContrasenas(lista));
    tx.set(refArbol(c), { value: texto, updatedAt: serverTimestamp() });
    if (opciones.meta) {
      const meta = leerMeta(sm?.exists() ? sm.data().value : '');
      opciones.meta(meta);
      tx.set(refMeta(c), { value: JSON.stringify(meta), updatedAt: serverTimestamp() }, { merge: true });
    }
    return texto;
  });
  // Resúmenes por persona para el portal (resumenEquipo/): en segundo plano,
  // con espera (60 s en BRILLO) para juntar guardados seguidos. Nunca lanza: si falla,
  // el árbol ya quedó guardado. Solo con la base real (`db`, donde están
  // personas/ y lee el portal); con otras conexiones (pruebas) no se programa.
  if (escrito !== null && c.mw === db) {
    try { programarResumenes(db, escrito); } catch (e) { console.warn('Resúmenes de equipo', e); }
  }
  return { escrito: escrito !== null };
}

/** El árbol guardado (texto y updatedAt) para los resúmenes de equipo; null si no hay. Nunca lanza. */
export async function leerArbolParaResumenes(c: Conexiones = conexionesBrillo()): Promise<{ texto: string; updatedAt: unknown } | null> {
  try {
    const s = await getDoc(refArbol(c));
    if (!s.exists()) return null;
    const d = s.data() as { value?: unknown; updatedAt?: unknown };
    return typeof d.value === 'string' ? { texto: d.value, updatedAt: d.updatedAt ?? null } : null;
  } catch {
    return null;
  }
}

/**
 * Admin cambió una regla del plan (rango, plan o comisión): se vuelven a
 * calcular los resúmenes de equipo con el árbol guardado (solo se escriben
 * los que cambian). Solo con la base real; nunca lanza.
 */
export async function refrescarResumenesPorConfig(tipo: string, c: Conexiones = conexionesBrillo(), programar: typeof programarResumenes = programarResumenes): Promise<void> {
  if (!TIPOS_CONFIG_RESUMEN.includes(tipo)) return;
  await refrescarResumenes(c, programar);
}

/**
 * Vuelve a programar los resúmenes con el árbol guardado (p. ej. porque
 * cambiaron las cuentas de personas/ o las reglas del plan). Solo con la
 * base real; nunca lanza.
 */
export async function refrescarResumenes(c: Conexiones = conexionesBrillo(), programar: typeof programarResumenes = programarResumenes): Promise<void> {
  if (c.mw !== db) return;
  try {
    const s = await getDoc(refArbol(c));
    const texto = s.exists() ? s.data().value : null;
    if (typeof texto === 'string' && texto.trim()) programar(db, texto);
  } catch (e) {
    console.warn('No se pudieron refrescar los resúmenes de equipo', e);
  }
}
