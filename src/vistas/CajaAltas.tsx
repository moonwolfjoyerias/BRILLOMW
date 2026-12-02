// Ventanas de la caja: artículo nuevo rápido, cambio de precio (solo en esta
// venta) y elegir talla/medida con el teclado (con "agregar talla" si no está).
import { useEffect, useMemo, useRef, useState } from 'react';
import { db } from '../firebase';
import { equipoActual } from '../plataforma';
import type { PerfilUsuario } from '../sesion/perfil';
import { AccionesModal, MarcoModal } from './Modal';
import { CATEGORIAS, COLORES_ORO, MATERIALES } from '../pagina/opciones';
import { etiquetaVariante, type Material, type Producto } from '../pagina/producto';
import { lineaDeProducto, type LineaCarrito } from '../venta/carrito';
import { agregarTalla, articuloRapidoVacio, crearArticuloRapido, descuentoDe, puedeAltaDesdeCaja, type ArticuloRapido } from '../venta/altaCaja';
import { sonar } from '../caja/sonidos';

const MXN = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' });
const normal = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

/** "+ Artículo nuevo": lo mínimo para venderlo ya; queda solo en tienda. */
export function AltaRapida({ codigo, productos, perfil, onCerrar, onCreado }: {
  codigo?: string; productos: Producto[]; perfil: PerfilUsuario; onCerrar: () => void; onCreado: (l: LineaCarrito) => void;
}) {
  const [a, setA] = useState<ArticuloRapido>(() => articuloRapidoVacio(codigo ?? ''));
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = <K extends keyof ArticuloRapido>(k: K, v: ArticuloRapido[K]) => setA(x => ({ ...x, [k]: v }));
  return (
    <MarcoModal titulo="Artículo nuevo" onCerrar={onCerrar} enviando={enviando} clase="modal-amplio"
      onEnviar={async e => {
        e.preventDefault();
        setEnviando(true); setError(null);
        const r = await crearArticuloRapido(db, a, productos, perfil, equipoActual());
        setEnviando(false);
        if (!r.ok) { sonar('error'); setError(r.error); return; }
        const precio = Number(a.precio);
        onCreado({
          clave: `${r.id}|${r.varianteId}`, productoId: r.id, varianteId: r.varianteId,
          descripcion: [a.nombre.trim(), a.colorOro, a.talla.trim()].filter(Boolean).join(' · '), nombre: a.nombre.trim(),
          categoria: a.categoria, colorOro: a.colorOro, variante: a.talla.trim(), codigo: a.codigo.trim(), material: a.material,
          cantidad: 1, precioEtiqueta: precio, descuentoMayoreo: a.descuento.trim() === '' ? descuentoDe(a.material) : Number(a.descuento),
          esServicio: false, disponible: Number(a.cantidad) || 0
        });
      }}>
      <p className="muted small">Se da de alta con lo mínimo para venderlo. Queda <strong>solo en tienda</strong>: la foto y la descripción se agregan después en Inventario.</p>
      <div className="rejilla-form">
        <label className="campo ancho-2"><span>Nombre público *</span><input value={a.nombre} onChange={e => set('nombre', e.target.value)} placeholder="Ej. Anillo de corazón" autoFocus /></label>
        <label className="campo ancho-2"><span>Nombre NOEM *</span><input value={a.nombreNoem} onChange={e => set('nombreNoem', e.target.value)} placeholder="Ej. AA AM 27 MZ" /></label>
        <label className="campo"><span>Código *</span><input value={a.codigo} onChange={e => set('codigo', e.target.value)} placeholder="Escanéalo o escríbelo" /></label>
        <label className="campo"><span>Precio etiqueta *</span><input inputMode="decimal" value={a.precio} onChange={e => set('precio', e.target.value)} placeholder="0.00" /></label>
        <label className="campo"><span>Material *</span>
          <select value={a.material} onChange={e => set('material', e.target.value as Material)}>
            {MATERIALES.map(m => <option key={m.key} value={m.key}>{m.label}</option>)}
          </select>
        </label>
        <label className="campo"><span>Categoría *</span>
          <select value={a.categoria} onChange={e => set('categoria', e.target.value)}>
            <option value="">Elige…</option>
            {CATEGORIAS.map(c => <option key={c} value={c}>{c}</option>)}
          </select>
        </label>
        <label className="campo"><span>Color de oro</span>
          <select value={a.colorOro} onChange={e => set('colorOro', e.target.value)}>
            <option value="">—</option>
            {COLORES_ORO.map(c => <option key={c} value={c}>{c}</option>)}
          </select>
        </label>
        <label className="campo"><span>Descuento mayoreo %</span><input inputMode="numeric" value={a.descuento} onChange={e => set('descuento', e.target.value)} placeholder={String(descuentoDe(a.material))} /></label>
        <label className="campo"><span>Talla / medida</span><input value={a.talla} onChange={e => set('talla', e.target.value)} placeholder="Opcional" /></label>
        <label className="campo"><span>Piezas que hay *</span><input type="number" min={1} inputMode="numeric" value={a.cantidad} onChange={e => set('cantidad', e.target.value)} /></label>
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      <AccionesModal>
        <button type="button" className="btn" onClick={onCerrar} disabled={enviando}>Cancelar</button>
        <button type="submit" className="btn primario" disabled={enviando}>{enviando ? 'Guardando…' : 'Dar de alta y agregar a la venta'}</button>
      </AccionesModal>
    </MarcoModal>
  );
}

/** Cambiar el precio de una pieza solo en esta venta. */
export function CambiarPrecio({ linea, precioActual, onCerrar, onAplicar, onQuitar }: {
  linea: LineaCarrito; precioActual: number; onCerrar: () => void; onAplicar: (precio: number, motivo: string) => void; onQuitar?: () => void;
}) {
  const [precio, setPrecio] = useState(String(linea.precioCambiado?.precio ?? precioActual));
  const [motivo, setMotivo] = useState(linea.precioCambiado?.motivo ?? '');
  const [error, setError] = useState<string | null>(null);
  return (
    <MarcoModal titulo={`Cambiar precio · ${linea.nombre}`} onCerrar={onCerrar}
      onEnviar={e => {
        e.preventDefault();
        const n = Number(precio.replace(/[$,\s]/g, ''));
        if (!Number.isFinite(n) || n < 0) return setError('Escribe un precio válido (0 o más).');
        if (!motivo.trim()) return setError('Escribe el motivo del cambio.');
        onAplicar(Math.round(n * 100) / 100, motivo.trim());
      }}>
      <p className="muted small">Solo cambia en <strong>esta venta</strong>; el artículo conserva su precio. Le tocaba {MXN.format(linea.precioCambiado?.antes ?? precioActual)} c/u. Queda registrado quién lo cambió.</p>
      <label className="campo"><span>Precio nuevo por pieza</span><input inputMode="decimal" value={precio} onChange={e => setPrecio(e.target.value)} autoFocus /></label>
      <label className="campo"><span>Motivo *</span><input value={motivo} onChange={e => setMotivo(e.target.value)} placeholder="Ej. Precio de remate, error en la etiqueta" /></label>
      {error && <p className="error" role="alert">{error}</p>}
      <AccionesModal>
        {onQuitar && <button type="button" className="btn" onClick={onQuitar}>Regresar al precio normal</button>}
        <button type="button" className="btn" onClick={onCerrar}>Cancelar</button>
        <button type="submit" className="btn primario">Cambiar precio</button>
      </AccionesModal>
    </MarcoModal>
  );
}

/**
 * Elegir talla/medida. Se escribe con el teclado numérico (o el normal) y
 * Enter: elige la que coincide. Si no está, Admin/Encargado con permiso la
 * agrega al inventario y se vende.
 */
export function ElegirTalla({ producto, perfil, sinLimite, onCerrar, onElegir }: {
  producto: Producto; perfil: PerfilUsuario; sinLimite: boolean; onCerrar: () => void; onElegir: (l: LineaCarrito) => void;
}) {
  const [q, setQ] = useState('');
  const [agregando, setAgregando] = useState(false);
  const [piezas, setPiezas] = useState('1');
  const [color, setColor] = useState('');
  const [error, setError] = useState<string | null>(null);
  const entrada = useRef<HTMLInputElement>(null);
  useEffect(() => { entrada.current?.focus(); }, []);
  const disponibles = producto.variantes.filter(v => sinLimite || v.stock > 0);
  const filtradas = useMemo(() => {
    const t = normal(q);
    if (!t) return disponibles;
    const exactas = disponibles.filter(v => normal(v.talla) === t || normal(etiquetaVariante(v)) === t);
    return exactas.length ? exactas : disponibles.filter(v => normal(etiquetaVariante(v)).includes(t));
  }, [q, disponibles]);
  const existe = (t: string) => producto.variantes.some(v => [v.talla, v.color, etiquetaVariante(v)].some(x => normal(x) === normal(t)));
  const puedeAgregar = puedeAltaDesdeCaja(perfil);
  const elegir = (id: string) => onElegir(sinLimite ? { ...lineaDeProducto(producto, id), disponible: null } : lineaDeProducto(producto, id));

  async function agregar() {
    setError(null); setAgregando(true);
    const n = Number(piezas);
    const r = await agregarTalla(db, producto, { talla: q, color, stock: n }, perfil, equipoActual());
    setAgregando(false);
    if (!r.ok) { sonar('error'); setError(r.error); return; }
    const conNueva: Producto = { ...producto, variantes: [...producto.variantes, { id: r.varianteId, color: color.trim(), talla: q.trim(), stock: n, fotoId: null }] };
    onElegir({ ...lineaDeProducto(conNueva, r.varianteId), disponible: n });
  }

  return (
    <MarcoModal titulo={producto.nombre} onCerrar={onCerrar} enviando={agregando}
      onEnviar={e => {
        e.preventDefault();
        if (filtradas.length === 1) elegir(filtradas[0].id);
        else if (!filtradas.length && q.trim()) sonar('error');
      }}>
      <label className="campo"><span>Talla o medida <span className="muted small">(escríbela y presiona Enter)</span></span>
        <input ref={entrada} type="search" inputMode="decimal" value={q} onChange={e => { setQ(e.target.value); setError(null); }} placeholder="Ej. 7" aria-label="Talla o medida"
          onKeyDown={e => {
            if (e.key !== 'Enter') return;
            e.preventDefault();
            if (filtradas.length === 1) elegir(filtradas[0].id);
            else if (!filtradas.length && q.trim()) sonar('error');
          }} />
      </label>
      <div className="variantes-eleccion">
        {filtradas.map(v => (
          <button type="button" key={v.id} className="btn" onClick={() => elegir(v.id)}>
            {etiquetaVariante(v)} {!sinLimite && <span className="muted small">({v.stock})</span>}
          </button>
        ))}
      </div>
      {q.trim() && !existe(q) && (
        puedeAgregar ? (
          <div className="agregar-talla">
            <p className="small">El artículo no tiene la talla <strong>{q.trim()}</strong>. ¿La agregas al inventario?</p>
            <span className="en-linea">
              {producto.variantes.some(v => v.color) && (
                <select value={color} onChange={e => setColor(e.target.value)} aria-label="Color">
                  <option value="">Sin color</option>
                  {[...new Set(producto.variantes.map(v => v.color).filter(Boolean))].map(c => <option key={c} value={c}>{c}</option>)}
                </select>
              )}
              <input type="number" min={1} inputMode="numeric" value={piezas} onChange={e => setPiezas(e.target.value)} aria-label="Piezas de esa talla" style={{ width: '6em' }} />
              <button type="button" className="btn primario" disabled={agregando} onClick={() => void agregar()}>{agregando ? 'Agregando…' : `Agregar talla ${q.trim()} y vender`}</button>
            </span>
          </div>
        ) : <p className="muted small">No tiene la talla {q.trim()}. Para agregarla pide a Administración o a un Encargado con permiso.</p>
      )}
      {error && <p className="error" role="alert">{error}</p>}
    </MarcoModal>
  );
}
