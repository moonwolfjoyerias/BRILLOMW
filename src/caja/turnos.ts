import type { AbonoTurno } from '../concesiones/modelo';
import { useEffect, useState } from 'react';
import {
  Timestamp,
  collection,
  doc,
  getDocs,
  onSnapshot,
  query,
  runTransaction,
  serverTimestamp,
  where,
  type Firestore
} from '../datos/firestore';
import { FirebaseError } from 'firebase/app';
import { db } from '../firebase';
import type { PerfilUsuario } from '../sesion/perfil';
import { puede } from '../sesion/permisos';
import { COLECCION_AJUSTES_VENTA, COLECCION_TURNOS, idTurno, type AjusteVentaCorte, type CierreCaja, type IdCaja, type MovimientoEfectivo, type TurnoCaja } from './turno';
import { calcularCorte, diferenciaCierre, validarMovimiento } from './corte';
import { cajasActivas, cajasCargadas, configCajas, nombreDeCaja } from './cajas';
import { COLECCION_VENTAS, type VentaRegistrada } from '../venta/registrarVenta';

function aTurno(id: string, d: Record<string, unknown>): TurnoCaja {
  const abiertaEn = d.abiertaEn instanceof Timestamp ? d.abiertaEn.toDate().toISOString() : null;
  return {
    id,
    fecha: String(d.fecha ?? ''),
    caja: String(d.caja),
    estado: d.estado === 'cerrada' ? 'cerrada' : 'abierta',
    fondoInicial: Number(d.fondoInicial) || 0,
    ...(d.denominacionesApertura && typeof d.denominacionesApertura === 'object' ? { denominacionesApertura: d.denominacionesApertura as Record<string, number> } : {}),
    abiertaPor: (d.abiertaPor as TurnoCaja['abiertaPor']) ?? { uid: '', nombre: '', rol: '' },
    abiertaEn,
    numVentas: Number(d.numVentas) || 0,
    numAjustesVenta: Number(d.numAjustesVenta) || 0,
    movimientos: Array.isArray(d.movimientos) ? (d.movimientos as MovimientoEfectivo[]) : [],
    ...(Array.isArray(d.abonosConcesion) && d.abonosConcesion.length ? { abonosConcesion: d.abonosConcesion as AbonoTurno[] } : {}),
    cierre: (d.cierre as CierreCaja | undefined) ?? null
  };
}

export type EstadoTurnos =
  | { estado: 'cargando' }
  | { estado: 'error'; mensaje: string }
  | { estado: 'listo'; turnos: TurnoCaja[] };

/** Turnos de las cajas del día indicado, en tiempo real (se ven en todos los equipos). */
export function useTurnosDelDia(fecha: string): EstadoTurnos {
  const [estado, setEstado] = useState<EstadoTurnos>({ estado: 'cargando' });
  useEffect(
    () =>
      onSnapshot(
        query(collection(db, COLECCION_TURNOS), where('fecha', '==', fecha)),
        snap => setEstado({ estado: 'listo', turnos: snap.docs.map(d => aTurno(d.id, d.data())) }),
        () =>
          setEstado({
            estado: 'error',
            mensaje: 'No se pudo consultar el estado de las cajas. Revisa la conexión.'
          })
      ),
    [fecha]
  );
  return estado;
}

/**
 * Abre la caja del día. Es una transacción: si otra persona ya la abrió hoy
 * (desde este u otro equipo), no se abre dos veces. Requiere internet, para
 * que dos equipos sin conexión no abran la misma caja a la vez.
 */
export async function abrirCaja(
  db: Firestore,
  caja: IdCaja,
  fecha: string,
  fondoInicial: number,
  perfil: PerfilUsuario,
  denominaciones: Record<string, number> = {}
): Promise<string | null> {
  // Una caja desactivada (o de un lugar desactivado) ya no se abre.
  if (cajasCargadas() && !cajasActivas(configCajas()).some(c => c.id === caja)) return `${nombreDeCaja(configCajas(), caja)} está desactivada. Elige otra caja o actívala en Configuración → Cajas.`;
  const ref = doc(db, COLECCION_TURNOS, idTurno(fecha, caja));
  try {
    const ajustesPrevios = await getDocs(query(collection(db, COLECCION_AJUSTES_VENTA), where('fechaDia', '==', fecha)));
    const numAjustesVenta = ajustesPrevios.docs.filter(d => (d.data() as AjusteVentaCorte).caja === caja).length;
    await runTransaction(db, async tx => {
      const actual = await tx.get(ref);
      if (actual.exists()) throw new Error('ya-abierta');
      tx.set(ref, {
        fecha,
        caja,
        estado: 'abierta',
        fondoInicial,
        ...(Object.keys(denominaciones).length ? { denominacionesApertura: denominaciones } : {}),
        abiertaPor: { uid: perfil.uid, nombre: perfil.nombre, rol: perfil.rol },
        abiertaEn: serverTimestamp(),
        numVentas: 0,
        numAjustesVenta,
        movimientos: [],
        cierre: null
      });
    });
    return null;
  } catch (e) {
    if (e instanceof Error && e.message === 'ya-abierta') return 'Esta caja ya se abrió hoy.';
    if (e instanceof FirebaseError && e.code === 'permission-denied') {
      return 'Firebase rechazó el guardado. Revisa que las reglas de BRILLO estén publicadas en Firestore.';
    }
    if (e instanceof FirebaseError && (e.code === 'unavailable' || e.code === 'failed-precondition')) {
      return 'Para abrir la caja se necesita internet. Revisa la conexión e inténtalo de nuevo.';
    }
    return 'No se pudo abrir la caja. Inténtalo de nuevo.';
  }
}

/** Ventas del día (las dos cajas), en tiempo real. */
export type EstadoVentasDia =
  | { estado: 'cargando' }
  | { estado: 'error' }
  | { estado: 'listo'; ventas: VentaRegistrada[]; ajustes: AjusteVentaCorte[] };

export function useVentasDelDia(fecha: string): EstadoVentasDia {
  const [estado, setEstado] = useState<EstadoVentasDia>({ estado: 'cargando' });
  useEffect(() => {
    let ventas: VentaRegistrada[] | null = null;
    let ajustes: AjusteVentaCorte[] | null = null;
    setEstado({ estado: 'cargando' });
    const publicar = () => {
      if (ventas && ajustes) setEstado({ estado: 'listo', ventas, ajustes });
    };
    const error = () => setEstado({ estado: 'error' });
    const cancelarVentas = onSnapshot(
      query(collection(db, COLECCION_VENTAS), where('fechaDia', '==', fecha)),
      snap => {
        ventas = snap.docs.map(d => d.data() as VentaRegistrada);
        publicar();
      },
      error
    );
    const cancelarAjustes = onSnapshot(
      query(collection(db, COLECCION_AJUSTES_VENTA), where('fechaDia', '==', fecha)),
      snap => {
        ajustes = snap.docs.map(d => ({ ...(d.data() as AjusteVentaCorte), id: d.id }));
        publicar();
      },
      error
    );
    return () => {
      cancelarVentas();
      cancelarAjustes();
    };
  }, [fecha]);
  return estado;
}

function errorCaja(e: unknown, accion: string): string {
  if (e instanceof ErrorCaja) return e.message;
  if (e instanceof FirebaseError && e.code === 'permission-denied') return 'Firebase rechazó el guardado. Tu cuenta no tiene permiso para esta acción.';
  if (e instanceof FirebaseError && (e.code === 'unavailable' || e.code === 'failed-precondition')) {
    return `Para ${accion} se necesita internet. Revisa la conexión e inténtalo de nuevo.`;
  }
  return `No se pudo ${accion}. No se cambió nada; inténtalo de nuevo.`;
}

class ErrorCaja extends Error {}

const persona = (p: PerfilUsuario) => ({ uid: p.uid, nombre: p.nombre, rol: p.rol });

/** Registra una entrada o salida de efectivo en la caja abierta. */
/** Quién puede sacar o meter efectivo: quien cobra (Encargado, Administración o Staff con permiso de cobrar). */
export const puedeMoverEfectivo = (p: Pick<PerfilUsuario, 'rol' | 'permisosBrillo'>) => p.rol === 'admin' || puede(p, 'cobrar');

/**
 * Entrada o salida de efectivo. Una salida no puede pasar del efectivo que
 * debería haber en la caja: se cuentan las ventas del turno y, dentro de la
 * transacción, se revisa que no haya entrado otra venta mientras tanto.
 */
export async function registrarMovimiento(
  db: Firestore,
  caja: IdCaja,
  fecha: string,
  mov: { tipo: MovimientoEfectivo['tipo']; monto: number; motivo: string },
  perfil: PerfilUsuario
): Promise<string | null> {
  if (!puedeMoverEfectivo(perfil)) return 'Solo quien cobra (Encargado o Administración) puede sacar o meter efectivo.';
  const err = validarMovimiento(mov.tipo, mov.monto, mov.motivo);
  if (err) return err;
  const ref = doc(db, COLECCION_TURNOS, idTurno(fecha, caja));
  try {
    const ventas = mov.tipo === 'retiro'
      ? (await getDocs(query(collection(db, COLECCION_VENTAS), where('fechaDia', '==', fecha)))).docs.map(d => d.data() as VentaRegistrada).filter(v => v.caja === caja)
      : [];
    const ajustes = mov.tipo === 'retiro'
      ? (await getDocs(query(collection(db, COLECCION_AJUSTES_VENTA), where('fechaDia', '==', fecha)))).docs.map(d => d.data() as AjusteVentaCorte).filter(a => a.caja === caja)
      : [];
    await runTransaction(db, async tx => {
      const s = await tx.get(ref);
      if (!s.exists() || s.data().estado !== 'abierta') throw new ErrorCaja('Esta caja no está abierta.');
      const turno = aTurno(s.id, s.data());
      if (mov.tipo === 'retiro') {
        if (turno.numVentas !== ventas.length) throw new ErrorCaja('Se cobró una venta mientras tanto. Vuelve a intentarlo.');
        if ((turno.numAjustesVenta ?? 0) !== ajustes.length) throw new ErrorCaja('Se editó un ticket mientras tanto. Vuelve a intentarlo.');
        const e = validarMovimiento(mov.tipo, mov.monto, mov.motivo, calcularCorte(turno, ventas, ajustes).efectivoEsperado);
        if (e) throw new ErrorCaja(e);
      }
      const nuevo: MovimientoEfectivo = {
        id: `mov-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        tipo: mov.tipo,
        monto: Math.round(mov.monto * 100) / 100,
        motivo: mov.motivo.trim(),
        por: persona(perfil),
        fecha: new Date().toISOString()
      };
      tx.update(ref, { movimientos: [...turno.movimientos, nuevo] });
    });
    return null;
  } catch (e) {
    return errorCaja(e, 'registrar el movimiento');
  }
}

/** Anula una entrada/salida capturada por error (Encargado o Administración): sigue en el historial, ya no cuenta. */
export async function anularMovimiento(db: Firestore, caja: IdCaja, fecha: string, movId: string, motivo: string, perfil: PerfilUsuario): Promise<string | null> {
  if (perfil.rol !== 'admin' && perfil.rol !== 'encargado') return 'Solo Encargado o Administración anulan movimientos de efectivo.';
  if (!motivo.trim()) return 'Escribe por qué se anula.';
  const ref = doc(db, COLECCION_TURNOS, idTurno(fecha, caja));
  try {
    await runTransaction(db, async tx => {
      const s = await tx.get(ref);
      if (!s.exists() || s.data().estado !== 'abierta') throw new ErrorCaja('Esta caja ya se cerró; no se puede anular.');
      const movs = aTurno(s.id, s.data()).movimientos;
      if (!movs.some(m => m.id === movId && !m.anulado)) throw new ErrorCaja('Ese movimiento ya no existe o ya estaba anulado.');
      tx.update(ref, { movimientos: movs.map(m => (m.id === movId ? { ...m, anulado: { por: perfil.nombre, en: new Date().toISOString(), motivo: motivo.trim() } } : m)) });
    });
    return null;
  } catch (e) {
    return errorCaja(e, 'anular el movimiento');
  }
}

/**
 * Quita una caja que se quedó abierta (por ejemplo, de prueba) sin hacer su
 * corte: queda cerrada y marcada como descartada, con motivo. Solo Administración.
 */
export async function descartarCaja(db: Firestore, turno: Pick<TurnoCaja, 'caja' | 'fecha'>, motivo: string, perfil: PerfilUsuario): Promise<string | null> {
  if (perfil.rol !== 'admin') return 'Solo Administración puede quitar una caja abierta.';
  if (!motivo.trim()) return 'Escribe por qué se quita (por ejemplo: caja de prueba).';
  const ref = doc(db, COLECCION_TURNOS, idTurno(turno.fecha, turno.caja));
  try {
    await runTransaction(db, async tx => {
      const s = await tx.get(ref);
      if (!s.exists()) throw new ErrorCaja('Esa caja ya no existe.');
      if (s.data().estado !== 'abierta') throw new ErrorCaja('Esa caja ya está cerrada.');
      const en = new Date().toISOString();
      const cierre: CierreCaja = {
        cerradaPor: persona(perfil),
        cerradaEnLocal: en,
        efectivoContado: 0,
        efectivoEsperado: 0,
        diferencia: 0,
        nota: `Caja quitada sin corte: ${motivo.trim()}`
      };
      tx.update(ref, { estado: 'cerrada', cierre, descartada: { por: perfil.nombre, en, motivo: motivo.trim() }, cerradaEn: serverTimestamp() });
    });
    return null;
  } catch (e) {
    return errorCaja(e, 'quitar la caja');
  }
}

/** Cajas de días anteriores que se quedaron abiertas (sin corte). */
export function useCajasSinCerrar(hoy: string): TurnoCaja[] {
  const [lista, setLista] = useState<TurnoCaja[]>([]);
  useEffect(
    () =>
      onSnapshot(
        query(collection(db, COLECCION_TURNOS), where('estado', '==', 'abierta')),
        s => setLista(s.docs.map(d => aTurno(d.id, d.data())).filter(t => t.fecha < hoy).sort((a, b) => a.fecha.localeCompare(b.fecha))),
        () => setLista([])
      ),
    [hoy]
  );
  return lista;
}

/**
 * Cierra la caja del día (corte final). Se guarda el efectivo contado, el
 * esperado y la diferencia, y una copia del corte. Si mientras tanto se
 * cobró otra venta en esta caja, no se cierra: hay que volver a revisar.
 */
export async function cerrarCaja(
  db: Firestore,
  caja: IdCaja,
  fecha: string,
  ventasRevisadas: VentaRegistrada[],
  efectivoContado: number,
  nota: string,
  perfil: PerfilUsuario,
  denominaciones: Record<string, number> = {},
  ajustesRevisados: AjusteVentaCorte[] = []
): Promise<string | null> {
  const ref = doc(db, COLECCION_TURNOS, idTurno(fecha, caja));
  try {
    await runTransaction(db, async tx => {
      const s = await tx.get(ref);
      if (!s.exists()) throw new ErrorCaja('Esta caja no se abrió hoy.');
      const turno = aTurno(s.id, s.data());
      if (turno.estado !== 'abierta') throw new ErrorCaja('Esta caja ya se cerró.');
      const propias = ventasRevisadas.filter(v => v.caja === caja && v.fechaDia === fecha);
      if (turno.numVentas !== propias.length) {
        throw new ErrorCaja('Se registró una venta mientras revisabas el corte. Revisa los números otra vez y vuelve a cerrar.');
      }
      const propiosAjustes = ajustesRevisados.filter(a => a.caja === caja && a.fechaDia === fecha);
      if ((turno.numAjustesVenta ?? 0) !== propiosAjustes.length) throw new ErrorCaja('Se editó un ticket mientras revisabas el corte. Revisa los números otra vez y vuelve a cerrar.');
      const resumen = calcularCorte(turno, propias, propiosAjustes);
      const cierre: CierreCaja = {
        cerradaPor: persona(perfil),
        cerradaEnLocal: new Date().toISOString(),
        efectivoContado: Math.round(efectivoContado * 100) / 100,
        efectivoEsperado: resumen.efectivoEsperado,
        diferencia: diferenciaCierre(efectivoContado, resumen.efectivoEsperado),
        nota: nota.trim(),
        ...(Object.keys(denominaciones).length ? { denominaciones } : {})
      };
      tx.update(ref, { estado: 'cerrada', cierre, resumenCierre: resumen, cerradaEn: serverTimestamp() });
    });
    return null;
  } catch (e) {
    return errorCaja(e, 'cerrar la caja');
  }
}
