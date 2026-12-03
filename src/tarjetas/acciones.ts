// Crear, recargar, ajustar y desactivar tarjetas de regalo (solo Administración).
// El uso en la caja lo hace registrarVenta (en la misma transacción que la venta)
// y la devolución, cancelar/anular el ticket.
import { useEffect, useState } from 'react';
import { collection, doc, getDocs, onSnapshot, query, runTransaction, where, type Firestore, type Transaction } from '../datos/firestore';
import type { PerfilUsuario } from '../sesion/perfil';
import { conOrigen, nuevoRegistroActividad } from '../pagina/actividad';
import { COL_MOV_TARJETAS, COL_TARJETAS, normalizarTarjeta, nuevoCodigo, type MovimientoTarjeta, type TarjetaRegalo } from './modelo';

const r2 = (n: number) => Math.round(n * 100) / 100;
class ErrorTarjeta extends Error {}

export function useTarjetas(db: Firestore): TarjetaRegalo[] | null {
  const [t, setT] = useState<TarjetaRegalo[] | null>(null);
  useEffect(() => onSnapshot(collection(db, COL_TARJETAS), s => setT(s.docs.map(d => normalizarTarjeta(d.id, d.data())).sort((a, b) => b.creadaEn.localeCompare(a.creadaEn))), () => setT([])), [db]);
  return t;
}

export async function leerMovimientosTarjeta(db: Firestore, codigo: string): Promise<MovimientoTarjeta[]> {
  const s = await getDocs(query(collection(db, COL_MOV_TARJETAS), where('codigo', '==', codigo)));
  return s.docs.map(d => ({ id: d.id, ...(d.data() as Omit<MovimientoTarjeta, 'id'>) })).sort((a, b) => b.fecha.localeCompare(a.fecha));
}

/** Movimiento de una tarjeta (dentro de una transacción). */
export function anotarMovTarjeta(tx: Transaction, db: Firestore, m: Omit<MovimientoTarjeta, 'id'>, sufijo: string) {
  tx.set(doc(db, COL_MOV_TARJETAS, `${m.codigo}__${sufijo}`), m);
}

async function ejecutar(db: Firestore, perfil: PerfilUsuario, fn: (tx: Transaction, ahora: string) => Promise<string>, equipo: string): Promise<string | null> {
  if (perfil.rol !== 'admin') return 'Solo Administración maneja las tarjetas de regalo.';
  try {
    await runTransaction(db, async tx => {
      const ahora = new Date().toISOString();
      const texto = await fn(tx, ahora);
      const reg = nuevoRegistroActividad(perfil, 'caja', 'tarjeta_regalo', conOrigen(texto, equipo), equipo, new Date());
      tx.set(doc(db, 'auditoria', reg.id), reg);
    });
    return null;
  } catch (e) {
    if (e instanceof ErrorTarjeta) return e.message;
    return 'No se pudo guardar. Revisa la conexión.';
  }
}

export async function crearTarjeta(db: Firestore, d: { para: string; monto: number; venceEl: string | null; personaId: string | null }, perfil: PerfilUsuario, equipo: string): Promise<{ codigo: string } | { error: string }> {
  const monto = r2(Number(d.monto) || 0);
  if (!d.para.trim()) return { error: 'Escribe para quién es la tarjeta.' };
  if (monto <= 0) return { error: 'Escribe el crédito de la tarjeta.' };
  let codigo = '';
  const err = await ejecutar(db, perfil, async (tx, ahora) => {
    // Un código que no exista todavía.
    for (let i = 0; i < 5 && !codigo; i++) {
      const c = nuevoCodigo();
      if (!(await tx.get(doc(db, COL_TARJETAS, c))).exists()) codigo = c;
    }
    if (!codigo) throw new ErrorTarjeta('No se pudo generar el código. Inténtalo otra vez.');
    const t: Omit<TarjetaRegalo, 'codigo'> = {
      para: d.para.trim().slice(0, 60), personaId: d.personaId, saldoInicial: monto, saldo: monto,
      venceEl: d.venceEl || null, activa: true, creadaEn: ahora, creadaPor: perfil.nombre, actualizadoEn: ahora
    };
    tx.set(doc(db, COL_TARJETAS, codigo), t);
    anotarMovTarjeta(tx, db, { codigo, tipo: 'carga', monto, folio: null, nota: 'Tarjeta creada', fecha: ahora, por: perfil.nombre }, `carga__${Date.now()}`);
    return `Tarjeta de regalo ${codigo} creada para ${t.para} por $${monto}`;
  }, equipo);
  return err ? { error: err } : { codigo };
}

/** Recargar (monto > 0) o quitar crédito (monto < 0), con nota. */
export function ajustarTarjeta(db: Firestore, codigo: string, monto: number, nota: string, perfil: PerfilUsuario, equipo: string): Promise<string | null> {
  return ejecutar(db, perfil, async (tx, ahora) => {
    const m = r2(Number(monto) || 0);
    if (!m) throw new ErrorTarjeta('Escribe cuánto se recarga o se quita.');
    const ref = doc(db, COL_TARJETAS, codigo);
    const s = await tx.get(ref);
    if (!s.exists()) throw new ErrorTarjeta('Esa tarjeta ya no existe.');
    const t = normalizarTarjeta(codigo, s.data());
    const saldo = r2(t.saldo + m);
    if (saldo < 0) throw new ErrorTarjeta(`La tarjeta solo tiene $${t.saldo.toFixed(2)}.`);
    tx.update(ref, { saldo, ...(m > 0 ? { saldoInicial: r2(t.saldoInicial + m) } : {}), actualizadoEn: ahora });
    anotarMovTarjeta(tx, db, { codigo, tipo: m > 0 ? 'carga' : 'ajuste', monto: Math.abs(m), folio: null, nota: nota.trim() || (m > 0 ? 'Recarga' : 'Se quitó crédito'), fecha: ahora, por: perfil.nombre }, `aj__${Date.now()}`);
    return `Tarjeta ${codigo}: ${m > 0 ? 'recarga' : 'se quitaron'} $${Math.abs(m)} (saldo $${saldo})`;
  }, equipo);
}

/** Cambiar para quién es, vencimiento o activarla/desactivarla. */
export function editarTarjeta(db: Firestore, codigo: string, c: { para: string; venceEl: string | null; activa: boolean }, perfil: PerfilUsuario, equipo: string): Promise<string | null> {
  return ejecutar(db, perfil, async (tx, ahora) => {
    const ref = doc(db, COL_TARJETAS, codigo);
    const s = await tx.get(ref);
    if (!s.exists()) throw new ErrorTarjeta('Esa tarjeta ya no existe.');
    if (!c.para.trim()) throw new ErrorTarjeta('Escribe para quién es la tarjeta.');
    tx.update(ref, { para: c.para.trim().slice(0, 60), venceEl: c.venceEl || null, activa: c.activa, actualizadoEn: ahora });
    return `Tarjeta ${codigo} editada: para ${c.para.trim()}, ${c.venceEl ? `vence ${c.venceEl}` : 'sin vencimiento'}, ${c.activa ? 'activa' : 'desactivada'}`;
  }, equipo);
}

/** Lo que se pagó con cada tarjeta en una venta. */
export function usoDeTarjetas(pagos: { metodo: string; monto: number; tarjetaRegalo?: string }[]): Map<string, number> {
  const m = new Map<string, number>();
  pagos.filter(p => p.metodo === 'tarjeta_regalo' && p.tarjetaRegalo).forEach(p => m.set(p.tarjetaRegalo!, r2((m.get(p.tarjetaRegalo!) ?? 0) + p.monto)));
  return m;
}

/** Lecturas (antes de escribir): el saldo actual de las tarjetas de una venta. */
export async function leerTarjetasTx(tx: Transaction, db: Firestore, codigos: string[]): Promise<Map<string, number | null>> {
  const m = new Map<string, number | null>();
  for (const c of codigos) {
    const s = await tx.get(doc(db, COL_TARJETAS, c));
    m.set(c, s.exists() ? Number(s.data().saldo) || 0 : null);
  }
  return m;
}

/** Al cancelar o anular un ticket: lo pagado con tarjeta de regalo regresa a su balance. */
export function devolverTarjetasTx(tx: Transaction, db: Firestore, uso: Map<string, number>, saldos: Map<string, number | null>, folio: string, por: string, fecha: string) {
  for (const [c, monto] of uso) {
    const antes = saldos.get(c);
    if (antes == null) continue;
    tx.update(doc(db, COL_TARJETAS, c), { saldo: r2(antes + monto), actualizadoEn: fecha });
    anotarMovTarjeta(tx, db, { codigo: c, tipo: 'devolucion', monto, folio, nota: `Ticket ${folio} cancelado`, fecha, por }, `dev__${folio}`);
  }
}
