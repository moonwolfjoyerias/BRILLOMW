// Ficha de la e/l → "Borrar cuenta" (solo Administración). Primero pregunta
// si tiene otra cuenta para pasarle sus datos; si no, a quién pasa su equipo.
// Se confirma escribiendo su nombre. Ver personas/borrarCuenta.ts.
import { useMemo, useState } from 'react';
import { db, dbEquipo } from '../firebase';
import { equipoActual } from '../plataforma';
import type { PerfilUsuario } from '../sesion/perfil';
import { AccionesModal, MarcoModal } from './Modal';
import { borrarCuenta } from '../personas/borrarCuenta';
import { equipoActivoDirecto, lideresDisponibles, nombreCompletoPersona, superiorSugerida, type PersonaAdmin } from '../personas/modelo';

const normal = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

export function BorrarCuenta({ p, personas, perfil, onCerrar, onListo }: { p: PersonaAdmin; personas: PersonaAdmin[]; perfil: PerfilUsuario; onCerrar: () => void; onListo: (m: string) => void }) {
  const nombre = nombreCompletoPersona(p);
  const [tieneOtra, setTieneOtra] = useState<boolean | null>(null);
  const [busca, setBusca] = useState('');
  const [destino, setDestino] = useState<PersonaAdmin | null>(null);
  const [lider, setLider] = useState<string>(superiorSugerida(personas, p)?.id ?? '');
  const [confirma, setConfirma] = useState('');
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const equipo = equipoActivoDirecto(personas, p.id);
  const opciones = useMemo(() => {
    const q = normal(busca);
    if (q.length < 2) return [];
    return personas
      .filter(x => x.id !== p.id && x.estado !== 'baja')
      .filter(x => normal(`${nombreCompletoPersona(x)} ${x.usuario} ${x.telefono}`).includes(q))
      .slice(0, 8);
  }, [busca, personas, p.id]);
  const primerNombre = (p.nombre || nombre).split(' ')[0];
  const listo = tieneOtra !== null && (!tieneOtra || destino) && normal(confirma) === normal(primerNombre);

  return (
    <MarcoModal titulo={`Borrar la cuenta de ${nombre}`} onCerrar={onCerrar} enviando={enviando}
      onEnviar={async e => {
        e.preventDefault();
        if (!listo) return;
        setEnviando(true);
        const r = await borrarCuenta(db, dbEquipo, p, personas, { fusionarCon: tieneOtra ? destino : null, liderEquipo: lider || null }, perfil, equipoActual());
        setEnviando(false);
        if (!r.ok) return setError(r.mensaje);
        onListo(r.mensaje);
      }}>
      <p>Ya no podrá entrar a la página y quedará <strong>dada de baja</strong>. Sus ventas, tickets y comisiones pasadas se conservan para cortes y reportes.</p>

      <fieldset className="pregunta-borrar">
        <legend>¿Tiene otra cuenta? <span className="muted small">(por ejemplo, perdió su contraseña y se le creó una nueva)</span></legend>
        <label className="check"><input type="radio" name="otra" checked={tieneOtra === true} onChange={() => setTieneOtra(true)} /> Sí: pasar sus datos a la otra cuenta</label>
        <label className="check"><input type="radio" name="otra" checked={tieneOtra === false} onChange={() => { setTieneOtra(false); setDestino(null); }} /> No tiene otra cuenta</label>
      </fieldset>

      {tieneOtra && (
        <div className="campo">
          <span>Busca la otra cuenta (nombre, membresía o teléfono)</span>
          {destino ? (
            <div className="destino-elegido">
              <strong>{nombreCompletoPersona(destino)}</strong> <span className="muted small">{destino.usuario || 'sin usuario'} · {destino.tipo === 'lider' ? 'Líder' : 'Emprendedora'}</span>
              <button type="button" className="btn mini" onClick={() => setDestino(null)}>Cambiar</button>
              <p className="muted small">Se le pasan: compras de Plan MW, tickets, saldo a favor, plan de constancia, apartados, pedidos, cambios físicos, su equipo{p.tipo === 'lider' ? ' (y queda como líder)' : ''} y su lugar en el árbol.</p>
            </div>
          ) : (
            <>
              <input value={busca} onChange={e => setBusca(e.target.value)} placeholder="Ej. María López o MW0123" autoFocus />
              <ul className="resultados-cliente">
                {opciones.map(x => (
                  <li key={x.id}><button type="button" className="btn izq ancho" onClick={() => setDestino(x)}><strong>{nombreCompletoPersona(x)}</strong><span className="muted small">{x.usuario || 'sin usuario'} · {x.telefono || 'sin teléfono'}</span></button></li>
                ))}
                {busca.trim().length >= 2 && !opciones.length && <li className="muted small">No encontré otra cuenta con ese dato.</li>}
              </ul>
            </>
          )}
        </div>
      )}

      {tieneOtra === false && equipo.length > 0 && (
        <label className="campo"><span>Su equipo ({equipo.length} persona{equipo.length === 1 ? '' : 's'}) pasa a</span>
          <select value={lider} onChange={e => setLider(e.target.value)}>
            <option value="">Sin líder asignada (decidir después)</option>
            {lideresDisponibles(personas, p.id).map(l => <option key={l.id} value={l.id}>{nombreCompletoPersona(l)}{l.usuario ? ` · ${l.usuario}` : ''}</option>)}
          </select>
        </label>
      )}

      {tieneOtra !== null && (
        <label className="campo"><span>Para confirmar escribe su nombre: <strong>{primerNombre}</strong></span>
          <input value={confirma} onChange={e => setConfirma(e.target.value)} autoComplete="off" />
        </label>
      )}
      {error && <p className="error" role="alert">{error}</p>}
      <AccionesModal>
        <button type="button" className="btn" onClick={onCerrar} disabled={enviando}>Cancelar</button>
        <button type="submit" className="btn peligro-lleno" disabled={!listo || enviando}>{enviando ? 'Borrando…' : tieneOtra ? 'Pasar datos y borrar cuenta' : 'Borrar cuenta'}</button>
      </AccionesModal>
    </MarcoModal>
  );
}
