// "Buscar por foto": se toma una foto de la pieza (cámara trasera) o se sube
// una imagen, y salen las 12 piezas más parecidas del catálogo. Todo corre en
// el aparato (Web Worker con el modelo de imágenes); la foto no se guarda ni
// sale del aparato. Filtros opcionales (tipo, color, material) que se
// recuerdan en este aparato. Tocar una pieza = elegirla en el buscador de la
// pantalla (en Caja, agregarla al carrito como siempre).
import { useEffect, useMemo, useRef, useState } from 'react';
import { db } from '../firebase';
import type { Producto } from '../pagina/producto';
import { stockTotal } from '../pagina/producto';
import { CATEGORIAS, COLORES_ORO } from '../pagina/opciones';
import { opcionesFiltroCategoria } from '../pagina/subcategoria';
import { SIN_FILTROS, hayFiltros, type FiltrosFoto, type ResultadoBusqueda } from '../busquedaFoto/modelo';
import type { ImagenPlana } from '../busquedaFoto/motor';
import { Miniatura } from './Miniatura';
import { MarcoModal } from './Modal';

const MXN = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' });
const CLAVE_FILTROS = 'brillo.filtrosFoto';
const MATERIALES_FOTO = [{ key: 'oro-laminado', label: 'Oro laminado' }, { key: 'acero-inoxidable', label: 'Acero' }];

function filtrosGuardados(): FiltrosFoto {
  try {
    const f = JSON.parse(localStorage.getItem(CLAVE_FILTROS) ?? 'null') as Partial<FiltrosFoto> | null;
    return { ...SIN_FILTROS, ...(f ?? {}) };
  } catch { return SIN_FILTROS; }
}
function guardarFiltros(f: FiltrosFoto) {
  try { localStorage.setItem(CLAVE_FILTROS, JSON.stringify(f)); } catch { /* sin almacenamiento */ }
}

// Huellas del catálogo: se leen una vez cada 10 minutos (8 lecturas) y se pasan al worker.
let indiceListo: { en: number; promesa: Promise<number> } | null = null;
async function cargarIndice(): Promise<number> {
  if (indiceListo && Date.now() - indiceListo.en < 600_000) return indiceListo.promesa;
  const promesa = (async () => {
    const [{ leerHuellas }, { ponerIndice }] = await Promise.all([import('../busquedaFoto/huellasCatalogo'), import('../busquedaFoto/cliente')]);
    const huellas = await leerHuellas(db);
    await ponerIndice([...huellas.values()]);
    return huellas.size;
  })();
  indiceListo = { en: Date.now(), promesa };
  promesa.catch(() => { indiceListo = null; });
  return promesa;
}

/** Botón con ícono de cámara + ventana de búsqueda. */
export function BotonBuscarPorFoto({ productos, onElegir, className = 'btn', etiqueta }: { productos: Producto[]; onElegir: (p: Producto) => void; className?: string; /** Texto visible (si no, solo el ícono). */ etiqueta?: string }) {
  const [abierto, setAbierto] = useState(false);
  return (
    <>
      <button type="button" className={`${className} boton-camara boton-foto${etiqueta ? ' con-texto' : ''}`} onClick={() => setAbierto(true)} aria-label={etiqueta ?? 'Buscar por foto'} title={etiqueta ?? 'Buscar por foto'}>
        <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
          <path d="M4 8.5A1.5 1.5 0 0 1 5.5 7h2l1.4-2h6.2L16.5 7h2A1.5 1.5 0 0 1 20 8.5v9a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 17.5z" />
          <circle cx="12" cy="13" r="3.5" />
        </svg>
        {etiqueta ? <span>{etiqueta}</span> : <span className="solo-lector">Buscar por foto</span>}
      </button>
      {abierto && <BuscarPorFoto productos={productos} onCerrar={() => setAbierto(false)} onElegir={p => { setAbierto(false); onElegir(p); }} />}
    </>
  );
}

type Estado = 'preparando' | 'camara' | 'buscando' | 'resultado' | 'error';

export function BuscarPorFoto({ productos, onElegir, onCerrar }: { productos: Producto[]; onElegir: (p: Producto) => void; onCerrar: () => void }) {
  const [filtros, setFiltros] = useState<FiltrosFoto>(filtrosGuardados);
  const [avance, setAvance] = useState<number | null>(null);
  const [primeraVez, setPrimeraVez] = useState(false);
  const [modeloListo, setModeloListo] = useState(false);
  const [indice, setIndice] = useState<number | null>(null);
  const [candidatas, setCandidatas] = useState<number | null>(null);
  const [estado, setEstado] = useState<Estado>('preparando');
  const [error, setError] = useState<string | null>(null);
  const [errorCamara, setErrorCamara] = useState<string | null>(null);
  const [resultado, setResultado] = useState<ResultadoBusqueda | null>(null);
  const [vistaFoto, setVistaFoto] = useState<string | null>(null);
  const video = useRef<HTMLVideoElement>(null);
  const flujo = useRef<MediaStream | null>(null);
  const ultima = useRef<ImagenPlana | null>(null);
  const porId = useMemo(() => new Map(productos.map(p => [p.id, p])), [productos]);

  // Modelo (la primera vez se baja) e índice del catálogo.
  useEffect(() => {
    let vivo = true;
    void (async () => {
      try {
        const cliente = await import('../busquedaFoto/cliente');
        setPrimeraVez(!cliente.modeloYaBajado());
        const n = await cargarIndice();
        if (vivo) setIndice(n);
        await cliente.prepararModelo(p => vivo && setAvance(p));
        if (vivo) { setModeloListo(true); setEstado(e => (e === 'preparando' ? 'camara' : e)); }
      } catch {
        if (vivo) { setEstado('error'); setError('No se pudo preparar la búsqueda por foto. Revisa la conexión (la primera vez se baja el modelo) e inténtalo de nuevo.'); }
      }
    })();
    return () => { vivo = false; };
  }, []);

  // Cuántas piezas cumplen los filtros.
  useEffect(() => {
    guardarFiltros(filtros);
    if (indice === null) return;
    let vivo = true;
    void import('../busquedaFoto/cliente').then(c => c.contarCandidatas(filtros)).then(n => vivo && setCandidatas(n)).catch(() => undefined);
    return () => { vivo = false; };
  }, [filtros, indice]);

  // Cámara trasera mientras se espera la foto.
  const mostrarCamara = estado === 'camara' || estado === 'preparando';
  useEffect(() => {
    if (!mostrarCamara) return;
    let vivo = true;
    void (async () => {
      if (!navigator.mediaDevices?.getUserMedia) { setErrorCamara('Este aparato no deja usar la cámara aquí: sube una imagen.'); return; }
      try {
        const f = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 960 } }, audio: false });
        if (!vivo) { f.getTracks().forEach(t => t.stop()); return; }
        flujo.current = f;
        if (video.current) { video.current.srcObject = f; void video.current.play().catch(() => undefined); }
      } catch {
        if (vivo) setErrorCamara('No se pudo abrir la cámara. Puedes subir una imagen.');
      }
    })();
    return () => { vivo = false; flujo.current?.getTracks().forEach(t => t.stop()); flujo.current = null; };
  }, [mostrarCamara]);

  async function buscar(img: ImagenPlana, f = filtros) {
    setEstado('buscando');
    setError(null);
    ultima.current = { ...img, data: new Uint8ClampedArray(img.data) }; // copia: la original se manda al worker
    try {
      const { buscarPorImagen } = await import('../busquedaFoto/cliente');
      setResultado(await buscarPorImagen(img, f));
      setEstado('resultado');
    } catch {
      setEstado('error');
      setError('No se pudo buscar. Inténtalo otra vez.');
    }
  }

  async function tomarFoto() {
    const v = video.current;
    if (!v || !v.videoWidth) return;
    const { imagenPlana } = await import('../busquedaFoto/cliente');
    const img = imagenPlana(v, 0.85);
    setVistaFoto(aDataUrl(img));
    void buscar(img);
  }

  async function subir(f: File | null) {
    if (!f) return;
    const { imagenDeArchivo } = await import('../busquedaFoto/cliente');
    try {
      const img = await imagenDeArchivo(f);
      setVistaFoto(aDataUrl(img));
      void buscar(img);
    } catch { setError('No se pudo leer esa imagen.'); }
  }

  function cambiarFiltros(f: FiltrosFoto) {
    setFiltros(f);
    // Si ya había foto, se vuelve a buscar con los filtros nuevos.
    if (ultima.current && (estado === 'resultado' || estado === 'buscando')) void buscar({ ...ultima.current, data: new Uint8ClampedArray(ultima.current.data) }, f);
  }

  const otra = () => { setResultado(null); setVistaFoto(null); ultima.current = null; setEstado(modeloListo ? 'camara' : 'preparando'); };
  const sinPiezasFiltro = hayFiltros(filtros) && candidatas === 0;

  return (
    <MarcoModal titulo="Buscar por foto" onCerrar={onCerrar} sinConfirmar clase="modal-amplio buscar-foto">
      <Filtros filtros={filtros} onCambiar={cambiarFiltros} candidatas={candidatas} />
      {sinPiezasFiltro && (
        <div className="aviso-sin-stock" role="status">
          <p><strong>Ninguna pieza cumple esos filtros.</strong></p>
          <button type="button" className="btn mini" onClick={() => cambiarFiltros(SIN_FILTROS)}>Quitar filtros</button>
        </div>
      )}
      {!modeloListo && estado !== 'error' && (
        <div className="preparando-foto" role="status">
          <p>{primeraVez ? 'Preparando búsqueda por foto, solo la primera vez…' : 'Preparando búsqueda por foto…'}</p>
          <div className="barra-avance" aria-hidden="true"><span style={{ width: `${avance ?? 3}%` }} /></div>
          {primeraVez && <p className="muted small">Se baja una vez el modelo de imágenes (unos 25 MB) y queda guardado en este aparato. Las fotos nunca salen del aparato.</p>}
        </div>
      )}
      {indice === 0 && <p className="muted">Todavía no hay huellas del catálogo. Administración las genera en Catálogo → Huellas para búsqueda por foto.</p>}

      {(estado === 'camara' || estado === 'preparando') && (
        <div className="camara-foto">
          {!errorCamara ? (
            <div className="visor-foto">
              <video ref={video} playsInline muted aria-label="Cámara" />
              <span className="guia-foto" aria-hidden="true" />
            </div>
          ) : <p className="muted">{errorCamara}</p>}
          <p className="muted small">Pon la pieza sola, de frente y con buena luz, dentro del cuadro.</p>
          <div className="acciones izquierda">
            {!errorCamara && <button type="button" className="btn primario" disabled={!modeloListo || sinPiezasFiltro} onClick={() => void tomarFoto()}>Tomar foto</button>}
            <label className={`btn${errorCamara ? ' primario' : ''}${!modeloListo || sinPiezasFiltro ? ' deshabilitado' : ''}`}>
              Subir imagen
              <input type="file" accept="image/*" className="solo-lector" disabled={!modeloListo || sinPiezasFiltro} onChange={e => void subir(e.target.files?.[0] ?? null)} />
            </label>
          </div>
        </div>
      )}

      {estado === 'buscando' && <p className="muted" role="status">Buscando piezas parecidas…</p>}
      {estado === 'error' && error && <p className="error" role="alert">{error}</p>}

      {estado === 'resultado' && resultado && (
        <div className="resultado-foto">
          <div className="foto-tomada">
            {vistaFoto && <img src={vistaFoto} alt="Foto tomada" />}
            <button type="button" className="btn" onClick={otra}>Otra foto</button>
          </div>
          {resultado.tipo === 'ok' ? (
            <ul className="parecidas">
              {resultado.parecidas.map(r => {
                const p = porId.get(r.productoId);
                if (!p) return null;
                return (
                  <li key={r.productoId}>
                    <button type="button" className="parecida" onClick={() => onElegir(p)}>
                      <Miniatura producto={p} />
                      <span className="parecida-texto">
                        <strong>{p.nombre}</strong>
                        <span className="muted small">{p.codigo}</span>
                        <span className="parecida-datos"><span>{MXN.format(p.precioEtiqueta)}</span><span className="muted small">{p.servicio ? 'servicio' : `${stockTotal(p)} disp.`}</span></span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          ) : resultado.tipo === 'sin-piezas-filtro' ? (
            sinPiezasFiltro ? null : <div className="aviso-sin-stock"><p><strong>Ninguna pieza cumple esos filtros.</strong></p><button type="button" className="btn mini" onClick={() => cambiarFiltros(SIN_FILTROS)}>Quitar filtros</button></div>
          ) : resultado.tipo === 'sin-huellas' ? (
            <p className="muted">Todavía no hay huellas del catálogo. Administración las genera en Catálogo → Huellas para búsqueda por foto.</p>
          ) : (
            <p className="aviso-sin-stock">No encontré piezas parecidas. Intenta con mejor luz, la pieza sola y de frente.</p>
          )}
        </div>
      )}
    </MarcoModal>
  );
}

function aDataUrl(img: ImagenPlana): string {
  const c = document.createElement('canvas');
  c.width = img.width;
  c.height = img.height;
  c.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(img.data), img.width, img.height), 0, 0);
  return c.toDataURL('image/jpeg', 0.8);
}

function Filtros({ filtros, onCambiar, candidatas }: { filtros: FiltrosFoto; onCambiar: (f: FiltrosFoto) => void; candidatas: number | null }) {
  const tipos = opcionesFiltroCategoria(CATEGORIAS);
  const chip = (activo: boolean, texto: string, onClick: () => void, clave: string) => (
    <button key={clave} type="button" className={`chip-elegir${activo ? ' activo' : ''}`} aria-pressed={activo} onClick={onClick}>{texto}</button>
  );
  const poner = (k: keyof FiltrosFoto, v: string) => onCambiar({ ...filtros, [k]: filtros[k] === v ? '' : v });
  return (
    <div className="filtros-foto">
      <details open={!!filtros.categoria}>
        <summary>Tipo de pieza{filtros.categoria ? `: ${tipos.find(t => t.valor === filtros.categoria)?.texto.replace(/^— /, '') ?? filtros.categoria}` : ''}</summary>
        <div className="chips-eleccion">{tipos.map(t => chip(filtros.categoria === t.valor, t.texto.replace(/^— /, ''), () => poner('categoria', t.valor), t.valor))}</div>
      </details>
      <div className="fila-filtro">
        <span className="muted small">Color del oro</span>
        <div className="chips-eleccion">{COLORES_ORO.map(c => chip(filtros.colorOro === c, c, () => poner('colorOro', c), c))}</div>
      </div>
      <div className="fila-filtro">
        <span className="muted small">Material</span>
        <div className="chips-eleccion">{MATERIALES_FOTO.map(m => chip(filtros.material === m.key, m.label, () => poner('material', m.key), m.key))}</div>
      </div>
      <p className="muted small">
        {hayFiltros(filtros) ? <>Filtros opcionales: se busca solo entre {candidatas ?? '…'} pieza{candidatas === 1 ? '' : 's'}. <button type="button" className="btn-texto" onClick={() => onCambiar(SIN_FILTROS)}>Quitar filtros</button></> : <>Sin filtros: se busca en todo el catálogo{candidatas !== null ? ` (${candidatas} piezas con huella)` : ''}.</>}
      </p>
    </div>
  );
}
