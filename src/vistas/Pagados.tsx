// Pedidos → Apartados | Pagados. "Pagados" es lo que las e/l pagaron por
// transferencia desde su carrito en la página y los apartados ya
// liquidados (src/pedidos/pagados.ts). Misma pantalla que Pedidos →
// Pagados de la página (js/pedidos-pagados-panel.js).
import { useCatalogo } from '../pagina/useCatalogo';
import { precioEtiquetaPieza } from '../apartados/precioEtiqueta';
import { nombreCaja } from '../caja/turno';
import { cajasActivas, useCajas } from '../caja/cajas';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { db } from '../firebase';
import { equipoActual } from '../plataforma';
import type { PerfilUsuario } from '../sesion/perfil';
import { Apartados } from './Apartados';
import { AccionesModal, MarcoModal } from './Modal';
import { leerMonto } from '../caja/turno';
import { useSaldoAFavor } from '../venta/accionesVenta';
import { moverStock } from '../stock/acciones';
import { cargarGaleria, useMiniatura } from '../pagina/fotosProducto';
import { fotoMostrable } from '../pagina/producto';

/** Foto de la pieza (miniatura); al tocarla se ve en grande. */
function FotoPieza({ productoId, alt, onAmpliar }: { productoId: string | null; alt: string; onAmpliar: (f: { src: string; alt: string }) => void }) {
  const ref = productoId ? { id: productoId, galeria: [] } : null;
  const src = fotoMostrable(useMiniatura(ref));
  if (!src) return <span className="foto-pieza sin-foto" />;
  return (
    <button type="button" className="foto-pieza" aria-label={`Ver foto de ${alt}`} onClick={async () => {
      const grande = ref ? (await cargarGaleria(ref).catch(() => []))[0]?.src : '';
      onAmpliar({ src: fotoMostrable(grande || '') || src, alt });
    }}>
      <img src={src} alt={alt} loading="lazy" />
    </button>
  );
}
import {
  ESTADOS_PAGADO, TERMINADOS, avanzarPedido, confirmarBolsitaPedido, revisarBolsita, type PiezaPagada, mandarACaja, esForanea, pasosDisponibles,
  puedeConfirmarPagos, puedeRegistrarPago, rechazarPago, abonoSugerido, cancelarPedido, hayDineroEnPedido, puedeCancelarEquipo, rechazoVencido, usePedidosPagados, vencerPedido,
  type EstadoPagado, type PedidoPagado
} from '../pedidos/pagados';

type Sub = 'apartados' | 'pagados';

/** Pedidos con sus dos pestañas. */
export function Pedidos({ perfil }: { perfil: PerfilUsuario }) {
  const [sub, setSub] = useState<Sub>('apartados');
  const datos = usePedidosPagados(db);
  const pedidos = datos.estado === 'listo' ? datos.pedidos : [];
  const porConfirmar = pedidos.filter(puedeRegistrarPago).length;
  const pestanas: ReactNode = (
    <nav className="pestanas" aria-label="Pedidos">
      <button className={sub === 'apartados' ? 'nav-boton activo' : 'nav-boton'} aria-current={sub === 'apartados' ? 'page' : undefined} onClick={() => setSub('apartados')}>Apartados</button>
      <button className={sub === 'pagados' ? 'nav-boton activo' : 'nav-boton'} aria-current={sub === 'pagados' ? 'page' : undefined} onClick={() => setSub('pagados')}>
        Pagados {porConfirmar > 0 && <span className="num-pestana">{porConfirmar}</span>}
      </button>
    </nav>
  );
  if (sub === 'apartados') return <Apartados perfil={perfil} pestanas={pestanas} />;
  return (
    <section>
      <div className="encabezado-seccion">
        <h1>Pedidos</h1>
        <p className="muted">Lo que las emprendedoras y líderes pagaron por transferencia y los apartados ya liquidados.</p>
      </div>
      {pestanas}
      {datos.estado === 'error' ? <p className="error">No se pudieron cargar los pedidos pagados. Revisa la conexión.</p>
        : datos.estado === 'cargando' ? <p className="muted">Cargando…</p>
        : <Pagados pedidos={pedidos} perfil={perfil} />}
    </section>
  );
}

const FILTROS: Record<string, { texto: string; f: (p: PedidoPagado) => boolean }> = {
  activos: { texto: 'En curso', f: p => !TERMINADOS.includes(p.estado) },
  esperando_bolsita: { texto: 'Esperando bolsita', f: p => p.estado === 'esperando_bolsita' },
  por_confirmar: { texto: 'Por registrar pago', f: puedeRegistrarPago },
  en_caja: { texto: 'En caja (falta ticket)', f: p => p.estado === 'en_caja' },
  por_preparar: { texto: 'Por preparar', f: p => p.estado === 'confirmado' || p.estado === 'empaquetado' },
  en_bolsita: { texto: 'En caja de pagados', f: p => p.estado === 'en_bolsita' },
  enviado: { texto: 'Enviados', f: p => p.estado === 'enviado' },
  entregado: { texto: 'Entregados', f: p => p.estado === 'entregado' },
  todos: { texto: 'Todos', f: () => true }
};

const pesos = (n: number) => `$${Number(n || 0).toLocaleString('es-MX', { maximumFractionDigits: 2 })}`;
const tonoChip = { aviso: 'chip pendiente', error: 'chip agotado', ok: 'chip ok', neutro: 'chip neutro' } as const;

type Modal = { tipo: 'confirmar' | 'rechazar' | 'enviar' | 'cancelar'; p: PedidoPagado } | null;

export function Pagados({ pedidos, perfil }: { pedidos: PedidoPagado[]; perfil: PerfilUsuario }) {
  // Precio etiqueta: el de la pieza o, si no lo trae (pedidos de un apartado liquidado), el del catálogo.
  const catalogo = useCatalogo();
  const etiquetaDe = (x: PiezaPagada) => precioEtiquetaPieza(x, catalogo.estado === 'listo' ? catalogo.productos.find(c => c.id === x.productoId) : null);
  const [filtro, setFiltro] = useState('activos');
  const [busqueda, setBusqueda] = useState('');
  const [modal, setModal] = useState<Modal>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState<string | null>(null);
  const [ampliada, setAmpliada] = useState<{ src: string; alt: string } | null>(null);
  const [sinPieza, setSinPieza] = useState<PiezaPagada | null>(null);
  const vencidosRevisados = useRef(new Set<string>());

  // Rechazados sin otro comprobante al terminar el día: las piezas regresan.
  useEffect(() => {
    for (const p of pedidos) {
      if (!rechazoVencido(p) || vencidosRevisados.current.has(p.id)) continue;
      vencidosRevisados.current.add(p.id);
      // Automático (se venció el plazo): no pide identificarse con la cuenta compartida.
      void vencerPedido(db, p);
    }
  }, [pedidos]);
  useEffect(() => {
    if (!aviso) return;
    const t = setTimeout(() => setAviso(null), 5000);
    return () => clearTimeout(t);
  }, [aviso]);

  const lista = useMemo(() => {
    const q = busqueda.trim().toLowerCase();
    return pedidos.filter(FILTROS[filtro].f).filter(p => !q || [p.personaNombre, p.usuario, p.id, ...p.piezas.map(x => x.producto)].join(' ').toLowerCase().includes(q));
  }, [pedidos, filtro, busqueda]);
  const cuenta = (f: (p: PedidoPagado) => boolean) => pedidos.filter(f).length;
  const resumen: [string, number, string][] = [
    ['Esperando bolsita', cuenta(p => p.estado === 'esperando_bolsita'), 'esperando_bolsita'],
    ['Por registrar pago', cuenta(puedeRegistrarPago), 'por_confirmar'],
    ['En caja (falta ticket)', cuenta(p => p.estado === 'en_caja'), 'en_caja'],
    ['Por preparar', cuenta(p => p.estado === 'confirmado' || p.estado === 'empaquetado'), 'por_preparar'],
    ['En caja de pagados', cuenta(p => p.estado === 'en_bolsita'), 'en_bolsita'],
    ['Enviados', cuenta(p => p.estado === 'enviado'), 'enviado']
  ];

  const confirmarBolsita = async (p: PedidoPagado) => {
    setOcupado(p.id);
    const err = await confirmarBolsitaPedido(db, p, perfil);
    setOcupado(null);
    setAviso(err ?? 'Piezas confirmadas en bolsita. A ella le aparece el monto para pagar.');
  };

  const revisarPieza = async (p: PedidoPagado, x: PiezaPagada, decision: 'ok' | 'no') => {
    setOcupado(p.id);
    const r = await revisarBolsita(db, p, x.id, decision, perfil);
    setOcupado(null);
    if (r.error) { setAviso(r.error); return; }
    setAviso(r.terminado ? (r.estado === 'cancelado' ? 'Ninguna pieza estaba disponible: el pedido se canceló y se le avisó.' : 'Pedido revisado: a ella le aparece el monto para pagar.') : null);
    // Solo Administración decide qué pasa con la existencia de la pieza que no estaba.
    if (decision === 'no' && perfil.rol === 'admin' && x.productoId && x.varianteId) setSinPieza(x);
  };

  const avanzar = async (p: PedidoPagado, estado: EstadoPagado) => {
    if (estado === 'enviado') { setModal({ tipo: 'enviar', p }); return; }
    setOcupado(p.id);
    const err = await avanzarPedido(db, p, estado, perfil);
    setOcupado(null);
    setAviso(err ?? (estado === 'en_bolsita' ? 'Listo: en su bolsita, en la caja de pagados. Se le avisó.' : estado === 'entregado' ? 'Pedido entregado.' : 'Listo.'));
  };

  return (
    <div className="pagados">
      {ampliada && (
        <div className="modal-fondo" onClick={() => setAmpliada(null)}>
          <div className="foto-ampliada" role="dialog" aria-modal="true" aria-label={ampliada.alt}>
            <img src={ampliada.src} alt={ampliada.alt} />
            <button className="btn" onClick={() => setAmpliada(null)}>Cerrar</button>
          </div>
        </div>
      )}
      {sinPieza && (
        <MarcoModal titulo="¿Qué hacemos con su existencia?" onCerrar={() => setSinPieza(null)}>
          <p><strong>{sinPieza.producto}</strong>{sinPieza.codigo ? ` (${sinPieza.codigo})` : ''} no se encontró al preparar el pedido.</p>
          <p className="muted small">Si de verdad ya no hay, déjala en 0 para que nadie más la aparte. Si sí existe pero no la tenían a la mano, deja la existencia como está.</p>
          <AccionesModal className="acciones-modal">
            <button className="btn" onClick={() => setSinPieza(null)}>Dejar la existencia como está</button>
            <button className="btn primario" onClick={async () => {
              const x = sinPieza;
              setSinPieza(null);
              const err = await moverStock(db, { productoId: x.productoId!, varianteId: x.varianteId!, tipo: 'ajuste', cambio: { fijar: 0 }, motivo: 'Conteo físico', nota: 'No se encontró al preparar un pedido pagado' }, perfil, equipoActual());
              setAviso(err && err !== 'La existencia no cambia.' ? err : 'Listo: la existencia quedó en 0.');
            }}>Dejar en 0</button>
          </AccionesModal>
        </MarcoModal>
      )}
      {aviso && <p className="aviso-ok" role="status">{aviso}</p>}
      <div className="pagados-resumen">
        {resumen.map(([t, n, f]) => (
          <button key={f} type="button" className={filtro === f ? 'tarjeta-dato activo' : 'tarjeta-dato'} onClick={() => setFiltro(filtro === f ? 'activos' : f)}>
            <span className="muted">{t}</span>
            <strong>{n}</strong>
          </button>
        ))}
      </div>
      <div className="filtros-pagados">
        <input type="search" placeholder="Buscar por nombre, pieza o folio…" value={busqueda} onChange={e => setBusqueda(e.target.value)} aria-label="Buscar pedidos pagados" />
        <select value={filtro} onChange={e => setFiltro(e.target.value)} aria-label="Filtrar">
          {Object.entries(FILTROS).map(([k, v]) => <option key={k} value={k}>{v.texto}</option>)}
        </select>
      </div>
      {!lista.length && <p className="muted">No hay pedidos pagados con este filtro.</p>}
      <div className="lista-pagados">
        {lista.map(p => {
          const info = ESTADOS_PAGADO[p.estado] ?? { texto: p.estado, tono: 'neutro' as const };
          return (
            <article key={p.id} className="tarjeta-caja tarjeta-pagado">
              <div className="fila-titulo">
                <div>
                  <strong>{p.personaNombre}</strong>
                  <div className="small muted">{[p.usuario, p.telefono, new Date(p.creadoEn).toLocaleString('es-MX', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })].filter(Boolean).join(' · ')}</div>
                </div>
                <span className={tonoChip[info.tono]}>{info.texto}</span>
              </div>
              <div className="etiquetas">
                <span className="chip neutro">{esForanea(p) ? 'Foránea · envío' : 'Recoge en tienda'}</span>
                <span className="chip neutro">{p.origen === 'apartado' ? 'De su apartado' : 'Pagó su carrito'}</span>
                {p.venta && <span className="chip neutro">Ticket {p.venta.folio}</span>}
              </div>
              <ul className="piezas-pagado">
                {p.piezas.map(x => (
                  <li key={x.id} className="pieza-pagada">
                    <FotoPieza productoId={x.productoId} alt={x.producto} onAmpliar={setAmpliada} />
                    <span className="pieza-pagada-texto">
                      <strong>{x.producto}{x.variante && x.variante !== 'Única' ? ` · ${x.variante}` : ''}</strong>
                      {(x.codigo || x.colorOro) && <span className="small muted">{[x.codigo, x.colorOro].filter(Boolean).join(' · ')}</span>}
                      {p.estado === 'esperando_bolsita' && (x.bolsita
                        ? <span className={x.bolsita.estado === 'ok' ? 'chip ok' : 'chip agotado'}>{x.bolsita.estado === 'ok' ? 'En bolsita' : 'No la tenemos'}</span>
                        : <span className="botones-pieza">
                            <button className="btn mini primario" disabled={ocupado === p.id} onClick={() => void revisarPieza(p, x, 'ok')}>En bolsita</button>
                            <button className="btn mini peligro" disabled={ocupado === p.id} onClick={() => void revisarPieza(p, x, 'no')}>No la tenemos</button>
                          </span>)}
                    </span>
                    <span className="pieza-pagada-precio" title="Precio etiqueta">{pesos(etiquetaDe(x))}<span className="small muted">etiqueta</span></span>
                  </li>
                ))}
                {(p.piezasQuitadas ?? []).map(x => (
                  <li key={`q-${x.id}`} className="pieza-pagada quitada">
                    <FotoPieza productoId={x.productoId} alt={x.producto} onAmpliar={setAmpliada} />
                    <span className="pieza-pagada-texto"><s>{x.producto}</s><span className="small muted">No estaba disponible · se quitó del pedido</span></span>
                    <span />
                  </li>
                ))}
                {(() => {
                  const etiqueta = p.piezas.reduce((s, x) => s + etiquetaDe(x), 0);
                  const desc = Math.round((etiqueta - Number(p.subtotal ?? 0)) * 100) / 100;
                  // Al equipo se le muestra el precio etiqueta (sin la línea del descuento); el total sigue siendo lo que paga.
                  return desc > 0 ? <li className="subtotal-pagado"><span>Precio etiqueta</span><span>{pesos(etiqueta)}</span></li> : null;
                })()}
                {Number(p.envio) > 0 && <li className="subtotal-pagado"><span>Envío</span><span>{pesos(p.envio)}</span></li>}
                {p.envioPorConfirmar && <li className="subtotal-pagado"><span>Envío</span><span>Sin costo configurado</span></li>}
                <li className="total-pagado"><span>Total a pagar</span><strong>{pesos(p.total)}</strong></li>
              </ul>
              {p.comprobante?.referencia && <p className="small muted">Referencia: <strong>{p.comprobante.referencia}</strong></p>}
              {Number(p.comprobante?.saldoSolicitado) > 0 && <p className="small"><strong>Usa {pesos(Math.min(p.total, Number(p.comprobante?.saldoSolicitado)))} de su saldo a favor</strong></p>}
              {p.estado === 'rechazado' && <p className="small muted">Rechazado: {p.rechazo?.motivo}. Puede mandar otro comprobante hoy; si no, las piezas regresan al catálogo.</p>}
              {p.estado === 'cancelado' && p.cancelacion && <p className="small muted">Cancelado por {p.cancelacion.por}: {p.cancelacion.motivo}{Number(p.cancelacion.abono) > 0 ? ` · ${pesos(Number(p.cancelacion.abono))} a saldo a favor` : ''}</p>}
              {p.envioInfo && <p className="small">Guía {p.envioInfo.paqueteria} <strong>{p.envioInfo.guia}</strong></p>}
              {p.estado === 'esperando_bolsita' && <p className="small muted">Confirma cada pieza en su bolsita, o márcala "No la tenemos" (sale del pedido y se ajusta el total). Al revisar todas, a ella le aparece el monto para pagar.</p>}
              {p.estado === 'pago_disponible' && <p className="small muted">Esperando su comprobante por WhatsApp (444 810 0805).</p>}
              {p.estado === 'en_caja' && <p className="small"><strong>En {nombreCaja(p.enCaja?.caja ?? '')}:</strong> el cajero termina la venta y el ticket. Llévale las piezas.</p>}
              <div className="acciones-pagado">
                {p.estado === 'esperando_bolsita' && (
                  p.piezas.filter(x => !x.bolsita).length > 1 && <button className="btn" disabled={ocupado === p.id} onClick={() => void confirmarBolsita(p)}>Confirmar las {p.piezas.filter(x => !x.bolsita).length} que faltan</button>
                )}
                {puedeRegistrarPago(p) && puedeConfirmarPagos(perfil) && (
                  <button className="btn primario" onClick={() => setModal({ tipo: 'confirmar', p })}>Registrar pago y mandar a caja</button>
                )}
                {p.estado === 'por_confirmar' && <button className="btn peligro" onClick={() => setModal({ tipo: 'rechazar', p })}>Rechazar comprobante</button>}
                {pasosDisponibles(p).map(paso => (
                  <button key={paso.estado} className={paso.estado === 'entregado' ? 'btn' : 'btn primario'} disabled={ocupado === p.id} onClick={() => void avanzar(p, paso.estado)}>{paso.boton}</button>
                ))}
                {puedeCancelarEquipo(p) && <button className="btn peligro" disabled={ocupado === p.id} onClick={() => setModal({ tipo: 'cancelar', p })}>Cancelar pedido</button>}
              </div>
            </article>
          );
        })}
      </div>

      {modal?.tipo === 'confirmar' && <ConfirmarPago p={modal.p} perfil={perfil} onCerrar={() => setModal(null)} onListo={t => { setModal(null); setAviso(t); }} />}
      {modal?.tipo === 'rechazar' && <RechazarPago p={modal.p} perfil={perfil} onCerrar={() => setModal(null)} onListo={t => { setModal(null); setAviso(t); }} />}
      {modal?.tipo === 'cancelar' && <CancelarPedido p={modal.p} perfil={perfil} onCerrar={() => setModal(null)} onListo={t => { setModal(null); setAviso(t); }} />}
      {modal?.tipo === 'enviar' && <MarcarEnviado p={modal.p} perfil={perfil} onCerrar={() => setModal(null)} onListo={t => { setModal(null); setAviso(t); }} />}
    </div>
  );
}

function ConfirmarPago({ p, perfil, onCerrar, onListo }: { p: PedidoPagado; perfil: PerfilUsuario; onCerrar: () => void; onListo: (t: string) => void }) {
  const cajas = useCajas();
  const saldo = useSaldoAFavor(db, p.personaId);
  // Si ya había pedido usar su saldo a favor (desde la página), se propone ese monto.
  const pedido = Math.min(p.total, Number(p.comprobante?.saldoSolicitado) || 0);
  const [usaSaldo, setUsaSaldo] = useState(pedido > 0);
  const [cuanto, setCuanto] = useState(pedido > 0 ? String(pedido) : '');
  const maxSaldo = Math.max(0, Math.min(saldo ?? 0, p.total));
  const conSaldo = usaSaldo ? leerMonto(cuanto) : 0;
  const saldoValido = conSaldo != null && conSaldo >= 0 && conSaldo <= maxSaldo + 0.001;
  const porTransferir = Math.round((p.total - (saldoValido ? conSaldo! : 0)) * 100) / 100;
  const [ref, setRef] = useState(p.comprobante?.referencia ?? '');
  const [monto, setMonto] = useState<string | null>(null);
  const montoTexto = monto ?? String(porTransferir);
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const recibido = porTransferir > 0 ? leerMonto(montoTexto) : 0;
  const deMas = recibido != null ? Math.round((recibido - porTransferir) * 100) / 100 : 0;
  const enviar = async (caja: string) => {
    if (usaSaldo && !saldoValido) { setError(`Escribe cuánto saldo usa: de 0 a ${pesos(maxSaldo)}.`); return; }
    if (recibido == null) { setError('Escribe el monto que depositó, como 1250 o 1,250.50.'); return; }
    setEnviando(true);
    const err = await mandarACaja(db, p, caja, ref, perfil, equipoActual(), new Date(), recibido, usaSaldo ? conSaldo! : 0);
    setEnviando(false);
    if (err) { setError(err); return; }
    onListo(`Pago registrado y mandado a ${nombreCaja(caja)}: ahí el cajero genera el ticket. Llévale las piezas. Se le avisó a ${p.personaNombre}.`);
  };
  return (
    <MarcoModal titulo={`Registrar pago de ${p.personaNombre} y mandarlo a caja`} onCerrar={onCerrar} enviando={enviando}>
      <p>Total: <strong>{pesos(p.total)}</strong>{Number(p.envio) > 0 ? ` (incluye envío ${pesos(p.envio)})` : ''} · {p.piezas.length} pieza{p.piezas.length === 1 ? '' : 's'}</p>
      <p className="small muted">Revisa el comprobante que mandó por WhatsApp (444 810 0805) y que el dinero ya esté en la cuenta.</p>
      <fieldset className="campo-saldo">
        <legend>¿Usa saldo a favor?</legend>
        <p className="small">Su saldo a favor: <strong>{saldo == null ? 'cargando…' : pesos(saldo)}</strong></p>
        <label className="check">
          <input type="checkbox" checked={usaSaldo} disabled={!saldo} onChange={e => { setUsaSaldo(e.target.checked); setMonto(null); if (e.target.checked && !cuanto) setCuanto(String(maxSaldo)); }} />
          Sí, usar saldo a favor
        </label>
        {usaSaldo && (
          <label className="campo">Cuánto usar (de 0 a {pesos(maxSaldo)})
            <input inputMode="decimal" value={cuanto} onChange={e => { setCuanto(e.target.value); setMonto(null); }} aria-label="Cuánto saldo a favor usar" aria-invalid={!saldoValido} />
          </label>
        )}
        {usaSaldo && !saldoValido && <p className="error small">Debe ser de 0 a {pesos(maxSaldo)}.</p>}
        {usaSaldo && saldoValido && conSaldo! > 0 && <p className="nota-apartado small">Usa <strong>{pesos(conSaldo!)}</strong> de su saldo a favor (se descuenta cuando el cajero termine el ticket). {porTransferir > 0 ? <>Por transferencia: <strong>{pesos(porTransferir)}</strong>.</> : 'Su saldo cubre todo: no hay transferencia.'}</p>}
      </fieldset>
      {porTransferir > 0 && (
        <>
          <label className="campo">Referencia de la transferencia (obligatoria)
            <input value={ref} onChange={e => setRef(e.target.value)} maxLength={60} placeholder="Referencia o clave de rastreo" />
          </label>
          <label className="campo">Monto que depositó
            <input inputMode="decimal" value={montoTexto} onChange={e => setMonto(e.target.value)} aria-label="Monto que depositó" />
          </label>
          {deMas > 0 && <p className="nota-apartado small">Depositó <strong>{pesos(deMas)}</strong> de más: se guardan como su <strong>saldo a favor</strong>.</p>}
          {deMas < 0 && <p className="error small">Depositó menos de lo que faltaba (faltan {pesos(-deMas)}). No se puede mandar a caja así.</p>}
        </>
      )}
      <p className="small muted">Al mandarlo a una caja, el cajero termina la venta y el ticket (ahí puede corregir la referencia). Solo ahí se registra la compra y se descuenta el saldo, una vez.</p>
      {error && <p className="error">{error}</p>}
      <AccionesModal className="acciones-modal">
        <button className="btn" onClick={onCerrar} disabled={enviando}>Cancelar</button>
        {cajasActivas(cajas).map(c => (
          <button key={c.id} className="btn primario" onClick={() => void enviar(c.id)} disabled={enviando || deMas < 0 || (usaSaldo && !saldoValido)}>{enviando ? 'Mandando…' : `Mandar a ${c.nombre}`}</button>
        ))}
      </AccionesModal>
    </MarcoModal>
  );
}

function RechazarPago({ p, perfil, onCerrar, onListo }: { p: PedidoPagado; perfil: PerfilUsuario; onCerrar: () => void; onListo: (t: string) => void }) {
  const [motivo, setMotivo] = useState('');
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const enviar = async () => {
    setEnviando(true);
    const err = await rechazarPago(db, p, motivo, perfil);
    setEnviando(false);
    if (err) { setError(err); return; }
    onListo('Comprobante rechazado. Se le avisó.');
  };
  return (
    <MarcoModal titulo="Rechazar comprobante" onCerrar={onCerrar} enviando={enviando}>
      <p>{p.personaNombre} podrá subir otro hoy antes de las 11:59 p.m.; si no, sus piezas regresan al catálogo.</p>
      <label className="campo">Motivo (se lo decimos a ella)
        <input value={motivo} onChange={e => setMotivo(e.target.value)} maxLength={200} placeholder="Ej. No se ve el monto / no ha llegado la transferencia" />
      </label>
      {error && <p className="error">{error}</p>}
      <AccionesModal className="acciones-modal">
        <button className="btn" onClick={onCerrar} disabled={enviando}>Cancelar</button>
        <button className="btn peligro" onClick={() => void enviar()} disabled={enviando}>Rechazar</button>
      </AccionesModal>
    </MarcoModal>
  );
}

function MarcarEnviado({ p, perfil, onCerrar, onListo }: { p: PedidoPagado; perfil: PerfilUsuario; onCerrar: () => void; onListo: (t: string) => void }) {
  const [paqueteria, setPaqueteria] = useState('Estafeta');
  const [guia, setGuia] = useState('');
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const enviar = async () => {
    setEnviando(true);
    const err = await avanzarPedido(db, p, 'enviado', perfil, { paqueteria, guia });
    setEnviando(false);
    if (err) { setError(err); return; }
    onListo('Enviado. Se le mandó la guía.');
  };
  return (
    <MarcoModal titulo="Marcar enviado" onCerrar={onCerrar} enviando={enviando}>
      <label className="campo">Paquetería
        <select value={paqueteria} onChange={e => setPaqueteria(e.target.value)}><option>Estafeta</option><option>FedEx</option><option>Otra</option></select>
      </label>
      <label className="campo">Número de guía
        <input value={guia} onChange={e => setGuia(e.target.value)} maxLength={60} autoComplete="off" />
      </label>
      {error && <p className="error">{error}</p>}
      <AccionesModal className="acciones-modal">
        <button className="btn" onClick={onCerrar} disabled={enviando}>Cancelar</button>
        <button className="btn primario" onClick={() => void enviar()} disabled={enviando}>Marcar enviado</button>
      </AccionesModal>
    </MarcoModal>
  );
}

export function CancelarPedido({ p, perfil, onCerrar, onListo }: { p: PedidoPagado; perfil: PerfilUsuario; onCerrar: () => void; onListo: (t: string) => void }) {
  const [motivo, setMotivo] = useState('');
  const dinero = hayDineroEnPedido(p);
  const [abono, setAbono] = useState(() => String(abonoSugerido(p)));
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const piezas = p.piezas.filter(x => x.bolsita?.estado !== 'no').length;
  const enviar = async () => {
    setEnviando(true);
    const monto = dinero ? Number(abono || 0) : 0;
    const err = await cancelarPedido(db, p, motivo, monto, perfil, equipoActual());
    setEnviando(false);
    if (err) { setError(err); return; }
    onListo(`Pedido de ${p.personaNombre} cancelado. ${piezas} pieza${piezas === 1 ? ' regresó' : 's regresaron'} al catálogo${monto > 0 ? ` y ${pesos(monto)} quedaron como su saldo a favor` : ''}. Se le avisó.`);
  };
  return (
    <MarcoModal titulo={`Cancelar pedido de ${p.personaNombre}`} onCerrar={onCerrar} enviando={enviando}>
      <p>{piezas} pieza{piezas === 1 ? '' : 's'} regresa{piezas === 1 ? '' : 'n'} al catálogo. Total del pedido: <strong>{pesos(p.total)}</strong>.</p>
      <label className="campo">Motivo (se lo decimos a ella y queda en la bitácora)
        <input value={motivo} onChange={e => setMotivo(e.target.value)} maxLength={200} placeholder="Ej. Ella pidió cancelarlo / pieza dañada" />
      </label>
      {dinero && (
        <>
          <label className="campo">Lo que ya pagó: se le abona como saldo a favor
            <input type="number" inputMode="decimal" min={0} max={p.total} step="0.01" value={abono} onChange={e => setAbono(e.target.value)} />
          </label>
          <p className="small muted">
            {p.estado === 'en_caja'
              ? 'Su transferencia ya se confirmó: este es el monto que llegó.'
              : 'Su comprobante todavía no se confirma: revisa que la transferencia sí llegó. Si no llegó, pon 0.'}
            {Number(p.comprobante?.saldoSolicitado) > 0 && ' Lo que pidió pagar con su saldo a favor no se le había descontado: no se suma aquí.'}
          </p>
        </>
      )}
      {error && <p className="error" role="alert">{error}</p>}
      <AccionesModal className="acciones-modal">
        <button className="btn" onClick={onCerrar} disabled={enviando}>Regresar</button>
        <button className="btn peligro" onClick={() => void enviar()} disabled={enviando || motivo.trim().length < 3}>{enviando ? 'Cancelando…' : 'Cancelar pedido'}</button>
      </AccionesModal>
    </MarcoModal>
  );
}
