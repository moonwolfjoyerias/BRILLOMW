// Cajas configurables (Configuración → Cajas, solo Administración).
//
// Cada caja pertenece a un LUGAR (tienda, evento, sucursal). El inventario
// sigue siendo uno solo y los folios son de toda la tienda: el lugar solo
// sirve para agrupar cajas (p. ej. el corte general de un lugar).
//
// Vive en brilloConfig/cajas. Si nunca se ha guardado, se usan las de siempre:
// caja1 "Caja 1" y caja2 "Caja 2" en "Tienda". Esos ids no cambian, para que
// el historial (turnos, ventas, cortes) siga ligado. Las cajas y los lugares
// nunca se borran (solo se desactivan) y sus ids nunca se reutilizan: salen
// de un contador que solo crece.
//
// 'en_linea' no es una caja de aquí: es la de pedidos pagados en la página.
import { useSyncExternalStore } from 'react';

export const DOC_CAJAS = ['brilloConfig', 'cajas'] as const;
export const CAJA_EN_LINEA = 'en_linea';
export const LUGAR_TIENDA = 'tienda';

export interface Lugar { id: string; nombre: string; activo: boolean }
export interface Caja { id: string; nombre: string; lugarId: string; activa: boolean; orden: number }
export interface ConfigCajas {
  lugares: Lugar[];
  cajas: Caja[];
  /** Siguiente número para un id nuevo (caja3, lugar2…); solo crece. */
  siguienteCaja: number;
  siguienteLugar: number;
}

export const CAJAS_POR_OMISION: ConfigCajas = {
  lugares: [{ id: LUGAR_TIENDA, nombre: 'Tienda', activo: true }],
  cajas: [
    { id: 'caja1', nombre: 'Caja 1', lugarId: LUGAR_TIENDA, activa: true, orden: 1 },
    { id: 'caja2', nombre: 'Caja 2', lugarId: LUGAR_TIENDA, activa: true, orden: 2 }
  ],
  siguienteCaja: 3,
  siguienteLugar: 2
};

const texto = (x: unknown) => (typeof x === 'string' ? x.trim() : '');
const numeroDeId = (id: string, prefijo: string) => {
  const m = new RegExp(`^${prefijo}(\\d+)$`).exec(id);
  return m ? Number(m[1]) : 0;
};

/** Lo guardado en brilloConfig/cajas, completo y seguro de usar (sin nada guardado: las de siempre). */
export function normalizarCajas(datos: unknown): ConfigCajas {
  const d = (datos && typeof datos === 'object' ? datos : {}) as Record<string, unknown>;
  if (!Array.isArray(d.cajas) || !d.cajas.length) return CAJAS_POR_OMISION;
  const lugares: Lugar[] = (Array.isArray(d.lugares) ? d.lugares : [])
    .filter((l): l is Record<string, unknown> => !!l && typeof l === 'object' && !!texto((l as Record<string, unknown>).id))
    .map(l => ({ id: texto(l.id), nombre: texto(l.nombre) || texto(l.id), activo: l.activo !== false }));
  const cajas: Caja[] = d.cajas
    .filter((c): c is Record<string, unknown> => !!c && typeof c === 'object' && !!texto((c as Record<string, unknown>).id))
    .map((c, i) => ({
      id: texto(c.id),
      nombre: texto(c.nombre) || texto(c.id),
      lugarId: texto(c.lugarId) || LUGAR_TIENDA,
      activa: c.activa !== false,
      orden: Number.isFinite(Number(c.orden)) ? Number(c.orden) : i + 1
    }));
  // Un lugar que alguna caja usa siempre existe (aunque se haya perdido del documento).
  for (const c of cajas) {
    if (!lugares.some(l => l.id === c.lugarId)) lugares.push({ id: c.lugarId, nombre: c.lugarId === LUGAR_TIENDA ? 'Tienda' : c.lugarId, activo: true });
  }
  const maxCaja = Math.max(2, ...cajas.map(c => numeroDeId(c.id, 'caja')));
  const maxLugar = Math.max(1, ...lugares.map(l => numeroDeId(l.id, 'lugar')));
  return {
    lugares,
    cajas,
    siguienteCaja: Math.max(Number(d.siguienteCaja) || 0, maxCaja + 1),
    siguienteLugar: Math.max(Number(d.siguienteLugar) || 0, maxLugar + 1)
  };
}

/** Las cajas ordenadas (por orden y luego por nombre). */
export const cajasOrdenadas = (c: ConfigCajas) => [...c.cajas].sort((a, b) => a.orden - b.orden || a.nombre.localeCompare(b.nombre));
/** Las que se usan hoy: activas y de un lugar activo. */
export const cajasActivas = (c: ConfigCajas) => cajasOrdenadas(c).filter(x => x.activa && c.lugares.some(l => l.id === x.lugarId && l.activo));
export const lugaresActivos = (c: ConfigCajas) => c.lugares.filter(l => l.activo);
/** Ids de las cajas de un lugar ('todos' = todas). Incluye las desactivadas, para el historial. */
export function cajasDelLugar(c: ConfigCajas, lugar: string): string[] | null {
  return lugar === 'todos' || !lugar ? null : c.cajas.filter(x => x.lugarId === lugar).map(x => x.id);
}
/** ¿La caja es del lugar elegido? ('todos' o vacío = sí). 'en_linea' no es de ningún lugar. */
export function esDelLugar(c: ConfigCajas, caja: string, lugar: string): boolean {
  const ids = cajasDelLugar(c, lugar);
  return !ids || ids.includes(caja);
}

/**
 * Cajas que salen en el corte del día: las activas y, aunque ya esté
 * desactivada (o no esté en la configuración), cualquiera con turno hoy.
 */
export function filasDelCorte(c: ConfigCajas, turnos: { caja: string }[]): Caja[] {
  const lista = cajasActivas(c);
  for (const t of turnos) {
    if (t.caja === CAJA_EN_LINEA || lista.some(x => x.id === t.caja)) continue;
    lista.push(c.cajas.find(x => x.id === t.caja) ?? { id: t.caja, nombre: nombreDeCaja(c, t.caja), lugarId: LUGAR_TIENDA, activa: false, orden: 999 });
  }
  return lista;
}

/** Lugares que tienen alguna caja en el corte (para el selector "Todos los lugares / <lugar>"). */
export function lugaresDelCorte(c: ConfigCajas, filas: { lugarId: string }[]): Lugar[] {
  const ids = new Set(filas.map(f => f.lugarId));
  return c.lugares.filter(l => ids.has(l.id));
}

/**
 * La caja de este equipo: la guardada si sigue activa; si no, la primera
 * activa. Mientras no llega la configuración se respeta la guardada.
 */
export function cajaDelEquipo(c: ConfigCajas, guardada: string, cargada: boolean): string {
  if (!cargada) return guardada;
  const activas = cajasActivas(c);
  return activas.some(x => x.id === guardada) ? guardada : activas[0]?.id ?? guardada;
}

/** Las filas del corte de un lugar ('todos' = todas): el corte general suma solo esas. */
export function filasDelLugar<T extends { lugarId: string }>(filas: T[], lugar: string): T[] {
  return lugar === 'todos' || !lugar ? filas : filas.filter(f => f.lugarId === lugar);
}

/** Nombre de cualquier caja, aunque esté desactivada; 'en_linea' = Caja en línea. */
export function nombreDeCaja(c: ConfigCajas, id: string): string {
  if (id === CAJA_EN_LINEA) return 'Caja en línea';
  return c.cajas.find(x => x.id === id)?.nombre ?? CAJAS_POR_OMISION.cajas.find(x => x.id === id)?.nombre ?? id;
}
export const nombreDeLugar = (c: ConfigCajas, id: string) => c.lugares.find(l => l.id === id)?.nombre ?? id;

// ------------------------------------------------------------ cambios (puros)

export type Resultado = { ok: true; config: ConfigCajas; cambio: string } | { ok: false; error: string };
const mismoNombre = (a: string, b: string) => a.trim().toLocaleLowerCase('es') === b.trim().toLocaleLowerCase('es');

export function agregarLugar(c: ConfigCajas, nombre: string): Resultado {
  const n = nombre.trim();
  if (!n) return { ok: false, error: 'Escribe el nombre del lugar.' };
  if (c.lugares.some(l => mismoNombre(l.nombre, n))) return { ok: false, error: `Ya hay un lugar llamado "${n}".` };
  const id = `lugar${c.siguienteLugar}`;
  return { ok: true, config: { ...c, lugares: [...c.lugares, { id, nombre: n, activo: true }], siguienteLugar: c.siguienteLugar + 1 }, cambio: `nuevo lugar "${n}"` };
}

export function renombrarLugar(c: ConfigCajas, id: string, nombre: string): Resultado {
  const l = c.lugares.find(x => x.id === id);
  const n = nombre.trim();
  if (!l) return { ok: false, error: 'Ese lugar ya no existe.' };
  if (!n) return { ok: false, error: 'Escribe el nombre del lugar.' };
  if (n === l.nombre) return { ok: false, error: 'El nombre es el mismo.' };
  if (c.lugares.some(x => x.id !== id && mismoNombre(x.nombre, n))) return { ok: false, error: `Ya hay un lugar llamado "${n}".` };
  return { ok: true, config: { ...c, lugares: c.lugares.map(x => (x.id === id ? { ...x, nombre: n } : x)) }, cambio: `lugar "${l.nombre}" ahora se llama "${n}"` };
}

/** Activa o desactiva un lugar. No se desactiva si tiene cajas activas. */
export function activarLugar(c: ConfigCajas, id: string, activo: boolean): Resultado {
  const l = c.lugares.find(x => x.id === id);
  if (!l) return { ok: false, error: 'Ese lugar ya no existe.' };
  if (l.activo === activo) return { ok: false, error: activo ? 'El lugar ya está activo.' : 'El lugar ya está desactivado.' };
  if (!activo) {
    const activas = c.cajas.filter(x => x.lugarId === id && x.activa);
    if (activas.length) return { ok: false, error: `"${l.nombre}" tiene cajas activas (${activas.map(x => x.nombre).join(', ')}). Desactívalas o pásalas a otro lugar primero.` };
    if (c.lugares.filter(x => x.activo).length <= 1) return { ok: false, error: 'Debe quedar al menos un lugar activo.' };
  }
  return { ok: true, config: { ...c, lugares: c.lugares.map(x => (x.id === id ? { ...x, activo } : x)) }, cambio: `lugar "${l.nombre}" ${activo ? 'activado' : 'desactivado'}` };
}

export function agregarCaja(c: ConfigCajas, nombre: string, lugarId: string): Resultado {
  const n = nombre.trim();
  const lugar = c.lugares.find(l => l.id === lugarId);
  if (!n) return { ok: false, error: 'Escribe el nombre de la caja.' };
  if (!lugar || !lugar.activo) return { ok: false, error: 'Elige un lugar activo.' };
  if (c.cajas.some(x => mismoNombre(x.nombre, n))) return { ok: false, error: `Ya hay una caja llamada "${n}".` };
  // Nunca se reutiliza un id (aunque alguien haya escrito una caja con ese id a mano).
  let num = c.siguienteCaja;
  while (c.cajas.some(x => x.id === `caja${num}`) || `caja${num}` === CAJA_EN_LINEA) num++;
  const orden = Math.max(0, ...c.cajas.map(x => x.orden)) + 1;
  const nueva: Caja = { id: `caja${num}`, nombre: n, lugarId, activa: true, orden };
  return { ok: true, config: { ...c, cajas: [...c.cajas, nueva], siguienteCaja: num + 1 }, cambio: `nueva caja "${n}" en ${lugar.nombre}` };
}

/** Cambia nombre y/o lugar de una caja. */
export function editarCaja(c: ConfigCajas, id: string, cambios: { nombre?: string; lugarId?: string }): Resultado {
  const caja = c.cajas.find(x => x.id === id);
  if (!caja) return { ok: false, error: 'Esa caja ya no existe.' };
  const nombre = cambios.nombre === undefined ? caja.nombre : cambios.nombre.trim();
  const lugarId = cambios.lugarId ?? caja.lugarId;
  if (!nombre) return { ok: false, error: 'Escribe el nombre de la caja.' };
  if (c.cajas.some(x => x.id !== id && mismoNombre(x.nombre, nombre))) return { ok: false, error: `Ya hay una caja llamada "${nombre}".` };
  const lugar = c.lugares.find(l => l.id === lugarId);
  if (!lugar) return { ok: false, error: 'Elige un lugar.' };
  if (lugarId !== caja.lugarId && !lugar.activo) return { ok: false, error: 'Elige un lugar activo.' };
  const partes: string[] = [];
  if (nombre !== caja.nombre) partes.push(`caja "${caja.nombre}" ahora se llama "${nombre}"`);
  if (lugarId !== caja.lugarId) partes.push(`caja "${nombre}" pasó de ${nombreDeLugar(c, caja.lugarId)} a ${lugar.nombre}`);
  if (!partes.length) return { ok: false, error: 'No cambiaste nada.' };
  return { ok: true, config: { ...c, cajas: c.cajas.map(x => (x.id === id ? { ...x, nombre, lugarId } : x)) }, cambio: partes.join('; ') };
}

/** Sube (−1) o baja (+1) una caja en el orden en que se muestran. */
export function moverCaja(c: ConfigCajas, id: string, direccion: -1 | 1): Resultado {
  const lista = cajasOrdenadas(c);
  const i = lista.findIndex(x => x.id === id);
  const j = i + direccion;
  if (i < 0) return { ok: false, error: 'Esa caja ya no existe.' };
  if (j < 0 || j >= lista.length) return { ok: false, error: 'Ya está en ese extremo.' };
  [lista[i], lista[j]] = [lista[j], lista[i]];
  const orden = new Map(lista.map((x, k) => [x.id, k + 1]));
  return {
    ok: true,
    config: { ...c, cajas: c.cajas.map(x => ({ ...x, orden: orden.get(x.id)! })) },
    cambio: `caja "${lista[j].nombre}" ${direccion < 0 ? 'sube' : 'baja'} en el orden`
  };
}

/**
 * Activa o desactiva una caja. No se desactiva si tiene un turno abierto
 * (`abiertas`: ids de las cajas con turno abierto, de cualquier día) ni si es
 * la última activa.
 */
export function activarCaja(c: ConfigCajas, id: string, activa: boolean, abiertas: string[]): Resultado {
  const caja = c.cajas.find(x => x.id === id);
  if (!caja) return { ok: false, error: 'Esa caja ya no existe.' };
  if (caja.activa === activa) return { ok: false, error: activa ? 'La caja ya está activa.' : 'La caja ya está desactivada.' };
  if (!activa) {
    if (abiertas.includes(id)) return { ok: false, error: `"${caja.nombre}" tiene un turno abierto. Haz su corte antes de desactivarla.` };
    if (c.cajas.filter(x => x.activa).length <= 1) return { ok: false, error: 'Debe quedar al menos una caja activa.' };
  } else {
    const lugar = c.lugares.find(l => l.id === caja.lugarId);
    if (!lugar?.activo) return { ok: false, error: `Su lugar (${lugar?.nombre ?? caja.lugarId}) está desactivado. Actívalo o pasa la caja a otro lugar.` };
  }
  return { ok: true, config: { ...c, cajas: c.cajas.map(x => (x.id === id ? { ...x, activa } : x)) }, cambio: `caja "${caja.nombre}" ${activa ? 'activada' : 'desactivada'}` };
}

/** Lo que se guarda en Firestore. */
export function documentoCajas(c: ConfigCajas) {
  return {
    lugares: c.lugares.map(({ id, nombre, activo }) => ({ id, nombre, activo })),
    cajas: c.cajas.map(({ id, nombre, lugarId, activa, orden }) => ({ id, nombre, lugarId, activa, orden })),
    siguienteCaja: c.siguienteCaja,
    siguienteLugar: c.siguienteLugar
  };
}

// ------------------------------------------------------------ la vigente (en vivo)

let vigente: ConfigCajas = CAJAS_POR_OMISION;
let cargada = false;
const oyentes = new Set<() => void>();

/** La escucha (accionesCajas.ts) deja aquí lo que hay en brilloConfig/cajas. */
export function fijarCajas(c: ConfigCajas) {
  vigente = c;
  cargada = true;
  oyentes.forEach(f => f());
}
export const configCajas = () => vigente;
/** ¿Ya llegó la configuración del servidor? (antes: las de siempre). */
export const cajasCargadas = () => cargada;
const suscribir = (f: () => void) => { oyentes.add(f); return () => { oyentes.delete(f); }; };

/** Configuración de cajas en vivo (la escucha vive en Principal). */
export function useCajas(): ConfigCajas {
  return useSyncExternalStore(suscribir, configCajas, configCajas);
}
