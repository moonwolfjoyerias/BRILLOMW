// Checador: quién checa. Usuario y contraseña de SU cuenta de BRILLO, en la
// conexión aparte de firebase.ts (conexionVerificar), que se cierra
// enseguida: la sesión abierta en la tienda no cambia y la contraseña no se
// guarda en ningún lado. Solo cuentas activas que aparecen en Nómina
// (Staff, Encargado y Administración).
import { signInWithEmailAndPassword, signOut } from 'firebase/auth';
import { conexionVerificar } from '../firebase';
import { doc, getDoc } from '../datos/firestore';
import { usuarioAEmail } from '../sesion/perfil';
import { cuentaEquipoDe } from '../nomina/cuentas';
import { mensajeVerificar } from '../sesion/verificarStaff';

export interface PersonaChecador {
  uid: string;
  usuario: string;
  nombre: string;
  rol: string;
}

export type ResultadoChecador = { ok: true; persona: PersonaChecador } | { ok: false; error: string };

export const NO_EN_NOMINA = 'Esta cuenta no está en Nómina: no puede checar. Pide a Administración que la revise.';
export const CUENTA_INACTIVA = 'Esta cuenta está desactivada: no puede checar.';

/** ¿Esta cuenta (users/{uid}) puede checar? Pura, para probarla. */
export function personaDeChecador(uid: string, datos: Record<string, unknown> | undefined): ResultadoChecador {
  const c = datos ? cuentaEquipoDe(uid, datos) : null;
  if (!c || c.sinNomina) return { ok: false, error: NO_EN_NOMINA };
  if (!c.activa) return { ok: false, error: CUENTA_INACTIVA };
  const usuario = typeof datos?.usuario === 'string' ? datos.usuario : '';
  return { ok: true, persona: { uid, usuario, nombre: c.nombre || usuario, rol: c.rol } };
}

export async function verificarChecador(usuario: string, contrasena: string): Promise<ResultadoChecador> {
  if (!usuario.trim() || !contrasena) return { ok: false, error: 'Escribe tu usuario y tu contraseña.' };
  const { auth, db } = conexionVerificar();
  try {
    const cred = await signInWithEmailAndPassword(auth, usuarioAEmail(usuario), contrasena);
    const s = await getDoc(doc(db, 'users', cred.user.uid));
    return personaDeChecador(cred.user.uid, s.exists() ? (s.data() as Record<string, unknown>) : undefined);
  } catch (e) {
    const m = mensajeVerificar(e);
    return { ok: false, error: m === 'Esta cuenta no es de Staff.' ? CUENTA_INACTIVA : m };
  } finally {
    await signOut(auth).catch(() => undefined);
  }
}
