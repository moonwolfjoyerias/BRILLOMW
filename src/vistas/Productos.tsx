// Productos: TODO lo que está a la venta en la joyería (el Catálogo muestra
// solo lo premium, marcado "Mostrar en catálogo"). Aquí se ve cada pieza con
// su existencia, se prende o apaga si va al catálogo, se edita, se ve su
// historial de existencia y se comparte su imagen con precio (también las de
// "Solo tienda", que las emprendedoras no ven).
import { Miniatura } from './Miniatura';
import { puede } from '../sesion/permisos';
import { useEffect, useMemo, useState } from 'react';
import { db } from '../firebase';
import { equipoActual } from '../plataforma';
import type { PerfilUsuario } from '../sesion/perfil';
import { useCatalogo } from '../pagina/useCatalogo';
import { coincidenciasPorCodigo, completoEnCatalogo, faltaNombre, textoCodigos, faltantesCatalogo, NOMBRE_MATERIAL, nombreMaterial, stockTotal, type Producto } from '../pagina/producto';
import { CATEGORIAS } from '../pagina/opciones';
import { enCategoriaFiltro, etiquetaCategoria, opcionesFiltroCategoria } from '../pagina/subcategoria';
import { cambiarMostrarEnCatalogo } from '../pagina/mostrarEnCatalogo';
import { cargarMiniatura } from '../pagina/fotosProducto';
import { Paginas, usePaginas } from './Paginas';
import { estadoStock, minimoDe } from '../stock/modelo';
import { useStockMinimo } from '../stock/acciones';
import { ProductoForm } from './ProductoForm';
import { HistorialModal } from './Stock';
import { CompartirPieza } from './CompartirPieza';
import { MandarLinkApartar } from './MandarLinkApartar';
import { apagarLinksDe, crearOReutilizarLink, urlLinkPieza, useLinksActivos } from '../pagina/linksPieza';
import { puedeAvisarPiezas } from '../piezasNuevas/modelo';
import { BotonCamara } from '../escaner/EscanerQR';
import { BotonBuscarPorFoto } from './BuscarPorFoto';
import { limpiarCodigo, quitarPrefijoAim } from '../pagina/codigoProducto';
import { descargarProductos } from '../exportar/productos';
import { eliminarProducto } from '../pagina/guardarProducto';
import { AccionesModal, MarcoModal } from './Modal';

const MXN = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' });
const normal = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

export function Productos({ perfil, embebido = false, vistaInicial = 'catalogo' }: { perfil: PerfilUsuario; /** Dentro de otra sección con pestañas: el título va como h2. */ embebido?: boolean; vistaInicial?: 'catalogo' | 'inventario' }) {
  const Titulo = embebido ? 'h2' : 'h1';
  const catalogo = useCatalogo();
  const minimo = useStockMinimo(db);
  const [q, setQ] = useState('');
  const [material, setMaterial] = useState('');
  const [categoria, setCategoria] = useState('');
  const [enCatalogo, setEnCatalogo] = useState<'' | 'si' | 'no'>('');
  const [existencia, setExistencia] = useState<'' | 'con' | 'sin'>('');
  const [nombres, setNombres] = useState<'' | 'falta'>('');
  /** "Catálogo" (en catálogo y completo) o "Inventario e incompletos" (solo tienda, importado o le falta algo). */
  const [vista, setVista] = useState<'catalogo' | 'inventario'>(vistaInicial);
  const [editando, setEditando] = useState<string | null | undefined>(undefined);
  const [historial, setHistorial] = useState<Producto | null>(null);
  const [compartir, setCompartir] = useState<Producto | null>(null);
  const [mandarLink, setMandarLink] = useState<Producto | null>(null);
  const [linkDe, setLinkDe] = useState<Producto | null>(null);
  const linksActivos = useLinksActivos(db);
  const [aviso, setAviso] = useState<string | null>(null);
  const [guardando, setGuardando] = useState<string | null>(null);
  const [porEliminar, setPorEliminar] = useState<Producto | null>(null);
  const [eliminando, setEliminando] = useState(false);
  const [errorEliminar, setErrorEliminar] = useState<string | null>(null);

  async function eliminar(p: Producto) {
    setEliminando(true);
    setErrorEliminar(null);
    const err = await eliminarProducto(db, p, perfil, equipoActual());
    setEliminando(false);
    if (err) setErrorEliminar(err);
    else {
      setPorEliminar(null);
      setAviso(`${p.nombre} se eliminó.`);
    }
  }

  const productos = catalogo.estado === 'listo' ? catalogo.productos : [];
  const filtrados = useMemo(() => {
    const t = normal(quitarPrefijoAim(q));
    // Código exacto (también un código de anillo con talla que no está escrito tal cual): ese producto.
    const porCodigoExacto = new Set(coincidenciasPorCodigo(productos, q).map(c => c.producto.id));
    return productos.filter(p =>
      (!t || porCodigoExacto.has(p.id) || normal(`${p.nombre} ${p.nombreNoem} ${textoCodigos(p)} ${p.categoria} ${etiquetaCategoria(p)}`).includes(t)) &&
      (!material || p.material === material) &&
      enCategoriaFiltro(p, categoria) &&
      (!enCatalogo || (enCatalogo === 'si') === p.mostrarEnCatalogo) &&
      (!existencia || (existencia === 'con') === stockTotal(p) > 0) &&
      (!nombres || faltaNombre(p))
    );
  }, [productos, q, material, categoria, enCatalogo, existencia, nombres]);
  const sinNombre = useMemo(() => productos.filter(faltaNombre).length, [productos]);
  const enVista = useMemo(() => filtrados.filter(p => completoEnCatalogo(p) === (vista === 'catalogo')), [filtrados, vista]);
  const cuantosCatalogo = useMemo(() => filtrados.filter(completoEnCatalogo).length, [filtrados]);
  const pag = usePaginas(enVista, [q, material, categoria, enCatalogo, existencia, nombres, vista].join('|'));

  async function alternar(p: Producto) {
    setGuardando(p.id);
    // Para mostrarse en el catálogo necesita foto: si no tiene, se abre para subirla.
    if (!p.mostrarEnCatalogo && !(await cargarMiniatura(p))) {
      setGuardando(null);
      setAviso(`${p.nombre} no tiene foto. Sube al menos una foto y marca "Mostrar en catálogo" para que salga en el catálogo.`);
      setEditando(p.id);
      return;
    }
    const err = await cambiarMostrarEnCatalogo(db, p, !p.mostrarEnCatalogo, perfil, equipoActual());
    setGuardando(null);
    setAviso(err ?? `${p.nombre}: ${!p.mostrarEnCatalogo ? 'ahora se muestra en el catálogo.' : 'ya no se muestra en el catálogo (sigue a la venta en la tienda).'}`);
  }

  if (catalogo.estado === 'cargando') return <p className="muted">Cargando productos…</p>;
  if (catalogo.estado === 'error') return <p className="error">{catalogo.mensaje}</p>;

  const enCat = productos.filter(p => p.mostrarEnCatalogo).length;
  return (
    <section>
      <div className="encabezado-seccion con-accion">
        <div>
          <Titulo>Productos</Titulo>
          <p className="muted">{productos.length} productos a la venta · {enCat} en el catálogo · {productos.length - enCat} solo en tienda</p>
        </div>
        <AccionesModal>
          <button className="btn" disabled={!productos.length} onClick={() => descargarProductos(productos, 'Productos', 'productos-mw')}>Descargar Excel</button>
          {puede(perfil, 'editarProductos') && <button className="btn primario" onClick={() => setEditando(null)}>+ Agregar producto</button>}
        </AccionesModal>
      </div>
      {aviso && <p className="aviso-ok" role="status">{aviso}</p>}
      <div className="filtros-productos">
        <div className="en-linea">
          <input type="search" value={q} onChange={e => setQ(e.target.value)} placeholder="Buscar por nombre, NOEM, código o categoría" aria-label="Buscar" />
          <BotonCamara titulo="Buscar por etiqueta" onCodigo={t => setQ(limpiarCodigo(t))} />
          <BotonBuscarPorFoto productos={productos} onElegir={p => setQ(p.codigo || p.nombre)} />
        </div>
        <select value={material} onChange={e => setMaterial(e.target.value)} aria-label="Material">
          <option value="">Todos los materiales</option>
          {Object.entries(NOMBRE_MATERIAL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
        <select value={categoria} onChange={e => setCategoria(e.target.value)} aria-label="Categoría">
          <option value="">Todas las categorías</option>
          {opcionesFiltroCategoria(CATEGORIAS).map(o => <option key={o.valor} value={o.valor}>{o.texto}</option>)}
        </select>
        <select value={enCatalogo} onChange={e => setEnCatalogo(e.target.value as '' | 'si' | 'no')} aria-label="Catálogo">
          <option value="">Catálogo y solo tienda</option>
          <option value="si">En el catálogo (premium)</option>
          <option value="no">Solo en tienda</option>
        </select>
        <select value={existencia} onChange={e => setExistencia(e.target.value as '' | 'con' | 'sin')} aria-label="Existencia">
          <option value="">Con y sin existencia</option>
          <option value="con">Con existencia</option>
          <option value="sin">Agotados</option>
        </select>
        <select value={nombres} onChange={e => setNombres(e.target.value as '' | 'falta')} aria-label="Nombres">
          <option value="">Todos los nombres</option>
          <option value="falta">Les falta nombre público o NOEM ({sinNombre.toLocaleString('es-MX')})</option>
        </select>
      </div>
      <div className="pestanas" role="tablist" aria-label="Vista">
        <button role="tab" aria-selected={vista === 'catalogo'} className={vista === 'catalogo' ? 'nav-boton activo' : 'nav-boton'} onClick={() => setVista('catalogo')}>Catálogo ({cuantosCatalogo.toLocaleString('es-MX')})</button>
        <button role="tab" aria-selected={vista === 'inventario'} className={vista === 'inventario' ? 'nav-boton activo' : 'nav-boton'} onClick={() => setVista('inventario')}>Inventario e incompletos ({(filtrados.length - cuantosCatalogo).toLocaleString('es-MX')})</button>
      </div>
      {!enVista.length ? (
        <p className="muted vacio">No hay productos con ese filtro.</p>
      ) : (
        <div className="tabla-scroll">
          <table className="tabla tabla-productos">
            <thead>
              <tr><th aria-label="Foto" /><th>Código</th><th>Producto</th><th className="num">Precio</th><th className="num">Existencia</th><th>Catálogo</th><th aria-label="Acciones" /></tr>
            </thead>
            <tbody>
              {pag.visibles.map(p => {
                const total = stockTotal(p);
                // Agotado si no queda nada; poco si alguna variante llegó al mínimo.
                const est = total <= 0 ? 'agotado' : p.variantes.some(v => estadoStock(v.stock, minimoDe(p, minimo)) !== 'ok') ? 'poco' : 'ok';
                return (
                  <tr key={p.id}>
                    <td><Miniatura producto={p} className="miniatura" ampliable sinCargar={stockTotal(p) <= 0 && !p.servicio} /></td>
                    <td className="mono">{p.codigo}{vista === 'inventario' && faltantesCatalogo(p).length > 0 && <span className="chip pendiente bloque">Falta: {faltantesCatalogo(p).join(', ')}</span>}</td>
                    <td>
                      <strong>{p.nombre || <span className="muted">Sin nombre público</span>}</strong>
                      <span className="mono small bloque">{p.nombreNoem ? `NOEM: ${p.nombreNoem}` : ''}</span>
                      {faltaNombre(p) && <span className="chip pendiente bloque">{!p.nombreNoem.trim() ? 'Falta NOEM' : !p.nombre.trim() ? 'Falta nombre público' : 'Revisar nombre público'}</span>}
                      <span className="muted small bloque">{nombreMaterial(p.material)}{p.categoria ? ` · ${etiquetaCategoria(p)}` : ''} · {p.variantes.length} {p.variantes.length === 1 ? 'variante' : 'variantes'}</span>
                    </td>
                    <td className="num">{MXN.format(p.precioEtiqueta)}</td>
                    <td className="num">
                      <strong>{total}</strong>
                      {est !== 'ok' && <span className={`chip ${est === 'agotado' ? 'agotado' : 'pendiente'} bloque`}>{est === 'agotado' ? 'Agotado' : 'Poco'}</span>}
                    </td>
                    <td>
                      <label className="interruptor" title="Mostrar en el catálogo (premium)">
                        <input type="checkbox" checked={p.mostrarEnCatalogo} disabled={guardando === p.id || !puede(perfil, 'editarProductos')} onChange={() => void alternar(p)} />
                        <span>{p.mostrarEnCatalogo ? 'En catálogo' : 'Solo tienda'}</span>
                      </label>
                    </td>
                    <td><div className="acciones-fila">
                      {puede(perfil, 'editarProductos') && <button className="btn mini" onClick={() => setEditando(p.id)}>Editar</button>}
                      <button className="btn mini" onClick={() => setHistorial(p)}>Historial</button>
                      <button className="btn mini" onClick={() => setCompartir(p)}>Compartir</button>
                      {vista === 'inventario' && <button className="btn mini" onClick={() => setLinkDe(p)}>Link para apartar</button>}
                      {vista === 'inventario' && linksActivos.has(p.id) && (
                        <>
                          <span className="chip ok" title="Se puede apartar con su link">Link activo</span>
                          <button className="btn mini peligro" onClick={() => { if (window.confirm(`¿Apagar el link de ${p.nombre}? Ya no se podrá apartar con él.`)) void apagarLinksDe(db, p.id, perfil); }}>Apagar link</button>
                        </>
                      )}
                      {puedeAvisarPiezas(perfil.rol) && p.mostrarEnCatalogo && <button className="btn mini" onClick={() => setMandarLink(p)}>Mandar link para apartar</button>}
                      {puede(perfil, 'editarProductos') && <button className="btn mini peligro" onClick={() => { setErrorEliminar(null); setPorEliminar(p); }}>Eliminar</button>}
                    </div></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {enVista.length > 0 && <Paginas p={pag} />}
      {editando !== undefined && (
        <ProductoForm
          producto={editando ? productos.find(p => p.id === editando) ?? null : null}
          catalogo={productos}
          perfil={perfil}
          onCerrar={guardado => {
            setEditando(undefined);
            if (guardado) setAviso('Producto guardado.');
          }}
        />
      )}
      {historial && <HistorialModal producto={historial} onCerrar={() => setHistorial(null)} />}
      {compartir && <CompartirPieza producto={compartir} perfil={perfil} onCerrar={() => setCompartir(null)} />}
      {mandarLink && <MandarLinkApartar producto={mandarLink} onCerrar={() => setMandarLink(null)} />}
      {linkDe && <LinkParaApartar producto={linkDe} perfil={perfil} onCerrar={() => setLinkDe(null)} />}
      {porEliminar && (
        <MarcoModal titulo="Eliminar producto" onCerrar={() => setPorEliminar(null)} enviando={eliminando}>
          <p>
            ¿Eliminar <strong>{porEliminar.nombre}</strong>{porEliminar.codigo ? ` (${porEliminar.codigo})` : ''}? Se quitará de BRILLO y de la página, con todas sus
            variantes y fotos. <strong>No se puede deshacer.</strong>
          </p>
          {errorEliminar && <p className="error" role="alert">{errorEliminar}</p>}
          <AccionesModal>
            <button className="btn" onClick={() => setPorEliminar(null)} disabled={eliminando}>No, conservar</button>
            <button className="btn peligro-lleno" onClick={() => void eliminar(porEliminar)} disabled={eliminando}>{eliminando ? 'Eliminando…' : 'Sí, eliminar'}</button>
          </AccionesModal>
        </MarcoModal>
      )}
    </section>
  );
}

/** "Link para apartar": crea (o reutiliza) el link activo y abre Compartir con él (pide foto si no tiene). */
function LinkParaApartar({ producto, perfil, onCerrar }: { producto: Producto; perfil: PerfilUsuario; onCerrar: () => void }) {
  const [token, setToken] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let vivo = true;
    void crearOReutilizarLink(db, producto.id, perfil).then(r => { if (!vivo) return; if (r.ok) setToken(r.token); else setError(r.error); });
    return () => { vivo = false; };
  }, [producto.id, perfil]);
  return <CompartirPieza producto={producto} perfil={perfil} onCerrar={onCerrar}
    link={{ url: token ? urlLinkPieza(token) : null, error, onApagar: () => (token ? apagarLinksDe(db, producto.id, perfil) : Promise.resolve('Todavía no hay link.')) }} />;
}
