// Configuración → Cajas (solo Administración): lugares (tienda, evento,
// sucursal) y sus cajas. Nada se borra: se desactiva. Cada cambio queda en la
// bitácora. Ver caja/cajas.ts.
import { useState, type FormEvent } from 'react';
import { db } from '../firebase';
import { equipoActual } from '../plataforma';
import type { PerfilUsuario } from '../sesion/perfil';
import {
  activarCaja, activarLugar, agregarCaja, agregarLugar, cajasOrdenadas, editarCaja, lugaresActivos, moverCaja, nombreDeLugar, renombrarLugar, useCajas,
  type Caja, type ConfigCajas, type Lugar, type Resultado
} from '../caja/cajas';
import { guardarCambioCajas } from '../caja/accionesCajas';
import { AccionesModal, MarcoModal } from './Modal';

type Cambio = (actual: ConfigCajas, abiertas: string[]) => Resultado;

export function ConfigCajas({ perfil }: { perfil: PerfilUsuario }) {
  const cajas = useCajas();
  const [aviso, setAviso] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [lugarEditando, setLugarEditando] = useState<Lugar | null>(null);
  const [cajaEditando, setCajaEditando] = useState<Caja | null>(null);
  const [nuevoLugar, setNuevoLugar] = useState('');
  const [nuevaCaja, setNuevaCaja] = useState('');
  const activos = lugaresActivos(cajas);
  const [lugarNueva, setLugarNueva] = useState('');
  const lugarParaNueva = activos.some(l => l.id === lugarNueva) ? lugarNueva : activos[0]?.id ?? '';
  const lista = cajasOrdenadas(cajas);

  /** Guarda un cambio; regresa el error o null. Desde una ventana, el error se muestra en ella. */
  async function guardar(cambio: Cambio, listo: string, enVentana = false): Promise<string | null> {
    setOcupado(true);
    setError(null);
    setAviso(null);
    const err = await guardarCambioCajas(db, cambio, perfil, equipoActual());
    setOcupado(false);
    if (err) { if (!enVentana) setError(err); }
    else setAviso(listo);
    return err;
  }

  const agregarL = async (e: FormEvent) => {
    e.preventDefault();
    const n = nuevoLugar.trim();
    if (!(await guardar(c => agregarLugar(c, n), `Lugar "${n}" agregado.`))) setNuevoLugar('');
  };
  const agregarC = async (e: FormEvent) => {
    e.preventDefault();
    const n = nuevaCaja.trim();
    if (!(await guardar(c => agregarCaja(c, n, lugarParaNueva), `Caja "${n}" agregada en ${nombreDeLugar(cajas, lugarParaNueva)}. Ya se puede elegir en "Este equipo es".`))) setNuevaCaja('');
  };

  return (
    <div className="config-cajas">
      <p className="muted small">
        Cada caja pertenece a un lugar (tienda, evento, sucursal). El inventario es uno solo y los folios son de toda la tienda.
        Las cajas y los lugares no se borran: se desactivan, y su historial y sus cortes se siguen viendo con su nombre.
      </p>
      {aviso && <p className="aviso-ok" role="status">{aviso}</p>}
      {error && <p className="error" role="alert">{error}</p>}

      <div className="config-grupo">
        <h2>Lugares</h2>
        <ul className="lista-config-cajas">
          {cajas.lugares.map(l => {
            const suyas = cajas.cajas.filter(c => c.lugarId === l.id);
            const activasL = suyas.filter(c => c.activa).length;
            return (
              <li key={l.id} className={l.activo ? undefined : 'inactiva'}>
                <span className="config-cajas-nombre">
                  <strong>{l.nombre}</strong>
                  <span className="muted small">{suyas.length ? `${activasL} caja${activasL === 1 ? '' : 's'} activa${activasL === 1 ? '' : 's'}${suyas.length > activasL ? ` · ${suyas.length - activasL} desactivada${suyas.length - activasL === 1 ? '' : 's'}` : ''}` : 'Sin cajas'}</span>
                </span>
                {!l.activo && <span className="chip neutro">Desactivado</span>}
                <span className="en-linea">
                  <button type="button" className="btn mini" disabled={ocupado} onClick={() => setLugarEditando(l)}>Renombrar</button>
                  <button type="button" className={l.activo ? 'btn mini peligro' : 'btn mini'} disabled={ocupado}
                    onClick={() => void guardar(c => activarLugar(c, l.id, !l.activo), `${l.nombre} ${l.activo ? 'desactivado' : 'activado'}.`)}>
                    {l.activo ? 'Desactivar' : 'Activar'}
                  </button>
                </span>
              </li>
            );
          })}
        </ul>
        <form className="agregar-tipo" onSubmit={agregarL}>
          <input value={nuevoLugar} onChange={e => setNuevoLugar(e.target.value)} placeholder="Nuevo lugar (ej. Expo Navidad, Sucursal Centro)" aria-label="Nombre del lugar nuevo" maxLength={40} />
          <button type="submit" className="btn" disabled={ocupado || !nuevoLugar.trim()}>Agregar lugar</button>
        </form>
      </div>

      <div className="config-grupo">
        <h2>Cajas</h2>
        <p className="muted small">El orden es el que se ve en "Este equipo es", en el corte y en "Mandar a caja".</p>
        <ul className="lista-config-cajas">
          {lista.map((c, i) => (
            <li key={c.id} className={c.activa ? undefined : 'inactiva'}>
              <span className="config-cajas-orden">
                <button type="button" className="btn mini" aria-label={`Subir ${c.nombre}`} disabled={ocupado || i === 0} onClick={() => void guardar(x => moverCaja(x, c.id, -1), `${c.nombre} subió en el orden.`)}>↑</button>
                <button type="button" className="btn mini" aria-label={`Bajar ${c.nombre}`} disabled={ocupado || i === lista.length - 1} onClick={() => void guardar(x => moverCaja(x, c.id, 1), `${c.nombre} bajó en el orden.`)}>↓</button>
              </span>
              <span className="config-cajas-nombre">
                <strong>{c.nombre}</strong>
                <span className="muted small">{nombreDeLugar(cajas, c.lugarId)}</span>
              </span>
              {!c.activa && <span className="chip neutro">Desactivada</span>}
              <span className="en-linea">
                <button type="button" className="btn mini" disabled={ocupado} onClick={() => setCajaEditando(c)}>Editar</button>
                <button type="button" className={c.activa ? 'btn mini peligro' : 'btn mini'} disabled={ocupado}
                  onClick={() => void guardar((x, abiertas) => activarCaja(x, c.id, !c.activa, abiertas), `${c.nombre} ${c.activa ? 'desactivada' : 'activada'}.`)}>
                  {c.activa ? 'Desactivar' : 'Activar'}
                </button>
              </span>
            </li>
          ))}
        </ul>
        <form className="agregar-caja" onSubmit={agregarC}>
          <input value={nuevaCaja} onChange={e => setNuevaCaja(e.target.value)} placeholder="Nueva caja (ej. Caja 3, Caja Expo)" aria-label="Nombre de la caja nueva" maxLength={30} />
          <select value={lugarParaNueva} onChange={e => setLugarNueva(e.target.value)} aria-label="Lugar de la caja nueva">
            {activos.map(l => <option key={l.id} value={l.id}>{l.nombre}</option>)}
          </select>
          <button type="submit" className="btn" disabled={ocupado || !nuevaCaja.trim() || !lugarParaNueva}>Agregar caja</button>
        </form>
      </div>

      {lugarEditando && (
        <RenombrarLugar lugar={lugarEditando} onCerrar={() => setLugarEditando(null)}
          onGuardar={n => guardar(c => renombrarLugar(c, lugarEditando.id, n), `El lugar ahora se llama "${n}".`, true).then(err => { if (!err) setLugarEditando(null); return err; })} />
      )}
      {cajaEditando && (
        <EditarCaja caja={cajaEditando} config={cajas} onCerrar={() => setCajaEditando(null)}
          onGuardar={(nombre, lugarId) => guardar(c => editarCaja(c, cajaEditando.id, { nombre, lugarId }), `${nombre} guardada.`, true).then(err => { if (!err) setCajaEditando(null); return err; })} />
      )}
    </div>
  );
}

function RenombrarLugar({ lugar, onCerrar, onGuardar }: { lugar: Lugar; onCerrar: () => void; onGuardar: (nombre: string) => Promise<string | null> }) {
  const [nombre, setNombre] = useState(lugar.nombre);
  const [error, setError] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  return (
    <MarcoModal titulo={`Renombrar ${lugar.nombre}`} onCerrar={onCerrar} enviando={enviando} sinConfirmarGuardar
      onEnviar={async e => { e.preventDefault(); setEnviando(true); const err = await onGuardar(nombre.trim()); setEnviando(false); setError(err); }}>
      <label className="campo"><span>Nombre del lugar</span><input value={nombre} onChange={e => setNombre(e.target.value)} maxLength={40} autoFocus /></label>
      {error && <p className="error" role="alert">{error}</p>}
      <AccionesModal>
        <button type="button" className="btn" onClick={onCerrar}>Cancelar</button>
        <button type="submit" className="btn primario" disabled={enviando || !nombre.trim()}>{enviando ? 'Guardando…' : 'Guardar'}</button>
      </AccionesModal>
    </MarcoModal>
  );
}

function EditarCaja({ caja, config, onCerrar, onGuardar }: { caja: Caja; config: ConfigCajas; onCerrar: () => void; onGuardar: (nombre: string, lugarId: string) => Promise<string | null> }) {
  const [nombre, setNombre] = useState(caja.nombre);
  const [lugarId, setLugarId] = useState(caja.lugarId);
  const [error, setError] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  // Su lugar actual siempre se puede dejar; para cambiarla, solo lugares activos.
  const lugares = config.lugares.filter(l => l.activo || l.id === caja.lugarId);
  return (
    <MarcoModal titulo={`Editar ${caja.nombre}`} onCerrar={onCerrar} enviando={enviando} sinConfirmarGuardar
      onEnviar={async e => { e.preventDefault(); setEnviando(true); const err = await onGuardar(nombre.trim(), lugarId); setEnviando(false); setError(err); }}>
      <label className="campo"><span>Nombre de la caja</span><input value={nombre} onChange={e => setNombre(e.target.value)} maxLength={30} autoFocus /></label>
      <label className="campo"><span>Lugar</span>
        <select value={lugarId} onChange={e => setLugarId(e.target.value)}>
          {lugares.map(l => <option key={l.id} value={l.id}>{l.nombre}{l.activo ? '' : ' (desactivado)'}</option>)}
        </select>
      </label>
      <p className="muted small">El historial de esta caja (ventas, turnos y cortes) se queda ligado a ella; solo cambia cómo se llama y dónde se agrupa.</p>
      {error && <p className="error" role="alert">{error}</p>}
      <AccionesModal>
        <button type="button" className="btn" onClick={onCerrar}>Cancelar</button>
        <button type="submit" className="btn primario" disabled={enviando || !nombre.trim()}>{enviando ? 'Guardando…' : 'Guardar'}</button>
      </AccionesModal>
    </MarcoModal>
  );
}
