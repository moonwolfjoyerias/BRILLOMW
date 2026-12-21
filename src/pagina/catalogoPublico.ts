// Catálogo público de la página: `catalogoPublico/p0…pN` guarda SOLO las
// piezas que ven las páginas públicas (se muestran en catálogo y tienen
// existencia) y SOLO los campos que usan: nunca costos, ultimaAccion,
// fechaAlta ni la existencia exacta (cada variante disponible va con
// stock: 1). `catalogoMeta/publico` dice en cuántas partes está.
//
// Mismo formato que "CATÁLOGO PÚBLICO" en js/catalogo-firestore-sync.js de
// la página (productoPublico, _escribirEnCatalogoPublico,
// regenerarCatalogoPublico). Se mantiene junto con el resumen
// (escribirEnResumen) solo si ya existe; se crea con el botón "Regenerar
// catálogo público" de Índice del catálogo.
import {
  collection, deleteField, doc, getDoc, getDocs, writeBatch,
  type Firestore, type Transaction, type WriteBatch
} from '../datos/firestore';
import { parteResumen } from './resumenCatalogo';

type Datos = Record<string, unknown>;

export const COL_PUBLICO = 'catalogoPublico';
const BYTES_POR_PARTE = 250000;
/** Campos que usan catalogo-publico.html, js/catalogo-vivo.js y js/colecciones.js. */
export const CAMPOS_PRODUCTO_PUBLICO = ['nombre', 'descripcion', 'categoria', 'subcategoria', 'material', 'colorOro', 'precioEtiqueta', 'codigo', 'disponible', 'fotosIds'];

function variantesConExistencia(p: Datos): Datos[] {
  const variantes = Array.isArray(p.variantes)
    ? (p.variantes as Datos[])
    : [{ id: 'unica', colorOro: p.colorOro || '', talla: p.talla || '', stock: p.stock || 0 }];
  return variantes.filter(v => v && Number(v.stock) > 0);
}

/** ¿La ven las páginas públicas? Se muestra en catálogo y tiene existencia. */
export function productoEsPublico(p: Datos | null | undefined): boolean {
  return !!p && p.mostrarEnCatalogo !== false && variantesConExistencia(p).length > 0;
}

/** La pieza tal como va en catalogoPublico (null si no se muestra). */
export function productoPublico(p: Datos | null | undefined): Datos | null {
  if (!p || !productoEsPublico(p)) return null;
  const publico: Datos = {};
  for (const campo of CAMPOS_PRODUCTO_PUBLICO) {
    const valor = p[campo];
    if (valor !== undefined && valor !== null && valor !== '') publico[campo] = valor;
  }
  const variantes = variantesConExistencia(p);
  if (publico.colorOro === undefined && variantes[0]?.colorOro) publico.colorOro = variantes[0].colorOro;
  publico.variantes = variantes.map(v => {
    const variante: Datos = { id: String(v.id ?? 'unica'), stock: 1 };
    if (v.color) variante.color = v.color;
    if (v.talla) variante.talla = v.talla;
    if (v.fotoId) variante.fotoId = v.fotoId;
    return variante;
  });
  return publico;
}

/** Misma marca de "más reciente" que la página (marcaAltaProducto). */
export function marcaAltaProducto(p: Datos): number {
  const fecha = Date.parse(String(p.fechaAlta ?? ''));
  if (!Number.isNaN(fecha)) return fecha;
  if (typeof p.orden === 'number') return p.orden;
  const marca = /^prod-(\d{12,14})/.exec(String(p.id ?? ''));
  return marca ? Number(marca[1]) : 0;
}

/**
 * Escribe (o quita) una pieza en su parte del catálogo público. Campo por
 * campo, así no se pierde `orden` (lo pone solo la regeneración); un campo
 * que ya no trae la pieza se borra.
 */
export function escribirEnCatalogoPublico(
  w: Pick<Transaction, 'set'> | Pick<WriteBatch, 'set'>,
  db: Firestore,
  partes: number,
  id: string,
  producto: Datos | null
) {
  const ref = doc(db, COL_PUBLICO, parteResumen(id, partes));
  const publico = producto ? productoPublico({ ...producto, id }) : null;
  if (!publico) {
    (w as Transaction).set(ref, { productos: { [id]: deleteField() } }, { mergeFields: [`productos.${id}`] });
    return;
  }
  const campos = [...CAMPOS_PRODUCTO_PUBLICO, 'variantes'];
  const datos: Datos = {};
  for (const c of campos) datos[c] = publico[c] !== undefined ? publico[c] : deleteField();
  (w as Transaction).set(ref, { productos: { [id]: datos } }, { mergeFields: campos.map(c => `productos.${id}.${c}`) });
}

/** Las partes del catálogo público armadas desde todos los productos (sin escribir nada). */
export function armarCatalogoPublico(productos: Map<string, Datos>): { porParte: Datos[]; partes: number; total: number; bytes: number } {
  const visibles = [...productos.entries()]
    .map(([id, p]) => ({ id, p: { ...p, id } as Datos, publico: productoPublico({ ...p, id }) }))
    .filter((x): x is { id: string; p: Datos; publico: Datos } => !!x.publico)
    // Empates: gana el id menor, que lleva el `orden` mayor (como la página).
    .sort((a, b) => (marcaAltaProducto(a.p) - marcaAltaProducto(b.p)) || (a.id < b.id ? 1 : -1));
  const bytes = visibles.reduce((s, x) => s + JSON.stringify(x.publico).length, 0);
  const partes = Math.max(1, Math.ceil(bytes / BYTES_POR_PARTE));
  const porParte: Datos[] = Array.from({ length: partes }, () => ({}));
  visibles.forEach(({ id, publico }, i) => {
    porParte[Number(parteResumen(id, partes).slice(1))][id] = { ...publico, orden: i + 1 };
  });
  return { porParte, partes, total: visibles.length, bytes };
}

export type ResultadoPublico =
  | { ok: true; omitido: true }
  | { ok: true; omitido?: false; total: number; partes: number; kb: number }
  | { ok: false; error: string };

/**
 * Arma el catálogo público completo desde `productos` y lo reemplaza.
 * crear: true lo crea si no existe (el botón); si no, solo lo rehace
 * cuando ya existe. `productos` se puede pasar ya leído (la revisión del
 * índice) para no leerlo dos veces.
 */
export async function regenerarCatalogoPublico(
  db: Firestore,
  opciones: { crear?: boolean; productos?: Map<string, Datos>; ahora?: () => Date } = {}
): Promise<ResultadoPublico> {
  const ahora = opciones.ahora ?? (() => new Date());
  try {
    const sm = await getDoc(doc(db, 'catalogoMeta', 'publico'));
    const partesAntes = sm.exists() ? Number((sm.data() as Datos).partes) || 0 : 0;
    if (!partesAntes && !opciones.crear) return { ok: true, omitido: true };
    let productos = opciones.productos;
    if (!productos) {
      const sp = await getDocs(collection(db, 'productos'));
      productos = new Map(sp.docs.map(d => [d.id, d.data() as Datos]));
    }
    const { porParte, partes, total, bytes } = armarCatalogoPublico(productos);
    const lote = writeBatch(db);
    porParte.forEach((ps, i) => lote.set(doc(db, COL_PUBLICO, `p${i}`), { productos: ps }));
    // Partes que sobran de una versión más grande: se borran.
    for (let i = partes; i < partesAntes; i++) lote.delete(doc(db, COL_PUBLICO, `p${i}`));
    lote.set(doc(db, 'catalogoMeta', 'publico'), { partes, total, generadoEn: ahora().toISOString() });
    await lote.commit();
    return { ok: true, total, partes, kb: Math.round(bytes / 1024) };
  } catch (e) {
    const code = (e as { code?: string })?.code ?? '';
    if (code === 'permission-denied') return { ok: false, error: 'No tienes permiso para escribir el catálogo público. No se cambió nada.' };
    return { ok: false, error: 'No se pudo regenerar el catálogo público. No se cambió nada; inténtalo de nuevo.' };
  }
}
