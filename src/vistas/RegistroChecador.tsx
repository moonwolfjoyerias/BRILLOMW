// Registro del checador (Administración y Encargado): horario contra lo
// checado, por día y por semana. Fotos (clic para ampliar), ubicación,
// retardos, faltas, comida larga, salida no checada y horas trabajadas.
// Correcciones con motivo (nunca se borra un movimiento: se anula).
// Nada de esto toca la nómina ni los pagos.
import { useEffect, useMemo, useState } from 'react';
import { db } from '../firebase';
import type { PerfilUsuario } from '../sesion/perfil';
import {
  agregarMovimiento, anularChecada, borrarFotosViejas, guardarConfigChecador, urlFoto, useChecadas, useConfigChecador, useHorariosSemana
} from '../checador/acciones';
import { leerUbicacion } from '../checador/camara';
import {
  DIAS_FOTO, DIAS_SEMANA, NOMBRE_DIA, NOMBRE_MARCA, NOMBRE_MOVIMIENTO, ORDEN_MOVIMIENTOS, csvEvaluaciones, distanciaMetros, evaluarDia,
  fechaTienda, horarioDelDia, inicioSemana, minutosTienda, sumarDias, textoDuracion, textoHora,
  type Checada, type ConfigChecador, type EvaluacionDia, type HorarioSemana, type TipoMovimiento
} from '../checador/modelo';
import { usePersonasNomina, type PersonaNomina } from './HorariosPersonal';
import { AccionesModal, MarcoModal, useEnvio } from './Modal';

type Vista = 'dia' | 'semana' | 'ajustes';
const fechaLarga = (f: string) => new Date(`${f}T12:00:00Z`).toLocaleDateString('es-MX', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
const fechaCorta = (f: string) => new Date(`${f}T12:00:00Z`).toLocaleDateString('es-MX', { day: 'numeric', month: 'short', timeZone: 'UTC' });

/** Evaluaciones de un rango: cada persona × cada día. */
function evaluar(personas: PersonaNomina[], checadas: Checada[], horarios: HorarioSemana[], dias: string[], config: ConfigChecador): EvaluacionDia[] {
  const hoy = fechaTienda();
  const ahora = minutosTienda(new Date());
  const nombres = new Map(personas.map(p => [p.uid, p.nombre]));
  checadas.forEach(c => { if (!nombres.has(c.personaUid)) nombres.set(c.personaUid, c.nombre); });
  const r: EvaluacionDia[] = [];
  for (const fecha of dias) {
    if (fecha > hoy) continue;
    for (const [uid, nombre] of nombres) {
      const semana = horarios.find(h => h.personaUid === uid && h.inicio === inicioSemana(fecha));
      const movimientos = checadas.filter(c => c.personaUid === uid && c.fechaLocal === fecha);
      const horario = horarioDelDia(semana, fecha);
      if (!horario && !movimientos.length) continue;
      r.push({ ...evaluarDia({ fecha, personaUid: uid, nombre, horario, movimientos }, { toleranciaMin: config.toleranciaMin, ahoraMin: fecha === hoy ? ahora : null }), movimientos: movimientos.sort((a, b) => (a.horaMs ?? 0) - (b.horaMs ?? 0)) });
    }
  }
  return r;
}

export function RegistroChecador({ perfil }: { perfil: PerfilUsuario }) {
  const [vista, setVista] = useState<Vista>('dia');
  const [fecha, setFecha] = useState(fechaTienda());
  const inicio = inicioSemana(fecha);
  const dias = vista === 'semana' ? DIAS_SEMANA.map((_, i) => sumarDias(inicio, i)) : [fecha];
  const checadas = useChecadas(db, dias[0], dias[dias.length - 1]);
  const horarios = useHorariosSemana(db, inicio);
  const config = useConfigChecador(db);
  const personas = usePersonasNomina();
  const [detalle, setDetalle] = useState<Checada | null>(null);
  const [agregar, setAgregar] = useState(false);
  const [aviso, setAviso] = useState<string | null>(null);
  const [borrando, setBorrando] = useState(false);
  const admin = perfil.rol === 'admin';

  const evs = useMemo(
    () => (Array.isArray(checadas) && horarios && config && personas ? evaluar(personas, checadas, horarios, dias, config) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [checadas, horarios, config, personas, dias.join()]
  );

  function exportar() {
    if (!evs) return;
    const blob = new Blob([csvEvaluaciones(evs)], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = vista === 'semana' ? `checador-semana-${inicio}.csv` : `checador-${fecha}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  async function borrarFotos() {
    setBorrando(true);
    const r = await borrarFotosViejas(db, perfil);
    setBorrando(false);
    setAviso(r.error ?? (r.borradas ? `Se borraron ${r.borradas} fotos de más de ${DIAS_FOTO} días. Las checadas se conservan.` : `No hay fotos de más de ${DIAS_FOTO} días.`));
  }

  return (
    <section className="registro-checador">
      <div className="encabezado-seccion con-accion">
        <div>
          <h1>Registro del checador</h1>
          <p className="muted">Horario contra lo checado. No toca la nómina ni los pagos.</p>
        </div>
        <div className="acciones-encabezado">
          <button className="btn" onClick={() => setAgregar(true)}>+ Movimiento olvidado</button>
          <button className="btn" onClick={exportar} disabled={!evs?.length}>Exportar CSV</button>
        </div>
      </div>
      <nav className="pestanas" aria-label="Vista del registro">
        <button className={vista === 'dia' ? 'nav-boton activo' : 'nav-boton'} onClick={() => setVista('dia')}>Por día</button>
        <button className={vista === 'semana' ? 'nav-boton activo' : 'nav-boton'} onClick={() => setVista('semana')}>Por semana</button>
        {admin && <button className={vista === 'ajustes' ? 'nav-boton activo' : 'nav-boton'} onClick={() => setVista('ajustes')}>Ajustes</button>}
      </nav>

      {vista === 'ajustes' && admin ? (config ? <Ajustes config={config} perfil={perfil} /> : <p className="muted">Cargando…</p>) : (
        <>
          <div className="semana-selector" role="group" aria-label="Fecha">
            <button className="btn" onClick={() => setFecha(sumarDias(fecha, vista === 'semana' ? -7 : -1))} aria-label="Anterior">‹</button>
            <strong>{vista === 'semana' ? `Semana del ${fechaCorta(inicio)} al ${fechaCorta(sumarDias(inicio, 6))}` : fechaLarga(fecha)}</strong>
            <button className="btn" onClick={() => setFecha(sumarDias(fecha, vista === 'semana' ? 7 : 1))} disabled={fecha >= fechaTienda()} aria-label="Siguiente">›</button>
            <input type="date" value={fecha} max={fechaTienda()} onChange={e => e.target.value && setFecha(e.target.value)} aria-label="Elegir fecha" />
          </div>
          {aviso && <p className="aviso-ok" role="status">{aviso}</p>}
          {checadas === 'error' ? <p className="error">No se pudo leer el registro (solo Administración y Encargado pueden verlo).</p>
            : !evs ? <p className="muted">Cargando…</p>
            : !evs.length ? <p className="muted vacio">No hay horarios ni checadas en {vista === 'semana' ? 'esta semana' : 'este día'}.</p>
            : vista === 'dia' ? <TablaDia evs={evs} onVer={setDetalle} /> : <TablaSemana evs={evs} inicio={inicio} onDia={f => { setFecha(f); setVista('dia'); }} />}
          <div className="zona-fotos">
            <p className="muted small">Las fotos se pueden borrar cuando cumplen {DIAS_FOTO} días; la hora, la persona y la ubicación se conservan.</p>
            <button className="btn" onClick={borrarFotos} disabled={borrando}>{borrando ? 'Borrando…' : 'Borrar fotos viejas'}</button>
          </div>
        </>
      )}

      {detalle && <DetalleChecada c={detalle} perfil={perfil} config={config} onCerrar={() => setDetalle(null)} />}
      {agregar && personas && <AgregarMovimiento perfil={perfil} personas={personas} fecha={fecha} onCerrar={() => setAgregar(false)} onListo={m => { setAgregar(false); setAviso(m); }} />}
    </section>
  );
}

function Etiquetas({ e }: { e: EvaluacionDia }) {
  const marcas = [...new Set(e.movimientos.flatMap(m => m.marcas))];
  return (
    <div className="etiquetas-checador">
      {e.descanso && <span className="chip neutro">Descanso</span>}
      {e.sinHorario && <span className="chip neutro">Sin horario</span>}
      {e.falta && <span className="chip agotado">Falta</span>}
      {e.sinEntradaAun && <span className="chip pendiente">Sin entrada todavía</span>}
      {e.retardoMin > 0 && <span className="chip pendiente">Retardo {textoDuracion(e.retardoMin)}</span>}
      {e.comidaExtraMin > 0 && <span className="chip pendiente">Comida +{textoDuracion(e.comidaExtraMin)}</span>}
      {e.salidaNoChecada && <span className="chip agotado">Salida no checada</span>}
      {marcas.map(m => <span key={m} className="chip neutro">{NOMBRE_MARCA[m]}</span>)}
    </div>
  );
}

function Miniatura({ c, onVer }: { c: Checada; onVer: (c: Checada) => void }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let vivo = true;
    if (c.fotoRuta && !c.fotoBorrada) urlFoto(c.fotoRuta).then(u => vivo && setUrl(u)).catch(() => undefined);
    return () => { vivo = false; };
  }, [c.fotoRuta, c.fotoBorrada]);
  return (
    <button className={c.anulada ? 'mov-checada anulada' : 'mov-checada'} onClick={() => onVer(c)} aria-label={`${NOMBRE_MOVIMIENTO[c.tipo]} de ${c.nombre}: ver detalle`}>
      {url ? <img src={url} alt="" className="mov-foto" /> : <span className="mov-foto sin-foto" aria-hidden="true">{c.agregadoPor ? 'A mano' : c.fotoBorrada ? 'Sin foto' : ''}</span>}
      <span className="mov-hora">{c.horaMs ? textoHora(minutosTienda(new Date(c.horaMs))) : '…'}</span>
      {(c.marcas.length > 0 || c.lejosDeTienda) && <span className="mov-alerta" aria-hidden="true">!</span>}
    </button>
  );
}

function TablaDia({ evs, onVer }: { evs: EvaluacionDia[]; onVer: (c: Checada) => void }) {
  return (
    <div className="tabla-scroll">
      <table className="tabla tabla-checador">
        <thead>
          <tr><th>Persona</th><th>Horario</th>{ORDEN_MOVIMIENTOS.map(t => <th key={t}>{NOMBRE_MOVIMIENTO[t]}</th>)}<th className="num">Trabajado</th><th>Notas</th></tr>
        </thead>
        <tbody>
          {evs.map(e => (
            <tr key={e.personaUid}>
              <td><strong>{e.nombre}</strong></td>
              <td className="small">{e.horario?.descanso ? 'Descanso' : e.horario ? `${e.horario.entrada}–${e.horario.salida}${e.horario.salidaComida ? ` · comida ${e.horario.salidaComida}–${e.horario.regresoComida}` : ''}` : '—'}</td>
              {ORDEN_MOVIMIENTOS.map(t => {
                const ms = e.movimientos.filter(m => m.tipo === t);
                return <td key={t}><div className="movs-celda">{ms.length ? ms.map(m => <Miniatura key={m.id} c={m} onVer={onVer} />) : <span className="muted">—</span>}</div></td>;
              })}
              <td className="num">{e.trabajadoMin ? textoDuracion(e.trabajadoMin) : '—'}</td>
              <td><Etiquetas e={e} /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function TablaSemana({ evs, inicio, onDia }: { evs: EvaluacionDia[]; inicio: string; onDia: (f: string) => void }) {
  const personas = [...new Map(evs.map(e => [e.personaUid, e.nombre]))];
  const dias = DIAS_SEMANA.map((_, i) => sumarDias(inicio, i));
  return (
    <div className="tabla-scroll">
      <table className="tabla tabla-checador">
        <thead>
          <tr><th>Persona</th>{DIAS_SEMANA.map((k, i) => <th key={k}><button className="link" onClick={() => onDia(dias[i])}>{NOMBRE_DIA[k].slice(0, 3)} {fechaCorta(dias[i])}</button></th>)}<th className="num">Horas</th><th className="num">Retardos</th><th className="num">Faltas</th></tr>
        </thead>
        <tbody>
          {personas.map(([uid, nombre]) => {
            const suyas = evs.filter(e => e.personaUid === uid);
            return (
              <tr key={uid}>
                <td><strong>{nombre}</strong></td>
                {dias.map(f => {
                  const e = suyas.find(x => x.fecha === f);
                  return (
                    <td key={f} className="small">
                      {!e ? <span className="muted">—</span> : e.descanso ? 'Descanso' : e.falta ? <span className="chip agotado">Falta</span> : (
                        <>
                          {e.horas.entrada !== undefined ? textoHora(e.horas.entrada) : '—'}–{e.horas.salida !== undefined ? textoHora(e.horas.salida) : '—'}
                          {e.retardoMin > 0 && <span className="chip pendiente bloque">+{e.retardoMin} min</span>}
                          {e.salidaNoChecada && <span className="chip agotado bloque">Sin salida</span>}
                        </>
                      )}
                    </td>
                  );
                })}
                <td className="num">{textoDuracion(suyas.reduce((s, e) => s + e.trabajadoMin, 0))}</td>
                <td className="num">{suyas.filter(e => e.retardoMin > 0).length}</td>
                <td className="num">{suyas.filter(e => e.falta).length}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function DetalleChecada({ c, perfil, config, onCerrar }: { c: Checada; perfil: PerfilUsuario; config: ConfigChecador | null; onCerrar: () => void }) {
  const [url, setUrl] = useState<string | null>(null);
  const [motivo, setMotivo] = useState('');
  const [anulando, setAnulando] = useState(false);
  const { enviando, error, enviar } = useEnvio();
  useEffect(() => { if (c.fotoRuta && !c.fotoBorrada) urlFoto(c.fotoRuta).then(setUrl).catch(() => undefined); }, [c.fotoRuta, c.fotoBorrada]);
  const distancia = c.ubicacion && config?.tienda ? Math.round(distanciaMetros(c.ubicacion, config.tienda)) : null;
  return (
    <MarcoModal titulo={`${NOMBRE_MOVIMIENTO[c.tipo]} · ${c.nombre}`} onCerrar={onCerrar} enviando={enviando} sinConfirmar={!motivo}>
      <div className="detalle-checada">
        {url ? <img src={url} alt={`Foto de ${c.nombre} al checar`} className="foto-checada" /> : <div className="foto-checada sin-foto">{c.agregadoPor ? 'Agregado a mano (sin foto)' : c.fotoBorrada ? `Foto borrada (más de ${DIAS_FOTO} días)` : 'Cargando foto…'}</div>}
        <dl className="datos">
          <dt>Fecha y hora</dt><dd>{fechaLarga(c.fechaLocal)}, {c.horaMs ? textoHora(minutosTienda(new Date(c.horaMs))) : '…'}</dd>
          <dt>Ubicación</dt>
          <dd>
            {c.ubicacion ? (
              <>
                <a href={`https://www.google.com/maps?q=${c.ubicacion.lat},${c.ubicacion.lng}`} target="_blank" rel="noreferrer">Ver en el mapa</a>
                <span className="muted small bloque">±{c.ubicacion.precision} m{distancia !== null ? ` · a ${distancia} m de la tienda` : ''}{c.lejosDeTienda ? ' · lejos de la tienda' : ''}</span>
              </>
            ) : 'Sin ubicación'}
          </dd>
          {!!c.marcas.length && <><dt>Marcas</dt><dd>{c.marcas.map(m => NOMBRE_MARCA[m]).join(' · ')}</dd></>}
          {c.agregadoPor && <><dt>Agregado por</dt><dd>{c.agregadoPor.nombre}<span className="muted small bloque">Motivo: {c.motivo}</span></dd></>}
          <dt>Equipo</dt><dd>{c.dispositivo || '—'} · sesión de {c.cuentaEnSesion || '—'}</dd>
          {c.anulada && <><dt>Anulado</dt><dd>Por {c.anulada.nombre}<span className="muted small bloque">Motivo: {c.anulada.motivo}</span></dd></>}
        </dl>
      </div>
      {!c.anulada && (anulando ? (
        <div className="anular-checada">
          <label className="campo"><span>Motivo para anular (queda en la bitácora)</span><input value={motivo} onChange={e => setMotivo(e.target.value)} autoFocus /></label>
          {error && <p className="error" role="alert">{error}</p>}
          <AccionesModal>
            <button className="btn" onClick={() => setAnulando(false)} disabled={enviando}>No anular</button>
            <button className="btn peligro" disabled={enviando} onClick={() => enviar(async () => { const err = await anularChecada(db, c, motivo, perfil); if (!err) onCerrar(); return err; })}>{enviando ? 'Anulando…' : 'Anular movimiento'}</button>
          </AccionesModal>
        </div>
      ) : (
        <AccionesModal>
          <button className="btn" onClick={() => setAnulando(true)}>Anular…</button>
        </AccionesModal>
      ))}
    </MarcoModal>
  );
}

function AgregarMovimiento({ perfil, personas, fecha, onCerrar, onListo }: { perfil: PerfilUsuario; personas: PersonaNomina[]; fecha: string; onCerrar: () => void; onListo: (m: string) => void }) {
  const [uid, setUid] = useState('');
  const [dia, setDia] = useState(fecha);
  const [hora, setHora] = useState('');
  const [tipo, setTipo] = useState<TipoMovimiento>('entrada');
  const [motivo, setMotivo] = useState('');
  const { enviando, error, setError, enviar } = useEnvio();
  return (
    <MarcoModal
      titulo="Agregar movimiento olvidado"
      onCerrar={onCerrar}
      enviando={enviando}
      onEnviar={e => {
        e.preventDefault();
        const p = personas.find(x => x.uid === uid);
        if (!p) return setError('Elige a la persona.');
        void enviar(async () => {
          const err = await agregarMovimiento(db, { personaUid: p.uid, nombre: p.nombre, fecha: dia, hora, tipo, motivo }, perfil);
          if (!err) onListo(`Se agregó ${NOMBRE_MOVIMIENTO[tipo].toLowerCase()} de ${p.nombre}. Queda marcado como agregado por ${perfil.nombre}.`);
          return err;
        });
      }}
    >
      <label className="campo"><span>Persona</span>
        <select value={uid} onChange={e => setUid(e.target.value)}><option value="">Elige…</option>{personas.map(p => <option key={p.uid} value={p.uid}>{p.nombre}</option>)}</select>
      </label>
      <div className="fila-campos">
        <label className="campo"><span>Día</span><input type="date" value={dia} max={fechaTienda()} onChange={e => setDia(e.target.value)} /></label>
        <label className="campo"><span>Hora</span><input type="time" value={hora} onChange={e => setHora(e.target.value)} /></label>
      </div>
      <label className="campo"><span>Movimiento</span>
        <select value={tipo} onChange={e => setTipo(e.target.value as TipoMovimiento)}>{ORDEN_MOVIMIENTOS.map(t => <option key={t} value={t}>{NOMBRE_MOVIMIENTO[t]}</option>)}</select>
      </label>
      <label className="campo"><span>Motivo (obligatorio)</span><input value={motivo} onChange={e => setMotivo(e.target.value)} placeholder="Ej. se le olvidó checar; avisó por WhatsApp a las 10:02" /></label>
      {error && <p className="error" role="alert">{error}</p>}
      <AccionesModal>
        <button type="button" className="btn" onClick={onCerrar} disabled={enviando}>Cancelar</button>
        <button type="submit" className="btn primario" disabled={enviando}>{enviando ? 'Guardando…' : 'Agregar'}</button>
      </AccionesModal>
    </MarcoModal>
  );
}

function Ajustes({ config, perfil }: { config: ConfigChecador; perfil: PerfilUsuario }) {
  const [c, setC] = useState(config);
  const [buscando, setBuscando] = useState(false);
  const [aviso, setAviso] = useState<string | null>(null);
  const { enviando, error, setError, enviar } = useEnvio();
  const num = (v: string) => Math.max(0, Math.round(Number(v) || 0));
  return (
    <form className="ajustes-checador" onSubmit={e => { e.preventDefault(); setAviso(null); void enviar(async () => { const err = await guardarConfigChecador(db, c, perfil); if (!err) setAviso('Ajustes guardados.'); return err; }); }}>
      <fieldset className="tarjeta-caja">
        <legend>Ubicación de la tienda</legend>
        <p className="muted small">{c.tienda ? `Guardada: ${c.tienda.lat.toFixed(5)}, ${c.tienda.lng.toFixed(5)}.` : 'Todavía no hay ubicación: no se marca "lejos de la tienda".'} Hazlo desde la tienda.</p>
        <button type="button" className="btn" disabled={buscando} onClick={async () => {
          setBuscando(true);
          const u = await leerUbicacion();
          setBuscando(false);
          if (!u) return setError('No se pudo leer la ubicación. Revisa el permiso de ubicación del navegador.');
          setError(null);
          setC(x => ({ ...x, tienda: { lat: u.lat, lng: u.lng } }));
          setAviso(`Ubicación leída (±${u.precision} m). Presiona Guardar.`);
        }}>{buscando ? 'Buscando…' : 'Usar mi ubicación actual'}</button>
        <label className="campo"><span>Radio (metros)</span><input type="number" inputMode="numeric" min={20} value={c.radioMetros} onChange={e => setC({ ...c, radioMetros: num(e.target.value) })} /></label>
      </fieldset>
      <fieldset className="tarjeta-caja">
        <legend>Retardos y avisos</legend>
        <label className="campo"><span>Tolerancia de retardo (minutos)</span><input type="number" inputMode="numeric" min={0} value={c.toleranciaMin} onChange={e => setC({ ...c, toleranciaMin: num(e.target.value) })} /></label>
        <label className="campo"><span>Avisar "no ha checado" a los (minutos)</span><input type="number" inputMode="numeric" min={1} value={c.avisoMin} onChange={e => setC({ ...c, avisoMin: Math.max(1, num(e.target.value)) })} /></label>
        <p className="muted small">La salida no checada se avisa 30 minutos después de la hora de salida.</p>
      </fieldset>
      {error && <p className="error" role="alert">{error}</p>}
      {aviso && <p className="aviso-ok" role="status">{aviso}</p>}
      <button type="submit" className="btn primario" disabled={enviando}>{enviando ? 'Guardando…' : 'Guardar ajustes'}</button>
    </form>
  );
}
