// Caja → Concesiones: lo que deben las e/l que se llevaron piezas a crédito.
// Lista de las abiertas (persona, fecha, total, abonado, saldo) con buscador
// por nombre o teléfono; "Registrar abono" (solo con la caja abierta, solo
// en dinero) con su propio ticket; Administración cancela con motivo y pasa
// las concesiones de antes. Ver src/concesiones/.
import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { db } from '../firebase';
import type { PerfilUsuario } from '../sesion/perfil';
import { FolioVenta } from './FolioVenta';
import { leerMonto, type IdCaja } from '../caja/turno';
import { pideReferencia, tiposPago } from '../pagos/tipos';
import { usePersonas } from '../pagina/persona';
import { equipoActual } from '../plataforma';
import { anchoGuardado, imprimirTicket } from '../venta/imprimir';
import { TicketAbono, TicketPagoPersona } from '../venta/Ticket';
import {
  agruparPorPersona, deudaDe, filtrarConcesiones, problemaPagoPersona, puedeDevolverConcesion, repartirPago, textoReparto,
  type Concesion, type ConcesionAnterior, type GrupoPersona
} from '../concesiones/modelo';
import { RegresoPiezasConcesion } from './RegresoPiezasConcesion';
import {
  cancelarConcesion, pasarConcesionesAnteriores, recibirPagoPersona, registrarAbono, useConcesionesAbiertas, useConcesionesDe, vistaPreviaConcesionesAnteriores,
  type TicketAbono as DatosTicketAbono, type TicketPagoPersona as DatosTicketPagoPersona
} from '../concesiones/acciones';
import { MarcoModal, useEnvio } from './Modal';
import { PasarAEmprendedora, SeccionReventa, aRenglones, problemaRenglones, type RenglonEnPantalla } from './ReventaConcesion';
import { abonosPorFolio, renglonesLlenos, textoLeCuenta, type AbonoDeTitular } from '../concesiones/reventa';
import { useReventaAbonos } from '../concesiones/acciones';

const MXN = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' });
const $ = (n: number) => MXN.format(n);
const fecha = (iso: string) => (iso ? new Date(iso).toLocaleDateString('es-MX', { day: 'numeric', month: 'short', year: 'numeric' }) : '');

/** Formas de pago de un abono: solo las que son dinero (efectivo, tarjeta, transferencia…). */
const metodosAbono = () => tiposPago().filter(t => t.activo && t.esDinero);

export function Concesiones({ perfil, caja, fechaDia, cajaAbierta }: { perfil: PerfilUsuario; caja: IdCaja; fechaDia: string; cajaAbierta: boolean }) {
  const lista = useConcesionesAbiertas(db);
  const personas = usePersonas();
  const [q, setQ] = useState('');
  const [abonar, setAbonar] = useState<Concesion | null>(null);
  const [cancelar, setCancelar] = useState<Concesion | null>(null);
  const [regreso, setRegreso] = useState<Concesion | null>(null);
  const [pasar, setPasar] = useState(false);
  const [ticket, setTicket] = useState<DatosTicketAbono | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [abiertos, setAbiertos] = useState<Set<string>>(new Set());
  const [pagoPersona, setPagoPersona] = useState<GrupoPersona<Concesion> | null>(null);
  const [ticketPersona, setTicketPersona] = useState<DatosTicketPagoPersona | null>(null);
  const [abonosDe, setAbonosDe] = useState<{ personaId: string; personaNombre: string } | null>(null);
  const esAdmin = perfil.rol === 'admin';

  if (lista.estado === 'cargando') return <p className="muted">Cargando concesiones…</p>;
  if (lista.estado === 'error') return <p className="error" role="alert">No se pudieron consultar las concesiones. Revisa la conexión.</p>;
  const telefonos = personas.estado === 'listo' ? Object.fromEntries(personas.personas.map(p => [p.id, p.telefono])) : {};
  const grupos = agruparPorPersona(filtrarConcesiones(lista.concesiones, q, telefonos));
  const alternar = (k: string) => setAbiertos(s => { const n = new Set(s); if (n.has(k)) n.delete(k); else n.add(k); return n; });
  const debenEnTotal = deudaDe(lista.concesiones);

  return (
    <section className="concesiones">
      {aviso && <p className="aviso-ok" role="status">{aviso}</p>}
      <div className="concesiones-cabeza">
        <div>
          <h2>Concesiones abiertas</h2>
          <p className="muted small">Piezas que se llevaron a crédito. Los abonos entran al corte de la caja como «Abonos a concesión»; no cuentan para Plan MW, comisiones ni rangos.</p>
        </div>
        <div className="concesiones-total"><span>Por cobrar</span><strong>{$(debenEnTotal)}</strong><span className="muted small">{lista.concesiones.length} abiertas</span></div>
      </div>
      <div className="concesiones-barra">
        <input type="search" value={q} onChange={e => setQ(e.target.value)} placeholder="Buscar por nombre o teléfono" aria-label="Buscar concesión por nombre o teléfono" />
        {esAdmin && <button className="btn" onClick={() => setPasar(true)}>Pasar concesiones anteriores</button>}
      </div>
      {!cajaAbierta && <p className="nota-apartado small">Para recibir abonos, abre esta caja primero (pestaña Cobrar).</p>}
      {!grupos.length ? (
        <p className="muted">{q ? 'Ninguna concesión abierta coincide con la búsqueda.' : 'No hay concesiones abiertas.'}</p>
      ) : (
        <ul className="concesiones-personas">
          {grupos.map(g => {
            const k = g.personaId || g.personaNombre;
            const abierto = abiertos.has(k);
            return (
              <li key={k} className={abierto ? 'concesion-persona abierta' : 'concesion-persona'}>
                <div className="concesion-persona-fila">
                  <button type="button" className="concesion-persona-boton" aria-expanded={abierto} onClick={() => alternar(k)}>
                    <span className="concesion-persona-nombre">
                      <strong>{g.personaNombre}</strong>
                      {telefonos[g.personaId] && <span className="muted small">{telefonos[g.personaId]}</span>}
                    </span>
                    <span className="concesion-persona-dato"><span className="muted small">Abiertas</span>{g.abiertas}</span>
                    <span className="concesion-persona-dato"><span className="muted small">Desde</span>{fecha(g.masVieja)}</span>
                    <span className="concesion-persona-dato deuda"><span className="muted small">Debe</span><strong>{$(g.deuda)}</strong></span>
                    <span className="concesion-persona-flecha" aria-hidden="true">{abierto ? '▾' : '▸'}</span>
                  </button>
                  {esAdmin && <button className="btn mini" onClick={() => setAbonosDe({ personaId: g.personaId, personaNombre: g.personaNombre })}>Abonos</button>}
                  <button className="btn primario mini" disabled={!cajaAbierta} title={cajaAbierta ? undefined : 'Abre la caja para recibir pagos'} onClick={() => setPagoPersona(g)}>Recibir pago</button>
                </div>
                {abierto && (
                  <div className="tabla-desplazable">
                    <table className="tabla concesiones-tabla">
                      <thead>
                        <tr><th>Folio</th><th>Fecha</th><th>Venta</th><th className="num">Total</th><th className="num">Abonado</th><th className="num">Saldo</th><th /></tr>
                      </thead>
                      <tbody>
                        {g.concesiones.map(c => (
                          <tr key={c.id}>
                            <td className="small">{c.id}</td>
                            <td>{fecha(c.fecha)}</td>
                            <td className="small"><FolioVenta folio={c.folioVenta} perfil={perfil} /><span className="muted small bloque">{c.piezas.length} pieza{c.piezas.length === 1 ? '' : 's'}</span></td>
                            <td className="num">{$(c.total)}</td>
                            <td className="num">{$(c.pagado)}<span className="muted small bloque">{c.abonos.length} abono{c.abonos.length === 1 ? '' : 's'}</span></td>
                            <td className="num"><strong>{$(c.saldo)}</strong></td>
                            <td className="acciones-fila">
                              <button className="btn mini" disabled={!cajaAbierta} title={cajaAbierta ? undefined : 'Abre la caja para recibir abonos'} onClick={() => setAbonar(c)}>Abonar a esta</button>
                              {puedeDevolverConcesion(perfil.rol) && <button className="btn mini" onClick={() => setRegreso(c)}>Regresó piezas</button>}
                              {esAdmin && <button className="btn mini" onClick={() => setCancelar(c)}>Cancelar</button>}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {pagoPersona && (
        <RecibirPagoPersona g={pagoPersona} perfil={perfil} caja={caja} fechaDia={fechaDia} onCerrar={() => setPagoPersona(null)}
          onListo={t => { setPagoPersona(null); setTicketPersona(t); setAviso(`Pago ${t.folioAbono} de ${t.personaNombre}: ${$(t.monto)}. ${t.deudaQueda > 0 ? `Sigue debiendo ${$(t.deudaQueda)}.` : 'Ya no debe nada en concesiones.'}`); }} />
      )}
      {ticketPersona && <ImprimirPagoPersona t={ticketPersona} onCerrar={() => setTicketPersona(null)} />}
      {abonosDe && (
        <MarcoModal titulo={`Abonos de ${abonosDe.personaNombre}`} onCerrar={() => setAbonosDe(null)} sinConfirmar clase="modal-amplio">
          <AbonosTitular personaId={abonosDe.personaId} personaNombre={abonosDe.personaNombre} perfil={perfil} onAviso={m => { setAbonosDe(null); setAviso(m); }} />
        </MarcoModal>
      )}
      {abonar && (
        <RegistrarAbono c={abonar} perfil={perfil} caja={caja} fechaDia={fechaDia} onCerrar={() => setAbonar(null)}
          onListo={t => { setAbonar(null); setTicket(t); setAviso(`Abono ${t.folioAbono} de ${t.personaNombre}: ${$(t.monto)}. ${t.liquidada ? 'La concesión quedó pagada.' : `Queda ${$(t.saldoQueda)}.`}`); }} />
      )}
      {regreso && <RegresoPiezasConcesion c={regreso} perfil={perfil} onCerrar={() => setRegreso(null)} onListo={m => { setRegreso(null); setAviso(m); }} />}
      {cancelar && <CancelarConcesion c={cancelar} perfil={perfil} onCerrar={() => setCancelar(null)} onListo={m => { setCancelar(null); setAviso(m); }} />}
      {pasar && <PasarAnteriores perfil={perfil} onCerrar={() => setPasar(false)} onListo={m => { setPasar(false); setAviso(m); }} />}
      {ticket && <ImprimirAbono t={ticket} onCerrar={() => setTicket(null)} />}
    </section>
  );
}

function RegistrarAbono({ c, perfil, caja, fechaDia, onCerrar, onListo }: { c: Concesion; perfil: PerfilUsuario; caja: IdCaja; fechaDia: string; onCerrar: () => void; onListo: (t: DatosTicketAbono) => void }) {
  const metodos = metodosAbono();
  const [monto, setMonto] = useState('');
  const [metodo, setMetodo] = useState(metodos[0]?.id ?? 'efectivo');
  const [referencia, setReferencia] = useState('');
  const [ventaDe, setVentaDe] = useState<RenglonEnPantalla[]>([]);
  const { enviando, error, setError, enviar } = useEnvio();
  const m = leerMonto(monto);
  const problemaVenta = ventaDe.length ? problemaRenglones(ventaDe, m ?? 0, c.personaId) : null;

  function guardar(e: FormEvent) {
    e.preventDefault();
    if (m === null || !(m > 0)) return setError('Escribe cuánto abona, por ejemplo 500.');
    if (m > c.saldo + 0.005) return setError(`El abono no puede ser mayor que el saldo (${$(c.saldo)}).`);
    if (problemaVenta) return setError(problemaVenta);
    void enviar(async () => {
      const r = await registrarAbono(db, {
        concesionId: c.id, monto: m, metodo, referencia, caja, fechaDia, perfil, equipo: equipoActual(),
        metodosDinero: metodos.map(t => t.id), pideReferencia, ventaDe: renglonesLlenos(aRenglones(ventaDe))
      });
      if (!r.ok) return r.error;
      onListo(r.ticket);
      return null;
    });
  }

  return (
    <MarcoModal titulo={`Abono de ${c.personaNombre}`} onCerrar={onCerrar} enviando={enviando} onEnviar={guardar}>
      <dl className="totales">
        <dt>Concesión de la venta</dt><dd><FolioVenta folio={c.folioVenta} perfil={perfil} /> · {fecha(c.fecha)}</dd>
        <dt>Total</dt><dd>{$(c.total)}</dd>
        <dt>Abonado</dt><dd>{$(c.pagado)}</dd>
        <dt className="total">Saldo</dt><dd className="total">{$(c.saldo)}</dd>
      </dl>
      <label className="campo">
        <span>Monto del abono (máximo {$(c.saldo)})</span>
        <input inputMode="decimal" value={monto} onChange={e => setMonto(e.target.value)} placeholder="0.00" autoFocus />
      </label>
      <div className="acciones izq">
        <button type="button" className="btn mini" onClick={() => setMonto(String(c.saldo))}>Liquidar ({$(c.saldo)})</button>
      </div>
      <label className="campo">
        <span>Forma de pago</span>
        <select value={metodo} onChange={e => setMetodo(e.target.value)}>
          {metodos.map(t => <option key={t.id} value={t.id}>{t.nombre}</option>)}
        </select>
      </label>
      {pideReferencia(metodo) && (
        <label className="campo">
          <span>Número de referencia *</span>
          <input value={referencia} onChange={e => setReferencia(e.target.value)} placeholder="Núm. de referencia" />
        </label>
      )}
      {m !== null && m > 0 && m <= c.saldo + 0.005 && <p className="resumen-cobro">Después del abono queda {$(Math.max(0, Math.round((c.saldo - m) * 100) / 100))}</p>}
      <SeccionReventa titularId={c.personaId} disponible={m ?? 0} renglones={ventaDe} onCambio={setVentaDe} />
      {error && <p className="error" role="alert">{error}</p>}
      <button type="submit" className="btn primario ancho" disabled={enviando || !!problemaVenta}>{enviando ? 'Guardando…' : 'Registrar abono'}</button>
    </MarcoModal>
  );
}

/** "Recibir pago" a nombre de la persona: se reparte de la concesión más vieja a la más nueva. */
function RecibirPagoPersona({ g, perfil, caja, fechaDia, onCerrar, onListo }: { g: GrupoPersona<Concesion>; perfil: PerfilUsuario; caja: IdCaja; fechaDia: string; onCerrar: () => void; onListo: (t: DatosTicketPagoPersona) => void }) {
  const metodos = metodosAbono();
  const [monto, setMonto] = useState(String(g.deuda));
  const [metodo, setMetodo] = useState(metodos[0]?.id ?? 'efectivo');
  const [referencia, setReferencia] = useState('');
  const { enviando, error, setError, enviar } = useEnvio();
  const m = leerMonto(monto);
  const problema = m === null ? 'Escribe cuánto paga, por ejemplo 500.' : problemaPagoPersona(g.deuda, m, metodo, metodos.map(t => t.id));
  const reparto = !problema && m !== null ? repartirPago(g.concesiones, m) : [];
  const [ventaDe, setVentaDe] = useState<RenglonEnPantalla[]>([]);
  const problemaVenta = ventaDe.length ? problemaRenglones(ventaDe, m ?? 0, g.personaId) : null;

  function guardar(e: FormEvent) {
    e.preventDefault();
    if (problema || m === null) return setError(problema);
    if (problemaVenta) return setError(problemaVenta);
    void enviar(async () => {
      const r = await recibirPagoPersona(db, {
        concesionIds: g.concesiones.map(c => c.id), monto: m, metodo, referencia, caja, fechaDia, perfil, equipo: equipoActual(),
        metodosDinero: metodos.map(t => t.id), pideReferencia, esperado: reparto, ventaDe: renglonesLlenos(aRenglones(ventaDe))
      });
      if (!r.ok) return r.error;
      onListo(r.ticket);
      return null;
    });
  }

  return (
    <MarcoModal titulo={`Pago de ${g.personaNombre}`} onCerrar={onCerrar} enviando={enviando} onEnviar={guardar}>
      <dl className="totales">
        <dt>Concesiones abiertas</dt><dd>{g.abiertas}</dd>
        <dt className="total">Debe en total</dt><dd className="total">{$(g.deuda)}</dd>
      </dl>
      <label className="campo">
        <span>Monto del pago (máximo {$(g.deuda)})</span>
        <input inputMode="decimal" value={monto} onChange={e => setMonto(e.target.value)} placeholder="0.00" autoFocus />
      </label>
      <label className="campo">
        <span>Forma de pago</span>
        <select value={metodo} onChange={e => setMetodo(e.target.value)}>
          {metodos.map(t => <option key={t.id} value={t.id}>{t.nombre}</option>)}
        </select>
      </label>
      {pideReferencia(metodo) && (
        <label className="campo">
          <span>Número de referencia *</span>
          <input value={referencia} onChange={e => setReferencia(e.target.value)} placeholder="Núm. de referencia" />
        </label>
      )}
      {reparto.length > 0 ? (
        <div className="reparto-pago">
          <p className="small"><strong>Así se reparte</strong> (primero la más vieja):</p>
          <ul>{reparto.map(r => <li key={r.concesionId}>{textoReparto(r, $)}</li>)}</ul>
          <p className="resumen-cobro">Después del pago debe {$(Math.max(0, Math.round((g.deuda - (m ?? 0)) * 100) / 100))}</p>
        </div>
      ) : monto.trim() && problema ? <p className="nota-apartado small">{problema}</p> : null}
      <SeccionReventa titularId={g.personaId} disponible={m ?? 0} renglones={ventaDe} onCambio={setVentaDe} />
      {error && <p className="error" role="alert">{error}</p>}
      <button type="submit" className="btn primario ancho" disabled={enviando || !!problema || !!problemaVenta}>{enviando ? 'Guardando…' : `Recibir ${m && !problema ? $(m) : 'pago'}`}</button>
    </MarcoModal>
  );
}

function ImprimirPagoPersona({ t, onCerrar }: { t: DatosTicketPagoPersona; onCerrar: () => void }) {
  const ticket: ReactNode = <TicketPagoPersona t={t} ancho={anchoGuardado()} />;
  return (
    <MarcoModal titulo={`Ticket del pago ${t.folioAbono}`} onCerrar={onCerrar} sinConfirmar>
      <div className="vista-ticket">{ticket}</div>
      <div className="acciones">
        <button className="btn primario" onClick={() => void imprimirTicket(anchoGuardado())}>Imprimir ticket</button>
      </div>
      {createPortal(<div className="ticket-impresion" aria-hidden="true">{ticket}</div>, document.body)}
    </MarcoModal>
  );
}

function CancelarConcesion({ c, perfil, onCerrar, onListo }: { c: Concesion; perfil: PerfilUsuario; onCerrar: () => void; onListo: (m: string) => void }) {
  const [motivo, setMotivo] = useState('');
  const { enviando, error, enviar } = useEnvio();
  return (
    <MarcoModal titulo={`Cancelar concesión de ${c.personaNombre}`} onCerrar={onCerrar} enviando={enviando}
      onEnviar={e => { e.preventDefault(); void enviar(async () => { const err = await cancelarConcesion(db, c, motivo, perfil, equipoActual()); if (!err) onListo(`Concesión ${c.folioVenta} cancelada.`); return err; }); }}>
      <p>Saldo pendiente: <strong>{$(c.saldo)}</strong> (venta {c.folioVenta}).</p>
      <p className="nota-apartado small">Las piezas NO regresan solas al inventario: si regresaron, ingrésalas aparte. La cancelación queda en Actividad.</p>
      <label className="campo">
        <span>Motivo *</span>
        <textarea rows={2} maxLength={300} value={motivo} onChange={e => setMotivo(e.target.value)} />
      </label>
      {error && <p className="error" role="alert">{error}</p>}
      <button type="submit" className="btn peligro ancho" disabled={enviando || !motivo.trim()}>Cancelar concesión</button>
    </MarcoModal>
  );
}

function PasarAnteriores({ perfil, onCerrar, onListo }: { perfil: PerfilUsuario; onCerrar: () => void; onListo: (m: string) => void }) {
  const [vista, setVista] = useState<ConcesionAnterior[] | null>(null);
  const [errorCarga, setErrorCarga] = useState<string | null>(null);
  const { enviando, error, enviar } = useEnvio();
  useEffect(() => {
    vistaPreviaConcesionesAnteriores(db).then(setVista).catch(() => setErrorCarga('No se pudieron revisar las ventas. Revisa la conexión.'));
  }, []);
  const validas = (vista ?? []).filter(c => !c.problema);
  return (
    <MarcoModal titulo="Pasar concesiones anteriores" clase="modal-amplio" onCerrar={onCerrar} enviando={enviando}
      onEnviar={e => { e.preventDefault(); void enviar(async () => { const r = await pasarConcesionesAnteriores(db, vista ?? [], perfil, equipoActual()); if (!r.ok) return r.error; onListo(`Se pasaron ${r.creadas} concesiones anteriores.`); return null; }); }}>
      <p className="muted small">Ventas cobradas antes con el método «Concesión» o «Crédito» que todavía no tienen su concesión. Esto es solo una vista previa: no se crea nada hasta que confirmes. No cambia ventas, cortes ni stock.</p>
      {errorCarga ? <p className="error" role="alert">{errorCarga}</p> : !vista ? <p className="muted">Revisando ventas…</p> : !vista.length ? <p className="muted">No hay concesiones anteriores por pasar.</p> : (
        <div className="tabla-desplazable">
          <table className="tabla">
            <thead><tr><th>Persona</th><th>Folio</th><th>Fecha</th><th className="num">Monto</th><th /></tr></thead>
            <tbody>
              {vista.map(c => (
                <tr key={c.folio} className={c.problema ? 'muted' : undefined}>
                  <td>{c.personaNombre}</td><td className="small">{c.folio}</td><td>{fecha(c.fecha)}</td><td className="num">{$(c.monto)}</td>
                  <td className="small">{c.problema ?? 'Se crea abierta'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {error && <p className="error" role="alert">{error}</p>}
      <button type="submit" className="btn primario ancho" disabled={enviando || !validas.length}>
        {validas.length ? `Crear ${validas.length} concesion${validas.length === 1 ? '' : 'es'} abierta${validas.length === 1 ? '' : 's'} (${$(validas.reduce((s, c) => s + c.monto, 0))})` : 'Nada que pasar'}
      </button>
    </MarcoModal>
  );
}

export function ImprimirAbono({ t, onCerrar }: { t: DatosTicketAbono; onCerrar: () => void }) {
  const ticket: ReactNode = <TicketAbono t={t} ancho={anchoGuardado()} />;
  return (
    <MarcoModal titulo={`Ticket del abono ${t.folioAbono}`} onCerrar={onCerrar} sinConfirmar>
      <div className="vista-ticket">{ticket}</div>
      <div className="acciones">
        <button className="btn primario" onClick={() => void imprimirTicket(anchoGuardado())}>Imprimir ticket</button>
      </div>
      {createPortal(<div className="ticket-impresion" aria-hidden="true">{ticket}</div>, document.body)}
    </MarcoModal>
  );
}

/**
 * Abonos de la titular (todas sus concesiones, juntos por folio) y a quién
 * le cuentan como compra. Administración: "Pasar a emprendedora".
 */
export function AbonosTitular({ personaId, personaNombre, perfil, onAviso }: { personaId: string; personaNombre: string; perfil: PerfilUsuario; onAviso?: (m: string) => void }) {
  const e = useConcesionesDe(db, personaId);
  const asignados = useReventaAbonos(db, personaId);
  const [pasar, setPasar] = useState<{ abono: AbonoDeTitular; ellaMisma: boolean } | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  if (e.estado !== 'listo' || !asignados) return e.estado === 'error' ? <p className="error small">No se pudieron leer sus abonos.</p> : <p className="muted small">Cargando abonos…</p>;
  const abonos = abonosPorFolio(e.concesiones);
  if (!abonos.length) return <p className="muted small">Todavía no tiene abonos.</p>;
  const esAdmin = perfil.rol === 'admin';
  return (
    <div className="abonos-titular">
      {aviso && <p className="aviso-ok" role="status">{aviso}</p>}
      <ul className="historial">
        {abonos.map(a => {
          const r = asignados.get(a.folioAbono);
          const asignado = r?.asignado ?? 0;
          return (
            <li key={a.folioAbono}>
              <div className="fila-titulo">
                <span><strong>{a.folioAbono}</strong> · {fecha(a.fecha)} · venta {a.foliosVenta.join(', ')}
                  <span className="muted small bloque">{r?.renglones.length ? textoLeCuenta(r.renglones, $) : 'Sin emprendedora: no cuenta para nadie'}</span>
                </span>
                <strong>{$(a.monto)}</strong>
              </div>
              {esAdmin && asignado < a.monto - 0.005 && (
                <span className="en-linea">
                  <button className="btn mini" onClick={() => setPasar({ abono: a, ellaMisma: false })}>Pasar a emprendedora</button>
                  <button className="btn mini" onClick={() => setPasar({ abono: a, ellaMisma: true })}>Le cuenta a ella misma</button>
                </span>
              )}
            </li>
          );
        })}
      </ul>
      {pasar && (
        <PasarAEmprendedora titularId={personaId} titularNombre={personaNombre} abono={pasar.abono} ellaMisma={pasar.ellaMisma} asignado={asignados.get(pasar.abono.folioAbono)?.asignado ?? 0} perfil={perfil}
          onCerrar={() => setPasar(null)} onListo={m => { setPasar(null); if (onAviso) onAviso(m); else setAviso(m); }} />
      )}
    </div>
  );
}

/** Ficha de la persona (Emprendedoras y Líderes): lo que debe en concesiones y su historial. */
export function FichaConcesiones({ personaId, perfil, nombre = '' }: { personaId: string; perfil?: PerfilUsuario; nombre?: string }) {
  const e = useConcesionesDe(db, personaId);
  if (e.estado !== 'listo') return e.estado === 'error' ? <p className="error small">No se pudieron leer sus concesiones.</p> : null;
  if (!e.concesiones.length) return null;
  const debe = deudaDe(e.concesiones);
  return (
    <section className="ficha-concesiones">
      <h3>Concesiones: {debe > 0 ? <span className="debe">debe {$(debe)}</span> : <span className="pagada">al corriente</span>}</h3>
      <ul className="historial">
        {e.concesiones.map(c => (
          <li key={c.id}>
            <strong>{fecha(c.fecha)} · venta <FolioVenta folio={c.folioVenta} perfil={perfil} /></strong> · total {$(c.total)} · abonado {$(c.pagado)} ·{' '}
            {c.estado === 'abierta' ? <strong>saldo {$(c.saldo)}</strong> : c.estado === 'pagada' ? 'pagada' : c.estado === 'devuelta' ? 'devuelta (regresó todas las piezas)' : `cancelada (${c.motivoCancelacion ?? ''})`}
            <span className="muted small bloque">
              {c.piezas.map(p => p.nombre).join(', ')}
              {c.abonos.length > 0 && ` · Abonos: ${c.abonos.map(a => `${a.folioAbono} ${$(a.monto)} (${fecha(a.fecha)})`).join(', ')}`}
              {(c.devoluciones ?? []).length > 0 && ` · Regresó: ${(c.devoluciones ?? []).map(d => `${d.piezas.length} pieza${d.piezas.length === 1 ? '' : 's'} ${$(d.monto)} (${fecha(d.fecha)}${d.yaEnInventario ? ', piezas ya estaban en inventario' : ''})`).join(', ')}`}
            </span>
          </li>
        ))}
      </ul>
      {perfil?.rol === 'admin' && e.concesiones.some(c => c.abonos.length) && (
        <details className="abonos-ficha">
          <summary>Abonos y a quién le cuentan</summary>
          <AbonosTitular personaId={personaId} personaNombre={nombre || e.concesiones[0].personaNombre} perfil={perfil} />
        </details>
      )}
    </section>
  );
}
