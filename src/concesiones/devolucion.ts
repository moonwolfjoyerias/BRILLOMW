// "Regresó piezas" en Concesiones: la e/l devuelve piezas que se llevó en
// concesión, sin pagarlas. Administración y Encargado.
//
// En UNA transacción: la devolución en concesiones/{id} (baja total y saldo
// con la cuenta exacta que revisa la regla), las piezas regresan a su
// existencia (productos + catalogoResumen + movimiento "Devolución de
// concesión") y queda en Actividad. Con "Ya se regresaron al inventario"
// (yaEnInventario) baja la deuda igual pero NO toca existencias: ya se
// regresaron a mano. No entra ni sale dinero: no toca el turno
// ni el corte, y no crea comprasBrillo (no cuenta para Plan MW).
import { FirebaseError } from 'firebase/app';
import { collection, doc, getDoc, getDocs, runTransaction, type Firestore } from '../datos/firestore';
import type { PerfilUsuario } from '../sesion/perfil';
import { conOrigen, nuevoRegistroActividad } from '../pagina/actividad';
import { escribirEnResumen, partesResumenTx } from '../pagina/resumenCatalogo';
import { etiquetaVariante } from '../pagina/producto';
import { anotarMovimiento } from '../stock/acciones';
import { sumarExistencias } from '../venta/cambios';
import { COLECCION_VENTAS, type LineaVendida } from '../venta/registrarVenta';
import { normalizarConcesion } from './acciones';
import {
  COL_CONCESIONES, conDevolucion, factorConcesion, indicesDevueltos, montoConcesion, problemaDevolucion, puedeDevolverConcesion,
  valorDevuelto, variantesDePiezas, type Concesion, type DevolucionConcesion, type PiezaDevuelta
} from './modelo';

const r2 = (n: number) => Math.round(n * 100) / 100;
const dinero = (n: number) => `$${r2(n).toFixed(2)}`;

/** Lo que necesita la ventana "Regresó piezas". */
export interface DatosDevolucion {
  /** Parte del precio que se fue a concesión (1 si la venta fue toda en concesión). */
  factor: number;
  /** Variante de cada pieza (mismo orden que concesion.piezas); null = hay que elegirla. */
  variantes: ({ varianteId: string; variante: string } | null)[];
  /** Variantes de cada producto, para elegir cuando no se sabe. */
  opciones: Record<string, { id: string; etiqueta: string }[]>;
}

export async function prepararDevolucion(db: Firestore, c: Concesion): Promise<DatosDevolucion> {
  const venta = await getDoc(doc(db, COLECCION_VENTAS, c.folioVenta));
  const v = venta.exists() ? venta.data() : null;
  const lineas = (Array.isArray(v?.lineas) ? v!.lineas : []) as LineaVendida[];
  const pagos = (Array.isArray(v?.pagos) ? v!.pagos : []) as { metodo: string; monto: number }[];
  const variantes = variantesDePiezas(c.piezas, lineas);
  const opciones: Record<string, { id: string; etiqueta: string }[]> = {};
  const faltan = new Set(c.piezas.filter((_, i) => !variantes[i]).map(p => p.id).filter(Boolean));
  for (const id of faltan) {
    const s = await getDoc(doc(db, 'productos', id));
    const vs = (s.exists() && Array.isArray(s.data().variantes) ? s.data().variantes : []) as { id: string; color?: string; talla?: string }[];
    opciones[id] = vs.map(x => ({ id: String(x.id), etiqueta: etiquetaVariante({ color: String(x.color ?? ''), talla: String(x.talla ?? '') }) || String(x.id) }));
  }
  return { factor: v ? factorConcesion(c.piezas, montoConcesion(pagos)) : 1, variantes, opciones };
}

export async function devolverPiezasConcesion(db: Firestore, d: {
  concesionId: string;
  elegidas: { indice: number; varianteId: string }[];
  motivo?: string;
  /** Las piezas ya se regresaron al inventario a mano: no se suman existencias. */
  yaEnInventario?: boolean;
  perfil: PerfilUsuario;
  equipo: string;
}): Promise<{ ok: true; monto: number; estado: string } | { ok: false; error: string }> {
  if (!puedeDevolverConcesion(d.perfil.rol)) return { ok: false, error: 'Solo Administración y Encargado registran piezas que regresan.' };
  if (!d.elegidas.length) return { ok: false, error: 'Elige al menos una pieza que regresó.' };
  const yaEnInventario = d.yaEnInventario === true;
  // La variante solo hace falta para sumar existencias.
  if (!yaEnInventario && d.elegidas.some(e => !e.varianteId)) return { ok: false, error: 'Elige la variante de cada pieza que regresó.' };
  try {
    const r = await runTransaction(db, async tx => {
      const conRef = doc(db, COL_CONCESIONES, d.concesionId);
      const con = await tx.get(conRef);
      if (!con.exists()) throw new Error('Esa concesión ya no existe.');
      const c = normalizarConcesion(con.id, con.data());
      const venta = await tx.get(doc(db, COLECCION_VENTAS, c.folioVenta));
      const pagos = (venta.exists() && Array.isArray(venta.data().pagos) ? venta.data().pagos : []) as { metodo: string; monto: number }[];
      const factor = venta.exists() ? factorConcesion(c.piezas, montoConcesion(pagos)) : 1;
      const ya = indicesDevueltos(c);
      const indices = new Set<number>();
      for (const e of d.elegidas) {
        if (!c.piezas[e.indice]) throw new Error('Una de las piezas ya no está en la concesión. Actualiza la lista.');
        if (ya.has(e.indice) || indices.has(e.indice)) throw new Error('Esa pieza ya se había regresado. Actualiza la lista.');
        indices.add(e.indice);
      }
      // Existencias: primero se leen los productos (regla de las transacciones).
      const actuales = new Map<string, Record<string, unknown>[] | undefined>();
      const completos = new Map<string, Record<string, unknown>>();
      for (const id of yaEnInventario ? [] : new Set(d.elegidas.map(e => c.piezas[e.indice].id).filter(Boolean))) {
        const p = await tx.get(doc(db, 'productos', id));
        actuales.set(id, p.exists() && Array.isArray(p.data().variantes) ? (p.data().variantes as Record<string, unknown>[]) : undefined);
        if (p.exists()) completos.set(id, p.data());
      }
      const partesResumen = completos.size ? await partesResumenTx(tx, db) : null;
      const piezas: PiezaDevuelta[] = d.elegidas.map(e => {
        const p = c.piezas[e.indice];
        const vs = actuales.get(p.id);
        const v = vs?.find(x => x.id === e.varianteId);
        if (vs && !v) throw new Error(`La variante elegida de ${p.nombre} ya no existe. Elige otra.`);
        const variante = v ? etiquetaVariante({ color: String(v.color ?? ''), talla: String(v.talla ?? '') }) : '';
        return { indice: e.indice, productoId: p.id, varianteId: e.varianteId, nombre: p.nombre, variante, precio: p.precio, valor: valorDevuelto(p.precio, factor) };
      });
      const monto = r2(piezas.reduce((t, p) => t + p.valor, 0));
      const problema = problemaDevolucion(c, monto, piezas.length);
      if (problema) throw new Error(problema);

      const fecha = new Date().toISOString();
      const motivo = d.motivo?.trim().slice(0, 300) ?? '';
      const dev: DevolucionConcesion = { piezas, monto, por: d.perfil.nombre, fecha, ...(motivo ? { motivo } : {}), ...(yaEnInventario ? { yaEnInventario: true } : {}) };
      const despues = conDevolucion(c, dev);
      tx.update(conRef, { devoluciones: despues.devoluciones, total: despues.total, saldo: despues.saldo, ...(despues.estado !== c.estado ? { estado: despues.estado } : {}) });

      // Ya en inventario: no se leyó ni se toca ningún producto (actuales vacío).
      const sumas = sumarExistencias(actuales, yaEnInventario ? [] : piezas, 1);
      if (!sumas.ok) throw new Error(sumas.error);
      sumas.cambios.forEach((variantes, id) => {
        const cambio = { variantes, disponible: variantes.some(x => (Number(x.stock) || 0) > 0) };
        tx.update(doc(db, 'productos', id), cambio);
        const antes = completos.get(id);
        if (antes) escribirEnResumen(tx, db, partesResumen, id, { ...antes, ...cambio });
      });
      piezas.forEach((p, i) => {
        const prod = completos.get(p.productoId);
        if (!prod) return; // el producto ya no existe: no hay a dónde regresarla
        anotarMovimiento(tx, db, {
          productoId: p.productoId, varianteId: p.varianteId,
          producto: { nombre: prod.nombre, codigo: prod.codigo, variantes: actuales.get(p.productoId) ?? [] },
          tipo: 'devolucion_concesion', cantidad: 1, referencia: c.folioVenta, nota: `Devolución de concesión de ${c.personaNombre}`, por: d.perfil.nombre
        }, new Date(Date.parse(fecha) + i));
      });

      const lista = piezas.map(p => `${p.nombre}${p.variante ? ` ${p.variante}` : ''} ${dinero(p.valor)}`).join(', ');
      const texto = `${c.personaNombre} regresó ${piezas.length} pieza${piezas.length === 1 ? '' : 's'} de la concesión ${c.folioVenta} (${lista}): baja ${dinero(monto)}. `
        + `Total ${dinero(c.total)} → ${dinero(despues.total)}; saldo ${dinero(c.saldo)} → ${dinero(despues.saldo)}${despues.estado !== 'abierta' ? ` (${despues.estado})` : ''}.`
        + `${motivo ? ` Motivo: ${motivo}.` : ''} `
        + (yaEnInventario ? 'Las piezas ya estaban en el inventario (se regresaron a mano): no se sumaron existencias.' : 'Las piezas regresaron al inventario.')
        + ' No entró ni salió dinero.';
      const reg = nuevoRegistroActividad(d.perfil, 'caja', 'devolucion_concesion', conOrigen(texto, d.equipo), d.equipo, new Date());
      tx.set(doc(db, 'auditoria', reg.id), reg);
      return { monto, estado: despues.estado };
    });
    return { ok: true, ...r };
  } catch (e) {
    if (e instanceof FirebaseError) {
      return { ok: false, error: e.code === 'permission-denied' ? 'Firebase rechazó la devolución. Revisa tu permiso (y que las reglas de concesiones ya permitan devoluciones).' : 'No se pudo guardar. Revisa tu conexión.' };
    }
    return { ok: false, error: e instanceof Error ? e.message : 'No se pudo guardar la devolución.' };
  }
}

/** Para Reportes: las concesiones con devoluciones (se filtran por fecha al calcular). */
export async function leerConcesionesConDevoluciones(db: Firestore): Promise<Concesion[]> {
  const s = await getDocs(collection(db, COL_CONCESIONES));
  return s.docs.map(x => normalizarConcesion(x.id, x.data())).filter(c => c.devoluciones?.length);
}
