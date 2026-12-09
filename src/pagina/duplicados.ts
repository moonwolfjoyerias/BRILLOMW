// Productos duplicados (mismo código normalizado: sin prefijo del lector
// "]C1", sin espacios y en mayúsculas). Pasó porque productos dados de alta
// desde el portal no se veían (no estaban en el índice) y se volvieron a
// crear por Excel. Admin elige cuál se queda; el otro se respalda completo y
// se elimina con el flujo normal (eliminarProducto). Nunca se elimina uno que
// tenga ventas o apartados.
import { collection, doc, getDoc, getDocs, query, runTransaction, setDoc, where, type Firestore } from '../datos/firestore';
import type { PerfilUsuario } from '../sesion/perfil';
import { COL_MOVIMIENTOS_STOCK, idMovimiento, nuevoMovimiento } from '../stock/modelo';
import { conOrigen, nuevoRegistroActividad } from './actividad';
import { limpiarCodigo, quitarPrefijoAim, tienePrefijoAim } from './codigoProducto';
import { eliminarProducto } from './guardarProducto';
import { NOMBRE_MATERIAL, etiquetaVariante, marcaAlta, normalizarProducto, type Material, type Producto } from './producto';
import { escribirEnResumen, partesResumenTx } from './resumenCatalogo';

export const COL_RESPALDOS = 'brilloRespaldosProductos';

/** Clave para comparar códigos: sin prefijo del lector, sin espacios y en mayúsculas. */
export const claveCodigo = (c: string) => quitarPrefijoAim(c ?? '').replace(/\s+/g, '').toUpperCase();

/** Cuál se propone conservar: el que tiene fotos y, entre ellos, el más antiguo. */
export function propuestoQueda(ps: Producto[]): Producto {
  return [...ps].sort((a, b) => Number(fichaDuplicado(b).fotos) - Number(fichaDuplicado(a).fotos) || marcaAlta(a) - marcaAlta(b))[0];
}

/** Grupos de 2 o más productos con el mismo código principal (los vacíos no cuentan). */
export function gruposDuplicados<P extends { id: string; codigo: string }>(productos: P[]): { clave: string; productos: P[] }[] {
  const porClave = new Map<string, P[]>();
  for (const p of productos) {
    const k = claveCodigo(p.codigo);
    if (!k) continue;
    porClave.set(k, [...(porClave.get(k) ?? []), p]);
  }
  return [...porClave].filter(([, ps]) => ps.length > 1).map(([clave, ps]) => ({ clave, productos: ps })).sort((a, b) => a.clave.localeCompare(b.clave));
}

export interface UsoProducto { ventas: number; apartados: number; movimientos: number; /** Quién lo dio de alta (si su última acción fue el alta) o su última acción. */ alta?: string }

/** ¿Se puede eliminar? null = sí; si no, por qué (conviene quedarse con ese). */
export function motivoNoEliminar(nombre: string, uso: UsoProducto): string | null {
  if (uso.ventas > 0 || uso.apartados > 0) {
    const que = [uso.ventas ? `${uso.ventas} venta${uso.ventas === 1 ? '' : 's'}` : '', uso.apartados ? `${uso.apartados} apartado${uso.apartados === 1 ? '' : 's'}` : ''].filter(Boolean).join(' y ');
    return `No se elimina "${nombre}": tiene ${que}. Conviene quedarse con ese.`;
  }
  return null;
}

// Los apartados se leen una sola vez para todo el modal (un minuto).
let apartadosLeidos: { cuando: number; promesa: Promise<{ docs: { data: () => Record<string, unknown> }[] }> } | null = null;
const leerApartados = (db: Firestore) => {
  if (!apartadosLeidos || Date.now() - apartadosLeidos.cuando > 60_000) apartadosLeidos = { cuando: Date.now(), promesa: getDocs(collection(db, 'ventanasApartado')) as unknown as Promise<{ docs: { data: () => Record<string, unknown> }[] }> };
  return apartadosLeidos.promesa;
};

/** Ventas (por sus movimientos de stock), apartados y movimientos de un producto. */
export async function usoDeProducto(db: Firestore, productoId: string, frescos = false): Promise<UsoProducto> {
  if (frescos) apartadosLeidos = null;
  const [movs, ventanas, crudo] = await Promise.all([
    getDocs(query(collection(db, COL_MOVIMIENTOS_STOCK), where('productoId', '==', productoId))),
    leerApartados(db),
    getDoc(doc(db, 'productos', productoId))
  ]);
  const ua = (crudo.exists() ? crudo.data().ultimaAccion : null) as { tipo?: string; empleado?: string; origen?: string } | null;
  const alta = ua?.empleado ? (ua.tipo === 'Agregado' ? `Alta: ${[ua.empleado, ua.origen].filter(Boolean).join(' · ')}` : `${ua.tipo ?? 'Última acción'}: ${ua.empleado}`) : undefined;
  const ventas = movs.docs.filter(d => d.data().tipo === 'venta').length;
  const apartados = ventanas.docs.filter(d => {
    const piezas = Array.isArray(d.data().apartados) ? (d.data().apartados as Record<string, unknown>[]) : [];
    return piezas.some(p => p.productoId === productoId && p.estado !== 'cancelada');
  }).length;
  return { ventas, apartados, movimientos: movs.size, ...(alta ? { alta } : {}) };
}

/** Lo que se ve de cada producto en el modal. */
export function fichaDuplicado(p: Producto) {
  return {
    codigo: p.codigo,
    conPrefijo: tienePrefijoAim(p.codigo),
    nombre: p.nombre,
    material: NOMBRE_MATERIAL[p.material as Material] ?? String(p.material ?? ''),
    categoria: p.categoria,
    precio: p.precioEtiqueta,
    variantes: p.variantes.map(v => ({ id: v.id, etiqueta: etiquetaVariante(v), stock: v.stock })),
    fotos: p.galeria.some(f => f.src) || (Array.isArray(p.fotosIds) && p.fotosIds.length > 0),
    // Sin fechaAlta, la del id ('prod-' + milisegundos), como la página.
    fechaAlta: marcaAlta(p) ? new Date(marcaAlta(p)).toISOString() : ''
  };
}

export interface Resolucion {
  quedaId: string;
  saleId: string;
  /** Existencia final por variante del que se queda (id de variante → piezas). */
  existencia: Record<string, number>;
  /** Guardar el código del que se queda sin el prefijo del lector. */
  limpiarCodigo: boolean;
}

/**
 * Resuelve un grupo: revisa que el que sale no tenga ventas ni apartados,
 * guarda su respaldo completo, ajusta el que se queda (existencia y código,
 * con movimiento de stock y Actividad) y elimina el otro con eliminarProducto.
 */
export async function resolverDuplicado(db: Firestore, r: Resolucion, perfil: PerfilUsuario, equipo: string): Promise<string | null> {
  if (r.quedaId === r.saleId) return 'Elige productos distintos.';
  const [sq, ss] = await Promise.all([getDoc(doc(db, 'productos', r.quedaId)), getDoc(doc(db, 'productos', r.saleId))]);
  if (!sq.exists()) return 'El producto que se queda ya no existe. Vuelve a revisar el índice.';
  if (!ss.exists()) return 'El producto que se iba a eliminar ya no existe. Vuelve a revisar el índice.';
  const sale = normalizarProducto(r.saleId, ss.data());
  // Justo antes de eliminar: lo más reciente (no lo que se leyó al abrir el modal).
  const uso = await usoDeProducto(db, r.saleId, true);
  const no = motivoNoEliminar(sale.nombre, uso);
  if (no) return no;

  const ahora = new Date();
  // 1) Respaldo completo (producto y sus fotos) antes de tocar nada.
  // (producto y fotos en documentos aparte: juntos podrían pasar de 1 MB).
  const idRespaldo = `${r.saleId}__${ahora.getTime()}`;
  try {
    const fotos = await getDoc(doc(db, 'productosFotos', r.saleId)).catch(() => null);
    const base = { productoId: r.saleId, motivo: `Duplicado de ${r.quedaId} (código ${claveCodigo(sale.codigo)})`, por: perfil.nombre, fecha: ahora.toISOString() };
    if (fotos?.exists()) await setDoc(doc(db, COL_RESPALDOS, `${idRespaldo}__fotos`), { ...base, fotos: JSON.stringify(fotos.data()) });
    await setDoc(doc(db, COL_RESPALDOS, idRespaldo), { ...base, producto: JSON.stringify(ss.data()), conFotos: !!fotos?.exists() });
  } catch (e) {
    return `No se pudo guardar el respaldo, así que no se eliminó nada: ${String((e as Error)?.message ?? e)}`;
  }

  // 2) El que se queda: existencia final y código limpio (si se pidió).
  try {
    await runTransaction(db, async tx => {
      const ref = doc(db, 'productos', r.quedaId);
      const s = await tx.get(ref);
      if (!s.exists()) throw new Error('El producto que se queda ya no existe.');
      const partes = await partesResumenTx(tx, db);
      const datos = s.data() as Record<string, unknown>;
      const p = normalizarProducto(r.quedaId, datos);
      const cambios: string[] = [];
      const variantes = (Array.isArray(datos.variantes) ? (datos.variantes as Record<string, unknown>[]) : []).map(v => {
        const id = String(v.id);
        const antes = Number(v.stock) || 0;
        const despues = r.existencia[id];
        if (despues === undefined || despues === antes) return v;
        const etiqueta = etiquetaVariante({ color: String(v.color ?? ''), talla: String(v.talla ?? '') });
        cambios.push(`${etiqueta}: ${antes} → ${despues}`);
        tx.set(doc(db, COL_MOVIMIENTOS_STOCK, idMovimiento(ahora, `${r.quedaId}_${id}`)), nuevoMovimiento({
          productoId: r.quedaId, varianteId: id, producto: p.nombre, variante: etiqueta === 'Única' ? '' : etiqueta, codigo: p.codigo,
          tipo: 'ajuste', cantidad: despues - antes, antes, despues, motivo: 'Duplicado resuelto', nota: `Se juntó con ${sale.nombre} (${sale.codigo})`, por: perfil.nombre, fecha: ahora.toISOString()
        }));
        return { ...v, stock: despues };
      });
      const codigo = r.limpiarCodigo && tienePrefijoAim(p.codigo) ? limpiarCodigo(p.codigo) : p.codigo;
      if (codigo !== p.codigo) cambios.push(`código ${p.codigo} → ${codigo}`);
      if (!cambios.length) return;
      const nuevo = {
        ...datos, variantes, codigo,
        disponible: variantes.some(v => (Number((v as Record<string, unknown>).stock) || 0) > 0),
        ultimaAccion: { tipo: 'Editado', empleado: perfil.nombre, fecha: ahora.toISOString(), origen: `BRILLO (${equipo}) · duplicados` }
      };
      tx.set(ref, nuevo);
      escribirEnResumen(tx, db, partes, r.quedaId, nuevo);
      const reg = nuevoRegistroActividad(perfil, 'catalogo', 'resolver_duplicado', conOrigen(`Duplicado resuelto: se queda ${p.nombre} (${codigo}); ${cambios.join(', ')}`, equipo), equipo, ahora);
      tx.set(doc(db, 'auditoria', reg.id), reg);
    });
  } catch (e) {
    return `No se pudo ajustar el producto que se queda: ${String((e as Error)?.message ?? e)}`;
  }

  // 3) El otro se elimina con el flujo normal (revisa apartados, deja Actividad y lo quita del índice).
  const err = await eliminarProducto(db, sale, perfil, equipo);
  return err ? `Se ajustó el que se queda, pero no se pudo eliminar el duplicado: ${err}` : null;
}
