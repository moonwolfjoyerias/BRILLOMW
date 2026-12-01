// Editar un ticket ya cobrado (solo Administración): cliente, formas de
// pago, piezas y comentarios. En una sola transacción ajusta todo lo que la
// venta tocó: existencias (con su Historial de Stock), la compra del Plan MW,
// el historial de tickets de la e/l (la anterior y la nueva), las
// referencias de pago y la Actividad (quién cambió qué y por qué).
// El folio no cambia. Las ventas con cambio físico, saldo a favor,
// garantías, promociones o que vienen de un pedido en línea solo permiten
// cambiar los comentarios (lo demás se corrige cancelando y cobrando de nuevo).
import { FirebaseError } from 'firebase/app';
import { doc, runTransaction, type Firestore } from '../datos/firestore';
import type { PerfilUsuario } from '../sesion/perfil';
import { conOrigen, nuevoRegistroActividad } from '../pagina/actividad';
import { escribirEnResumen, partesResumenTx } from '../pagina/resumenCatalogo';
import { anotarMovimiento } from '../stock/acciones';
import { avisarCompra } from '../compras/avisoCompra';
import { COL_COMPRAS, compraDeVenta, idCompraVenta, type CompraVenta } from '../compras/modelo';
import { calcularTotales, llevaReferencia, nombreMetodo, normalizarReferencia, type ClienteVenta, type LineaCarrito, type PagoRegistrado } from './carrito';
import { COL_TICKETS_PERSONA, idIndicePersona, resumenTicket, type ResumenTicket } from './historial';
import { COLECCION_REFERENCIAS, COLECCION_VENTAS, lineasVendidas, type LineaVendida, type VentaRegistrada } from './registrarVenta';

export const puedeEditarVentas = (rol: PerfilUsuario['rol']) => rol === 'admin';

/** Por qué solo se pueden cambiar los comentarios (null = se puede editar todo). */
export function soloComentarios(v: VentaRegistrada): string | null {
  if (v.estado !== 'completada') return 'La venta está cancelada.';
  if (v.origen !== 'pos') return 'Viene de un pedido en línea.';
  if (v.cambioFisico) return 'Tiene un cambio físico.';
  if (v.saldoAFavor || v.excedenteASaldo) return 'Usó o dejó saldo a favor.';
  if (v.lineas.some(l => l.garantia)) return 'Tiene un cambio por garantía.';
  if (v.promociones?.length) return 'Tiene promociones aplicadas.';
  if (v.pagos.some(p => p.metodo === 'cambio_fisico' || p.metodo === 'saldo_favor')) return 'Se pagó con cambio físico o saldo a favor.';
  return null;
}

/** Las piezas del ticket como renglones de carrito (para recalcular precios si cambia la clienta). */
export function carritoDesdeVenta(v: VentaRegistrada, descuentoActual: (productoId: string) => number | undefined): LineaCarrito[] {
  return v.lineas.map((l, i) => ({
    clave: l.productoId && l.varianteId ? `${l.productoId}|${l.varianteId}` : `servicio-${i}`,
    productoId: l.productoId,
    varianteId: l.varianteId,
    descripcion: l.descripcion,
    nombre: l.nombre,
    categoria: l.categoria,
    colorOro: l.colorOro,
    variante: l.variante,
    codigo: l.codigo,
    material: l.material,
    cantidad: l.cantidad,
    precioEtiqueta: l.precioEtiqueta,
    // El % de mayoreo que se usó; si se vendió a público, el del producto (por si ahora es e/l).
    descuentoMayoreo: l.descuentoAplicado || (l.productoId ? descuentoActual(l.productoId) : undefined) || 0,
    esServicio: l.esServicio,
    ...(l.tipoServicio ? { tipoServicio: l.tipoServicio } : {}),
    disponible: null,
    ...(l.noComisionable ? { noComisionable: true } : {}),
    ...(l.descuentoManual ? { descuentoManual: l.descuentoManual } : {})
  }));
}

/** Piezas que regresan (+) o salen (−) del inventario por la edición, por producto|variante. */
export function diferenciaPiezas(antes: LineaVendida[], despues: LineaVendida[]): Map<string, number> {
  const d = new Map<string, number>();
  const sumar = (ls: LineaVendida[], signo: number) => ls.forEach(l => {
    if (l.esServicio || !l.productoId || !l.varianteId) return;
    const k = `${l.productoId}|${l.varianteId}`;
    d.set(k, (d.get(k) ?? 0) + signo * l.cantidad);
  });
  sumar(antes, 1);
  sumar(despues, -1);
  [...d].forEach(([k, n]) => { if (!n) d.delete(k); });
  return d;
}

const clavePago = (p: PagoRegistrado) => `${p.metodo}_${p.referencia}`;
const textoPagos = (ps: PagoRegistrado[]) => ps.map(p => `${nombreMetodo(p.metodo)} $${p.monto.toFixed(2)}${p.referencia ? ` (${p.referencia})` : ''}`).join(' + ') || 'sin pagos';
const textoPiezas = (ls: LineaVendida[]) => ls.map(l => `${l.cantidad}× ${l.nombre}${l.variante ? ` ${l.variante}` : ''}`).join(', ') || 'sin piezas';

/** Lista legible de lo que cambió (para la Actividad y el ticket). */
export function describirEdicion(v: VentaRegistrada, n: Pick<VentaRegistrada, 'cliente' | 'lineas' | 'pagos' | 'totales' | 'comentarios'>): string[] {
  const c: string[] = [];
  if ((v.cliente.personaId ?? v.cliente.nombre) !== (n.cliente.personaId ?? n.cliente.nombre) || v.cliente.tipo !== n.cliente.tipo) c.push(`Cliente: ${v.cliente.nombre} → ${n.cliente.nombre}`);
  if (textoPiezas(v.lineas) !== textoPiezas(n.lineas)) c.push(`Piezas: ${textoPiezas(v.lineas)} → ${textoPiezas(n.lineas)}`);
  if (Math.round(v.totales.total * 100) !== Math.round(n.totales.total * 100)) c.push(`Total: $${v.totales.total.toFixed(2)} → $${n.totales.total.toFixed(2)}`);
  if (textoPagos(v.pagos) !== textoPagos(n.pagos)) c.push(`Forma de pago: ${textoPagos(v.pagos)} → ${textoPagos(n.pagos)}`);
  if ((v.comentarios ?? '') !== (n.comentarios ?? '')) c.push(`Comentarios: "${v.comentarios ?? ''}" → "${n.comentarios ?? ''}"`);
  return c;
}

export interface Edicion {
  cliente: ClienteVenta;
  carrito: LineaCarrito[];
  pagos: PagoRegistrado[];
  comentarios: string;
  motivo: string;
}

class ErrorEdicion extends Error {}

export async function editarVenta(db: Firestore, folio: string, e: Edicion, perfil: PerfilUsuario, equipo: string): Promise<{ ok: true; venta: VentaRegistrada } | { ok: false; error: string }> {
  if (!puedeEditarVentas(perfil.rol)) return { ok: false, error: 'Solo Administración puede editar un ticket.' };
  if (!e.motivo.trim()) return { ok: false, error: 'Escribe por qué se edita el ticket.' };
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return { ok: false, error: 'Sin conexión a internet. Para guardar se necesita conexión.' };
  const pagos = e.pagos
    .map(p => ({ metodo: p.metodo, monto: Math.round(Number(p.monto) * 100) / 100, referencia: llevaReferencia(p.metodo) ? normalizarReferencia(p.referencia ?? '') || null : null }))
    .filter(p => p.monto > 0);
  let personas: string[] = [];
  let fecha = '';
  try {
    const venta = await runTransaction(db, async tx => {
      const ref = doc(db, COLECCION_VENTAS, folio);
      const s = await tx.get(ref);
      if (!s.exists()) throw new ErrorEdicion('Esa venta no existe.');
      const v = s.data() as VentaRegistrada;
      if (v.estado !== 'completada') throw new ErrorEdicion('La venta está cancelada; ya no se puede editar.');
      const comentarios = e.comentarios.trim().slice(0, 300);
      const bloqueo = soloComentarios(v);

      const lineas = bloqueo ? v.lineas : lineasVendidas(e.carrito, e.cliente);
      const totales = bloqueo ? v.totales : calcularTotales(e.carrito, e.cliente);
      const cliente = bloqueo ? v.cliente : e.cliente;
      const pagosFinal = bloqueo ? v.pagos : pagos;
      const mismosPagos = textoPagos(pagosFinal) === textoPagos(v.pagos);
      const nueva: VentaRegistrada = {
        ...v, cliente, lineas, totales, pagos: pagosFinal,
        recibido: mismosPagos ? v.recibido : Math.round(pagosFinal.reduce((t, p) => t + p.monto, 0) * 100) / 100,
        cambio: mismosPagos ? v.cambio : 0,
        comentarios
      };
      const cambios = describirEdicion(v, nueva);
      if (!cambios.length) throw new ErrorEdicion('No cambiaste nada.');

      if (!bloqueo) {
        if (!lineas.length) throw new ErrorEdicion('El ticket necesita al menos una pieza. Para quitarlo todo, cancela la venta.');
        if (cliente.tipo !== 'publico' && !cliente.personaId && !cliente.sinAlta) throw new ErrorEdicion('Elige a la emprendedora o líder.');
        const suma = Math.round(pagosFinal.reduce((t, p) => t + p.monto, 0) * 100);
        if (suma !== Math.round(totales.total * 100)) throw new ErrorEdicion(`Los pagos ($${(suma / 100).toFixed(2)}) no cuadran con el total ($${totales.total.toFixed(2)}).`);
        const sinRef = pagosFinal.find(p => llevaReferencia(p.metodo) && !p.referencia);
        if (sinRef) throw new ErrorEdicion(`Falta la referencia del pago con ${nombreMetodo(sinRef.metodo)}.`);
      }

      // 1) Lecturas.
      const dif = diferenciaPiezas(v.lineas, lineas);
      const ids = [...new Set([...dif.keys()].map(k => k.split('|')[0]))];
      const actuales = new Map<string, Record<string, unknown> | undefined>();
      for (const id of ids) {
        const p = await tx.get(doc(db, 'productos', id));
        actuales.set(id, p.exists() ? p.data() : undefined);
      }
      const partesResumen = ids.length ? await partesResumenTx(tx, db) : null;
      const viejas = new Set(v.pagos.filter(p => p.referencia).map(clavePago));
      const nuevasRefs = pagosFinal.filter(p => p.referencia && !viejas.has(clavePago(p)));
      for (const p of nuevasRefs) {
        const r = await tx.get(doc(db, COLECCION_REFERENCIAS, clavePago(p)));
        if (r.exists()) throw new ErrorEdicion(`La referencia ${p.referencia} ya se registró antes (folio ${String(r.data().folio ?? '?')}).`);
      }
      const personaAntes = v.cliente.tipo !== 'publico' ? v.cliente.personaId : null;
      const personaDespues = cliente.tipo !== 'publico' ? cliente.personaId : null;
      const refIndice = (pid: string) => doc(db, COL_TICKETS_PERSONA, idIndicePersona(pid, v.fechaDia));
      const indices = new Map<string, ResumenTicket[]>();
      for (const pid of new Set([personaAntes, personaDespues].filter(Boolean) as string[])) {
        const si = await tx.get(refIndice(pid));
        indices.set(pid, si.exists() ? ((si.data().tickets as ResumenTicket[]) ?? []) : []);
      }

      // 2) Existencias: lo que se quitó regresa; lo que se agregó sale.
      const nuevas = new Map<string, Record<string, unknown>[]>();
      const movs: { productoId: string; varianteId: string; antes: number; despues: number }[] = [];
      for (const [k, n] of dif) {
        const [pid, vid] = k.split('|');
        const prod = actuales.get(pid);
        if (!prod) continue; // ya no existe: no hay a dónde regresarla
        const vs = nuevas.get(pid) ?? ((prod.variantes as Record<string, unknown>[] | undefined) ?? []).map(x => ({ ...x }));
        const va = vs.find(x => x.id === vid);
        if (!va) continue;
        const antes = Number(va.stock) || 0;
        const despues = antes + n;
        if (despues < 0) throw new ErrorEdicion(`No hay existencia suficiente de ${String(prod.nombre ?? 'una pieza')} (quedan ${antes}).`);
        va.stock = despues;
        nuevas.set(pid, vs);
        movs.push({ productoId: pid, varianteId: vid, antes, despues });
      }
      nuevas.forEach((variantes, id) => {
        const cambio = { variantes, disponible: variantes.some(x => (Number(x.stock) || 0) > 0) };
        tx.update(doc(db, 'productos', id), cambio);
        const antes = actuales.get(id);
        if (antes) escribirEnResumen(tx, db, partesResumen, id, { ...antes, ...cambio });
      });
      const ahora = new Date();
      for (const m of movs) {
        anotarMovimiento(tx, db, { productoId: m.productoId, varianteId: m.varianteId, producto: actuales.get(m.productoId) ?? null, tipo: 'ajuste', cantidad: m.despues - m.antes, antes: m.antes, despues: m.despues, referencia: folio, motivo: `Ticket ${folio} editado`, por: perfil.nombre }, ahora);
      }

      // 3) La venta (mismo folio) con el registro de la edición.
      const edicion = { por: perfil.nombre, rol: perfil.rol, en: ahora.toISOString(), motivo: e.motivo.trim().slice(0, 300), cambios };
      const ediciones = [...(((v as unknown as { ediciones?: unknown[] }).ediciones) ?? []), edicion];
      tx.update(ref, { cliente, lineas, totales, pagos: pagosFinal, recibido: nueva.recibido, cambio: nueva.cambio, comentarios, ediciones });

      // 4) Plan MW: la compra se rehace con lo nuevo (o se quita si ya es público).
      const compra = compraDeVenta(nueva);
      if (compra) {
        const c: CompraVenta = {
          tipo: 'venta', folio, personaId: cliente.personaId!, personaNombre: cliente.nombre, ...compra,
          estado: 'confirmada', fechaCuenta: v.fechaLocal, origen: 'brillo', por: perfil.nombre, porRol: perfil.rol, en: ahora.toISOString()
        };
        tx.set(doc(db, COL_COMPRAS, idCompraVenta(folio)), c);
      } else if (personaAntes) {
        tx.delete(doc(db, COL_COMPRAS, idCompraVenta(folio)));
      }

      // 5) Referencias de pago: se liberan las que ya no están y se apartan las nuevas.
      const quedan = new Set(pagosFinal.filter(p => p.referencia).map(clavePago));
      v.pagos.filter(p => p.referencia && !quedan.has(clavePago(p))).forEach(p => tx.delete(doc(db, COLECCION_REFERENCIAS, clavePago(p))));
      for (const p of nuevasRefs) tx.set(doc(db, COLECCION_REFERENCIAS, clavePago(p)), { metodo: p.metodo, referencia: p.referencia, monto: p.monto, folio, fechaDia: v.fechaDia, fecha: ahora.toISOString() });

      // 6) Historial de tickets de la e/l (sale de la anterior, entra en la nueva).
      for (const [pid, tickets] of indices) {
        const sin = tickets.filter(t => t.folio !== folio);
        const lista = pid === personaDespues ? [...sin, resumenTicket(nueva)] : sin;
        tx.set(refIndice(pid), { personaId: pid, mes: v.fechaDia.slice(0, 7), tickets: lista });
      }

      const reg = nuevoRegistroActividad(perfil, 'caja', 'editar_venta', conOrigen(`Ticket ${folio} editado — ${e.motivo.trim()}. ${cambios.join('. ')}`, equipo), equipo, ahora);
      tx.set(doc(db, 'auditoria', reg.id), reg);
      personas = [...indices.keys()];
      fecha = v.fechaLocal;
      return { ...nueva, ediciones } as VentaRegistrada;
    });
    personas.forEach(pid => avisarCompra(pid, fecha));
    return { ok: true, venta };
  } catch (err) {
    if (err instanceof ErrorEdicion) return { ok: false, error: err.message };
    if (err instanceof FirebaseError && err.code === 'permission-denied') return { ok: false, error: 'Firebase rechazó el cambio. Tu cuenta no tiene permiso para editar tickets.' };
    return { ok: false, error: 'No se pudo guardar. No se cambió nada; inténtalo de nuevo.' };
  }
}
