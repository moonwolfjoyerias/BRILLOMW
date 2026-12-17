// ¿Lo pagado con saldo a favor cuenta para comisiones, rango, constancia,
// retos y rifa? Por omisión SÍ. Administración lo apaga para todas en
// Documentos → Saldos a favor (brilloSaldos/_config), o lo cambia en un
// ticket en particular (venta.saldoCuenta = true | false).
import { useEffect, useState } from 'react';
import { collection, doc, getDocs, onSnapshot, query, runTransaction, setDoc, where, type Firestore } from '../datos/firestore';
import type { PerfilUsuario } from '../sesion/perfil';
import { avisarCompra } from '../compras/avisoCompra';
import { COL_COMPRAS, compraDeVenta, conservarFechaManual, fechaCuentaDe, idCompraVenta, type CompraVenta } from '../compras/modelo';
import { conOrigen, nuevoRegistroActividad } from '../pagina/actividad';
import { COL_SALDOS, COL_SALDO_MOVIMIENTOS } from './cambios';
import { COLECCION_VENTAS, type VentaRegistrada } from './registrarVenta';

import { fijarGlobalLocal, saldoCuentaGlobal } from './saldoCuentaEstado';
export { saldoCuentaEn, saldoCuentaGlobal } from './saldoCuentaEstado';

export const DOC_CONFIG_SALDO = '_config';
const escuchas = new Set<(v: boolean) => void>();

/** Escucha lo general (una vez, al entrar a BRILLO). */
export function escucharSaldoCuenta(db: Firestore): () => void {
  return onSnapshot(doc(db, COL_SALDOS, DOC_CONFIG_SALDO), s => {
    fijarGlobalLocal(s.exists() ? s.data().cuentaParaComisiones !== false : true);
    escuchas.forEach(f => f(saldoCuentaGlobal()));
  }, () => {});
}

export function useSaldoCuentaGlobal(): boolean {
  const [v, setV] = useState(saldoCuentaGlobal());
  useEffect(() => { escuchas.add(setV); return () => { escuchas.delete(setV); }; }, []);
  return v;
}

export async function fijarSaldoCuentaGlobal(db: Firestore, cuenta: boolean, perfil: PerfilUsuario): Promise<string | null> {
  if (perfil.rol !== 'admin') return 'Solo Administración cambia esto.';
  try {
    await setDoc(doc(db, COL_SALDOS, DOC_CONFIG_SALDO), { cuentaParaComisiones: cuenta, por: perfil.nombre, en: new Date().toISOString() }, { merge: true });
    fijarGlobalLocal(cuenta);
    escuchas.forEach(f => f(cuenta));
    return null;
  } catch {
    return 'No se pudo guardar. Revisa la conexión.';
  }
}

/** Rehace la compra (Plan MW) de un ticket; con `cuenta` fija lo de ese ticket (null = lo general). */
export async function recalcularCompraTicket(db: Firestore, folio: string, perfil: PerfilUsuario, equipo: string, cuenta?: boolean | null): Promise<string | null> {
  let persona: { id: string; fecha: string } | null = null;
  try {
    await runTransaction(db, async tx => {
      const ref = doc(db, COLECCION_VENTAS, folio);
      const s = await tx.get(ref);
      if (!s.exists()) throw new Error('no existe');
      const v = s.data() as VentaRegistrada & { saldoCuenta?: boolean | null };
      const refCompra = doc(db, COL_COMPRAS, idCompraVenta(folio));
      const cs = await tx.get(refCompra);
      const compraAntes = cs.exists() ? (cs.data() as CompraVenta) : null;
      const fechaCuenta = fechaCuentaDe(compraAntes, v.fechaLocal);
      const nueva = cuenta === undefined ? v : { ...v, saldoCuenta: cuenta };
      if (cuenta !== undefined) tx.update(ref, { saldoCuenta: cuenta });
      const compra = v.estado === 'completada' ? compraDeVenta(nueva) : null;
      const pid = v.cliente.tipo !== 'publico' ? v.cliente.personaId : null;
      if (compra && pid) {
        const c: CompraVenta = {
          tipo: 'venta', folio, personaId: pid, personaNombre: v.cliente.nombre, ...compra,
          estado: 'confirmada', fechaCuenta: v.fechaLocal, origen: 'brillo', por: perfil.nombre, porRol: perfil.rol, en: new Date().toISOString()
        };
        tx.set(refCompra, conservarFechaManual(c, compraAntes));
      } else if (pid) tx.delete(refCompra);
      if (cuenta !== undefined) {
        const texto = cuenta === null ? 'como lo general' : cuenta ? 'sí cuenta' : 'no cuenta';
        const reg = nuevoRegistroActividad(perfil, 'caja', 'saldo_cuenta_ticket', conOrigen(`Ticket ${folio}: lo pagado con saldo a favor ${texto} para comisiones`, equipo), equipo, new Date());
        tx.set(doc(db, 'auditoria', reg.id), reg);
      }
      if (pid) persona = { id: pid, fecha: fechaCuenta };
    });
    if (persona) avisarCompra((persona as { id: string }).id, (persona as { fecha: string }).fecha);
    return null;
  } catch {
    return 'No se pudo guardar. Revisa la conexión.';
  }
}

/** Al cambiar lo general: rehace la compra de todos los tickets que se pagaron con saldo a favor. */
export async function recalcularTicketsConSaldo(db: Firestore, perfil: PerfilUsuario, equipo: string, alAvanzar?: (hechos: number, total: number) => void): Promise<{ hechos: number; errores: number }> {
  const s = await getDocs(query(collection(db, COL_SALDO_MOVIMIENTOS), where('tipo', '==', 'uso')));
  const folios = [...new Set(s.docs.map(d => String(d.data().folio ?? '')).filter(f => /^\d{2}-\d{3}-\d+$/.test(f)))];
  let hechos = 0;
  let errores = 0;
  for (const f of folios) {
    const err = await recalcularCompraTicket(db, f, perfil, equipo);
    if (err) errores++; else hechos++;
    alAvanzar?.(hechos + errores, folios.length);
  }
  return { hechos, errores };
}
