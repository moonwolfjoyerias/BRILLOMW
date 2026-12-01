// Altas desde la caja (Admin, o Encargado con el permiso "Dar de alta
// artículos y tallas nuevas desde la caja"):
// - una talla/medida que el artículo no tenía, con su existencia;
// - un artículo nuevo con lo mínimo (nombre público, NOEM, código, precio…),
//   que queda "solo en tienda" hasta que le pongan foto y descripción.
import { FirebaseError } from 'firebase/app';
import { doc, runTransaction, type Firestore } from '../datos/firestore';
import type { PerfilUsuario } from '../sesion/perfil';
import { puede } from '../sesion/permisos';
import { conOrigen, nuevoRegistroActividad } from '../pagina/actividad';
import { escribirEnResumen, partesResumenTx } from '../pagina/resumenCatalogo';
import { anotarMovimiento } from '../stock/acciones';
import { borradorVacio, nuevoIdVariante, validarBorrador } from '../pagina/edicion';
import { crearProducto } from '../pagina/guardarProducto';
import { DESCUENTO_SUGERIDO } from '../pagina/opciones';
import type { Material, Producto } from '../pagina/producto';

export const puedeAltaDesdeCaja = (p: Pick<PerfilUsuario, 'rol' | 'permisosBrillo'>) => puede(p, 'altaDesdeCaja');
export const puedeCambiarPrecio = (p: Pick<PerfilUsuario, 'rol' | 'permisosBrillo'>) => puede(p, 'cambiarPrecio');

/** Agrega una talla/medida nueva al artículo con `stock` piezas. Devuelve el id de la variante. */
export async function agregarTalla(
  db: Firestore, producto: Producto, d: { talla: string; color: string; stock: number }, perfil: PerfilUsuario, equipo: string
): Promise<{ ok: true; varianteId: string } | { ok: false; error: string }> {
  if (!puedeAltaDesdeCaja(perfil)) return { ok: false, error: 'No tienes permiso para agregar tallas desde la caja.' };
  const talla = d.talla.trim();
  if (!talla) return { ok: false, error: 'Escribe la talla o medida.' };
  if (!Number.isInteger(d.stock) || d.stock < 1) return { ok: false, error: 'Escribe cuántas piezas hay (1 o más).' };
  const varianteId = nuevoIdVariante();
  try {
    await runTransaction(db, async tx => {
      const ref = doc(db, 'productos', producto.id);
      const s = await tx.get(ref);
      if (!s.exists()) throw new Error('El artículo ya no existe.');
      const actual = s.data();
      const variantes = (Array.isArray(actual.variantes) ? actual.variantes : []) as Record<string, unknown>[];
      const misma = variantes.find(v => String(v.talla ?? '').trim().toLowerCase() === talla.toLowerCase() && String(v.color ?? '').trim() === d.color.trim());
      if (misma) throw new Error(`Ese artículo ya tiene la talla ${talla}. Ingrésala al stock.`);
      const partes = await partesResumenTx(tx, db);
      const nuevas = [...variantes, { id: varianteId, color: d.color.trim(), talla, stock: d.stock, fotoId: null }];
      const ahora = new Date();
      const cambio = { variantes: nuevas, disponible: true, ultimaAccion: { tipo: 'Editado', empleado: perfil.nombre, fecha: ahora.toISOString(), origen: `BRILLO (${equipo})` } };
      tx.update(ref, cambio);
      escribirEnResumen(tx, db, partes, producto.id, { ...actual, ...cambio });
      anotarMovimiento(tx, db, { productoId: producto.id, varianteId, producto: { ...actual, variantes: nuevas }, tipo: 'entrada', cantidad: d.stock, antes: 0, despues: d.stock, nota: `Talla ${talla} nueva, desde la caja`, por: perfil.nombre }, ahora);
      const reg = nuevoRegistroActividad(perfil, 'catalogo', 'agregar_talla', conOrigen(`${producto.nombre}: talla ${talla} nueva con ${d.stock} pieza(s), desde la caja`, equipo), equipo, ahora);
      tx.set(doc(db, 'auditoria', reg.id), reg);
    });
    return { ok: true, varianteId };
  } catch (e) {
    if (e instanceof FirebaseError) return { ok: false, error: e.code === 'permission-denied' ? 'Firebase rechazó el cambio: tu cuenta no puede editar productos.' : 'No se pudo guardar. Revisa la conexión.' };
    return { ok: false, error: e instanceof Error ? e.message : 'No se pudo guardar.' };
  }
}

export interface ArticuloRapido {
  nombre: string; nombreNoem: string; codigo: string; precio: string; descuento: string;
  material: Material | ''; categoria: string; colorOro: string; talla: string; cantidad: string;
}

export const articuloRapidoVacio = (codigo = ''): ArticuloRapido => ({
  nombre: '', nombreNoem: '', codigo, precio: '', descuento: '', material: 'oro-laminado', categoria: '', colorOro: '', talla: '', cantidad: '1'
});

export const descuentoDe = (material: Material | '') => (material ? DESCUENTO_SUGERIDO[material] : 0);

/** Crea el artículo con lo mínimo. Queda "solo en tienda" (sin foto ni descripción). */
export async function crearArticuloRapido(
  db: Firestore, a: ArticuloRapido, catalogo: Producto[], perfil: PerfilUsuario, equipo: string
): Promise<{ ok: true; id: string; varianteId: string } | { ok: false; error: string }> {
  if (!puedeAltaDesdeCaja(perfil)) return { ok: false, error: 'No tienes permiso para dar de alta artículos desde la caja.' };
  if (!a.categoria) return { ok: false, error: 'Elige la categoría.' };
  const b = borradorVacio();
  const varianteId = b.variantes[0].id;
  b.nombre = a.nombre; b.nombreNoem = a.nombreNoem; b.codigo = a.codigo; b.material = a.material;
  b.categoria = a.categoria; b.colorOro = a.colorOro; b.precioEtiqueta = a.precio;
  b.descuento = a.descuento.trim() === '' ? String(descuentoDe(a.material)) : a.descuento;
  b.variantes = [{ id: varianteId, color: '', talla: a.talla.trim(), stock: a.cantidad.trim() || '0', fotoId: null }];
  b.mostrarEnCatalogo = false;
  const v = validarBorrador(b, catalogo);
  if (!v.ok) return { ok: false, error: v.error };
  const r = await crearProducto(db, v.datos, perfil, equipo);
  return r.ok ? { ok: true, id: r.id, varianteId } : r;
}
