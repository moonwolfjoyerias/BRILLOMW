// Toda cuenta nueva de Emprendedora/Líder queda DIRECTO en el árbol del
// Plan MW, debajo de su líder y ligada a su cuenta: sin esperar a que
// Administración la vincule. (Vincular a mano era para el árbol de mi-equipo,
// que BRILLO ya no usa.)
//  - Al crear la cuenta en BRILLO (aprobar inscripción, Cuentas y seguridad,
//    Importar clientas) se pone en ese momento.
//  - Las creadas desde la página web: BRILLO las pone sola en cuanto
//    Administración o Encargado lo abren (cuentas dadas de alta desde
//    DESDE_AUTOMATICO; las de antes siguen en "Cuentas que no están en el árbol").
import { doc, setDoc, type Firestore } from '../datos/firestore';
import { conOrigen, nuevoRegistroActividad } from '../pagina/actividad';
import type { PerfilUsuario } from '../sesion/perfil';
import { modificarArbol, SIN_CAMBIOS } from './fuente';
import { agregarCuentaAlArbol, type Miembro } from './modelo';
import { leerLiderPorOmision } from '../personas/liderPorOmision';

/** Desde cuándo las cuentas nuevas entran solas al árbol (las de antes se agregan con el botón). */
export const DESDE_AUTOMATICO = '2026-12-10';

export interface CuentaParaArbol { id: string; nombre: string; usuario: string; liderPersonaId: string | null }

export interface ResultadoVarias { agregadas: { cuenta: CuentaParaArbol; lider: Miembro | null }[]; ligadas: CuentaParaArbol[] }

/**
 * Pone varias cuentas en el árbol (en orden: si una líder nueva viene antes
 * que su equipo, su equipo queda debajo de ella). Las que ya estaban (ligadas,
 * o por membresía/nombre) solo se ligan.
 */
export function agregarVarias(miembros: Miembro[], cuentas: CuentaParaArbol[], fecha: string, liderPorOmisionId: string | null = null): ResultadoVarias {
  const r: ResultadoVarias = { agregadas: [], ligadas: [] };
  for (const c of cuentas) {
    const yaLigada = miembros.some(m => m.portalPersonaId === c.id);
    if (yaLigada) continue;
    const a = agregarCuentaAlArbol(miembros, { ...c, fecha }, liderPorOmisionId);
    if (a.nuevo) r.agregadas.push({ cuenta: c, lider: a.lider });
    else r.ligadas.push(c);
  }
  return r;
}

/** Texto de lo que pasó (para la pantalla y la bitácora). */
export function textoVarias(r: ResultadoVarias): string {
  const partes = [
    ...r.agregadas.map(a => `${a.cuenta.nombre} (${a.cuenta.usuario || 'sin usuario'}) ${a.lider ? `debajo de ${a.lider.fullName}` : 'sin líder'}`),
    ...r.ligadas.map(c => `${c.nombre} ya estaba: se ligó a su cuenta`)
  ];
  return partes.join('; ');
}

/** Cuentas dadas de alta desde DESDE_AUTOMATICO que todavía no están en el árbol, de la más vieja a la más nueva. */
export function cuentasNuevasSinArbol(
  miembros: Miembro[],
  personas: { id: string; nombre: string; usuario: string; liderId: string | null; fechaAlta: string; estado: string }[],
  desde = DESDE_AUTOMATICO
): CuentaParaArbol[] {
  return personas
    .filter(p => p.estado !== 'baja' && (p.fechaAlta || '').slice(0, 10) >= desde)
    .filter(p => !miembros.some(m => m.portalPersonaId === p.id))
    .sort((a, b) => (a.fechaAlta || '').localeCompare(b.fechaAlta || ''))
    .map(p => ({ id: p.id, nombre: p.nombre, usuario: p.usuario, liderPersonaId: p.liderId }));
}

/**
 * Pone en el árbol las cuentas que se le den (o, con `deLista`, las que
 * calcule sobre el árbol más reciente). Si no hay nada que hacer, no guarda
 * nada. Regresa el texto de lo hecho, o un error.
 */
export async function ponerCuentasEnArbol(
  db: Firestore,
  cuentas: CuentaParaArbol[] | ((miembros: Miembro[]) => CuentaParaArbol[]),
  perfil: PerfilUsuario,
  equipo: string,
  motivo: string
): Promise<{ ok: true; resultado: ResultadoVarias; texto: string } | { ok: false; error: string }> {
  let resultado: ResultadoVarias = { agregadas: [], ligadas: [] };
  // Si su líder no está en el árbol (o no tiene), queda debajo de la líder por omisión.
  const porOmision = await leerLiderPorOmision(db);
  try {
    await modificarArbol(lista => {
      const porPoner = typeof cuentas === 'function' ? cuentas(lista) : cuentas;
      resultado = agregarVarias(lista, porPoner, new Date().toISOString(), porOmision);
      return resultado.agregadas.length || resultado.ligadas.length ? null : SIN_CAMBIOS;
    }, { meta: m => { m.lastTreeUpdate = new Date().toISOString(); } });
  } catch (e) {
    return { ok: false, error: (e as Error)?.message || 'No se pudo guardar el árbol.' };
  }
  const texto = textoVarias(resultado);
  if (texto) {
    try {
      const reg = nuevoRegistroActividad(perfil, 'arbol_equipo', 'registrar_persona', conOrigen(`Árbol (${motivo}): ${texto}`, equipo), equipo);
      await setDoc(doc(db, 'auditoria', reg.id), reg);
    } catch {
      // El árbol ya quedó guardado; el registro no es indispensable.
    }
  }
  return { ok: true, resultado, texto };
}
