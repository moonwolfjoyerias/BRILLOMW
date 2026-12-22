// "Publicación del día" → "Mandar al grupo": una pieza tras otra, cada una con
// su imagen (la misma de Compartir, con el precio) y su texto con el link
// para apartarla en la página.
// - Tablet o celular: "Mandar 1 de N" comparte la imagen con el texto
//   (navigator.share), así WhatsApp pone el texto como pie de la foto.
// - Computadora: "Descargar imagen" y "Copiar texto" por pieza.
// Al terminar (o cerrar) se guarda la publicación con las piezas que sí se
// mandaron, para no repetirlas, y queda en la Bitácora.
import { useEffect, useRef, useState } from 'react';
import { db } from '../firebase';
import { equipoActual } from '../plataforma';
import type { PerfilUsuario } from '../sesion/perfil';
import type { Producto, VarianteProducto } from '../pagina/producto';
import { crearImagen, descargarImagen, enCelular, nombreArchivo } from '../compartir/imagenPieza';
import { textoPublicacion, varianteParaPublicar } from '../publicacion/modelo';
import { guardarPublicacion } from '../publicacion/acciones';
import { copiarTexto } from './MandarLinkApartar';
import { MarcoModal } from './Modal';

interface Pieza {
  producto: Producto;
  variante: VarianteProducto | null;
  texto: string;
  nombre: string;
  imagen: { blob: Blob; url: string } | 'preparando' | 'error';
  mandada: boolean;
}

/** ¿Este aparato comparte una foto con su texto? */
function puedeCompartirConTexto(archivo: File, texto: string): boolean {
  try { return enCelular() && !!navigator.canShare?.({ files: [archivo], text: texto }); } catch { return false; }
}

export function MandarAlGrupo({ productos, perfil, onCerrar }: { productos: Producto[]; perfil: PerfilUsuario; onCerrar: (mandadas: number) => void }) {
  const [piezas, setPiezas] = useState<Pieza[]>(() => productos.map(p => {
    const v = varianteParaPublicar(p);
    return { producto: p, variante: v, texto: textoPublicacion(p, v), nombre: nombreArchivo(p, v), imagen: 'preparando', mandada: false };
  }));
  const [i, setI] = useState(0);
  const [copiado, setCopiado] = useState<number | null>(null);
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const celular = enCelular();
  const urls = useRef<string[]>([]);

  // Las imágenes se arman una tras otra (la primera, enseguida).
  useEffect(() => {
    let vigente = true;
    void (async () => {
      for (let k = 0; k < productos.length; k++) {
        if (!vigente) return;
        const p = productos[k];
        let img: Pieza['imagen'] = 'error';
        try {
          const blob = await crearImagen(db, p, varianteParaPublicar(p));
          const url = URL.createObjectURL(blob);
          urls.current.push(url);
          img = { blob, url };
        } catch { /* se queda en error */ }
        if (vigente) setPiezas(ps => ps.map((x, n) => (n === k ? { ...x, imagen: img } : x)));
      }
    })();
    return () => { vigente = false; urls.current.forEach(u => URL.revokeObjectURL(u)); };
  }, [productos]);

  const actual = piezas[i];
  const mandadas = piezas.filter(p => p.mandada);
  const marcar = (n: number) => setPiezas(ps => ps.map((x, k) => (k === n ? { ...x, mandada: true } : x)));
  const siguientePendiente = (desde: number) => {
    const k = piezas.findIndex((x, n) => n > desde && !x.mandada);
    return k >= 0 ? k : Math.min(desde + 1, piezas.length - 1);
  };

  async function mandar() {
    if (!actual || typeof actual.imagen !== 'object') return;
    const archivo = new File([actual.imagen.blob], actual.nombre, { type: 'image/jpeg' });
    if (puedeCompartirConTexto(archivo, actual.texto)) {
      try {
        await navigator.share({ files: [archivo], text: actual.texto });
      } catch (e) {
        if ((e as Error)?.name === 'AbortError') return; // lo canceló: no cuenta
        throw e;
      }
    } else {
      // Sin compartir con texto: se descarga la imagen y se copia el texto.
      descargarImagen(actual.imagen.blob, actual.nombre);
      await copiarTexto(actual.texto);
    }
    marcar(i);
    setI(siguientePendiente(i));
  }

  async function terminar() {
    if (guardando) return;
    setGuardando(true);
    const err = await guardarPublicacion(db, perfil, equipoActual(), mandadas.map(p => p.producto.id));
    setGuardando(false);
    if (err) { setError(err); return; }
    onCerrar(mandadas.length);
  }

  const n = piezas.length;
  return (
    <MarcoModal titulo="Mandar al grupo" onCerrar={() => void terminar()} enviando={guardando} sinConfirmar clase="modal-amplio">
      <p className="muted small">
        {mandadas.length} de {n} {n === 1 ? 'mandada' : 'mandadas'}{mandadas.length === n ? ' — ¡listo! Ya puedes cerrar.' : '.'}
        {celular ? ' Toca "Mandar" y elige el grupo de emprendedoras en WhatsApp: la foto va con su texto y su link.' : ' Descarga la imagen y copia el texto de cada pieza para pegarlos en el grupo.'}
      </p>
      <ol className="fila-publicacion" aria-label="Piezas de la publicación">
        {piezas.map((x, k) => (
          <li key={x.producto.id}>
            <button type="button" className={`miniatura-publicacion${k === i ? ' actual' : ''}${x.mandada ? ' mandada' : ''}`} onClick={() => setI(k)} aria-current={k === i ? 'step' : undefined}
              aria-label={`${k + 1}. ${x.producto.nombre}${x.mandada ? ' (mandada)' : ''}`}>
              {typeof x.imagen === 'object' ? <img src={x.imagen.url} alt="" /> : <span className="sin-foto" />}
              {x.mandada && <span className="check-mandada" aria-hidden="true">✓</span>}
            </button>
          </li>
        ))}
      </ol>

      {actual && (
        <div className="pieza-publicacion">
          <div className="vista-compartir">
            {typeof actual.imagen === 'object'
              ? <img src={actual.imagen.url} alt={`Imagen de ${actual.producto.nombre}`} />
              : <p className="muted small">{actual.imagen === 'error' ? 'No se pudo preparar la imagen. Revisa la conexión.' : 'Preparando la imagen…'}</p>}
          </div>
          <div className="texto-publicacion">
            <span className="muted small">Pieza {i + 1} de {n}{actual.mandada ? ' · ✓ mandada' : ''}</span>
            <div className="link-apartar-mensaje" aria-label="Texto que va con la foto">{actual.texto}</div>
            {celular ? (
              <div className="link-apartar-botones">
                <button type="button" className="btn primario" disabled={typeof actual.imagen !== 'object'} onClick={() => void mandar().catch(() => setError('No se pudo compartir. Inténtalo de nuevo.'))}>
                  {actual.mandada ? 'Mandar otra vez' : mandadas.length ? 'Mandar siguiente' : `Mandar 1 de ${n}`}
                </button>
              </div>
            ) : (
              <div className="link-apartar-botones">
                <button type="button" className="btn" disabled={typeof actual.imagen !== 'object'}
                  onClick={() => { if (typeof actual.imagen === 'object') { descargarImagen(actual.imagen.blob, actual.nombre); marcar(i); } }}>
                  Descargar imagen
                </button>
                <button type="button" className="btn" onClick={async () => { await copiarTexto(actual.texto); setCopiado(i); marcar(i); }}>
                  {copiado === i ? 'Texto copiado ✓' : 'Copiar texto'}
                </button>
              </div>
            )}
            <div className="link-apartar-botones">
              <button type="button" className="btn mini" disabled={i === 0} onClick={() => setI(i - 1)}>Regresar</button>
              <button type="button" className="btn mini" disabled={i >= n - 1} onClick={() => setI(i + 1)}>{celular ? 'Saltar' : 'Siguiente'}</button>
            </div>
          </div>
        </div>
      )}
      {error && <p className="error" role="alert">{error}</p>}
    </MarcoModal>
  );
}
