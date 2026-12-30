// Historial de ventas de la caja: buscar un ticket por folio, por día o por
// clienta, reimprimirlo, regresar al inventario las piezas de su cambio
// físico y (solo Administración, el mismo día y con la caja abierta)
// cancelarlo. Lee solo lo que se busca: un día, un folio, o un documento
// por mes del historial de esa clienta.
import { BotonTicketWhatsapp } from './BotonTicketWhatsapp';
import { recalcularCompraTicket, useSaldoCuentaGlobal } from '../venta/saldoCuenta';
import { anularTicket, marcarNoDuplicado, quedarmeCon, useDuplicados, type ParDuplicado } from '../venta/duplicados';
import { AccionesModal, MarcoModal } from './Modal';
import { useState } from 'react';
import { collection, doc, getDoc, getDocs, query, where } from '../datos/firestore';
import { db } from '../firebase';
import { equipoActual } from '../plataforma';
import type { PerfilUsuario } from '../sesion/perfil';
import { buscarPersonas, nombreCompleto, usePersonas, type Persona } from '../pagina/persona';
import { fechaLocal, nombreCaja } from '../caja/turno';
import { COLECCION_VENTAS, type VentaRegistrada } from '../venta/registrarVenta';
import { COL_TICKETS_PERSONA, filtrarTickets, mesesEntre, type ResumenTicket } from '../venta/historial';
import { cancelarVenta, leerVenta, puedeCancelarVentas } from '../venta/accionesVenta';
import { RegresarInventarioModal } from './RegresarInventario';
import { piezasPorRegresar } from '../venta/cambios';
import { Ticket, type AnchoTicket } from '../venta/Ticket';
import { anchoGuardado, imprimirTicket } from '../venta/imprimir';
import { fechaTicket } from '../venta/ticketFormato';
import { devolucionesCancelacion } from '../venta/devolucion';
import { EditarTicket } from './EditarTicket';
import { FechaPlanMWTicket } from './FechaPlanMWTicket';
import { CertificadoPorFolio } from './CertificadoGarantia';
import { puedeEditarVentas } from '../venta/editarVenta';

const MXN = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' });
const dinero = (n: number) => MXN.format(n);
const haceMeses = (n: number) => {
  const d = new Date();
  d.setMonth(d.getMonth() - n, 1);
  return fechaLocal(d);
};

interface Fila { folio: string; fechaLocal: string; cliente: string; total: number; estado: string; piezas: number }

export function HistorialVentas({ perfil }: { perfil: PerfilUsuario }) {
  const hoy = fechaLocal();
  const [modo, setModo] = useState<'dia' | 'folio' | 'clienta'>('dia');
  const [dia, setDia] = useState(hoy);
  const [folio, setFolio] = useState('');
  const [persona, setPersona] = useState<Persona | null>(null);
  const [desde, setDesde] = useState(haceMeses(2));
  const [hasta, setHasta] = useState(hoy);
  const [texto, setTexto] = useState('');
  const [filas, setFilas] = useState<Fila[] | null>(null);
  const [abierta, setAbierta] = useState<VentaRegistrada | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [buscando, setBuscando] = useState(false);

  async function buscar() {
    setBuscando(true);
    setError(null);
    try {
      if (modo === 'folio') {
        const v = await leerVenta(db, folio);
        if (!v) setError('No hay ninguna venta con ese folio.');
        else setAbierta(v);
        setFilas(null);
      } else if (modo === 'dia') {
        const s = await getDocs(query(collection(db, COLECCION_VENTAS), where('fechaDia', '==', dia)));
        setFilas(s.docs.map(d => d.data() as VentaRegistrada).sort((a, b) => b.folio.localeCompare(a.folio)).map(v => ({
          folio: v.folio, fechaLocal: v.fechaLocal, cliente: v.cliente.nombre, total: v.totales.total, estado: v.estado, piezas: v.totales.piezas
        })));
      } else {
        if (!persona) return setError('Elige a la emprendedora o líder.');
        if (desde > hasta) return setError('"Desde" debe ser antes de "Hasta".');
        // Un documento por mes con el resumen de sus tickets.
        const meses = mesesEntre(desde, hasta);
        const docs = await Promise.all(meses.map(m => getDoc(doc(db, COL_TICKETS_PERSONA, `${persona.id}__${m}`))));
        const tickets = docs.flatMap(s => (s.exists() ? (s.data().tickets as ResumenTicket[]) : []));
        setFilas(filtrarTickets(tickets, desde, hasta, texto).map(t => ({
          folio: t.folio, fechaLocal: t.fechaLocal, cliente: nombreCompleto(persona), total: t.total, estado: t.estado, piezas: t.piezas.reduce((s, p) => s + p.cantidad, 0)
        })));
      }
    } catch {
      setError('No se pudo buscar. Revisa la conexión.');
    } finally {
      setBuscando(false);
    }
  }

  return (
    <section className="historial-ventas">
      {perfil.rol === 'admin' && <AvisoDobles perfil={perfil} />}
      <nav className="pestanas" aria-label="Buscar por">
        <button className={modo === 'dia' ? 'nav-boton activo' : 'nav-boton'} onClick={() => { setModo('dia'); setFilas(null); }}>Por día</button>
        <button className={modo === 'folio' ? 'nav-boton activo' : 'nav-boton'} onClick={() => { setModo('folio'); setFilas(null); }}>Por folio</button>
        <button className={modo === 'clienta' ? 'nav-boton activo' : 'nav-boton'} onClick={() => { setModo('clienta'); setFilas(null); }}>Por emprendedora / líder</button>
      </nav>
      <form className="filtros-estadisticas" onSubmit={e => { e.preventDefault(); void buscar(); }}>
        {modo === 'dia' && <label className="campo"><span>Día</span><input type="date" value={dia} max={hoy} onChange={e => setDia(e.target.value)} /></label>}
        {modo === 'folio' && <label className="campo"><span>Folio del ticket</span><input value={folio} onChange={e => setFolio(e.target.value)} placeholder="26-200-000123" autoFocus /></label>}
        {modo === 'clienta' && (
          <>
            <ElegirPersona persona={persona} onElegir={setPersona} />
            <label className="campo"><span>Desde</span><input type="date" value={desde} max={hasta} onChange={e => setDesde(e.target.value)} /></label>
            <label className="campo"><span>Hasta</span><input type="date" value={hasta} max={hoy} onChange={e => setHasta(e.target.value)} /></label>
            <label className="campo"><span>Pieza o folio (opcional)</span><input value={texto} onChange={e => setTexto(e.target.value)} placeholder="Nombre o código" /></label>
          </>
        )}
        <button className="btn primario" type="submit" disabled={buscando}>{buscando ? 'Buscando…' : 'Buscar'}</button>
      </form>
      {error && <p className="error">{error}</p>}
      {filas && (
        filas.length ? (
          <ul className="lineas">
            {filas.map(f => (
              <li key={f.folio} className="linea">
                <button className="btn ancho izq" onClick={async () => setAbierta(await leerVenta(db, f.folio))}>
                  <strong>{f.folio}</strong>
                  <span className="muted small bloque">{fechaTicket(f.fechaLocal)} · {f.cliente} · {f.piezas} pza</span>
                  {f.estado === 'cancelada' && <span className="chip agotado">Cancelada</span>}
                </button>
                <strong className="linea-importe">{dinero(f.total)}</strong>
              </li>
            ))}
          </ul>
        ) : <p className="muted vacio">No hay ventas con esa búsqueda.</p>
      )}
      {abierta && <DetalleVenta venta={abierta} perfil={perfil} hoy={hoy} onCambio={setAbierta} onCerrar={() => setAbierta(null)} />}
    </section>
  );
}

function ElegirPersona({ persona, onElegir }: { persona: Persona | null; onElegir: (p: Persona | null) => void }) {
  const personas = usePersonas();
  const [q, setQ] = useState('');
  if (persona) {
    return (
      <div className="campo">
        <span>Emprendedora / líder</span>
        <span className="en-linea"><strong>{nombreCompleto(persona)}</strong><button type="button" className="btn mini" onClick={() => onElegir(null)}>Cambiar</button></span>
      </div>
    );
  }
  const resultados = personas.estado === 'listo' && q ? buscarPersonas(personas.personas, q).slice(0, 6) : [];
  return (
    <label className="campo">
      <span>Emprendedora / líder</span>
      <input value={q} onChange={e => setQ(e.target.value)} placeholder="Nombre o membresía" />
      {resultados.length > 0 && (
        <span className="resultados-cliente">
          {resultados.map(p => <button type="button" key={p.id} className="btn mini" onClick={() => { onElegir(p); setQ(''); }}>{nombreCompleto(p)}{p.usuario ? ` · ${p.usuario}` : ''}</button>)}
        </span>
      )}
    </label>
  );
}

export function DetalleVenta({ venta, perfil, hoy, onCambio, onCerrar, soloLectura = false }: {
  /** Solo consulta (Staff en Emprendedoras y Líderes): sin "Regresar al inventario". */
  soloLectura?: boolean;
  venta: VentaRegistrada;
  perfil: PerfilUsuario;
  hoy: string;
  onCambio: (v: VentaRegistrada) => void;
  onCerrar: () => void;
}) {
  const [ancho] = useState<AnchoTicket>(anchoGuardado);
  const [cancelando, setCancelando] = useState(false);
  const [devolver, setDevolver] = useState<string[] | null>(null);
  const [motivo, setMotivo] = useState('');
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const regresables = venta.cambioFisico ? piezasPorRegresar(venta.cambioFisico).length : 0;
  const [regresar, setRegresar] = useState(false);
  const [editando, setEditando] = useState(false);
  const [editado, setEditado] = useState(false);
  const [certificado, setCertificado] = useState<string | null>(null);
  const ediciones = (venta as VentaRegistrada & { ediciones?: { por: string; en: string; motivo: string; cambios: string[] }[] }).ediciones ?? [];
  const recargar = async () => { const v = await leerVenta(db, venta.folio); if (v) onCambio(v); };

  return (
    <div className="modal-fondo">
      <div className="modal modal-ticket" role="dialog" aria-modal="true" aria-label={`Venta ${venta.folio}`}>
        <div className="modal-cabeza">
          <h2>Venta {venta.folio}</h2>
          <div className="modal-cabeza-botones"><div className="modal-ranura" /><button className="btn" onClick={onCerrar}>Cerrar</button></div>
        </div>
        {devolver && <div className="aviso-ok" role="status"><strong>Venta cancelada. No olvides:</strong><ul>{devolver.map(t => <li key={t}>{t}</li>)}</ul></div>}
        {venta.estado === 'cancelada' && venta.cancelada && <p className="error">Cancelada por {venta.cancelada.por} ({fechaTicket(venta.cancelada.en)}): {venta.cancelada.motivo}</p>}
        {editado && <div className="aviso-ok" role="status">Ticket actualizado. Puedes reimprimirlo.</div>}
        {perfil.rol === 'admin' && venta.estado === 'completada' && venta.pagos.some(p => p.metodo === 'saldo_favor') && (
          <SaldoCuentaTicket venta={venta} perfil={perfil} onCambio={() => void recargar()} />
        )}
        <FechaPlanMWTicket venta={venta} perfil={perfil} />
        {ediciones.length > 0 && (
          <details className="ediciones-ticket">
            <summary>Editado {ediciones.length} {ediciones.length === 1 ? 'vez' : 'veces'} (último: {ediciones[ediciones.length - 1].por}, {fechaTicket(ediciones[ediciones.length - 1].en)})</summary>
            <ul>{ediciones.map((ed, i) => <li key={i}><strong>{ed.por}</strong> · {fechaTicket(ed.en)} — {ed.motivo}<ul>{ed.cambios.map(c => <li key={c} className="small">{c}</li>)}</ul></li>)}</ul>
          </details>
        )}
        {editando && <EditarTicket venta={venta} perfil={perfil} onCerrar={() => setEditando(false)} onListo={v => { setEditando(false); setEditado(true); onCambio(v); }} onComision={onCambio} />}
        <div className="ticket-vista"><Ticket venta={venta} ancho={ancho} onVerCertificado={setCertificado} /></div>
        {certificado && <CertificadoPorFolio folio={certificado} onCerrar={() => setCertificado(null)} />}
        {error && <p className="error">{error}</p>}
        {regresar && <RegresarInventarioModal perfil={perfil} folio={venta.folio} onCerrar={() => setRegresar(false)} onListo={() => void recargar()} />}
        {cancelando ? (
          <form className="campo" onSubmit={async e => {
            e.preventDefault();
            setEnviando(true);
            // Del día y con la caja abierta: cancelación normal. Si no (otro día o caja cerrada), se anula con ajuste al corte de hoy.
            let err = venta.fechaDia === hoy ? await cancelarVenta(db, venta.folio, motivo, hoy, perfil, equipoActual()) : 'otro día';
            if (err && /otro día|ya se cerró|Solo se cancelan/.test(err)) err = await anularTicket(db, venta.folio, motivo, perfil, equipoActual());
            setEnviando(false);
            if (err) return setError(err);
            setCancelando(false);
            setDevolver(devolucionesCancelacion(venta));
            await recargar();
          }}>
            <div className="devolucion-cancelar">
              <strong>Al cancelar, hay que devolver:</strong>
              <ul>{devolucionesCancelacion(venta).map(t => <li key={t}>{t}</li>)}</ul>
            </div>
            <span>¿Por qué se cancela? Las piezas regresan al inventario, sale del corte y deja de contar para el Plan MW.</span>
            <textarea rows={2} value={motivo} onChange={e => setMotivo(e.target.value)} autoFocus />
            <AccionesModal>
              <button type="button" className="btn" onClick={() => setCancelando(false)}>Volver</button>
              <button type="submit" className="btn peligro-lleno" disabled={enviando}>{enviando ? 'Cancelando…' : 'Cancelar venta'}</button>
            </AccionesModal>
          </form>
        ) : (
          <AccionesModal>
            {!soloLectura && venta.estado === 'completada' && regresables > 0 && (
              <button className="btn" disabled={enviando} onClick={() => setRegresar(true)}>Regresar al inventario ({regresables})</button>
            )}
            {venta.estado === 'completada' && puedeEditarVentas(perfil.rol) && (
              <button className="btn" onClick={() => { setEditado(false); setEditando(true); }}>Editar ticket</button>
            )}
            {venta.estado === 'completada' && puedeCancelarVentas(perfil.rol) && (
              <button className="btn peligro" onClick={() => setCancelando(true)}>Cancelar venta</button>
            )}
            <BotonTicketWhatsapp venta={venta} perfil={perfil} />
            <button className="btn primario" onClick={() => imprimirTicket(ancho)}>Reimprimir ticket</button>
          </AccionesModal>
        )}
      </div>
      <div className="ticket-impresion" aria-hidden="true"><Ticket venta={venta} ancho={ancho} /></div>
    </div>
  );
}

const pesosMx = (n: number) => n.toLocaleString('es-MX', { style: 'currency', currency: 'MXN' });

/** Administración: tickets dobles de pagos de la página (Caja en línea + Caja 1/2). */
export function AvisoDobles({ perfil }: { perfil: PerfilUsuario }) {
  const { pares, error, revisadas, recargar } = useDuplicados(db, true);
  const [abierto, setAbierto] = useState(false);
  if (error) return <p className="error small">{error}</p>;
  if (!pares) return <p className="muted small">Revisando tickets dobles de pagos de la página…</p>;
  if (!pares.length) return <p className="muted small">Sin tickets dobles: revisé {revisadas} ticket{revisadas === 1 ? '' : 's'} de la Caja en línea contra los de Caja 1 y 2.</p>;
  return (
    <>
      <div className="aviso-pendiente" role="status">
        <strong>Hay {pares.length} ticket{pares.length === 1 ? '' : 's'} que parece{pares.length === 1 ? '' : 'n'} repetido{pares.length === 1 ? '' : 's'}:</strong> la misma compra registrada dos veces (pagada en la página y cobrada otra vez en la tienda).
        {' '}<button className="btn primario mini" onClick={() => setAbierto(true)}>Revisar</button>
      </div>
      {abierto && <ModalDobles pares={pares} perfil={perfil} onCambio={recargar} onCerrar={() => setAbierto(false)} />}
    </>
  );
}

function TicketDelPar({ v, titulo, ocupado, onQuedar }: { v: VentaRegistrada; titulo: string; ocupado: boolean; onQuedar: () => void }) {
  return (
    <div className="tarjeta ticket-par">
      <p className="small muted">{titulo}</p>
      <strong>{v.folio}</strong>
      <p className="small">{nombreCaja(v.caja)} · {fechaTicket(v.fechaLocal)} · cobró {v.cobradoPor?.nombre ?? '—'}</p>
      <ul className="small">
        {v.lineas.map((l, i) => <li key={i}>{l.cantidad > 1 ? `${l.cantidad} × ` : ''}{l.descripcion} <strong>{pesosMx(l.importe)}</strong></li>)}
      </ul>
      <p className="small">Total <strong>{pesosMx(v.totales.total)}</strong> · {v.pagos.map(p => `${p.metodo === 'saldo_favor' ? 'saldo a favor' : p.metodo}${p.referencia ? ` (${p.referencia})` : ''} ${pesosMx(p.monto)}`).join(' · ')}</p>
      <button className="btn primario" disabled={ocupado} onClick={onQuedar}>Quedarme con este</button>
    </div>
  );
}


function ModalDobles({ pares, perfil, onCambio, onCerrar }: { pares: ParDuplicado[]; perfil: PerfilUsuario; onCambio: () => void; onCerrar: () => void }) {
  const [ocupado, setOcupado] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [confirmar, setConfirmar] = useState<{ par: ParDuplicado; conservar: 'linea' | 'caja' } | null>(null);
  const hacer = async (par: ParDuplicado, que: 'linea' | 'caja' | 'no') => {
    setOcupado(par.caja.folio);
    setError(null);
    const err = que === 'no' ? await marcarNoDuplicado(db, par) : await quedarmeCon(db, par, que, perfil, equipoActual());
    setOcupado(null);
    setConfirmar(null);
    if (err) return setError(err);
    const queda = que === 'linea' ? par.linea.folio : par.caja.folio;
    const sale = que === 'linea' ? par.caja.folio : par.linea.folio;
    setAviso(que === 'no' ? 'Listo: ese par ya no se volverá a sugerir.' : `Listo: se quedó el ticket ${queda} y el ${sale} quedó cancelado (sigue en el historial).`);
    onCambio();
  };
  return (
    <MarcoModal titulo="Tickets repetidos" onCerrar={onCerrar} sinConfirmar clase="modal-amplio">
      <p className="muted small">Cada par es la misma compra registrada dos veces. Elige el ticket que se queda: el otro se cancela (no se borra, queda en el historial como cancelado), sale de compras y ventas, y el corte de hoy lleva el ajuste.</p>
      {aviso && <p className="aviso-ok" role="status">{aviso}</p>}
      {error && <p className="error" role="alert">{error}</p>}
      {!pares.length && <p className="muted">Ya no hay tickets repetidos.</p>}
      <ul className="lista-dobles">
        {pares.map(par => (
          <li key={`${par.linea.folio}-${par.caja.folio}`} className="tarjeta">
            <strong>{par.caja.cliente.nombre}</strong>
            {par.porTotal && <p className="small">Mismo total y misma e/l, aunque las piezas se registraron distinto: revisa bien.</p>}
            {confirmar?.par === par ? (
              <div className="confirmar-peligro">
                <p>¿Quedarte con el ticket <strong>{confirmar.conservar === 'linea' ? par.linea.folio : par.caja.folio}</strong> y cancelar el <strong>{confirmar.conservar === 'linea' ? par.caja.folio : par.linea.folio}</strong>?</p>
                <div className="acciones">
                  <button className="btn" onClick={() => setConfirmar(null)} disabled={!!ocupado}>No</button>
                  <button className="btn primario" onClick={() => void hacer(par, confirmar.conservar)} disabled={!!ocupado}>{ocupado ? 'Guardando…' : 'Sí'}</button>
                </div>
              </div>
            ) : (
              <>
                <div className="par-tickets">
                  <TicketDelPar v={par.linea} titulo="Pagado en la página" ocupado={!!ocupado} onQuedar={() => setConfirmar({ par, conservar: 'linea' })} />
                  <TicketDelPar v={par.caja} titulo="Cobrado en la tienda" ocupado={!!ocupado} onQuedar={() => setConfirmar({ par, conservar: 'caja' })} />
                </div>
                <button className="btn mini" disabled={!!ocupado} onClick={() => void hacer(par, 'no')}>No es repetido</button>
              </>
            )}
          </li>
        ))}
      </ul>
    </MarcoModal>
  );
}

/** En un ticket pagado con saldo a favor: ¿eso cuenta para comisiones? (lo general o lo de este ticket). */
function SaldoCuentaTicket({ venta, perfil, onCambio }: { venta: VentaRegistrada; perfil: PerfilUsuario; onCambio: () => void }) {
  const general = useSaldoCuentaGlobal();
  const propio = (venta as VentaRegistrada & { saldoCuenta?: boolean | null }).saldoCuenta;
  const valor = typeof propio === 'boolean' ? (propio ? 'si' : 'no') : 'general';
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <label className="campo small">
      <span>Lo pagado con saldo a favor en este ticket ({pesosMx(venta.pagos.filter(p => p.metodo === 'saldo_favor').reduce((t, p) => t + p.monto, 0))})</span>
      <select value={valor} disabled={guardando} onChange={async e => {
        const v = e.target.value;
        setGuardando(true);
        const err = await recalcularCompraTicket(db, venta.folio, perfil, equipoActual(), v === 'general' ? null : v === 'si');
        setGuardando(false);
        setError(err);
        if (!err) onCambio();
      }}>
        <option value="general">Como lo general (hoy {general ? 'sí cuenta' : 'no cuenta'})</option>
        <option value="si">Sí cuenta para comisiones, rango y rifa</option>
        <option value="no">No cuenta</option>
      </select>
      {error && <span className="error small">{error}</span>}
    </label>
  );
}
