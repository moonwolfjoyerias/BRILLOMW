// Detalle del ticket (Historial de ventas / Documentos → Tickets de venta):
// en qué fecha cuenta para Plan MW y, solo Administración, cambiarla para
// que cuente en otro periodo. La fecha real del ticket no cambia.
import { useEffect, useState } from 'react';
import { doc, getDoc } from '../datos/firestore';
import { db } from '../firebase';
import { equipoActual } from '../plataforma';
import type { PerfilUsuario } from '../sesion/perfil';
import type { VentaRegistrada } from '../venta/registrarVenta';
import { COL_COMPRAS, idCompraVenta, type CompraVenta } from '../compras/modelo';
import { cuentaConBrillo, diaTienda } from '../compras/puntos';
import {
  cambiarFechaPlanMW, MAX_MOTIVO_FECHA, mediodiaTienda, mesesDe, nombreMes, pagadosEnMeses, textoAvisoPagado,
  textoMesSinRecalculo, textoMovimiento, textoPeriodo
} from '../compras/fechaPlanMW';
import { leerArbol } from '../arbol/fuente';
import type { Miembro } from '../arbol/modelo';
import { AccionesModal, MarcoModal } from './Modal';

/** "17 dic 2026" */
export function fechaCorta(iso: string): string {
  const d = diaTienda(iso);
  if (!d) return '';
  const [a, m, dd] = d.split('-').map(Number);
  return new Date(a, m - 1, dd).toLocaleDateString('es-MX', { day: 'numeric', month: 'short', year: 'numeric' });
}

/** Etiqueta "Fecha Plan MW cambiada" (también en Emprendedoras y Líderes). */
export function EtiquetaFechaManual({ compra }: { compra: Pick<CompraVenta, 'fechaCuentaManual'> | null | undefined }) {
  const m = compra?.fechaCuentaManual;
  if (!m) return null;
  return <span className="chip pendiente" title={`Cambiada por ${m.por}: ${m.motivo}. Antes contaba el ${fechaCorta(m.fechaAntes)}.`}>Fecha Plan MW cambiada</span>;
}

export function FechaPlanMWTicket({ venta, perfil, alCambiar, compraInicial = null }: { venta: VentaRegistrada; perfil: PerfilUsuario; alCambiar?: () => void; /** Para pruebas: la compra ya leída. */ compraInicial?: CompraVenta | null }) {
  const [compra, setCompra] = useState<CompraVenta | null>(compraInicial);
  const [abierta, setAbierta] = useState(false);
  const [vuelta, setVuelta] = useState(0);
  const pid = venta.cliente.tipo !== 'publico' ? venta.cliente.personaId : null;
  useEffect(() => {
    if (!pid || venta.estado !== 'completada') return;
    let vivo = true;
    getDoc(doc(db, COL_COMPRAS, idCompraVenta(venta.folio)))
      .then(s => { if (vivo) setCompra(s.exists() ? (s.data() as CompraVenta) : null); })
      .catch(() => undefined);
    return () => { vivo = false; };
  }, [venta.folio, venta.estado, pid, vuelta]);

  if (!compra || compra.tipo !== 'venta' || compra.estado !== 'confirmada' || !compra.fechaCuenta) return null;
  const admin = perfil.rol === 'admin';
  // Solo Administración ve el renglón; los demás solo ven si la fecha se cambió.
  if (!admin && !compra.fechaCuentaManual) return null;
  return (
    <div className="fecha-plan-mw">
      <p className="small">
        <span>Cuenta para Plan MW el: <strong>{fechaCorta(compra.fechaCuenta)}</strong> ({textoPeriodo(compra.fechaCuenta)})</span>{' '}
        <EtiquetaFechaManual compra={compra} />
      </p>
      {compra.fechaCuentaManual && <p className="muted small">Fecha del ticket: {fechaCorta(venta.fechaLocal)}. Motivo: {compra.fechaCuentaManual.motivo} ({compra.fechaCuentaManual.por})</p>}
      {admin && <button type="button" className="btn mini" onClick={() => setAbierta(true)}>Cambiar fecha para Plan MW</button>}
      {abierta && admin && (
        <VentanaFechaPlanMW venta={venta} compra={compra} perfil={perfil} onCerrar={() => setAbierta(false)}
          onListo={() => { setAbierta(false); setVuelta(n => n + 1); alCambiar?.(); }} />
      )}
    </div>
  );
}

function VentanaFechaPlanMW({ venta, compra, perfil, onCerrar, onListo }: { venta: VentaRegistrada; compra: CompraVenta; perfil: PerfilUsuario; onCerrar: () => void; onListo: () => void }) {
  const [dia, setDia] = useState(diaTienda(compra.fechaCuenta));
  const [motivo, setMotivo] = useState('');
  const [miembros, setMiembros] = useState<Miembro[] | null>(null);
  const [usuario, setUsuario] = useState('');
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [avisos, setAvisos] = useState<string[]>([]);

  useEffect(() => {
    let vivo = true;
    leerArbol().then(a => { if (vivo) setMiembros(a.miembros); }).catch(() => { if (vivo) setMiembros([]); });
    getDoc(doc(db, 'personas', compra.personaId)).then(s => { if (vivo && s.exists()) setUsuario(String(s.data().usuario ?? '')); }).catch(() => undefined);
    return () => { vivo = false; };
  }, [compra.personaId]);

  const guardar = async (quitar: boolean) => {
    setEnviando(true);
    setError(null);
    const r = await cambiarFechaPlanMW(db, venta.folio, { dia: quitar ? null : dia, motivo, pagados: textoPagados(quitar ? venta.fechaLocal : destino) }, perfil, equipoActual());
    setEnviando(false);
    if (r.error) return setError(r.error);
    if (r.avisos.length) { setAvisos(r.avisos); return; }
    onListo();
  };

  const destino = /^\d{4}-\d{2}-\d{2}$/.test(dia) ? mediodiaTienda(dia) : '';
  const persona = { id: compra.personaId, usuario, nombre: compra.personaNombre };
  const pagadosPara = (hacia: string) => (miembros && hacia ? pagadosEnMeses(miembros, persona, mesesDe(compra.fechaCuenta, hacia)) : []);
  const textoPagados = (hacia: string) => pagadosPara(hacia).map(p => `${nombreMes(p.mk)}: ${p.nombres.join(', ')}`).join('; ');
  const pagados = pagadosPara(destino);
  const viejos = destino ? mesesDe(compra.fechaCuenta, destino).filter(mk => !cuentaConBrillo(mk)) : [];
  const motivoOk = motivo.trim().length > 0;

  if (avisos.length) {
    return (
      <MarcoModal titulo="Fecha para Plan MW" onCerrar={onListo} sinConfirmar>
        <p className="aviso-ok" role="status">La fecha se guardó.</p>
        <div className="aviso-pendiente" role="alert">{avisos.map(a => <p key={a}>{a}</p>)}</div>
        <AccionesModal><button type="button" className="btn primario" onClick={onListo}>Entendido</button></AccionesModal>
      </MarcoModal>
    );
  }

  return (
    <MarcoModal titulo={`Cambiar fecha para Plan MW · Ticket ${venta.folio}`} onCerrar={onCerrar} enviando={enviando} sinConfirmarGuardar
      onEnviar={e => { e.preventDefault(); void guardar(false); }}>
      <p className="muted small">
        {compra.personaNombre}. Solo cambia en qué periodo cuenta para Plan MW (puntos, rango, comisiones, constancia y rifa).
        La fecha del ticket ({fechaCorta(venta.fechaLocal)}), el corte, los reportes y el ticket impreso no cambian.
      </p>
      <p className="small">Hoy cuenta el <strong>{fechaCorta(compra.fechaCuenta)}</strong> ({textoPeriodo(compra.fechaCuenta)}).</p>
      <label className="campo">
        <span>Nueva fecha para Plan MW</span>
        <input type="date" value={dia} onChange={e => setDia(e.target.value)} required />
      </label>
      <label className="campo">
        <span>Motivo (obligatorio)</span>
        <textarea value={motivo} maxLength={MAX_MOTIVO_FECHA} rows={2} onChange={e => setMotivo(e.target.value)} placeholder="Ej. Pagó el 15 pero el ticket se registró el 16" required />
        <span className="muted small">{motivo.length}/{MAX_MOTIVO_FECHA}</span>
      </label>
      {destino && <p className="cambio-periodo" aria-live="polite"><strong>{textoMovimiento(compra.fechaCuenta, destino)}</strong></p>}
      {miembros === null && <p className="muted small">Revisando si el periodo ya está pagado…</p>}
      {pagados.map(p => <p key={p.mk} className="aviso-pendiente" role="alert">{textoAvisoPagado(p)}</p>)}
      {viejos.map(mk => <p key={mk} className="aviso-pendiente">{textoMesSinRecalculo(mk)}</p>)}
      {error && <p className="error" role="alert">{error}</p>}
      <AccionesModal>
        {compra.fechaCuentaManual && (
          <button type="button" className="btn" disabled={enviando || !motivoOk} title={motivoOk ? '' : 'Escribe el motivo'} onClick={() => void guardar(true)}>
            Quitar fecha manual
          </button>
        )}
        <button type="button" className="btn" onClick={onCerrar} disabled={enviando}>Cancelar</button>
        <button type="submit" className="btn primario" disabled={enviando || !motivoOk || !destino}>{enviando ? 'Guardando…' : 'Guardar fecha'}</button>
      </AccionesModal>
    </MarcoModal>
  );
}
