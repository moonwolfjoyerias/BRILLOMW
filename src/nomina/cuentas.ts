// Nómina sale de Cuentas y permisos: cada cuenta del equipo (Staff,
// Encargado, Admin) es un empleado de Nómina. Las altas y bajas se hacen
// SOLO en Cuentas (Administración); Nómina nada más completa sus datos
// (número de empleado, sueldo, fecha de inicio…).
//
// - Cuenta nueva sin empleado → se crea su empleado "Falta completar datos".
// - Cuenta sin acceso o eliminada → su empleado queda inactivo (con todo su
//   historial: semanas, pagos, comprobantes).
// - Cuenta que recupera el acceso → su empleado vuelve a activo.
import type { Empleado } from './modelo';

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

/** Empleado de una cuenta: el ligado (por id) o, si nadie lo tiene ligado, el del mismo nombre. */
export function empleadoDeCuentaEquipo(c: CuentaEquipo, empleados: Empleado[], cuentas: CuentaEquipo[] = []): Empleado | null {
  const ids = [c.uid, c.cuentaId].filter(Boolean);
  const ligado = empleados.find(e => (c.empleadoNominaId && e.id === c.empleadoNominaId) || (e.cuentaInternaId && ids.includes(e.cuentaInternaId)));
  if (ligado) return ligado;
  const nombre = simple(c.nombre);
  if (!nombre) return null;
  const libre = (e: Empleado) => !e.cuentaInternaId || !cuentas.some(o => o.uid === e.cuentaInternaId || (o.cuentaId && o.cuentaId === e.cuentaInternaId));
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

/** Documento de Nómina de una cuenta nueva: activo, con sus datos por completar. */
export function empleadoDeCuentaNueva(c: CuentaEquipo, numeroEmpleado: string, ahora: Date, i = 0): Doc {
  const fecha = /^\d{4}-\d{2}-\d{2}/.test(c.fechaAlta) ? c.fechaAlta.slice(0, 10) : ahora.toISOString().slice(0, 10);
  return {
    id: `emp-${ahora.getTime() + i}`,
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
  tipo: 'alta' | 'ligar' | 'baja' | 'reactivar';
  nombre: string;
  /** Documento completo a guardar en nominaEmpleados. */
  doc: Doc;
}

/** Lo que hay que cambiar en Nómina para que quede igual que Cuentas. */
export function diferenciasConCuentas(cuentas: CuentaEquipo[], empleados: Empleado[], ahora: Date, { huerfanos = true } = {}): CambioNomina[] {
  const hoy = ahora.toISOString().slice(0, 10);
  const cambios: CambioNomina[] = [];
  const conCuenta = new Set<string>();
  const usados: string[] = [];
  cuentas.filter(c => !c.sinNomina).forEach((c, i) => {
    const e = empleadoDeCuentaEquipo(c, empleados, cuentas);
    if (!e) {
      const num = siguienteNumero(empleados, usados);
      usados.push(num);
      cambios.push({ tipo: 'alta', nombre: c.nombre, doc: empleadoDeCuentaNueva(c, num, ahora, i) });
      return;
    }
    conCuenta.add(e.id);
    let doc: Doc = { ...e.crudo };
    let tipo: CambioNomina['tipo'] | null = null;
    if (!e.cuentaInternaId || ![c.uid, c.cuentaId].includes(e.cuentaInternaId)) { doc = { ...doc, cuentaInternaId: idEnlace(c) }; tipo = 'ligar'; }
    if (c.activa && e.estado !== 'activo') { doc = { ...doc, estado: 'activo', fechaBaja: null }; tipo = 'reactivar'; }
    if (!c.activa && e.estado === 'activo') { doc = { ...doc, estado: 'inactivo', fechaBaja: hoy }; tipo = 'baja'; }
    if (tipo) cambios.push({ tipo, nombre: e.nombre, doc });
  });
  // Empleados activos sin cuenta (eliminada o nunca creada): solo cuando se revisan TODAS las cuentas.
  for (const e of huerfanos ? empleados : []) {
    if (conCuenta.has(e.id) || e.estado !== 'activo') continue;
    cambios.push({ tipo: 'baja', nombre: e.nombre, doc: { ...e.crudo, estado: 'inactivo', fechaBaja: hoy } });
  }
  return cambios;
}
