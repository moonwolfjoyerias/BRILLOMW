// Crea el acceso (usuario y contraseña) de las personas que todavía no
// tienen cuenta, una por una, y las pone en el árbol del Plan MW.
import { doc, runTransaction, type Firestore } from '../datos/firestore';
import { conOrigen, nuevoRegistroActividad } from '../pagina/actividad';
import { generarCredenciales } from '../solicitudes/modelo';
import { perfilUsuarioPersona, type PersonaAdmin } from '../personas/modelo';
import { UsuarioOcupado, type CrearAcceso } from '../sesion/crearAcceso';
import { ponerCuentasEnArbol, type CuentaParaArbol } from '../arbol/cuentasAlArbol';
import type { PerfilUsuario } from '../sesion/perfil';

export interface CuentaCreada { personaId: string; nombre: string; usuario: string; password: string }

/**
 * Crea el acceso (usuario automático MW#### y contraseña como al aprobar una
 * solicitud) de cada persona sin cuenta, una por una. Firebase limita cuántas
 * cuentas se crean por hora desde un mismo equipo: si se llega al límite, se
 * detiene y se puede continuar más tarde.
 */
export async function crearCuentasFaltantes(
  db: Firestore,
  crearAcceso: CrearAcceso,
  sinCuenta: PersonaAdmin[],
  todas: PersonaAdmin[],
  perfil: PerfilUsuario,
  equipo: string,
  alCrear: (c: CuentaCreada) => void,
  detener: () => boolean = () => false
): Promise<{ creadas: number; error: string | null; arbol?: string }> {
  const usuarios = todas.map(p => p.usuario).filter(Boolean);
  let creadas = 0;
  // Las cuentas creadas van directo al árbol del Plan MW (todas juntas, al final).
  const alArbol: CuentaParaArbol[] = [];
  const conArbol = async <T extends { creadas: number; error: string | null }>(r: T): Promise<T & { arbol?: string }> => {
    if (!alArbol.length) return r;
    const a = await ponerCuentasEnArbol(db, alArbol, perfil, equipo, 'cuentas creadas al importar clientas');
    return { ...r, arbol: a.ok ? (a.texto ? `Árbol del Plan MW: ${a.texto}.` : '') : `No se pudieron poner en el árbol del Plan MW (${a.error}). BRILLO lo vuelve a intentar sola al abrirse.` };
  };
  for (const p of sinCuenta) {
    if (detener()) break;
    const nombre = [p.nombre, p.apellidos].filter(Boolean).join(' ');
    let uid: string | null = null;
    let cred = generarCredenciales(nombre, usuarios, []);
    for (let intento = 0; intento < 5 && !uid; intento++) {
      cred = generarCredenciales(nombre, usuarios, [], intento);
      try {
        uid = await crearAcceso(cred.usuario, cred.passwordTemporal, nombre);
      } catch (e) {
        if (e instanceof UsuarioOcupado) continue;
        const code = String((e as { code?: string }).code ?? '');
        const limite = /too-many-requests|quota/i.test(code + (e as Error).message);
        return conArbol({ creadas, error: limite
          ? `Firebase llegó a su límite de cuentas nuevas por hora (se crearon ${creadas}). Espera una hora y vuelve a presionar "Crear cuentas": continúa con las que faltan.`
          : `Se detuvo en ${nombre}: ${(e as Error)?.message || 'error desconocido'}. Se crearon ${creadas}.` });
      }
    }
    if (!uid) return conArbol({ creadas, error: `Los siguientes usuarios MW ya están ocupados. Avisa a soporte. Se crearon ${creadas}.` });
    try {
      await runTransaction(db, async tx => {
        const ref = doc(db, 'personas', p.id);
        const s = await tx.get(ref);
        if (!s.exists()) throw new Error('no-existe');
        if (s.data().firebaseUid) throw new Error('ya-tiene');
        const nueva = { ...s.data(), id: p.id, usuario: cred.usuario, numeroCuenta: cred.numeroCuenta, firebaseUid: uid };
        tx.update(ref, { usuario: cred.usuario, numeroCuenta: cred.numeroCuenta, firebaseUid: uid });
        tx.set(doc(db, 'users', uid!), perfilUsuarioPersona(nueva), { merge: true });
        const r = nuevoRegistroActividad(perfil, 'cuentas', 'crear_cuenta_persona', conOrigen(`Cuenta creada para ${nombre} (${cred.usuario}) — cuentas faltantes`, equipo), equipo, new Date());
        tx.set(doc(db, 'auditoria', r.id), r);
      });
    } catch (e) {
      if ((e as Error).message === 'ya-tiene' || (e as Error).message === 'no-existe') continue;
      return conArbol({ creadas, error: `Se creó el acceso de ${nombre} pero no se pudo guardar. Vuelve a intentarlo (se recupera). Se crearon ${creadas}.` });
    }
    usuarios.push(cred.usuario);
    creadas++;
    alArbol.push({ id: p.id, nombre, usuario: cred.usuario, liderPersonaId: p.liderId });
    alCrear({ personaId: p.id, nombre, usuario: cred.usuario, password: cred.passwordTemporal });
  }
  return conArbol({ creadas, error: null });
}
