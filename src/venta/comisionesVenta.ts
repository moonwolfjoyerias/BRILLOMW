// Comisiones vinculadas al ticket: las percepciones se guardan en la semana
// de la venta y las reparaciones salen en efectivo del turno para el corte.
import { FirebaseError } from 'firebase/app';
import { collection, doc, getDoc, getDocs, query, runTransaction, where, type Firestore, type Transaction } from '../datos/firestore';
import { calcularCorte } from '../caja/corte';
import { COLECCION_AJUSTES_VENTA, COLECCION_TURNOS, idTurno, type AjusteVentaCorte, type MovimientoEfectivo, type TurnoCaja } from '../caja/turno';
import { conOrigen, nuevoRegistroActividad } from '../pagina/actividad';
import type { PerfilUsuario } from '../sesion/perfil';
import { clavePeriodo, calcularTotales, documentoPeriodo, normalizarEmpleado, normalizarPeriodoNomina, periodoKeyDe, periodoNuevo, type Empleado, type FilaNomina, type Periodo } from '../nomina/modelo';
import { COLECCION_VENTAS, type VentaRegistrada } from './registrarVenta';

export type TipoComisionVenta = 'publico' | 'inscripcion' | 'reparacion' | 'otro';
/** Desde dónde se asignó (sin valor: al terminar la venta en Vender). */
export type OrigenComisionVenta = 'editar_ticket';
const TEXTO_ORIGEN: Record<OrigenComisionVenta, string> = { editar_ticket: 'desde Editar ticket' };

export interface ComisionVenta {
  id: string;
  empleadoId: string;
  empleadoNombre: string;
  empleadoCargo: string;
  concepto: TipoComisionVenta;
  monto: number;
  porcentaje: number | null;
  base: number | null;
  fecha: string;
  periodoKey: string | null;
  formaPago: 'nomina' | 'efectivo';
  cancelada?: { por: string; en: string; motivo: string };
}

export interface DatosComisionVenta {
  concepto: TipoComisionVenta;
  base: number | null;
  porcentaje: number | null;
  asignaciones: { empleadoId: string; monto: number }[];
}

const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
const totalDe = (xs: { monto: number }[]) => r2(xs.reduce((s, x) => s + x.monto, 0));
const periodoDeVenta = (v: VentaRegistrada) => periodoKeyDe(new Date(`${v.fechaDia}T12:00:00`));
const descripcionConcepto: Record<TipoComisionVenta, string> = {
  publico: 'Venta al público', inscripcion: 'Inscripción', reparacion: 'Reparación', otro: 'Otro'
};

function errorDe(e: unknown): string {
  if (e instanceof ErrorComisionVenta) return e.message;
  if (e instanceof FirebaseError && e.code === 'permission-denied') return 'Firebase rechazó el guardado. Revisa los permisos de caja y nómina.';
  if (e instanceof FirebaseError && (e.code === 'unavailable' || e.code === 'failed-precondition')) return 'Sin conexión a internet. Revisa la conexión e inténtalo de nuevo.';
  return 'No se pudo guardar la comisión. No se cambió nada; inténtalo de nuevo.';
}

class ErrorComisionVenta extends Error {}

function validarDatos(d: DatosComisionVenta): string | null {
  if (!['publico', 'inscripcion', 'reparacion', 'otro'].includes(d.concepto)) return 'Elige un concepto de comisión.';
  if (!d.asignaciones.length) return 'Selecciona al menos una persona del equipo.';
  if (d.asignaciones.some(x => !x.empleadoId || !Number.isFinite(x.monto) || x.monto <= 0)) return 'El monto de cada comisión debe ser mayor a cero.';
  if (new Set(d.asignaciones.map(x => x.empleadoId)).size !== d.asignaciones.length) return 'Una persona no puede aparecer dos veces en la misma comisión.';
  if (d.concepto === 'publico' || d.concepto === 'inscripcion') {
    if (d.base === null || !Number.isFinite(d.base) || d.base <= 0) return 'Esta venta no tiene una base válida para calcular la comisión.';
    if (d.porcentaje === null || !Number.isFinite(d.porcentaje) || d.porcentaje <= 0) return 'Captura un porcentaje mayor a cero.';
    const calculada = r2((d.base! * d.porcentaje!) / 100);
    if (Math.abs(totalDe(d.asignaciones) - calculada) > 0.01) return 'El monto repartido no coincide con el porcentaje indicado.';
  }
  if ((d.concepto === 'reparacion' || d.concepto === 'otro') && (d.base !== null || d.porcentaje !== null)) return 'Este concepto requiere un monto manual, sin porcentaje.';
  return null;
}

function ventasDeTurno(xs: VentaRegistrada[], caja: string, fecha: string) {
  return xs.filter(v => v.caja === caja && v.fechaDia === fecha);
}

function empleadosPermitidos(e: Empleado) {
  return e.estado === 'activo' && !e.fechaBaja && !!e.cuentaInternaId && ['staff', 'encargado', 'admin'].includes(e.cargo);
}

function filaComision(v: VentaRegistrada, c: ComisionVenta): FilaNomina {
  const fecha = new Date(c.fecha).toLocaleDateString('es-MX');
  return {
    filaId: c.id,
    conceptoId: 'comision_venta',
    nombre: `Comisión (${fecha})`,
    tipo: 'percepcion',
    cantidad: 1,
    importe: c.monto,
    total: c.monto,
    comisionVentaId: c.id,
    folioVenta: v.folio,
    fechaComision: c.fecha
  };
}

function periodoConComision(
  e: Empleado,
  periodoKey: string,
  actual: Periodo | null,
  venta: VentaRegistrada,
  comision: ComisionVenta,
  ahora: Date
) {
  const p = actual ?? periodoNuevo(e, periodoKey, ahora);
  const conceptos = [...p.conceptos.filter(f => f.comisionVentaId !== comision.id), filaComision(venta, comision)];
  const reabrir = p.estadoNomina === 'validado_admin'
    ? { estadoNomina: 'correccion_solicitada', validacionAdmin: null, comentarioCorreccion: `Se agregó la comisión del ticket ${venta.folio}; revisa la nómina y vuelve a enviarla.` }
    : {};
  return documentoPeriodo(p, { conceptos, ...reabrir });
}

/** Guarda el reparto, las filas de nómina y, en reparación, el retiro del turno en una transacción. */
export async function asignarComisionVenta(
  db: Firestore,
  folio: string,
  datos: DatosComisionVenta,
  perfil: PerfilUsuario,
  equipo: string,
  origen?: OrigenComisionVenta
): Promise<{ error: string | null; comisiones: ComisionVenta[] | null }> {
  const desde = origen ? ` (${TEXTO_ORIGEN[origen]})` : '';
  const err = validarDatos(datos);
  if (err) return { error: err, comisiones: null };
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return { error: 'Sin conexión a internet. Para guardar se necesita conexión.', comisiones: null };

  const ventaRef = doc(db, COLECCION_VENTAS, folio);
  try {
    let ventasTurno: VentaRegistrada[] = [];
    let ajustesTurno: AjusteVentaCorte[] = [];
    if (datos.concepto === 'reparacion') {
      const inicial = await getDoc(ventaRef);
      if (!inicial.exists()) return { error: 'No encontramos el ticket de esta venta.', comisiones: null };
      const base = inicial.data() as VentaRegistrada;
      const vs = await getDocs(query(collection(db, COLECCION_VENTAS), where('fechaDia', '==', base.fechaDia)));
      ventasTurno = vs.docs.map(d => ({ ...d.data(), id: d.id }) as VentaRegistrada);
      const as = await getDocs(query(collection(db, COLECCION_AJUSTES_VENTA), where('fechaDia', '==', base.fechaDia)));
      ajustesTurno = as.docs.map(d => d.data() as AjusteVentaCorte);
    }
    let resultado: ComisionVenta[] = [];
    await runTransaction(db, async tx => {
      const vs = await tx.get(ventaRef);
      if (!vs.exists()) throw new ErrorComisionVenta('No encontramos el ticket de esta venta.');
      const venta = { ...vs.data(), id: vs.id } as VentaRegistrada;
      if (venta.estado !== 'completada') throw new ErrorComisionVenta('La venta está cancelada; no se puede asignar una comisión.');
      if (Array.isArray(venta.comisionesVenta) && venta.comisionesVenta.length) throw new ErrorComisionVenta('Esta venta ya tiene una comisión asignada.');
      const base = datos.concepto === 'publico' ? venta.totales.total : datos.concepto === 'inscripcion' ? venta.totales.baseSinIva : null;
      if ((datos.concepto === 'publico' || datos.concepto === 'inscripcion') && Math.abs((base ?? 0) - (datos.base ?? 0)) > 0.01) throw new ErrorComisionVenta('Cambió la venta mientras asignabas la comisión. Revisa el monto y vuelve a intentarlo.');
      const periodoKey = datos.concepto === 'reparacion' ? null : periodoDeVenta(venta);
      const asignaciones = datos.asignaciones.map(a => ({ ...a, monto: r2(a.monto) }));
      if (asignaciones.some(a => a.monto <= 0)) throw new ErrorComisionVenta('El monto de cada comisión debe ser de al menos un centavo.');
      const staffRefs = asignaciones.map(a => doc(db, 'nominaEmpleados', a.empleadoId));
      const staffSnaps = await Promise.all(staffRefs.map(r => tx.get(r)));
      const empleados = staffSnaps.map(s => {
        if (!s.exists()) throw new ErrorComisionVenta('Uno de los usuarios ya no aparece en Nómina. Actualiza la lista.');
        const e = normalizarEmpleado(s.id, s.data());
        if (!empleadosPermitidos(e)) throw new ErrorComisionVenta(`${e.nombre} ya no está activo en Nómina o no tiene un cargo permitido.`);
        return e;
      });
      const periodoRefs = datos.concepto === 'reparacion' ? [] : empleados.map(e => doc(db, 'nominaPeriodos', clavePeriodo(e.id, periodoKey!)));
      const periodoSnaps = await Promise.all(periodoRefs.map(r => tx.get(r)));
      const periodos = periodoSnaps.map((s, i) => {
        const e = empleados[i];
        const p = s.exists() ? normalizarPeriodoNomina(s.id, s.data()) : null;
        if (p && (p.estadoNomina === 'pagado' || p.estadoPago.estado === 'pagada')) throw new ErrorComisionVenta(`La nómina de ${e.nombre} de esa semana ya se pagó; no se puede agregar la comisión.`);
        return p;
      });

      let turnoRef: ReturnType<typeof doc> | null = null;
      let turnoData: TurnoCaja | null = null;
      let movimientos: MovimientoEfectivo[] = [];
      if (datos.concepto === 'reparacion') {
        turnoRef = doc(db, COLECCION_TURNOS, venta.turnoId || idTurno(venta.fechaDia, venta.caja));
        const turnoSnap = await tx.get(turnoRef);
        if (!turnoSnap.exists() || turnoSnap.data().estado !== 'abierta') throw new ErrorComisionVenta('La caja de esta venta ya se cerró; la salida de reparación no se puede registrar.');
        const turno = turnoSnap.data() as TurnoCaja;
        turnoData = turno;
        const vsFecha = ventasDeTurno(ventasTurno, venta.caja, venta.fechaDia);
        const ajustes = ajustesTurno.filter(a => a.caja === venta.caja);
        if (turno.numVentas !== vsFecha.length || (turno.numAjustesVenta ?? 0) !== ajustes.length) throw new ErrorComisionVenta('Cambió el movimiento de la caja mientras registrabas el pago. Inténtalo de nuevo.');
        const corte = calcularCorte(turno, vsFecha, ajustes);
        const total = totalDe(asignaciones);
        if (total > corte.efectivoEsperado + 0.001) throw new ErrorComisionVenta(`No hay efectivo suficiente para pagar la reparación. En caja hay ${corte.efectivoEsperado.toLocaleString('es-MX', { style: 'currency', currency: 'MXN' })}.`);
        movimientos = Array.isArray(turno.movimientos) ? [...turno.movimientos] : [];
        if (movimientos.some(m => m.id === `comision-reparacion-${folio}`)) throw new ErrorComisionVenta('El pago de reparación ya está registrado en el corte.');
      }

      const fecha = venta.fechaLocal || `${venta.fechaDia}T12:00:00`;
      resultado = asignaciones.map((a, i) => ({
        id: `comision-${folio}-${a.empleadoId}`,
        empleadoId: empleados[i].id,
        empleadoNombre: empleados[i].nombre,
        empleadoCargo: empleados[i].cargo,
        concepto: datos.concepto,
        monto: a.monto,
        porcentaje: datos.porcentaje,
        base,
        fecha,
        periodoKey,
        formaPago: datos.concepto === 'reparacion' ? 'efectivo' : 'nomina'
      }));

      if (periodoKey) {
        resultado.forEach((c, i) => {
          tx.set(periodoRefs[i], periodoConComision(empleados[i], periodoKey, periodos[i], venta, c, new Date()));
          const ajusteId = `comision-venta-${c.id}`;
          tx.set(doc(db, 'nominaHistorialAjustes', ajusteId), {
            id: ajusteId,
            empleadoId: c.empleadoId,
            periodoKey,
            concepto: `Comisión (${new Date(c.fecha).toLocaleDateString('es-MX')})`,
            campo: 'agregado',
            valorAnterior: 0,
            valorNuevo: c.monto,
            motivo: `Asignada desde el ticket ${folio}${desde}`,
            usuarioAdminNombre: perfil.nombre,
            fecha: new Date().toISOString()
          });
        });
      } else if (turnoRef && turnoData) {
        movimientos.push({
          id: `comision-reparacion-${folio}`,
          tipo: 'retiro',
          monto: totalDe(asignaciones),
          motivo: `Comisión de reparación · ${asignaciones.map((_, i) => empleados[i].nombre).join(', ')} · ticket ${folio}${desde}`,
          por: { uid: perfil.uid, nombre: perfil.nombre, rol: perfil.rol },
          fecha: new Date().toISOString(),
          folioVenta: folio,
          comisionVentaId: resultado[0]?.id
        });
        tx.update(turnoRef, { movimientos });
      }
      tx.update(ventaRef, { comisionesVenta: resultado });
      const totalComision = totalDe(asignaciones);
      const registro = nuevoRegistroActividad(
        perfil,
        datos.concepto === 'reparacion' ? 'caja' : 'nomina',
        'asignar_comision_venta',
        conOrigen(`${descripcionConcepto[datos.concepto]} en ticket ${folio}: $${totalComision.toFixed(2)} para ${resultado.map(c => c.empleadoNombre).join(', ')}${desde}`, equipo),
        equipo
      );
      tx.set(doc(db, 'auditoria', registro.id), registro);
    });
    return { error: null, comisiones: resultado };
  } catch (e) {
    return { error: errorDe(e), comisiones: null };
  }
}

export interface PlanCancelacionComisionesVenta {
  comisiones: ComisionVenta[];
  guardar: () => void;
}

/** Lee filas de nómina antes de que la transacción empiece a escribir. */
export async function prepararCancelacionComisionesVenta(
  tx: Transaction,
  db: Firestore,
  venta: VentaRegistrada,
  perfil: PerfilUsuario,
  motivo: string,
  equipo: string,
  ahora: string
): Promise<PlanCancelacionComisionesVenta> {
  const comisiones = Array.isArray(venta.comisionesVenta) ? venta.comisionesVenta as ComisionVenta[] : [];
  const porPeriodo = new Map<string, ComisionVenta[]>();
  for (const c of comisiones.filter(x => x.formaPago === 'nomina' && !x.cancelada)) {
    if (!c.periodoKey) continue;
    const k = clavePeriodo(c.empleadoId, c.periodoKey);
    porPeriodo.set(k, [...(porPeriodo.get(k) ?? []), c]);
  }
  const lecturas = await Promise.all([...porPeriodo.keys()].map(k => tx.get(doc(db, 'nominaPeriodos', k))));
  const cambios: { id: string; datos: Record<string, unknown>; comisiones: ComisionVenta[] }[] = [];
  [...porPeriodo.entries()].forEach(([id, cs], i) => {
    const snap = lecturas[i];
    if (!snap.exists()) return;
    const p = normalizarPeriodoNomina(snap.id, snap.data());
    if (p.estadoNomina === 'pagado' || p.estadoPago.estado === 'pagada') return;
    const ids = new Set(cs.map(c => c.id));
    const conceptos = p.conceptos.filter(f => !f.comisionVentaId || !ids.has(f.comisionVentaId));
    if (conceptos.length === p.conceptos.length) return;
    const recalculados = calcularTotales(conceptos);
    const cambiosEstado = p.estadoNomina === 'validado_admin'
      ? { estadoNomina: 'correccion_solicitada', validacionAdmin: null, comentarioCorreccion: `Se canceló el ticket ${venta.folio}; revisa la nómina y vuelve a enviarla.` }
      : {};
    cambios.push({ id, datos: documentoPeriodo(p, { conceptos, ...recalculados, ...cambiosEstado }), comisiones: cs.filter(c => ids.has(c.id) && p.conceptos.some(f => f.comisionVentaId === c.id)) });
  });
  const canceladas = comisiones.map(c => c.cancelada ? c : { ...c, cancelada: { por: perfil.nombre, en: ahora, motivo: motivo.trim() } });
  return {
    comisiones: canceladas,
    guardar: () => cambios.forEach((c, i) => {
      tx.set(doc(db, 'nominaPeriodos', c.id), c.datos);
      c.comisiones.forEach((comision, j) => {
        const id = `comision-cancel-${comision.id}`;
        tx.set(doc(db, 'nominaHistorialAjustes', id), {
          id,
          empleadoId: comision.empleadoId,
          periodoKey: comision.periodoKey,
          concepto: `Comisión (${new Date(comision.fecha).toLocaleDateString('es-MX')})`,
          campo: 'eliminado',
          valorAnterior: comision.monto,
          valorNuevo: 0,
          motivo: `Ticket ${venta.folio} cancelado: ${motivo.trim()}`,
          usuarioAdminNombre: perfil.nombre,
          fecha: ahora
        });
        const registro = nuevoRegistroActividad(
          perfil,
          'nomina',
          'cancelar_comision_venta',
          conOrigen(`Comisión de ${comision.empleadoNombre} ($${comision.monto.toFixed(2)}) retirada de la nómina de ${comision.periodoKey} por cancelación del ticket ${venta.folio}`, equipo),
          equipo,
          new Date(new Date(ahora).getTime() + i + j + 1)
        );
        tx.set(doc(db, 'auditoria', registro.id), registro);
      });
    })
  };
}
