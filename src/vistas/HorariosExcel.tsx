// Horarios → "Cargar desde Excel" (Administración y Encargado): lee la hoja
// "Rol" del Excel semanal en el aparato, relaciona cada nombre con una
// persona de Horarios, enseña la vista previa (amarillo = cambia contra lo
// guardado, rojo = no se entiende) y guarda la semana completa de cada quien.
// A quien no viene en el Excel no se le toca nada.
import { useEffect, useMemo, useState } from 'react';
import { db } from '../firebase';
import type { PerfilUsuario } from '../sesion/perfil';
import { leerLibroXlsx } from '../exportar/leerXlsx';
import { guardarHorariosExcel, nombresExcelRecordados, useHorariosSemana } from '../checador/acciones';
import { DIAS_SEMANA, NOMBRE_DIA, sumarDias } from '../checador/modelo';
import {
  cambiaDia, emparejar, hojaRol, interpretarRol, normalizarTexto, semanaDeFila, textoCeldaPrevia,
  type FilaExcel, type PersonaHorario
} from '../checador/horariosExcel';
import { textoDia } from './HorariosPersonal';
import { AccionesModal, MarcoModal, useEnvio } from './Modal';

const NO_CARGAR = '__no';
const fechaCorta = (f: string) => new Date(`${f}T12:00:00Z`).toLocaleDateString('es-MX', { day: 'numeric', month: 'short', timeZone: 'UTC' });

export function CargarHorariosExcel({ perfil, personas, onCerrar, onListo }: {
  perfil: PerfilUsuario; personas: PersonaHorario[]; onCerrar: () => void; onListo: (inicio: string, cuantas: number) => void;
}) {
  const [leyendo, setLeyendo] = useState(false);
  const [errorArchivo, setErrorArchivo] = useState<string | null>(null);
  const [rol, setRol] = useState<{ inicio: string; filas: FilaExcel[] } | null>(null);

  async function elegir(archivo: File | null) {
    setErrorArchivo(null);
    setRol(null);
    if (!archivo) return;
    setLeyendo(true);
    try {
      const libro = await leerLibroXlsx(await archivo.arrayBuffer());
      const hoja = hojaRol(libro);
      if (!hoja) { setErrorArchivo(`El archivo no tiene una hoja "Rol" (trae: ${libro.map(h => h.nombre).join(', ') || 'ninguna'}).`); return; }
      const r = interpretarRol(hoja.filas);
      if (!r.ok) { setErrorArchivo(r.error); return; }
      setRol({ inicio: r.inicio, filas: r.filas });
    } catch {
      setErrorArchivo('No se pudo leer el archivo. Debe ser un Excel (.xlsx).');
    } finally {
      setLeyendo(false);
    }
  }

  return (
    <MarcoModal titulo="Cargar horarios desde Excel" clase="modal-amplio" onCerrar={onCerrar} sinConfirmar={!rol}>
      <p className="muted small">Usa el Excel de horarios de la semana: se lee la hoja "Rol" (jueves a miércoles). Nada se guarda hasta que revises la vista previa.</p>
      <label className="campo">
        <span>Archivo de Excel (.xlsx)</span>
        <input type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" onChange={e => void elegir(e.target.files?.[0] ?? null)} disabled={leyendo} />
      </label>
      {leyendo && <p className="muted">Leyendo el Excel…</p>}
      {errorArchivo && <p className="error" role="alert">{errorArchivo}</p>}
      {rol ? <VistaPrevia perfil={perfil} personas={personas} inicio={rol.inicio} filas={rol.filas} onCerrar={onCerrar} onListo={onListo} /> : (
        <AccionesModal><button type="button" className="btn" onClick={onCerrar}>Cancelar</button></AccionesModal>
      )}
    </MarcoModal>
  );
}

function VistaPrevia({ perfil, personas, inicio, filas, onCerrar, onListo }: {
  perfil: PerfilUsuario; personas: PersonaHorario[]; inicio: string; filas: FilaExcel[]; onCerrar: () => void; onListo: (inicio: string, cuantas: number) => void;
}) {
  const guardados = useHorariosSemana(db, inicio);
  const porPersona = useMemo(() => new Map((guardados ?? []).map(h => [h.personaUid, h])), [guardados]);
  const [asignado, setAsignado] = useState<Record<string, string> | null>(null);
  const { enviando, error, setError, enviar } = useEnvio();
  const clave = (f: FilaExcel) => normalizarTexto(f.nombre);

  // Elección recordada de otras semanas, o la única persona con ese nombre.
  useEffect(() => {
    let vivo = true;
    void nombresExcelRecordados(db, filas.map(clave)).then(rec => {
      if (!vivo) return;
      setAsignado(Object.fromEntries(filas.map(f => [clave(f), emparejar(f.nombre, personas, rec).uid ?? ''])));
    });
    return () => { vivo = false; };
  }, [filas, personas]);

  if (!asignado || !guardados) return <p className="muted">Preparando la vista previa…</p>;

  const usados = new Map<string, number>();
  Object.values(asignado).forEach(uid => { if (uid && uid !== NO_CARGAR) usados.set(uid, (usados.get(uid) ?? 0) + 1); });
  const sinElegir = filas.filter(f => !asignado[clave(f)]);
  const repetidas = personas.filter(p => (usados.get(p.uid) ?? 0) > 1);
  const conError = filas.filter(f => { const u = asignado[clave(f)]; return u && u !== NO_CARGAR && DIAS_SEMANA.some(k => f.dias[k].error); });
  const sinHorario = personas.filter(p => !usados.has(p.uid));
  const aGuardar = filas.flatMap(f => {
    const p = personas.find(x => x.uid === asignado[clave(f)]);
    const semana = p ? semanaDeFila(f, p, inicio) : null;
    return semana ? [{ semana, nombreExcel: clave(f) }] : [];
  });
  const bloqueo = sinElegir.length ? `Elige a quién corresponde: ${sinElegir.map(f => f.nombre).join(', ')}.`
    : repetidas.length ? `Elegiste dos veces a ${repetidas.map(p => p.nombre).join(', ')}.`
    : conError.length ? `Hay celdas en rojo que no se entienden (${conError.map(f => f.nombre).join(', ')}): corrígelas en el Excel y vuelve a cargarlo, o elige "No cargar" para esa persona.`
    : !aGuardar.length ? 'No hay horarios para guardar.' : null;

  function guardar() {
    if (bloqueo) return setError(bloqueo);
    void enviar(async () => {
      const err = await guardarHorariosExcel(db, aGuardar, inicio, perfil);
      if (!err) onListo(inicio, aGuardar.length);
      return err;
    });
  }

  return (
    <>
      <p><strong>Semana del {fechaCorta(inicio)} al {fechaCorta(sumarDias(inicio, 6))}</strong> · <span className="muted small"><span className="muestra cambia" /> cambia contra lo guardado · <span className="muestra no-entiende" /> no se entiende</span></p>
      <div className="tabla-scroll">
        <table className="tabla tabla-horarios vista-excel">
          <thead>
            <tr>
              <th>En el Excel</th>
              <th>Persona</th>
              {DIAS_SEMANA.map((k, i) => <th key={k}>{NOMBRE_DIA[k].slice(0, 3)} <span className="muted small bloque">{fechaCorta(sumarDias(inicio, i))}</span></th>)}
            </tr>
          </thead>
          <tbody>
            {filas.map(f => {
              const k0 = clave(f);
              const uid = asignado[k0];
              const antes = uid && uid !== NO_CARGAR ? porPersona.get(uid) : undefined;
              const candidatas = emparejar(f.nombre, personas, {}).candidatas;
              return (
                <tr key={k0} className={uid === NO_CARGAR ? 'no-cargar' : ''}>
                  <td><strong>{f.nombre}</strong></td>
                  <td>
                    <select
                      aria-label={`Persona para ${f.nombre}`}
                      className={!uid || (usados.get(uid) ?? 0) > 1 ? 'pendiente' : ''}
                      value={uid}
                      onChange={e => { setError(null); setAsignado(a => ({ ...a!, [k0]: e.target.value })); }}
                    >
                      <option value="">{candidatas.length > 1 ? 'Hay varias: elige…' : 'Elige a quién…'}</option>
                      {(candidatas.length ? [...candidatas, ...personas.filter(p => !candidatas.includes(p))] : personas).map(p => <option key={p.uid} value={p.uid}>{p.nombre}</option>)}
                      <option value={NO_CARGAR}>No cargar a esta persona</option>
                    </select>
                  </td>
                  {DIAS_SEMANA.map(k => {
                    const c = f.dias[k];
                    const clase = c.error ? 'no-entiende' : uid && uid !== NO_CARGAR && cambiaDia(c.dia, antes?.dias[k]) ? 'cambia' : c.dia?.descanso ? 'descanso' : '';
                    return (
                      <td key={k} className={clase} title={c.error ?? (clase === 'cambia' ? `Antes: ${textoDia(antes?.dias[k])}` : undefined)}>
                        {textoCeldaPrevia(c)}
                        {c.error && <span className="solo-lector"> ({c.error})</span>}
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {sinHorario.length > 0 && (
        <div className="sin-horario-excel">
          <strong>Sin horario en el Excel</strong>
          <p className="muted small">No vienen en el archivo; su horario de esta semana se queda como está.</p>
          <p>{sinHorario.map(p => `${p.nombre}${porPersona.has(p.uid) ? ' (ya tiene horario)' : ''}`).join(' · ')}</p>
        </div>
      )}
      {(error || bloqueo) && <p className={error ? 'error' : 'muted small'} role={error ? 'alert' : undefined}>{error ?? bloqueo}</p>}
      <AccionesModal>
        <button type="button" className="btn" onClick={onCerrar} disabled={enviando}>Cancelar</button>
        <button type="button" className="btn primario" onClick={guardar} disabled={enviando || !!bloqueo}>{enviando ? 'Guardando…' : `Guardar horarios (${aGuardar.length})`}</button>
      </AccionesModal>
    </>
  );
}
