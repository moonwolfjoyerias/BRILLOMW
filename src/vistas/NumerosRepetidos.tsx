// Emprendedoras y Líderes → "Números repetidos" (solo Administración).
// Lista los grupos de cuentas con el mismo WhatsApp (10 dígitos) para
// corregirlos a mano. Solo lectura: no junta ni borra nada.
import { useState } from 'react';
import { gruposTelefonoRepetido } from '../personas/telefono';
import { ESTADOS_CUENTA_PERSONA, nombreCompletoPersona, type PersonaAdmin } from '../personas/modelo';
import { fechaCortaMexico } from '../personas/activasDesde';
import { MarcoModal } from './Modal';

const telefonoBonito = (t: string) => (t.length === 10 ? `${t.slice(0, 3)} ${t.slice(3, 6)} ${t.slice(6)}` : t);

export function NumerosRepetidos({ personas, onVer }: { personas: PersonaAdmin[]; onVer: (id: string) => void }) {
  const [abierto, setAbierto] = useState(false);
  const grupos = gruposTelefonoRepetido(personas);
  return (
    <>
      <button type="button" className="btn" onClick={() => setAbierto(true)}>
        Números repetidos{grupos.length ? ` (${grupos.length})` : ''}
      </button>
      {abierto && (
        <MarcoModal titulo="Números repetidos" onCerrar={() => setAbierto(false)} sinConfirmar clase="modal-amplio">
          <p className="muted">
            Cuentas que comparten el mismo WhatsApp. Los tickets y avisos le pueden llegar a la otra persona:
            corrige el número en la ficha de quien corresponda. Aquí no se junta ni se borra nada.
          </p>
          {grupos.length === 0 ? (
            <p className="vacio">No hay números repetidos.</p>
          ) : (
            <div className="numeros-repetidos">
              {grupos.map(g => (
                <section key={g.telefono} className="grupo-repetido">
                  <h3>{telefonoBonito(g.telefono)} · {g.personas.length} cuentas</h3>
                  <table className="tabla">
                    <thead><tr><th>Usuario</th><th>Nombre</th><th>Alta</th><th>Estado</th><th></th></tr></thead>
                    <tbody>
                      {g.personas.map(p => (
                        <tr key={p.id}>
                          <td>{p.usuario || '—'}</td>
                          <td>{nombreCompletoPersona(p)}</td>
                          <td>{p.fechaAlta ? fechaCortaMexico(p.fechaAlta) : '—'}</td>
                          <td>{ESTADOS_CUENTA_PERSONA[p.estado] ?? p.estado}</td>
                          <td><button type="button" className="btn" onClick={() => { setAbierto(false); onVer(p.id); }}>Ver ficha</button></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </section>
              ))}
            </div>
          )}
        </MarcoModal>
      )}
    </>
  );
}
