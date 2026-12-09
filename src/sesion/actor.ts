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

/**
 * Campos donde BRILLO guarda quién hizo algo (por, empleado, usuarioNombre,
 * revisadoPor, actualizadoPorId, abiertaPor.uid…). Son los únicos que se
 * cambian a nombre de la persona identificada.
 */
export const esCampoDeQuien = (clave: string) =>
  /^(por|empleado|usuario|uid|nombre|autor|quien|responsable)$/.test(clave) ||
  /^usuario(Id|Nombre|Uid|Admin(Id|Nombre))$/.test(clave) ||
  /Por(Nombre|Id|Uid)?$/.test(clave) || /^por(Nombre|Id|Uid)$/.test(clave);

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
  const deLaSesion = (x: unknown) => x === sesion.uid || x === sesion.usuario || (!!sesion.cuentaId && x === sesion.cuentaId);
  const cambiar = (v: unknown, clave: string, esMarca: boolean, raiz = false): unknown => {
    if (typeof v === 'string') {
      // Solo en campos de "quién lo hizo" y con el valor completo: nunca en
      // nombres de productos o clientas, notas, estados u otros textos.
      // `nombre` solo en una marca de la sesión ({ uid: <de la sesión>, nombre }).
      if (!esCampoDeQuien(clave) || (clave === 'nombre' && !esMarca)) return v;
      if (v === sesion.uid) return actor.uid;
      if (v === sesion.usuario) return actor.usuario;
      if (sesion.cuentaId && v === sesion.cuentaId) return actor.cuentaId ?? actor.usuario;
      if (nombreSesion && v.trim() === nombreSesion) return actor.nombre;
      return v;
    }
    if (Array.isArray(v)) return v.map(x => cambiar(x, clave, false));
    if (v && typeof v === 'object' && Object.getPrototypeOf(v) === Object.prototype) {
      const o = v as Record<string, unknown>;
      // El `nombre` del documento mismo (producto, clienta…) nunca es una marca.
      // También { nombre, rol: 'staff' } sin uid (compras y apartados lo guardan así).
      const marca = !raiz && (['uid', 'usuario', 'usuarioId', 'id'].some(k => deLaSesion(o[k]))
        || (o.rol === 'staff' && typeof o.nombre === 'string' && o.nombre.trim() === nombreSesion));
      return Object.fromEntries(Object.entries(o).map(([k, x]) => [k, cambiar(x, k, marca)]));
    }
    return v; // números, fechas, marcas de Firestore: tal cual
  };
  const r = cambiar(datos, '', false, true) as T;
  if (esBitacora && r && typeof r === 'object') {
    const o = r as Record<string, unknown>;
    const nota = textoCuentaCompartida(sesion.usuario);
    if (typeof o.descripcion === 'string' && !o.descripcion.includes('cuenta compartida')) o.descripcion = `${o.descripcion} · ${nota}`;
    o.cuentaCompartida = sesion.usuario;
  }
  return r;
}
