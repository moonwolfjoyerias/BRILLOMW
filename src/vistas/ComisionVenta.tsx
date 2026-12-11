// Asignar la comisión de un ticket: la ventana y sus cálculos. Se usa al
// terminar la venta (Vender) y en Editar ticket. Las validaciones y el guardado
// están en venta/comisionesVenta.ts.
import { useState, type FormEvent } from 'react';
import { db } from '../firebase';
import { equipoActual } from '../plataforma';
import type { PerfilUsuario } from '../sesion/perfil';
import { useNomina } from '../nomina/acciones';
import { asignarComisionVenta, type ComisionVenta, type DatosComisionVenta, type OrigenComisionVenta, type TipoComisionVenta } from '../venta/comisionesVenta';
import type { VentaRegistrada } from '../venta/registrarVenta';
import { AccionesModal, MarcoModal } from './Modal';

const MXN = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' });
const dinero = (n: number) => MXN.format(n);

/** Quién recibió la comisión del ticket y cómo se paga (no se edita aquí). */
export function ResumenComisionVenta({ comisiones }: { comisiones: ComisionVenta[] }) {
  return (
    <p className="chip ok">{comisiones.map(c => `${c.empleadoNombre}: ${dinero(c.monto)}`).join(' · ')}{comisiones[0].formaPago === 'efectivo' ? ' · salida registrada en el corte' : ' · agregada a nómina'}.</p>
  );
}

export const baseComisionVenta = (venta: VentaRegistrada, concepto: TipoComisionVenta) =>
  concepto === 'publico' ? venta.totales.total : concepto === 'inscripcion' ? venta.totales.baseSinIva : null;

export function repartirComision(monto: number, ids: string[]) {
  const cent = Math.round((monto + Number.EPSILON) * 100);
  const base = Math.floor(cent / ids.length);
  let resto = cent - base * ids.length;
  return ids.map(empleadoId => {
    const parte = (base + (resto-- > 0 ? 1 : 0)) / 100;
    return { empleadoId, monto: parte };
  });
}

export function ModalComisionVenta({ venta, perfil, origen, onCerrar, onAsignada }: {
  venta: VentaRegistrada;
  perfil: PerfilUsuario;
  /** Desde dónde se asigna (queda en la bitácora). Sin valor: al terminar la venta. */
  origen?: OrigenComisionVenta;
  onCerrar: () => void;
  onAsignada: (comisiones: ComisionVenta[]) => void;
}) {
  const nomina = useNomina(db);
  const [concepto, setConcepto] = useState<TipoComisionVenta>(venta.cliente.tipo === 'publico' ? 'publico' : 'otro');
  const [porcentaje, setPorcentaje] = useState('10');
  const [monto, setMonto] = useState(() => dineroNumero((baseComisionVenta(venta, venta.cliente.tipo === 'publico' ? 'publico' : 'otro') ?? 0) * 0.1));
  const [seleccionados, setSeleccionados] = useState<string[]>([]);
  const [montosOtro, setMontosOtro] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);
  const base = baseComisionVenta(venta, concepto);
  const empleados = nomina.estado === 'listo'
    ? nomina.empleados.filter(e => e.estado === 'activo' && !e.fechaBaja && e.cuentaInternaId && ['staff', 'encargado', 'admin'].includes(e.cargo)).sort((a, b) => a.nombre.localeCompare(b.nombre))
    : [];
  const montoTotal = concepto === 'otro'
    ? seleccionados.reduce((s, id) => s + (Number(montosOtro[id]) || 0), 0)
    : Number(monto) || 0;

  const elegirConcepto = (nuevo: TipoComisionVenta) => {
    setConcepto(nuevo);
    setError(null);
    if (nuevo === 'publico' || nuevo === 'inscripcion') {
      setPorcentaje('10');
      setMonto(dineroNumero((baseComisionVenta(venta, nuevo) ?? 0) * 0.1));
    } else setMonto('');
  };
  const asignaciones = (): DatosComisionVenta['asignaciones'] => {
    if (concepto === 'otro') return seleccionados.map(empleadoId => ({ empleadoId, monto: Number(montosOtro[empleadoId]) || 0 }));
    return repartirComision(montoTotal, seleccionados);
  };
  const guardar = async (ev: FormEvent) => {
    ev.preventDefault();
    if (nomina.estado !== 'listo') { setError('No se pudo cargar la lista de Nómina. Revisa la conexión e inténtalo de nuevo.'); return; }
    if (!seleccionados.length) { setError('Selecciona al menos una persona del equipo.'); return; }
    const datos: DatosComisionVenta = {
      concepto,
      base,
      porcentaje: concepto === 'publico' || concepto === 'inscripcion' ? Number(porcentaje) : null,
      asignaciones: asignaciones()
    };
    setGuardando(true);
    const r = await asignarComisionVenta(db, venta.folio, datos, perfil, equipoActual(), origen);
    setGuardando(false);
    if (r.error || !r.comisiones) { setError(r.error ?? 'No se pudo guardar la comisión.'); return; }
    onAsignada(r.comisiones);
  };

  return (
    <MarcoModal titulo={`Asignar comisión · ${venta.folio}`} onCerrar={onCerrar} onEnviar={guardar} enviando={guardando} sinConfirmarGuardar>
      <label className="campo"><span>Concepto</span>
        <select value={concepto} onChange={e => elegirConcepto(e.target.value as TipoComisionVenta)}>
          <option value="publico">Venta al público</option>
          <option value="inscripcion">Inscripción</option>
          <option value="reparacion">Reparación · pago en efectivo</option>
          <option value="otro">Otro · monto manual</option>
        </select>
      </label>
      {(concepto === 'publico' || concepto === 'inscripcion') && (
        <>
          <p className="muted small">Base para comisión: <strong>{dinero(base ?? 0)}</strong>{concepto === 'inscripcion' ? ' antes de IVA' : ' total de la venta'}.</p>
          <label className="campo"><span>Porcentaje</span><input type="number" min="0.01" step="0.01" inputMode="decimal" value={porcentaje} onChange={e => {
            const v = e.target.value; setPorcentaje(v);
            if (Number.isFinite(Number(v))) setMonto(dineroNumero((base ?? 0) * Number(v) / 100));
          }} /></label>
          <label className="campo"><span>Monto total de comisión</span><input type="number" min="0.01" step="0.01" inputMode="decimal" value={monto} onChange={e => {
            const v = e.target.value; setMonto(v);
            if ((base ?? 0) > 0 && Number.isFinite(Number(v))) setPorcentaje(String(Math.round(Number(v) / (base ?? 1) * 10000) / 100));
          }} /></label>
        </>
      )}
      {concepto === 'reparacion' && <label className="campo"><span>Monto total a pagar ahora</span><input type="number" min="0.01" step="0.01" inputMode="decimal" value={monto} onChange={e => setMonto(e.target.value)} placeholder="Ej. 15" /></label>}
      {concepto === 'otro' && <p className="muted small">Escribe el monto que recibirá cada persona; no se calcula porcentaje.</p>}
      <fieldset className="piezas-liquidar">
        <legend>Personas del equipo</legend>
        {nomina.estado === 'cargando' && <p className="muted small">Cargando equipo…</p>}
        {nomina.estado === 'error' && <p className="error small">No se pudo cargar Nómina.</p>}
        {nomina.estado === 'listo' && !empleados.length && <p className="muted small">No hay usuarios activos de Staff, Encargado o Administración en Nómina.</p>}
        {empleados.map(e => {
          const activo = seleccionados.includes(e.id);
          return <label key={e.id} className="check comision-check">
            <input type="checkbox" checked={activo} onChange={ev => {
              setSeleccionados(actual => ev.target.checked ? [...actual, e.id] : actual.filter(id => id !== e.id));
              setError(null);
            }} />
            <span>{e.nombre} <small className="muted">· {e.cargo}</small></span>
            {concepto === 'otro' && activo && <input aria-label={`Monto para ${e.nombre}`} type="number" min="0.01" step="0.01" inputMode="decimal" value={montosOtro[e.id] ?? ''} placeholder="$" onChange={ev => setMontosOtro(actual => ({ ...actual, [e.id]: ev.target.value }))} />}
          </label>;
        })}
      </fieldset>
      {seleccionados.length > 0 && concepto !== 'otro' && <p className="muted small">Se divide en partes iguales: {dinero(montoTotal / seleccionados.length)} por persona.</p>}
      {seleccionados.length > 0 && concepto === 'otro' && <p className="muted small">Total manual: {dinero(montoTotal)}</p>}
      {concepto === 'reparacion' && <p className="muted small">Se registrará como salida de efectivo en el corte de esta caja.</p>}
      {error && <p className="error" role="alert">{error}</p>}
      <AccionesModal>
        <button type="button" className="btn" onClick={onCerrar} disabled={guardando}>Cancelar</button>
        <button type="submit" className="btn primario" disabled={guardando || nomina.estado !== 'listo'}>{guardando ? 'Guardando…' : 'Guardar comisión'}</button>
      </AccionesModal>
    </MarcoModal>
  );
}

function dineroNumero(n: number) {
  return n > 0 ? String(Math.round((n + Number.EPSILON) * 100) / 100) : '';
}
