// Historial de ventas → "Editar ticket" (solo Administración). Cambia
// cliente, piezas, formas de pago y comentarios de una venta ya cobrada;
// pide el motivo y deja registro de quién cambió qué. Ver venta/editarVenta.ts.
import { useMemo, useState } from 'react';
import { db } from '../firebase';
import { equipoActual } from '../plataforma';
import type { PerfilUsuario } from '../sesion/perfil';
import { AccionesModal, MarcoModal } from './Modal';
import { useCatalogo } from '../pagina/useCatalogo';
import { buscarPersonas, nombreCompleto, usePersonas } from '../pagina/persona';
import { textoCodigos, type Producto } from '../pagina/producto';
import { calcularTotales, clienteDesdePersona, lineaDeProducto, llevaReferencia, nombreMetodo, PUBLICO_GENERAL, type ClienteVenta, type LineaCarrito, type MetodoPago } from '../venta/carrito';
import { metodosCapturables } from '../pagos/tipos';
import { fechaLocal } from '../caja/turno';
import { carritoDesdeVenta, editarVenta, soloComentarios } from '../venta/editarVenta';
import type { VentaRegistrada } from '../venta/registrarVenta';

const MXN = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' });
const normal = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
interface FilaPago { metodo: MetodoPago; monto: string; referencia: string }

export function EditarTicket({ venta, perfil, onCerrar, onListo }: { venta: VentaRegistrada; perfil: PerfilUsuario; onCerrar: () => void; onListo: (v: VentaRegistrada) => void }) {
  const catalogo = useCatalogo();
  const productos = catalogo.estado === 'listo' ? catalogo.productos : [];
  const personas = usePersonas();
  const bloqueo = soloComentarios(venta);
  const [cliente, setCliente] = useState<ClienteVenta>(venta.cliente);
  const [carrito, setCarrito] = useState<LineaCarrito[]>(() => carritoDesdeVenta(venta, id => productos.find(p => p.id === id)?.descuento));
  const [pagos, setPagos] = useState<FilaPago[]>(venta.pagos.map(p => ({ metodo: p.metodo, monto: p.monto.toFixed(2), referencia: p.referencia ?? '' })));
  const [comentarios, setComentarios] = useState(venta.comentarios ?? '');
  const [motivo, setMotivo] = useState('');
  const [buscaCliente, setBuscaCliente] = useState('');
  const [buscaPieza, setBuscaPieza] = useState('');
  const [variantesDe, setVariantesDe] = useState<Producto | null>(null);
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const totales = useMemo(() => calcularTotales(carrito, cliente), [carrito, cliente]);
  const suma = pagos.reduce((t, p) => t + (Number(p.monto) || 0), 0);
  const diferencia = Math.round((totales.total - suma) * 100) / 100;
  const metodos = [...new Set([...metodosCapturables(), ...venta.pagos.map(p => p.metodo)])].filter(m => m !== 'cambio_fisico' && m !== 'saldo_favor');

  const clientes = personas.estado === 'listo' && buscaCliente.trim().length >= 2 ? buscarPersonas(personas.personas, buscaCliente).slice(0, 6) : [];
  const piezas = useMemo(() => {
    const q = normal(buscaPieza);
    if (q.length < 2) return [];
    return productos.filter(p => normal(`${p.nombre} ${p.nombreNoem} ${textoCodigos(p)}`).includes(q)).slice(0, 8);
  }, [buscaPieza, productos]);

  const cantidad = (clave: string, n: number) => setCarrito(c => c.map(l => (l.clave === clave ? { ...l, cantidad: Math.max(1, l.cantidad + n) } : l)));
  const agregar = (p: Producto, varianteId: string) => {
    const l = { ...lineaDeProducto(p, varianteId), disponible: null };
    setCarrito(c => (c.some(x => x.clave === l.clave) ? c.map(x => (x.clave === l.clave ? { ...x, cantidad: x.cantidad + 1 } : x)) : [...c, l]));
    setBuscaPieza('');
    setVariantesDe(null);
  };

  return (
    <MarcoModal titulo={`Editar ticket ${venta.folio}`} onCerrar={onCerrar} enviando={enviando} clase="modal-amplio"
      onEnviar={async e => {
        e.preventDefault();
        setEnviando(true);
        setError(null);
        const r = await editarVenta(db, venta.folio, {
          cliente, carrito, comentarios, motivo,
          pagos: pagos.map(p => ({ metodo: p.metodo, monto: Number(p.monto) || 0, referencia: p.referencia || null }))
        }, perfil, equipoActual());
        setEnviando(false);
        if (!r.ok) return setError(r.error);
        onListo(r.venta);
      }}>
      {bloqueo ? (
        <p className="nota-apartado">{bloqueo} En este ticket solo se pueden cambiar los comentarios; para lo demás, cancela la venta y cóbrala de nuevo.</p>
      ) : (
        <>
          {venta.fechaDia !== fechaLocal() && <p className="muted small">Este ticket es del {venta.fechaDia}: el corte de caja de ese día ya no cambia; el ajuste queda en el ticket y en la Actividad.</p>}

          <fieldset className="editar-seccion">
            <legend>Cliente</legend>
            <p><strong>{cliente.nombre}</strong> <span className="muted small">{cliente.tipo === 'publico' ? 'Público general' : cliente.sinAlta ? 'Mayoreo sin alta' : cliente.tipo === 'lider' ? 'Líder' : 'Emprendedora'}</span>
              {cliente.tipo !== 'publico' && <button type="button" className="btn mini" onClick={() => setCliente(PUBLICO_GENERAL)}>Cambiar a público general</button>}
            </p>
            <input value={buscaCliente} onChange={e => setBuscaCliente(e.target.value)} placeholder="Cambiar a otra emprendedora o líder (nombre o membresía)" aria-label="Buscar emprendedora o líder" />
            {clientes.length > 0 && (
              <div className="resultados-cliente">
                {clientes.map(p => <button type="button" key={p.id} className="btn mini" onClick={() => { setCliente(clienteDesdePersona(p, nombreCompleto(p))); setBuscaCliente(''); }}>{nombreCompleto(p)}{p.usuario ? ` · ${p.usuario}` : ''}</button>)}
              </div>
            )}
          </fieldset>

          <fieldset className="editar-seccion">
            <legend>Piezas</legend>
            <ul className="lista-editar">
              {carrito.map(l => (
                <li key={l.clave}>
                  <span><strong>{l.nombre}</strong> <span className="muted small">{[l.codigo, l.variante].filter(Boolean).join(' · ')}</span></span>
                  <span className="en-linea">
                    <button type="button" className="btn mini" aria-label="Una menos" onClick={() => cantidad(l.clave, -1)}>−</button>
                    <span className="num">{l.cantidad}</span>
                    <button type="button" className="btn mini" aria-label="Una más" onClick={() => cantidad(l.clave, 1)}>+</button>
                    <button type="button" className="btn mini peligro" onClick={() => setCarrito(c => c.filter(x => x.clave !== l.clave))}>Quitar</button>
                  </span>
                </li>
              ))}
            </ul>
            <input value={buscaPieza} onChange={e => { setBuscaPieza(e.target.value); setVariantesDe(null); }} placeholder="Agregar pieza: nombre, NOEM o código" aria-label="Agregar pieza" />
            {variantesDe ? (
              <div className="resultados-cliente">
                {variantesDe.variantes.map(v => <button type="button" key={v.id} className="btn mini" onClick={() => agregar(variantesDe, v.id)}>{[v.color, v.talla].filter(Boolean).join(' · ') || 'Única'}</button>)}
              </div>
            ) : piezas.length > 0 && (
              <div className="resultados-cliente">
                {piezas.map(p => <button type="button" key={p.id} className="btn mini" onClick={() => (p.variantes.length === 1 ? agregar(p, p.variantes[0].id) : setVariantesDe(p))}>{p.nombre} · {p.codigo}</button>)}
              </div>
            )}
            <p className="total-editar">Total nuevo: <strong>{MXN.format(totales.total)}</strong> <span className="muted small">(antes {MXN.format(venta.totales.total)})</span></p>
          </fieldset>

          <fieldset className="editar-seccion">
            <legend>Forma de pago</legend>
            {pagos.map((p, i) => (
              <div key={i} className="fila-pago-editar">
                <select value={p.metodo} onChange={e => setPagos(ps => ps.map((x, j) => (j === i ? { ...x, metodo: e.target.value } : x)))} aria-label="Forma de pago">
                  {metodos.map(m => <option key={m} value={m}>{nombreMetodo(m)}</option>)}
                </select>
                <input inputMode="decimal" value={p.monto} onChange={e => setPagos(ps => ps.map((x, j) => (j === i ? { ...x, monto: e.target.value } : x)))} aria-label="Monto" />
                {llevaReferencia(p.metodo) && <input value={p.referencia} onChange={e => setPagos(ps => ps.map((x, j) => (j === i ? { ...x, referencia: e.target.value } : x)))} placeholder="Referencia" aria-label="Referencia" />}
                <button type="button" className="btn mini" onClick={() => setPagos(ps => ps.filter((_, j) => j !== i))}>Quitar</button>
              </div>
            ))}
            <span className="en-linea">
              <button type="button" className="btn mini" onClick={() => setPagos(ps => [...ps, { metodo: 'efectivo', monto: diferencia > 0 ? diferencia.toFixed(2) : '', referencia: '' }])}>+ Agregar pago</button>
              {diferencia !== 0 && <span className="error small">{diferencia > 0 ? `Faltan ${MXN.format(diferencia)}` : `Sobran ${MXN.format(-diferencia)}`}</span>}
            </span>
          </fieldset>
        </>
      )}

      <label className="campo"><span>Comentarios del ticket</span>
        <textarea rows={2} value={comentarios} onChange={e => setComentarios(e.target.value)} maxLength={300} />
      </label>
      <label className="campo"><span>¿Por qué se edita? *</span>
        <input value={motivo} onChange={e => setMotivo(e.target.value)} placeholder="Ej. Se cobró con tarjeta, no en efectivo" />
      </label>
      {error && <p className="error" role="alert">{error}</p>}
      <AccionesModal>
        <button type="button" className="btn" onClick={onCerrar} disabled={enviando}>Cancelar</button>
        <button type="submit" className="btn primario" disabled={enviando || !motivo.trim() || (!bloqueo && (diferencia !== 0 || !carrito.length))}>{enviando ? 'Guardando…' : 'Guardar cambios'}</button>
      </AccionesModal>
    </MarcoModal>
  );
}
