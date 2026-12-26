// Administración → Alertas de seguridad: quién, qué y cuándo, con "Revisada".
import { useState } from 'react';
import { db } from '../firebase';
import type { PerfilUsuario } from '../sesion/perfil';
import { marcarRevisada, sinRevisar, useAlertasSeguridad } from '../seguridad/alertas';

const cuando = (iso: string) => (iso ? new Date(iso).toLocaleString('es-MX', { dateStyle: 'medium', timeStyle: 'short' }) : '—');

export function AlertasSeguridad({ perfil }: { perfil: PerfilUsuario }) {
  const alertas = useAlertasSeguridad(db, perfil.rol === 'admin');
  const [error, setError] = useState<string | null>(null);
  const [marcando, setMarcando] = useState<string | null>(null);
  if (perfil.rol !== 'admin') return <p className="muted">Solo Administración ve las alertas de seguridad.</p>;
  const pendientes = sinRevisar(alertas);
  return (
    <section className="panel alertas-seguridad">
      <h2>Alertas de seguridad</h2>
      <p className="muted small">
        Las crea el servidor cuando alguien cambia el stock sin registrar un movimiento o cambia muchos puntos del árbol de equipo.
        {alertas && ` ${pendientes ? `${pendientes} sin revisar.` : 'Todo revisado.'}`}
      </p>
      {error && <p className="error" role="alert">{error}</p>}
      {alertas === null ? (
        <p className="muted" role="status">Cargando…</p>
      ) : !alertas.length ? (
        <p className="muted">No hay alertas.</p>
      ) : (
        <div className="tabla-scroll">
          <table className="tabla">
            <thead><tr><th>Cuándo</th><th>Quién</th><th>Qué pasó</th><th></th></tr></thead>
            <tbody>
              {alertas.map(a => (
                <tr key={a.id} className={a.revisada ? 'revisada' : 'nueva'}>
                  <td className="nowrap">{cuando(a.en)}</td>
                  <td>{a.quien}</td>
                  <td>{a.que}</td>
                  <td className="nowrap">
                    {a.revisada ? (
                      <span className="chip ok">Revisada{a.revisadaPor ? ` · ${a.revisadaPor}` : ''}</span>
                    ) : (
                      <button className="btn" disabled={marcando === a.id} onClick={async () => {
                        setMarcando(a.id);
                        setError(await marcarRevisada(db, a.id, perfil.nombre));
                        setMarcando(null);
                      }}>Revisada</button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
