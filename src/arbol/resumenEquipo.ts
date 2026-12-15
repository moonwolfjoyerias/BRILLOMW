// Resumen por persona para el portal: resumenEquipo/{personaId} en la
// Firebase de MW. personaId = la cuenta de personas/ (portalPersonaId del
// miembro). Cada persona solo podrá leer el suyo (reglas del portal).
//  - armarResumenes: PURA. Solo usa lo que ya existe en modelo.ts; los
//    rangos y las comisiones salen exactamente como en Plan MW.
//  - escribirResumenes: solo escribe los que cambiaron (hash en
//    resumenEquipoMeta/hashes), en lotes de máximo 400.
//  - programarResumenes: después de guardar el árbol en MW, en segundo plano
//    y juntando los guardados seguidos (5 s). Si falla, solo console.warn.
// Nunca lleva viewPassword, correo ni otros datos de la cuenta.
// `arbol` (versión 2): la persona y su subárbol en el formato de
// brilloArbol/arbol, para que el portal calcule con su copia de modelo.ts.
import { collection, deleteField, doc, getDoc, getDocs, onSnapshot, setDoc, sistema, type Firestore } from '../datos/firestore';
import { conOrigen, nuevoRegistroActividad } from '../pagina/actividad';
import { equipoActual } from '../plataforma';
import type { PerfilUsuario } from '../sesion/perfil';
import {
  comisionesDelMes,
  leerMiembros,
  mesKey,
  mesesConPuntos,
  puntosPeriodo,
  rangoDelMes,
  reglasPlan,
  subarbolConLinea,
  type ComisionPeriodo,
  type Miembro,
  type PuntosMes,
  type RangoKey
} from './modelo';

export const COL_RESUMEN = 'resumenEquipo';
export const COL_RESUMEN_META = 'resumenEquipoMeta';
export const DOC_HASHES = 'hashes';
export const MESES_RESUMEN = 6;
export const MESES_SI_ES_GRANDE = 3;
/** Meses de pointsHistory que quedan en `arbol` si el documento es muy grande. */
export const MESES_ARBOL_SI_ES_GRANDE = 6;
export const MAX_BYTES = 800 * 1024;
export const LOTE = 400;
export const ESPERA_MS = 5000;
export const SIN_CUENTA = 'Sin cuenta';

/** Lo único que se usa de la cuenta (personas/). */
export interface CuentaResumen { id: string; nombre: string; telefono?: string }

export interface ComisionLineaResumen { linea: string; personas: number; puntos: number; tasa: number; bruta: number; iva: number; neta: number }
export interface ComisionPeriodoResumen { porLinea: ComisionLineaResumen[]; bruta: number; iva: number; neta: number; sinCompraMinima: boolean; compraMinima: number }
export interface MesResumen {
  mes: string;
  p1: number;
  p2: number;
  /** El rango que Plan MW muestra para el mes (el que se paga): logrado el mes anterior o capturado a mano. */
  rango: { key: string; nombre: string; manual: boolean };
  /** Solo si tiene equipo. */
  rangoLogrado?: { key: string; nombre: string };
  activas?: number;
  calificadas?: number;
  produccion?: { p1: number; p2: number; total: number };
  compraLider?: { p1: number; p2: number };
  comision?: { p1: ComisionPeriodoResumen; p2: ComisionPeriodoResumen; bruta: number; iva: number; neta: number };
}
export interface IntegranteResumen {
  nombre: string;
  linea: number;
  lider: string;
  telefono?: string;
  meses: { mes: string; p1: number; p2: number; activa: boolean; calificada: { p1: boolean; p2: boolean } }[];
}
/**
 * Una persona del pedazo de árbol, en el mismo formato que brilloArbol/arbol
 * pero solo con lo que hace falta para calcular rangos, comisiones y boletos.
 */
export interface PersonaArbolResumen {
  id: string;
  /** null para la persona del resumen (la raíz). */
  leaderId: string | null;
  /** Nombre de la cuenta, o "Sin cuenta". */
  fullName: string;
  /** Solo si tiene cuenta. */
  portalPersonaId?: string;
  pointsHistory: Record<string, PuntosMes>;
  /** Solo si tiene. */
  manualRank?: Record<string, RangoKey>;
}
export interface ResumenEquipo {
  personaId: string;
  nombre: string;
  version: 2;
  actualizado: string;
  miLider: { nombre: string } | null;
  meses: MesResumen[];
  equipo?: IntegranteResumen[];
  /** La persona (raíz, leaderId null) y todo su subárbol. Nunca su línea de arriba ni otras ramas. */
  arbol: PersonaArbolResumen[];
  /** Solo si el documento era muy grande y el pointsHistory de `arbol` se recortó. */
  arbolRecortado?: { meses: number };
  /** Solo si el documento era muy grande y el equipo se recortó. */
  equipoRecortado?: { meses: number };
  /** Ya no tiene cuenta o ya no está en el árbol: el resumen se vació (las reglas no dejan borrar). */
  sinDatos?: true;
}

const r2 = (n: number) => Math.round(n * 100) / 100;

function periodo(p: ComisionPeriodo): ComisionPeriodoResumen {
  return {
    porLinea: p.resumenLineas.map(l => ({ linea: l.linea, personas: l.personas, puntos: r2(l.puntos), tasa: l.rate, bruta: r2(l.comisionBruta), iva: r2(l.comisionBruta - l.comision), neta: r2(l.comision) })),
    bruta: r2(p.totalBruta),
    iva: r2(p.totalIva),
    neta: r2(p.totalComision),
    sinCompraMinima: p.gated,
    compraMinima: p.minRequerido
  };
}

/**
 * Meses del resumen: los que tienen puntos (y los que tienen un rango manual,
 * que Plan MW respeta aunque no haya puntos), hasta el actual, máximo los
 * últimos 6, del más reciente al más antiguo.
 */
export function mesesDelResumen(miembros: Miembro[], hoy: Date): string[] {
  const actual = mesKey(hoy);
  const manuales = miembros.flatMap(m => Object.keys(m.manualRank ?? {})).filter(mk => /^\d{4}-\d{2}$/.test(mk));
  return [...new Set([...mesesConPuntos(miembros, hoy), ...manuales])].filter(mk => mk <= actual).sort().reverse().slice(0, MESES_RESUMEN);
}

const ES_MES = /^\d{4}-\d{2}$/;

/** pointsHistory con solo {p1, p2}, de los meses hasta `hasta` (incluido) y desde `desde` si se da. */
function puntosHasta(m: Miembro, hasta: string, desde = ''): Record<string, PuntosMes> {
  const ph = m.pointsHistory ?? {};
  return Object.fromEntries(
    Object.keys(ph).filter(mk => ES_MES.test(mk) && mk <= hasta && mk >= desde).sort()
      .map(mk => [mk, { p1: ph[mk]?.p1 ?? null, p2: ph[mk]?.p2 ?? null }])
  );
}

/**
 * Un resumen por cada miembro con una cuenta que existe. Si dos miembros
 * apuntan a la misma cuenta, cuenta el primero.
 */
export function armarResumenes(miembros: Miembro[], cuentas: Map<string, CuentaResumen>, hoy: Date): ResumenEquipo[] {
  const cuentaDe = (m: Miembro | undefined) => {
    const id = String(m?.portalPersonaId ?? '').trim();
    return id ? cuentas.get(id) ?? null : null;
  };
  const porId = new Map(miembros.map(m => [m.id, m]));
  const meses = mesesDelResumen(miembros, hoy);
  const mesActual = mesKey(hoy);
  const actualizado = hoy.toISOString();
  const vistas = new Set<string>();
  const out: ResumenEquipo[] = [];

  for (const m of miembros) {
    const cuenta = cuentaDe(m);
    if (!cuenta || vistas.has(cuenta.id)) continue;
    vistas.add(cuenta.id);

    const prof = subarbolConLinea(miembros, m.id);
    const tieneEquipo = prof.size > 1;
    const lider = m.leaderId ? porId.get(m.leaderId) : undefined;
    const cuentaLider = cuentaDe(lider);

    const mesesPersona: MesResumen[] = meses.map(mk => {
      const pt = puntosPeriodo(m, mk);
      const c = comisionesDelMes(miembros, m.id, mk)!;
      const base: MesResumen = {
        mes: mk,
        p1: pt.p1,
        p2: pt.p2,
        rango: { key: c.rangoInfo.rango.key, nombre: c.rangoInfo.rango.label, manual: c.esManual }
      };
      if (!tieneEquipo) return base;
      const info = rangoDelMes(miembros, m.id, mk);
      const p1 = periodo(c.periodo1);
      const p2 = periodo(c.periodo2);
      return {
        ...base,
        rangoLogrado: { key: info.rango.key, nombre: info.rango.label },
        activas: info.activas,
        calificadas: info.calificadas,
        produccion: { p1: r2(info.produccionP1), p2: r2(info.produccionP2), total: r2(info.produccion) },
        compraLider: { p1: info.compraP1, p2: info.compraP2 },
        comision: { p1, p2, bruta: r2(p1.bruta + p2.bruta), iva: r2(p1.iva + p2.iva), neta: r2(c.total) }
      };
    });

    const resumen: ResumenEquipo = {
      personaId: cuenta.id,
      nombre: cuenta.nombre,
      version: 2,
      actualizado,
      miLider: lider ? { nombre: cuentaLider?.nombre ?? SIN_CUENTA } : null,
      meses: mesesPersona,
      // Ella primero (raíz), luego su subárbol en el orden del árbol.
      arbol: [m, ...miembros.filter(x => x.id !== m.id && prof.has(x.id))].map(x => {
        const cx = cuentaDe(x);
        const p: PersonaArbolResumen = {
          id: x.id,
          leaderId: x.id === m.id ? null : x.leaderId ?? null,
          fullName: cx?.nombre || SIN_CUENTA,
          ...(cx ? { portalPersonaId: cx.id } : {}),
          pointsHistory: puntosHasta(x, mesActual)
        };
        if (x.manualRank && Object.keys(x.manualRank).length) p.manualRank = { ...x.manualRank };
        return p;
      })
    };

    if (tieneEquipo) {
      const reglas = new Map(meses.map(mk => [mk, reglasPlan(mk)]));
      resumen.equipo = miembros
        .filter(x => x.id !== m.id && prof.has(x.id))
        .map(x => {
          const linea = prof.get(x.id)!;
          const cx = cuentaDe(x);
          const integrante: IntegranteResumen = {
            nombre: cx?.nombre ?? SIN_CUENTA,
            linea,
            lider: cuentaDe(x.leaderId ? porId.get(x.leaderId) : undefined)?.nombre ?? SIN_CUENTA,
            meses: meses.map(mk => {
              const p = puntosPeriodo(x, mk);
              const R = reglas.get(mk)!;
              return { mes: mk, p1: p.p1, p2: p.p2, activa: p.p1 + p.p2 >= R.activaMes, calificada: { p1: p.p1 >= R.calificadaP1, p2: p.p2 >= R.calificadaP2 } };
            })
          };
          // Teléfono: solo de su línea 1 (sus directas).
          if (linea === 1 && cx?.telefono) integrante.telefono = cx.telefono;
          return integrante;
        })
        .sort((a, b) => a.linea - b.linea || a.nombre.localeCompare(b.nombre));
    }
    out.push(resumen);
  }
  return out;
}

// ------------------------------------------------------------ tamaño y hash

export const bytesDe = (r: ResumenEquipo) => new TextEncoder().encode(JSON.stringify(r)).length;

/** Primer mes (AAAA-MM) de los últimos `n` meses que terminan en `mk`. */
const mesesAtras = (mk: string, n: number) => {
  const [a, m] = mk.split('-').map(Number);
  return mesKey(new Date(a, m - n, 1));
};

/**
 * Si pasaría de 800 KB: primero `arbol` queda con los últimos 6 meses de
 * pointsHistory (manualRank se queda completo); si aún no cabe, el equipo
 * queda con los últimos 3 meses.
 */
export function recortarSiEsGrande(r: ResumenEquipo): { resumen: ResumenEquipo; recortado: boolean } {
  if (bytesDe(r) <= MAX_BYTES) return { resumen: r, recortado: false };
  let out = r;
  if (r.arbol?.length) {
    const fecha = new Date(r.actualizado);
    const ultimo = !Number.isNaN(fecha.getTime())
      ? mesKey(fecha)
      : r.arbol.flatMap(x => Object.keys(x.pointsHistory)).sort().pop() ?? '';
    const desde = ultimo ? mesesAtras(ultimo, MESES_ARBOL_SI_ES_GRANDE) : '';
    out = {
      ...r,
      arbol: r.arbol.map(x => ({ ...x, pointsHistory: Object.fromEntries(Object.entries(x.pointsHistory).filter(([mk]) => mk >= desde)) })),
      arbolRecortado: { meses: MESES_ARBOL_SI_ES_GRANDE }
    };
    if (bytesDe(out) <= MAX_BYTES) return { resumen: out, recortado: true };
  }
  if (out.equipo) {
    out = { ...out, equipo: out.equipo.map(x => ({ ...x, meses: x.meses.slice(0, MESES_SI_ES_GRANDE) })), equipoRecortado: { meses: MESES_SI_ES_GRANDE } };
  }
  return { resumen: out, recortado: out !== r };
}

/** Hash del contenido (sin "actualizado", que cambia siempre). cyrb53. */
export function hashResumen(r: ResumenEquipo): string {
  const { actualizado: _, ...resto } = r;
  const s = JSON.stringify(resto);
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) {
    const ch = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

// ------------------------------------------------------------ escribir

/**
 * Marca vieja de "resumen ya vaciado" en el mapa de hashes. Ya no se escribe
 * (al vaciar, la llave se quita del mapa); si quedó alguna, se limpia.
 */
export const HASH_VACIO = 'vacio';

/** Resumen sin datos para quien ya no debe tener uno (sin cuenta o fuera del árbol). */
export const resumenVacio = (personaId: string, actualizado: string): ResumenEquipo =>
  ({ personaId, nombre: '', version: 2, actualizado, miLider: null, meses: [], arbol: [], sinDatos: true });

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
  const ahora = opciones.ahora ?? new Date().toISOString();
  const metaRef = doc(db, COL_RESUMEN_META, DOC_HASHES);
  const s = await getDoc(metaRef);
  const antes = (s.exists() ? (s.data() as Record<string, unknown>) : {}) as Record<string, unknown>;
  const recortados: string[] = [];
  /** hash null = se vacía y su llave se quita del mapa. */
  const cambios: { id: string; r: ResumenEquipo; hash: string | null }[] = [];
  const vigentes = new Set<string>();
  for (const original of resumenes) {
    const { resumen, recortado } = recortarSiEsGrande(original);
    vigentes.add(resumen.personaId);
    if (recortado) recortados.push(resumen.nombre);
    const hash = hashResumen(resumen);
    if (opciones.forzar || antes[resumen.personaId] !== hash) cambios.push({ id: resumen.personaId, r: resumen, hash });
  }
  // Obsoletos: tenían resumen y ya no. Con `forzar` también los que existan
  // sin estar en los hashes (y que no estén ya vacíos).
  const obsoletos = new Set(Object.keys(antes).filter(id => !vigentes.has(id) && antes[id] !== HASH_VACIO));
  if (opciones.forzar) (await getDocs(collection(db, COL_RESUMEN))).docs.forEach(d => { if (!vigentes.has(d.id) && (d.data() as { sinDatos?: boolean })?.sinDatos !== true) obsoletos.add(d.id); });
  for (const id of obsoletos) cambios.push({ id, r: resumenVacio(id, ahora), hash: null });
  // Llaves viejas ya vaciadas (marca HASH_VACIO): solo se quitan del mapa.
  const viejas = Object.keys(antes).filter(id => !vigentes.has(id) && antes[id] === HASH_VACIO);

  const quitar = deleteField();
  for (let i = 0; i < cambios.length || (i === 0 && viejas.length); i += LOTE) {
    const parte = cambios.slice(i, i + LOTE);
    // Los resúmenes son datos calculados (no los "hace" nadie): nunca piden identificarse.
    const b = sistema.writeBatch(db);
    for (const { id, r } of parte) b.set(doc(db, COL_RESUMEN, id), r);
    b.set(metaRef, {
      ...(i === 0 ? Object.fromEntries(viejas.map(id => [id, quitar])) : {}),
      ...Object.fromEntries(parte.map(x => [x.id, x.hash ?? quitar]))
    }, { merge: true });
    await b.commit();
  }
  return { total: resumenes.length, escritos: cambios.length - obsoletos.size, vaciados: obsoletos.size, recortados };
}

/** Lo único que el resumen toma de una cuenta de personas/: nombre y teléfono. */
export function cuentaResumenDe(id: string, x: Record<string, unknown>): CuentaResumen {
  const nombre = [x.nombre, x.apellidos].map(v => String(v ?? '').trim()).filter(Boolean).join(' ') || String(x.usuario ?? '').trim();
  const telefono = String(x.telefono ?? '').trim();
  return { id, nombre, ...(telefono ? { telefono } : {}) };
}

/** Las cuentas de personas/ con solo nombre y teléfono. */
export async function leerCuentasResumen(db: Firestore): Promise<Map<string, CuentaResumen>> {
  const s = await getDocs(collection(db, 'personas'));
  return new Map(s.docs.map(d => [d.id, cuentaResumenDe(d.id, d.data() as Record<string, unknown>)]));
}

/**
 * Huella de lo que los resúmenes usan de personas/: qué cuentas existen y su
 * nombre y teléfono. Cambios en otros campos (saldo, foto, etc.) no la mueven.
 */
export function huellaCuentas(docs: { id: string; data: () => unknown }[]): string {
  const filas = docs.map(d => cuentaResumenDe(d.id, (d.data() ?? {}) as Record<string, unknown>))
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .map(c => [c.id, c.nombre, c.telefono ?? '']);
  return JSON.stringify(filas);
}

/**
 * Escucha personas/ (desde BRILLO o desde el portal): al abrir, y cada vez
 * que se crea o borra una cuenta o cambia su nombre o teléfono, llama a
 * `alCambiar` para refrescar los resúmenes (que solo reescriben lo que cambia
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
          anterior = huella;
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
  opciones: { forzar?: boolean; hoy?: Date; registrar?: RegistrarActividad } = {}
): Promise<ResultadoResumenes> {
  const cuentas = await leerCuentasResumen(db);
  const hoy = opciones.hoy ?? new Date();
  const r = await escribirResumenes(db, armarResumenes(miembros, cuentas, hoy), { forzar: opciones.forzar, ahora: hoy.toISOString() });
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
const pendientes = new Map<Firestore, { texto: string; reloj: ReturnType<typeof setTimeout>; registrar?: RegistrarActividad }>();

/**
 * Quién anota en Actividad cuando el trabajo por fin corre: quien tenga la
 * sesión EN ESE MOMENTO (las reglas de auditoría piden que el registro sea
 * de la cuenta que escribe); si ya no hay sesión, quien la tenía al programarlo.
 */
export const registroParaCorrer = (alProgramar?: RegistrarActividad): RegistrarActividad | undefined => registroPorDefecto ?? alProgramar;

/**
 * Después de cada guardado del árbol en MW: espera 5 s (los guardados
 * seguidos en la MISMA base se juntan en uno solo, con el último árbol) y
 * actualiza los resúmenes de esa base. Nunca lanza: si algo falla, solo
 * console.warn.
 */
export function programarResumenes(db: Firestore, textoArbol: string, trabajo: Trabajo = trabajoPorDefecto, espera = ESPERA_MS): void {
  try {
    const antes = pendientes.get(db);
    if (antes) clearTimeout(antes.reloj);
    const reloj = setTimeout(() => {
      const p = pendientes.get(db);
      pendientes.delete(db);
      if (!p) return;
      Promise.resolve()
        .then(() => trabajo(db, leerMiembros(p.texto), registroParaCorrer(p.registrar)))
        .catch(e => console.warn('No se pudieron actualizar los resúmenes de equipo', e));
    }, espera);
    // Quien registra ahora (o, si en este momento no hay nadie, quien ya estaba guardado).
    pendientes.set(db, { texto: textoArbol, reloj, registrar: registroPorDefecto ?? antes?.registrar });
  } catch (e) {
    console.warn('No se pudieron programar los resúmenes de equipo', e);
  }
}

/** Para pruebas: cancela lo programado. */
export function cancelarResumenesProgramados(): void {
  pendientes.forEach(p => clearTimeout(p.reloj));
  pendientes.clear();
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

const trabajoPorDefecto: Trabajo = (db, miembros, registrar) => actualizarResumenes(db, miembros, { registrar });
