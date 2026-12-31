// Guardados del "árbol igual a las cuentas" (ver igualarConCuentas.ts):
// - igualarConRespaldo: PRIMERO guarda un respaldo del árbol en
//   brilloRespaldosArbol (para "Deshacer"), luego mueve a las marcadas en UNA
//   escritura con modificarArbol (que recalcula los resúmenes del portal).
// - deshacerIgualado: regresa la líder que tenía cada persona movida.
// - seguirCuentasEnArbol: después de cambiar la líder de una cuenta, la
//   persona del árbol pasa a esa misma líder.
// Nunca se tocan personas.liderId, puntos ni compras.
import { collection, doc, getDoc, setDoc, updateDoc, type Firestore } from '../datos/firestore';
import { conOrigen, nuevoRegistroActividad } from '../pagina/actividad';
import type { PerfilUsuario } from '../sesion/perfil';
import { conexionesBrillo, esErrorLecturaArbol, modificarArbol, sinContrasenas, SIN_CAMBIOS, type Conexiones } from './fuente';
import type { Miembro } from './modelo';
import { deshacerIgualar, igualarArbol, seguirCambiosDeCuenta, type CuentaParaIgualar, type ResultadoIgualar } from './igualarConCuentas';
import { leerLiderPorOmision } from '../personas/liderPorOmision';

export const COL_RESPALDOS_ARBOL = 'brilloRespaldosArbol';

export interface RespaldoArbol {
  tipo: 'igualar_cuentas';
  /** El árbol completo antes de igualar (sin contraseñas). */
  value: string;
  creadoEn: string;
  por: string;
  /** Quién se movió y qué líder tenía antes (lo que regresa "Deshacer"). */
  movidas: { id: string; nombre: string; antes: string | null; despues: string | null }[];
  deshecho: { por: string; en: string } | null;
}

async function anotar(db: Firestore, perfil: PerfilUsuario, equipo: string, accion: string, texto: string) {
  try {
    const reg = nuevoRegistroActividad(perfil, 'arbol_equipo', accion, conOrigen(texto, equipo), equipo);
    await setDoc(doc(db, 'auditoria', reg.id), reg);
  } catch {
    // El árbol ya quedó guardado; el registro no es indispensable.
  }
}

/** Iguala a las marcadas con un respaldo previo. Si el respaldo no se puede guardar, no se mueve a nadie. */
export async function igualarConRespaldo(o: {
  db: Firestore;
  miembros: Miembro[];
  personas: CuentaParaIgualar[];
  liderPorOmisionId: string | null;
  ids: string[];
  perfil: PerfilUsuario;
  equipo: string;
  conexiones?: Conexiones;
  ahora?: Date;
}): Promise<{ ok: false; error: string } | { ok: true; respaldoId: string; resultado: ResultadoIgualar }> {
  if (o.perfil.rol !== 'admin') return { ok: false, error: 'Solo Administración iguala el árbol con las cuentas.' };
  if (!o.ids.length) return { ok: false, error: 'Marca al menos a una persona.' };
  const ahora = (o.ahora ?? new Date()).toISOString();
  const ref = doc(collection(o.db, COL_RESPALDOS_ARBOL));
  const respaldo: RespaldoArbol = { tipo: 'igualar_cuentas', value: JSON.stringify(sinContrasenas(o.miembros)), creadoEn: ahora, por: o.perfil.nombre, movidas: [], deshecho: null };
  try {
    await setDoc(ref, respaldo);
  } catch {
    return { ok: false, error: 'No se pudo guardar el respaldo del árbol. No se movió a nadie.' };
  }
  let resultado: ResultadoIgualar = { movidas: [], saltadas: [] };
  try {
    await modificarArbol(lista => {
      resultado = igualarArbol(lista, o.personas, o.liderPorOmisionId, o.ids);
      return resultado.movidas.length ? null : SIN_CAMBIOS;
    }, { meta: m => { m.lastTreeUpdate = ahora; } }, o.conexiones ?? conexionesBrillo());
  } catch (e) {
    return { ok: false, error: `${(e as Error)?.message || 'No se pudo guardar el árbol.'} No se movió a nadie.` };
  }
  try { await updateDoc(ref, { movidas: resultado.movidas }); } catch { /* el árbol ya quedó; el respaldo completo sigue guardado */ }
  if (resultado.movidas.length) await anotar(o.db, o.perfil, o.equipo, 'igualar_arbol_cuentas', `Árbol igualado con cuentas: ${resultado.movidas.length} movidas${resultado.saltadas.length ? ` (${resultado.saltadas.length} se saltaron)` : ''}. Respaldo ${ref.id}.`);
  return { ok: true, respaldoId: ref.id, resultado };
}

/** "Deshacer": cada persona movida regresa a la líder que tenía antes de igualar. */
export async function deshacerIgualado(db: Firestore, respaldoId: string, perfil: PerfilUsuario, equipo: string, conexiones?: Conexiones): Promise<{ ok: false; error: string } | { ok: true; regresadas: number }> {
  if (perfil.rol !== 'admin') return { ok: false, error: 'Solo Administración puede deshacer.' };
  const ref = doc(db, COL_RESPALDOS_ARBOL, respaldoId);
  const s = await getDoc(ref);
  if (!s.exists()) return { ok: false, error: 'Ese respaldo ya no existe.' };
  const r = s.data() as RespaldoArbol;
  if (r.deshecho) return { ok: false, error: 'Ese cambio ya se deshizo.' };
  let regresadas = 0;
  const ahora = new Date().toISOString();
  try {
    await modificarArbol(lista => {
      regresadas = deshacerIgualar(lista, r.movidas ?? []);
      return regresadas ? null : SIN_CAMBIOS;
    }, { meta: m => { m.lastTreeUpdate = ahora; } }, conexiones ?? conexionesBrillo());
  } catch (e) {
    return { ok: false, error: (e as Error)?.message || 'No se pudo guardar el árbol.' };
  }
  try { await updateDoc(ref, { deshecho: { por: perfil.nombre, en: ahora } }); } catch { /* ya quedó el árbol */ }
  await anotar(db, perfil, equipo, 'deshacer_igualar_arbol', `Se deshizo "Árbol igualado con cuentas": ${regresadas} regresaron a su líder anterior. Respaldo ${respaldoId}.`);
  return { ok: true, regresadas };
}

/**
 * La líder de una o varias cuentas cambió: la persona del árbol pasa a la
 * misma líder (o a la líder por omisión si la cuenta quedó sin líder).
 * Regresa un aviso en texto si algo no se pudo (null = todo bien o nada que hacer).
 */
export async function seguirCuentasEnArbol(db: Firestore, cambios: { personaId: string; liderId: string | null }[], perfil: PerfilUsuario, equipo: string, conexiones?: Conexiones): Promise<string | null> {
  if (!cambios.length) return null;
  const porOmision = await leerLiderPorOmision(db);
  let r: ResultadoIgualar = { movidas: [], saltadas: [] };
  try {
    await modificarArbol(lista => {
      r = seguirCambiosDeCuenta(lista, cambios, porOmision);
      return r.movidas.length ? null : SIN_CAMBIOS;
    }, { meta: m => { m.lastTreeUpdate = new Date().toISOString(); } }, conexiones ?? conexionesBrillo());
  } catch (e) {
    if (esErrorLecturaArbol(e)) return null; // sin árbol: no hay nada que igualar
    return 'Se guardó la cuenta, pero no se pudo actualizar el árbol del Plan MW. Iguálalo en Plan MW → Personas del árbol → Ver diferencias con las cuentas.';
  }
  if (r.movidas.length) await anotar(db, perfil, equipo, 'arbol_sigue_cuenta', `Árbol igual a la cuenta: ${r.movidas.map(m => m.nombre).join(', ')} ${r.movidas.length === 1 ? 'pasó' : 'pasaron'} a la líder de su cuenta.`);
  if (r.saltadas.length) return `Se guardó la cuenta. En el árbol del Plan MW no se pudo mover a ${r.saltadas.map(x => `${x.nombre} (${x.motivo.toLowerCase()})`).join(', ')}.`;
  return null;
}
