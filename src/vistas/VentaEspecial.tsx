// Depositar saldo a favor o vender una tarjeta de regalo en la caja: cada uno
// es su propio ticket (una venta normal) pagado con dinero. Ver
// venta/ventaEspecial.ts.
import { useState, type FormEvent } from 'react';
import { AccionesModal, MarcoModal, useEnvio } from './Modal';
import { db } from '../firebase';
import { equipoActual } from '../plataforma';
import { fechaLocal, leerMonto, type IdCaja } from '../caja/turno';
import { registrarVenta, type VentaRegistrada } from '../venta/registrarVenta';
import { lineaDeposito, lineaTarjeta, metodosVentaEspecial, puedeVentaEspecial } from '../venta/ventaEspecial';
import { nombreTipo, pideReferencia } from '../pagos/tipos';
import type { ClienteVenta } from '../venta/carrito';
import type { PerfilUsuario } from '../sesion/perfil';

const MXN = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' });

function Icono({ d }: { d: string }) {
  return <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} /></svg>;
}

/** Botones de la caja (solo Encargado y Administración). */
export function BotonesVentaEspecial({ rol, cliente, onElegir }: { rol: PerfilUsuario['rol']; cliente: ClienteVenta; onElegir: (t: 'deposito' | 'tarjeta') => void }) {
  if (!puedeVentaEspecial(rol)) return null;
  const sinPersona = cliente.tipo === 'publico' || !cliente.personaId;
  return (
    <>
      <button className="btn-mosaico" disabled={sinPersona} title={sinPersona ? 'Elige primero a la emprendedora o líder' : undefined} onClick={() => onElegir('deposito')}>
        <Icono d="M12 3v18M17 7H9.5a3 3 0 000 6h5a3 3 0 010 6H6M19 3v4M17 5h4" /> <span>Depositar saldo a favor</span>
      </button>
      <button className="btn-mosaico" onClick={() => onElegir('tarjeta')}>
        <Icono d="M3 8h18v12H3zM3 12h18M12 8v12M12 8c-2-4-6-4-6-1s6 1 6 1c2-4 6-4 6-1s-6 1-6 1" /> <span>Vender tarjeta de regalo</span>
      </button>
    </>
  );
}

export function VentaEspecialModal({ tipo, caja, hoy, cliente, saldo, perfil, onCerrar, onListo }: {
  tipo: 'deposito' | 'tarjeta';
  caja: IdCaja;
  hoy: string;
  cliente: ClienteVenta;
  /** Saldo a favor de hoy (solo para mostrarlo en el depósito). */
  saldo: number;
  perfil: PerfilUsuario;
  onCerrar: () => void;
  onListo: (v: VentaRegistrada) => void;
}) {
  const metodos = metodosVentaEspecial();
  const [monto, setMonto] = useState('');
  const [metodo, setMetodo] = useState(metodos[0] ?? 'efectivo');
  const [referencia, setReferencia] = useState('');
  const [para, setPara] = useState(cliente.tipo !== 'publico' ? cliente.nombre : '');
  const [venceEl, setVenceEl] = useState('');
  const { enviando, error, setError, enviar } = useEnvio();
  const conRef = pideReferencia(metodo);
  const esDeposito = tipo === 'deposito';

  function guardar(e?: FormEvent) {
    e?.preventDefault();
    const m = leerMonto(monto);
    if (m === null || m <= 0) return setError('Escribe un monto mayor a 0.');
    if (conRef && !referencia.trim()) return setError(`Escribe la referencia del pago con ${nombreTipo(metodo) ?? metodo}.`);
    if (!esDeposito && !para.trim()) return setError('Escribe para quién es la tarjeta.');
    void enviar(async () => {
      const linea = esDeposito ? lineaDeposito(m) : lineaTarjeta(m, para, venceEl || null);
      const r = await registrarVenta(db, {
        caja, fechaDia: hoy, cliente, carrito: [linea],
        pagos: [{ metodo, monto: m, referencia: conRef ? referencia.trim() : null }],
        recibido: m, cambio: 0, perfil, equipo: equipoActual()
      });
      if (!r.ok) return r.error;
      onListo(r.venta);
      return null;
    });
  }

  return (
    <MarcoModal titulo={esDeposito ? 'Depositar saldo a favor' : 'Vender tarjeta de regalo'} onCerrar={onCerrar} enviando={enviando} onEnviar={guardar} clase="venta-especial">
        <p className="muted small">
          {esDeposito
            ? <>Se cobra como un ticket normal: el dinero entra a la caja y al corte, y el monto se suma al saldo a favor de <strong>{cliente.nombre}</strong> (hoy tiene {MXN.format(saldo)}). Cuenta para su Plan MW hoy; cuando lo gaste, ya no cuenta otra vez.</>
            : <>Se cobra como un ticket normal y la tarjeta se crea con su código y su QR en el ticket. {cliente.tipo !== 'publico' ? <>Cuenta para el Plan MW de <strong>{cliente.nombre}</strong>.</> : 'A público general no cuenta para el Plan MW.'}</>}
        </p>
        <div className="rejilla-form">
          {!esDeposito && <label className="campo ancho-3"><span>Para quién *</span><input value={para} onChange={e => setPara(e.target.value)} maxLength={60} placeholder="Nombre de quien la recibe" /></label>}
          <label className="campo"><span>Monto *</span><input inputMode="decimal" value={monto} onChange={e => setMonto(e.target.value)} autoFocus placeholder="0.00" /></label>
          <label className="campo"><span>Cómo paga *</span>
            <select value={metodo} onChange={e => setMetodo(e.target.value)}>
              {metodos.map(mt => <option key={mt} value={mt}>{nombreTipo(mt) ?? mt}</option>)}
            </select>
          </label>
          {conRef && <label className="campo"><span>Referencia *</span><input value={referencia} onChange={e => setReferencia(e.target.value)} /></label>}
          {!esDeposito && <label className="campo"><span>Vence (opcional)</span><input type="date" value={venceEl} min={fechaLocal()} onChange={e => setVenceEl(e.target.value)} /></label>}
        </div>
        {error && <p className="error" role="alert">{error}</p>}
        <AccionesModal>
          <button type="button" className="btn" onClick={onCerrar} disabled={enviando}>Cancelar</button>
          <button type="submit" className="btn primario" disabled={enviando}>{enviando ? 'Cobrando…' : esDeposito ? 'Cobrar y depositar' : 'Cobrar y crear tarjeta'}</button>
        </AccionesModal>
    </MarcoModal>
  );
}
