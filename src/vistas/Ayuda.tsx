// Ayuda dentro de BRILLO: el botón "?" de la barra abre "Cómo usar esta
// pantalla" y la sección "Ayuda" junta todo con un buscador. Los textos viven
// en src/ayuda/textos.ts; cada rol ve solo los botones que puede usar.
import { useState } from 'react';
import type { PerfilUsuario } from '../sesion/perfil';
import { ayudaDe, buscarAyuda, type BotonAyuda } from '../ayuda/textos';
import { MarcoModal } from './Modal';

function ListaBotones({ botones }: { botones: BotonAyuda[] }) {
  return (
    <ul className="ayuda-botones">
      {botones.map(b => (
        <li key={b.boton}><strong>{b.boton}</strong><span>{b.texto}</span></li>
      ))}
    </ul>
  );
}

/** Botón "?" de la barra: ayuda de la pantalla abierta. */
export function BotonAyudaPantalla({ pantalla, perfil, onVerTodo }: { pantalla: string; perfil: PerfilUsuario; onVerTodo: () => void }) {
  const [abierta, setAbierta] = useState(false);
  const a = ayudaDe(pantalla, perfil);
  return (
    <>
      <button type="button" className="btn boton-ayuda" aria-label="Cómo usar esta pantalla" title="Cómo usar esta pantalla" onClick={() => setAbierta(true)}>?</button>
      {abierta && (
        <MarcoModal titulo={a ? `Cómo usar: ${a.titulo}` : 'Cómo usar esta pantalla'} onCerrar={() => setAbierta(false)} sinConfirmar clase="modal-ayuda">
          {a ? (
            <>
              <p>{a.intro}</p>
              {a.botones.length ? <ListaBotones botones={a.botones} /> : <p className="muted small">Todavía no hay explicación de cada botón de esta pantalla.</p>}
            </>
          ) : <p className="muted">Todavía no hay ayuda para esta pantalla.</p>}
          <button type="button" className="btn" onClick={() => { setAbierta(false); onVerTodo(); }}>Ver toda la ayuda</button>
        </MarcoModal>
      )}
    </>
  );
}

/** Sección "Ayuda": todo junto, con buscador. */
export function Ayuda({ perfil }: { perfil: PerfilUsuario }) {
  const [q, setQ] = useState('');
  const secciones = buscarAyuda(q, perfil);
  return (
    <section className="ayuda">
      <div className="encabezado-seccion">
        <h1>Ayuda</h1>
        <p className="muted">Qué hace cada botón, si mueve existencia, dinero o puntos del Plan MW, y si se puede deshacer. Solo ves los botones que puedes usar.</p>
      </div>
      <label className="campo ayuda-buscar">
        <span>Buscar</span>
        <input type="search" value={q} onChange={e => setQ(e.target.value)} placeholder="Ej. retirar, existencia, cobrar" />
      </label>
      {!secciones.length && <p className="muted">No encontré nada con “{q}”.</p>}
      {secciones.map(s => (
        <article key={s.titulo} className="ayuda-pantalla">
          <h2>{s.titulo}</h2>
          {s.intro && <p>{s.intro}</p>}
          {s.botones.length > 0 && <ListaBotones botones={s.botones} />}
        </article>
      ))}
    </section>
  );
}
