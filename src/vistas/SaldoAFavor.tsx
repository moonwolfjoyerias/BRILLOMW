// Saldo a favor de una e/l en la caja: cuánto tiene, de dónde salió,
// imprimir su ticket y (Encargado/Admin) agregar saldo que no viene de una
// venta, por ejemplo una transferencia.
import { esCuentaCompartida } from '../sesion/actor';
import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { db } from '../firebase';
import { doc, onSnapshot } from '../datos/firestore';
import { COL_SALDOS } from '../venta/cambios';
import { equipoActual } from '../plataforma';
import type { PerfilUsuario } from '../sesion/perfil';
import type { ClienteVenta } from '../venta/carrito';
import { leerMonto } from '../caja/turno';
import { EncabezadoTienda, Fila, type AnchoTicket } from '../venta/Ticket';
import { fechaTicket } from '../venta/ticketFormato';
import { anchoGuardado } from '../venta/imprimir';
import {
  abonarSaldo,
  borrarMovimientoSaldo,
  cambiarFechaSaldo,
  editarMovimientoSaldo,
  partesDelSaldo,
  abonosRecientes,
  leerMovimientosSaldo,
  origenDe,
  ORIGENES_SALDO,
  puedeAbonarSaldo,
  type MovimientoSaldo,
  type OrigenSaldo,
  quitarSaldo, puedeQuitarSaldo,
} from '../venta/saldoAFavor';
import { AccionesModal, MarcoModal, useEnvio } from './Modal';

const MXN = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' });

export function TicketSaldoAFavor({ cliente, saldo, movimientos, confirmo, ancho }: {
  cliente: ClienteVenta;
  saldo: number;
  movimientos: MovimientoSaldo[];
  /** Usuario que confirma el saldo al imprimir. */
  confirmo: string;
  ancho: AnchoTicket;
}) {
  const abonos = abonosRecientes(movimientos);
  return (
    <div className={ancho === 58 ? 'ticket t58' : 'ticket'}>
      <EncabezadoTienda />
      <div className="t-espacio" />
      <div className="t-centro t-fuerte">SALDO A FAVOR</div>
      <div>Fecha: {fechaTicket(new Date().toISOString())}</div>
      <div className="t-linea" />
      <div className="t-fuerte">{cliente.nombre.toUpperCase()}</div>
      {cliente.membresia && <div>Membresía: {cliente.membresia}</div>}
      <div className="t-linea" />
      <div className="t-fuerte">Cómo tiene saldo a favor:</div>
      {abonos.length ? (
        abonos.map(m => (
          <div key={m.id} className="t-art">
            <Fila izq={ORIGENES_SALDO[origenDe(m) ?? 'otro']} der={MXN.format(m.monto)} />
            <div>{fechaTicket(m.fecha)}{m.folio ? ` · Ticket ${m.folio}` : ''}{m.referencia ? ` · Ref. ${m.referencia}` : ''}</div>
            {m.nota && <div>{m.nota}</div>}
            <div>Registró: {m.por}</div>
          </div>
        ))
      ) : (
        <div>Sin movimientos registrados.</div>
      )}
      <div className="t-linea" />
      <Fila izq="SALDO DISPONIBLE:" der={MXN.format(saldo)} fuerte />
      <div className="t-espacio" />
      <div>Confirmó: {confirmo}</div>
      <div className="t-espacio" />
      <div>Firma: ______________________</div>
    </div>
  );
}

export function SaldoAFavorModal({ cliente, saldo: saldoInicial, perfil, onImprimir, onCerrar, soloLectura = false }: {
  /** Solo consulta (Staff en Emprendedoras y Líderes): sin agregar saldo. */
  soloLectura?: boolean;
  cliente: ClienteVenta;
  saldo: number;
  perfil: PerfilUsuario;
  onImprimir: (ticket: ReactNode) => void;
  onCerrar: () => void;
}) {
  const [movs, setMovs] = useState<MovimientoSaldo[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [agregando, setAgregando] = useState(false);
  const [quitando, setQuitando] = useState(false);
  const personaId = cliente.personaId!;
  // El saldo en vivo: cambia en cuanto se agrega o se quita.
  const [saldo, setSaldo] = useState(saldoInicial);
  useEffect(() => onSnapshot(doc(db, COL_SALDOS, personaId), s => setSaldo(Number(s.exists() ? s.data().saldo : 0) || 0), () => {}), [personaId]);

  useEffect(() => {
    let vivo = true;
    leerMovimientosSaldo(db, personaId)
      .then(m => vivo && setMovs(m))
      .catch(() => vivo && setError('No se pudieron leer los movimientos. Revisa la conexión.'));
    return () => { vivo = false; };
  }, [personaId, saldo]);

  const ordenados = (movs ?? []).slice().sort((a, b) => b.fecha.localeCompare(a.fecha));
  const partes = movs ? partesDelSaldo(movs, saldo) : [];
  const [fechaDe, setFechaDe] = useState<string | null>(null);
  const [editandoMov, setEditandoMov] = useState<string | null>(null);
  const [borrando, setBorrando] = useState<string | null>(null);
  const [fechaNueva, setFechaNueva] = useState('');
  const recargar = () => leerMovimientosSaldo(db, personaId).then(setMovs).catch(() => {});

  return (
    <MarcoModal titulo={`Saldo a favor · ${cliente.nombre}`} onCerrar={onCerrar}>
      <p className="saldo-grande">{MXN.format(saldo)} <span className="muted small">disponible</span></p>
      {error && <p className="error">{error}</p>}
      {!movs && !error && <p className="muted">Cargando movimientos…</p>}
      {partes.length > 0 && (
        <>
          <h3>De dónde viene su saldo</h3>
          <ul className="lineas">
            {partes.map(p => (
              <li key={p.id} className="linea">
                <div>
                  <strong>{p.origen}</strong>
                  <span className="muted small bloque">{p.fecha ? fechaTicket(p.fecha) : 'Sin fecha'}{p.folio ? ` · Ticket ${p.folio}` : ''}</span>
                  {perfil.rol === 'admin' && p.editable && (fechaDe === p.id ? (
                    <span className="en-linea">
                      <input type="date" value={fechaNueva} onChange={e => setFechaNueva(e.target.value)} aria-label="Nueva fecha" />
                      <button type="button" className="btn mini primario" onClick={async () => {
                        const err = await cambiarFechaSaldo(db, p.id, fechaNueva, perfil);
                        if (err) return setError(err);
                        setFechaDe(null);
                        void recargar();
                      }}>Guardar fecha</button>
                      <button type="button" className="btn mini" onClick={() => setFechaDe(null)}>No</button>
                    </span>
                  ) : (
                    <button type="button" className="btn mini" onClick={() => { setFechaDe(p.id); setFechaNueva((p.fecha ?? '').slice(0, 10)); }}>Cambiar fecha</button>
                  ))}
                </div>
                <strong className="linea-importe">{MXN.format(p.monto)}</strong>
              </li>
            ))}
          </ul>
          <h3>Movimientos</h3>
        </>
      )}
      {movs && (
        ordenados.length ? (
          <>
          <p className="small muted">
            Desde {fechaTicket([...ordenados].reverse().find(m => m.tipo === 'abono')?.fecha ?? ordenados[ordenados.length - 1].fecha)} ·
            {' '}entró {MXN.format(ordenados.filter(m => m.tipo === 'abono').reduce((t, m) => t + m.monto, 0))} ·
            {' '}usó {MXN.format(ordenados.filter(m => m.tipo === 'uso').reduce((t, m) => t + m.monto, 0))}
            {ordenados.some(m => m.tipo === 'quitado') ? ` · quitado ${MXN.format(ordenados.filter(m => m.tipo === 'quitado').reduce((t, m) => t + m.monto, 0))}` : ''}
          </p>
          <ul className="lineas">
            {ordenados.map(m => (
              editandoMov === m.id ? (
                <li key={m.id} className="linea"><EditarMovimiento m={m} perfil={perfil} onListo={() => { setEditandoMov(null); void recargar(); }} /></li>
              ) : (
              <li key={m.id} className="linea">
                <div>
                  <strong>{m.tipo === 'abono' ? ORIGENES_SALDO[origenDe(m) ?? 'otro'] : m.tipo === 'uso' ? (m.folio ? `Se usó en el ticket ${m.folio}` : 'Se usó en una compra') : m.tipo === 'quitado' ? 'Quitado por Administración' : 'Ajuste'}</strong>
                  <span className="muted small bloque">
                    {fechaTicket(m.fecha)}{m.tipo !== 'uso' && m.folio ? ` · Ticket ${m.folio}` : ''}{m.referencia ? ` · Ref. ${m.referencia}` : ''} · {m.por}{m.nota ? ` · ${m.nota}` : ''}
                  </span>
                  {perfil.rol === 'admin' && (
                    <span className="en-linea">
                      <button type="button" className="btn mini" onClick={() => setEditandoMov(m.id)}>Editar</button>
                      {borrando === m.id ? (
                        <>
                          <span className="small">¿Borrar? El saldo se recalcula.</span>
                          <button type="button" className="btn mini peligro" onClick={async () => {
                            const err = await borrarMovimientoSaldo(db, m, perfil, equipoActual());
                            setBorrando(null);
                            if (err) return setError(err);
                            void recargar();
                          }}>Sí, borrar</button>
                          <button type="button" className="btn mini" onClick={() => setBorrando(null)}>No</button>
                        </>
                      ) : <button type="button" className="btn mini peligro" onClick={() => setBorrando(m.id)}>Borrar</button>}
                    </span>
                  )}
                </div>
                <strong className="linea-importe">{m.tipo === 'uso' || m.tipo === 'quitado' ? '−' : '+'}{MXN.format(m.monto)}</strong>
              </li>
              )
            ))}
          </ul>
          </>
        ) : <p className="muted">Todavía no tiene movimientos de saldo a favor.</p>
      )}
      {agregando ? (
        <AgregarSaldo cliente={cliente} perfil={perfil} onListo={() => setAgregando(false)} />
      ) : quitando ? (
        <QuitarSaldo cliente={cliente} saldo={saldo} perfil={perfil} onListo={() => setQuitando(false)} />
      ) : (
        <AccionesModal>
          {puedeQuitarSaldo(perfil) && saldo > 0 && <button className="btn peligro" onClick={() => setQuitando(true)}>Quitar saldo</button>}
          {!soloLectura && puedeAbonarSaldo(perfil) && <button className="btn" onClick={() => setAgregando(true)}>+ Agregar saldo a favor</button>}
          <button
            className="btn primario"
            disabled={!movs}
            onClick={() => onImprimir(<TicketSaldoAFavor cliente={cliente} saldo={saldo} movimientos={movs ?? []} confirmo={esCuentaCompartida(perfil) ? 'Staff' : perfil.nombre} ancho={anchoGuardado()} />)}
          >
            Imprimir ticket de saldo a favor
          </button>
        </AccionesModal>
      )}
    </MarcoModal>
  );
}

const ORIGENES_EDITABLES: Record<string, string> = { ...ORIGENES_SALDO, excedente: 'Pagó de más (transferencia)', edicion_ticket: 'Ajuste por edición de ticket' };

/** Administración edita un movimiento: tipo, monto, fecha, de dónde vino, ticket y nota (el saldo se recalcula). */
function EditarMovimiento({ m, perfil, onListo }: { m: MovimientoSaldo; perfil: PerfilUsuario; onListo: () => void }) {
  const [tipo, setTipo] = useState<'abono' | 'uso' | 'quitado'>(m.tipo === 'abono' || m.tipo === 'quitado' ? m.tipo : 'uso');
  const [monto, setMonto] = useState(String(m.monto));
  const [fecha, setFecha] = useState(String(m.fecha).slice(0, 10));
  const [origen, setOrigen] = useState(String(m.origen ?? (m.tipo === 'abono' ? origenDe(m) ?? 'otro' : '')));
  const [folio, setFolio] = useState(m.folio ?? '');
  const [nota, setNota] = useState(m.nota ?? '');
  const { enviando, error, enviar } = useEnvio();
  return (
    <div className="editar-movimiento" data-sin-confirmar>
      <label className="campo"><span>Tipo</span>
        <select value={tipo} onChange={e => setTipo(e.target.value as typeof tipo)}>
          <option value="abono">Entró saldo</option>
          <option value="uso">Se usó en una compra</option>
          <option value="quitado">Quitado por Administración</option>
        </select>
      </label>
      <label className="campo"><span>Monto</span><input inputMode="decimal" value={monto} onChange={e => setMonto(e.target.value)} /></label>
      <label className="campo"><span>Fecha</span><input type="date" value={fecha} onChange={e => setFecha(e.target.value)} /></label>
      {tipo === 'abono' && (
        <label className="campo"><span>De dónde vino</span>
          <select value={origen} onChange={e => setOrigen(e.target.value)}>
            {Object.entries(ORIGENES_EDITABLES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </label>
      )}
      <label className="campo"><span>Ticket (folio)</span><input value={folio} onChange={e => setFolio(e.target.value)} placeholder="26-200-000123" /></label>
      <label className="campo"><span>Nota</span><input value={nota} onChange={e => setNota(e.target.value)} maxLength={200} /></label>
      {error && <p className="error small">{error}</p>}
      <span className="en-linea">
        <button type="button" className="btn mini" onClick={onListo} disabled={enviando}>No guardar</button>
        <button type="button" className="btn mini primario" disabled={enviando} onClick={() => void enviar(async () => {
          const err = await editarMovimientoSaldo(db, m, { tipo, monto: leerMonto(monto) ?? 0, fecha, origen: tipo === 'abono' ? origen : '', folio, nota }, perfil, equipoActual());
          if (!err) onListo();
          return err;
        })}>{enviando ? 'Guardando…' : 'Guardar'}</button>
      </span>
    </div>
  );
}

function AgregarSaldo({ cliente, perfil, onListo }: { cliente: ClienteVenta; perfil: PerfilUsuario; onListo: () => void }) {
  const [monto, setMonto] = useState('');
  const [origen, setOrigen] = useState<OrigenSaldo>('transferencia');
  const [referencia, setReferencia] = useState('');
  const [nota, setNota] = useState('');
  const { enviando, error, setError, enviar } = useEnvio();
  function guardar(e: FormEvent) {
    e.preventDefault();
    const m = leerMonto(monto);
    if (m === null || m <= 0) return setError('Escribe un monto mayor a 0.');
    void enviar(async () => {
      const err = await abonarSaldo(db, { personaId: cliente.personaId!, nombre: cliente.nombre, monto: m, origen, referencia, nota }, perfil, equipoActual());
      if (!err) onListo();
      return err;
    });
  }
  return (
    <form className="formulario-saldo" onSubmit={guardar}>
      <h3>Agregar saldo a favor</h3>
      <div className="rejilla-form">
        <label className="campo"><span>Monto *</span><input inputMode="decimal" value={monto} onChange={e => setMonto(e.target.value)} autoFocus /></label>
        <label className="campo">
          <span>Cómo tiene el saldo *</span>
          <select value={origen} onChange={e => setOrigen(e.target.value as OrigenSaldo)}>
            {(Object.keys(ORIGENES_SALDO) as OrigenSaldo[]).filter(o => o !== 'comision' && o !== 'deposito_caja').map(o => <option key={o} value={o}>{ORIGENES_SALDO[o]}</option>)}
          </select>
        </label>
        {origen === 'transferencia' && <label className="campo"><span>Referencia *</span><input value={referencia} onChange={e => setReferencia(e.target.value)} /></label>}
        <label className="campo ancho-3"><span>Nota{origen === 'otro' ? ' *' : ''}</span><input value={nota} onChange={e => setNota(e.target.value)} placeholder="Ej. devolución acordada con Administración" /></label>
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      <AccionesModal>
        <button type="button" className="btn" onClick={onListo} disabled={enviando}>Volver</button>
        <button type="submit" className="btn primario" disabled={enviando}>{enviando ? 'Guardando…' : 'Guardar saldo'}</button>
      </AccionesModal>
    </form>
  );
}

function QuitarSaldo({ cliente, saldo, perfil, onListo }: { cliente: ClienteVenta; saldo: number; perfil: PerfilUsuario; onListo: () => void }) {
  const [monto, setMonto] = useState(String(saldo));
  const [motivo, setMotivo] = useState('');
  const { enviando, error, setError, enviar } = useEnvio();
  function guardar(e: FormEvent) {
    e.preventDefault();
    const m = leerMonto(monto);
    if (m === null || m <= 0) return setError('Escribe un monto mayor a 0.');
    if (m > saldo) return setError(`Solo tiene ${MXN.format(saldo)}.`);
    if (!motivo.trim()) return setError('Escribe el motivo.');
    void enviar(async () => {
      const err = await quitarSaldo(db, { personaId: cliente.personaId!, nombre: cliente.nombre, monto: m, motivo }, perfil, equipoActual());
      if (!err) onListo();
      return err;
    });
  }
  return (
    <form className="formulario-saldo" onSubmit={guardar}>
      <h3>Quitar saldo a favor</h3>
      <p className="muted small">Por omisión se quita todo. Queda registrado en sus movimientos y en la Bitácora.</p>
      <div className="rejilla-form">
        <label className="campo"><span>Monto a quitar *</span><input inputMode="decimal" value={monto} onChange={e => setMonto(e.target.value)} autoFocus /></label>
        <label className="campo ancho-3"><span>Motivo *</span><input value={motivo} onChange={e => setMotivo(e.target.value)} placeholder="Ej. se le devolvió en efectivo" /></label>
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      <AccionesModal>
        <button type="button" className="btn" onClick={onListo} disabled={enviando}>Volver</button>
        <button type="submit" className="btn peligro-lleno" disabled={enviando}>{enviando ? 'Guardando…' : 'Quitar saldo'}</button>
      </AccionesModal>
    </form>
  );
}
