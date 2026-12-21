// Horarios del personal (Administración y Encargado): una semana (inicio a
// domingo) × las personas de Nómina. Se captura normalmente cada miércoles.
// Cada cambio queda en la bitácora. No toca la nómina.
import { useMemo, useState } from 'react';
import { db } from '../firebase';
import type { PerfilUsuario } from '../sesion/perfil';
import { useCuentasEquipo } from '../nomina/acciones';
import { copiarSemanaAnterior, guardarHorario, useHorariosSemana } from '../checador/acciones';
import {
  DIA_VACIO, DIAS_SEMANA, NOMBRE_DIA, fechaTienda, inicioSemana, revisarHorarioDia, sumarDias,
  type DiaSemana, type HorarioDia, type HorarioSemana
} from '../checador/modelo';
import { AccionesModal, MarcoModal, useEnvio } from './Modal';
import { CuentasFuera } from './CuentasFuera';
import { CargarHorariosExcel } from './HorariosExcel';

export interface PersonaNomina { uid: string; nombre: string }

/** Las personas de Nómina: cuentas activas de Staff, Encargado y Administración. */
export function usePersonasNomina(): PersonaNomina[] | null {
  const cuentas = useCuentasEquipo(db, true);
  return useMemo(() => cuentas?.filter(c => c.activa && !c.sinNomina).map(c => ({ uid: c.uid, nombre: c.nombre })).sort((a, b) => a.nombre.localeCompare(b.nombre, 'es')) ?? null, [cuentas]);
}

const fechaCorta = (f: string) => new Date(`${f}T12:00:00Z`).toLocaleDateString('es-MX', { day: 'numeric', month: 'short', timeZone: 'UTC' });

export function textoDia(d: HorarioDia | undefined): string {
  if (!d) return '—';
  if (d.descanso) return 'Descanso';
  if (!d.entrada) return '—';
  return `${d.entrada}–${d.salida}`;
}

export function HorariosPersonal({ perfil }: { perfil: PerfilUsuario }) {
  const [inicio, setInicio] = useState(() => inicioSemana(fechaTienda()));
  const personas = usePersonasNomina();
  const horarios = useHorariosSemana(db, inicio);
  const [editando, setEditando] = useState<PersonaNomina | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [copiando, setCopiando] = useState(false);
  const [excel, setExcel] = useState(false);
  const puedeExcel = perfil.rol === 'admin' || perfil.rol === 'encargado';
  const porPersona = useMemo(() => new Map((horarios ?? []).map(h => [h.personaUid, h])), [horarios]);
  const hoy = fechaTienda();

  async function copiar() {
    if (!personas || !horarios) return;
    setCopiando(true);
    const r = await copiarSemanaAnterior(db, inicio, personas, horarios, perfil);
    setCopiando(false);
    setAviso(r.error ?? (r.copiadas ? `Se copiaron ${r.copiadas} horarios de la semana anterior.` : 'No había nada que copiar: quien tenía horario la semana pasada ya tiene uno esta semana.'));
  }

  return (
    <section className="horarios-personal">
      <div className="encabezado-seccion con-accion">
        <div>
          <h1>Horarios</h1>
          <p className="muted">Horario de cada persona por semana. Con él, el checador marca retardos y faltas (no toca la nómina).</p>
        </div>
        <div className="acciones izquierda sin-margen">
          {puedeExcel && <button className="btn" onClick={() => setExcel(true)} disabled={!personas}>Cargar desde Excel</button>}
          <button className="btn" onClick={copiar} disabled={copiando || !personas || !horarios}>{copiando ? 'Copiando…' : 'Copiar semana anterior'}</button>
        </div>
      </div>
      <div className="semana-selector" role="group" aria-label="Semana">
        <button className="btn" onClick={() => setInicio(sumarDias(inicio, -7))} aria-label="Semana anterior">‹</button>
        <strong>Semana del {fechaCorta(inicio)} al {fechaCorta(sumarDias(inicio, 6))}</strong>
        <button className="btn" onClick={() => setInicio(sumarDias(inicio, 7))} aria-label="Semana siguiente">›</button>
        {inicio !== inicioSemana(hoy) && <button className="btn mini" onClick={() => setInicio(inicioSemana(hoy))}>Esta semana</button>}
      </div>
      {aviso && <p className="aviso-ok" role="status">{aviso}</p>}
      {!personas || !horarios ? <p className="muted">Cargando…</p> : !personas.length ? <p className="muted vacio">No hay personas en Nómina.</p> : (
        <div className="tabla-scroll">
          <table className="tabla tabla-horarios">
            <thead>
              <tr>
                <th>Persona</th>
                {DIAS_SEMANA.map((k, i) => <th key={k} className={sumarDias(inicio, i) === hoy ? 'hoy' : ''}>{NOMBRE_DIA[k].slice(0, 3)} <span className="muted small bloque">{fechaCorta(sumarDias(inicio, i))}</span></th>)}
                <th />
              </tr>
            </thead>
            <tbody>
              {personas.map(p => {
                const h = porPersona.get(p.uid);
                return (
                  <tr key={p.uid} className="fila-clic" tabIndex={0} onClick={() => setEditando(p)} onKeyDown={e => { if (e.key === 'Enter') setEditando(p); }}>
                    <td><strong>{p.nombre}</strong></td>
                    {DIAS_SEMANA.map(k => <td key={k} className={h?.dias[k].descanso ? 'descanso' : ''}>{textoDia(h?.dias[k])}</td>)}
                    <td><span className="btn mini">{h ? 'Editar' : 'Capturar'}</span></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <CuentasFuera perfil={perfil} />
      {excel && personas && (
        <CargarHorariosExcel
          perfil={perfil}
          personas={personas}
          onCerrar={() => setExcel(false)}
          onListo={(semana, cuantas) => { setExcel(false); setInicio(semana); setAviso(`Se cargaron ${cuantas} horario${cuantas === 1 ? '' : 's'} desde Excel para la semana del ${fechaCorta(semana)}.`); }}
        />
      )}
      {editando && (
        <EditarSemana
          perfil={perfil}
          persona={editando}
          inicio={inicio}
          actual={porPersona.get(editando.uid) ?? null}
          onCerrar={() => setEditando(null)}
          onListo={() => { setEditando(null); setAviso(`Horario de ${editando.nombre} guardado.`); }}
        />
      )}
    </section>
  );
}

function EditarSemana({ perfil, persona, inicio, actual, onCerrar, onListo }: {
  perfil: PerfilUsuario; persona: PersonaNomina; inicio: string; actual: HorarioSemana | null; onCerrar: () => void; onListo: () => void;
}) {
  const [dias, setDias] = useState<Record<DiaSemana, HorarioDia>>(() => actual?.dias ?? (Object.fromEntries(DIAS_SEMANA.map(k => [k, { ...DIA_VACIO }])) as Record<DiaSemana, HorarioDia>));
  const { enviando, error, setError, enviar } = useEnvio();
  const cambiar = (k: DiaSemana, c: Partial<HorarioDia>) => setDias(d => ({ ...d, [k]: { ...d[k], ...c } }));
  const copiarLunes = () => setDias(d => Object.fromEntries(DIAS_SEMANA.map(k => [k, k === 'lun' || d[k].descanso ? d[k] : { ...d.lun }])) as Record<DiaSemana, HorarioDia>);

  return (
    <MarcoModal
      titulo={`Horario de ${persona.nombre}`}
      clase="modal-amplio"
      onCerrar={onCerrar}
      enviando={enviando}
      onEnviar={e => {
        e.preventDefault();
        const malo = DIAS_SEMANA.map(k => [k, revisarHorarioDia(dias[k])] as const).find(([, m]) => m);
        if (malo) return setError(`${NOMBRE_DIA[malo[0]]}: ${malo[1]}`);
        void enviar(async () => {
          const err = await guardarHorario(db, { personaUid: persona.uid, nombre: persona.nombre, inicio, dias }, perfil, actual);
          if (!err) onListo();
          return err;
        });
      }}
    >
      <p className="muted small">Semana del {fechaCorta(inicio)} al {fechaCorta(sumarDias(inicio, 6))}. Deja un día vacío si no tiene horario.</p>
      <div className="editar-horario">
        <div className="editar-horario-titulos" aria-hidden="true"><span /><span>Entrada</span><span>Sale a comer</span><span>Regresa</span><span>Salida</span><span /></div>
        {DIAS_SEMANA.map(k => (
          <fieldset key={k} className={dias[k].descanso ? 'dia-horario descanso' : 'dia-horario'}>
            <legend>{NOMBRE_DIA[k]}</legend>
            {(['entrada', 'salidaComida', 'regresoComida', 'salida'] as const).map(c => (
              <label key={c} className="hora-campo">
                <span className="solo-lector">{NOMBRE_DIA[k]} · {c}</span>
                <input type="time" value={dias[k][c]} disabled={dias[k].descanso} onChange={e => cambiar(k, { [c]: e.target.value })} />
              </label>
            ))}
            <label className="check"><input type="checkbox" checked={dias[k].descanso} onChange={e => cambiar(k, { descanso: e.target.checked })} /> Descanso</label>
          </fieldset>
        ))}
      </div>
      <button type="button" className="btn mini" onClick={copiarLunes}>Copiar el inicio a los demás días</button>
      {error && <p className="error" role="alert">{error}</p>}
      <AccionesModal>
        <button type="button" className="btn" onClick={onCerrar} disabled={enviando}>Cancelar</button>
        <button type="submit" className="btn primario" disabled={enviando}>{enviando ? 'Guardando…' : 'Guardar horario'}</button>
      </AccionesModal>
    </MarcoModal>
  );
}
