// Fuente del árbol de equipo: la ÚNICA puerta por donde BRILLO lee y guarda
// el árbol (personas, líderes, puntos, rangos manuales, comisiones pagadas).
// Ningún otro archivo usa dbEquipo ni los documentos del árbol directo (lo
// revisa arbol/fuente.test.ts).
//
// Dónde vive el árbol (mismo formato JSON en los dos lugares):
//   - Firebase de MW (la de BRILLO, `db`):
//       brilloArbol/arbol { value: JSON de la lista, updatedAt }
//       brilloArbol/meta  { value: JSON { lastTreeUpdate, lastPointsUpdate }, updatedAt }
//     Aquí NUNCA se guarda viewPassword ni otro campo de contraseña.
//   - mi-equipo (gala-mw-2026, proyecto viejo que se va a retirar):
//       arbolEquipo/team-tree-v2 y arbolEquipo/team-tree-meta
//
// Interruptor: si brilloArbol/arbol existe, la fuente es la Firebase de MW;
// si no existe (todavía no se muda), todo sigue en mi-equipo como antes.
// Se muda una sola vez desde Plan MW → "Mudar árbol" (mudarArbol).
//
// Historial de mi-equipo (historialMiEquipo / historialMiEquipoMiembros, en
// la Firebase de MW): es SOLO un respaldo congelado que llena el portal web.
// Ningún cálculo de BRILLO (puntos, rangos, comisiones, constancia, rifa) lo
// lee: buscado en todo src/ el 2026-12-04, cero referencias. Si algún día se
// usa, que sea solo para mostrarlo, nunca para sumar puntos.
//
// Después de mudar, BRILLO NUNCA vuelve a leer el árbol de mi-equipo: la copia
// espejo escribe allá, pero lo que se cambie directo en la página de
// mi-equipo no cuenta (lo prueba arbol/mudanza.test.ts).
//
// Solo usa Firestore (por datos/firestore.ts): nada propio del navegador,
// así que funciona igual en la app de escritorio y en la tablet.
import { useEffect, useState } from 'react';
import { db, dbEquipo } from '../firebase';
import { doc, getDoc, onSnapshot, runTransaction, serverTimestamp, setDoc, type Firestore } from '../datos/firestore';
import { leerMiembros, type Miembro } from './modelo';

export type Origen = 'mw' | 'mi-equipo';

/** Las dos bases: la de MW (BRILLO) y la de mi-equipo. */
export interface Conexiones { mw: Firestore; equipo: Firestore }

export const UBICACION: Record<Origen, { col: string; arbol: string; meta: string }> = {
  mw: { col: 'brilloArbol', arbol: 'arbol', meta: 'meta' },
  'mi-equipo': { col: 'arbolEquipo', arbol: 'team-tree-v2', meta: 'team-tree-meta' }
};

/** Límite propio antes del máximo de Firestore (1 MB por documento). */
export const LIMITE_KB = 700;

export const NOMBRE_ORIGEN: Record<Origen, string> = { mw: 'la Firebase de MW', 'mi-equipo': 'mi-equipo' };

export const AVISO_ESPEJO = 'Se guardó, pero no se pudo copiar a mi-equipo.';

/**
 * Marca en mi-equipo (campo aparte en team-tree-meta, fuera de `value`) de que
 * el árbol ya se mudó. Sirve a las cuentas que no pueden leer brilloArbol:
 * sin ella no hay forma de saber si el árbol ya se mudó, y guardar en
 * mi-equipo después de mudarlo se perdería con la siguiente copia espejo.
 */
export const MARCA_MUDADO = 'mudadoAMW';

export const REGLAS_SIN_PUBLICAR = 'Primero publica las reglas de brilloArbol en Firebase';

export const YA_MUDADO = 'El árbol ya se mudó';

export const SIN_PERMISO_MW = 'El árbol ya vive en la Firebase de MW y tu cuenta no tiene permiso para guardarlo allá. No se guardó nada; avisa a Administración.';

/** Conexiones reales de BRILLO. */
export const conexionesBrillo = (): Conexiones => ({ mw: db, equipo: dbEquipo });

const bdDe = (c: Conexiones, o: Origen) => (o === 'mw' ? c.mw : c.equipo);
const refArbol = (c: Conexiones, o: Origen) => doc(bdDe(c, o), UBICACION[o].col, UBICACION[o].arbol);
const refMeta = (c: Conexiones, o: Origen) => doc(bdDe(c, o), UBICACION[o].col, UBICACION[o].meta);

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

/** Copia de la lista sin contraseñas (lo que se guarda en la Firebase de MW). */
export function sinContrasenas(lista: Miembro[]): Miembro[] {
  return lista.map(m => Object.fromEntries(Object.entries(m).filter(([k]) => !esCampoContrasena(k))) as Miembro);
}

/** Pone en `lista` las contraseñas que cada persona ya tenía en `previa` (por id). */
export function conContrasenasDe(lista: Miembro[], previa: Miembro[]): Miembro[] {
  const claves = new Map(previa.map(m => [m.id, Object.entries(m).filter(([k, v]) => esCampoContrasena(k) && v != null && v !== '')]));
  return lista.map(m => {
    const limpio = Object.fromEntries(Object.entries(m).filter(([k]) => !esCampoContrasena(k))) as Miembro;
    return { ...limpio, ...Object.fromEntries(claves.get(m.id) ?? []) } as Miembro;
  });
}

/** Tamaño en bytes (UTF-8) del texto que se guarda. */
export const tamanoBytes = (s: string) => new TextEncoder().encode(s).length;

/**
 * Compara dos árboles: mismas personas y mismos campos (sin contar
 * contraseñas). Regresa null si son iguales, o qué es distinto.
 */
export function compararArboles(a: Miembro[], b: Miembro[]): string | null {
  const norm = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(norm);
    if (v && typeof v === 'object') return Object.fromEntries(Object.keys(v as object).sort().filter(k => (v as Record<string, unknown>)[k] !== undefined).map(k => [k, norm((v as Record<string, unknown>)[k])]));
    return v;
  };
  const mapa = (l: Miembro[]) => new Map(sinContrasenas(l).map(m => [m.id, JSON.stringify(norm(m))]));
  const ma = mapa(a);
  const mb = mapa(b);
  if (ma.size !== a.length || mb.size !== b.length) return 'Hay personas con el mismo id.';
  if (ma.size !== mb.size) return `Distinto número de personas (${ma.size} y ${mb.size}).`;
  for (const [id, t] of ma) {
    if (!mb.has(id)) return `Falta la persona ${id}.`;
    if (mb.get(id) !== t) return `Los datos de ${id} no coinciden.`;
  }
  return null;
}

// ------------------------------------------------------------ interruptor

const esPermiso = (e: unknown) => /permission/i.test(String((e as { code?: string })?.code ?? '') + String((e as Error)?.message ?? ''));

/**
 * ¿Dónde vive el árbol hoy? Si brilloArbol/arbol existe, en la Firebase de
 * MW; si no existe (o esta cuenta aún no puede leerlo), en mi-equipo.
 */
export async function origenActual(c: Conexiones = conexionesBrillo()): Promise<Origen> {
  try {
    return (await getDoc(refArbol(c, 'mw'))).exists() ? 'mw' : 'mi-equipo';
  } catch (e) {
    if (esPermiso(e)) return 'mi-equipo';
    throw e;
  }
}

/** ¿mi-equipo dice que el árbol ya se mudó? (ver MARCA_MUDADO) */
async function yaMudadoSegunMiEquipo(c: Conexiones): Promise<boolean> {
  const s = await getDoc(refMeta(c, 'mi-equipo'));
  return s.exists() && s.data()[MARCA_MUDADO] === true;
}

/** Lee el árbol una vez, de la fuente que toque. */
export async function leerArbol(c: Conexiones = conexionesBrillo()): Promise<{ origen: Origen; miembros: Miembro[]; meta: MetaArbol }> {
  const origen = await origenActual(c);
  const [s, sm] = await Promise.all([getDoc(refArbol(c, origen)), getDoc(refMeta(c, origen))]);
  return { origen, miembros: leerMiembros(s.exists() ? s.data().value : ''), meta: leerMeta(sm.exists() ? sm.data().value : '') };
}

// ------------------------------------------------------------ lectura en vivo

export type EstadoArbol =
  | { estado: 'cargando' }
  | { estado: 'error'; mensaje: string }
  | { estado: 'listo'; miembros: Miembro[]; meta: MetaArbol; origen: Origen };

/** El texto guardado en brilloArbol/arbol, si es una lista que se puede leer. */
function listaMW(valor: unknown): Miembro[] | null {
  if (typeof valor !== 'string' || !valor.trim()) return null;
  const l = leerMiembros(valor);
  return l.length || valor.trim() === '[]' ? l : null;
}

/**
 * El árbol en vivo, de la fuente que toque (cambia sola cuando se muda).
 * La lista y la meta se guardan junto con la fuente de donde salieron: al
 * cambiar de fuente no se sigue mostrando la lista de la anterior.
 */
export function useArbol(c?: Conexiones): EstadoArbol {
  const con = c ?? conexionesBrillo();
  const [origen, setOrigen] = useState<Origen | null>(null);
  const [lista, setLista] = useState<{ origen: Origen; miembros: Miembro[] } | null>(null);
  const [meta, setMeta] = useState<{ origen: Origen; meta: MetaArbol } | null>(null);
  const [error, setError] = useState<{ origen: Origen | null; mensaje: string } | null>(null);

  // 1) El interruptor: ¿existe brilloArbol/arbol? Si existe, su lista se lee aquí mismo.
  useEffect(() => onSnapshot(
    refArbol(con, 'mw'),
    s => {
      if (!s.exists()) { setOrigen('mi-equipo'); return; }
      setOrigen('mw');
      const l = listaMW(s.data().value);
      if (l) { setLista({ origen: 'mw', miembros: l }); setError(null); }
      else { setLista(null); setError({ origen: 'mw', mensaje: 'El árbol guardado en la Firebase de MW no se pudo leer. No cambies nada y avisa a soporte.' }); }
    },
    e => {
      if (esPermiso(e)) setOrigen('mi-equipo');
      else setError({ origen: null, mensaje: 'No se pudo leer el árbol. Revisa la conexión.' });
    }
  ), [con.mw]);

  // 2) La meta (y en mi-equipo, también la lista) de la fuente elegida.
  useEffect(() => {
    if (!origen) return;
    const cortes = [onSnapshot(refMeta(con, origen), s => setMeta({ origen, meta: leerMeta(s.exists() ? s.data().value : '') }), () => undefined)];
    if (origen === 'mi-equipo') {
      cortes.push(onSnapshot(
        refArbol(con, 'mi-equipo'),
        s => { setLista({ origen: 'mi-equipo', miembros: leerMiembros(s.exists() ? s.data().value : '') }); setError(null); },
        () => setError({ origen: 'mi-equipo', mensaje: 'No se pudo leer el árbol de mi-equipo. Revisa la conexión.' })
      ));
    }
    return () => cortes.forEach(f => f());
  }, [origen, con.mw, con.equipo]);

  return estadoVisible(origen, lista, meta, error);
}

/**
 * Qué muestra useArbol: solo cuenta la lista y la meta que salieron de la
 * fuente actual; lo que quedó de la fuente anterior no se muestra.
 */
export function estadoVisible(
  origen: Origen | null,
  lista: { origen: Origen; miembros: Miembro[] } | null,
  meta: { origen: Origen; meta: MetaArbol } | null,
  error: { origen: Origen | null; mensaje: string } | null
): EstadoArbol {
  const miembros = lista && lista.origen === origen ? lista.miembros : null;
  const metaActual = meta && meta.origen === origen ? meta.meta : { lastTreeUpdate: null, lastPointsUpdate: null };
  if (error && (error.origen === null || error.origen === origen) && !miembros) return { estado: 'error', mensaje: error.mensaje };
  return miembros && origen ? { estado: 'listo', miembros, meta: metaActual, origen } : { estado: 'cargando' };
}

/** Contraseñas de vista que tiene mi-equipo (solo para la pestaña "Contraseña"). */
export function useContrasenasMiEquipo(c?: Conexiones): Map<string, string> | null {
  const con = c ?? conexionesBrillo();
  const [mapa, setMapa] = useState<Map<string, string> | null>(null);
  useEffect(() => onSnapshot(
    refArbol(con, 'mi-equipo'),
    s => setMapa(new Map(leerMiembros(s.exists() ? s.data().value : '').filter(m => m.viewPassword).map(m => [m.id, String(m.viewPassword)]))),
    () => setMapa(new Map())
  ), [con.equipo]);
  return mapa;
}

// ------------------------------------------------------------ escritura

/** Lo que regresa `cambiar` en modificarArbol. */
export const SIN_CAMBIOS = Symbol('sin-cambios');
export type ResultadoCambio = string | null | void | typeof SIN_CAMBIOS;

export interface OpcionesModificar {
  /** Qué hacer con la meta (lastTreeUpdate / lastPointsUpdate). Sin esto, no se toca. */
  meta?: (m: MetaArbol) => void;
  /** Forzar dónde se guarda. Solo "mi-equipo" para las contraseñas. */
  destino?: 'mi-equipo';
  /** Si el árbol no existe, no se guarda nada (en vez de crearlo). */
  soloSiExiste?: boolean;
}

export interface ResultadoModificar {
  /** Si se escribió algo. */
  escrito: boolean;
  origen: Origen;
  /** Aviso amarillo (p. ej. el espejo a mi-equipo falló); el guardado sí quedó. */
  aviso: string | null;
}

/**
 * Aplica un cambio sobre el árbol más reciente, dentro de una transacción,
 * en la fuente que toque. `cambiar` modifica la lista y regresa null (guardar),
 * SIN_CAMBIOS (no guardar) o un texto de error (se lanza como Error).
 * Lanza los errores de Firestore: cada quien los traduce a su mensaje.
 */
export async function modificarArbol(
  cambiar: (lista: Miembro[]) => ResultadoCambio,
  opciones: OpcionesModificar = {},
  c: Conexiones = conexionesBrillo()
): Promise<ResultadoModificar> {
  const transaccion = (o: Origen, mwNoExiste: { v: boolean }) => runTransaction(bdDe(c, o), async tx => {
    mwNoExiste.v = false;
    let escrito: { lista: string; meta: string | null } | null = null;
    const ref = refArbol(c, o);
    const s = await tx.get(ref);
    const sm = opciones.meta ? await tx.get(refMeta(c, o)) : null;
    if (o === 'mw' && !s.exists()) { mwNoExiste.v = true; return null; }
    if (!s.exists() && opciones.soloSiExiste) return null;
    const crudo = s.exists() ? s.data().value : '';
    // En la Firebase de MW el documento existe: si su lista no se puede leer
    // (vacía, otro tipo o dañada) no se guarda nada, para no pisar el árbol.
    if (o === 'mw' && !listaMW(crudo)) throw new Error('El árbol guardado no se pudo leer; no se cambió nada para no perder datos.');
    const lista = leerMiembros(crudo ?? '');
    if (typeof crudo === 'string' && crudo.trim() && crudo.trim() !== '[]' && !lista.length) {
      throw new Error('El árbol guardado no se pudo leer; no se cambió nada para no perder datos.');
    }
    const r = cambiar(lista);
    if (typeof r === 'string') throw new Error(r);
    if (r === SIN_CAMBIOS) return null;
    const texto = JSON.stringify(o === 'mw' ? sinContrasenas(lista) : lista);
    tx.set(ref, { value: texto, updatedAt: serverTimestamp() });
    let textoMeta: string | null = null;
    if (opciones.meta && sm) {
      const meta = leerMeta(sm.exists() ? sm.data().value : '');
      opciones.meta(meta);
      textoMeta = JSON.stringify(meta);
      // merge: en mi-equipo se conserva la marca de mudado (MARCA_MUDADO).
      tx.set(refMeta(c, o), { value: textoMeta, updatedAt: serverTimestamp() }, { merge: true });
    }
    escrito = { lista: texto, meta: textoMeta };
    return escrito;
  });

  if (opciones.destino !== 'mi-equipo') {
    const noExiste = { v: false };
    let r: { lista: string; meta: string | null } | null = null;
    let enMW = true;
    try {
      r = await transaccion('mw', noExiste);
    } catch (e) {
      // Sin permiso para LEER brilloArbol: antes de mudar (reglas aún sin
      // publicar) sigue en mi-equipo. Si sí se puede leer y ya existe, el
      // error es real. Y si mi-equipo dice que ya se mudó, NO se guarda en
      // mi-equipo: la siguiente copia espejo lo borraría sin avisar.
      if (!esPermiso(e) || (await origenActual(c)) === 'mw') throw e;
      if (await yaMudadoSegunMiEquipo(c)) throw new Error(SIN_PERMISO_MW);
      enMW = false;
    }
    if (enMW && !noExiste.v) {
      if (!r) return { escrito: false, origen: 'mw', aviso: null };
      const aviso = await espejoAMiEquipo(c, r.lista, r.meta);
      return { escrito: true, origen: 'mw', aviso };
    }
  }
  const r = await transaccion('mi-equipo', { v: false });
  return { escrito: !!r, origen: 'mi-equipo', aviso: null };
}

// ------------------------------------------------------------ espejo a mi-equipo
// QUITAR EN PARTE 6: copia temporal a mi-equipo mientras el portal siga
// leyendo de allá. Todo el espejo vive solo en esta función; al quitarla,
// modificarArbol deja de llamarla y ya.

/**
 * Copia a team-tree-v2 / team-tree-meta lo que se acaba de guardar en la
 * Firebase de MW, CONSERVANDO el viewPassword que cada persona ya tenía en
 * mi-equipo. Si falla no deshace nada: regresa el aviso amarillo.
 */
async function espejoAMiEquipo(c: Conexiones, listaMW: string, metaMW: string | null): Promise<string | null> {
  try {
    await runTransaction(c.equipo, async tx => {
      const ref = refArbol(c, 'mi-equipo');
      const s = await tx.get(ref);
      const previa = leerMiembros(s.exists() ? s.data().value : '');
      tx.set(ref, { value: JSON.stringify(conContrasenasDe(leerMiembros(listaMW), previa)), updatedAt: serverTimestamp() });
      if (metaMW !== null) tx.set(refMeta(c, 'mi-equipo'), { value: metaMW, updatedAt: serverTimestamp(), [MARCA_MUDADO]: true }, { merge: true });
    });
    return null;
  } catch {
    return AVISO_ESPEJO;
  }
}

// ------------------------------------------------------------ mudanza (una sola vez)

export interface RevisionMudanza {
  origen: Origen;
  /** Las personas del árbol de mi-equipo (para revisar repetidos y sin vincular antes de mudar). */
  miembros: Miembro[];
  personas: number;
  /** Personas a las que se les quitará la contraseña. */
  conContrasena: number;
  kb: number;
  /** Si no se puede mudar, por qué. */
  bloqueo: string | null;
}

async function leerMiEquipo(c: Conexiones) {
  const [s, sm] = await Promise.all([getDoc(refArbol(c, 'mi-equipo')), getDoc(refMeta(c, 'mi-equipo'))]);
  const crudo = s.exists() ? s.data().value : '';
  const lista = leerMiembros(crudo ?? '');
  const metaTexto = JSON.stringify(leerMeta(sm.exists() ? sm.data().value : ''));
  const ilegible = typeof crudo === 'string' && crudo.trim() && crudo.trim() !== '[]' && !lista.length;
  // Tal cual está guardada (sin normalizar), para copiarla igual.
  let tal: Record<string, unknown>[] = [];
  try { const l = JSON.parse(String(crudo || '[]')); if (Array.isArray(l)) tal = l; } catch { /* ilegible */ }
  return { lista, tal, metaTexto, ilegible, existe: s.exists() };
}

/** Lo que se va a mudar, sin escribir nada. */
export async function revisarMudanza(c: Conexiones = conexionesBrillo()): Promise<RevisionMudanza> {
  // Se lee brilloArbol/arbol directo (no con origenActual) para distinguir
  // "no existe" de "las reglas no dejan leerlo": sin reglas publicadas la
  // mudanza fallaría a medias, así que ni se intenta.
  let origen: Origen = 'mi-equipo';
  let reglas = true;
  try {
    if ((await getDoc(refArbol(c, 'mw'))).exists()) origen = 'mw';
  } catch (e) {
    if (!esPermiso(e)) throw e;
    reglas = false;
  }
  const { lista, ilegible, existe } = await leerMiEquipo(c);
  const kb = tamanoBytes(JSON.stringify(sinContrasenas(lista))) / 1024;
  const bloqueo = origen === 'mw' ? YA_MUDADO
    : !reglas ? REGLAS_SIN_PUBLICAR
    : !existe || !lista.length ? (ilegible ? 'El árbol de mi-equipo no se pudo leer.' : 'mi-equipo no tiene árbol que mudar.')
    : kb > LIMITE_KB ? `El árbol pesa ${kb.toFixed(1)} KB, más de ${LIMITE_KB} KB. Avisa antes de mudarlo (Firestore permite 1 MB por documento).`
    : null;
  return { origen, miembros: lista, personas: lista.length, conContrasena: lista.filter(m => Object.keys(m).some(k => esCampoContrasena(k) && m[k])).length, kb, bloqueo };
}

export type ResultadoMudanza = { ok: true; personas: number; mensaje: string } | { ok: false; mensaje: string };

/**
 * Muda el árbol de mi-equipo a la Firebase de MW: lee team-tree-v2 y
 * team-tree-meta, quita contraseñas, escribe brilloArbol/arbol y
 * brilloArbol/meta, vuelve a leer y compara. Solo si brilloArbol/arbol no
 * existe todavía. En mi-equipo solo pone la marca de mudado (MARCA_MUDADO),
 * un campo aparte en team-tree-meta: la lista y `value` no se tocan.
 */
export async function mudarArbol(c: Conexiones = conexionesBrillo()): Promise<ResultadoMudanza> {
  try {
    const rev = await revisarMudanza(c);
    if (rev.bloqueo) return { ok: false, mensaje: rev.bloqueo };
    const { lista, tal, metaTexto } = await leerMiEquipo(c);
    const texto = JSON.stringify(sinContrasenas(tal as Miembro[]));
    if (tamanoBytes(texto) / 1024 > LIMITE_KB) return { ok: false, mensaje: `El árbol pesa más de ${LIMITE_KB} KB. Avisa antes de mudarlo.` };
    // Primero la marca en mi-equipo (un campo aparte, no toca la lista ni
    // `value`): si falla, no se muda nada. Si después falla la escritura en
    // MW, la marca queda y se puede volver a intentar sin problema.
    await setDoc(refMeta(c, 'mi-equipo'), { [MARCA_MUDADO]: true, mudadoEn: new Date().toISOString() }, { merge: true });
    await runTransaction(c.mw, async tx => {
      const s = await tx.get(refArbol(c, 'mw'));
      if (s.exists()) throw new Error(`${YA_MUDADO} (alguien lo mudó hace un momento).`);
      tx.set(refArbol(c, 'mw'), { value: texto, updatedAt: serverTimestamp() });
      tx.set(refMeta(c, 'mw'), { value: metaTexto, updatedAt: serverTimestamp() });
    });
    // Verificación: se vuelve a leer lo guardado y se compara con mi-equipo.
    const [s, sm] = await Promise.all([getDoc(refArbol(c, 'mw')), getDoc(refMeta(c, 'mw'))]);
    const guardado = s.exists() ? String(s.data().value ?? '') : '';
    const releida = leerMiembros(guardado);
    const crudoMW = JSON.parse(guardado || '[]') as Record<string, unknown>[];
    if (crudoMW.some(m => m && Object.keys(m).some(esCampoContrasena))) {
      return { ok: false, mensaje: 'Se guardó, pero la copia tiene contraseñas. Avisa a soporte.' };
    }
    const dif = compararArboles(lista, releida);
    if (crudoMW.length !== tal.length) return { ok: false, mensaje: 'Se guardó, pero la verificación no coincide: distinto número de registros. Avisa a soporte.' };
    if (dif) return { ok: false, mensaje: `Se guardó, pero la verificación no coincide: ${dif} Avisa a soporte.` };
    if (!sm.exists() || JSON.stringify(leerMeta(sm.data().value)) !== metaTexto) return { ok: false, mensaje: 'Se guardó el árbol, pero las fechas de actualización no coinciden. Avisa a soporte.' };
    return { ok: true, personas: releida.length, mensaje: `Árbol mudado y verificado: ${releida.length} personas` };
  } catch (e) {
    const m = (e as Error)?.message ?? '';
    return { ok: false, mensaje: esPermiso(e) ? 'Tu cuenta no tiene permiso para escribir el árbol en la Firebase de MW (revisa las reglas).' : m && !/network|unavailable|offline/i.test(m) ? m : 'No se pudo mudar el árbol. Revisa la conexión.' };
  }
}
