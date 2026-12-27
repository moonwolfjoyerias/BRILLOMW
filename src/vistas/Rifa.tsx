// Rifa del mes (solo Administración; pestaña de Plan MW), igual que la
// página: el modo del mes en curso (solicitud, votación o premio del mes),
// sus opciones o el premio, y la participación; y del mes pasado, los
// boletos (del árbol) con folio para imprimir y la ganadora del sorteo
// presencial del día 15.
import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { createPortal } from 'react-dom';
import { db } from '../firebase';
import { descargarXlsx } from '../exportar/xlsx';
import { useArbol } from '../arbol/fuente';
import { boletosPorPuntos, buscarPersonaEnArbol, puntosPeriodo } from '../arbol/modelo';
import { equipoActual } from '../plataforma';
import type { PerfilUsuario } from '../sesion/perfil';
import { nombreCompletoPersona } from '../personas/modelo';
import { usePersonasAdmin } from '../personas/acciones';
import { comprimirFoto } from '../pagina/fotos';
import { fotoMostrable } from '../pagina/producto';
import { AccionesModal, MarcoModal, useEnvio } from './Modal';
import {
  conteoVotos,
  fechaSorteo,
  foliosLocales,
  mesAnterior,
  mesKeyDe,
  MODOS_RIFA,
  nombreMes,
  nuevaOpcion,
  nuevoPremio,
  resumenPorPersona,
  type BoletoRifa,
  type ModoRifa,
  type OpcionRifa,
  type PremioRifa
} from '../rifa/modelo';
import { confirmarGanadora, eliminarOpcion, fijarModo, guardarOpcion, guardarPremio, sincronizarFolios, useRifa } from '../rifa/acciones';
import { hojaExcelBoletos, hojaExcelMesEnCurso } from '../rifa/excel';
import { boletosMesEnCurso, filtrarMesEnCurso, resumenMesEnCurso, CERCA_DE_BOLETO, type PersonaRifa } from '../rifa/mesEnCurso';
import type { Miembro } from '../arbol/modelo';

const TEXTO_MODO: Record<ModoRifa, string> = {
  solicitud: 'Solicitud — cada quien pide algo',
  votacion: 'Votación — votan por una opción',
  premio: 'Premio del mes — tú subes qué se rifa'
};

const fecha = (iso?: string) => (iso ? new Date(iso).toLocaleDateString('es-MX', { day: 'numeric', month: 'short', year: 'numeric' }) : '');

export type PestanaRifa = 'mes' | 'actual' | 'pasado';
/** Última pestaña elegida (vive mientras no se recargue la página). */
let ultimaPestanaRifa: PestanaRifa = 'mes';
/** Cambia la pestaña recordada (la usa la pantalla al elegir; también las pruebas). */
export const recordarPestanaRifa = (k: PestanaRifa) => { ultimaPestanaRifa = k; };

export function Rifa({ perfil, embebido = false }: { perfil: PerfilUsuario; embebido?: boolean }) {
  const mesActual = mesKeyDe();
  const mesPasado = mesAnterior(mesActual);
  const datos = useRifa(db, mesActual, mesPasado);
  const personas = usePersonasAdmin(db, true);
  const [opcion, setOpcion] = useState<OpcionRifa | null | undefined>(undefined);
  const [borrar, setBorrar] = useState<OpcionRifa | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [imprimir, setImprimir] = useState(false);
  const [editarPremio, setEditarPremio] = useState(false);
  // Pestaña: abre en "Este mes" y se recuerda mientras no se recargue la página (no se guarda en Firebase).
  const [pestana, setPestana] = useState<PestanaRifa>(() => ultimaPestanaRifa);
  const elegirPestana = (k: PestanaRifa) => { recordarPestanaRifa(k); setPestana(k); };

  const arbol = useArbol();
  // Boletos ganados el mes pasado: del árbol de equipo (la verdad) para
  // quien esté en él; si no, los que congeló el cierre mensual de la página.
  const ganados = useMemo(() => {
    if (personas.estado !== 'listo' || arbol.estado === 'cargando') return null;
    const miembros = arbol.estado === 'listo' ? arbol.miembros : [];
    return personas.personas
      .filter(p => p.estado !== 'baja')
      .map(p => {
        const enArbol = buscarPersonaEnArbol(miembros, { id: p.id, usuario: p.usuario, nombre: nombreCompletoPersona(p) });
        const pts = enArbol ? puntosPeriodo(enArbol.miembro, mesPasado) : null;
        return {
          personaId: p.id,
          personaNombre: nombreCompletoPersona(p),
          boletos: pts ? boletosPorPuntos(pts.p1 + pts.p2, mesPasado) : personas.financiero.get(p.id)?.rifa.boletosPorMes?.[mesPasado] ?? 0
        };
      })
      .filter(g => g.boletos > 0);
  }, [personas, arbol, mesPasado]);

  // Como la página: al abrir, se ponen los folios que falten (nunca se renumeran).
  useEffect(() => {
    if (!datos || !ganados) return;
    const faltan = ganados.some(g => datos.boletos.filter(b => b.personaId === g.personaId).length < g.boletos);
    if (faltan) void sincronizarFolios(db, mesPasado, ganados).then(r => typeof r === 'string' && setError(r));
  }, [datos, ganados, mesPasado]);

  if (perfil.rol !== 'admin') return <p className="muted">Solo Administración maneja la Rifa del mes.</p>;
  if (!datos || personas.estado === 'cargando') return <p className="muted">Cargando la rifa…</p>;

  const avisar = (t: string) => {
    setAviso(t);
    setTimeout(() => setAviso(null), 5000);
  };
  async function cambiarModo(modo: ModoRifa) {
    setError(null);
    const err = await fijarModo(db, mesActual, modo, perfil, equipoActual());
    if (err) setError(err); else avisar(`Modo de la Rifa del mes: ${MODOS_RIFA[modo]}.`);
  }

  const { actual, anterior, solicitudes, votos, boletos } = datos;
  const conteo = conteoVotos(actual, votos);
  const totalVotos = conteo.reduce((s, c) => s + c.votos.length, 0);
  const resumen = resumenPorPersona(boletos);

  return (
    <section className="rifa">
      {!embebido && (
        <div className="encabezado-seccion">
          <h1>Rifa del mes</h1>
          <p className="muted">Qué se rifa este mes y los boletos del sorteo presencial. Los mismos datos que Plan MW de la página.</p>
        </div>
      )}
      {aviso && <p className="aviso-ok" role="status">{aviso}</p>}
      {error && <p className="error" role="alert">{error}</p>}

      <div className="pestanas pestanas-rifa" role="tablist" aria-label="Rifa del mes">
        {([['mes', 'Este mes'], ['actual', `Boletos de ${nombreMes(mesActual)}`], ['pasado', `Boletos de ${nombreMes(mesPasado)}`]] as [PestanaRifa, string][]).map(([k, t]) => (
          <button key={k} type="button" role="tab" id={`rifa-pestana-${k}`} aria-selected={pestana === k} aria-controls={`rifa-panel-${k}`}
            className={pestana === k ? 'nav-boton activo' : 'nav-boton'} onClick={() => elegirPestana(k)}>{t}</button>
        ))}
      </div>

      {pestana === 'mes' && (
        <div role="tabpanel" id="rifa-panel-mes" aria-labelledby="rifa-pestana-mes">
          <h2>{nombreMes(mesActual)}</h2>
          <p className="muted small">Elige cómo participan este mes las Emprendedoras y Líderes.</p>
          <div className="chips-eleccion" role="group" aria-label="Modo de la rifa">
            {(Object.keys(MODOS_RIFA) as ModoRifa[]).map(m => (
              <button key={m} type="button" className={`chip-elegir${actual.modo === m ? ' activo' : ''}`} onClick={() => void cambiarModo(m)}>
                {TEXTO_MODO[m]}
              </button>
            ))}
          </div>

          {actual.modo === 'votacion' && (
            <>
              <div className="encabezado-seccion con-accion">
                <h3>Opciones para votar</h3>
                <button className="btn primario" onClick={() => setOpcion(null)}>+ Agregar opción</button>
              </div>
              {!actual.opciones.length ? (
                <p className="muted small">Todavía no agregas ninguna opción.</p>
              ) : (
                <ul className="rejilla opciones-rifa">
                  {conteo.map(({ opcion: o, votos: vs }) => (
                    <li key={o.id} className="opcion-rifa">
                      {fotoMostrable(o.fotoUrl) ? <img src={o.fotoUrl} alt={o.nombre} /> : <div className="foto foto-vacia">Sin foto</div>}
                      <strong>{o.nombre}</strong>
                      {o.descripcion && <span className="muted small">{o.descripcion}</span>}
                      <span className="chip">{vs.length} {vs.length === 1 ? 'voto' : 'votos'}</span>
                      <AccionesModal>
                        <button className="btn mini" onClick={() => setOpcion(o)}>Editar</button>
                        <button className="btn mini peligro" onClick={() => setBorrar(o)}>Eliminar</button>
                      </AccionesModal>
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}

          {actual.modo === 'premio' && (
            <>
              <div className="encabezado-seccion con-accion">
                <h3>Qué se rifa este mes</h3>
                <button className="btn primario" onClick={() => setEditarPremio(true)}>{actual.premio ? 'Cambiar premio' : '+ Subir premio'}</button>
              </div>
              {actual.premio ? (
                <div className="premio-rifa">
                  {fotoMostrable(actual.premio.fotoUrl) ? <img src={actual.premio.fotoUrl} alt={actual.premio.nombre} /> : <div className="foto foto-vacia">Sin foto</div>}
                  <div>
                    <strong>{actual.premio.nombre}</strong>
                    {actual.premio.descripcion && <p className="muted small">{actual.premio.descripcion}</p>}
                    <p className="muted small">Las Emprendedoras y Líderes lo ven en su Mi cuenta de la página.</p>
                  </div>
                </div>
              ) : (
                <p className="muted small">Todavía no subes el premio: mientras tanto, a las e/l les aparece "Muy pronto sabrás qué se rifa este mes".</p>
              )}
            </>
          )}

          {actual.modo !== 'premio' && <h3>
            {!actual.modo ? 'Resultados' : actual.modo === 'solicitud' ? `Solicitudes recibidas (${solicitudes.length})` : `Votos recibidos (${totalVotos})`}
          </h3>}
          {!actual.modo && <p className="muted small">Elige un modo arriba para empezar a recibir participación este mes.</p>}
          {actual.modo === 'solicitud' &&
            (solicitudes.length ? (
              <ul className="lista-filas">
                {[...solicitudes].sort((a, b) => (b.actualizadoEn ?? b.fecha ?? '').localeCompare(a.actualizadoEn ?? a.fecha ?? '')).map(s => (
                  <li key={s.personaId} className="fila-solicitud-rifa">
                    <div>
                      <strong>{s.personaNombre}</strong> <span className="muted small">{fecha(s.actualizadoEn ?? s.fecha)}</span>
                      <p>{s.texto}</p>
                    </div>
                    {s.fotoUrl && fotoMostrable(s.fotoUrl) && <img src={s.fotoUrl} alt={`Foto de ${s.personaNombre}`} />}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="muted small">Todavía nadie ha enviado su solicitud este mes.</p>
            ))}
          {actual.modo === 'votacion' &&
            (actual.opciones.length ? (
              <ul className="lista-filas">
                {conteo.map(({ opcion: o, votos: vs }) => (
                  <li key={o.id}>
                    <details>
                      <summary>
                        <strong>{o.nombre}</strong> — {vs.length} {vs.length === 1 ? 'voto' : 'votos'}
                      </summary>
                      {vs.length ? (
                        <ul className="lista-simple">
                          {vs.map(v => <li key={v.personaId}>{v.personaNombre} <span className="muted small">{fecha(v.actualizadoEn ?? v.fecha)}</span></li>)}
                        </ul>
                      ) : (
                        <p className="muted small">Nadie ha votado esta opción todavía.</p>
                      )}
                    </details>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="muted small">Agrega opciones arriba para que puedan votar.</p>
            ))}
        </div>
      )}
      {pestana === 'actual' && (
        <div role="tabpanel" id="rifa-panel-actual" aria-labelledby="rifa-pestana-actual">
          <BoletosMesEnCurso mesKey={mesActual} cargando={personas.estado !== 'listo' || arbol.estado === 'cargando'}
            personas={personas.estado === 'listo' ? personas.personas.map(p => ({ id: p.id, usuario: p.usuario, nombre: nombreCompletoPersona(p), estado: p.estado })) : []}
            miembros={arbol.estado === 'listo' ? arbol.miembros : []} />
        </div>
      )}
      {pestana === 'pasado' && (
        <div role="tabpanel" id="rifa-panel-pasado" aria-labelledby="rifa-pestana-pasado">
          <h2>Boletos de {nombreMes(mesPasado)}</h2>
          <p className="muted small">Sorteo oficial: {fechaSorteo(mesPasado)}. Son los boletos que se ganaron ese mes con los puntos del árbol de equipo (1 al llegar a 3,000 y 1 más por cada 1,000).</p>
          {!resumen.length ? (
            <p className="muted small">{ganados && ganados.length ? 'Asignando folios…' : 'Nadie ganó boletos el mes pasado.'}</p>
          ) : (
            <>
              <div className="tabla-desplazable">
                <table className="tabla">
                  <thead><tr><th>Persona</th><th className="num">Boletos</th><th>Folios</th></tr></thead>
                  <tbody>
                    {resumen.map(r => (
                      <tr key={r.personaId}>
                        <td>{r.personaNombre}</td>
                        <td className="num">{r.boletos.length}</td>
                        <td className="mono">{r.boletos.map(b => b.folio).join(', ')}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <AccionesModal>
                <button
                  className="btn"
                  disabled={!ganados}
                  onClick={() => {
                    const mesNombre = nombreMes(mesPasado).split(' ')[0].toLowerCase();
                    descargarXlsx(hojaExcelBoletos(boletos), `Boletos_rifa_${mesNombre}_${mesPasado.slice(0, 4)}.xlsx`);
                  }}
                >Descargar lista (Excel)</button>
                <button className="btn" onClick={() => setImprimir(true)}>Imprimir boletos ({boletos.length})</button>
              </AccionesModal>
              <Ganadora mesKey={mesPasado} anterior={anterior} resumen={resumen} perfil={perfil} onListo={avisar} />
            </>
          )}
        </div>
      )}

      {opcion !== undefined && <EditarOpcion mesKey={mesActual} opcion={opcion} perfil={perfil} onCerrar={ok => { setOpcion(undefined); if (ok) avisar(ok); }} />}
      {borrar && (
        <ConfirmarBorrar
          opcion={borrar}
          onCerrar={() => setBorrar(null)}
          onBorrar={() => eliminarOpcion(db, mesActual, borrar, perfil, equipoActual()).then(err => { if (!err) { setBorrar(null); avisar('Opción eliminada.'); } return err; })}
        />
      )}
      {editarPremio && (
        <EditarOpcion
          mesKey={mesActual}
          opcion={actual.premio ? { id: 'premio', ...actual.premio } : null}
          titulo={actual.premio ? 'Cambiar el premio del mes' : 'Premio del mes'}
          etiqueta="Qué se rifa"
          onGuardar={d => {
            const p = nuevoPremio(d);
            return 'error' in p ? Promise.resolve(p.error) : guardarPremio(db, mesActual, p as PremioRifa, perfil, equipoActual());
          }}
          perfil={perfil}
          onCerrar={ok => { setEditarPremio(false); if (ok) avisar('Premio del mes guardado. Ya lo ven las e/l en su Mi cuenta.'); }}
        />
      )}
      {imprimir && <HojaBoletos boletos={boletos} mesKey={mesPasado} onCerrar={() => setImprimir(false)} />}
    </section>
  );
}

function Ganadora({ mesKey, anterior, resumen, perfil, onListo }: {
  mesKey: string;
  anterior: { ganadorPersonaId?: string; ganadorPersonaNombre?: string; ganadorSeleccionadoEn?: string; ganadorSeleccionadoPorNombre?: string | null };
  resumen: { personaId: string; personaNombre: string; boletos: BoletoRifa[] }[];
  perfil: PerfilUsuario;
  onListo: (t: string) => void;
}) {
  const [elegida, setElegida] = useState('');
  const [confirmar, setConfirmar] = useState(false);
  const { enviando, error, enviar } = useEnvio();
  if (anterior.ganadorPersonaId) {
    return (
      <p className="nota">
        <strong>🎉 Ganadora: {anterior.ganadorPersonaNombre}</strong>
        <br />
        Seleccionada el {fecha(anterior.ganadorSeleccionadoEn)} por {anterior.ganadorSeleccionadoPorNombre || '—'}. Ya se le avisó que tiene 7 días para recoger su premio.
      </p>
    );
  }
  const persona = resumen.find(r => r.personaId === elegida);
  return (
    <div className="campo">
      <span>Ganadora del sorteo presencial</span>
      <div className="en-linea">
        <select value={elegida} onChange={e => setElegida(e.target.value)}>
          <option value="">Elige a la persona que ganó en el evento…</option>
          {resumen.map(r => <option key={r.personaId} value={r.personaId}>{r.personaNombre} ({r.boletos.length} {r.boletos.length === 1 ? 'boleto' : 'boletos'})</option>)}
        </select>
        <button className="btn primario" disabled={!persona} onClick={() => setConfirmar(true)}>Confirmar ganadora</button>
      </div>
      {confirmar && persona && (
        <MarcoModal titulo="Confirmar ganadora de la rifa" onCerrar={() => setConfirmar(false)} enviando={enviando}>
          <p>Vas a registrar a <strong>{persona.personaNombre}</strong> como ganadora del sorteo de {nombreMes(mesKey)}. Se le avisará que tiene 7 días para recoger su premio.</p>
          {error && <p className="error" role="alert">{error}</p>}
          <AccionesModal>
            <button className="btn primario" disabled={enviando} onClick={() => void enviar(async () => {
              const err = await confirmarGanadora(db, mesKey, persona, perfil, equipoActual());
              if (!err) { setConfirmar(false); onListo(`${persona.personaNombre} registrada como ganadora.`); }
              return err;
            })}>{enviando ? 'Guardando…' : 'Sí, registrar'}</button>
          </AccionesModal>
        </MarcoModal>
      )}
    </div>
  );
}

function EditarOpcion({ mesKey, opcion, perfil, onCerrar, onGuardar, titulo, etiqueta = 'Nombre del regalo' }: {
  mesKey: string;
  opcion: OpcionRifa | null;
  perfil: PerfilUsuario;
  onCerrar: (ok?: string) => void;
  /** Para el premio del mes: guarda otra cosa en lugar de una opción de votación. */
  onGuardar?: (d: { nombre: string; descripcion: string; fotoUrl: string }) => Promise<string | null>;
  titulo?: string;
  etiqueta?: string;
}) {
  const [nombre, setNombre] = useState(opcion?.nombre ?? '');
  const [descripcion, setDescripcion] = useState(opcion?.descripcion ?? '');
  const [foto, setFoto] = useState(opcion?.fotoUrl ?? '');
  const { enviando, error, setError, enviar } = useEnvio();
  function guardar(e: FormEvent) {
    e.preventDefault();
    if (onGuardar) {
      void enviar(async () => {
        const err = await onGuardar({ nombre, descripcion, fotoUrl: foto });
        if (!err) onCerrar('ok');
        return err;
      });
      return;
    }
    const nueva = nuevaOpcion({ nombre, descripcion, fotoUrl: foto });
    if ('error' in nueva) return setError(nueva.error);
    const lista = opcion ? { ...opcion, nombre: nueva.nombre, descripcion: nueva.descripcion, fotoUrl: foto } : nueva;
    void enviar(async () => {
      const err = await guardarOpcion(db, mesKey, lista, perfil, equipoActual());
      if (!err) onCerrar(opcion ? 'Opción actualizada.' : 'Opción agregada.');
      return err;
    });
  }
  return (
    <MarcoModal titulo={titulo ?? (opcion ? 'Editar opción' : 'Nueva opción de la rifa')} onCerrar={() => onCerrar()} enviando={enviando} onEnviar={guardar}>
      <p className="muted">{nombreMes(mesKey)}</p>
      <label className="campo"><span>{etiqueta}</span><input value={nombre} onChange={e => setNombre(e.target.value)} autoFocus /></label>
      <label className="campo"><span>Descripción</span><textarea rows={3} value={descripcion} onChange={e => setDescripcion(e.target.value)} /></label>
      <label className="campo">
        <span>Foto</span>
        <input type="file" accept="image/*" onChange={async e => {
          const f = e.target.files?.[0];
          if (!f) return;
          if (!f.type.startsWith('image/')) return setError('Selecciona un archivo de imagen válido.');
          try { setFoto(await comprimirFoto(f, 800, 0.8)); } catch { setError('No se pudo leer la foto.'); }
        }} />
      </label>
      {fotoMostrable(foto) && <img className="foto-referencia" src={foto} alt="" />}
      {error && <p className="error" role="alert">{error}</p>}
      <AccionesModal><button type="submit" className="btn primario" disabled={enviando}>{enviando ? 'Guardando…' : 'Guardar'}</button></AccionesModal>
    </MarcoModal>
  );
}

function ConfirmarBorrar({ opcion, onCerrar, onBorrar }: { opcion: OpcionRifa; onCerrar: () => void; onBorrar: () => Promise<string | null> }) {
  const { enviando, error, enviar } = useEnvio();
  return (
    <MarcoModal titulo="Eliminar opción de la rifa" onCerrar={onCerrar} enviando={enviando}>
      <p>¿Eliminar "{opcion.nombre}" de las opciones de este mes? Los votos que ya tenía quedan como historial.</p>
      {error && <p className="error" role="alert">{error}</p>}
      <AccionesModal><button className="btn peligro" disabled={enviando} onClick={() => void enviar(onBorrar)}>{enviando ? 'Eliminando…' : 'Sí, eliminar'}</button></AccionesModal>
    </MarcoModal>
  );
}

/** Boletos para imprimir: 10 por hoja carta (2 × 5), con folio general y local. */
function HojaBoletos({ boletos, mesKey, onCerrar }: { boletos: BoletoRifa[]; mesKey: string; onCerrar: () => void }) {
  const locales = foliosLocales(boletos);
  const hojas: BoletoRifa[][] = [];
  for (let i = 0; i < boletos.length; i += 10) hojas.push(boletos.slice(i, i + 10));
  const contenido = (
    <div className="hoja-reporte boletos-rifa">
      {hojas.map((h, i) => (
        <div key={i} className="hoja-boletos">
          {h.map(b => (
            <div key={b.folio} className="boleto-rifa">
              <span className="boleto-marca">MOONWOLF JOYERÍA</span>
              <strong className="boleto-titulo">Rifa Mensual</strong>
              <span className="boleto-mes">{nombreMes(b.mesKey)}</span>
              <strong className="boleto-nombre">{b.personaNombre}</strong>
              <span className="boleto-local">{b.personaNombre} {locales.get(b.folio)}</span>
              <span className="boleto-folio">{b.folio}</span>
            </div>
          ))}
        </div>
      ))}
    </div>
  );
  return (
    <MarcoModal titulo={`Boletos de ${nombreMes(mesKey)}`} onCerrar={onCerrar}>
      <p className="muted small">{boletos.length} boletos · 10 por hoja carta. Sorteo: {fechaSorteo(mesKey)}.</p>
      <div className="reporte-vista">{contenido}</div>
      <AccionesModal>
        <button className="btn primario" onClick={() => {
          let estilo = document.getElementById('pagina-ticket');
          if (!estilo) { estilo = document.createElement('style'); estilo.id = 'pagina-ticket'; document.head.appendChild(estilo); }
          estilo.textContent = '@media print { @page { size: letter; margin: 10mm; } }';
          window.print();
        }}>Imprimir / guardar PDF</button>
      </AccionesModal>
      {createPortal(<div className="reporte-impresion" aria-hidden="true">{contenido}</div>, document.body)}
    </MarcoModal>
  );
}

const pts = (n: number) => n.toLocaleString('es-MX');

/** Boletos del mes en curso: van hasta hoy (solo lectura, sin folios). */
function BoletosMesEnCurso({ mesKey, personas, miembros, cargando }: { mesKey: string; personas: PersonaRifa[]; miembros: Miembro[]; cargando: boolean }) {
  const [texto, setTexto] = useState('');
  const [soloConBoleto, setSoloConBoleto] = useState(false);
  const filas = useMemo(() => boletosMesEnCurso(personas, miembros, mesKey), [personas, miembros, mesKey]);
  const vistas = filtrarMesEnCurso(filas, texto, soloConBoleto);
  const r = resumenMesEnCurso(filas);
  const mes = nombreMes(mesKey);
  return (
    <section className="rifa-en-curso" aria-label={`Boletos de ${mes} hasta hoy`}>
      <h2>Boletos de {mes} — van hasta hoy</h2>
      <p className="muted small">Todavía no son finales: se cierran el último día del mes. Sorteo: {fechaSorteo(mesKey)}.</p>
      {cargando ? <p className="muted small">Cargando puntos del árbol…</p> : !filas.length ? (
        <p className="muted small">Nadie tiene puntos este mes todavía.</p>
      ) : (
        <>
          <div className="rifa-en-curso-resumen" role="status">
            <div className="dato"><strong>{r.conBoleto}</strong><span>{r.conBoleto === 1 ? 'persona ya tiene boleto' : 'personas ya tienen boleto'}</span></div>
            <div className="dato"><strong>{r.boletos}</strong><span>{r.boletos === 1 ? 'boleto en total' : 'boletos en total'}</span></div>
            <div className="dato"><strong>{r.cerca}</strong><span>{r.cerca === 1 ? 'está' : 'están'} a menos de {pts(CERCA_DE_BOLETO)} puntos de su siguiente boleto</span></div>
          </div>
          <div className="rifa-en-curso-filtros">
            <input type="search" value={texto} onChange={e => setTexto(e.target.value)} placeholder="Buscar por nombre" aria-label="Buscar por nombre" data-sin-confirmar />
            <div className="segmentado" role="group" aria-label="Quiénes se ven">
              <button type="button" className={soloConBoleto ? 'nav-boton' : 'nav-boton activo'} aria-pressed={!soloConBoleto} onClick={() => setSoloConBoleto(false)}>Todas con puntos</button>
              <button type="button" className={soloConBoleto ? 'nav-boton activo' : 'nav-boton'} aria-pressed={soloConBoleto} onClick={() => setSoloConBoleto(true)}>Solo las que ya tienen boleto</button>
            </div>
            <button type="button" className="btn" onClick={() => descargarXlsx(hojaExcelMesEnCurso(vistas), `Boletos_hasta_hoy_${mes.split(' ')[0].toLowerCase()}_${mesKey.slice(0, 4)}.xlsx`)} disabled={!vistas.length}>Descargar Excel</button>
          </div>
          {!vistas.length ? <p className="muted small">Nadie coincide con la búsqueda.</p> : (
            <div className="tabla-desplazable">
              <table className="tabla rifa-en-curso-tabla">
                <thead><tr><th>Nombre</th><th className="num">Puntos del mes</th><th className="num">Boletos que lleva</th><th className="num">Le faltan</th><th>Avance</th></tr></thead>
                <tbody>
                  {vistas.map(f => (
                    <tr key={f.personaId}>
                      <td>{f.nombre}</td>
                      <td className="num">{pts(f.puntos)}</td>
                      <td className="num"><strong>{f.boletos}</strong></td>
                      <td className="num">{pts(f.faltan)}</td>
                      <td><div className="barra-progreso" role="img" aria-label={`${pts(f.puntos)} de ${pts(f.meta)} puntos para ${f.boletos ? 'otro boleto' : 'su primer boleto'}`}><div style={{ width: `${Math.min(100, (f.puntos / f.meta) * 100)}%` }} /></div></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </section>
  );
}
