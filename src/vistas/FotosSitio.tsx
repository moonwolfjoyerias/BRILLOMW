// Configuración → Fotos del sitio (solo Administración): subir, activar,
// quitar y ordenar las fotos fijas de la página pública, por sección. Lo
// mismo que Admin → Configuración → Fotografías del sitio de la página, en
// la misma colección (ver config/fotosSitio.ts).
import { useState } from 'react';
import { db } from '../firebase';
import { equipoActual } from '../plataforma';
import type { PerfilUsuario } from '../sesion/perfil';
import { comprimirFoto } from '../pagina/fotos';
import {
  CALIDAD, ESPACIOS_FOTOS_SITIO, LADO_MAX, aplicarPlanFotos, fotosDeEspacio, nuevoIdFoto, planActivar, planMover, planSubir,
  seccionesFotos, useFotosSitio, validarArchivo, type EspacioFoto, type FotoSitio, type PlanFotos
} from '../config/fotosSitio';
import { AccionesModal, MarcoModal, useEnvio } from './Modal';

export function FotosSitio({ perfil }: { perfil: PerfilUsuario }) {
  const fotos = useFotosSitio(db);
  const [subiendoA, setSubiendoA] = useState<EspacioFoto | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);

  if (fotos === null) return <p className="muted">Cargando fotografías…</p>;
  if (fotos === 'error') return <p className="error">No se pudieron leer las fotografías del sitio. Revisa tu conexión.</p>;

  async function aplicar(plan: PlanFotos, listo: string) {
    setError(null);
    setAviso(null);
    setOcupado(true);
    const err = await aplicarPlanFotos(db, plan, perfil, equipoActual());
    setOcupado(false);
    if (err) setError(err);
    else setAviso(listo);
  }
  const quien = perfil.nombre ?? null;

  return (
    <div className="fotos-sitio">
      <p className="muted small">Las fotos fijas del sitio público. Mientras un espacio no tenga una foto activa, la página muestra el logo MW: nunca queda un espacio roto. Quitar una foto no la borra; la puedes volver a activar.</p>
      {aviso && <p className="aviso-ok" role="status">{aviso}</p>}
      {error && <p className="error" role="alert">{error}</p>}
      {seccionesFotos().map(sec => (
        <div key={sec.seccion} className="config-grupo">
          <h2>{sec.seccionLabel}</h2>
          {ESPACIOS_FOTOS_SITIO.filter(e => e.seccion === sec.seccion).map(espacio => (
            <Espacio
              key={espacio.ubicacion}
              espacio={espacio}
              fotos={fotos}
              ocupado={ocupado}
              onSubir={() => setSubiendoA(espacio)}
              onActivar={(id, activa) => void aplicar(planActivar(fotos, id, activa, quien, new Date()), activa ? 'Fotografía activada: ya se muestra en el sitio.' : 'Fotografía quitada del sitio.')}
              onMover={(id, dir) => void aplicar(planMover(fotos, id, dir, quien, new Date()), 'Orden guardado.')}
            />
          ))}
        </div>
      ))}
      {subiendoA && (
        <SubirFoto
          espacio={subiendoA}
          fotos={fotos}
          perfil={perfil}
          onCerrar={guardado => { setSubiendoA(null); if (guardado) { setError(null); setAviso('Fotografía guardada: ya se muestra en el sitio público.'); } }}
        />
      )}
    </div>
  );
}

function Espacio({ espacio, fotos, ocupado, onSubir, onActivar, onMover }: {
  espacio: EspacioFoto; fotos: FotoSitio[]; ocupado: boolean;
  onSubir: () => void; onActivar: (id: string, activa: boolean) => void; onMover: (id: string, dir: -1 | 1) => void;
}) {
  const activas = fotosDeEspacio(fotos, espacio.seccion, espacio.ubicacion);
  const inactivas = fotosDeEspacio(fotos, espacio.seccion, espacio.ubicacion, false).filter(f => !f.activa);
  const [quitar, setQuitar] = useState<string | null>(null);
  const multiple = espacio.tipo === 'multiple';
  return (
    <div className="foto-espacio">
      <div className="foto-espacio-cabeza">
        <div>
          <strong>{espacio.ubicacionLabel}</strong>
          <span className="muted small"> · {espacio.dondeAparece}{multiple ? ` · ${activas.length} foto${activas.length === 1 ? '' : 's'}` : ''}</span>
        </div>
        <span className={activas.length ? 'etiqueta ok' : 'etiqueta'}>{activas.length ? 'Foto personalizada' : 'Muestra el logo MW'}</span>
      </div>
      <div className="foto-espacio-lista">
        {activas.map((f, i) => (
          <figure key={f.id} className="foto-sitio">
            <img src={f.imagenDataUrl} alt={`${espacio.ubicacionLabel} ${multiple ? i + 1 : ''}`.trim()} />
            <figcaption className="acciones izquierda sin-margen">
              {multiple && <button className="btn mini" disabled={ocupado || i === 0} onClick={() => onMover(f.id, -1)} aria-label="Mover antes">←</button>}
              {multiple && <button className="btn mini" disabled={ocupado || i === activas.length - 1} onClick={() => onMover(f.id, 1)} aria-label="Mover después">→</button>}
              {quitar === f.id
                ? <>
                    <button className="btn mini peligro" disabled={ocupado} onClick={() => { setQuitar(null); onActivar(f.id, false); }}>Sí, quitar</button>
                    <button className="btn mini" onClick={() => setQuitar(null)}>No</button>
                  </>
                : <button className="btn mini" disabled={ocupado} onClick={() => setQuitar(f.id)}>Quitar</button>}
            </figcaption>
          </figure>
        ))}
        <button className="btn foto-sitio-agregar" disabled={ocupado} onClick={onSubir}>{!multiple && activas.length ? 'Cambiar fotografía' : 'Agregar fotografía'}</button>
      </div>
      {inactivas.length > 0 && (
        <details className="foto-espacio-inactivas">
          <summary>{inactivas.length} foto{inactivas.length === 1 ? '' : 's'} quitada{inactivas.length === 1 ? '' : 's'}</summary>
          <div className="foto-espacio-lista">
            {inactivas.map(f => (
              <figure key={f.id} className="foto-sitio inactiva">
                <img src={f.imagenDataUrl} alt={f.nombre} />
                <figcaption className="acciones izquierda sin-margen">
                  <button className="btn mini" disabled={ocupado} onClick={() => onActivar(f.id, true)}>{multiple ? 'Volver a mostrar' : 'Usar esta'}</button>
                </figcaption>
              </figure>
            ))}
          </div>
        </details>
      )}
    </div>
  );
}

function SubirFoto({ espacio, fotos, perfil, onCerrar }: { espacio: EspacioFoto; fotos: FotoSitio[]; perfil: PerfilUsuario; onCerrar: (guardado: boolean) => void }) {
  const [archivo, setArchivo] = useState<File | null>(null);
  const [vista, setVista] = useState<string | null>(null);
  const { enviando, error, setError, enviar } = useEnvio();

  function elegir(f: File | null) {
    setError(null);
    setArchivo(null);
    setVista(null);
    if (!f) return;
    const err = validarArchivo(f);
    if (err) return setError(err);
    setArchivo(f);
    setVista(URL.createObjectURL(f));
  }

  function guardar() {
    if (!archivo) return setError('Selecciona una imagen antes de guardar.');
    void enviar(async () => {
      let dataUrl: string;
      try {
        dataUrl = await comprimirFoto(archivo, LADO_MAX, CALIDAD);
      } catch {
        return 'No se pudo procesar esa imagen. Intenta con otra.';
      }
      const ahora = new Date();
      const err = await aplicarPlanFotos(db, planSubir(fotos, espacio.seccion, espacio.ubicacion, archivo.name, dataUrl, perfil.nombre ?? null, ahora, nuevoIdFoto(ahora)), perfil, equipoActual(), ahora);
      if (!err) onCerrar(true);
      return err;
    });
  }

  return (
    <MarcoModal titulo={espacio.ubicacionLabel} onCerrar={() => onCerrar(false)} enviando={enviando} sinCerrar={enviando}>
      <p className="muted small">{espacio.dondeAparece}{espacio.tipo === 'unica' ? '. La foto que está ahora se quita (no se borra).' : '. Se agrega al final del carrusel.'}</p>
      <label className="campo">
        <span>Fotografía</span>
        <input type="file" accept="image/*" onChange={e => elegir(e.target.files?.[0] ?? null)} />
      </label>
      {vista && <img className="foto-sitio-vista" src={vista} alt="Vista previa" />}
      <p className="muted small">JPG, PNG o WEBP, máximo 5 MB. Se muestra en el sitio público al guardar.</p>
      {error && <p className="error" role="alert">{error}</p>}
      <AccionesModal>
        <button className="btn" disabled={enviando} onClick={() => onCerrar(false)}>Cancelar</button>
        <button className="btn primario" disabled={enviando || !archivo} onClick={guardar}>{enviando ? 'Guardando…' : 'Guardar'}</button>
      </AccionesModal>
    </MarcoModal>
  );
}
