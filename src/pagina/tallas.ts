// Tallas de anillos (ver codigoTalla.ts y juntarTallas.ts):
// - agregarTalla: Admin da de alta una talla que no existía (existencia 0),
//   al escanear un código con talla que el anillo no tiene.
// - juntarTallas: junta en un solo producto los anillos separados por talla,
//   con respaldo de los que se van y movimientos de existencia (el total no
//   cambia). Las ventas, apartados y pedidos viejos no se tocan.
import { collection, doc, getDoc, getDocs, runTransaction, setDoc, type Firestore } from '../datos/firestore';
import type { PerfilUsuario } from '../sesion/perfil';
import { COL_MOVIMIENTOS_STOCK, idMovimiento, nuevoMovimiento } from '../stock/modelo';
import { conOrigen, nuevoRegistroActividad } from './actividad';
import { leerCodigoTalla, mismaTalla, normalTalla, variantesConTalla } from './codigoTalla';
import { COL_RESPALDOS, fotosDeProducto, pasarFotos } from './duplicados';
import { nuevoIdVariante } from './edicion';
import { miniaturaDe } from './galeriaAparte';
import { apartadoPor, huellaDespues } from './guardarProducto';
import { cambiosQueda, planJuntar, type GrupoTallas } from './juntarTallas';
import { aplicarCodigosTalla, type CodigoPorPasar } from './codigosTallaVariante';
import { etiquetaVariante, normalizarProducto, type Producto } from './producto';
import { escribirEnResumen, partesResumenTx } from './resumenCatalogo';

export const NOTA_JUNTAR = 'Juntar tallas';
const texto = (e: unknown) => String((e as Error)?.message ?? e);

/**
 * Agrega la talla al anillo con existencia 0 y el código completo en la
 * variante. Solo Administración. Regresa el id de la variante nueva o un error.
 */
export async function agregarTalla(db: Firestore, productoId: string, codigo: string, perfil: PerfilUsuario, equipo: string): Promise<{ varianteId: string } | { error: string }> {
  if (perfil.rol !== 'admin') return { error: 'Solo Administración puede agregar tallas.' };
  const t = leerCodigoTalla(codigo);
  if (!t) return { error: 'Ese código no trae talla.' };
  const ahora = new Date();
  const varianteId = nuevoIdVariante();
  try {
    await runTransaction(db, async tx => {
      const ref = doc(db, 'productos', productoId);
      const s = await tx.get(ref);
      if (!s.exists()) throw new Error('Ese anillo ya no existe.');
      const datos = s.data() as Record<string, unknown>;
      const partes = await partesResumenTx(tx, db);
      const p = normalizarProducto(productoId, datos);
      // Producto de una sola talla cuya variante no la dice: se la pone (la del código del producto).
      const actuales = variantesConTalla(p);
      if (actuales.some(v => mismaTalla(v.talla, t.talla))) throw new Error(`Ese anillo ya tiene la talla ${t.talla}.`);
      const crudas = Array.isArray(datos.variantes) ? (datos.variantes as Record<string, unknown>[]) : [];
      const variantes = [
        ...crudas.map((v, i) => (actuales[i] && actuales[i].talla !== String(v.talla ?? '') ? { ...v, talla: actuales[i].talla, ...(actuales[i].codigo ? { codigo: actuales[i].codigo } : {}) } : v)),
        { id: varianteId, color: '', talla: normalTalla(t.talla), stock: 0, fotoId: null, codigo: t.codigo }
      ];
      const nuevo = { ...datos, variantes, ultimaAccion: { tipo: 'Editado', empleado: perfil.nombre, fecha: ahora.toISOString(), origen: `BRILLO (${equipo}) · talla nueva` } };
      tx.set(ref, nuevo);
      escribirEnResumen(tx, db, partes, productoId, nuevo);
      const reg = nuevoRegistroActividad(perfil, 'catalogo', 'agregar_talla', conOrigen(`Talla ${t.talla} agregada (existencia 0) a ${p.nombre} (${t.codigo})`, equipo), equipo, ahora);
      tx.set(doc(db, 'auditoria', reg.id), reg);
    });
    return { varianteId };
  } catch (e) {
    const m = texto(e);
    return { error: /permission/i.test(m) ? 'Firebase no dejó guardar (sin permiso).' : m };
  }
}

/**
 * Junta el grupo en el producto `quedaId`. null = listo; si no, por qué (y no se cambió nada,
 * salvo el respaldo).
 */
export async function juntarTallas(db: Firestore, grupo: GrupoTallas, quedaId: string, perfil: PerfilUsuario, equipo: string): Promise<string | null> {
  if (perfil.rol !== 'admin') return 'Solo Administración puede juntar tallas.';
  const ids = grupo.productos.map(p => p.id);
  const salenIds = ids.filter(id => id !== quedaId);
  if (!salenIds.length || !ids.includes(quedaId)) return 'Elige qué producto se queda.';

  // 1) Nadie debe tener apartada (activa) una pieza de los que se van.
  try {
    const ventanas = await getDocs(collection(db, 'ventanasApartado'));
    const lista = ventanas.docs.map(d => d.data() as Record<string, unknown>);
    for (const p of grupo.productos) {
      if (p.id === quedaId) continue;
      const quienes = apartadoPor(lista, p.id);
      if (quienes.length) return `No se juntó nada: ${p.nombre} (${p.codigo}) lo tiene apartado ${quienes.join(', ')}. Elige ese como el que se queda, o liquida o cancela el apartado primero.`;
    }
  } catch (e) {
    return `No se pudieron revisar los apartados, así que no se juntó nada: ${texto(e)}`;
  }

  // 2) Respaldo completo de los que se van (producto y fotos), antes de tocar nada.
  const ahora = new Date();
  const fecha = ahora.toISOString();
  const frescos = new Map<string, Record<string, unknown>>();
  try {
    for (const id of ids) {
      const s = await getDoc(doc(db, 'productos', id));
      if (!s.exists()) return 'Uno de los productos ya no existe. Vuelve a revisar el índice.';
      frescos.set(id, s.data() as Record<string, unknown>);
    }
    for (const id of salenIds) {
      const fotos = await getDoc(doc(db, 'productosFotos', id)).catch(() => null);
      const base = { productoId: id, motivo: `Juntar tallas en ${quedaId} (código ${grupo.base})`, por: perfil.nombre, fecha };
      const idRespaldo = `${id}__${ahora.getTime()}`;
      if (fotos?.exists()) await setDoc(doc(db, COL_RESPALDOS, `${idRespaldo}__fotos`), { ...base, fotos: JSON.stringify(fotos.data()) });
      await setDoc(doc(db, COL_RESPALDOS, idRespaldo), { ...base, producto: JSON.stringify(frescos.get(id)), conFotos: !!fotos?.exists() });
    }
  } catch (e) {
    return `No se pudo guardar el respaldo, así que no se juntó nada: ${texto(e)}`;
  }

  // 3) Fotos: si el que se queda no tiene y otro sí, pasan antes de juntar.
  const planAntes = planJuntar({ base: grupo.base, productos: ids.map(id => normalizarProducto(id, frescos.get(id)!)) }, quedaId, nuevoIdVariante);
  if (planAntes.fotosPasanDe) {
    try {
      const de = planAntes.fotosPasanDe;
      const galeria = await fotosDeProducto(db, de.id, frescos.get(de.id)!);
      if (galeria.length) {
        const mini = await getDoc(doc(db, 'productosMiniaturas', de.id)).catch(() => null);
        const src = mini?.exists() && typeof mini.data().src === 'string' ? String(mini.data().src) : '';
        await pasarFotos(db, quedaId, galeria, src || await miniaturaDe(galeria[0].src), perfil, equipo,
          (nombre, codigo) => `Fotos al juntar tallas: ${nombre} (${codigo}) recibe ${galeria.length} foto${galeria.length === 1 ? '' : 's'} de ${de.nombre} (${de.id})`, ahora);
      }
    } catch (e) {
      return `No se pudieron pasar las fotos al que se queda, así que no se juntó nada: ${texto(e)}`;
    }
  }

  // 4) Todo junto en una transacción: el que se queda, los que se van (se eliminan), movimientos y Actividad.
  let salenFinal: Producto[] = [];
  try {
    await runTransaction(db, async tx => {
      const refs = ids.map(id => doc(db, 'productos', id));
      const snaps = [];
      for (const r of refs) snaps.push(await tx.get(r));
      if (snaps.some(s => !s.exists())) throw new Error('Uno de los productos ya no existe. Vuelve a revisar el índice.');
      const partes = await partesResumenTx(tx, db);
      const productos = snaps.map((s, i) => normalizarProducto(ids[i], s.data() as Record<string, unknown>));
      const plan = planJuntar({ base: grupo.base, productos }, quedaId, nuevoIdVariante);
      const datosQueda = snaps[ids.indexOf(quedaId)].data() as Record<string, unknown>;
      const cambios = cambiosQueda(plan);
      const nuevo = { ...datosQueda, ...cambios, ultimaAccion: { tipo: 'Editado', empleado: perfil.nombre, fecha, origen: `BRILLO (${equipo}) · juntar tallas` } };
      tx.set(refs[ids.indexOf(quedaId)], nuevo);
      escribirEnResumen(tx, db, partes, quedaId, nuevo);

      // Movimientos: sale de cada producto que se va y entra a su talla en el que se queda.
      let k = 0;
      const mov = (p: Producto, varianteId: string, etiqueta: string, codigo: string, antes: number, despues: number, nota: string) => {
        tx.set(doc(db, COL_MOVIMIENTOS_STOCK, idMovimiento(ahora, `${p.id}_${varianteId}_${k++}`)), nuevoMovimiento({
          productoId: p.id, varianteId, producto: p.nombre, variante: etiqueta === 'Única' ? '' : etiqueta, codigo,
          tipo: 'ajuste', cantidad: despues - antes, antes, despues, motivo: NOTA_JUNTAR, nota: `${NOTA_JUNTAR}: ${nota}`, por: perfil.nombre, fecha
        }));
      };
      const queda = plan.queda;
      for (const t of plan.tallas) {
        const llega = t.de.filter(d => d.productoId !== quedaId).reduce((s, d) => s + d.stock, 0);
        if (llega <= 0) continue;
        const etiqueta = etiquetaVariante(t.variante);
        const antes = t.variante.stock - llega;
        for (const d of t.de) {
          if (d.productoId === quedaId || d.stock <= 0) continue;
          const p = productos.find(x => x.id === d.productoId)!;
          mov(p, d.varianteId, etiqueta, p.codigo, d.stock, 0, `pasa a ${queda.nombre} (${plan.base})`);
        }
        mov({ ...queda, nombre: plan.nombre }, t.variante.id, etiqueta, plan.base, antes, t.variante.stock, `llega de ${plan.salen.map(p => p.codigo).join(', ')}`);
      }
      plan.salen.forEach(p => {
        tx.delete(doc(db, 'productos', p.id));
        escribirEnResumen(tx, db, partes, p.id, null);
      });
      salenFinal = plan.salen;
      const desc = `Tallas juntas: ${plan.nombre} (${plan.base}) queda con ${plan.tallas.length} talla${plan.tallas.length === 1 ? '' : 's'} (${plan.tallas.map(t => `${etiquetaVariante(t.variante)}: ${t.variante.stock}`).join(', ')}); se eliminan ${plan.salen.map(p => `${p.nombre} (${p.codigo})`).join(', ')}. Existencia total ${plan.total}.`;
      const reg = nuevoRegistroActividad(perfil, 'catalogo', 'juntar_tallas', conOrigen(desc, equipo), equipo, ahora);
      tx.set(doc(db, 'auditoria', reg.id), reg);
    });
  } catch (e) {
    return `No se juntó nada: ${texto(e)}`;
  }
  salenFinal.forEach(p => huellaDespues(db, p, 'quitar'));
  return null;
}

/**
 * "Pasar códigos de talla a su variante" (solo Admin): escribe lo que mostró
 * la vista previa (planCodigosTalla), producto por producto. Solo cambia el
 * código de la variante y quita ese código de los extra; la existencia,
 * precios y lo demás se quedan como están (se releen dentro de la transacción).
 */
export async function pasarCodigosTalla(db: Firestore, pasar: CodigoPorPasar[], perfil: PerfilUsuario, equipo: string): Promise<{ pasados: number; productos: number } | { error: string }> {
  if (perfil.rol !== 'admin') return { error: 'Solo Administración puede pasar los códigos.' };
  const porProducto = new Map<string, CodigoPorPasar[]>();
  pasar.forEach(c => porProducto.set(c.productoId, [...(porProducto.get(c.productoId) ?? []), c]));
  let pasados = 0;
  let productos = 0;
  const ahora = new Date();
  try {
    for (const [productoId, cs] of porProducto) {
      // La transacción regresa cuántos pasó (si Firestore la reintenta, se cuenta una vez).
      const n = await runTransaction(db, async tx => {
        const ref = doc(db, 'productos', productoId);
        const s = await tx.get(ref);
        if (!s.exists()) return 0;
        const datos = s.data() as Record<string, unknown>;
        const partes = await partesResumenTx(tx, db);
        const crudas = Array.isArray(datos.variantes) ? (datos.variantes as Record<string, unknown>[]) : [];
        const extra = Array.isArray(datos.codigosExtra) ? (datos.codigosExtra as unknown[]).map(String) : [];
        const r = aplicarCodigosTalla(crudas, extra, cs);
        if (!r.pasados) return 0;
        const nuevo = { ...datos, variantes: r.variantes, codigosExtra: r.codigosExtra, ultimaAccion: { tipo: 'Editado', empleado: perfil.nombre, fecha: ahora.toISOString(), origen: `BRILLO (${equipo}) · códigos de talla a su variante` } };
        tx.set(ref, nuevo);
        escribirEnResumen(tx, db, partes, productoId, nuevo);
        const nombre = String(datos.nombre ?? productoId);
        const reg = nuevoRegistroActividad(perfil, 'catalogo', 'codigos_talla_variante', conOrigen(`${nombre}: ${r.pasados} código(s) de talla pasados a su variante (${cs.map(c => c.codigo).join(', ')})`, equipo), equipo, ahora);
        tx.set(doc(db, 'auditoria', reg.id), reg);
        return r.pasados;
      });
      if (n) { pasados += n; productos++; }
    }
    return { pasados, productos };
  } catch (e) {
    const m = texto(e);
    return { error: `${pasados ? `Se pasaron ${pasados} código(s) y luego falló: ` : ''}${/permission/i.test(m) ? 'Firebase no dejó guardar (sin permiso).' : m}` };
  }
}
