// Guarda productos en `productos` (la colección de la página) y deja el
// registro en `auditoria`, que es la pestaña "Actividad" de la página,
// en la MISMA operación: o se guardan los dos o ninguno.
import { escribirEnResumen, partesResumen, partesResumenTx, productoLigero, quitarFantasmasDelResumen } from './resumenCatalogo';
import { COL_FOTOS_GALERIA, escribirFotosAparte, escribirIndiceGaleria, idFotoGaleria, miniaturaDe, repartirGaleria } from './galeriaAparte';
import type { FotoProducto } from './producto';

// Las fotos SIEMPRE van aparte, del tamaño que sea (como la página):
//   productosFotos/{id} (con repartirGaleria: si no caben, una foto por
//   documento en productosFotosGaleria), productosMiniaturas/{id} y en el
//   producto solo `fotosIds` (galeria: [], imagen: ''). El resumen del
//   catálogo quita las fotos, así que una foto que se queda DENTRO del
//   producto no la encuentra nadie (Catálogo, Productos, Compartir, la página).

/**
 * Sube antes las fotos que van en su propio documento y regresa lo que va en
 * la misma escritura del producto (índice y miniatura). null = no hay fotos.
 */
export async function prepararGaleria(db: Firestore, id: string, galeria: FotoProducto[]) {
  const fotos = galeria.filter(f => f.src);
  if (!fotos.length) return null;
  const r = repartirGaleria(fotos);
  await escribirFotosAparte(db, id, r.aparte);
  return { indice: r.indice, miniatura: await miniaturaDe(fotos[0].src), ids: fotos.map(f => f.id) };
}
/** El producto sin fotos adentro (las fotos quedaron aparte). */
export const sinFotosAdentro = (d: Record<string, unknown>, ids: string[]) => ({ ...d, galeria: [], imagen: '', fotosIds: ids });

/** Ids de las fotos que hoy están en productosFotosGaleria (según el índice de productosFotos/{id}). */
export const idsAparte = (indice: Record<string, unknown> | null | undefined, extra: string[] = []) =>
  [...new Set([...(indice?.aparte && Array.isArray(indice.fotos) ? (indice.fotos as unknown[]).map(String) : []), ...extra])];

/** Quita todas las fotos de la galería: índice, miniatura y fotos aparte (dentro de la transacción del producto). */
/** Huella para la búsqueda por foto, en segundo plano (ver busquedaFoto/trasGuardar.ts). Nunca detiene el guardado. */
export function huellaDespues(db: Firestore, p: Parameters<typeof import('../busquedaFoto/trasGuardar').huellaEnSegundoPlano>[1], fotos: import('../busquedaFoto/trasGuardar').CambioFotos) {
  if (typeof window === 'undefined') return;
  void import('../busquedaFoto/trasGuardar').then(m => m.huellaEnSegundoPlano(db, p, fotos)).catch(() => undefined);
}

function borrarGaleria(tx: Pick<Transaction, 'delete'>, db: Firestore, id: string, idsAntes: string[]) {
  tx.delete(doc(db, 'productosFotos', id));
  tx.delete(doc(db, 'productosMiniaturas', id));
  idsAntes.forEach(f => tx.delete(doc(db, COL_FOTOS_GALERIA, idFotoGaleria(id, f))));
}
import { FirebaseError } from 'firebase/app';
import { collection, doc, getDocs, runTransaction, writeBatch, type Firestore, type Transaction } from '../datos/firestore';
import type { PerfilUsuario } from '../sesion/perfil';
import { puede } from '../sesion/permisos';
import { armarDocumento, describirCambios, nuevoIdFoto, textoEstable, type DatosProducto, type UltimaAccion } from './edicion';
import { normalizarProducto, type Producto } from './producto';
import { nuevoRegistroActividad, type RegistroActividad } from './actividad';

/** Registro de la pestaña Actividad del módulo Catálogo. */
export function registroActividad(
  perfil: PerfilUsuario,
  accion: 'agregar_producto' | 'editar_producto' | 'eliminar_producto',
  descripcion: string,
  equipo: string,
  ahora = new Date()
): RegistroActividad {
  return nuevoRegistroActividad(perfil, 'catalogo', accion, descripcion, equipo, ahora);
}

function mensajeError(e: unknown): string {
  if (e instanceof Error && e.message === 'cambio-externo') {
    return 'Este producto cambió mientras lo editabas (por ejemplo, alguien apartó una pieza o lo editó en otro equipo). Ciérralo y vuelve a abrirlo para ver la versión actual.';
  }
  if (e instanceof Error && e.message === 'no-existe') {
    return 'Este producto ya no existe en el catálogo (lo eliminaron desde otro equipo). Ya se quitó de la lista: cierra esta ventana. Si lo volvieron a dar de alta, edita el nuevo.';
  }
  if (e instanceof FirebaseError) {
    if (e.code === 'permission-denied') return 'Firebase rechazó el guardado. Tu cuenta no tiene permiso para editar el catálogo.';
    if (e.code === 'unavailable' || e.code === 'failed-precondition') {
      return 'Sin conexión a internet. Para guardar productos se necesita conexión.';
    }
    if (e.code === 'invalid-argument') return 'El producto pesa demasiado (probablemente las fotos). Quita alguna foto.';
  }
  return 'No se pudo guardar el producto. Inténtalo de nuevo.';
}

const sinConexion = () => typeof navigator !== 'undefined' && navigator.onLine === false;

/**
 * ¿El producto del servidor es el mismo que se abrió? Sin contar fotos: el
 * catálogo de BRILLO sale del resumen (sin fotos) y las fotos viven en
 * productosFotos.
 */
function mismoProducto(alAbrir: Producto, servidor: Record<string, unknown>): boolean {
  const sinFotos = (p: Producto) => textoEstable({ ...p, galeria: [], imagen: '' });
  return sinFotos(normalizarProducto(alAbrir.id, productoLigero(servidor))) === sinFotos(alAbrir);
}

export async function crearProducto(
  db: Firestore,
  datos: DatosProducto,
  perfil: PerfilUsuario,
  equipo: string
): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
  if (sinConexion()) return { ok: false, error: 'Sin conexión a internet. Para guardar productos se necesita conexión.' };
  const ahora = new Date();
  const id = `prod-${ahora.getTime()}`; // mismo formato de id que la página
  const ultimaAccion: UltimaAccion = { tipo: 'Agregado', empleado: perfil.nombre, fecha: ahora.toISOString(), origen: `BRILLO (${equipo})` };
  const registro = registroActividad(
    perfil,
    'agregar_producto',
    `Producto agregado: ${datos.nombre} · desde BRILLO (${equipo})`,
    equipo,
    ahora
  );
  try {
    const partes = await partesResumen(db);
    const fotos = await prepararGaleria(db, id, datos.galeria);
    const base = { ...armarDocumento(id, datos, ultimaAccion), fechaAlta: ahora.toISOString() };
    // Sin fotos: `fotosIds: []` dice "no tiene fotos" (nadie intenta descargarlas).
    const nuevo = sinFotosAdentro(base, fotos ? fotos.ids : []);
    const lote = writeBatch(db);
    lote.set(doc(db, 'productos', id), nuevo);
    escribirEnResumen(lote, db, partes, id, nuevo);
    if (fotos) escribirIndiceGaleria(lote, db, id, fotos.indice, fotos.miniatura, [], fotos.ids);
    lote.set(doc(db, 'auditoria', registro.id), registro);
    await lote.commit();
    if (fotos) huellaDespues(db, { ...nuevo, id }, { miniatura: fotos.miniatura, fotoId: fotos.ids[0] ?? '' });
    return { ok: true, id };
  } catch (e) {
    return { ok: false, error: mensajeError(e) };
  }
}

/**
 * Edita un producto. Si mientras se editaba alguien más lo cambió (otro
 * equipo, la página, o un apartado que descontó existencia), NO se guarda:
 * se pide volver a abrirlo, para no regresar existencias o datos viejos.
 */
export async function editarProducto(
  db: Firestore,
  alAbrir: Producto,
  datos: DatosProducto,
  perfil: PerfilUsuario,
  equipo: string,
  /**
   * Las fotos que se vieron al abrir (las que el formulario cargó de
   * productosFotos). Solo si ahí había fotos y ahora no hay ninguna se
   * borran; si no se pudieron cargar, una galería vacía no borra nada.
   */
  fotosAlAbrir: FotoProducto[] = alAbrir.galeria
): Promise<string | null> {
  if (sinConexion()) return 'Sin conexión a internet. Para guardar productos se necesita conexión.';
  const cambios = describirCambios({ ...alAbrir, galeria: fotosAlAbrir }, datos);
  if (!cambios.length) return null; // nada que guardar
  const ahora = new Date();
  const ultimaAccion: UltimaAccion = { tipo: 'Editado', empleado: perfil.nombre, fecha: ahora.toISOString(), origen: `BRILLO (${equipo})` };
  const registro = registroActividad(
    perfil,
    'editar_producto',
    `Producto editado: ${datos.nombre} (${cambios.join(', ')}) · desde BRILLO (${equipo})`,
    equipo,
    ahora
  );
  const ref = doc(db, 'productos', alAbrir.id);
  try {
    const fotos = await prepararGaleria(db, alAbrir.id, datos.galeria);
    const quitarFotos = !fotos && fotosAlAbrir.some(f => f.src);
    await runTransaction(db, async tx => {
      const snap = await tx.get(ref);
      const snapIndice = await tx.get(doc(db, 'productosFotos', alAbrir.id));
      if (!snap.exists()) throw new Error('no-existe');
      const actual = snap.data();
      if (!mismoProducto(alAbrir, actual)) {
        throw new Error('cambio-externo');
      }
      const partes = await partesResumenTx(tx, db);
      const idsAntes = idsAparte(snapIndice.exists() ? snapIndice.data() : null, alAbrir.fotosIds ?? []);
      const base = armarDocumento(alAbrir.id, datos, ultimaAccion, actual);
      // Sin fotos nuevas ni quitadas (o no se pudieron cargar): las del servidor se quedan como están.
      const conFotosDeAntes = { ...base, galeria: actual.galeria ?? [], imagen: actual.imagen ?? '', ...(Array.isArray(actual.fotosIds) ? { fotosIds: actual.fotosIds } : {}) };
      const nuevo = fotos ? sinFotosAdentro(base, fotos.ids) : quitarFotos ? sinFotosAdentro(base, []) : conFotosDeAntes;
      tx.set(ref, nuevo);
      escribirEnResumen(tx, db, partes, alAbrir.id, nuevo);
      if (fotos) escribirIndiceGaleria(tx, db, alAbrir.id, fotos.indice, fotos.miniatura, idsAntes, fotos.ids);
      else if (quitarFotos) borrarGaleria(tx, db, alAbrir.id, idsAntes);
      tx.set(doc(db, 'auditoria', registro.id), registro);
    });
    huellaDespues(db, { ...datos, id: alAbrir.id }, fotos ? { miniatura: fotos.miniatura, fotoId: fotos.ids[0] ?? '' } : quitarFotos ? 'quitar' : null);
    return null;
  } catch (e) {
    if (e instanceof Error && e.message === 'no-existe') await quitarFantasmasDelResumen(db, [alAbrir.id]);
    return mensajeError(e);
  }
}

/** ¿El producto ya tiene fotos? (dentro, en `fotosIds` o en productosFotos/{id}). `fotosIds: []` = no tiene. */
function yaTieneFotos(datos: Record<string, unknown>, indice: Record<string, unknown> | null): boolean {
  const conSrc = (g: unknown) => Array.isArray(g) && g.some(f => typeof (f as { src?: unknown } | null)?.src === 'string' && (f as { src: string }).src);
  if (conSrc(datos.galeria) || (typeof datos.imagen === 'string' && datos.imagen)) return true;
  if (Array.isArray(datos.fotosIds)) return datos.fotosIds.length > 0;
  return conSrc(indice?.galeria) || (!!indice?.aparte && Array.isArray(indice.fotos) && indice.fotos.length > 0);
}

/**
 * Compartir → la pieza no tiene foto: se le agrega una (ya comprimida con
 * comprimirFoto) por el camino de la galería: productosFotos (con
 * escribirIndiceGaleria), miniatura, `fotosIds` en el producto y el resumen
 * del catálogo, con su registro en Actividad, todo en una transacción. No
 * cambia nada más del producto (mostrarEnCatalogo, precio, existencia…).
 * Si mientras tanto alguien le puso foto, no la reemplaza.
 */
export async function agregarFotoAlCompartir(
  db: Firestore,
  alAbrir: Producto,
  src: string,
  perfil: PerfilUsuario,
  equipo: string
): Promise<{ ok: true; galeria: FotoProducto[] } | { ok: false; error: string }> {
  if (!puede(perfil, 'editarProductos')) return { ok: false, error: 'Pide a Encargado o Staff que le agregue foto.' };
  if (sinConexion()) return { ok: false, error: 'Sin conexión a internet. Para guardar la foto se necesita conexión.' };
  if (!src) return { ok: false, error: 'No llegó ninguna foto.' };
  const ahora = new Date();
  const galeria: FotoProducto[] = [{ id: nuevoIdFoto(), src }];
  const ids = galeria.map(f => f.id);
  const registro = registroActividad(
    perfil,
    'editar_producto',
    `Foto agregada al compartir: ${alAbrir.nombre}${alAbrir.codigo ? ` (${alAbrir.codigo})` : ''} · desde BRILLO (${equipo})`,
    equipo,
    ahora
  );
  const ref = doc(db, 'productos', alAbrir.id);
  const refIndice = doc(db, 'productosFotos', alAbrir.id);
  try {
    const reparto = repartirGaleria(galeria);
    await escribirFotosAparte(db, alAbrir.id, reparto.aparte);
    const miniatura = await miniaturaDe(src);
    await runTransaction(db, async tx => {
      const snap = await tx.get(ref);
      const snapIndice = await tx.get(refIndice);
      if (!snap.exists()) throw new Error('no-existe');
      const actual = snap.data();
      const indiceAntes = snapIndice.exists() ? (snapIndice.data() as Record<string, unknown>) : null;
      if (yaTieneFotos(actual, indiceAntes)) throw new Error('ya-tiene-foto');
      const partes = await partesResumenTx(tx, db);
      const idsAntes = indiceAntes?.aparte && Array.isArray(indiceAntes.fotos) ? (indiceAntes.fotos as unknown[]).map(String) : [];
      const ultimaAccion: UltimaAccion = { tipo: 'Editado', empleado: perfil.nombre, fecha: ahora.toISOString(), origen: `BRILLO (${equipo}) · compartir` };
      const nuevo = sinFotosAdentro({ ...actual, ultimaAccion }, ids);
      tx.set(ref, nuevo);
      escribirEnResumen(tx, db, partes, alAbrir.id, nuevo);
      escribirIndiceGaleria(tx, db, alAbrir.id, reparto.indice, miniatura, idsAntes, ids);
      tx.set(doc(db, 'auditoria', registro.id), registro);
    });
    huellaDespues(db, alAbrir, { miniatura, fotoId: ids[0] ?? '' });
    return { ok: true, galeria };
  } catch (e) {
    if (e instanceof Error && e.message === 'ya-tiene-foto') return { ok: false, error: 'Esta pieza ya tiene foto (alguien se la acaba de poner). Cierra y vuelve a abrir Compartir.' };
    if (e instanceof Error && e.message === 'no-existe') await quitarFantasmasDelResumen(db, [alAbrir.id]);
    return { ok: false, error: mensajeError(e) };
  }
}

/**
 * Quién tiene apartada (pieza activa) alguna variante de este producto,
 * según `ventanasApartado` de la página. Función pura para poder probarla.
 */
export function apartadoPor(ventanas: Record<string, unknown>[], productoId: string): string[] {
  const nombres = new Set<string>();
  for (const v of ventanas) {
    if (v.estado === 'cerrada') continue;
    const piezas = Array.isArray(v.apartados) ? (v.apartados as Record<string, unknown>[]) : [];
    if (piezas.some(p => p.productoId === productoId && p.estado === 'activa')) {
      nombres.add(String(v.usuarioNombre || 'una clienta'));
    }
  }
  return [...nombres];
}

/**
 * Elimina un producto del catálogo (de la página y de BRILLO) y lo deja en
 * Actividad. No se permite si alguien lo tiene apartado, ni si el producto
 * cambió desde que se abrió (para no borrar algo que no se vio).
 */
export async function eliminarProducto(
  db: Firestore,
  alAbrir: Producto,
  perfil: PerfilUsuario,
  equipo: string
): Promise<string | null> {
  if (sinConexion()) return 'Sin conexión a internet. Para eliminar productos se necesita conexión.';
  try {
    const ventanas = await getDocs(collection(db, 'ventanasApartado'));
    const quienes = apartadoPor(ventanas.docs.map(d => d.data()), alAbrir.id);
    if (quienes.length) {
      return `No se puede eliminar: lo tiene apartado ${quienes.join(', ')}. Primero liquida o cancela ese apartado.`;
    }
  } catch (e) {
    return mensajeError(e);
  }
  const registro = registroActividad(
    perfil,
    'eliminar_producto',
    `Producto eliminado: ${alAbrir.nombre}${alAbrir.codigo ? ` (${alAbrir.codigo})` : ''} · desde BRILLO (${equipo})`,
    equipo
  );
  const ref = doc(db, 'productos', alAbrir.id);
  try {
    await runTransaction(db, async tx => {
      const snap = await tx.get(ref);
      if (!snap.exists()) throw new Error('no-existe');
      if (!mismoProducto(alAbrir, snap.data())) {
        throw new Error('cambio-externo');
      }
      const partes = await partesResumenTx(tx, db);
      tx.delete(ref);
      escribirEnResumen(tx, db, partes, alAbrir.id, null);
      tx.set(doc(db, 'auditoria', registro.id), registro);
    });
    huellaDespues(db, alAbrir, 'quitar');
    return null;
  } catch (e) {
    if (e instanceof Error && e.message === 'no-existe') await quitarFantasmasDelResumen(db, [alAbrir.id]);
    return mensajeError(e);
  }
}
