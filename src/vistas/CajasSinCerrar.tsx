// Aviso: cajas de días anteriores que se quedaron abiertas (sin corte).
// Su efectivo no se ha cuadrado; con "Hacer su corte" se cierran con las
// ventas de ESE día, igual que el corte normal.
import { useState } from 'react';
import { nombreCaja, type TurnoCaja } from '../caja/turno';
import { descartarCaja, useCajasSinCerrar, useVentasDelDia } from '../caja/turnos';
import { db } from '../firebase';
import { AccionesModal, MarcoModal } from './Modal';
import type { PerfilUsuario } from '../sesion/perfil';
import { CerrarCaja } from './Corte';

const fechaLarga = (f: string) => new Date(`${f}T12:00:00`).toLocaleDateString('es-MX', { weekday: 'long', day: 'numeric', month: 'long' });

function CerrarDeOtroDia({ turno, perfil, onListo, onCerrar }: { turno: TurnoCaja; perfil: PerfilUsuario; onListo: (m: string) => void; onCerrar: () => void }) {
  const ventas = useVentasDelDia(turno.fecha);
  if (ventas.estado !== 'listo') return null;
  return <CerrarCaja caja={turno.caja} fecha={turno.fecha} turno={turno} ventas={ventas.ventas} ajustes={ventas.ajustes} perfil={perfil} onListo={m => onListo(m)} onCerrar={onCerrar} />;
}

export function AvisoCajasSinCerrar({ hoy, perfil }: { hoy: string; perfil: PerfilUsuario }) {
  const pendientes = useCajasSinCerrar(hoy);
  const [cerrando, setCerrando] = useState<TurnoCaja | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [quitando, setQuitando] = useState<TurnoCaja | null>(null);
  const [motivo, setMotivo] = useState('');
  const [errorQuitar, setErrorQuitar] = useState<string | null>(null);
  const [enviandoQuitar, setEnviandoQuitar] = useState(false);
  const puedeCerrar = perfil.rol === 'admin' || perfil.rol === 'encargado';
  if (!pendientes.length && !aviso) return null;
  return (
    <div className="aviso-cajas-sin-cerrar" role="alert">
      {aviso && <p className="aviso-ok">{aviso}</p>}
      {pendientes.map(t => (
        <div key={t.id} className="fila-caja-sin-cerrar">
          <span><strong>{nombreCaja(t.caja)} del {fechaLarga(t.fecha)} sigue abierta.</strong> Abrió {t.abiertaPor.nombre}. Su efectivo no se ha cuadrado: haz su corte.</span>
          <span className="acciones">
            {puedeCerrar ? <button className="btn primario" onClick={() => setCerrando(t)}>Hacer su corte</button> : <span className="muted small">Avisa a Encargado o Administración.</span>}
            {perfil.rol === 'admin' && <button className="btn peligro" onClick={() => { setQuitando(t); setMotivo('Caja de prueba'); setErrorQuitar(null); }}>Quitar caja</button>}
          </span>
        </div>
      ))}
      {quitando && (
        <MarcoModal titulo={`Quitar ${nombreCaja(quitando.caja)} del ${fechaLarga(quitando.fecha)}`} onCerrar={() => setQuitando(null)} enviando={enviandoQuitar}
          onEnviar={async e => {
            e.preventDefault();
            setEnviandoQuitar(true);
            const err = await descartarCaja(db, quitando, motivo, perfil);
            setEnviandoQuitar(false);
            if (err) return setErrorQuitar(err);
            setAviso(`${nombreCaja(quitando.caja)} del ${fechaLarga(quitando.fecha)} se quitó (sin corte).`);
            setQuitando(null);
          }}>
          <p>Úsalo para cajas de prueba o que se abrieron por error. Queda cerrada <strong>sin corte</strong> y marcada como quitada, con el motivo. Si tuvo ventas reales, mejor haz su corte.</p>
          <label className="campo"><span>Motivo</span><input value={motivo} onChange={e => setMotivo(e.target.value)} autoFocus /></label>
          {errorQuitar && <p className="error" role="alert">{errorQuitar}</p>}
          <AccionesModal>
            <button type="button" className="btn" onClick={() => setQuitando(null)} disabled={enviandoQuitar}>Cancelar</button>
            <button type="submit" className="btn peligro" disabled={enviandoQuitar}>{enviandoQuitar ? 'Quitando…' : 'Quitar caja'}</button>
          </AccionesModal>
        </MarcoModal>
      )}
      {cerrando && (
        <CerrarDeOtroDia turno={cerrando} perfil={perfil} onCerrar={() => setCerrando(null)} onListo={m => { setCerrando(null); setAviso(m); }} />
      )}
    </div>
  );
}
