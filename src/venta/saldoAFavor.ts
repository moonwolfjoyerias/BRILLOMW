// Saldo a favor de una emprendedora/líder: de dónde salió (sobrante de un
// cambio físico, transferencia u otro), quién lo confirmó y cuánto tiene.
// El saldo vive en brilloSaldos/{personaId} y cada movimiento en
// brilloSaldoMovimientos (los de las ventas los escribe registrarVenta).
import { puede } from '../sesion/permisos';
import { collection, doc, getDocs, query, runTransaction, where, type Firestore } from '../datos/firestore';
import type { PerfilUsuario } from '../sesion/perfil';
import { conOrigen, nuevoRegistroActividad } from '../pagina/actividad';
import { COL_SALDO_MOVIMIENTOS, COL_SALDOS } from './cambios';

export type OrigenSaldo = 'cambio_fisico' | 'transferencia' | 'comision' | 'deposito_caja' | 'otro';

export const ORIGENES_SALDO: Record<OrigenSaldo, string> = {
  cambio_fisico: 'Sobrante de cambio físico',
  transferencia: 'Transferencia',
  comision: 'Comisión guardada como saldo',
  // Depositado en la caja con su propio ticket (venta normal); no sale en "Agregar saldo".
  deposito_caja: 'Depósito en caja',
  otro: 'Otro'
};

export interface MovimientoSaldo {
  id: string;
  personaId: string;
  /** abono = entra saldo; uso = se usó en una venta; los demás, ajustes. */
  tipo: string;
  origen?: OrigenSaldo;
  monto: number;
  folio?: string;
  referencia?: string;
  nota?: string;
  fecha: string;
  /** Quién lo registró o confirmó. */
  por: string;
}

/** De dónde salió un abono (los de antes de guardar el origen salieron de un cambio físico). */
export function origenDe(m: Pick<MovimientoSaldo, 'tipo' | 'origen' | 'folio'>): OrigenSaldo | null {
  if (m.tipo !== 'abono') return null;
  return m.origen ?? (m.folio ? 'cambio_fisico' : 'otro');
}

/** Abonos ordenados del más reciente al más viejo. */
export function abonosRecientes(movs: MovimientoSaldo[], cuantos = 8): MovimientoSaldo[] {
  return movs.filter(m => m.tipo === 'abono').sort((a, b) => b.fecha.localeCompare(a.fecha)).slice(0, cuantos);
}

export interface ParteSaldo { id: string; monto: number; fecha: string | null; origen: string; folio?: string; editable: boolean }

const NOMBRE_ORIGEN: Record<string, string> = { ...ORIGENES_SALDO, excedente: 'Pagó de más (transferencia)', edicion_ticket: 'Ajuste por edición de ticket' };

/**
 * De dónde viene el saldo que tiene hoy, con la fecha de cada parte: lo que se
 * usó o se quitó se descuenta de lo más viejo primero. Si los movimientos no
 * alcanzan a explicar todo el saldo (saldos de antes), sale una parte "sin fecha".
 */
export function partesDelSaldo(movs: MovimientoSaldo[], saldo: number): ParteSaldo[] {
  const r2 = (n: number) => Math.round(n * 100) / 100;
  const abonos = movs.filter(m => m.tipo === 'abono').sort((a, b) => a.fecha.localeCompare(b.fecha))
    .map(m => ({ id: m.id, monto: Number(m.monto) || 0, fecha: m.fecha, origen: NOMBRE_ORIGEN[m.origen ?? ''] ?? ORIGENES_SALDO[origenDe(m) ?? 'otro'], folio: m.folio, editable: true }));
  let salidas = r2(movs.filter(m => m.tipo !== 'abono').reduce((t, m) => t + (Number(m.monto) || 0), 0));
  for (const a of abonos) {
    const menos = Math.min(a.monto, salidas);
    a.monto = r2(a.monto - menos);
    salidas = r2(salidas - menos);
  }
  const partes: ParteSaldo[] = abonos.filter(a => a.monto > 0);
  const explicado = r2(partes.reduce((t, p) => t + p.monto, 0));
  if (r2(saldo - explicado) > 0) partes.unshift({ id: 'sin-fecha', monto: r2(saldo - explicado), fecha: null, origen: 'Saldo anterior (sin movimiento registrado)', editable: false });
  else if (explicado > saldo) {
    // Hay menos saldo del que explican los movimientos: se recorta de lo más viejo.
    let sobra = r2(explicado - saldo);
    for (const p of partes) { const m = Math.min(p.monto, sobra); p.monto = r2(p.monto - m); sobra = r2(sobra - m); }
  }
  return partes.filter(p => p.monto > 0).sort((a, b) => (b.fecha ?? '').localeCompare(a.fecha ?? ''));
}

/** Administración corrige la fecha de un abono de saldo a favor (queda la fecha original y quién la cambió). */
export async function cambiarFechaSaldo(db: Firestore, movimientoId: string, fecha: string, perfil: PerfilUsuario): Promise<string | null> {
  if (perfil.rol !== 'admin') return 'Solo Administración cambia la fecha del saldo a favor.';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha)) return 'Elige una fecha.';
  try {
    await runTransaction(db, async tx => {
      const ref = doc(db, COL_SALDO_MOVIMIENTOS, movimientoId);
      const s = await tx.get(ref);
      if (!s.exists()) throw new Error('no existe');
      const antes = String(s.data().fecha ?? '');
      const nueva = `${fecha}T12:00:00.000Z`;
      tx.update(ref, { fecha: nueva, fechaOriginal: s.data().fechaOriginal ?? antes, fechaCambiadaPor: perfil.nombre, fechaCambiadaEn: new Date().toISOString() });
    });
    return null;
  } catch {
    return 'No se pudo cambiar la fecha. Revisa la conexión.';
  }
}

export interface CambiosMovimiento { tipo: 'abono' | 'uso' | 'quitado'; monto: number; fecha: string; origen: string; folio: string; nota: string }

const efecto = (tipo: string, monto: number) => (tipo === 'abono' ? 1 : -1) * (Number(monto) || 0);

/**
 * Administración edita un movimiento de saldo a favor (lo que entró o en qué
 * se gastó): monto, fecha, tipo, origen, ticket y nota. El saldo de la e/l se
 * recalcula solo con la diferencia; queda registro de quién cambió qué.
 */
export async function editarMovimientoSaldo(db: Firestore, m: MovimientoSaldo, c: CambiosMovimiento, perfil: PerfilUsuario, equipo: string): Promise<string | null> {
  if (perfil.rol !== 'admin') return 'Solo Administración edita el saldo a favor.';
  const monto = Math.round((Number(c.monto) || 0) * 100) / 100;
  if (monto <= 0) return 'El monto debe ser mayor a cero.';
  if (!/^\d{4}-\d{2}-\d{2}/.test(c.fecha)) return 'Elige la fecha.';
  return ajustarConMovimiento(db, m.personaId, perfil, equipo, async (tx, saldoAntes) => {
    const ref = doc(db, COL_SALDO_MOVIMIENTOS, m.id);
    const s = await tx.get(ref);
    if (!s.exists()) throw new ErrorSaldo('Ese movimiento ya no existe.');
    const antes = s.data() as MovimientoSaldo;
    const delta = Math.round((efecto(c.tipo, monto) - efecto(antes.tipo, antes.monto)) * 100) / 100;
    const fecha = c.fecha.length === 10 ? `${c.fecha}T12:00:00.000Z` : c.fecha;
    tx.update(ref, {
      tipo: c.tipo, monto, fecha, origen: c.origen || null, folio: c.folio.trim() || null, nota: c.nota.trim() || null,
      fechaOriginal: (antes as { fechaOriginal?: string }).fechaOriginal ?? antes.fecha,
      editado: { por: perfil.nombre, en: new Date().toISOString(), antes: { tipo: antes.tipo, monto: antes.monto, fecha: antes.fecha } }
    });
    return { delta, texto: `Movimiento de saldo editado (${antes.tipo} $${antes.monto} → ${c.tipo} $${monto}); saldo $${saldoAntes} → $${Math.round((saldoAntes + delta) * 100) / 100}` };
  });
}

/** Administración borra un movimiento; el saldo se recalcula solo. */
export async function borrarMovimientoSaldo(db: Firestore, m: MovimientoSaldo, perfil: PerfilUsuario, equipo: string): Promise<string | null> {
  if (perfil.rol !== 'admin') return 'Solo Administración edita el saldo a favor.';
  return ajustarConMovimiento(db, m.personaId, perfil, equipo, async (tx, saldoAntes) => {
    const ref = doc(db, COL_SALDO_MOVIMIENTOS, m.id);
    const s = await tx.get(ref);
    if (!s.exists()) throw new ErrorSaldo('Ese movimiento ya no existe.');
    const antes = s.data() as MovimientoSaldo;
    const delta = -efecto(antes.tipo, antes.monto);
    tx.delete(ref);
    return { delta, texto: `Movimiento de saldo borrado (${antes.tipo} $${antes.monto} del ${String(antes.fecha).slice(0, 10)}); saldo $${saldoAntes} → $${Math.round((saldoAntes + delta) * 100) / 100}` };
  });
}

class ErrorSaldo extends Error {}

async function ajustarConMovimiento(
  db: Firestore, personaId: string, perfil: PerfilUsuario, equipo: string,
  cambio: (tx: Parameters<Parameters<typeof runTransaction>[1]>[0], saldoAntes: number) => Promise<{ delta: number; texto: string }>
): Promise<string | null> {
  try {
    await runTransaction(db, async tx => {
      const saldoRef = doc(db, COL_SALDOS, personaId);
      const ss = await tx.get(saldoRef);
      const saldoAntes = Number(ss.exists() ? ss.data().saldo : 0) || 0;
      const { delta, texto } = await cambio(tx, saldoAntes);
      const saldo = Math.round((saldoAntes + delta) * 100) / 100;
      if (saldo < 0) throw new ErrorSaldo(`El saldo quedaría negativo ($${saldo}). Revisa los demás movimientos.`);
      if (delta) tx.set(saldoRef, { personaId, saldo, actualizadoEn: new Date().toISOString() }, { merge: true });
      const reg = nuevoRegistroActividad(perfil, 'caja', 'editar_saldo_favor', conOrigen(texto, equipo), equipo, new Date());
      tx.set(doc(db, 'auditoria', reg.id), reg);
    });
    return null;
  } catch (e) {
    if (e instanceof ErrorSaldo) return e.message;
    return 'No se pudo guardar. Revisa la conexión.';
  }
}

export async function leerMovimientosSaldo(db: Firestore, personaId: string): Promise<MovimientoSaldo[]> {
  const s = await getDocs(query(collection(db, COL_SALDO_MOVIMIENTOS), where('personaId', '==', personaId)));
  return s.docs.map(d => ({ id: d.id, ...(d.data() as Omit<MovimientoSaldo, 'id'>) }));
}

export const puedeAbonarSaldo = (p: Pick<PerfilUsuario, 'rol' | 'permisosBrillo'>) => puede(p, 'abonarSaldo');

/** Registra saldo a favor que no viene de una venta (por ejemplo, una transferencia). */
export async function abonarSaldo(
  db: Firestore,
  datos: { personaId: string; nombre: string; monto: number; origen: OrigenSaldo; referencia?: string; nota?: string },
  perfil: PerfilUsuario,
  equipo: string,
  ahora = new Date()
): Promise<string | null> {
  if (!puedeAbonarSaldo(perfil)) return 'No tienes permiso para agregar saldo a favor (Administración lo puede activar en Usuarios).';
  const monto = Math.round(datos.monto * 100) / 100;
  if (!(monto > 0)) return 'Escribe un monto mayor a 0.';
  if (datos.origen === 'transferencia' && !datos.referencia?.trim()) return 'Escribe la referencia de la transferencia.';
  if (datos.origen === 'otro' && !datos.nota?.trim()) return 'Escribe de dónde sale este saldo.';
  try {
    await runTransaction(db, async tx => {
      const ref = doc(db, COL_SALDOS, datos.personaId);
      const s = await tx.get(ref);
      const actual = Number(s.exists() ? s.data().saldo : 0) || 0;
      const fecha = ahora.toISOString();
      tx.set(ref, { personaId: datos.personaId, personaNombre: datos.nombre, saldo: Math.round((actual + monto) * 100) / 100, actualizadoEn: fecha }, { merge: true });
      tx.set(doc(db, COL_SALDO_MOVIMIENTOS, `manual__${datos.personaId}__${ahora.getTime()}`), {
        personaId: datos.personaId,
        tipo: 'abono',
        origen: datos.origen,
        monto,
        ...(datos.referencia?.trim() ? { referencia: datos.referencia.trim() } : {}),
        ...(datos.nota?.trim() ? { nota: datos.nota.trim() } : {}),
        fecha,
        por: perfil.nombre
      });
      const registro = nuevoRegistroActividad(
        perfil,
        'caja',
        'abonar_saldo_favor',
        conOrigen(`Agregó $${monto} de saldo a favor a ${datos.nombre} (${ORIGENES_SALDO[datos.origen]}${datos.referencia ? ` · ref. ${datos.referencia.trim()}` : ''})`, equipo),
        equipo,
        ahora
      );
      tx.set(doc(db, 'auditoria', registro.id), registro);
    });
    return null;
  } catch {
    return 'No se pudo guardar el saldo a favor. No se cambió nada; inténtalo de nuevo.';
  }
}

/** Solo Administración quita saldo a favor (todo o una parte), con motivo. */
export const puedeQuitarSaldo = (p: Pick<PerfilUsuario, 'rol'>) => p.rol === 'admin';

export async function quitarSaldo(
  db: Firestore,
  datos: { personaId: string; nombre: string; monto: number; motivo: string },
  perfil: PerfilUsuario,
  equipo: string,
  ahora = new Date()
): Promise<string | null> {
  if (!puedeQuitarSaldo(perfil)) return 'Solo Administración puede quitar saldo a favor.';
  const monto = Math.round(datos.monto * 100) / 100;
  if (!(monto > 0)) return 'Escribe un monto mayor a 0.';
  if (!datos.motivo.trim()) return 'Escribe el motivo.';
  try {
    await runTransaction(db, async tx => {
      const ref = doc(db, COL_SALDOS, datos.personaId);
      const s = await tx.get(ref);
      const actual = Number(s.exists() ? s.data().saldo : 0) || 0;
      if (monto > actual + 0.001) throw new Error(`SOLO:${actual}`);
      const fecha = ahora.toISOString();
      tx.set(ref, { personaId: datos.personaId, personaNombre: datos.nombre, saldo: Math.max(0, Math.round((actual - monto) * 100) / 100), actualizadoEn: fecha }, { merge: true });
      tx.set(doc(db, COL_SALDO_MOVIMIENTOS, `quitado__${datos.personaId}__${ahora.getTime()}`), {
        personaId: datos.personaId, tipo: 'quitado', monto, nota: datos.motivo.trim(), fecha, por: perfil.nombre
      });
      const registro = nuevoRegistroActividad(perfil, 'caja', 'quitar_saldo_favor',
        conOrigen(`Quitó $${monto} de saldo a favor a ${datos.nombre} (tenía $${actual}). Motivo: ${datos.motivo.trim()}`, equipo), equipo, ahora);
      tx.set(doc(db, 'auditoria', registro.id), registro);
    });
    return null;
  } catch (e) {
    const m = e instanceof Error ? e.message : '';
    if (m.startsWith('SOLO:')) return `Solo tiene $${m.slice(5)} de saldo a favor.`;
    return 'No se pudo quitar el saldo. No se cambió nada; inténtalo de nuevo.';
  }
}
