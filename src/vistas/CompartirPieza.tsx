// "Compartir por WhatsApp" (Catálogo y Productos): elige la variante, muestra
// la imagen que se va a mandar y la comparte (tablet/celular) o la descarga (PC).
// Si la pieza no tiene foto no se arma la imagen: quien puede editar productos
// toma o sube una foto (se guarda en la pieza, sin cambiar si sale en el
// catálogo) y con esa se arma.
import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import { db } from '../firebase';
import { equipoActual } from '../plataforma';
import { puede } from '../sesion/permisos';
import type { PerfilUsuario } from '../sesion/perfil';
import { esCuentaCompartida } from '../sesion/actor';
import { etiquetaVariante, type Producto } from '../pagina/producto';
import { comprimirFoto } from '../pagina/fotos';
import { olvidarFotos } from '../pagina/fotosProducto';
import { agregarFotoAlCompartir } from '../pagina/guardarProducto';
import { compartirImagen, crearImagen, descargarImagen, enCelular, fotoDe, nombreArchivo } from '../compartir/imagenPieza';
import { AccionesModal, MarcoModal, useEnvio } from './Modal';

type Estado = { tipo: 'preparando' } | { tipo: 'sinFoto' } | { tipo: 'lista'; blob: Blob; url: string; nombre: string } | { tipo: 'error' };

/** Texto que acompaña la foto al mandar el link para apartar. */
export const textoLinkApartar = (p: Pick<Producto, 'nombre'>, url: string) => `${p.nombre || 'Pieza MW'} ✨ Apártala aquí (solo por este link): ${url}`;

/** Foto + texto con el link (celular); si no se puede compartir así, copia el texto y descarga la foto. */
async function compartirConLink(blob: Blob, nombre: string, texto: string) {
  const archivo = new File([blob], nombre, { type: 'image/jpeg' });
  if (enCelular() && navigator.canShare?.({ files: [archivo], text: texto })) {
    try { await navigator.share({ files: [archivo], text: texto }); return; } catch (e) { if ((e as Error)?.name === 'AbortError') return; }
  }
  try { await navigator.clipboard.writeText(texto); } catch { /* sin portapapeles */ }
  descargarImagen(blob, nombre);
}

/**
 * `link`: "Link para apartar" (pieza fuera del catálogo). Muestra el link con
 * Copiar y "Mandar por WhatsApp" (foto + texto + link) y "Apagar link".
 */
export function CompartirPieza({ producto, perfil, onCerrar, link }: { producto: Producto; perfil: PerfilUsuario; onCerrar: () => void; link?: { url: string | null; error?: string | null; onApagar: () => Promise<string | null> } }) {
  // Con la foto recién agregada, la imagen se arma con ella (sin volver a leerla).
  const [p, setP] = useState(producto);
  const variantes = p.variantes.length ? p.variantes : [null];
  const [i, setI] = useState(0);
  const [estado, setEstado] = useState<Estado>({ tipo: 'preparando' });
  const [leyendo, setLeyendo] = useState(false);
  const { enviando, error, setError, enviar } = useEnvio();
  const celular = enCelular();
  const img = estado.tipo === 'lista' ? estado : null;
  const puedeFoto = puede(perfil, 'editarProductos');
  const camaraRef = useRef<HTMLInputElement>(null);
  const archivoRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let vigente = true;
    let url = '';
    setEstado({ tipo: 'preparando' });
    fotoDe(db, p, variantes[i])
      .then(async src => {
        if (!vigente) return;
        if (!src) return setEstado({ tipo: 'sinFoto' });
        const blob = await crearImagen(db, p, variantes[i]);
        if (!vigente) return;
        url = URL.createObjectURL(blob);
        setEstado({ tipo: 'lista', blob, url, nombre: nombreArchivo(p, variantes[i]) });
      })
      .catch(() => vigente && setEstado({ tipo: 'error' }));
    return () => {
      vigente = false;
      if (url) URL.revokeObjectURL(url);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p, i]);

  async function alElegirFoto(e: ChangeEvent<HTMLInputElement>) {
    const archivo = e.target.files?.[0];
    e.target.value = '';
    if (!archivo || !puedeFoto) return;
    setError(null);
    setLeyendo(true);
    let src = '';
    try {
      src = await comprimirFoto(archivo);
    } catch {
      setLeyendo(false);
      setError('No se pudo leer esa foto. Usa JPG, PNG o WEBP.');
      return;
    }
    setLeyendo(false);
    await enviar(async () => {
      const r = await agregarFotoAlCompartir(db, p, src, perfil, equipoActual());
      if (!r.ok) return r.error;
      olvidarFotos(p.id);
      setP(x => ({ ...x, galeria: r.galeria, imagen: r.galeria[0].src, fotosIds: r.galeria.map(f => f.id) }));
      return null;
    });
  }

  const ocupado = leyendo || enviando;
  const [copiado, setCopiado] = useState(false);
  const [apagado, setApagado] = useState(false);
  const texto = link?.url ? textoLinkApartar(p, link.url) : '';
  return (
    <MarcoModal titulo={link ? 'Link para apartar' : 'Compartir por WhatsApp'} onCerrar={onCerrar} enviando={enviando}>
      <p className="muted"><strong>{p.nombre || 'Sin nombre'}</strong>{p.codigo ? ` · ${p.codigo}` : ''}</p>
      {link && (
        <div className="link-apartar-caja">
          {link.error ? <p className="error" role="alert">{link.error}</p> : !link.url ? <p className="muted small">Preparando el link…</p> : apagado ? (
            <p className="aviso-ok small" role="status">Link apagado: ya no deja apartar esta pieza.</p>
          ) : (
            <>
              <p className="small"><span className="chip ok">Link activo</span> Solo con este link se puede apartar (la pieza sigue sin salir en el catálogo).</p>
              <div className="link-apartar-fila">
                <input readOnly value={link.url} aria-label="Link para apartar" onFocus={e => e.currentTarget.select()} data-sin-confirmar />
                <button type="button" className="btn" onClick={() => { void navigator.clipboard?.writeText(link.url!).then(() => setCopiado(true), () => setCopiado(false)); }}>{copiado ? 'Copiado' : 'Copiar'}</button>
              </div>
              <button type="button" className="btn mini peligro" onClick={() => { if (!window.confirm('¿Apagar el link? Ya no se podrá apartar la pieza con él.')) return; void link.onApagar().then(err => { if (err) setError(err); else setApagado(true); }); }}>Apagar link</button>
            </>
          )}
        </div>
      )}
      {variantes.length > 1 && estado.tipo !== 'sinFoto' && (
        <>
          <p className="muted small">Elige la variante:</p>
          <div className="chips-variantes">
            {variantes.map((v, n) => (
              <button key={v?.id ?? n} type="button" className={`chip-elegir${n === i ? ' activo' : ''}`} onClick={() => setI(n)}>
                {v ? etiquetaVariante(v) : 'Única'} <span className="small">{v?.stock ?? 0} pza</span>
              </button>
            ))}
          </div>
        </>
      )}
      {estado.tipo === 'sinFoto' ? (
        <PanelSinFoto
          puedeFoto={puedeFoto} ocupado={ocupado} leyendo={leyendo} soloTienda={!p.mostrarEnCatalogo} compartida={esCuentaCompartida(perfil)}
          onTomar={() => camaraRef.current?.click()} onSubir={() => archivoRef.current?.click()}
        />
      ) : (
        <div className="vista-compartir">
          {img ? <img src={img.url} alt={`Imagen para compartir de ${p.nombre || 'la pieza'}`} /> : estado.tipo === 'preparando' && <p className="muted small">Preparando la imagen…</p>}
        </div>
      )}
      {puedeFoto && (
        <>
          <input ref={camaraRef} type="file" accept="image/*" capture="environment" hidden onChange={e => void alElegirFoto(e)} aria-label="Tomar foto" />
          <input ref={archivoRef} type="file" accept="image/*" hidden onChange={e => void alElegirFoto(e)} aria-label="Subir foto" />
        </>
      )}
      {error && <p className="error" role="alert">{error}</p>}
      {estado.tipo === 'error' && <p className="error" role="alert">No se pudo preparar la imagen. Revisa la conexión e inténtalo de nuevo.</p>}
      {estado.tipo !== 'sinFoto' && (
        <>
          <AccionesModal>
            {celular && <button type="button" className="btn" disabled={!img} onClick={() => img && descargarImagen(img.blob, img.nombre)}>Descargar</button>}
            {link ? (
              <button type="button" className="btn primario" disabled={!img || !link.url || apagado} onClick={() => img && link.url && void compartirConLink(img.blob, img.nombre, texto)}>
                Mandar por WhatsApp
              </button>
            ) : (
              <button type="button" className="btn primario" disabled={!img} onClick={() => img && void compartirImagen(img.blob, img.nombre)}>
                {celular ? 'Compartir por WhatsApp' : 'Descargar imagen'}
              </button>
            )}
          </AccionesModal>
          {!celular && <p className="muted small">En la computadora se descarga la imagen: arrástrala al chat de WhatsApp Web.</p>}
        </>
      )}
    </MarcoModal>
  );
}

/** "Esta pieza no tiene foto": con permiso, Tomar / Subir foto; sin permiso, a quién pedírsela. */
export function PanelSinFoto({ puedeFoto, ocupado = false, leyendo = false, soloTienda, compartida = false, onTomar, onSubir }: {
  puedeFoto: boolean; ocupado?: boolean; leyendo?: boolean; soloTienda: boolean; compartida?: boolean; onTomar: () => void; onSubir: () => void;
}) {
  return (
    <div className="vista-compartir sin-foto-compartir">
      <p><strong>Esta pieza no tiene foto</strong></p>
      {puedeFoto ? (
        <>
          <p className="muted small">Agrégale una para armar la imagen. Se guarda en la pieza{soloTienda ? ', que sigue como "Solo tienda"' : ''}.</p>
          <div className="acciones izquierda sin-margen">
            <button type="button" className="btn primario" disabled={ocupado} onClick={onTomar}>Tomar foto</button>
            <button type="button" className="btn" disabled={ocupado} onClick={onSubir}>Subir foto</button>
          </div>
          {ocupado && <p className="muted small" role="status">{leyendo ? 'Preparando la foto…' : 'Guardando la foto…'}</p>}
          {compartida && !ocupado && <p className="muted small">Al guardar se pide quién la agrega.</p>}
        </>
      ) : (
        <p className="muted">Pide a Encargado o Staff que le agregue foto.</p>
      )}
    </div>
  );
}
