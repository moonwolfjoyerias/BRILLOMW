import { useGaleria, useMiniatura } from '../pagina/fotosProducto';
import { useEffect, useMemo, useRef, useState } from 'react';
import { PaginasDeslizables, SeguirDeslizando, usePaginas } from './Paginas';
import { puede } from '../sesion/permisos';
import { useCatalogo } from '../pagina/useCatalogo';
import type { PerfilUsuario } from '../sesion/perfil';
import { ProductoForm } from './ProductoForm';
import { RevisionDeseos } from './RevisionDeseos';
import type { ProductoParaDeseos } from './ProductoForm';
import { db } from '../firebase';
import { equipoActual } from '../plataforma';
import { eliminarProducto } from '../pagina/guardarProducto';
import { BotonCamara } from '../escaner/EscanerQR';
import { BotonBuscarPorFoto } from './BuscarPorFoto';
import { HuellasCatalogo } from './HuellasCatalogo';
import { DondePieza } from './DondePieza';
import { CompartirPieza } from './CompartirPieza';
import { MandarLinkApartar } from './MandarLinkApartar';
import { ContestarConLink, puedeContestarConLink } from './ContestarConLink';
import { MandarAlGrupo } from './PublicacionDelDia';
import { motivoNoElegible, publicadasRecientes, textoHace } from '../publicacion/modelo';
import { leerPublicacionesRecientes } from '../publicacion/acciones';
import { puedeAvisarPiezas } from '../piezasNuevas/modelo';
import { descargarProductos } from '../exportar/productos';
import { limpiarCodigo, quitarPrefijoAim } from '../pagina/codigoProducto';
import {
  NOMBRE_MATERIAL,
  etiquetaVariante,
  fotoMostrable,
  nombreMaterial,
  precioMayoreo,
  stockTotal,
  type Producto,
  coincidenciasPorCodigo
} from '../pagina/producto';
import { CATEGORIAS } from '../pagina/opciones';
import { enCategoriaFiltro, etiquetaCategoria, opcionesFiltroCategoria } from '../pagina/subcategoria';

const MXN = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' });
const dinero = (n: number) => MXN.format(n);

/** Sin acentos ni mayúsculas, para buscar "anillo" y encontrar "Anillo Corazón". */
const normal = (s: string) =>
  s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

export function Catalogo({ perfil }: { perfil: PerfilUsuario }) {
  const [compartir, setCompartir] = useState<Producto | null>(null);
  const [mandarLink, setMandarLink] = useState<Producto | null>(null);
  const catalogo = useCatalogo();
  const [busqueda, setBusqueda] = useState('');
  const [material, setMaterial] = useState('');
  const [soloConExistencias, setSoloConExistencias] = useState(false);
  const [categoria, setCategoria] = useState('');
  const [abierto, setAbierto] = useState<Producto | null>(null);
  const [huellas, setHuellas] = useState(false);
  /** undefined = formulario cerrado; null = producto nuevo; id = editar ese producto. */
  const [editando, setEditando] = useState<string | null | undefined>(undefined);
  const [aviso, setAviso] = useState<string | null>(null);
  const [donde, setDonde] = useState(false);
  /** Producto recién creado: se revisa si alguien lo pedía en la Lista de deseos. */
  const [contestar, setContestar] = useState(false);
  // Publicación del día: piezas elegidas (null = sin modo de selección).
  const [elegidas, setElegidas] = useState<string[] | null>(null);
  const [recientes, setRecientes] = useState<Map<string, string> | null>(null);
  const [soloNoPublicadas, setSoloNoPublicadas] = useState(false);
  const [mandando, setMandando] = useState<Producto[] | null>(null);
  const seleccionando = elegidas !== null;
  function empezarPublicacion() {
    setElegidas([]);
    setSoloNoPublicadas(false);
    leerPublicacionesRecientes(db).then(ps => setRecientes(publicadasRecientes(ps))).catch(() => setRecientes(new Map()));
  }
  const alternar = (p: Producto) => {
    if (motivoNoElegible(p)) return;
    setElegidas(es => (es ? (es.includes(p.id) ? es.filter(x => x !== p.id) : [...es, p.id]) : es));
  };
  const [revisar, setRevisar] = useState<ProductoParaDeseos | null>(null);

  const productos = catalogo.estado === 'listo' ? catalogo.productos : [];
  const filtrados = useMemo(() => {
    const q = normal(quitarPrefijoAim(busqueda));
    // Código exacto (también el de una variante o un código viejo con talla): ese producto.
    const porCodigoExacto = new Set(coincidenciasPorCodigo(productos, busqueda).map(c => c.producto.id));
    return productos.filter(
      p =>
        // El Catálogo es solo lo premium; lo demás está en Productos.
        p.mostrarEnCatalogo &&
        (!material || p.material === material) &&
        enCategoriaFiltro(p, categoria) &&
        (!soloConExistencias || stockTotal(p) > 0) &&
        (!seleccionando || !soloNoPublicadas || !recientes?.has(p.id)) &&
        (!q || porCodigoExacto.has(p.id) || normal(`${p.nombre} ${p.codigo} ${p.categoria} ${etiquetaCategoria(p)}`).includes(q))
    )
      // Agotados o no disponibles al final, como en la página (el orden de
      // "lo más nuevo arriba" se conserva dentro de cada grupo).
      .sort((a, b) => Number(!a.disponible || stockTotal(a) <= 0) - Number(!b.disponible || stockTotal(b) <= 0));
  }, [productos, busqueda, material, categoria, soloConExistencias, seleccionando, soloNoPublicadas, recientes]);
  const inicioLista = useRef<HTMLDivElement>(null);
  // Recuerda la página (misma sesión) si se regresa con los mismos filtros.
  const pag = usePaginas(filtrados, [busqueda, material, categoria, soloConExistencias, seleccionando, soloNoPublicadas].join('|'), undefined, { memoria: 'brillo.catalogo.pagina' });

  if (catalogo.estado === 'cargando') return <p className="muted">Cargando catálogo…</p>;
  if (catalogo.estado === 'error') return <p className="error">{catalogo.mensaje}</p>;

  return (
    <section>
      <div className="encabezado-seccion con-accion">
        <div>
          <h1>Catálogo</h1>
          <p className="muted">
            {filtrados.length} de {productos.filter(p => p.mostrarEnCatalogo).length} modelos del catálogo
            {catalogo.desdeCache && ' · sin conexión, mostrando la última copia'}
          </p>
        </div>
        <div className="acciones">
          <button className="btn" onClick={() => setDonde(true)}>
            ¿Dónde está la pieza?
          </button>
          {puedeContestarConLink(perfil) && !seleccionando && (
            <button className="btn" disabled={!productos.length} onClick={empezarPublicacion}>Publicación del día</button>
          )}
          {puedeContestarConLink(perfil) && (
            <button className="btn" disabled={!productos.length} onClick={() => setContestar(true)}>Contestar con link de búsqueda</button>
          )}
          {perfil.rol === 'admin' && <button className="btn" onClick={() => setHuellas(true)}>Huellas para búsqueda por foto</button>}
          <button className="btn" disabled={!productos.length} onClick={() => descargarProductos(productos.filter(p => p.mostrarEnCatalogo), 'Catálogo', 'catalogo-mw')}>
            Descargar Excel
          </button>
          {puede(perfil, 'editarProductos') && (
          <button className="btn primario" onClick={() => setEditando(null)}>
            + Agregar producto
          </button>
          )}
        </div>
      </div>
      {aviso && (
        <p className="aviso-ok" role="status">
          {aviso}
        </p>
      )}

      {seleccionando && (
        <div className="barra-publicacion" role="region" aria-label="Publicación del día">
          <span><strong>{elegidas.length} {elegidas.length === 1 ? 'elegida' : 'elegidas'}</strong> <span className="muted small">· solo piezas del catálogo con existencia y con foto</span></span>
          <label className="check">
            <input type="checkbox" checked={soloNoPublicadas} onChange={e => setSoloNoPublicadas(e.target.checked)} />
            Aún no publicadas
          </label>
          <span className="acciones">
            <button className="btn" onClick={() => setElegidas(null)}>Cancelar</button>
            <button className="btn primario" disabled={!elegidas.length} onClick={() => setMandando(elegidas.map(id => productos.find(p => p.id === id)).filter((p): p is Producto => !!p))}>
              Preparar
            </button>
          </span>
        </div>
      )}

      <div className="filtros filtros-catalogo">
        <div className="en-linea">
          <input
            type="search"
            placeholder="Buscar por nombre, código o categoría"
            value={busqueda}
            onChange={e => setBusqueda(e.target.value)}
            aria-label="Buscar"
          />
          <BotonCamara titulo="Buscar por etiqueta" onCodigo={t => setBusqueda(limpiarCodigo(t))} />
          <BotonBuscarPorFoto productos={productos} onElegir={p => setAbierto(p)} />
        </div>
        <select value={material} onChange={e => setMaterial(e.target.value)} aria-label="Material">
          <option value="">Todos los materiales</option>
          {Object.entries(NOMBRE_MATERIAL).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
        <select value={categoria} onChange={e => setCategoria(e.target.value)} aria-label="Categoría">
          <option value="">Todas las categorías</option>
          {opcionesFiltroCategoria(CATEGORIAS).map(o => (
            <option key={o.valor} value={o.valor}>{o.texto}</option>
          ))}
        </select>
        <label className="check">
          <input
            type="checkbox"
            checked={soloConExistencias}
            onChange={e => setSoloConExistencias(e.target.checked)}
          />
          Solo con existencias
        </label>
      </div>

      {filtrados.length === 0 ? (
        <p className="muted vacio">
          {productos.length === 0 ? 'El catálogo está vacío.' : 'Ningún producto coincide con la búsqueda.'}
        </p>
      ) : (
        <>
        {/* Principio de la lista (debajo del buscador y los filtros): aquí lleva "Sigue deslizando". */}
        <div ref={inicioLista} className="inicio-lista" aria-hidden="true" />
        <ul className="rejilla">
          {pag.visibles.map(p => (
            <li key={p.id}>
              <button
                className={`tarjeta${seleccionando ? ' tarjeta-elegible' : ''}${seleccionando && elegidas.includes(p.id) ? ' elegida' : ''}${seleccionando && motivoNoElegible(p) ? ' no-elegible' : ''}`}
                onClick={() => (seleccionando ? alternar(p) : setAbierto(p))}
                aria-pressed={seleccionando ? elegidas.includes(p.id) : undefined}
                disabled={seleccionando && !!motivoNoElegible(p)}
              >
                {seleccionando && (
                  <span className="marca-publicacion">
                    {motivoNoElegible(p)
                      ? <span className="chip agotado">{motivoNoElegible(p)}</span>
                      : <span className={`casilla-publicacion${elegidas.includes(p.id) ? ' marcada' : ''}`} aria-hidden="true">{elegidas.includes(p.id) ? '✓' : ''}</span>}
                    {recientes?.has(p.id) && <span className="chip pendiente">{textoHace(recientes.get(p.id)!)}</span>}
                  </span>
                )}
                <Foto producto={p} alt={p.nombre} />
                <div className="tarjeta-cuerpo">
                  <strong className="tarjeta-nombre">{p.nombre || 'Sin nombre'}</strong>
                  <span className="muted small">
                    {[p.codigo, nombreMaterial(p.material), p.colorOro].filter(Boolean).join(' · ')}
                  </span>
                  <span className="precio">{dinero(p.precioEtiqueta)}</span>
                  <Existencias n={stockTotal(p)} />
                </div>
              </button>
            </li>
          ))}
        </ul>
        </>
      )}
      {filtrados.length > 0 && <SeguirDeslizando p={pag} inicio={inicioLista} />}
      {filtrados.length > 0 && <PaginasDeslizables p={pag} inicio={inicioLista} />}

      {abierto && (
        <Detalle
          producto={productos.find(p => p.id === abierto.id) ?? abierto}
          perfil={perfil}
          onCerrar={() => setAbierto(null)}
          onCompartir={() => {
            setCompartir(productos.find(x => x.id === abierto.id) ?? abierto);
            setAbierto(null);
          }}
          onMandarLink={() => {
            setMandarLink(productos.find(x => x.id === abierto.id) ?? abierto);
            setAbierto(null);
          }}
          onEditar={() => {
            setEditando(abierto.id);
            setAbierto(null);
          }}
          onEliminado={nombre => {
            setAbierto(null);
            setAviso(`"${nombre}" se eliminó del catálogo. Ya no aparece en la página y quedó en Actividad.`);
            setTimeout(() => setAviso(null), 6000);
          }}
        />
      )}
      {compartir && <CompartirPieza producto={compartir} perfil={perfil} onCerrar={() => setCompartir(null)} />}
      {mandarLink && <MandarLinkApartar producto={mandarLink} onCerrar={() => setMandarLink(null)} />}
      {editando !== undefined && (
        <ProductoForm
          // Siempre la versión más reciente del producto al abrir el formulario.
          producto={editando === null ? null : (productos.find(p => p.id === editando) ?? null)}
          catalogo={productos}
          perfil={perfil}
          onCerrar={(guardado, nuevo) => {
            if (nuevo) setRevisar(nuevo);
            if (guardado) {
              setAviso(editando === null ? 'Producto agregado. Ya aparece en la página y en Actividad.' : 'Cambios guardados. Ya se ven en la página y en Actividad.');
              setTimeout(() => setAviso(null), 5000);
            }
            setEditando(undefined);
          }}
        />
      )}
      {revisar && (
        <RevisionDeseos
          producto={revisar}
          perfil={perfil}
          onCerrar={marcadas => {
            setRevisar(null);
            if (marcadas) {
              setAviso(`${marcadas} solicitud${marcadas === 1 ? '' : 'es'} de la Lista de deseos marcada${marcadas === 1 ? '' : 's'} como disponible${marcadas === 1 ? '' : 's'}; se les avisó.`);
              setTimeout(() => setAviso(null), 6000);
            }
          }}
        />
      )}
      {mandando && (
        <MandarAlGrupo
          productos={mandando}
          perfil={perfil}
          onCerrar={n => {
            setMandando(null);
            if (n) {
              setElegidas(null);
              setAviso(`Publicación del día: ${n} ${n === 1 ? 'pieza mandada' : 'piezas mandadas'} al grupo.`);
              setTimeout(() => setAviso(null), 6000);
            }
          }}
        />
      )}
      {contestar && <ContestarConLink productos={productos} perfil={perfil} onCerrar={() => setContestar(false)} />}
      {donde && <DondePieza productos={productos} perfil={perfil} onCerrar={() => setDonde(false)} />}
      {huellas && <HuellasCatalogo productos={productos} onCerrar={() => setHuellas(false)} />}
    </section>
  );
}

function Foto({ producto, alt }: { producto: Producto; alt: string }) {
  const src = fotoMostrable(useMiniatura(producto));
  return src ? (
    <img className="foto" src={src} alt={alt} loading="lazy" />
  ) : (
    <div className="foto foto-vacia" aria-hidden="true">
      <img src="./isotipo.png" alt="" />
    </div>
  );
}

function Existencias({ n }: { n: number }) {
  return <span className={n > 0 ? 'chip ok' : 'chip agotado'}>{n > 0 ? `${n} en existencia` : 'Agotado'}</span>;
}

function Detalle({
  producto: p,
  perfil,
  onCerrar,
  onCompartir,
  onMandarLink,
  onEditar,
  onEliminado
}: {
  producto: Producto;
  perfil: PerfilUsuario;
  onCerrar: () => void;
  onCompartir: () => void;
  onMandarLink: () => void;
  onEditar: () => void;
  onEliminado: (nombre: string) => void;
}) {
  const [confirmarEliminar, setConfirmarEliminar] = useState(false);
  const galeria = useGaleria(p);
  const [eliminando, setEliminando] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function eliminar() {
    setEliminando(true);
    setError(null);
    const err = await eliminarProducto(db, p, perfil, equipoActual());
    setEliminando(false);
    if (err) {
      setError(err);
      setConfirmarEliminar(false);
    } else onEliminado(p.nombre);
  }

  useEffect(() => {
    const alTeclear = (e: KeyboardEvent) => e.key === 'Escape' && onCerrar();
    window.addEventListener('keydown', alTeclear);
    return () => window.removeEventListener('keydown', alTeclear);
  }, [onCerrar]);
  return (
    <div className="modal-fondo" onClick={onCerrar}>
      <div
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-label={p.nombre}
        onClick={e => e.stopPropagation()}
      >
        <div className="modal-cabeza">
          <h2>{p.nombre || 'Sin nombre'}</h2>
          <div className="acciones">
            <button className="btn" onClick={onCompartir}>
              Compartir por WhatsApp
            </button>
            {puedeAvisarPiezas(perfil.rol) && (
              <button className="btn" onClick={onMandarLink}>
                Mandar link para apartar
              </button>
            )}
            {puede(perfil, 'editarProductos') && (
              <>
                <button className="btn peligro" onClick={() => setConfirmarEliminar(true)} disabled={eliminando}>
                  Eliminar
                </button>
                <button className="btn primario" onClick={onEditar}>
                  Editar
                </button>
              </>
            )}
            <button className="btn" onClick={onCerrar} autoFocus>
              Cerrar
            </button>
          </div>
        </div>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        {confirmarEliminar && (
          <div className="confirmar-peligro" role="alertdialog" aria-label="Confirmar eliminación">
            <p>
              ¿Eliminar <strong>{p.nombre}</strong>? Se quitará del catálogo de la página y de BRILLO, con todas sus
              variantes y fotos. <strong>No se puede deshacer.</strong>
            </p>
            <div className="acciones">
              <button className="btn" onClick={() => setConfirmarEliminar(false)} disabled={eliminando}>
                No, conservar
              </button>
              <button className="btn peligro-lleno" onClick={eliminar} disabled={eliminando}>
                {eliminando ? 'Eliminando…' : 'Sí, eliminar'}
              </button>
            </div>
          </div>
        )}
        {galeria === null && <p className="muted small">Cargando fotos…</p>}
        {galeria && galeria.some(f => fotoMostrable(f.src)) && (
          <div className="galeria">
            {galeria
              .filter(f => fotoMostrable(f.src))
              .map(f => (
                <img key={f.id} src={f.src} alt="" />
              ))}
          </div>
        )}
        <dl className="datos">
          <dt>Código</dt>
          <dd>{p.codigo || '—'}</dd>
          <dt>Material</dt>
          <dd>{nombreMaterial(p.material)}</dd>
          {p.colorOro && (
            <>
              <dt>Color de oro</dt>
              <dd>{p.colorOro}</dd>
            </>
          )}
          {p.categoria && (
            <>
              <dt>Categoría</dt>
              <dd>{etiquetaCategoria(p)}</dd>
            </>
          )}
          <dt>Precio etiqueta</dt>
          <dd>{dinero(p.precioEtiqueta)}</dd>
          <dt>Precio emprendedora</dt>
          <dd>
            {dinero(precioMayoreo(p))} <span className="muted">({p.descuento}% de descuento)</span>
          </dd>
        </dl>
        {p.descripcion && <p>{p.descripcion}</p>}
        <h3>Variantes</h3>
        <table className="tabla">
          <thead>
            <tr>
              <th>Variante</th>
              <th className="num">Existencias</th>
            </tr>
          </thead>
          <tbody>
            {p.variantes.map(v => (
              <tr key={v.id}>
                <td>{etiquetaVariante(v)}</td>
                <td className="num">{v.stock}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
