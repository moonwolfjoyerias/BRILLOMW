import { textoProducto } from '../deseos/parecidos';
import { olvidarFotos, useGaleria } from '../pagina/fotosProducto';
import { esCuentaCompartida } from '../sesion/actor';
import { AccionesModal } from './Modal';
import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { db } from '../firebase';
import { equipoActual } from '../plataforma';
import type { PerfilUsuario } from '../sesion/perfil';
import {
  borradorDesde,
  borradorVacio,
  nuevoIdFoto,
  nuevoIdVariante,
  productoConCodigo,
  validarBorrador,
  type BorradorProducto
} from '../pagina/edicion';
import { datosDeCodigo } from '../pagina/codigoProducto';
import { BotonCamara } from '../escaner/EscanerQR';
import { comprimirFoto } from '../pagina/fotos';
import { FOTO_PROPIA, guardarFotosVariantes, leerFotoVariante } from '../pagina/fotosVariante';
import { crearProducto, editarProducto } from '../pagina/guardarProducto';
import { doc, getDoc } from '../datos/firestore';
import { quitarFantasmasDelResumen } from '../pagina/resumenCatalogo';
import {
  CATEGORIAS,
  COLORES_ORO,
  descuentoSugerido,
  MATERIALES
} from '../pagina/opciones';
import { precioMayoreo, type Material, type Producto } from '../pagina/producto';
import { SUBCATEGORIAS_DIJES } from '../pagina/subcategoria';

const MXN = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' });

/** Lo que necesita "¿Alguien pedía algo como esto?" del producto. */
export interface ProductoParaDeseos { id: string; nombre: string; texto: string; foto?: string }
const paraDeseos = (id: string, d: Parameters<typeof textoProducto>[0] & { nombre: string }, foto?: string): ProductoParaDeseos =>
  ({ id, nombre: d.nombre, texto: textoProducto(d), ...(foto ? { foto } : {}) });

export function ProductoForm({
  producto,
  catalogo,
  perfil,
  onCerrar
}: {
  /** null = producto nuevo. */
  producto: Producto | null;
  /** Catálogo actual, para exigir que el código no se repita. */
  catalogo: Producto[];
  perfil: PerfilUsuario;
  /** `nuevo`: el producto recién creado (para revisar la Lista de deseos). */
  /** `nuevo`: producto dado de alta, o al que se le agregó foto (para "¿Alguien pedía algo como esto?"). */
  onCerrar: (guardado: boolean, nuevo?: ProductoParaDeseos) => void;
}) {
  const [b, setB] = useState<BorradorProducto>(() => (producto ? borradorDesde(producto) : borradorVacio()));
  const [descuentoTocado, setDescuentoTocado] = useState(Boolean(producto));
  const [error, setError] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);
  const [procesandoFotos, setProcesandoFotos] = useState(false);
  // Fotos que la página guardó aparte (productosFotos): se cargan antes de
  // dejar guardar, para no escribir la galería vacía por error.
  const galeriaGuardada = useGaleria(producto && !producto.galeria.length ? producto : null);
  const cargandoFotos = Boolean(producto && !producto.galeria.length && galeriaGuardada === null);
  useEffect(() => {
    if (galeriaGuardada?.length) setB(prev => (prev.galeria.length ? prev : { ...prev, galeria: galeriaGuardada.map(x => ({ ...x })) }));
  }, [galeriaGuardada]);
  const archivoRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const alTeclear = (e: KeyboardEvent) => e.key === 'Escape' && !guardando && onCerrar(false);
    window.addEventListener('keydown', alTeclear);
    return () => window.removeEventListener('keydown', alTeclear);
  }, [guardando, onCerrar]);

  const set = <K extends keyof BorradorProducto>(k: K, v: BorradorProducto[K]) => setB(prev => ({ ...prev, [k]: v }));

  function cambiarMaterial(material: Material | '') {
    setB(prev => ({
      ...prev,
      material,
      // El descuento sugerido sale de la categoría (Cham, Exhibidor y
      // Prendedor: 30%) o del material; si ya lo cambiaron a mano no se pisa.
      descuento: sugerido(material, prev.categoria, prev.descuento)
    }));
  }

  // Código escaneado (cámara o lector) o escrito: se guarda en mayúsculas y,
  // si su inicio y final se reconocen, llena categoría, material y descuento.
  const codigoAplicado = useRef(producto?.codigo ?? '');
  const [avisoCodigo, setAvisoCodigo] = useState<string | null>(null);
  function aplicarCodigo(texto: string) {
    const d = datosDeCodigo(texto);
    if (!d.codigo || d.codigo === codigoAplicado.current) return set('codigo', d.codigo);
    codigoAplicado.current = d.codigo;
    setB(prev => {
      const material = d.material ?? prev.material;
      const categoria = d.categoria ?? prev.categoria;
      return { ...prev, codigo: d.codigo, material, categoria, descuento: sugerido(material, categoria, prev.descuento) };
    });
    const mismo = productoConCodigo(catalogo, d.codigo, producto?.id);
    setAvisoCodigo(mismo ? `Ese código ya lo tiene "${mismo.nombre}". Usa un código distinto.` : null);
  }

  function cambiarCategoria(categoria: string) {
    setB(prev => ({ ...prev, categoria, descuento: sugerido(prev.material, categoria, prev.descuento) }));
  }

  function sugerido(material: Material | '', categoria: string, actual: string): string {
    if (descuentoTocado) return actual;
    const d = descuentoSugerido(material, categoria);
    return d === null ? actual : String(d);
  }

  function cambiarVariante(id: string, campo: 'color' | 'talla' | 'stock' | 'fotoId' | 'codigo', valor: string | null) {
    setB(prev => ({ ...prev, variantes: prev.variantes.map(v => (v.id === id ? { ...v, [campo]: valor } : v)) }));
  }

  // Fotos propias de variantes (nuevas o cambiadas en esta edición): se suben al guardar.
  const [fotosPropias, setFotosPropias] = useState<Record<string, string>>({});
  const [vistasPropias, setVistasPropias] = useState<Record<string, string>>({});
  useEffect(() => {
    if (!producto) return;
    let vivo = true;
    producto.variantes.filter(v => v.fotoId === FOTO_PROPIA).forEach(v => {
      void leerFotoVariante(db, producto.id, v.id).then(src => { if (vivo && src) setVistasPropias(x => ({ ...x, [v.id]: src })); });
    });
    return () => { vivo = false; };
  }, [producto]);
  async function fotoDeVariante(varianteId: string, e: ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f) return;
    try {
      const src = await comprimirFoto(f);
      setFotosPropias(x => ({ ...x, [varianteId]: src }));
      setVistasPropias(x => ({ ...x, [varianteId]: src }));
      cambiarVariante(varianteId, 'fotoId', FOTO_PROPIA);
    } catch {
      setError('No se pudo leer esa foto. Usa JPG, PNG o WEBP.');
    }
  }

  async function agregarFotos(e: ChangeEvent<HTMLInputElement>) {
    const archivos = Array.from(e.target.files ?? []).filter(f => f.type.startsWith('image/'));
    e.target.value = '';
    if (!archivos.length) return;
    setProcesandoFotos(true);
    try {
      const nuevas = await Promise.all(archivos.map(async f => ({ id: nuevoIdFoto(), src: await comprimirFoto(f) })));
      setB(prev => ({ ...prev, galeria: [...prev.galeria, ...nuevas] }));
    } catch {
      setError('No se pudo procesar alguna foto. Intenta con otra.');
    } finally {
      setProcesandoFotos(false);
    }
  }

  /** Fotos nuevas solo de las variantes que siguen en el producto y usan foto propia. */
  const soloDeVariantes = (vs: { id: string; fotoId: string | null }[]) =>
    Object.fromEntries(Object.entries(fotosPropias).filter(([id]) => vs.some(v => v.id === id && v.fotoId === FOTO_PROPIA)));

  async function guardar(e: FormEvent) {
    e.preventDefault();
    // ¿Lo que se está editando sigue existiendo? Si lo borraron (y quedó en la
    // lista como copia vieja), se quita de la lista y se dice cuál editar.
    if (producto && !(typeof navigator !== 'undefined' && navigator.onLine === false)) {
      const existe = await getDoc(doc(db, 'productos', producto.id)).then(s => s.exists()).catch(() => true);
      if (!existe) {
        await quitarFantasmasDelResumen(db, [producto.id]);
        const nuevo = productoConCodigo(catalogo, producto.codigo, producto.id);
        setError(`Este producto ya no existe: es la copia vieja de uno que se eliminó, y ya se quitó de la lista. Cierra esta ventana${nuevo ? ` y edita "${nuevo.nombre}", que es el que tiene el código ${producto.codigo}` : ''}.`);
        return;
      }
    }
    const r = validarBorrador(b, catalogo, producto?.id, producto?.codigo);
    // Al pasar a "Mostrar en catálogo" (algo que era solo de tienda o es nuevo) se pide al menos una foto.
    if (r.ok && b.mostrarEnCatalogo && !producto?.mostrarEnCatalogo && !b.galeria.length) {
      setError('Para mostrarlo en el catálogo sube al menos una foto.');
      return;
    }
    if (!r.ok) {
      setError(r.error);
      return;
    }
    setError(null);
    setGuardando(true);
    const equipo = equipoActual();
    if (producto) {
      // Las fotos que se vieron al abrir: solo si había y se quitaron todas, se borran.
      const fotosAlAbrir = producto.galeria.length ? producto.galeria : galeriaGuardada ?? [];
      const err = await editarProducto(db, producto, r.datos, perfil, equipo, fotosAlAbrir);
      const errFotos = err ? null : await guardarFotosVariantes(db, producto.id, soloDeVariantes(r.datos.variantes));
      setGuardando(false);
      if (err || errFotos) setError(err || errFotos);
      else {
        olvidarFotos(producto.id);
        // ¿Se le agregó foto? Entonces también se revisa la Lista de deseos.
        const nueva = r.datos.galeria.find(f => f.src && !fotosAlAbrir.some(a => a.id === f.id));
        onCerrar(true, nueva ? paraDeseos(producto.id, r.datos, nueva.src) : undefined);
      }
      return;
    }
    const x = await crearProducto(db, r.datos, perfil, equipo);
    const errFotos = x.ok ? await guardarFotosVariantes(db, x.id, soloDeVariantes(r.datos.variantes)) : null;
    setGuardando(false);
    if (!x.ok) setError(x.error);
    else if (errFotos) setError(errFotos);
    else onCerrar(true, paraDeseos(x.id, r.datos, r.datos.galeria.find(f => f.src)?.src));
  }

  const precio = Number(b.precioEtiqueta) || 0;
  const descuento = Number(b.descuento) || 0;

  return (
    <div className="modal-fondo">
      <form className="modal modal-ancho" role="dialog" aria-modal="true" aria-label={producto ? 'Editar producto' : 'Agregar producto'} onSubmit={guardar} noValidate>
        <div className="modal-cabeza">
          <h2>{producto ? 'Editar producto' : 'Agregar producto'}</h2>
          <div className="modal-cabeza-botones">
            <div className="modal-ranura" />
            <button type="button" className="btn" onClick={() => onCerrar(false)} disabled={guardando}>
              Cerrar sin guardar
            </button>
          </div>
        </div>

        <h3>Fotos</h3>
        {cargandoFotos && <p className="muted small">Cargando las fotos guardadas…</p>}
        <div className="fotos-form">
          {b.galeria.map((f, i) => (
            <figure key={f.id} className="foto-form">
              <img src={f.src} alt={`Foto ${i + 1}`} />
              {i === 0 && <span className="chip ok principal">Principal</span>}
              <div className="foto-acciones">
                {i > 0 && (
                  <button type="button" className="btn mini" onClick={() => set('galeria', [f, ...b.galeria.filter(x => x.id !== f.id)])}>
                    Principal
                  </button>
                )}
                <button type="button" className="btn mini" onClick={() => set('galeria', b.galeria.filter(x => x.id !== f.id))}>
                  Quitar
                </button>
              </div>
            </figure>
          ))}
          <button type="button" className="foto-agregar" onClick={() => archivoRef.current?.click()} disabled={procesandoFotos}>
            {procesandoFotos ? 'Procesando…' : '+ Agregar foto'}
          </button>
          <input ref={archivoRef} type="file" accept="image/*" multiple hidden onChange={agregarFotos} />
        </div>
        <p className="muted small">Sube las fotos que quieras. En la tablet puedes tomarlas con la cámara.</p>

        <h3>Datos</h3>
        <div className="rejilla-form">
          <label className="campo ancho-2">
            <span>Nombre público * <span className="muted small">(el que ven las clientas)</span></span>
            <input value={b.nombre} onChange={e => set('nombre', e.target.value)} placeholder="Ej. Anillo de corazón" />
            {producto?.nombrePublicoPendiente && <span className="chip pendiente">Viene de Aronium: revisa que sea el nombre para clientas</span>}
          </label>
          <label className="campo ancho-2">
            <span>Nombre NOEM * <span className="muted small">(interno, no lo ven las clientas)</span></span>
            <input value={b.nombreNoem} onChange={e => set('nombreNoem', e.target.value)} placeholder="Ej. AA AM 27 MZ" />
          </label>
          <label className="campo">
            <span>Código *</span>
            <span className="en-linea">
              <input
                value={b.codigo}
                onChange={e => set('codigo', e.target.value)}
                onBlur={e => aplicarCodigo(e.target.value)}
                onKeyDown={e => {
                  // El lector de mano termina con Enter: no debe guardar el formulario.
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    aplicarCodigo(e.currentTarget.value);
                  }
                }}
                placeholder="Ej. AN-045"
                autoCapitalize="characters"
              />
              <BotonCamara titulo="Escanear la etiqueta" onCodigo={aplicarCodigo} />
            </span>
            {avisoCodigo && <span className="error small">{avisoCodigo}</span>}
          </label>
          <label className="campo ancho-2">
            <span>Códigos adicionales <span className="muted small">(otras etiquetas del mismo artículo; sepáralos con coma)</span></span>
            <input value={b.codigosExtra} onChange={e => set('codigosExtra', e.target.value)} placeholder="Ej. AX-1234, ANIX0001" autoCapitalize="characters"
              onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); set('codigosExtra', `${e.currentTarget.value.replace(/[,\s]+$/, '')}, `); } }} />
          </label>
          <label className="campo ancho-3">
            <span>Descripción *</span>
            <textarea rows={2} value={b.descripcion} onChange={e => set('descripcion', e.target.value)} />
          </label>
          <label className="campo">
            <span>Material *</span>
            <select value={b.material} onChange={e => cambiarMaterial(e.target.value as Material | '')}>
              <option value="">Elige…</option>
              {MATERIALES.map(m => (
                <option key={m.key} value={m.key}>{m.label}</option>
              ))}
            </select>
          </label>
          <label className="campo">
            <span>Categoría</span>
            <select value={b.categoria} onChange={e => cambiarCategoria(e.target.value)}>
              <option value="">Sin categoría</option>
              {[...CATEGORIAS, ...(b.categoria && !CATEGORIAS.includes(b.categoria) ? [b.categoria] : [])].map(c => (
                <option key={c} value={c}>{c}</option>
              ))}
            </select>
          </label>
          {b.categoria === 'Dijes' && (
            <div className="campo ancho-3">
              <span>Tipo de dije</span>
              <div className="en-linea">
                {SUBCATEGORIAS_DIJES.filter(s => s.casilla).map(s => (
                  <label key={s.key} className="check">
                    <input
                      type="checkbox"
                      checked={b.subcategoria === s.key}
                      onChange={e => set('subcategoria', e.target.checked ? s.key : '')}
                    />
                    {s.casilla}
                  </label>
                ))}
              </div>
              <span className="muted small">Marca solo una. Si no marcas ninguna, se queda como dije normal.</span>
            </div>
          )}
          {b.material !== 'exhibidores' && (
          <label className="campo">
            <span>Color de oro</span>
            <select value={b.colorOro} onChange={e => set('colorOro', e.target.value)}>
              <option value="">No aplica</option>
              {[...COLORES_ORO, ...(b.colorOro && !COLORES_ORO.includes(b.colorOro) ? [b.colorOro] : [])].map(c => (
                <option key={c} value={c}>{c}</option>
              ))}
            </select>
          </label>
          )}
          <label className="check ancho-3 check-catalogo">
            <input type="checkbox" checked={b.mostrarEnCatalogo} onChange={e => set('mostrarEnCatalogo', e.target.checked)} />
            <span>Mostrar en el catálogo (pieza premium). Si no, queda solo a la venta en la tienda: Productos y caja.</span>
          </label>
          <label className="campo">
            <span>Precio etiqueta *</span>
            <input inputMode="decimal" value={b.precioEtiqueta} onChange={e => set('precioEtiqueta', e.target.value)} placeholder="0" />
          </label>
          <label className="campo">
            <span>Descuento (%) *</span>
            <input
              inputMode="numeric"
              value={b.descuento}
              onChange={e => {
                setDescuentoTocado(true);
                set('descuento', e.target.value);
              }}
              placeholder="0"
            />
          </label>
        </div>
        <p className="muted small">
          Precio emprendedora: <strong>{MXN.format(precioMayoreo({ precioEtiqueta: precio, descuento }))}</strong>
        </p>

        <h3>Variantes y existencias</h3>
        <p className="muted small">Una fila por cada combinación de color de piedra y talla. Deja vacío lo que no aplique.</p>
        <div className="variantes-form">
          <div className="variante-fila encabezado">
            <span>Color / piedra</span>
            <span>Talla</span>
            <span>Existencias *</span>
            <span>Código propio</span>
            <span>Foto</span>
            <span />
          </div>
          {b.variantes.map(v => (
            <div className="variante-fila" key={v.id}>
              <input aria-label="Color o piedra" value={v.color} onChange={e => cambiarVariante(v.id, 'color', e.target.value)} placeholder="Ej. Zirconia roja" />
              <input aria-label="Talla" value={v.talla} onChange={e => cambiarVariante(v.id, 'talla', e.target.value)} placeholder="Ej. 7" />
              <input aria-label="Existencias" inputMode="numeric" value={v.stock} onChange={e => cambiarVariante(v.id, 'stock', e.target.value)} />
              <input aria-label="Código de la variante" value={v.codigo ?? ''} onChange={e => cambiarVariante(v.id, 'codigo', e.target.value)} placeholder="Opcional" autoCapitalize="characters"
                onKeyDown={e => { if (e.key === 'Enter') e.preventDefault(); }} />
              <span className="foto-variante">
                {v.fotoId === FOTO_PROPIA && vistasPropias[v.id] && <img src={vistasPropias[v.id]} alt="" className="foto-variante-mini" />}
                <select aria-label="Foto de la variante" value={v.fotoId ?? ''} onChange={e => cambiarVariante(v.id, 'fotoId', e.target.value || null)}>
                  <option value="">Principal</option>
                  {b.galeria.map((f, i) => (
                    <option key={f.id} value={f.id}>Foto {i + 1}</option>
                  ))}
                  {(v.fotoId === FOTO_PROPIA || vistasPropias[v.id]) && <option value={FOTO_PROPIA}>Foto propia</option>}
                </select>
                <label className="btn mini subir-foto-variante" title="Subir una foto solo para esta variante">
                  Subir
                  <input type="file" accept="image/*" hidden onChange={e => void fotoDeVariante(v.id, e)} />
                </label>
              </span>
              <button
                type="button"
                className="btn mini"
                disabled={b.variantes.length === 1}
                onClick={() => set('variantes', b.variantes.filter(x => x.id !== v.id))}
                aria-label="Quitar variante"
              >
                Quitar
              </button>
            </div>
          ))}
        </div>
        <button
          type="button"
          className="btn"
          onClick={() => set('variantes', [...b.variantes, { id: nuevoIdVariante(), color: '', talla: '', stock: '0', fotoId: null }])}
        >
          + Agregar variante
        </button>

        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <AccionesModal className="pie-form">
          <button type="button" className="btn" onClick={() => onCerrar(false)} disabled={guardando}>
            Cancelar
          </button>
          <button type="submit" className="btn primario" disabled={guardando || procesandoFotos || cargandoFotos}>
            {guardando ? 'Guardando…' : producto ? 'Guardar cambios y cerrar' : 'Agregar al catálogo y cerrar'}
          </button>
        </AccionesModal>
        <p className="muted small">Se registrará en Actividad a nombre de {esCuentaCompartida(perfil) ? 'quien se identifique al guardar' : perfil.nombre}, desde BRILLO.</p>
      </form>
    </div>
  );
}
