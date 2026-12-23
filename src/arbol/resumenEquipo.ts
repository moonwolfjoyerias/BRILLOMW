// Resumen por persona para el portal: resumenEquipo/{personaId} en la
// Firebase de MW. personaId = la cuenta de personas/ (portalPersonaId del
// miembro). Cada persona solo podrá leer el suyo (reglas del portal).
//  - armarResumenes: PURA. Solo usa lo que ya existe en modelo.ts; los
//    rangos y las comisiones salen exactamente como en Plan MW.
//  - escribirResumenes: solo escribe los que cambiaron (hash en
//    resumenEquipoMeta/hashes), en lotes de máximo 400.
//  - programarResumenes: después de guardar el árbol en MW, en segundo plano
//    y juntando los guardados seguidos (60 s en BRILLO), una sola vuelta a la
//    vez. El cálculo pesado corre en un Web Worker (resumenEquipoSegundoPlano.ts);
//    aquí solo se compara y se escribe. Si falla, solo console.warn.
//  - revisarResumenesAlAbrir: al abrir, solo si el árbol es más nuevo que el
//    último cálculo (_arbolUpdatedAt en resumenEquipoMeta/hashes).
// Nunca lleva viewPassword, correo ni otros datos de la cuenta.
// `arbol` (versión 2): la persona y su subárbol en el formato de
// brilloArbol/arbol, para que el portal calcule con su copia de modelo.ts.
import { collection, deleteField, doc, getDoc, getDocs, onSnapshot, setDoc, sistema, type Firestore } from '../datos/firestore';
import { conOrigen, nuevoRegistroActividad } from '../pagina/actividad';
import { equipoActual } from '../plataforma';
import type { PerfilUsuario } from '../sesion/perfil';
import { leerMiembros, type Miembro } from './modelo';
import { calcularEnSegundoPlano } from './resumenEquipoSegundoPlano';
import {
  COL_RESUMEN, COL_RESUMEN_META, DOC_HASHES, HASH_VACIO, LOTE, MESES_ARBOL_SI_ES_GRANDE, MESES_SI_ES_GRANDE,
  hashResumen, recortarSiEsGrande, resumenVacio,
  type CuentaResumen, type ResumenCalculado, type ResumenEquipo
} from './resumenEquipoCalculo';

// Lo puro (tipos, constantes y cálculo) vive en resumenEquipoCalculo.ts: se exporta igual desde aquí.
export * from './resumenEquipoCalculo';

export interface ResultadoResumenes { total: number; escritos: number; vaciados: number; recortados: string[] }

/**
 * Escribe en resumenEquipo/ solo los que cambiaron de hash (o todos con
 * `forzar`). `resumenes` es el conjunto COMPLETO: a quien tenía resumen y ya
 * no está, se le deja vacío (sin equipo ni puntos). Cada lote (máx. 400)
 * lleva sus propios hashes, así un lote que falla no deja hashes de más ni
 * de menos: lo que no se guardó se vuelve a intentar la siguiente vez.
 * El mapa de hashes (resumenEquipoMeta/hashes, un solo documento) queda
 * SOLO con los resúmenes vigentes: al vaciar uno se quita su llave en el
 * mismo lote, así no crece sin límite aunque entren y salgan personas.
 */
export async function escribirResumenes(
  db: Firestore,
  resumenes: ResumenEquipo[],
  opciones: { forzar?: boolean; ahora?: string } = {}
): Promise<ResultadoResumenes> {
  // Calcular (recorte y hash) y escribir: lo mismo de siempre, en dos pasos.
  const calculados = resumenes.map(original => {
    const { resumen, recortado } = recortarSiEsGrande(original);
    return { personaId: resumen.personaId, resumen, hash: hashResumen(resumen), recortado };
  });
  return escribirCalculados(db, calculados, opciones);
}

/** Llaves del mapa de hashes que NO son una persona (p. ej. _arbolUpdatedAt). */
export const esLlaveMeta = (k: string) => k.startsWith('_');
export const LLAVE_ARBOL_UPDATED = '_arbolUpdatedAt';

/**
 * Escribe resúmenes ya calculados (resumen recortado + hash), igual que
 * escribirResumenes. `arbolUpdatedAt`: con qué versión del árbol se
 * calcularon; se guarda en el mapa de hashes como _arbolUpdatedAt.
 */
export async function escribirCalculados(
  db: Firestore,
  calculados: ResumenCalculado[],
  opciones: { forzar?: boolean; ahora?: string; arbolUpdatedAt?: string } = {}
): Promise<ResultadoResumenes> {
  const ahora = opciones.ahora ?? new Date().toISOString();
  const metaRef = doc(db, COL_RESUMEN_META, DOC_HASHES);
  const s = await getDoc(metaRef);
  const antes = (s.exists() ? (s.data() as Record<string, unknown>) : {}) as Record<string, unknown>;
  const recortados: string[] = [];
  /** hash null = se vacía y su llave se quita del mapa. */
  const cambios: { id: string; r: ResumenEquipo; hash: string | null }[] = [];
  const vigentes = new Set<string>();
  for (const { resumen, recortado, hash } of calculados) {
    vigentes.add(resumen.personaId);
    if (recortado) recortados.push(resumen.nombre);
    if (opciones.forzar || antes[resumen.personaId] !== hash) cambios.push({ id: resumen.personaId, r: resumen, hash });
  }
  // Obsoletos: tenían resumen y ya no. Con `forzar` también los que existan
  // sin estar en los hashes (y que no estén ya vacíos). Las llaves "_…" no son personas.
  const obsoletos = new Set(Object.keys(antes).filter(id => !esLlaveMeta(id) && !vigentes.has(id) && antes[id] !== HASH_VACIO));
  if (opciones.forzar) (await getDocs(collection(db, COL_RESUMEN))).docs.forEach(d => { if (!vigentes.has(d.id) && (d.data() as { sinDatos?: boolean })?.sinDatos !== true) obsoletos.add(d.id); });
  for (const id of obsoletos) cambios.push({ id, r: resumenVacio(id, ahora), hash: null });
  // Llaves viejas ya vaciadas (marca HASH_VACIO): solo se quitan del mapa.
  const viejas = Object.keys(antes).filter(id => !esLlaveMeta(id) && !vigentes.has(id) && antes[id] === HASH_VACIO);
  // Con qué árbol se calculó (solo si cambió): va en el primer lote.
  const marcaArbol = opciones.arbolUpdatedAt !== undefined && antes[LLAVE_ARBOL_UPDATED] !== opciones.arbolUpdatedAt
    ? { [LLAVE_ARBOL_UPDATED]: opciones.arbolUpdatedAt } : {};

  const quitar = deleteField();
  const hayMarca = Object.keys(marcaArbol).length > 0;
  for (let i = 0; i < cambios.length || (i === 0 && (viejas.length || hayMarca)); i += LOTE) {
    const parte = cambios.slice(i, i + LOTE);
    // Los resúmenes son datos calculados (no los "hace" nadie): nunca piden identificarse.
    const b = sistema.writeBatch(db);
    for (const { id, r } of parte) b.set(doc(db, COL_RESUMEN, id), r);
    b.set(metaRef, {
      ...(i === 0 ? Object.fromEntries(viejas.map(id => [id, quitar])) : {}),
      ...Object.fromEntries(parte.map(x => [x.id, x.hash ?? quitar])),
      ...(i === 0 ? marcaArbol : {})
    }, { merge: true });
    await b.commit();
  }
  return { total: calculados.length, escritos: cambios.length - obsoletos.size, vaciados: obsoletos.size, recortados };
}

/** Lo único que el resumen toma de una cuenta de personas/: nombre y teléfono. */
export function cuentaResumenDe(id: string, x: Record<string, unknown>): CuentaResumen {
  const nombre = [x.nombre, x.apellidos].map(v => String(v ?? '').trim()).filter(Boolean).join(' ') || String(x.usuario ?? '').trim();
  const telefono = String(x.telefono ?? '').trim();
  return { id, nombre, ...(telefono ? { telefono } : {}), ...(x.estado === 'baja' ? { baja: true as const } : {}) };
}

/** Las cuentas de personas/ con solo nombre y teléfono. */
export async function leerCuentasResumen(db: Firestore): Promise<Map<string, CuentaResumen>> {
  const s = await getDocs(collection(db, 'personas'));
  return new Map(s.docs.map(d => [d.id, cuentaResumenDe(d.id, d.data() as Record<string, unknown>)]));
}

/** Cuánto se guardan en memoria las cuentas para los recálculos en segundo plano. */
export const MEMORIA_CUENTAS_MS = 10 * 60 * 1000;
const memoriaCuentas = new Map<Firestore, { cuentas: Map<string, CuentaResumen>; en: number }>();

/**
 * Como leerCuentasResumen, pero guardadas en memoria 10 minutos: así no se
 * baja toda la colección personas/ (~2 MB) en cada venta. Si cambia el
 * nombre o teléfono de una cuenta, escucharCuentasParaResumenes la invalida.
 */
export async function leerCuentasConMemoria(db: Firestore, ahora = Date.now()): Promise<Map<string, CuentaResumen>> {
  const m = memoriaCuentas.get(db);
  if (m && ahora - m.en < MEMORIA_CUENTAS_MS) return m.cuentas;
  const cuentas = await leerCuentasResumen(db);
  memoriaCuentas.set(db, { cuentas, en: ahora });
  return cuentas;
}

/** Olvida las cuentas guardadas en memoria (cambió alguna, o para pruebas). */
export function invalidarCuentasResumen(db?: Firestore): void {
  if (db) memoriaCuentas.delete(db); else memoriaCuentas.clear();
}

/**
 * Huella de lo que los resúmenes usan de personas/: qué cuentas existen y su
 * nombre, teléfono y si está dada de baja. Cambios en otros campos (saldo, foto, etc.) no la mueven.
 */
export function huellaCuentas(docs: { id: string; data: () => unknown }[]): string {
  const filas = docs.map(d => cuentaResumenDe(d.id, (d.data() ?? {}) as Record<string, unknown>))
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .map(c => [c.id, c.nombre, c.telefono ?? '', c.baja ? 'baja' : '']);
  return JSON.stringify(filas);
}

/**
 * Escucha personas/ (desde BRILLO o desde el portal): cada vez que se crea
 * o borra una cuenta o cambia su nombre o teléfono (NO al abrir: el primer
 * snapshot solo guarda la huella), llama a `alCambiar` para refrescar los resúmenes (que solo reescriben lo que cambia
 * de hash). Nunca lanza; regresa la función para dejar de escuchar.
 */
export function escucharCuentasParaResumenes(db: Firestore, alCambiar: () => void): () => void {
  let anterior: string | null = null;
  try {
    return onSnapshot(
      collection(db, 'personas'),
      s => {
        try {
          const huella = huellaCuentas(s.docs);
          if (huella === anterior) return;
          const primera = anterior === null;
          anterior = huella;
          // Al abrir solo se guarda la huella: recalcular al abrir lo decide revisarResumenesAlAbrir.
          if (primera) return;
          invalidarCuentasResumen(db);
          alCambiar();
        } catch (e) {
          console.warn('Resúmenes de equipo: no se pudieron revisar las cuentas', e);
        }
      },
      e => console.warn('Resúmenes de equipo: no se pudieron escuchar las cuentas', e)
    );
  } catch (e) {
    console.warn('Resúmenes de equipo: no se pudieron escuchar las cuentas', e);
    return () => undefined;
  }
}

export const TEXTO_RECORTADOS = (nombres: string[]) =>
  `Resumen de equipo muy grande (más de 800 KB): el árbol se guardó solo con los últimos ${MESES_ARBOL_SI_ES_GRANDE} meses de puntos (y, si no alcanzó, el equipo con los últimos ${MESES_SI_ES_GRANDE} meses) para ${nombres.join(', ')}.`;

export type RegistrarActividad = (accion: string, descripcion: string) => Promise<void>;

/** Arma y escribe todos los resúmenes con el árbol dado. */
export async function actualizarResumenes(
  db: Firestore,
  miembros: Miembro[],
  opciones: { forzar?: boolean; hoy?: Date; registrar?: RegistrarActividad; arbolUpdatedAt?: string; cuentasEnMemoria?: boolean } = {}
): Promise<ResultadoResumenes> {
  // En segundo plano las cuentas salen de la memoria (10 min); "Recalcular resúmenes" las lee frescas.
  const cuentas = opciones.cuentasEnMemoria ? await leerCuentasConMemoria(db) : await leerCuentasResumen(db);
  const hoy = opciones.hoy ?? new Date();
  // El cálculo pesado (armar, recortar y hash) va en el worker; aquí solo se compara y se escribe.
  const calculados = await calcularEnSegundoPlano(miembros, [...cuentas.values()], hoy);
  const r = await escribirCalculados(db, calculados, { forzar: opciones.forzar, ahora: hoy.toISOString(), arbolUpdatedAt: opciones.arbolUpdatedAt });
  if (r.recortados.length) {
    const texto = TEXTO_RECORTADOS(r.recortados);
    // Sin quién registre (nadie con sesión): no se pierde en silencio.
    if (!opciones.registrar) console.warn(`No se pudo anotar en Actividad (sin sesión): ${texto}`);
    else await opciones.registrar('resumen_equipo_recortado', texto).catch(e => console.warn(`No se pudo anotar en Actividad: ${texto}`, e));
  }
  return r;
}

// ------------------------------------------------------------ segundo plano

type Trabajo = (db: Firestore, miembros: Miembro[], registrar?: RegistrarActividad) => Promise<unknown>;
/**
 * Lo pendiente, por base: los guardados de una base nunca pisan los de otra.
 * `registrar` es quien registraba en Actividad al programarlo: si la sesión
 * cambia o se cierra antes de que corra, lo pendiente no se queda sin quién
 * anote (ver registroParaCorrer).
 */
interface Pendiente { texto: string; registrar?: RegistrarActividad; trabajo: Trabajo }
const pendientes = new Map<Firestore, Pendiente & { reloj: ReturnType<typeof setTimeout> }>();
/** Una sola vuelta a la vez por base: lo que llegue mientras corre espera aquí (la más nueva). */
const corriendo = new Set<Firestore>();
const otraVuelta = new Map<Firestore, Pendiente>();

/**
 * Quién anota en Actividad cuando el trabajo por fin corre: quien tenga la
 * sesión EN ESE MOMENTO (las reglas de auditoría piden que el registro sea
 * de la cuenta que escribe); si ya no hay sesión, quien la tenía al programarlo.
 */
export const registroParaCorrer = (alProgramar?: RegistrarActividad): RegistrarActividad | undefined => registroPorDefecto ?? alProgramar;

/** Corre una vuelta; si ya hay una corriendo, queda como "otra vuelta pendiente" (la más nueva). */
function correrVuelta(db: Firestore, p: Pendiente): void {
  if (corriendo.has(db)) { otraVuelta.set(db, p); return; }
  corriendo.add(db);
  Promise.resolve()
    .then(() => p.trabajo(db, leerMiembros(p.texto), registroParaCorrer(p.registrar)))
    .catch(e => console.warn('No se pudieron actualizar los resúmenes de equipo', e))
    .finally(() => {
      corriendo.delete(db);
      const sig = otraVuelta.get(db);
      if (sig) { otraVuelta.delete(db); correrVuelta(db, sig); }
    });
}

/**
 * Después de cada guardado del árbol en MW: espera (ESPERA_MS, 60 s, en
 * BRILLO; los guardados seguidos en la MISMA base se juntan en uno solo,
 * con el último árbol) y actualiza los resúmenes de esa base. Nunca dos
 * vueltas a la vez: si una ya corre, la nueva espera a que termine. Nunca
 * lanza: si algo falla, solo console.warn. Sin `espera`, la fijada con
 * usarEsperaResumenes (5 s si nadie la fijó).
 */
let esperaActual = 5000;
/** BRILLO fija la espera real (ESPERA_MS, 60 s) al arrancar; sin fijarla (pruebas) son 5 s, como antes. */
export function usarEsperaResumenes(ms: number): void {
  esperaActual = ms;
}

export function programarResumenes(db: Firestore, textoArbol: string, trabajo: Trabajo = trabajoPorDefecto, espera = esperaActual): void {
  try {
    const antes = pendientes.get(db);
    if (antes) clearTimeout(antes.reloj);
    const reloj = setTimeout(() => {
      const p = pendientes.get(db);
      pendientes.delete(db);
      if (!p) return;
      correrVuelta(db, p);
    }, espera);
    // Quien registra ahora (o, si en este momento no hay nadie, quien ya estaba guardado).
    pendientes.set(db, { texto: textoArbol, reloj, trabajo, registrar: registroPorDefecto ?? antes?.registrar });
  } catch (e) {
    console.warn('No se pudieron programar los resúmenes de equipo', e);
  }
}

/** Cómo se lee el árbol guardado (texto y updatedAt). Lo pone BRILLO con arbol/fuente.ts, el único que toca esos documentos. */
export type LectorArbol = (db: Firestore) => Promise<{ texto: string; updatedAt: unknown } | null>;
let lectorArbol: LectorArbol | null = null;
export function usarLectorArbolResumenes(f: LectorArbol | null): void {
  lectorArbol = f;
}

/** Marca de tiempo comparable (Timestamp de Firestore, {seconds}, texto o nada). */
export function marcaTiempo(v: unknown): string {
  if (!v) return '';
  if (typeof v === 'string') return v;
  const t = v as { toMillis?: () => number; seconds?: number; nanoseconds?: number };
  if (typeof t.toMillis === 'function') return String(t.toMillis());
  if (typeof t.seconds === 'number') return String(t.seconds * 1000 + Math.floor((t.nanoseconds ?? 0) / 1e6));
  return '';
}

/**
 * Al abrir BRILLO (Admin y Encargado): recalcula UNA vez, y solo si el árbol
 * es más nuevo que el último cálculo (el updatedAt del árbol guardado distinto
 * de _arbolUpdatedAt en el mapa de hashes). Así no se pierde una vuelta si una
 * caja se cerró antes de terminar. Corre por la misma cola (nunca dos a la vez).
 */
export async function revisarResumenesAlAbrir(db: Firestore, trabajo: Trabajo = trabajoPorDefecto, leer: LectorArbol | null = lectorArbol): Promise<boolean> {
  try {
    if (!leer) return false;
    const [arbol, meta] = await Promise.all([leer(db), getDoc(doc(db, COL_RESUMEN_META, DOC_HASHES))]);
    if (!arbol || !arbol.texto.trim()) return false;
    const usado = meta.exists() ? String((meta.data() as Record<string, unknown>)[LLAVE_ARBOL_UPDATED] ?? '') : '';
    if (marcaTiempo(arbol.updatedAt) === usado) return false;
    correrVuelta(db, { texto: arbol.texto, trabajo, registrar: registroPorDefecto });
    return true;
  } catch (e) {
    console.warn('Resúmenes de equipo: no se pudo revisar al abrir', e);
    return false;
  }
}

/** Para pruebas: cancela lo programado. */
export function cancelarResumenesProgramados(): void {
  pendientes.forEach(p => clearTimeout(p.reloj));
  pendientes.clear();
  otraVuelta.clear();
  corriendo.clear();
}

/** Tipos de la Configuración que cambian rangos o comisiones (los que lee reglasPlan). */
export const TIPOS_CONFIG_RESUMEN = ['plan', 'rango', 'comision'];

let registroPorDefecto: RegistrarActividad | undefined;
/** Quien registra en Actividad desde el segundo plano (lo fija la sesión). */
export function fijarRegistroResumenes(f: RegistrarActividad | undefined): void {
  registroPorDefecto = f;
}

/**
 * Registro en Actividad (auditoria/) a nombre de quien tiene la sesión.
 * `automatico`: lo registra el recálculo programado (nadie lo hace), así que
 * con la cuenta compartida no pide identificarse.
 */
export const registroConPerfil = (db: Firestore, perfil: PerfilUsuario, automatico = false): RegistrarActividad => async (accion, descripcion) => {
  const equipo = equipoActual();
  const reg = nuevoRegistroActividad(perfil, 'arbol_equipo', accion, conOrigen(descripcion, equipo), equipo);
  await (automatico ? sistema.setDoc : setDoc)(doc(db, 'auditoria', reg.id), reg);
};

/**
 * El trabajo de segundo plano: con el árbol MÁS NUEVO guardado (si se puede
 * leer con el lector de fuente.ts; si no, con el que se programó) y
 * anotando su updatedAt como _arbolUpdatedAt. Cuentas en memoria (10 min).
 */
const trabajoPorDefecto: Trabajo = async (db, miembros, registrar) => {
  let lista = miembros;
  let arbolUpdatedAt: string | undefined;
  try {
    const d = lectorArbol ? await lectorArbol(db) : null;
    if (d && d.texto.trim()) { lista = leerMiembros(d.texto); arbolUpdatedAt = marcaTiempo(d.updatedAt); }
  } catch {
    /* sin árbol guardado legible: se usa el programado */
  }
  return actualizarResumenes(db, lista, { registrar, arbolUpdatedAt, cuentasEnMemoria: true });
};
