// "Correcciones que se perdieron al igualar": leer y las dos acciones (solo
// Administración, cada una con su botón y confirmación). Nada se cambia solo.
// - Sumar a la existencia: moverStock 'entrada' (la misma de siempre) con
//   motivo "Recuperado de corrección al escanear"; queda en Actividad.
// - Ya está bien: brilloCorreccionesRevisadas/{productoId__varianteId}.
import { collection, doc, getDocs, query, setDoc, where, type Firestore } from '../datos/firestore';
import { conOrigen, nuevoRegistroActividad } from '../pagina/actividad';
import type { PerfilUsuario } from '../sesion/perfil';
import { moverStock } from './acciones';
import { leerCortes, leerUbicaciones } from './igualarAcciones';
import { TIPO_CONTEO } from './igualar';
import { COL_MOVIMIENTOS_STOCK, type MovimientoStock } from './modelo';
import type { UbicacionPieza } from '../ubicaciones/modelo';
import {
  COL_REVISADAS, MOTIVO_RECUPERADO, NOTAS_CORRECCION, corteAplicadoReciente, correccionesPerdidas, idRevisada, problemaSumar,
  type CorreccionPerdida, type CorteParaRevisar, type Revisada
} from './correccionesPerdidas';

const soloAdmin = (p: PerfilUsuario) => (p.rol === 'admin' ? null : 'Solo Administración puede hacer esto.');

export interface DatosCorrecciones { corte: CorteParaRevisar | null; filas: CorreccionPerdida[]; revisadas: Map<string, Revisada>; ubicaciones: Map<string, UbicacionPieza> }

/** Solo lee (consultas por un campo: no piden índices nuevos). */
export async function leerCorreccionesPerdidas(db: Firestore): Promise<DatosCorrecciones> {
  const corte = corteAplicadoReciente(await leerCortes(db));
  if (!corte) return { corte: null, filas: [], revisadas: new Map(), ubicaciones: new Map() };
  const mov = async (campo: string, valor: string) => (await getDocs(query(collection(db, COL_MOVIMIENTOS_STOCK), where(campo, '==', valor)))).docs.map(d => d.data() as MovimientoStock);
  const [corr1, corr2, conteo, recuperados, revisadas, ubic] = await Promise.all([
    mov('nota', NOTAS_CORRECCION[0]), mov('nota', NOTAS_CORRECCION[1]), mov('referencia', corte.id), mov('motivo', MOTIVO_RECUPERADO),
    getDocs(collection(db, COL_REVISADAS)), leerUbicaciones(db)
  ]);
  const filas = correccionesPerdidas(corte, [...corr1, ...corr2, ...conteo.filter(m => m.tipo === TIPO_CONTEO), ...recuperados]);
  return {
    corte, filas,
    revisadas: new Map(revisadas.docs.map(d => [d.id, d.data() as Revisada]).filter(([, r]) => (r as Revisada).corteId === corte.id) as [string, Revisada][]),
    ubicaciones: new Map(ubic.map(u => [idRevisada(u.productoId, u.varianteId), u]))
  };
}

/** "Sumar a la existencia": entrada con el motivo de recuperación. */
export async function sumarRecuperado(db: Firestore, f: CorreccionPerdida, cantidad: number, motivo: string, perfil: PerfilUsuario, equipo: string): Promise<string | null> {
  const no = soloAdmin(perfil) ?? problemaSumar(cantidad, motivo);
  if (no) return no;
  const err = await moverStock(db, { productoId: f.productoId, varianteId: f.varianteId, tipo: 'entrada', cambio: { sumar: cantidad }, motivo: MOTIVO_RECUPERADO, nota: motivo.trim() }, perfil, equipo);
  if (err) return err;
  const reg = nuevoRegistroActividad(perfil, 'stock', 'recuperar_correccion_escaneo', conOrigen(
    `Sumó ${cantidad} pza a ${f.producto} (${f.variante}): ${MOTIVO_RECUPERADO}. Se había corregido a ${f.corrigioA} y Igualar la dejó en ${f.igualarDejo}. Motivo: ${motivo.trim()}`, equipo), equipo);
  await setDoc(doc(db, 'auditoria', reg.id), reg).catch(() => {});
  return null;
}

/** "Ya está bien": solo marca el renglón como revisado (quién y cuándo). */
export async function marcarRevisada(db: Firestore, f: CorreccionPerdida, corteId: string, perfil: PerfilUsuario, equipo: string): Promise<string | null> {
  const no = soloAdmin(perfil);
  if (no) return no;
  const r: Revisada = { productoId: f.productoId, varianteId: f.varianteId, corteId, por: perfil.nombre, en: new Date().toISOString() };
  try {
    await setDoc(doc(db, COL_REVISADAS, idRevisada(f.productoId, f.varianteId)), r);
    const reg = nuevoRegistroActividad(perfil, 'stock', 'revisar_correccion_escaneo', conOrigen(`Revisó ${f.producto} (${f.variante}): la existencia ya está bien (corrección al escanear vs. Igualar).`, equipo), equipo);
    await setDoc(doc(db, 'auditoria', reg.id), reg).catch(() => {});
    return null;
  } catch (e) {
    return /permission/i.test(String((e as Error)?.message)) ? 'Firebase rechazó el cambio. Revisa tu permiso.' : 'No se pudo guardar. Inténtalo de nuevo.';
  }
}
