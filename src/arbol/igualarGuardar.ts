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
import { deshacerIgualar, igualarArbol, seguirCambiosDeCuenta, type CuentaParaIgualar, type Ediciones, type ResultadoIgualar } from './igualarConCuentas';
import { guardarPersonas } from '../personas/acciones';
import { sinSolicitudRama } from '../personas/modelo';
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
  /** Cuentas a las que también se les cambió la líder (las editadas en la ventana): liderId antes → después. */
  cuentas?: CambioCuenta[];
  deshecho: { por: string; en: string } | null;
}

export interface CambioCuenta { personaId: string; antes: string | null; despues: string | null; nombre: string; antesNombre: string; despuesNombre: string }

/**
 * Cambia la líder de las cuentas con el MISMO guardado que Emprendedoras
 * (guardarPersonas: transacción, reglas y auditoría por persona), sin mover
 * el árbol (eso lo hace igualar en su propia escritura). De 150 en 150.
 */
async function cambiarCuentas(db: Firestore, cambios: CambioCuenta[], hacia: 'despues' | 'antes', texto: (c: CambioCuenta) => string, perfil: PerfilUsuario, equipo: string): Promise<string | null> {
  for (let i = 0; i < cambios.length; i += 150) {
    const parte = cambios.slice(i, i + 150);
    const err = await guardarPersonas(db, {
      personas: parte.map(c => ({ id: c.personaId, aplicar: d => ({ ...sinSolicitudRama(d), liderId: c[hacia] }) })),
      actividad: parte.map(c => ({ modulo: 'emprendedoras', accion: hacia === 'despues' ? 'cambiar_lider_igualar' : 'deshacer_lider_igualar', descripcion: texto(c) }))
    }, perfil, equipo, { sinSeguirArbol: true });
    if (err) return err;
  }
  return null;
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
  /** Líder elegida a mano en la ventana (miembroId → miembroId de la líder). */
  ediciones?: Ediciones;
  /** Cuentas que también cambian de líder (las editadas). */
  cuentas?: CambioCuenta[];
}): Promise<{ ok: false; error: string } | { ok: true; respaldoId: string; resultado: ResultadoIgualar; cuentas: number }> {
  if (o.perfil.rol !== 'admin') return { ok: false, error: 'Solo Administración iguala el árbol con las cuentas.' };
  if (!o.ids.length) return { ok: false, error: 'Marca al menos a una persona.' };
  const ahora = (o.ahora ?? new Date()).toISOString();
  const ref = doc(collection(o.db, COL_RESPALDOS_ARBOL));
  const cuentas = o.cuentas ?? [];
  const respaldo: RespaldoArbol = { tipo: 'igualar_cuentas', value: JSON.stringify(sinContrasenas(o.miembros)), creadoEn: ahora, por: o.perfil.nombre, movidas: [], cuentas, deshecho: null };
  try {
    await setDoc(ref, respaldo);
  } catch {
    return { ok: false, error: 'No se pudo guardar el respaldo del árbol. No se movió a nadie.' };
  }
  // 1) Primero las cuentas (si falla, no se toca el árbol).
  if (cuentas.length) {
    const err = await cambiarCuentas(o.db, cuentas, 'despues', c => `Líder cambiada al igualar árbol: ${c.nombre}: ${c.antesNombre} → ${c.despuesNombre}`, o.perfil, o.equipo);
    if (err) return { ok: false, error: `No se pudo cambiar la líder de las cuentas: ${err} No se movió a nadie en el árbol.` };
  }
  // 2) Luego el árbol, en una sola escritura. Si falla, las cuentas regresan a su líder anterior.
  let resultado: ResultadoIgualar = { movidas: [], saltadas: [] };
  try {
    await modificarArbol(lista => {
      resultado = igualarArbol(lista, o.personas, o.liderPorOmisionId, o.ids, o.ediciones);
      return resultado.movidas.length ? null : SIN_CAMBIOS;
    }, { meta: m => { m.lastTreeUpdate = ahora; } }, o.conexiones ?? conexionesBrillo());
  } catch (e) {
    const motivo = (e as Error)?.message || 'No se pudo guardar el árbol.';
    if (!cuentas.length) return { ok: false, error: `${motivo} No se movió a nadie.` };
    const regreso = await cambiarCuentas(o.db, cuentas, 'antes', c => `Se regresó la líder de ${c.nombre} a ${c.antesNombre} (no se pudo guardar el árbol al igualar)`, o.perfil, o.equipo);
    return { ok: false, error: regreso
      ? `${motivo} No se movió a nadie en el árbol, y NO se pudo regresar la líder de ${cuentas.length} cuenta(s): ${regreso}. Revísalas en Emprendedoras y Líderes (respaldo ${ref.id}).`
      : `${motivo} No se movió a nadie en el árbol y las ${cuentas.length} cuenta(s) regresaron a su líder anterior.` };
  }
  try { await updateDoc(ref, { movidas: resultado.movidas }); } catch { /* el árbol ya quedó; el respaldo completo sigue guardado */ }
  if (resultado.movidas.length || cuentas.length) await anotar(o.db, o.perfil, o.equipo, 'igualar_arbol_cuentas', `Árbol igualado con cuentas: ${resultado.movidas.length} movidas${cuentas.length ? `, ${cuentas.length} cuenta(s) con líder cambiada` : ''}${resultado.saltadas.length ? ` (${resultado.saltadas.length} se saltaron)` : ''}. Respaldo ${ref.id}.`);
  return { ok: true, respaldoId: ref.id, resultado, cuentas: cuentas.length };
}

/** "Deshacer": cada persona movida regresa a la líder que tenía antes de igualar. */
export async function deshacerIgualado(db: Firestore, respaldoId: string, perfil: PerfilUsuario, equipo: string, conexiones?: Conexiones): Promise<{ ok: false; error: string } | { ok: true; regresadas: number; cuentas: number }> {
  if (perfil.rol !== 'admin') return { ok: false, error: 'Solo Administración puede deshacer.' };
  const ref = doc(db, COL_RESPALDOS_ARBOL, respaldoId);
  const s = await getDoc(ref);
  if (!s.exists()) return { ok: false, error: 'Ese respaldo ya no existe.' };
  const r = s.data() as RespaldoArbol;
  if (r.deshecho) return { ok: false, error: 'Ese cambio ya se deshizo.' };
  let regresadas = 0;
  const ahora = new Date().toISOString();
  const cuentas = r.cuentas ?? [];
  // Primero las cuentas; si el árbol falla, se vuelven a dejar como estaban.
  if (cuentas.length) {
    const err = await cambiarCuentas(db, cuentas, 'antes', c => `Se deshizo "igualar árbol": ${c.nombre} regresó a ${c.antesNombre}`, perfil, equipo);
    if (err) return { ok: false, error: `No se pudo regresar la líder de las cuentas: ${err} No se cambió nada.` };
  }
  try {
    await modificarArbol(lista => {
      regresadas = deshacerIgualar(lista, r.movidas ?? []);
      return regresadas ? null : SIN_CAMBIOS;
    }, { meta: m => { m.lastTreeUpdate = ahora; } }, conexiones ?? conexionesBrillo());
  } catch (e) {
    if (cuentas.length) await cambiarCuentas(db, cuentas, 'despues', c => `${c.nombre} se dejó con ${c.despuesNombre} (no se pudo deshacer el árbol)`, perfil, equipo);
    return { ok: false, error: `${(e as Error)?.message || 'No se pudo guardar el árbol.'} No se deshizo nada.` };
  }
  try { await updateDoc(ref, { deshecho: { por: perfil.nombre, en: ahora } }); } catch { /* ya quedó el árbol */ }
  await anotar(db, perfil, equipo, 'deshacer_igualar_arbol', `Se deshizo "Árbol igualado con cuentas": ${regresadas} regresaron a su líder anterior${cuentas.length ? ` y ${cuentas.length} cuenta(s) a su líder de antes` : ''}. Respaldo ${respaldoId}.`);
  return { ok: true, regresadas, cuentas: cuentas.length };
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
