// Ventas → Tarjetas de regalo (solo Administración): crear la tarjeta con su
// crédito, mandarla por WhatsApp (enlace a su página con QR y balance),
// recargarla, quitarle crédito, editarla y ver en qué se usó.
import { useEffect, useMemo, useState } from 'react';
import qrcode from 'qrcode-generator';
import { db } from '../firebase';
import { equipoActual } from '../plataforma';
import type { PerfilUsuario } from '../sesion/perfil';
import { fechaLocal, leerMonto } from '../caja/turno';
import { fechaTicket } from '../venta/ticketFormato';
import { ajustarTarjeta, crearTarjeta, editarTarjeta, leerMovimientosTarjeta, useTarjetas } from '../tarjetas/acciones';
import { codigoBonito, enlaceTarjeta, type MovimientoTarjeta, type TarjetaRegalo } from '../tarjetas/modelo';
import { AccionesModal, MarcoModal, useEnvio } from './Modal';

const MXN = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' });

function qrDe(texto: string): string {
  const qr = qrcode(0, 'M');
  qr.addData(texto);
  qr.make();
  return qr.createDataURL(6, 8);
}

/** La tarjeta como se ve (igual que su página). */
export function TarjetaVisual({ t }: { t: Pick<TarjetaRegalo, 'codigo' | 'para' | 'saldo' | 'venceEl' | 'activa'> }) {
  const qr = useMemo(() => qrDe(enlaceTarjeta(t.codigo)), [t.codigo]);
  return (
    <div className={`tarjeta-regalo${t.activa ? '' : ' inactiva'}`}>
      <div className="tr-cabeza">
        <span className="tr-marca">MW JOYERÍA</span>
        <span className="tr-tipo">Tarjeta de regalo</span>
      </div>
      <div className="tr-cuerpo">
        <div>
          <span className="tr-para-et">Para</span>
          <strong className="tr-para">{t.para}</strong>
          <span className="tr-saldo-et">Balance</span>
          <strong className="tr-saldo">{MXN.format(t.saldo)}</strong>
          {t.venceEl && <span className="tr-vence">Válida hasta {fechaTicket(`${t.venceEl}T12:00:00`).split(',')[0]}</span>}
        </div>
        <img className="tr-qr" src={qr} alt="Código QR de la tarjeta" />
      </div>
      <span className="tr-codigo">{codigoBonito(t.codigo)}</span>
    </div>
  );
}

function Compartir({ t }: { t: TarjetaRegalo }) {
  const [copiado, setCopiado] = useState(false);
  const enlace = enlaceTarjeta(t.codigo);
  const texto = `¡Hola, ${t.para}! 💜 Tienes una tarjeta de regalo de MW Joyería por ${MXN.format(t.saldo)}. Aquí la puedes ver con su código QR y su balance: ${enlace}`;
  return (
    <div className="acciones izquierda">
      <a className="btn primario" href={`https://wa.me/?text=${encodeURIComponent(texto)}`} target="_blank" rel="noreferrer">Mandar por WhatsApp</a>
      <button type="button" className="btn" onClick={async () => { try { await navigator.clipboard.writeText(enlace); setCopiado(true); } catch { window.prompt('Copia el enlace:', enlace); } }}>{copiado ? 'Enlace copiado' : 'Copiar enlace'}</button>
      <a className="btn" href={enlace} target="_blank" rel="noreferrer">Ver su página</a>
    </div>
  );
}

export function TarjetasRegalo({ perfil }: { perfil: PerfilUsuario }) {
  const tarjetas = useTarjetas(db);
  const [creando, setCreando] = useState(false);
  const [abierta, setAbierta] = useState<string | null>(null);
  const [texto, setTexto] = useState('');
  if (perfil.rol !== 'admin') return <p className="muted">Solo Administración maneja las tarjetas de regalo.</p>;
  const lista = (tarjetas ?? []).filter(t => !texto.trim() || `${t.para} ${t.codigo}`.toLowerCase().includes(texto.trim().toLowerCase().replace(/-/g, '')));
  const actual = tarjetas?.find(t => t.codigo === abierta) ?? null;
  return (
    <section>
      <div className="encabezado-seccion con-accion">
        <div>
          <h1>Tarjetas de regalo</h1>
          <p className="muted">100% digitales: la persona recibe un enlace con su tarjeta, su QR y su balance. En la caja se paga con "Tarjeta de regalo" escaneando el QR. Pagar con ella no es dinero que entra (entró al venderla).</p>
        </div>
        <button className="btn primario" onClick={() => setCreando(true)}>+ Nueva tarjeta</button>
      </div>
      <input type="search" value={texto} onChange={e => setTexto(e.target.value)} placeholder="Buscar por nombre o código" aria-label="Buscar tarjeta" />
      {!tarjetas && <p className="muted">Cargando tarjetas…</p>}
      {tarjetas && !lista.length && <p className="muted">{tarjetas.length ? 'Ninguna tarjeta con ese filtro.' : 'Todavía no hay tarjetas de regalo.'}</p>}
      <ul className="lista-documentos">
        {lista.map(t => (
          <li key={t.codigo}>
            <button className="fila-documento" onClick={() => setAbierta(t.codigo)}>
              <span>
                <strong>{t.para}</strong>
                <span className="muted small bloque">{codigoBonito(t.codigo)} · de {MXN.format(t.saldoInicial)} · {t.venceEl ? `vence ${t.venceEl}` : 'sin vencimiento'}{!t.activa ? ' · desactivada' : t.venceEl && t.venceEl < fechaLocal() ? ' · vencida' : ''}</span>
              </span>
              <strong>{MXN.format(t.saldo)}</strong>
            </button>
          </li>
        ))}
      </ul>
      {creando && <NuevaTarjeta perfil={perfil} onCerrar={() => setCreando(false)} onCreada={c => { setCreando(false); setAbierta(c); }} />}
      {actual && <DetalleTarjeta t={actual} perfil={perfil} onCerrar={() => setAbierta(null)} />}
    </section>
  );
}

function NuevaTarjeta({ perfil, onCerrar, onCreada }: { perfil: PerfilUsuario; onCerrar: () => void; onCreada: (codigo: string) => void }) {
  const [para, setPara] = useState('');
  const [monto, setMonto] = useState('');
  const [vence, setVence] = useState(false);
  const [venceEl, setVenceEl] = useState('');
  const { enviando, error, setError, enviar } = useEnvio();
  return (
    <MarcoModal titulo="Nueva tarjeta de regalo" onCerrar={onCerrar} enviando={enviando} onEnviar={e => {
      e.preventDefault();
      const m = leerMonto(monto);
      if (m === null || m <= 0) return setError('Escribe el crédito, como 500 o 1,000.');
      if (vence && !venceEl) return setError('Elige hasta cuándo es válida.');
      void enviar(async () => {
        const r = await crearTarjeta(db, { para, monto: m, venceEl: vence ? venceEl : null, personaId: null }, perfil, equipoActual());
        if ('error' in r) return r.error;
        onCreada(r.codigo);
        return null;
      });
    }}>
      <label className="campo"><span>Para quién</span><input value={para} onChange={e => setPara(e.target.value)} maxLength={60} placeholder="Nombre de quien la recibe" autoFocus /></label>
      <label className="campo"><span>Crédito</span><input inputMode="decimal" value={monto} onChange={e => setMonto(e.target.value)} placeholder="500" /></label>
      <label className="check"><input type="checkbox" checked={vence} onChange={e => setVence(e.target.checked)} /> Tiene fecha de vencimiento</label>
      {vence && <label className="campo"><span>Válida hasta</span><input type="date" value={venceEl} min={fechaLocal()} onChange={e => setVenceEl(e.target.value)} /></label>}
      {para.trim() && (leerMonto(monto) ?? 0) > 0 && <TarjetaVisual t={{ codigo: 'MW0000000000', para: para.trim(), saldo: leerMonto(monto) ?? 0, venceEl: vence ? venceEl || null : null, activa: true }} />}
      {error && <p className="error">{error}</p>}
      <AccionesModal>
        <button type="submit" className="btn primario" disabled={enviando}>{enviando ? 'Creando…' : 'Crear tarjeta'}</button>
      </AccionesModal>
    </MarcoModal>
  );
}

function DetalleTarjeta({ t, perfil, onCerrar }: { t: TarjetaRegalo; perfil: PerfilUsuario; onCerrar: () => void }) {
  const [movs, setMovs] = useState<MovimientoTarjeta[] | null>(null);
  const [modo, setModo] = useState<null | 'ajustar' | 'editar'>(null);
  const [monto, setMonto] = useState('');
  const [nota, setNota] = useState('');
  const [quitar, setQuitar] = useState(false);
  const [para, setPara] = useState(t.para);
  const [venceEl, setVenceEl] = useState(t.venceEl ?? '');
  const [activa, setActiva] = useState(t.activa);
  const { enviando, error, enviar } = useEnvio();
  useEffect(() => { void leerMovimientosTarjeta(db, t.codigo).then(setMovs).catch(() => setMovs([])); }, [t.codigo, t.saldo]);
  return (
    <MarcoModal titulo={`Tarjeta de ${t.para}`} onCerrar={onCerrar} enviando={enviando} sinConfirmar clase="modal-amplio">
      <TarjetaVisual t={t} />
      <Compartir t={t} />
      <p className="small muted">Creada {fechaTicket(t.creadaEn)} por {t.creadaPor} · crédito total {MXN.format(t.saldoInicial)}</p>
      {modo === 'ajustar' ? (
        <div className="editar-seccion" data-sin-confirmar>
          <label className="check"><input type="checkbox" checked={quitar} onChange={e => setQuitar(e.target.checked)} /> Quitar crédito (en vez de recargar)</label>
          <label className="campo"><span>{quitar ? 'Cuánto se quita' : 'Cuánto se recarga'}</span><input inputMode="decimal" value={monto} onChange={e => setMonto(e.target.value)} /></label>
          <label className="campo"><span>Nota</span><input value={nota} onChange={e => setNota(e.target.value)} maxLength={120} /></label>
          {error && <p className="error small">{error}</p>}
          <span className="en-linea">
            <button className="btn" onClick={() => setModo(null)}>No</button>
            <button className="btn primario" disabled={enviando} onClick={() => void enviar(async () => {
              const m = leerMonto(monto);
              if (m === null || m <= 0) return 'Escribe el monto.';
              const err = await ajustarTarjeta(db, t.codigo, quitar ? -m : m, nota, perfil, equipoActual());
              if (!err) { setModo(null); setMonto(''); setNota(''); }
              return err;
            })}>Guardar</button>
          </span>
        </div>
      ) : modo === 'editar' ? (
        <div className="editar-seccion" data-sin-confirmar>
          <label className="campo"><span>Para quién</span><input value={para} onChange={e => setPara(e.target.value)} maxLength={60} /></label>
          <label className="campo"><span>Válida hasta (vacío = no vence)</span><input type="date" value={venceEl} onChange={e => setVenceEl(e.target.value)} /></label>
          <label className="check"><input type="checkbox" checked={activa} onChange={e => setActiva(e.target.checked)} /> Activa (si la desactivas, ya no se puede usar)</label>
          {error && <p className="error small">{error}</p>}
          <span className="en-linea">
            <button className="btn" onClick={() => setModo(null)}>No</button>
            <button className="btn primario" disabled={enviando} onClick={() => void enviar(async () => {
              const err = await editarTarjeta(db, t.codigo, { para, venceEl: venceEl || null, activa }, perfil, equipoActual());
              if (!err) setModo(null);
              return err;
            })}>Guardar</button>
          </span>
        </div>
      ) : (
        <AccionesModal>
          <button className="btn" onClick={() => setModo('editar')}>Editar</button>
          <button className="btn primario" onClick={() => setModo('ajustar')}>Recargar o quitar crédito</button>
        </AccionesModal>
      )}
      <h3>Movimientos</h3>
      {!movs ? <p className="muted">Cargando…</p> : !movs.length ? <p className="muted">Sin movimientos.</p> : (
        <ul className="lineas">
          {movs.map(m => (
            <li key={m.id} className="linea">
              <div>
                <strong>{m.tipo === 'carga' ? 'Crédito' : m.tipo === 'uso' ? `Compra${m.folio ? ` ${m.folio}` : ''}` : m.tipo === 'devolucion' ? `Regresó (ticket ${m.folio} cancelado)` : 'Se quitó crédito'}</strong>
                <span className="muted small bloque">{fechaTicket(m.fecha)} · {m.por}{m.nota ? ` · ${m.nota}` : ''}</span>
              </div>
              <strong className="linea-importe">{m.tipo === 'uso' || m.tipo === 'ajuste' ? '−' : '+'}{MXN.format(m.monto)}</strong>
            </li>
          ))}
        </ul>
      )}
    </MarcoModal>
  );
}
