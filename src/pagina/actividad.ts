// Registro en `auditoria` = pestaña "Actividad" de la página. Misma forma
// que registrarAuditoria*() de la página; las reglas exigen que `rol` sea
// el rol real de quien escribe.
import type { PerfilUsuario } from '../sesion/perfil';

export interface RegistroActividad {
  id: string;
  usuarioId: string;
  usuarioNombre: string;
  rol: string;
  modulo: string;
  accion: string;
  descripcion: string;
  fecha: string;
  /**
   * La misma fecha en milisegundos (número). `fecha` puede venir con distinto
   * tipo según quién escribió (texto, Timestamp…) y Firestore ordena primero
   * por tipo: la Bitácora ordena por este campo uniforme.
   */
  fechaMs: number;
  /** Extras de BRILLO (la página los ignora; el origen también va en la descripción). */
  origen: 'brillo';
  equipo: string;
  /**
   * uid de Firebase Auth de la sesión que escribe: las reglas exigen que sea
   * request.auth.uid. En la cuenta compartida NO se cambia por el de quien se
   * identificó (ese va en usuarioId/usuarioNombre): no es un "campo de quién".
   */
  authUid: string;
}

export function nuevoRegistroActividad(
  perfil: PerfilUsuario,
  modulo: string,
  accion: string,
  descripcion: string,
  equipo: string,
  ahora = new Date()
): RegistroActividad {
  return {
    id: `AUD-${ahora.getTime()}-${Math.round(Math.random() * 1e6)}`,
    usuarioId: perfil.usuario,
    usuarioNombre: perfil.nombre,
    rol: perfil.rol,
    modulo,
    accion,
    descripcion,
    fecha: ahora.toISOString(),
    fechaMs: ahora.getTime(),
    origen: 'brillo',
    equipo,
    authUid: perfil.uid
  };
}

export const conOrigen = (descripcion: string, equipo: string) => `${descripcion} · desde BRILLO (${equipo})`;

// ------------------------------------------------------------ pestaña Actividad
// Mismas reglas que js/actividad.js de la página.

export const MODULOS_ACTIVIDAD: Record<string, string> = {
  catalogo: 'Catálogo',
  stock: 'Stock',
  apartados: 'Pedidos',
  calendario: 'Calendario',
  inventario: 'Inventario',
  caja: 'Caja',
  promociones: 'Promociones',
  emprendedoras: 'Emprendedoras',
  arbol_equipo: 'Árbol de equipo',
  plan_constancia: 'Plan de constancia',
  rifa_mensual: 'Rifa del mes',
  checador: 'Checador',
  cuentas: 'Cuentas',
  respaldo: 'Respaldo',
  lista_deseos: 'Lista de deseos',
  resurtido: 'Resurtido',
  actividades_staff: 'Actividades del Staff',
  nomina: 'Nómina',
  personas: 'Personas',
  comisiones: 'Comisiones',
  solicitudes: 'Solicitudes',
  configuracion: 'Configuración'
};

export const ROLES_ACTIVIDAD: Record<string, string> = { staff: 'Staff', encargado: 'Encargado', admin: 'Admin' };

/** Staff solo ve las áreas operativas (también Inventario: Vitrinas y revisión); nunca nómina, comisiones, personas, solicitudes ni configuración. */
export const MODULOS_VISIBLES_STAFF = ['catalogo', 'apartados', 'calendario', 'lista_deseos', 'inventario'];

/** Cuántas acciones se leen de cada consulta (y cuántas más con "Cargar más"). */
export const LIMITE_ACTIVIDAD = 300;

export interface RegistroLeido {
  id: string;
  usuarioId: string;
  usuarioNombre: string;
  rol: string;
  modulo: string;
  accion: string;
  descripcion: string;
  /** ISO (convertida desde texto, Timestamp o número). */
  fecha: string;
  /** Milisegundos para ordenar (0 si no se pudo leer la fecha). */
  ms: number;
  origen?: string;
  equipo?: string;
}

/** La fecha de un registro en milisegundos, venga como venga (fechaMs, texto, Timestamp, número, Date). */
export function msDeFecha(d: Record<string, unknown>): number {
  const n = Number(d.fechaMs);
  if (Number.isFinite(n) && n > 0) return n;
  const f = d.fecha as unknown;
  if (typeof f === 'number' && Number.isFinite(f)) return f < 1e12 ? f * 1000 : f;
  if (typeof f === 'string') { const t = Date.parse(f); return Number.isFinite(t) ? t : 0; }
  if (f instanceof Date) return f.getTime();
  if (f && typeof f === 'object') {
    const o = f as { toMillis?: () => number; seconds?: number; _seconds?: number; nanoseconds?: number };
    if (typeof o.toMillis === 'function') return o.toMillis();
    const seg = o.seconds ?? o._seconds;
    if (typeof seg === 'number') return seg * 1000 + Math.floor((o.nanoseconds ?? 0) / 1e6);
  }
  return 0;
}

/**
 * Junta los registros de varias consultas (por fechaMs y por fecha), sin repetir,
 * del más reciente al más viejo según la fecha real.
 */
export function unirRegistros(...listas: RegistroLeido[][]): RegistroLeido[] {
  const m = new Map<string, RegistroLeido>();
  for (const l of listas) for (const r of l) if (!m.has(r.id)) m.set(r.id, r);
  return [...m.values()].sort((a, b) => b.ms - a.ms || b.id.localeCompare(a.id));
}

export interface FiltrosActividad {
  rol: string;
  modulo: string;
  /** '' | 'brillo' | 'pagina' */
  origen: string;
  texto: string;
}

/**
 * Lo que cada rol puede ver (como la página): solo Admin ve las acciones de
 * Admin, y Staff solo las de catálogo, apartados, calendario y lista de deseos.
 */
export function actividadVisible(registros: RegistroLeido[], visor: string, f: FiltrosActividad): RegistroLeido[] {
  const t = normal(f.texto);
  return registros
    .filter(r => visor === 'admin' || r.rol !== 'admin')
    .filter(r => visor !== 'staff' || MODULOS_VISIBLES_STAFF.includes(r.modulo))
    .filter(r => !f.rol || r.rol === f.rol)
    .filter(r => !f.modulo || r.modulo === f.modulo)
    .filter(r => !f.origen || (f.origen === 'brillo' ? r.origen === 'brillo' : r.origen !== 'brillo'))
    .filter(r => !t || normal(`${r.usuarioNombre} ${r.usuarioId} ${r.descripcion} ${r.accion} ${MODULOS_ACTIVIDAD[r.modulo] ?? r.modulo}`).includes(t));
}

/** Sin mayúsculas ni acentos ("Jaqueline" = "jaqueline", "Revisión" = "revision"). */
const normal = (x: string) => x.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();

export function normalizarRegistro(id: string, d: Record<string, unknown>): RegistroLeido {
  const s = (v: unknown) => (typeof v === 'string' ? v : v == null ? '' : String(v));
  return {
    id,
    usuarioId: s(d.usuarioId),
    usuarioNombre: s(d.usuarioNombre),
    rol: s(d.rol),
    modulo: s(d.modulo),
    accion: s(d.accion),
    descripcion: s(d.descripcion),
    ...(() => { const ms = msDeFecha(d); return { fecha: ms ? new Date(ms).toISOString() : s(d.fecha), ms }; })(),
    ...(d.origen ? { origen: s(d.origen) } : {}),
    ...(d.equipo ? { equipo: s(d.equipo) } : {})
  };
}
