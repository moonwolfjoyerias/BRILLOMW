// Comprueba quién hace una acción con la cuenta compartida de Staff: usuario
// y contraseña de SU cuenta, en una conexión aparte (firebase.ts →
// conexionVerificar) que se cierra enseguida. La sesión de la caja no se
// toca y la contraseña no se guarda en ningún lado.
import { signInWithEmailAndPassword, signOut } from 'firebase/auth';
import { conexionVerificar } from '../firebase';
import { doc, getDoc } from '../datos/firestore';
import { usuarioAEmail } from './perfil';
import type { Actor } from './actor';

export type ResultadoVerificar = { ok: true; actor: Actor } | { ok: false; error: string };

export const NO_ES_STAFF = 'Esta cuenta no es de Staff.';
export const NO_COMPARTIDA = 'Esa es la cuenta compartida de la tienda. Escribe tu usuario y contraseña personales.';

/** ¿El perfil users/{uid} es una cuenta de Staff activa? Pura, para probarla. */
export function actorDeStaff(uid: string, datos: Record<string, unknown> | undefined): ResultadoVerificar {
  if (!datos || datos.rol !== 'staff' || datos.activa === false) return { ok: false, error: NO_ES_STAFF };
  const usuario = typeof datos.usuario === 'string' ? datos.usuario : '';
  const nombre = typeof datos.nombre === 'string' && datos.nombre ? datos.nombre : usuario;
  const empleadoNominaId = typeof datos.empleadoNominaId === 'string' && datos.empleadoNominaId ? datos.empleadoNominaId : null;
  const cuentaId = typeof datos.cuentaId === 'string' && datos.cuentaId ? datos.cuentaId : undefined;
  return { ok: true, actor: { uid, usuario, nombre, empleadoNominaId, ...(cuentaId ? { cuentaId } : {}) } };
}

/** El error de Firebase en palabras. */
export function mensajeVerificar(e: unknown): string {
  const code = String((e as { code?: string })?.code ?? '');
  if (code.includes('user-disabled')) return NO_ES_STAFF;
  if (code.includes('too-many-requests')) return 'Demasiados intentos con esta cuenta. Espera unos minutos e inténtalo de nuevo.';
  if (code.includes('network-request-failed') || (typeof navigator !== 'undefined' && navigator.onLine === false)) return 'Sin conexión a internet. Para identificarte se necesita conexión.';
  if (/(invalid-credential|wrong-password|user-not-found|invalid-email|invalid-login)/.test(code)) return 'Usuario o contraseña incorrectos.';
  return 'No se pudo comprobar la cuenta. Inténtalo de nuevo.';
}

export async function verificarCuentaStaff(usuario: string, contrasena: string): Promise<ResultadoVerificar> {
  if (!usuario.trim() || !contrasena) return { ok: false, error: 'Escribe tu usuario y tu contraseña.' };
  const { auth, db } = conexionVerificar();
  try {
    const cred = await signInWithEmailAndPassword(auth, usuarioAEmail(usuario), contrasena);
    const s = await getDoc(doc(db, 'users', cred.user.uid));
    return actorDeStaff(cred.user.uid, s.exists() ? (s.data() as Record<string, unknown>) : undefined);
  } catch (e) {
    return { ok: false, error: mensajeVerificar(e) };
  } finally {
    await signOut(auth).catch(() => undefined);
  }
}
