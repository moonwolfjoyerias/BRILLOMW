// Historial de ventas → "Editar ticket" (solo Administración). Cambia
// cliente, piezas, cambio físico, formas de pago y comentarios de una venta ya cobrada;
// pide el motivo y deja registro de quién cambió qué. Ver venta/editarVenta.ts.
import { useMemo, useState } from 'react';
import { db } from '../firebase';
import { equipoActual } from '../plataforma';
import { puedeEditarNomina, type PerfilUsuario } from '../sesion/perfil';
import { AccionesModal, MarcoModal } from './Modal';
import { ModalComisionVenta, ResumenComisionVenta } from './ComisionVenta';
import { useCatalogo } from '../pagina/useCatalogo';
import { buscarPersonas, nombreCompleto, usePersonas } from '../pagina/persona';
import { textoCodigos, type Producto } from '../pagina/producto';
import { calcularTotales, clienteDesdePersona, lineaDeProducto, llevaReferencia, nombreMetodo, PUBLICO_GENERAL, type ClienteVenta, type LineaCarrito, type MetodoPago } from '../venta/carrito';
import { metodosCapturables } from '../pagos/tipos';
import { carritoDesdeVenta, diferenciaEfectivo, editarVenta, promosEdicion, soloComentarios } from '../venta/editarVenta';
import { piezasRegresables, piezasYaRegresadas, valorCambio, type CambioEnVenta } from '../venta/cambios';
import type { VentaRegistrada } from '../venta/registrarVenta';

const MXN = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' });
const normal = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
export const TEXTO_CORTE_EDICION =
  'La diferencia se descuenta o se suma sola en el corte del día de hoy (efectivo, tarjeta o transferencia). Si le regresas dinero a la clienta, NO registres una Salida de caja: ya se descuenta aquí.';
export const textoDescuentoEfectivo = (monto: number) => `Se descontarán ${MXN.format(monto)} del efectivo esperado en caja de hoy.`;
interface FilaPago { metodo: MetodoPago; monto: string; referencia: string; tarjetaRegalo?: string }

export function EditarTicket({ venta, perfil, onCerrar, onListo, onComision }: {
  venta: VentaRegistrada; perfil: PerfilUsuario; onCerrar: () => void; onListo: (v: VentaRegistrada) => void;
  /** Se asignó la comisión desde aquí (la venta ya trae comisionesVenta). */
  onComision?: (v: VentaRegistrada) => void;
}) {
  const catalogo = useCatalogo();
  const productos = catalogo.estado === 'listo' ? catalogo.productos : [];
  const personas = usePersonas();
  const bloqueo = soloComentarios(venta);
  const [cliente, setCliente] = useState<ClienteVenta>(venta.cliente);
  const [carrito, setCarrito] = useState<LineaCarrito[]>(() => carritoDesdeVenta(venta, id => productos.find(p => p.id === id)?.descuento));
  const [cambioFisico, setCambioFisico] = useState<CambioEnVenta | null>(venta.cambioFisico ?? null);
  const [pagos, setPagos] = useState<FilaPago[]>(venta.pagos.map(p => ({ metodo: p.metodo, monto: p.monto.toFixed(2), referencia: p.referencia ?? '', tarjetaRegalo: p.tarjetaRegalo })));
  const [comentarios, setComentarios] = useState(venta.comentarios ?? '');
  const [motivo, setMotivo] = useState('');
  const [buscaCliente, setBuscaCliente] = useState('');
  const [buscaPieza, setBuscaPieza] = useState('');
  const [variantesDe, setVariantesDe] = useState<Producto | null>(null);
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [comisiones, setComisiones] = useState(venta.comisionesVenta ?? []);
  const [asignarComision, setAsignarComision] = useState(false);

  // Las piezas que se quedan conservan su descuento de promoción.
  const totales = useMemo(() => {
    const promos = promosEdicion(venta, carrito);
    return calcularTotales(carrito, cliente, promos.total > 0 ? promos : undefined);
  }, [venta, carrito, cliente]);
  const excedente = Number(venta.excedenteASaldo) || 0;
  const suma = pagos.reduce((t, p) => t + (Number(p.monto) || 0), 0);
  const diferencia = Math.round((totales.total + excedente - suma) * 100) / 100;
  // Lo que cambia el efectivo esperado en la caja de hoy (negativo = se descuenta).
  const cambioEfectivo = bloqueo ? 0 : diferenciaEfectivo(venta.pagos, pagos.map(p => ({ metodo: p.metodo, monto: Number(p.monto) || 0 })));
  const metodos = [...new Set([...metodosCapturables(), ...venta.pagos.map(p => p.metodo), ...(cliente.tipo !== 'publico' ? ['saldo_favor'] : [])])]
    .filter(m => m !== 'cambio_fisico' && (m !== 'saldo_favor' || cliente.tipo !== 'publico'));
  const diferenciaGarantia = (clave: string, texto: string) => setCarrito(c => c.map(l => (
    l.clave === clave && l.garantia ? { ...l, garantia: { ...l.garantia, diferencia: Math.max(0, Math.round((Number(texto) || 0) * 100) / 100) } } : l
  )));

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
  const quitarPiezaCambio = (clave: string) => {
    if (!cambioFisico) return;
    const piezas = cambioFisico.piezas.filter(p => p.clave !== clave);
    const valor = valorCambio(piezas);
    const usado = Math.min(cambioFisico.usado, valor);
    const regresadas = piezasYaRegresadas(cambioFisico).filter(p => p.clave !== clave).map(p => p.clave);
    const regresables = piezasRegresables(piezas);
    const regresado = regresadas.length === regresables.length && regresadas.length > 0
      ? cambioFisico.regresado ?? { por: perfil.nombre, en: new Date().toISOString() }
      : null;
    setCambioFisico({ ...cambioFisico, piezas, valor, usado, aSaldo: Math.round((valor - usado) * 100) / 100, regresadas, regresado });
    setPagos(actuales => {
      const sinCambio = actuales.filter(p => p.metodo !== 'cambio_fisico');
      return usado > 0 ? [{ metodo: 'cambio_fisico', monto: usado.toFixed(2), referencia: '' }, ...sinCambio] : sinCambio;
    });
  };

  return (
    <>
    <MarcoModal titulo={`Editar ticket ${venta.folio}`} onCerrar={onCerrar} enviando={enviando} clase="modal-amplio"
      onEnviar={async e => {
        e.preventDefault();
        setEnviando(true);
        setError(null);
        const r = await editarVenta(db, venta.folio, {
          cliente, carrito, comentarios, motivo, cambioFisico,
          pagos: pagos.map(p => ({ metodo: p.metodo, monto: Number(p.monto) || 0, referencia: p.referencia || null, ...(p.tarjetaRegalo ? { tarjetaRegalo: p.tarjetaRegalo } : {}) }))
        }, perfil, equipoActual());
        setEnviando(false);
        if (!r.ok) return setError(r.error);
        onListo(r.venta);
      }}>
      {!bloqueo && (comisiones.length > 0 || puedeEditarNomina(perfil)) && (
        <fieldset className="editar-seccion">
          <legend>Comisión</legend>
          {comisiones.length > 0 ? (
            <>
              <ResumenComisionVenta comisiones={comisiones} />
              <p className="muted small">Con comisión asignada, el ticket ya no se puede corregir: para cambiar piezas o pagos hay que cancelarlo.</p>
            </>
          ) : (
            <>
              <p className="muted small">Este ticket no tiene comisión. Se calcula con el ticket guardado ({MXN.format(venta.totales.total)}) y va a la nómina de la semana de la venta. Si también vas a corregir piezas o pagos, guarda esos cambios primero: con comisión ya no se puede editar.</p>
              <button type="button" className="btn ancho" onClick={() => setAsignarComision(true)} disabled={enviando}>Asignar comisión</button>
            </>
          )}
        </fieldset>
      )}
      {bloqueo ? (
        <p className="nota-apartado">{bloqueo} En este ticket solo se pueden cambiar los comentarios.</p>
      ) : (
        <>
          <p className="muted small">{TEXTO_CORTE_EDICION}</p>
          {(venta.saldoAFavor || venta.pagos.some(p => p.metodo === 'saldo_favor')) && (
            <p className="nota-apartado small">Este ticket usó o guardó saldo a favor. Si cambias el pago con saldo (o el cambio físico), su saldo se ajusta solo, con un movimiento "Ajuste por edición del ticket {venta.folio}".</p>
          )}
          {venta.lineas.some(l => l.descuentoPromocion) && <p className="muted small">Tiene promociones: cada pieza que se queda conserva su descuento de promoción; las que agregues van sin promoción.</p>}
          {excedente > 0 && <p className="muted small">Pagó {MXN.format(excedente)} de más que se guardaron a su saldo: los pagos deben sumar el total más eso.</p>}

          <fieldset className="editar-seccion">
            <legend>Cliente</legend>
            <p className="muted small">{cambioFisico
              ? '¿El ticket quedó a nombre de otra persona? Elige a la emprendedora o líder correcta: se conservarán las piezas del cambio físico.'
              : '¿El ticket quedó a nombre de otra persona? Cámbialo aquí: busca a la emprendedora o líder, o pásalo a público general. Los precios se recalculan con su descuento.'}</p>
            <p><strong>{cliente.nombre}</strong> <span className="muted small">{cliente.tipo === 'publico' ? 'Público general' : cliente.sinAlta ? 'Mayoreo sin alta' : cliente.tipo === 'lider' ? 'Líder' : 'Emprendedora'}</span>
              {cliente.tipo !== 'publico' && !cambioFisico && <button type="button" className="btn mini" onClick={() => setCliente(PUBLICO_GENERAL)}>Cambiar a público general</button>}
            </p>
            <input value={buscaCliente} onChange={e => setBuscaCliente(e.target.value)} placeholder="Cambiar cliente: escribe el nombre o la membresía (MW0001)" aria-label="Buscar emprendedora o líder" />
            {clientes.length > 0 && (
              <div className="resultados-cliente">
                {clientes.map(p => <button type="button" key={p.id} className="btn mini" onClick={() => { setCliente(clienteDesdePersona(p, nombreCompleto(p))); setBuscaCliente(''); }}>{nombreCompleto(p)}{p.usuario ? ` · ${p.usuario}` : ''}</button>)}
              </div>
            )}
            {buscaCliente.trim().length >= 2 && !clientes.length && (
              <p className="muted small">{personas.estado === 'listo' ? 'No encontré a nadie con ese nombre o membresía.' : 'Cargando emprendedoras y líderes…'}</p>
            )}
            {cliente.personaId !== venta.cliente.personaId && <p className="nota-apartado small">Antes: {venta.cliente.nombre}. Se cambia al guardar.</p>}
          </fieldset>

          {cambioFisico && (
            <fieldset className="editar-seccion">
              <legend>Cambio físico</legend>
              <p className="muted small">Puedes cambiar a otra emprendedora o líder y conservar este cambio físico. Quita solo las piezas que se registraron de más; si alguna ya regresó al inventario, también se corregirá esa existencia.</p>
              <ul className="lista-editar">
                {cambioFisico.piezas.map(p => {
                  const yaRegresada = piezasYaRegresadas(venta.cambioFisico!).some(r => r.clave === p.clave);
                  return (
                    <li key={p.clave}>
                      <span><strong>{p.nombre}</strong> <span className="muted small">{p.variante}{yaRegresada ? ' · ya regresó al inventario' : ''}</span></span>
                      <span className="en-linea">
                        <span className="num">{MXN.format(p.valor)}</span>
                        <button type="button" className="btn mini peligro" onClick={() => quitarPiezaCambio(p.clave)}>Quitar</button>
                      </span>
                    </li>
                  );
                })}
              </ul>
              <p className="total-editar">Valor del cambio físico: <strong>{MXN.format(cambioFisico.valor)}</strong></p>
            </fieldset>
          )}


          <fieldset className="editar-seccion">
            <legend>Piezas</legend>
            <ul className="lista-editar">
              {carrito.map(l => (
                <li key={l.clave}>
                  <span><strong>{l.nombre}</strong> <span className="muted small">{[l.codigo, l.variante].filter(Boolean).join(' · ')}{l.garantia ? ` · garantía ${l.garantia.folio} (${l.garantia.numero === 1 ? 'primer' : 'segundo'} cambio)` : ''}</span></span>
                  {l.garantia ? (
                    <span className="en-linea">
                      <label className="small">Diferencia
                        <input inputMode="decimal" defaultValue={l.garantia.diferencia.toFixed(2)} onChange={e => diferenciaGarantia(l.clave, e.target.value)} aria-label="Diferencia de la garantía" style={{ width: '7em' }} />
                      </label>
                      <button type="button" className="btn mini peligro" onClick={() => setCarrito(c => c.filter(x => x.clave !== l.clave))}>Quitar</button>
                    </span>
                  ) : (
                  <span className="en-linea">
                    <button type="button" className="btn mini" aria-label="Una menos" onClick={() => cantidad(l.clave, -1)}>−</button>
                    <span className="num">{l.cantidad}</span>
                    <button type="button" className="btn mini" aria-label="Una más" onClick={() => cantidad(l.clave, 1)}>+</button>
                    <button type="button" className="btn mini peligro" onClick={() => setCarrito(c => c.filter(x => x.clave !== l.clave))}>Quitar</button>
                  </span>
                  )}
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
              p.metodo === 'cambio_fisico' || p.metodo === 'tarjeta_regalo'
                ? <div key={i} className="fila-pago-editar"><span>{nombreMetodo(p.metodo)}{p.tarjetaRegalo ? ` ${p.tarjetaRegalo}` : ''} · {MXN.format(Number(p.monto) || 0)}</span></div>
                : (
                  <div key={i} className="fila-pago-editar">
                    <select value={p.metodo} onChange={e => setPagos(ps => ps.map((x, j) => (j === i ? { ...x, metodo: e.target.value as MetodoPago } : x)))} aria-label="Forma de pago">
                      {metodos.map(m => <option key={m} value={m}>{nombreMetodo(m)}</option>)}
                    </select>
                    <input inputMode="decimal" value={p.monto} onChange={e => setPagos(ps => ps.map((x, j) => (j === i ? { ...x, monto: e.target.value } : x)))} aria-label="Monto" />
                    {llevaReferencia(p.metodo) && <input value={p.referencia} onChange={e => setPagos(ps => ps.map((x, j) => (j === i ? { ...x, referencia: e.target.value } : x)))} placeholder="Referencia" aria-label="Referencia" />}
                    <button type="button" className="btn mini" onClick={() => setPagos(ps => ps.filter((_, j) => j !== i))}>Quitar</button>
                  </div>
                )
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
      {cambioEfectivo < 0 && <p className="aviso-pendiente" role="status">{textoDescuentoEfectivo(-cambioEfectivo)}</p>}
      {error && <p className="error" role="alert">{error}</p>}
      <AccionesModal>
        <button type="button" className="btn" onClick={onCerrar} disabled={enviando}>Cancelar</button>
        <button type="submit" className="btn primario" disabled={enviando || !motivo.trim() || (!bloqueo && (diferencia !== 0 || !carrito.length))}>{enviando ? 'Guardando…' : 'Guardar cambios'}</button>
      </AccionesModal>
    </MarcoModal>
    {/* Fuera del formulario de edición: así enviar la comisión no envía la edición. */}
    {asignarComision && (
      <ModalComisionVenta
        venta={venta}
        perfil={perfil}
        origen="editar_ticket"
        onCerrar={() => setAsignarComision(false)}
        onAsignada={cs => { setComisiones(cs); setAsignarComision(false); onComision?.({ ...venta, comisionesVenta: cs }); }}
      />
    )}
    </>
  );
}
