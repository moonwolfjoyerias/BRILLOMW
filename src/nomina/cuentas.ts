// En Nómina SOLO aparecen las personas con cuenta activa de Staff, Encargado
// o Admin (Cuentas y permisos). En Nómina no se da de alta ni de baja a
// nadie: para salir basta tener cuenta; si ya no tiene cuenta, no aparece.
// Nómina solo captura sus datos de pago (número de empleado, sueldo, fecha de
// inicio…); el nombre y el cargo salen de su cuenta.
//
// Al abrir Nómina (Administración, que es quien puede leer las cuentas) se
// sincroniza sola:
// - Cuenta activa sin empleado → se crea su empleado con datosPendientes.
//   El id sale de la cuenta (emp-<idEnlace>), igual en la página y en BRILLO,
//   y se revisa antes de crear: dos personas abriendo Nómina a la vez no
//   crean dos.
// - Cuenta sin acceso o eliminada → su empleado queda inactivo (nunca se
//   borra, con todo su historial) y deja de aparecer.
// - Cuenta que recupera el acceso → su empleado vuelve a activo.
// - Cuenta marcada sinNomina → no aparece.
//
// La misma lógica vive en js/nomina-modelo.js de la página
// (diferenciasNominaConCuentas): si cambias algo aquí, cámbialo allá.
import { semanaEditable, type Empleado, type Periodo } from './modelo';

type Doc = Record<string, unknown>;

export interface CuentaEquipo {
  uid: string;
  /** Id de la cuenta en la página (int-…), si tiene. */
  cuentaId: string;
  nombre: string;
  rol: string;
  activa: boolean;
  empleadoNominaId: string | null;
  fechaAlta: string;
  /** Cuenta marcada para no llevar nómina. */
  sinNomina: boolean;
}

const ROLES = ['staff', 'encargado', 'admin'];

/** Con qué id queda ligado el empleado: el de la cuenta en la página (int-…), igual que allá. */
export const idEnlace = (c: CuentaEquipo) => c.cuentaId || c.uid;

/** Id del documento del empleado que se crea para una cuenta: el mismo en la página y en BRILLO. */
export const idEmpleadoDeCuenta = (c: CuentaEquipo) => `emp-${idEnlace(c)}`;

/** Etiqueta del empleado al que todavía no se le captura el sueldo. */
export const FALTA_CAPTURAR_SUELDO = 'Falta capturar sueldo';

/** ¿Este empleado sale en Nómina? Solo activo y ligado a una cuenta. */
export const enNomina = (e: Pick<Empleado, 'estado' | 'cuentaInternaId'>) => e.estado === 'activo' && !!e.cuentaInternaId;

/**
 * Activos que todavía no están ligados a su cuenta: Nómina no se ha puesto al
 * día (solo Administración puede, al abrirla). Mientras haya alguno, la lista
 * puede estar incompleta y no se envía nada a validación.
 */
export const sinLigarACuenta = <T extends Pick<Empleado, 'estado' | 'cuentaInternaId'>>(empleados: T[]) =>
  empleados.filter(e => e.estado === 'activo' && !e.cuentaInternaId);

export const textoNominaNoAlDia = (n: number) =>
  `Nómina todavía no está al día con las cuentas (${n} persona${n === 1 ? '' : 's'} sin ligar a su cuenta). Pide a Administración que abra Nómina; mientras tanto no se puede enviar a validación.`;

/** ¿Le falta capturar el sueldo? (empleado creado desde su cuenta). */
export const faltaSueldo = (e: Pick<Empleado, 'crudo'>) => e.crudo.datosPendientes === true;

/** Por qué no se puede enviar a validación la semana de alguien sin sueldo. */
export const sinSueldoNoSeEnvia = (nombre: string) => `${FALTA_CAPTURAR_SUELDO} de ${nombre}: complétalo en Datos → Empleados antes de enviar su nómina a validación.`;

export function cuentaEquipoDe(uid: string, d: Doc): CuentaEquipo | null {
  const rol = String(d.rol ?? '');
  if (!ROLES.includes(rol)) return null;
  return {
    uid,
    cuentaId: String(d.cuentaId ?? ''),
    nombre: String(d.nombre ?? d.usuario ?? '').trim(),
    rol,
    activa: d.activa !== false,
    empleadoNominaId: d.empleadoNominaId ? String(d.empleadoNominaId) : null,
    fechaAlta: String(d.fechaAlta ?? ''),
    sinNomina: d.sinNomina === true
  };
}

const simple = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

/**
 * Empleado de una cuenta: el ligado (por id) o, si nadie lo tiene ligado, el
 * del mismo nombre. `tomados`: empleados que ya le tocaron a otra cuenta en
 * esta misma revisión (dos cuentas con el mismo nombre no se quedan con el
 * mismo empleado).
 */
export function empleadoDeCuentaEquipo(c: CuentaEquipo, empleados: Empleado[], cuentas: CuentaEquipo[] = [], tomados: ReadonlySet<string> = new Set()): Empleado | null {
  const ids = [c.uid, c.cuentaId].filter(Boolean);
  const ligado = empleados.find(e => (c.empleadoNominaId && e.id === c.empleadoNominaId) || (e.cuentaInternaId && ids.includes(e.cuentaInternaId)))
    ?? empleados.find(e => e.id === idEmpleadoDeCuenta(c));
  if (ligado) return ligado;
  const nombre = simple(c.nombre);
  if (!nombre) return null;
  const libre = (e: Empleado) => !tomados.has(e.id)
    && (!e.cuentaInternaId || !cuentas.some(o => o.uid === e.cuentaInternaId || (o.cuentaId && o.cuentaId === e.cuentaInternaId)))
    && !cuentas.some(o => o !== c && o.empleadoNominaId === e.id);
  return empleados.find(e => simple(e.nombre) === nombre && libre(e)) ?? null;
}

/** Siguiente número de empleado (EMP001, EMP002…), como en la página. */
export function siguienteNumero(empleados: Pick<Empleado, 'numeroEmpleado'>[], usados: string[] = []): string {
  const max = [...empleados.map(e => e.numeroEmpleado), ...usados].reduce((m, n) => {
    const x = /^EMP(\d+)$/i.exec(String(n || ''));
    return x ? Math.max(m, Number(x[1])) : m;
  }, 0);
  return 'EMP' + String(max + 1).padStart(3, '0');
}

/** Documento de Nómina de una cuenta nueva: activo, con el sueldo por capturar. */
export function empleadoDeCuentaNueva(c: CuentaEquipo, numeroEmpleado: string, ahora: Date): Doc {
  const fecha = /^\d{4}-\d{2}-\d{2}/.test(c.fechaAlta) ? c.fechaAlta.slice(0, 10) : ahora.toISOString().slice(0, 10);
  return {
    id: idEmpleadoDeCuenta(c),
    numeroEmpleado,
    nombre: c.nombre,
    cargo: c.rol,
    fechaInicio: fecha,
    salarioBase: 0,
    diasPorSemana: 6,
    horasPorDia: 8,
    pagoHoraExtra: 0,
    fotoUrl: '',
    metodoPago: 'Efectivo',
    fechaBaja: null,
    desfaseInicioEstado: null,
    estado: c.activa ? 'activo' : 'inactivo',
    cuentaInternaId: idEnlace(c),
    datosPendientes: true
  };
}

export interface CambioNomina {
  tipo: 'alta' | 'ligar' | 'datos' | 'baja' | 'reactivar';
  nombre: string;
  /** Documento completo como quedaría (con lo que se leyó). */
  doc: Doc;
  /** Solo los campos que cambian: se aplican sobre la versión del servidor. En un alta, el documento completo. */
  campos: Doc;
}

/** Lo que hay que cambiar en Nómina para que quede igual que Cuentas. */
export function diferenciasConCuentas(cuentas: CuentaEquipo[], empleados: Empleado[], ahora: Date, { huerfanos = true } = {}): CambioNomina[] {
  const hoy = ahora.toISOString().slice(0, 10);
  const cambios: CambioNomina[] = [];
  const conCuenta = new Set<string>();
  const usados: string[] = [];
  cuentas.filter(c => !c.sinNomina).forEach(c => {
    const e = empleadoDeCuentaEquipo(c, empleados, cuentas, conCuenta);
    if (!e) {
      // Sin cuenta activa no se crea nada: aparecería inactivo de todos modos.
      if (!c.activa) return;
      const num = siguienteNumero(empleados, usados);
      usados.push(num);
      const doc = empleadoDeCuentaNueva(c, num, ahora);
      cambios.push({ tipo: 'alta', nombre: c.nombre, doc, campos: doc });
      return;
    }
    conCuenta.add(e.id);
    const campos: Doc = {};
    let tipo: CambioNomina['tipo'] | null = null;
    // El nombre y el cargo salen de la cuenta.
    if ((c.nombre && c.nombre !== e.nombre) || c.rol !== e.cargo) { if (c.nombre) campos.nombre = c.nombre; campos.cargo = c.rol; tipo = 'datos'; }
    // Solo se liga a una cuenta activa: una sin acceso o eliminada no deja su
    // id en un empleado que se encontró por nombre.
    if (c.activa && (!e.cuentaInternaId || ![c.uid, c.cuentaId].includes(e.cuentaInternaId))) { campos.cuentaInternaId = idEnlace(c); tipo = 'ligar'; }
    if (c.activa && e.estado !== 'activo') { campos.estado = 'activo'; campos.fechaBaja = null; tipo = 'reactivar'; }
    if (!c.activa && e.estado === 'activo') { campos.estado = 'inactivo'; campos.fechaBaja = hoy; tipo = 'baja'; }
    if (tipo) cambios.push({ tipo, nombre: c.nombre || e.nombre, doc: { ...e.crudo, ...campos }, campos });
  });
  // Empleados activos sin cuenta (eliminada, nunca creada o marcada sinNomina):
  // solo cuando se revisan TODAS las cuentas.
  for (const e of huerfanos ? empleados : []) {
    if (conCuenta.has(e.id) || e.estado !== 'activo') continue;
    const campos = { estado: 'inactivo', fechaBaja: hoy };
    cambios.push({ tipo: 'baja', nombre: e.nombre, doc: { ...e.crudo, ...campos }, campos });
  }
  return cambios;
}

/** Huella de un grupo de cambios, para no intentar dos veces lo mismo. */
export const huellaCambios = (cambios: CambioNomina[]) => JSON.stringify(cambios.map(c => [c.tipo, c.doc.id, c.campos]));

export interface SemanasSinPagar {
  empleado: Empleado;
  /** Semanas guardadas que no se han pagado, de la más antigua a la más reciente. */
  semanas: string[];
}

/**
 * Personas que ya no salen en Nómina (sin cuenta o sin acceso) pero tienen
 * semanas guardadas sin pagar: solo para el aviso de Administración.
 */
export function semanasSinPagarSinCuenta(empleados: Empleado[], periodos: Periodo[]): SemanasSinPagar[] {
  return empleados
    .filter(e => !enNomina(e))
    .map(e => ({ empleado: e, semanas: periodos.filter(p => p.empleadoId === e.id && semanaEditable(p)).map(p => p.periodoKey).sort() }))
    .filter(x => x.semanas.length > 0)
    .sort((a, b) => a.empleado.nombre.localeCompare(b.empleado.nombre));
}

/** "<Nombre> ya no tiene cuenta y tiene <N> semana(s) sin pagar." */
export const textoSemanasSinPagar = (x: SemanasSinPagar) =>
  `${x.empleado.nombre} ya no tiene cuenta y tiene ${x.semanas.length} semana${x.semanas.length === 1 ? '' : 's'} sin pagar.`;

// ------------------------------------------------------------ quién no sale y por qué

export type MotivoFuera = 'sin_nomina' | 'sin_acceso' | 'rol_no_valido' | 'sin_empleado' | 'empleado_inactivo' | 'empleado_de_otra';

export interface CuentaFuera { uid: string; nombre: string; usuario: string; rol: string; motivo: MotivoFuera; texto: string }

const ROL_VISIBLE: Record<string, string> = { staff: 'Staff', encargado: 'Encargado', admin: 'Administración' };

/**
 * Cuentas del equipo que NO salen en Horarios (o en Nómina, si se pasan los
 * empleados) y por qué, para saberlo sin abrir la base de datos. `usuarios`:
 * documentos users/{uid} de cuentas internas (rol del equipo o cuentaId int-…).
 */
export function cuentasQueNoSalen(usuarios: { uid: string; datos: Doc }[], empleados?: Empleado[]): CuentaFuera[] {
  const fuera: CuentaFuera[] = [];
  const cuentas = usuarios.map(u => cuentaEquipoDe(u.uid, u.datos)).filter((c): c is CuentaEquipo => !!c);
  for (const { uid, datos } of usuarios) {
    const nombre = String(datos.nombre ?? datos.usuario ?? '').trim() || uid;
    const base = { uid, nombre, usuario: String(datos.usuario ?? ''), rol: String(datos.rol ?? '') };
    const c = cuentaEquipoDe(uid, datos);
    if (!c) {
      fuera.push({ ...base, motivo: 'rol_no_valido', texto: `Rol "${base.rol || 'sin rol'}" no válido: debe ser Staff, Encargado o Administración.` });
      continue;
    }
    if (!c.activa) { fuera.push({ ...base, motivo: 'sin_acceso', texto: 'Sin acceso (cuenta desactivada).' }); continue; }
    if (c.sinNomina) { fuera.push({ ...base, motivo: 'sin_nomina', texto: 'Marcada "sin nómina". Se cambia en Configuración → Cuentas y seguridad → Acceso.' }); continue; }
    if (!empleados) continue;
    const ids = [c.uid, c.cuentaId].filter(Boolean);
    const e = empleadoDeCuentaEquipo(c, empleados, cuentas);
    if (e && enNomina(e) && ids.includes(e.cuentaInternaId!)) continue;
    if (e && e.cuentaInternaId && !ids.includes(e.cuentaInternaId)) {
      fuera.push({ ...base, motivo: 'empleado_de_otra', texto: `Su empleado de Nómina (${e.numeroEmpleado || e.id}) está ligado a otra cuenta. Avisa a soporte.` });
    } else if (e && e.estado !== 'activo') {
      fuera.push({ ...base, motivo: 'empleado_inactivo', texto: `Su empleado de Nómina (${e.numeroEmpleado || e.id}) está inactivo. Se reactiva solo al abrir Nómina; si sigue aquí, avisa a soporte.` });
    } else {
      fuera.push({ ...base, motivo: 'sin_empleado', texto: 'Todavía no tiene su empleado en Nómina. Se crea solo al abrir Nómina; si sigue aquí, avisa a soporte.' });
    }
  }
  return fuera.sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
}

export const rolVisible = (r: string) => ROL_VISIBLE[r] ?? r;
