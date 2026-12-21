// Revisión completa del índice del catálogo (catalogoResumen/p0…pN), solo
// Administración. BRILLO y el portal leen el catálogo de ese índice más "lo
// nuevo" (productos con ultimaAccion.fecha > catalogoMeta/resumen.generadoEn).
// Un producto que no está en el índice solo se ve mientras su fecha sea más
// nueva que generadoEn; si generadoEn se mueve, desaparece. Esta revisión:
//   1. Lee `productos` completo y el índice.
//   2. Agrega lo que falta, quita lo que ya no existe (fantasmas) y corrige lo
//      desactualizado, con el mismo formato y la misma parte que
//      escribirEnResumen() (resumenCatalogo.ts).
//   3. Escribe en lotes de máximo 400 cambios. Si un lote falla, se detiene,
//      regresa el error y NO mueve generadoEn.
//   4. Solo si todo salió bien: generadoEn = la hora en que EMPEZÓ la lectura
//      (así lo que cambió mientras tanto sigue entrando por "lo nuevo").
// Es lo ÚNICO en BRILLO que mueve generadoEn.
import { collection, deleteField, doc, getDoc, getDocs, setDoc, writeBatch, type Firestore } from '../datos/firestore';
import { textoEstable } from './edicion';
import { COL_RESUMEN, parteResumen, partesResumen, productoLigero } from './resumenCatalogo';
import { regenerarCatalogoPublico } from './catalogoPublico';

type Datos = Record<string, unknown>;

export type TipoCambio = 'agregar' | 'quitar' | 'corregir';
export interface CambioIndice { tipo: TipoCambio; parte: string; id: string; valor: Datos | null }

export interface Comparacion {
  cambios: CambioIndice[];
  agregados: number;
  quitados: number;
  corregidos: number;
  /** Productos con un id que no se puede escribir en el índice (se reportan, no se tocan). */
  omitidos: string[];
}

/** Ids que se pueden escribir como ruta "productos.<id>" (igual que escribirEnResumen). */
export const idSeguro = (id: string) => /^[A-Za-z0-9_-]+$/.test(id);

/**
 * Qué hay que cambiar en el índice para que sea igual a `productos`.
 * `indice`: parte → { id → producto ligero }.
 */
export function compararIndice(productos: Map<string, Datos>, indice: Map<string, Datos>, partes: number): Comparacion {
  const cambios: CambioIndice[] = [];
  const omitidos: string[] = [];
  let agregados = 0;
  let quitados = 0;
  let corregidos = 0;
  // Dónde está hoy cada id del índice (puede estar en una parte equivocada o repetido).
  const dondeEsta = new Map<string, string[]>();
  indice.forEach((ps, parte) => Object.keys(ps ?? {}).forEach(id => dondeEsta.set(id, [...(dondeEsta.get(id) ?? []), parte])));

  for (const [id, datos] of productos) {
    if (!idSeguro(id)) { omitidos.push(id); continue; }
    const parte = parteResumen(id, partes);
    const esperado = productoLigero({ ...datos, id });
    const actual = (indice.get(parte) ?? {})[id] as Datos | undefined;
    if (actual === undefined) { cambios.push({ tipo: 'agregar', parte, id, valor: esperado }); agregados++; }
    else if (textoEstable(actual) !== textoEstable(esperado)) { cambios.push({ tipo: 'corregir', parte, id, valor: esperado }); corregidos++; }
    // Copias en otras partes (no debería pasar): se quitan.
    for (const otra of dondeEsta.get(id) ?? []) if (otra !== parte) { cambios.push({ tipo: 'quitar', parte: otra, id, valor: null }); quitados++; }
  }
  // Fantasmas: en el índice pero ya no en productos.
  dondeEsta.forEach((ps, id) => {
    if (productos.has(id) || !idSeguro(id)) return;
    ps.forEach(parte => { cambios.push({ tipo: 'quitar', parte, id, valor: null }); quitados++; });
  });
  return { cambios, agregados, quitados, corregidos, omitidos };
}

export const TAMANO_LOTE = 400;

export type ResultadoRevision =
  | { ok: true; agregados: number; quitados: number; corregidos: number; omitidos: string[]; productos: Map<string, Datos>; generadoEn: string; publico: string | null }
  | { ok: false; error: string; escritos: number };

export const textoResultado = (r: { agregados: number; quitados: number; corregidos: number }) =>
  `${r.agregados} agregado${r.agregados === 1 ? '' : 's'}, ${r.quitados} quitado${r.quitados === 1 ? '' : 's'}, ${r.corregidos} corregido${r.corregidos === 1 ? '' : 's'}`;

const motivo = (e: unknown) => {
  const code = String((e as { code?: string })?.code ?? '');
  if (code.includes('permission-denied')) return 'Firebase no dio permiso (la revisión es solo de Administración).';
  if (code.includes('unavailable') || (typeof navigator !== 'undefined' && navigator.onLine === false)) return 'Sin conexión a internet.';
  return `${code || 'Error'}: ${String((e as Error)?.message ?? e).slice(0, 160)}`;
};

/**
 * Revisión completa. `alAvanzar` recibe cuántos cambios van escritos. Antes de
 * escribir cada lote se vuelven a leer sus productos, para no regresar una
 * existencia que cambió (una venta) mientras se revisaba.
 */
export async function revisarIndiceCatalogo(
  db: Firestore,
  opciones: { ahora?: () => Date; alAvanzar?: (hechos: number, total: number) => void; tamanoLote?: number } = {}
): Promise<ResultadoRevision> {
  const ahora = opciones.ahora ?? (() => new Date());
  const tamano = opciones.tamanoLote ?? TAMANO_LOTE;
  const inicio = ahora().toISOString();
  let productos: Map<string, Datos>;
  let partes: number | null;
  const indice = new Map<string, Datos>();
  try {
    partes = (await partesResumen(db))?.resumen ?? null;
    if (!partes) return { ok: false, escritos: 0, error: 'No hay índice del catálogo (catalogoMeta/resumen sin partes). No se cambió nada.' };
    const [sp, si] = await Promise.all([getDocs(collection(db, 'productos')), getDocs(collection(db, COL_RESUMEN))]);
    productos = new Map(sp.docs.map(d => [d.id, d.data() as Datos]));
    const validas = new Set(Array.from({ length: partes }, (_, i) => `p${i}`));
    si.docs.forEach(d => { if (validas.has(d.id)) indice.set(d.id, (d.data().productos ?? {}) as Datos); });
  } catch (e) {
    return { ok: false, escritos: 0, error: `No se pudo leer el catálogo: ${motivo(e)} No se cambió nada.` };
  }

  const comp = compararIndice(productos, indice, partes);
  let escritos = 0;
  for (let i = 0; i < comp.cambios.length; i += tamano) {
    const grupo = comp.cambios.slice(i, i + tamano);
    try {
      // Lo que se agrega o corrige, tal como está ahora mismo.
      const ids = [...new Set(grupo.filter(c => c.valor).map(c => c.id))];
      const frescos = await Promise.all(ids.map(id => getDoc(doc(db, 'productos', id))));
      const hoy = new Map(ids.map((id, k) => [id, frescos[k].exists() ? (frescos[k].data() as Datos) : null]));
      const lote = writeBatch(db);
      const porParte = new Map<string, Datos>();
      for (const c of grupo) {
        const fresco = c.valor ? hoy.get(c.id) : null;
        const valor = c.valor ? (fresco ? productoLigero({ ...fresco, id: c.id }) : null) : null;
        if (c.valor && fresco) productos.set(c.id, fresco);
        porParte.set(c.parte, { ...(porParte.get(c.parte) ?? {}), [c.id]: valor ?? deleteField() });
      }
      porParte.forEach((ps, parte) => lote.set(doc(db, COL_RESUMEN, parte), { productos: ps }, { mergeFields: Object.keys(ps).map(id => `productos.${id}`) }));
      await lote.commit();
      escritos += grupo.length;
      opciones.alAvanzar?.(escritos, comp.cambios.length);
    } catch (e) {
      return { ok: false, escritos, error: `Se detuvo la revisión del índice después de ${escritos} de ${comp.cambios.length} cambios: ${motivo(e)} No se movió la fecha del índice; vuelve a intentarlo.` };
    }
  }
  try {
    await setDoc(doc(db, 'catalogoMeta', 'resumen'), { generadoEn: inicio }, { merge: true });
  } catch (e) {
    return { ok: false, escritos, error: `El índice quedó al día, pero no se pudo guardar su fecha: ${motivo(e)} Vuelve a intentarlo.` };
  }
  // El catálogo público (si ya existe) se rehace con los mismos productos.
  const rp = await regenerarCatalogoPublico(db, { productos, ahora });
  const publico = !rp.ok ? `Catálogo público: ${rp.error}` : rp.omitido ? null : `Catálogo público al día: ${rp.total} pieza${rp.total === 1 ? '' : 's'}.`;
  return { ok: true, agregados: comp.agregados, quitados: comp.quitados, corregidos: comp.corregidos, omitidos: comp.omitidos, productos, generadoEn: inicio, publico };
}
