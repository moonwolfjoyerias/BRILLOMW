// Plan MW → Árbol → "Mudar árbol" (solo Administración, una sola vez):
// copia el árbol de mi-equipo a la Firebase de MW, sin contraseñas, y lo
// verifica. Desde ese momento BRILLO lee y guarda el árbol en la Firebase de
// MW (ver arbol/fuente.ts).
import { useEffect, useState } from 'react';
import { db } from '../firebase';
import { doc, setDoc } from '../datos/firestore';
import { equipoActual } from '../plataforma';
import type { PerfilUsuario } from '../sesion/perfil';
import { conOrigen, nuevoRegistroActividad } from '../pagina/actividad';
import { LIMITE_KB, mudarArbol, NOMBRE_ORIGEN, revisarMudanza, type RevisionMudanza } from '../arbol/fuente';

const n = (x: number) => x.toLocaleString('es-MX');

export function MudarArbol({ perfil }: { perfil: PerfilUsuario }) {
  const [rev, setRev] = useState<RevisionMudanza | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [entiendo, setEntiendo] = useState(false);
  const [mudando, setMudando] = useState(false);
  const [resultado, setResultado] = useState<string | null>(null);

  const revisar = () => {
    setError(null);
    revisarMudanza().then(setRev).catch(() => setError('No se pudo leer el árbol de mi-equipo. Revisa la conexión.'));
  };
  useEffect(revisar, []);

  if (perfil.rol !== 'admin') return <p className="muted">Solo Administración puede mudar el árbol.</p>;

  async function mudar() {
    setMudando(true); setError(null);
    const r = await mudarArbol();
    setMudando(false);
    if (!r.ok) { setError(r.mensaje); revisar(); return; }
    setResultado(r.mensaje);
    const reg = nuevoRegistroActividad(perfil, 'arbol_equipo', 'mudar_arbol', conOrigen(`${r.mensaje} (de mi-equipo a la Firebase de MW, sin contraseñas)`, equipoActual()), equipoActual());
    await setDoc(doc(db, 'auditoria', reg.id), reg).catch(() => undefined);
    revisar();
  }

  const yaMudado = rev?.origen === 'mw';
  return (
    <div className="tarjeta-caja mudar-arbol">
      <h3>Mudar árbol a la Firebase de MW</h3>
      <p className="muted small">
        Hoy el árbol (personas, líderes, puntos, rangos manuales y comisiones pagadas) vive en mi-equipo, un proyecto aparte que se va a retirar.
        Al mudarlo, BRILLO lo lee y lo guarda en la Firebase de MW, con las mismas pantallas y los mismos cálculos. Se hace una sola vez.
      </p>

      {!rev && !error && <p className="muted">Revisando el árbol…</p>}
      {rev && (
        <dl className="resumen-mudanza">
          <div><dt>Dónde vive hoy</dt><dd><strong>{NOMBRE_ORIGEN[rev.origen]}</strong></dd></div>
          <div><dt>Personas en mi-equipo</dt><dd>{n(rev.personas)}</dd></div>
          <div><dt>Tamaño sin contraseñas</dt><dd>{rev.kb.toFixed(1)} KB <span className="muted small">(límite {LIMITE_KB} KB)</span></dd></div>
          <div><dt>Contraseñas que NO se copian</dt><dd>{n(rev.conContrasena)}</dd></div>
        </dl>
      )}

      {rev && !yaMudado && !rev.bloqueo && !resultado && (
        <>
          <ul className="small">
            <li>Se copian todas las personas y sus datos, <strong>sin</strong> contraseñas de vista.</li>
            <li>Después se vuelve a leer lo guardado y se compara persona por persona.</li>
            <li>mi-equipo no se borra: mientras el portal la siga leyendo, cada guardado se copia allá también.</li>
          </ul>
          <label className="check"><input type="checkbox" checked={entiendo} onChange={e => setEntiendo(e.target.checked)} /> Entiendo que desde ahora el árbol se guarda en la Firebase de MW.</label>
          <div className="acciones izquierda">
            <button className="btn primario" disabled={!entiendo || mudando} onClick={mudar}>{mudando ? 'Mudando y verificando…' : 'Mudar árbol a la Firebase de MW'}</button>
          </div>
        </>
      )}
      {rev?.bloqueo && !resultado && <p className={yaMudado ? 'aviso-ok' : 'aviso-pendiente'} role="status">{rev.bloqueo}</p>}
      {resultado && <p className="aviso-ok" role="status">{resultado}</p>}
      {error && <p className="error" role="alert">{error}</p>}
    </div>
  );
}
