// Administración: un código sin alta (Revisión del inventario o Vitrinas).
// "Dar de alta" abre el formulario de producto nuevo con el código puesto;
// "Ligar a producto existente" lo agrega a códigos extra o a una variante;
// "Descartar" pide motivo. Quien resuelve de verdad es `onResolver`.
import { useMemo, useState } from 'react';
import type { PerfilUsuario } from '../sesion/perfil';
import { etiquetaVariante, textoCodigos, type Producto } from '../pagina/producto';
import { ProductoForm } from './ProductoForm';

export type AccionSinAlta =
  | { tipo: 'alta'; productoId: string }
  | { tipo: 'ligar'; productoId: string; varianteId?: string; donde: 'extra' | 'variante' }
  | { tipo: 'descartar'; motivo: string };

const normal = (t: string) => t.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

export function CodigoSinAltaAdmin({ codigo, veces, lugar, por, en, productos, perfil, onResolver }: {
  codigo: string; veces: number; lugar: string; por: string; en: string;
  productos: Producto[]; perfil: PerfilUsuario; onResolver: (a: AccionSinAlta) => Promise<string | null>;
}) {
  const [modo, setModo] = useState<'alta' | 'ligar' | 'descartar' | null>(null);
  const [q, setQ] = useState('');
  const [productoId, setProductoId] = useState('');
  const [varianteId, setVarianteId] = useState('');
  const [donde, setDonde] = useState<'extra' | 'variante'>('extra');
  const [motivo, setMotivo] = useState('');
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const elegido = productos.find(p => p.id === productoId);
  const resultados = useMemo(() => {
    const t = normal(q.trim());
    if (t.length < 2) return [];
    return productos.filter(p => !p.servicio && normal(`${p.nombre} ${textoCodigos(p)}`).includes(t)).slice(0, 8);
  }, [q, productos]);
  const varianteElegida = elegido?.variantes.find(v => v.id === varianteId);
  const hacer = async (a: AccionSinAlta) => {
    setEnviando(true); setError(null);
    const err = await onResolver(a);
    setEnviando(false);
    if (err) setError(err); else setModo(null);
  };
  const cancelar = () => { setModo(null); setError(null); };
  const puedeLigar = !!elegido && (elegido.variantes.length <= 1 || !!varianteId) && (donde === 'extra' || !!varianteId || elegido.variantes.length === 1);

  return (
    <li className="fila-talla fila-sin-alta">
      <div className="fila-talla-datos">
        <strong><code>{codigo}</code> · {veces} {veces === 1 ? 'pieza' : 'piezas'}</strong>
        <span className="small">{lugar}</span>
        <span className="muted small">Lo escaneó {por}{en ? ` · ${new Date(en).toLocaleString('es-MX', { dateStyle: 'medium', timeStyle: 'short' })}` : ''}</span>
      </div>
      {!modo && (
        <div className="fila-talla-acciones">
          <button type="button" className="btn mini primario" onClick={() => setModo('alta')}>Dar de alta</button>
          <button type="button" className="btn mini" onClick={() => setModo('ligar')}>Ligar a producto existente</button>
          <button type="button" className="btn mini" onClick={() => setModo('descartar')}>Descartar</button>
        </div>
      )}
      {modo === 'ligar' && (
        <form className="ligar-sin-alta" onSubmit={e => {
          e.preventDefault();
          if (!elegido || !puedeLigar) return;
          const v = varianteId || (elegido.variantes.length === 1 ? elegido.variantes[0].id : undefined);
          void hacer({ tipo: 'ligar', productoId: elegido.id, ...(v ? { varianteId: v } : {}), donde });
        }}>
          {!elegido ? (
            <>
              <input type="search" value={q} onChange={e => setQ(e.target.value)} placeholder="Busca el producto por nombre o código" aria-label={`Buscar producto para ligar ${codigo}`} data-sin-confirmar autoFocus />
              {resultados.length > 0 && (
                <ul className="resultados-ligar">
                  {resultados.map(p => <li key={p.id}><button type="button" className="btn izq ancho" onClick={() => { setProductoId(p.id); setVarianteId(p.variantes.length === 1 ? p.variantes[0].id : ''); }}><strong>{p.nombre}</strong> <span className="muted small">{p.codigo}</span></button></li>)}
                </ul>
              )}
            </>
          ) : (
            <>
              <span className="small"><strong>{elegido.nombre}</strong> <span className="muted">{elegido.codigo}</span> <button type="button" className="btn mini" onClick={() => { setProductoId(''); setVarianteId(''); }}>Cambiar</button></span>
              {elegido.variantes.length > 1 && (
                <select value={varianteId} onChange={e => setVarianteId(e.target.value)} aria-label="Variante de la pieza">
                  <option value="">¿Qué variante es la pieza?</option>
                  {elegido.variantes.map(v => <option key={v.id} value={v.id}>{etiquetaVariante(v) || 'Única'}{v.codigo ? ` · ${v.codigo}` : ''}</option>)}
                </select>
              )}
              <fieldset className="donde-codigo">
                <legend className="small">¿Dónde va el código?</legend>
                <label className="check"><input type="radio" name={`donde-${codigo}`} checked={donde === 'extra'} onChange={() => setDonde('extra')} /> En códigos extra del producto</label>
                <label className="check"><input type="radio" name={`donde-${codigo}`} checked={donde === 'variante'} onChange={() => setDonde('variante')} disabled={!!varianteElegida?.codigo} /> Como código de la variante{varianteElegida?.codigo ? ` (ya tiene ${varianteElegida.codigo})` : ''}</label>
              </fieldset>
              <button type="submit" className="btn mini primario" disabled={enviando || !puedeLigar}>{enviando ? 'Guardando…' : 'Ligar'}</button>
            </>
          )}
          <button type="button" className="btn mini" onClick={cancelar} disabled={enviando}>Cancelar</button>
        </form>
      )}
      {modo === 'descartar' && (
        <form className="fila-talla-acciones" onSubmit={e => { e.preventDefault(); if (motivo.trim()) void hacer({ tipo: 'descartar', motivo }); }}>
          <input value={motivo} onChange={e => setMotivo(e.target.value)} placeholder="Motivo" aria-label={`Motivo para descartar el código ${codigo}`} data-sin-confirmar autoFocus />
          <button type="submit" className="btn mini primario" disabled={enviando || !motivo.trim()}>Descartar</button>
          <button type="button" className="btn mini" onClick={cancelar} disabled={enviando}>Cancelar</button>
        </form>
      )}
      {modo === 'alta' && (
        <ProductoForm producto={null} catalogo={productos} perfil={perfil} codigoInicial={codigo}
          onCerrar={(guardado, nuevo) => {
            setModo(null);
            if (guardado && nuevo) void hacer({ tipo: 'alta', productoId: nuevo.id });
          }} />
      )}
      {error && <p className="error small" role="alert">{error}</p>}
    </li>
  );
}
