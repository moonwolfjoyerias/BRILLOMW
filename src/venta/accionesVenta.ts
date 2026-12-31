// Lo que se hace sobre ventas ya cobradas y sobre los cambios físicos
// abiertos. Cada acción es UNA transacción con su registro en Actividad.
import { anotarMovTarjeta, devolverTarjetasTx, leerTarjetasTx, usoDeTarjetas } from '../tarjetas/acciones';
import { codigoBonito, COL_TARJETAS } from '../tarjetas/modelo';
import { avisarCompra } from '../compras/avisoCompra';
import { escribirEnResumen, partesResumenTx } from '../pagina/resumenCatalogo';
import { anotarMovimiento } from '../stock/acciones';
import { FirebaseError } from 'firebase/app';
import { collection, doc, getDoc, onSnapshot, query, runTransaction, where, type Firestore } from '../datos/firestore';
import { useEffect, useState } from 'react';
import type { PerfilUsuario } from '../sesion/perfil';
import { conOrigen, nuevoRegistroActividad } from '../pagina/actividad';
import { COLECCION_TURNOS } from '../caja/turno';
import { COL_COMPRAS, idCompraVenta } from '../compras/modelo';
import { COL_CAMBIOS, COL_SALDO_MOVIMIENTOS, COL_SALDOS, piezasPorRegresar, piezasYaRegresadas, sumarExistencias, type CambioFisico, type PiezaCambio } from './cambios';
import { COL_GARANTIAS, type Garantia } from './garantias';
import { COL_PROMOCIONES, COL_USOS_PROMOCION } from '../promociones/modelo';
import { COL_TICKETS_PERSONA, idIndicePersona, type ResumenTicket } from './historial';
import { COLECCION_REFERENCIAS, COLECCION_VENTAS, type VentaRegistrada } from './registrarVenta';
import type { ClienteVenta } from './carrito';
import { prepararCancelacionComisionesVenta } from './comisionesVenta';

class ErrorAccion extends Error {}
const r2 = (n: number) => Math.round(n * 100) / 100;

async function ejecutar(db: Firestore, fn: Parameters<typeof runTransaction>[1]): Promise<string | null> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return 'Sin conexión a internet. Para guardar se necesita conexión.';
  try {
    await runTransaction(db, fn);
    return null;
  } catch (e) {
    if (e instanceof ErrorAccion) return e.message;
    if (e instanceof FirebaseError && e.code === 'permission-denied') return 'Firebase rechazó el guardado. Tu cuenta no tiene permiso para esta acción.';
    if (e instanceof FirebaseError && (e.code === 'unavailable' || e.code === 'failed-precondition')) return 'Sin conexión a internet. Para guardar se necesita conexión.';
    return 'No se pudo guardar. No se cambió nada; inténtalo de nuevo.';
  }
}

// ------------------------------------------------------------ cambios físicos abiertos

/** Cambios físicos que siguen abiertos (esperando que se cierre la venta), en vivo. */
export function useCambiosAbiertos(db: Firestore): CambioFisico[] | null {
  const [lista, setLista] = useState<CambioFisico[] | null>(null);
  useEffect(
    () =>
      onSnapshot(
        query(collection(db, COL_CAMBIOS), where('estado', '==', 'abierto')),
        s => setLista(s.docs.map(d => ({ ...(d.data() as CambioFisico), id: d.id })).sort((a, b) => b.actualizadoEn.localeCompare(a.actualizadoEn))),
        () => setLista([])
      ),
    [db]
  );
  return lista;
}

/** Saldo a favor guardado de una e/l (en vivo); null mientras carga. */
export function useSaldoAFavor(db: Firestore, personaId: string | null): number | null {
  const [saldo, setSaldo] = useState<number | null>(null);
  useEffect(() => {
    if (!personaId) {
      setSaldo(0);
      return;
    }
    setSaldo(null);
    return onSnapshot(doc(db, COL_SALDOS, personaId), s => setSaldo(Number(s.exists() ? s.data().saldo : 0) || 0), () => setSaldo(0));
  }, [db, personaId]);
  return saldo;
}

/** Crea o actualiza el cambio abierto de una e/l (solo mientras siga abierto). Devuelve su id. */
export async function guardarCambio(
  db: Firestore,
  d: { id: string | null; cliente: ClienteVenta; piezas: PiezaCambio[] },
  perfil: PerfilUsuario,
  equipo: string
): Promise<{ error: string | null; id: string }> {
  const ref = d.id ? doc(db, COL_CAMBIOS, d.id) : doc(collection(db, COL_CAMBIOS));
  const error = await ejecutar(db, async tx => {
    if (!d.cliente.personaId || d.cliente.tipo === 'publico') throw new ErrorAccion('El cambio físico es solo para emprendedoras y líderes.');
    if (!d.piezas.length) throw new ErrorAccion('Agrega al menos una pieza.');
    const ahora = new Date().toISOString();
    const actual = d.id ? await tx.get(ref) : null;
    if (actual && (!actual.exists() || actual.data().estado !== 'abierto')) throw new ErrorAccion('Ese cambio físico ya se cerró con una venta.');
    const base = actual?.exists() ? (actual.data() as CambioFisico) : null;
    const cambio: Omit<CambioFisico, 'id'> = {
      personaId: d.cliente.personaId,
      cliente: d.cliente,
      piezas: d.piezas,
      estado: 'abierto',
      creadoPor: base?.creadoPor ?? { uid: perfil.uid, nombre: perfil.nombre },
      creadoEn: base?.creadoEn ?? ahora,
      actualizadoEn: ahora
    };
    tx.set(ref, cambio);
    const valor = r2(d.piezas.reduce((s, p) => s + p.valor, 0));
    const reg = nuevoRegistroActividad(perfil, 'caja', base ? 'actualizar_cambio_fisico' : 'abrir_cambio_fisico', conOrigen(`Cambio físico de ${d.cliente.nombre}: ${d.piezas.length} pieza(s), $${valor.toFixed(2)} a favor`, equipo), equipo);
    tx.set(doc(db, 'auditoria', reg.id), reg);
  });
  return { error, id: ref.id };
}

/** Descarta un cambio abierto (por ejemplo, se registró por error). Las piezas no tocan el inventario. */
export function descartarCambio(db: Firestore, cambio: CambioFisico, perfil: PerfilUsuario, equipo: string): Promise<string | null> {
  return ejecutar(db, async tx => {
    const ref = doc(db, COL_CAMBIOS, cambio.id);
    const s = await tx.get(ref);
    if (!s.exists() || s.data().estado !== 'abierto') throw new ErrorAccion('Ese cambio físico ya se cerró con una venta.');
    tx.delete(ref);
    const reg = nuevoRegistroActividad(perfil, 'caja', 'descartar_cambio_fisico', conOrigen(`Cambio físico de ${cambio.cliente.nombre} descartado`, equipo), equipo);
    tx.set(doc(db, 'auditoria', reg.id), reg);
  });
}

// ------------------------------------------------------------ ventas cobradas

/** Lee una venta por folio (para el historial, reimprimir o cancelar). */
export async function leerVenta(db: Firestore, folio: string): Promise<VentaRegistrada | null> {
  const s = await getDoc(doc(db, COLECCION_VENTAS, folio.trim()));
  return s.exists() ? (s.data() as VentaRegistrada) : null;
}

/** "Regresar al inventario": las piezas del cambio físico vuelven a la venta. */
/**
 * Regresa al inventario piezas del cambio físico de una venta. Con `claves`
 * solo esas (las que se eligieron); sin ellas, todas las que falten. La venta
 * queda "regresada" cuando ya no falta ninguna.
 */
export function regresarAlInventario(db: Firestore, folio: string, perfil: PerfilUsuario, equipo: string, claves?: string[]): Promise<string | null> {
  return ejecutar(db, async tx => {
    const ref = doc(db, COLECCION_VENTAS, folio);
    const s = await tx.get(ref);
    if (!s.exists()) throw new ErrorAccion('Esa venta no existe.');
    const v = s.data() as VentaRegistrada;
    if (v.estado !== 'completada') throw new ErrorAccion('Esa venta está cancelada.');
    if (!v.cambioFisico) throw new ErrorAccion('Esa venta no tiene cambio físico.');
    const faltan = piezasPorRegresar(v.cambioFisico);
    const piezas = claves ? faltan.filter(p => claves.includes(p.clave)) : faltan;
    if (!faltan.length) throw new ErrorAccion('Esas piezas ya se regresaron al inventario.');
    if (!piezas.length) throw new ErrorAccion('Esas piezas ya se habían regresado. Actualiza la lista.');
    const actuales = new Map<string, Record<string, unknown>[] | undefined>();
    const completos = new Map<string, Record<string, unknown>>();
    for (const id of new Set(piezas.map(p => p.productoId!))) {
      const p = await tx.get(doc(db, 'productos', id));
      actuales.set(id, p.exists() && Array.isArray(p.data().variantes) ? (p.data().variantes as Record<string, unknown>[]) : undefined);
      if (p.exists()) completos.set(id, p.data());
    }
    const partesResumen = completos.size ? await partesResumenTx(tx, db) : null;
    const r = sumarExistencias(actuales, piezas, 1);
    if (!r.ok) throw new ErrorAccion(r.error);
    r.cambios.forEach((variantes, id) => {
      const cambio = { variantes, disponible: variantes.some(x => (Number(x.stock) || 0) > 0) };
      tx.update(doc(db, 'productos', id), cambio);
      const antes = completos.get(id);
      if (antes) escribirEnResumen(tx, db, partesResumen, id, { ...antes, ...cambio });
    });
    const ahora = new Date().toISOString();
    for (const p of piezas) {
      anotarMovimiento(tx, db, { productoId: p.productoId!, varianteId: p.varianteId!, producto: { nombre: p.nombre, codigo: p.codigo, variantes: actuales.get(p.productoId!) ?? [] }, tipo: 'regreso_cambio', cantidad: 1, referencia: folio, nota: `Cambio físico de ${v.cliente.nombre}`, por: perfil.nombre }, new Date(ahora));
    }
    const regresadas = [...piezasYaRegresadas(v.cambioFisico).map(p => p.clave), ...piezas.map(p => p.clave)];
    const completo = regresadas.length >= piezasPorRegresar(v.cambioFisico).length + piezasYaRegresadas(v.cambioFisico).length;
    tx.update(ref, { cambioFisico: { ...v.cambioFisico, regresadas, regresado: completo ? { por: perfil.nombre, en: ahora } : null } });
    const reg = nuevoRegistroActividad(perfil, 'catalogo', 'regresar_inventario_cambio', conOrigen(`${piezas.length} pieza(s) del cambio físico de ${v.cliente.nombre} (ticket ${folio}) regresaron al inventario`, equipo), equipo);
    tx.set(doc(db, 'auditoria', reg.id), reg);
  });
}

export const puedeCancelarVentas = (rol: PerfilUsuario['rol']) => rol === 'admin';

/**
 * Cancelar una venta cobrada por error. Solo Administración, el mismo día y
 * con la caja todavía abierta (después se corrige con un cambio). Deshace
 * todo lo que hizo la venta: existencias, compra para el Plan MW,
 * referencias de pago, saldo a favor, cambio físico (vuelve a quedar
 * abierto) y garantías. La venta no se borra: queda como cancelada.
 */
export async function cancelarVenta(db: Firestore, folio: string, motivo: string, hoy: string, perfil: PerfilUsuario, equipo: string): Promise<string | null> {
  let compraDe: { personaId: string; fecha: string } | null = null;
  const err = await ejecutar(db, async tx => {
    if (!puedeCancelarVentas(perfil.rol)) throw new ErrorAccion('Solo Administración cancela ventas.');
    if (!motivo.trim()) throw new ErrorAccion('Escribe el motivo de la cancelación.');
    const ref = doc(db, COLECCION_VENTAS, folio);
    const s = await tx.get(ref);
    if (!s.exists()) throw new ErrorAccion('Esa venta no existe.');
    const v = s.data() as VentaRegistrada;
    if (v.estado !== 'completada') throw new ErrorAccion('Esa venta ya estaba cancelada.');
    if (v.apartados?.length) throw new ErrorAccion('Este ticket liquidó piezas de un apartado (ya pasaron a liquidadas, a su pedido y a Plan MW), así que no se puede cancelar ni cambiar desde aquí. Si hubo un error, avisa a Administración para corregir el apartado.');
    if (v.fechaDia !== hoy) throw new ErrorAccion('Solo se cancelan ventas del día. Para una venta anterior, haz un cambio físico.');
    // Caja en línea (pedido pagado por transferencia): no tiene turno ni corte;
    // al cancelarla, el pedido queda cancelado también.
    const enLinea = (v.caja as string) === 'en_linea';
    if (!enLinea) {
      const turno = await tx.get(doc(db, COLECCION_TURNOS, v.turnoId));
      if (!turno.exists() || turno.data().estado !== 'abierta') throw new ErrorAccion('La caja de esa venta ya se cerró; no se puede cancelar.');
    }
    const comisiones = await prepararCancelacionComisionesVenta(tx, db, v, perfil, motivo, equipo, new Date().toISOString());
    const pedidoId = (v as unknown as { pedidoId?: string }).pedidoId;
    const pedidoRef = enLinea && pedidoId ? doc(db, 'pedidosPagados', pedidoId) : null;
    const pedidoSnap = pedidoRef ? await tx.get(pedidoRef) : null;
    const usoTarj = usoDeTarjetas(v.pagos);
    const saldosTarj = await leerTarjetasTx(tx, db, [...usoTarj.keys()]);
    // Tarjetas de regalo vendidas en este ticket: se desactivan, si no se han usado.
    const vendidasTarj: { c: string; monto: number }[] = [];
    for (const c of v.tarjetasVendidas ?? []) {
      const t = await tx.get(doc(db, COL_TARJETAS, c));
      if (!t.exists()) continue;
      const d = t.data();
      if (Math.round((Number(d.saldo) || 0) * 100) < Math.round((Number(d.saldoInicial) || 0) * 100)) {
        throw new ErrorAccion(`La tarjeta de regalo ${codigoBonito(c)} ya se usó (le quedan $${(Number(d.saldo) || 0).toFixed(2)} de $${(Number(d.saldoInicial) || 0).toFixed(2)}); no se puede cancelar este ticket.`);
      }
      vendidasTarj.push({ c, monto: Number(d.saldo) || 0 });
    }

    // Existencias: lo vendido regresa; si las piezas del cambio ya se habían
    // regresado al inventario, salen otra vez (el cambio vuelve a quedar abierto).
    const vendidas = v.lineas.filter(l => !l.esServicio && l.productoId && l.varianteId);
    const delCambio = v.cambioFisico ? piezasYaRegresadas(v.cambioFisico) : [];
    const actuales = new Map<string, Record<string, unknown>[] | undefined>();
    const completos = new Map<string, Record<string, unknown>>();
    for (const id of new Set([...vendidas.map(l => l.productoId!), ...delCambio.map(p => p.productoId!)])) {
      const p = await tx.get(doc(db, 'productos', id));
      actuales.set(id, p.exists() && Array.isArray(p.data().variantes) ? (p.data().variantes as Record<string, unknown>[]) : undefined);
      if (p.exists()) completos.set(id, p.data());
    }
    const partesResumen = completos.size ? await partesResumenTx(tx, db) : null;
    const personaId = v.cliente.tipo !== 'publico' ? v.cliente.personaId : null;
    compraDe = personaId ? { personaId, fecha: v.fechaLocal } : null;
    const saldoRef = personaId ? doc(db, COL_SALDOS, personaId) : null;
    const saldoSnap = saldoRef && v.saldoAFavor ? await tx.get(saldoRef) : null;
    const folios = [...new Set(v.lineas.filter(l => l.garantia).map(l => l.garantia!.folio))];
    const garantias = new Map<string, Garantia | null>();
    for (const f of folios) {
      const g = await tx.get(doc(db, COL_GARANTIAS, f));
      garantias.set(f, g.exists() ? (g.data() as Garantia) : null);
    }
    const indiceRef = personaId ? doc(db, COL_TICKETS_PERSONA, idIndicePersona(personaId, v.fechaDia)) : null;
    const indiceSnap = indiceRef ? await tx.get(indiceRef) : null;
    // Promociones usadas en la venta: se les regresa el uso.
    const promosUsadas: { id: string; usos: number; unUso: boolean }[] = [];
    for (const a of v.promociones ?? []) {
      const sp = await tx.get(doc(db, COL_PROMOCIONES, a.id));
      if (sp.exists()) promosUsadas.push({ id: a.id, usos: Number(sp.data().usos) || 0, unUso: !!sp.data().unUsoPorPersona });
    }

    for (const pu of promosUsadas) {
      tx.update(doc(db, COL_PROMOCIONES, pu.id), { usos: Math.max(0, pu.usos - 1) });
      if (pu.unUso && personaId) tx.delete(doc(db, COL_USOS_PROMOCION, `${pu.id}__${personaId}`));
    }

    // 1) Existencias.
    const devueltas = vendidas.flatMap(l => Array.from({ length: l.cantidad }, () => ({ productoId: l.productoId, varianteId: l.varianteId })));
    const r1 = sumarExistencias(actuales, devueltas, 1);
    if (!r1.ok) throw new ErrorAccion(r1.error);
    let cambios = r1.cambios;
    if (delCambio.length) {
      const r2x = sumarExistencias(new Map([...actuales, ...cambios]), delCambio, -1);
      if (!r2x.ok) throw new ErrorAccion('Las piezas del cambio físico ya se vendieron otra vez; no se puede cancelar esta venta.');
      cambios = new Map([...cambios, ...r2x.cambios]);
    }
    cambios.forEach((variantes, id) => {
      const cambio = { variantes, disponible: variantes.some(x => (Number(x.stock) || 0) > 0) };
      tx.update(doc(db, 'productos', id), cambio);
      const antes = completos.get(id);
      if (antes) escribirEnResumen(tx, db, partesResumen, id, { ...antes, ...cambio });
    });
    {
      const cuando = new Date();
      for (const l of vendidas) {
        anotarMovimiento(tx, db, { productoId: l.productoId!, varianteId: l.varianteId!, producto: { nombre: l.nombre, codigo: l.codigo, variantes: actuales.get(l.productoId!) ?? [] }, tipo: 'cancelacion_venta', cantidad: l.cantidad, referencia: folio, por: perfil.nombre }, cuando);
      }
      for (const p of delCambio) {
        anotarMovimiento(tx, db, { productoId: p.productoId!, varianteId: p.varianteId!, producto: { nombre: p.nombre, codigo: p.codigo, variantes: actuales.get(p.productoId!) ?? [] }, tipo: 'ajuste', cantidad: -1, referencia: folio, motivo: 'Venta cancelada: la pieza del cambio físico vuelve a quedar en el cambio', por: perfil.nombre }, cuando);
      }
    }

    // 2) Saldo a favor: regresa lo usado y se quita lo que se le guardó.
    if (saldoRef && v.saldoAFavor) {
      const antes = Number(saldoSnap?.exists() ? saldoSnap.data().saldo : 0) || 0;
      const despues = r2(antes + v.saldoAFavor.usado - v.saldoAFavor.guardado);
      if (despues < 0) throw new ErrorAccion(v.depositoSaldo ? `Ya usó el saldo que depositó en este ticket (hoy tiene $${antes.toFixed(2)} y el depósito fue de $${v.depositoSaldo.toFixed(2)}); no se puede cancelar.` : 'Ya usó el saldo a favor que le dejó esta venta; no se puede cancelar.');
      tx.set(saldoRef, { saldo: despues, actualizadoEn: new Date().toISOString() }, { merge: true });
      tx.set(doc(db, COL_SALDO_MOVIMIENTOS, `${folio}__cancelacion`), { personaId, tipo: 'cancelacion', monto: r2(v.saldoAFavor.usado - v.saldoAFavor.guardado), folio, fecha: new Date().toISOString(), por: perfil.nombre });
    }

    // 3) Cambio físico: vuelve a quedar abierto para cerrarlo con otra venta.
    if (v.cambioFisico) tx.update(doc(db, COL_CAMBIOS, v.cambioFisico.id), { estado: 'abierto', folioVenta: null, actualizadoEn: new Date().toISOString() });

    // 4) Garantías: se quita el cambio que hizo esta venta.
    for (const f of folios) {
      const g = garantias.get(f);
      if (!g) continue;
      const resto = g.cambios.filter(c => c.folioVenta !== folio);
      if (!resto.length) tx.delete(doc(db, COL_GARANTIAS, f));
      else tx.set(doc(db, COL_GARANTIAS, f), { ...g, cambios: resto, estado: resto.length >= 2 ? 'terminada' : 'abierta' });
    }

    // 5) Deja de contar para el Plan MW y libera las referencias de pago.
    tx.delete(doc(db, COL_COMPRAS, idCompraVenta(folio)));
    v.pagos.filter(p => p.referencia).forEach(p => tx.delete(doc(db, COLECCION_REFERENCIAS, `${p.metodo}_${p.referencia}`)));

    // 6) Historial de la persona y la venta misma.
    if (indiceRef && indiceSnap?.exists()) {
      const tickets = (indiceSnap.data().tickets as ResumenTicket[]).map(t => (t.folio === folio ? { ...t, estado: 'cancelada' as const } : t));
      tx.update(indiceRef, { tickets });
    }
    const ahora = new Date().toISOString();
    comisiones.guardar();
    tx.update(ref, { estado: 'cancelada', cancelada: { por: perfil.nombre, en: ahora, motivo: motivo.trim() }, comisionesVenta: comisiones.comisiones });
    devolverTarjetasTx(tx, db, usoTarj, saldosTarj, folio, perfil.nombre, ahora);
    for (const { c, monto } of vendidasTarj) {
      tx.update(doc(db, COL_TARJETAS, c), { activa: false, saldo: 0, actualizadoEn: ahora });
      anotarMovTarjeta(tx, db, { codigo: c, tipo: 'ajuste', monto: -monto, folio, nota: `Ticket ${folio} cancelado: la tarjeta se desactivó`, fecha: ahora, por: perfil.nombre }, `cancelacion__${folio}`);
    }
    if (pedidoRef && pedidoSnap?.exists()) {
      const hist = (pedidoSnap.data().historial as unknown[]) ?? [];
      tx.update(pedidoRef, { estado: 'cancelado', actualizadoEn: ahora, historial: [...hist, { estado: 'cancelado', por: perfil.nombre, rol: perfil.rol, en: ahora, nota: `Venta ${folio} cancelada: ${motivo.trim()}` }] });
    }
    const reg = nuevoRegistroActividad(perfil, 'caja', 'cancelar_venta', conOrigen(`Venta ${folio} de ${v.cliente.nombre} ($${v.totales.total.toFixed(2)}) cancelada — ${motivo.trim()}`, equipo), equipo);
    tx.set(doc(db, 'auditoria', reg.id), reg);
  });
  const c = compraDe as { personaId: string; fecha: string } | null;
  if (!err && c) avisarCompra(c.personaId, c.fecha);
  return err;
}
