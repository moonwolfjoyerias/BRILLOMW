// Cuenta COMPARTIDA de Staff (decisión de la dueña): cualquier cuenta de rol
// Staff inicia sesión en la computadora de la tienda y queda como cuenta
// compartida. Antes de cada acción que guarda algo, la persona dice quién es
// (usuario y contraseña de SU cuenta de Staff) y lo que se guarda queda a su
// nombre. Los permisos son los de la cuenta en sesión, nunca los de la
// persona identificada. Admin y Encargado no cambian.
import type { PerfilUsuario } from './perfil';

/** Quién hace la acción (la persona identificada). */
export interface Actor {
  uid: string;
  usuario: string;
  nombre: string;
  /** Su empleado de Nómina (para sus pantallas personales). */
  empleadoNominaId?: string | null;
  /** Su cuenta de la página (cuentaId), si la tiene. */
  cuentaId?: string;
}

/** ¿Esta sesión es la cuenta compartida? (solo rol Staff) */
export const esCuentaCompartida = (p: Pick<PerfilUsuario, 'rol'>) => p.rol === 'staff';

/**
 * El perfil con el que se guarda una acción: el de la sesión (rol y
 * permisos) con el uid, usuario y nombre de quien se identificó, y de qué
 * cuenta compartida se hizo. Fuera de la cuenta compartida, el mismo perfil.
 */
export function actorDe(perfil: PerfilUsuario, identificado: Actor | null): PerfilUsuario {
  if (!esCuentaCompartida(perfil) || !identificado) return perfil;
  const { cuentaId: _sesion, ...sinCuenta } = perfil;
  void _sesion; // la cuentaId de la sesión no es de esta persona
  return {
    ...sinCuenta,
    ...(identificado.cuentaId ? { cuentaId: identificado.cuentaId } : {}),
    uid: identificado.uid,
    usuario: identificado.usuario,
    nombre: identificado.nombre,
    ...(identificado.empleadoNominaId !== undefined ? { empleadoNominaId: identificado.empleadoNominaId } : {}),
    cuentaCompartida: perfil.usuario
  };
}

/** Lo que se agrega a la bitácora. */
export const textoCuentaCompartida = (usuarioSesion: string) => `desde la cuenta compartida ${usuarioSesion}`;

/**
 * Lo que se va a guardar, con la persona identificada en lugar de la cuenta
 * compartida: cualquier valor igual al uid, al usuario o al nombre de la
 * sesión (el valor completo, nunca dentro de otro texto). En la bitácora (auditoria)
 * además se anota desde qué cuenta compartida se hizo. No cambia números.
 */
export function conActor<T>(datos: T, sesion: Actor, actor: Actor, esBitacora = false): T {
  const nombreSesion = sesion.nombre.trim();
  const cambiar = (v: unknown): unknown => {
    if (typeof v === 'string') {
      // Solo valores completos (por, empleado, usuarioNombre…): nunca dentro de
      // otro texto, para no tocar nombres de productos, clientas o notas.
      if (v === sesion.uid) return actor.uid;
      if (v === sesion.usuario) return actor.usuario;
      if (nombreSesion && v.trim() === nombreSesion) return actor.nombre;
      return v;
    }
    if (Array.isArray(v)) return v.map(cambiar);
    if (v && typeof v === 'object' && Object.getPrototypeOf(v) === Object.prototype) {
      return Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([k, x]) => [k, cambiar(x)]));
    }
    return v; // números, fechas, marcas de Firestore: tal cual
  };
  const r = cambiar(datos) as T;
  if (esBitacora && r && typeof r === 'object') {
    const o = r as Record<string, unknown>;
    const nota = textoCuentaCompartida(sesion.usuario);
    if (typeof o.descripcion === 'string' && !o.descripcion.includes('cuenta compartida')) o.descripcion = `${o.descripcion} · ${nota}`;
    o.cuentaCompartida = sesion.usuario;
  }
  return r;
}
