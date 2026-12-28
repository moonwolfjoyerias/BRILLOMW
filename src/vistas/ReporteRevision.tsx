// Reporte de la revisión de inventario: resumen, "No se encontraron",
// "Diferencias" con el historial de cada variante, ajustes (solo
// Administración, pieza por pieza) y cerrar la revisión.
import { useContext, useMemo, useState } from 'react';
import { db } from '../firebase';
import { equipoActual } from '../plataforma';
import type { PerfilUsuario } from '../sesion/perfil';
import { useCatalogo } from '../pagina/useCatalogo';
import { etiquetaVariante, type Producto } from '../pagina/producto';
import { textoPasarTalla } from '../pagina/tallaNueva';
import { useApartados } from '../apartados/acciones';
import { usePedidosPagados, type PedidoPagado } from '../pedidos/pagados';
import type { Ventana } from '../apartados/modelo';
import { descargarXlsx } from '../exportar/xlsx';
import { Miniatura } from './Miniatura';
import { AccionesModal, MarcoModal, correrEnvio } from './Modal';
import { PersonaIdentificada } from './personaIdentificada';
import { regresarUbicaciones, useRespaldosRevision, vistaPreviaRegresar, cerrarRevision, decidirDiferencia, leerHistorialVariante, puedeAjustar, registrarFuera, useConteos, useDecisiones, resolverTallaRevision, resolverSinAltaRevision, useSinAltaRevision, type ResolverTalla } from '../revision/acciones';
import { CodigoSinAltaAdmin } from './CodigoSinAltaAdmin';
import { sinAltaPendiente, type ConteoSinAlta } from '../pagina/codigoSinAlta';
import { usePlano } from '../ubicaciones/acciones';
import { buscarEspacio, rutaEspacio, type Mueble, type Plano } from '../ubicaciones/modelo';
import { SUFIJO_TODO } from '../revision/modelo';
import { LUGARES_FUERA, armarReporte, hojasExcel, reservasDe, type ConteoRevision, type Decision, type EventoHistorial, type FilaDiferencia, type FilaNoEncontrada } from '../revision/reporte';
import type { Revision } from '../revision/modelo';

const $ = (n: number) => n.toLocaleString('es-MX', { style: 'currency', currency: 'MXN' });
const signo = (n: number) => (n > 0 ? `+${n}` : String(n));
const fecha = (iso: string) => new Date(iso).toLocaleString('es-MX', { dateStyle: 'medium', timeStyle: 'short' });

export function ReporteRevision({ perfil, revision, soloLectura, onVolver }: { perfil: PerfilUsuario; revision: Revision; soloLectura: boolean; onVolver?: () => void }) {
  const catalogo = useCatalogo();
  const productos = useMemo(() => (catalogo.estado === 'listo' ? catalogo.productos : []), [catalogo]);
  const conteos = useConteos(db, revision.id) as ConteoRevision[] | null;
  const decisiones = useDecisiones(db, revision.id);
  const apartados = useApartados(db);
  const pagados = usePedidosPagados(db);
  const ventanas = useMemo(() => (apartados.estado === 'listo' ? apartados.ventanas : []), [apartados]);
  const pedidos = useMemo(() => (pagados.estado === 'listo' ? pagados.pedidos : []), [pagados]);
  const reporte = useMemo(() => armarReporte(productos, conteos ?? [], reservasDe(ventanas, pedidos)), [productos, conteos, ventanas, pedidos]);
  const [pestana, setPestana] = useState<'faltan' | 'diferencias'>('diferencias');
  const [cerrando, setCerrando] = useState<'cerrada' | 'cancelada' | null>(null);
  const [mensaje, setMensaje] = useState<string | null>(null);
  const persona = useContext(PersonaIdentificada);
  const admin = puedeAjustar(perfil) && !soloLectura;
  const cargando = catalogo.estado !== 'listo' || !conteos;
  const pendientes = reporte.diferencias.filter(d => !decisiones.has(d.clave)).length;
  const r = reporte.resumen;

  return (
    <section className="reporte-revision" aria-label="Reporte de la revisión">
      <div className="reporte-cabeza">
        <div>
          <h3>Reporte de la revisión</h3>
          <p className="muted small">
            Iniciada por {revision.iniciadaPor} · {fecha(revision.iniciadaEn)}
            {revision.cerradaEn ? ` · ${revision.estado === 'cancelada' ? 'Cancelada' : 'Cerrada'} por ${revision.cerradaPor} · ${fecha(revision.cerradaEn)}` : ''}
          </p>
        </div>
        <div className="reporte-botones">
          {onVolver && <button type="button" className="btn" onClick={onVolver}>Volver a contar</button>}
          <button type="button" className="btn" disabled={cargando} onClick={() => descargarXlsx(hojasExcel(reporte, decisiones), `revision-inventario-${revision.id}.xlsx`)}>Descargar Excel</button>
        </div>
      </div>
      {cargando ? <p className="muted" role="status">Cargando el reporte…</p> : (
        <>
          <div className="reporte-resumen">
            <div className="dato"><span>Piezas contadas</span><strong>{r.piezasContadas}</strong></div>
            <div className="dato"><span>Piezas en sistema</span><strong>{r.piezasSistema}</strong></div>
            <div className="dato falta"><span>Faltantes</span><strong>{r.faltantes}</strong></div>
            <div className="dato sobra"><span>Sobrantes</span><strong>{r.sobrantes}</strong></div>
            <div className={`dato ${r.valorDiferencia < 0 ? 'falta' : r.valorDiferencia > 0 ? 'sobra' : ''}`}><span>Valor de la diferencia</span><strong>{$(r.valorDiferencia)}</strong><span className="small">precio etiqueta</span></div>
          </div>
          {mensaje && <p className="aviso-ok" role="status">{mensaje}</p>}
          <CodigosSinAlta revision={revision} productos={productos} perfil={perfil} admin={admin} />
          {admin && <RegresarUbicaciones revision={revision} perfil={perfil} />}
          {reporte.tallasPorRevisar.length > 0 && <TallasPorRevisar filas={reporte.tallasPorRevisar} productos={productos} revision={revision} perfil={perfil} admin={admin} />}
          <nav className="pestanas" aria-label="Reporte">
            <button className={pestana === 'diferencias' ? 'nav-boton activo' : 'nav-boton'} onClick={() => setPestana('diferencias')}>Diferencias ({reporte.diferencias.length})</button>
            <button className={pestana === 'faltan' ? 'nav-boton activo' : 'nav-boton'} onClick={() => setPestana('faltan')}>No se encontraron ({reporte.noEncontradas.length})</button>
          </nav>
          {pestana === 'faltan'
            ? <NoEncontradas filas={reporte.noEncontradas} revision={revision} perfil={perfil} soloLectura={soloLectura} />
            : <Diferencias filas={reporte.diferencias} revision={revision} perfil={perfil} admin={admin} decisiones={decisiones} ventanas={ventanas} pedidos={pedidos} />}
          {admin && (
            <div className="reporte-cerrar">
              {cerrando ? (
                <div className="confirmar-peligro">
                  <p>
                    {cerrando === 'cerrada'
                      ? <>¿Cerrar la revisión? Quedará de solo lectura en «Revisiones anteriores».{pendientes > 0 && <strong> Quedan {pendientes} diferencias sin decidir: se quedarán como están.</strong>}</>
                      : '¿Cancelar la revisión? No se ajusta nada más; lo ya ajustado se queda.'}
                  </p>
                  <div className="acciones">
                    <button className="btn" onClick={() => setCerrando(null)}>No</button>
                    <button className="btn primario" onClick={async () => {
                      const err = await correrEnvio(persona, () => cerrarRevision(db, revision.id, cerrando, perfil, equipoActual()));
                      setCerrando(null);
                      setMensaje(err ?? (cerrando === 'cerrada' ? 'Revisión cerrada.' : 'Revisión cancelada.'));
                    }}>Sí, {cerrando === 'cerrada' ? 'cerrar' : 'cancelar'}</button>
                  </div>
                </div>
              ) : (
                <>
                  <button type="button" className="btn peligro" onClick={() => setCerrando('cancelada')}>Cancelar revisión</button>
                  <button type="button" className="btn primario" onClick={() => setCerrando('cerrada')}>Cerrar revisión</button>
                </>
              )}
            </div>
          )}
        </>
      )}
    </section>
  );
}

function NoEncontradas({ filas, revision, perfil, soloLectura }: { filas: FilaNoEncontrada[]; revision: Revision; perfil: PerfilUsuario; soloLectura: boolean }) {
  if (!filas.length) return <p className="muted reporte-vacio">Todo lo que hay en el sistema se encontró en alguna vitrina.</p>;
  return (
    <>
      <p className="muted small">Piezas con existencia en el sistema que no se contaron en ninguna vitrina. Llena dónde están y cuántas hay: pasan a «Diferencias».</p>
      <datalist id="lugaresFuera">{LUGARES_FUERA.map(l => <option key={l} value={l} />)}</datalist>
      <ul className="reporte-lista">
        {filas.map(f => <FilaFaltante key={f.clave} f={f} revision={revision} perfil={perfil} soloLectura={soloLectura} />)}
      </ul>
    </>
  );
}

function FilaFaltante({ f, revision, perfil, soloLectura }: { f: FilaNoEncontrada; revision: Revision; perfil: PerfilUsuario; soloLectura: boolean }) {
  const [lugar, setLugar] = useState(f.enApartados ? 'Apartados' : f.enPedidos ? 'Pedidos por entregar' : '');
  const [cantidad, setCantidad] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);
  const persona = useContext(PersonaIdentificada);
  return (
    <li className="reporte-fila">
      <Miniatura producto={f.producto} className="miniatura" />
      <div className="reporte-fila-datos">
        <strong>{f.nombre}</strong>
        <span className="muted small">{f.codigo}{f.variante ? ` · ${f.variante}` : ''}</span>
        <span className="reporte-chips">
          <span className="chip neutro">En sistema: {f.sistema}</span>
          {f.enApartados > 0 && <span className="chip pendiente">{f.enApartados} en apartados activos</span>}
          {f.enPedidos > 0 && <span className="chip pendiente">{f.enPedidos} en pedidos pagados sin entregar</span>}
        </span>
      </div>
      {!soloLectura && (
        <form className="reporte-fuera" data-sin-confirmar-guardar onSubmit={async e => {
          e.preventDefault();
          setGuardando(true);
          const err = await correrEnvio(persona, () => registrarFuera(db, revision.id, { productoId: f.productoId, varianteId: f.varianteId, codigo: f.codigo, nombre: f.nombre, variante: f.variante }, lugar, Number(cantidad), perfil));
          setGuardando(false);
          setError(err);
        }}>
          <label className="campo"><span>¿Dónde está?</span><input list="lugaresFuera" value={lugar} onChange={e => setLugar(e.target.value)} placeholder="Apartados, Bodega…" maxLength={80} /></label>
          <label className="campo"><span>¿Cuántas hay?</span><input type="number" min={0} inputMode="numeric" value={cantidad} onChange={e => setCantidad(e.target.value)} /></label>
          <button className="btn primario" type="submit" disabled={guardando || !lugar.trim() || cantidad === ''}>{guardando ? 'Guardando…' : 'Guardar'}</button>
          {error && <span className="error small" role="alert">{error}</span>}
        </form>
      )}
    </li>
  );
}

function Diferencias({ filas, revision, perfil, admin, decisiones, ventanas, pedidos }: {
  filas: FilaDiferencia[]; revision: Revision; perfil: PerfilUsuario; admin: boolean; decisiones: Map<string, Decision>;
  ventanas: Ventana[];
  pedidos: PedidoPagado[];
}) {
  const [abierta, setAbierta] = useState<string | null>(null);
  const [seleccion, setSeleccion] = useState<Set<string>>(new Set());
  const [lote, setLote] = useState(false);
  const [motivoLote, setMotivoLote] = useState('');
  const [avance, setAvance] = useState<string | null>(null);
  const persona = useContext(PersonaIdentificada);
  if (!filas.length) return <p className="muted reporte-vacio">No hay diferencias: lo contado cuadra con el sistema.</p>;
  const elegidas = filas.filter(f => seleccion.has(f.clave) && !decisiones.has(f.clave));
  return (
    <>
      {admin && elegidas.length > 0 && (
        <div className="reporte-lote">
          {lote ? (
            <div className="confirmar-peligro">
              <p>Se ajustará la existencia de estas {elegidas.length} piezas al conteo, una por una:</p>
              <ul className="small">{elegidas.map(f => <li key={f.clave}>{f.nombre}{f.variante ? ` (${f.variante})` : ''}: {signo(f.diferencia)}</li>)}</ul>
              <label className="campo"><span>Motivo (obligatorio, para todas)</span><input value={motivoLote} onChange={e => setMotivoLote(e.target.value)} maxLength={200} /></label>
              <div className="acciones">
                <button className="btn" onClick={() => setLote(false)}>Cancelar</button>
                <button className="btn primario" disabled={!motivoLote.trim() || !!avance} onClick={async () => {
                  let errores = 0;
                  for (let i = 0; i < elegidas.length; i++) {
                    setAvance(`Ajustando ${i + 1} de ${elegidas.length}…`);
                    const f = elegidas[i];
                    const err = await correrEnvio(persona, () => decidirDiferencia(db, revision.id, f, 'ajustada', motivoLote, perfil, equipoActual()));
                    if (err) errores++;
                  }
                  setAvance(errores ? `Listo, con ${errores} que no se pudieron ajustar (siguen pendientes).` : null);
                  setSeleccion(new Set());
                  setLote(false);
                }}>{avance ?? `Sí, ajustar ${elegidas.length}`}</button>
              </div>
            </div>
          ) : (
            <button className="btn primario" onClick={() => setLote(true)}>Ajustar todas las seleccionadas ({elegidas.length})</button>
          )}
        </div>
      )}
      {avance && !lote && <p className="aviso-pendiente">{avance}</p>}
      <div className="reporte-tabla-envoltura">
        <table className="tabla reporte-tabla">
          <thead>
            <tr>{admin && <th aria-label="Elegir" />}<th>Pieza</th><th>En tienda</th><th>En sistema</th><th>Diferencia</th><th>Valor</th><th>Decisión</th></tr>
          </thead>
          <tbody>
            {filas.map(f => {
              const dec = decisiones.get(f.clave);
              const abiertaAqui = abierta === f.clave;
              return (
                <FilaDif key={f.clave} f={f} dec={dec} admin={admin} abierta={abiertaAqui} onAbrir={() => setAbierta(abiertaAqui ? null : f.clave)}
                  elegida={seleccion.has(f.clave)} onElegir={v => setSeleccion(s => { const n = new Set(s); if (v) n.add(f.clave); else n.delete(f.clave); return n; })}
                  revision={revision} perfil={perfil} ventanas={ventanas} pedidos={pedidos} />
              );
            })}
          </tbody>
        </table>
      </div>
    </>
  );
}

function FilaDif({ f, dec, admin, abierta, onAbrir, elegida, onElegir, revision, perfil, ventanas, pedidos }: {
  f: FilaDiferencia; dec: Decision | undefined; admin: boolean; abierta: boolean; onAbrir: () => void; elegida: boolean; onElegir: (v: boolean) => void;
  revision: Revision; perfil: PerfilUsuario;
  ventanas: Ventana[];
  pedidos: PedidoPagado[];
}) {
  const [historial, setHistorial] = useState<EventoHistorial[] | null>(null);
  const [motivo, setMotivo] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);
  const persona = useContext(PersonaIdentificada);
  const columnas = admin ? 7 : 6;
  async function abrir() {
    onAbrir();
    if (historial || abierta) return;
    const piezasApartado = ventanas.flatMap(v => v.apartados.filter(p => p.productoId === f.productoId && p.varianteId === f.varianteId)
      .map(p => ({ fecha: p.pagos?.length && p.estado === 'liquidada' ? p.pagos[p.pagos.length - 1].fecha : p.fechaSolicitud, estado: p.estado, persona: v.usuarioNombre, ventanaId: v.id })));
    const piezasPedido = pedidos.filter(p => p.piezas.some(x => x.productoId === f.productoId && x.varianteId === f.varianteId))
      .map(p => ({ fecha: p.creadoEn, estado: p.estado, persona: p.personaNombre, id: p.id }));
    setHistorial(await leerHistorialVariante(db, { productoId: f.productoId, varianteId: f.varianteId, fechaAlta: f.producto?.fechaAlta, piezasApartado, piezasPedido }).catch(() => []));
  }
  async function decidir(d: Decision['decision']) {
    setGuardando(true);
    const err = await correrEnvio(persona, () => decidirDiferencia(db, revision.id, f, d, motivo, perfil, equipoActual()));
    setGuardando(false);
    setError(err);
  }
  return (
    <>
      <tr className={`reporte-dif ${f.diferencia < 0 ? 'falta' : 'sobra'}${abierta ? ' abierta' : ''}`}>
        {admin && <td>{!dec && <input type="checkbox" aria-label={`Elegir ${f.nombre}`} checked={elegida} onChange={e => onElegir(e.target.checked)} />}</td>}
        <td>
          <button type="button" className="reporte-pieza" onClick={() => void abrir()} aria-expanded={abierta}>
            <Miniatura producto={f.producto} className="miniatura" />
            <span><strong>{f.nombre}</strong><span className="muted small bloque">{f.codigo}{f.variante ? ` · ${f.variante}` : ''}{f.lugarFuera ? ` · ${f.lugarFuera}: ${f.fueraCantidad}` : ''}</span></span>
          </button>
        </td>
        <td>{f.contado}</td>
        <td>{f.esperado}{f.compensada && <span className="muted small bloque" title="Hubo ventas o entradas entre un conteo y otro de esta pieza">con ventas entre conteos</span>}</td>
        <td className="reporte-numero"><strong>{signo(f.diferencia)}</strong></td>
        <td>{$(f.diferencia * f.precio)}</td>
        <td>{dec ? <span className={`chip ${dec.decision === 'ajustada' ? 'ok' : 'neutro'}`} title={`${dec.por}: ${dec.motivo}`}>{dec.decision === 'ajustada' ? `Ajustada (${dec.antes} → ${dec.despues})` : 'Se deja como está'}</span> : <span className="chip pendiente">Pendiente</span>}</td>
      </tr>
      {abierta && (
        <tr className="reporte-detalle">
          <td colSpan={columnas}>
            <h4>Historial de los últimos 60 días</h4>
            {!historial ? <p className="muted small" role="status">Cargando historial…</p> : !historial.length ? <p className="muted small">Sin movimientos en los últimos 60 días.</p> : (
              <ol className="reporte-historial">
                {historial.map((e, i) => (
                  <li key={i} className={e.sospecha ? 'sospecha' : ''}>
                    <span className="small muted">{fecha(e.fecha)}</span>
                    <span><strong>{e.tipo}</strong> {e.texto}</span>
                    <span className="small muted">{e.por}</span>
                    {e.sospecha && <span className="chip agotado">{e.sospecha}</span>}
                  </li>
                ))}
              </ol>
            )}
            {dec && <p className="small">Decisión: <strong>{dec.decision === 'ajustada' ? 'ajustada al conteo' : 'se deja como está'}</strong> por {dec.por} · {fecha(dec.en)} — {dec.motivo}</p>}
            {admin && !dec && (
              <div className="reporte-decidir">
                <label className="campo"><span>Motivo (obligatorio)</span><input value={motivo} onChange={e => setMotivo(e.target.value)} maxLength={200} placeholder="Ej. Se vendió sin ticket, pieza dañada…" /></label>
                <div className="acciones">
                  <button className="btn" disabled={guardando || !motivo.trim()} onClick={() => void decidir('sin_cambio')}>Dejar como está</button>
                  <button className="btn primario" disabled={guardando || !motivo.trim()} onClick={() => void decidir('ajustada')}>Ajustar al conteo ({signo(f.diferencia)})</button>
                </div>
                {error && <p className="error small" role="alert">{error}</p>}
              </div>
            )}
          </td>
        </tr>
      )}
    </>
  );
}

/** Tallas que se contaron y el producto no tiene: Administración las crea, las pasa a una que ya existe o las descarta. */
function TallasPorRevisar({ filas, productos, revision, perfil, admin }: { filas: ConteoRevision[]; productos: Producto[]; revision: Revision; perfil: PerfilUsuario; admin: boolean }) {
  return (
    <section className="tallas-por-revisar" aria-label="Tallas por revisar">
      <h4>Tallas por revisar <span className="muted small">· {filas.length}</span></h4>
      <p className="muted small">Se contaron tallas o medidas que el producto no tiene dadas de alta. No están en Diferencias hasta resolverlas{admin ? '; la revisión no se puede cerrar con tallas pendientes' : ''}.</p>
      <ul>{filas.map(c => <FilaTalla key={`${c.productoId}__${c.varianteId}`} c={c} producto={productos.find(p => p.id === c.productoId)} revision={revision} perfil={perfil} admin={admin} />)}</ul>
    </section>
  );
}

function FilaTalla({ c, producto, revision, perfil, admin }: { c: ConteoRevision; producto: Producto | undefined; revision: Revision; perfil: PerfilUsuario; admin: boolean }) {
  const [accion, setAccion] = useState<'existente' | 'descartar' | null>(null);
  const [varianteId, setVarianteId] = useState('');
  const [confirmar, setConfirmar] = useState(false);
  const [motivo, setMotivo] = useState('');
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const persona = useContext(PersonaIdentificada);
  const destino = producto?.variantes.find(v => v.id === varianteId);
  const talla = c.tallaNueva?.texto ?? c.variante;
  const hacer = async (a: ResolverTalla) => {
    setEnviando(true); setError(null);
    const err = await correrEnvio(persona, () => resolverTallaRevision(db, revision.id, c.productoId, c.varianteId, a, perfil, equipoActual()));
    setEnviando(false);
    if (err) setError(err);
  };
  return (
    <li className="fila-talla">
      <div className="fila-talla-datos">
        <strong>{c.nombre} · talla {talla}</strong>
        <span className="small">Contadas: {c.total}</span>
        <span className="muted small">La contó {c.tallaNueva?.por ?? c.contadoPor}{c.tallaNueva?.en ? ` · ${fecha(c.tallaNueva.en)}` : ''} · {c.codigo}</span>
      </div>
      {admin && !accion && (
        <div className="fila-talla-acciones">
          <button type="button" className="btn mini primario" disabled={enviando} onClick={() => void hacer({ tipo: 'crear' })}>{enviando ? 'Guardando…' : `Crear talla ${talla}`}</button>
          <button type="button" className="btn mini" disabled={enviando || !producto?.variantes.length} onClick={() => setAccion('existente')}>Es una talla que ya existe</button>
          <button type="button" className="btn mini" disabled={enviando} onClick={() => setAccion('descartar')}>Descartar</button>
        </div>
      )}
      {admin && accion === 'existente' && confirmar && destino && (
        <div className="fila-talla-confirmar" role="alertdialog" aria-label="Confirmar cambio de talla">
          <p><strong>{textoPasarTalla(c.total, talla, destino.talla || etiquetaVariante(destino) || 'Única', c.nombre)}</strong></p>
          <div className="fila-talla-acciones">
            <button type="button" className="btn mini primario" disabled={enviando} onClick={() => void hacer({ tipo: 'existente', varianteId })}>{enviando ? 'Guardando…' : 'Sí, pasar'}</button>
            <button type="button" className="btn mini" disabled={enviando} onClick={() => setConfirmar(false)}>Cambiar talla</button>
          </div>
        </div>
      )}
      {admin && accion === 'existente' && !confirmar && (
        <form className="fila-talla-acciones" onSubmit={e => { e.preventDefault(); if (varianteId) setConfirmar(true); }}>
          <select value={varianteId} onChange={e => setVarianteId(e.target.value)} aria-label={`Talla que ya existe para ${c.nombre}`}>
            <option value="">¿Cuál talla es?</option>
            {(producto?.variantes ?? []).map(v => <option key={v.id} value={v.id}>{etiquetaVariante(v) || 'Única'} · existencia {v.stock}</option>)}
          </select>
          <button type="submit" className="btn mini primario" disabled={enviando || !varianteId}>Pasar ahí</button>
          <button type="button" className="btn mini" onClick={() => setAccion(null)} disabled={enviando}>Cancelar</button>
        </form>
      )}
      {admin && accion === 'descartar' && (
        <form className="fila-talla-acciones" onSubmit={e => { e.preventDefault(); if (motivo.trim()) void hacer({ tipo: 'descartar', motivo }); }}>
          <input value={motivo} onChange={e => setMotivo(e.target.value)} placeholder="Motivo" aria-label={`Motivo para descartar la talla ${talla} de ${c.nombre}`} data-sin-confirmar />
          <button type="submit" className="btn mini primario" disabled={enviando || !motivo.trim()}>Descartar</button>
          <button type="button" className="btn mini" onClick={() => setAccion(null)} disabled={enviando}>Cancelar</button>
        </form>
      )}
      {error && <p className="error small" role="alert">{error}</p>}
    </li>
  );
}

/** Dónde se escaneó: "Vitrina 1 › Charola 2: 3 · Vitrina 4 (todo el mueble): 1". */
function lugaresSinAlta(plano: Plano | null, porEspacio: Record<string, number>): string {
  return Object.entries(porEspacio).filter(([, n]) => n > 0).map(([e, n]) => {
    let nombre = e;
    if (plano) {
      if (e.endsWith(SUFIJO_TODO)) { const m = plano.muebles.find(x => x.id === e.slice(0, -SUFIJO_TODO.length)); nombre = m ? `${m.nombre} (todo el mueble)` : e; }
      else { const x = buscarEspacio(plano, e); if (x) nombre = rutaEspacio(x.mueble, x.espacio); }
    }
    return `${nombre}: ${n}`;
  }).join(' · ');
}

/**
 * Solo Administración: por cada mueble que se terminó (y cambió ubicaciones),
 * regresar las ubicaciones a como estaban antes de Terminar, con vista previa.
 */
function RegresarUbicaciones({ revision, perfil }: { revision: Revision; perfil: PerfilUsuario }) {
  const respaldos = useRespaldosRevision(db, revision.id, true);
  const plano = usePlano(db);
  const [abierto, setAbierto] = useState<Mueble | null>(null);
  if (!respaldos?.size || !plano || plano === 'error') return null;
  const muebles = plano.muebles.filter(m => respaldos.has(m.id));
  return (
    <section className="regresar-ubicaciones" aria-label="Ubicaciones antes de Terminar">
      <h4>Ubicaciones antes de Terminar</h4>
      <p className="muted small">Al terminar cada mueble se guardó cómo estaban las piezas en los espacios que se contaron uno por uno. Si algo quedó mal, se puede regresar.</p>
      <ul>
        {muebles.map(m => (
          <li key={m.id}>
            <button type="button" className="btn" onClick={() => setAbierto(m)}>Regresar ubicaciones de {m.nombre} a como estaban antes de Terminar</button>
            {respaldos.get(m.id) && <span className="chip ok">Ya se regresaron</span>}
          </li>
        ))}
      </ul>
      {abierto && <VistaRegresar revision={revision} mueble={abierto} perfil={perfil} onCerrar={() => setAbierto(null)} />}
    </section>
  );
}

function VistaRegresar({ revision, mueble, perfil, onCerrar }: { revision: Revision; mueble: Mueble; perfil: PerfilUsuario; onCerrar: () => void }) {
  type Vista = Awaited<ReturnType<typeof vistaPreviaRegresar>>;
  const [vista, setVista] = useState<Vista | undefined>(undefined);
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [listo, setListo] = useState(false);
  useMemo(() => { void vistaPreviaRegresar(db, revision.id, mueble).then(setVista); }, [revision.id, mueble]);
  const v = vista && typeof vista === 'object' ? vista : null;
  return (
    <MarcoModal titulo={`Regresar ubicaciones de ${mueble.nombre}`} onCerrar={onCerrar} enviando={enviando} sinConfirmarGuardar
      onEnviar={async e => {
        e.preventDefault();
        setEnviando(true); setError(null);
        const err = await regresarUbicaciones(db, revision.id, mueble, perfil, equipoActual());
        setEnviando(false);
        if (err) return setError(err);
        setListo(true);
      }}>
      {vista === undefined ? <p className="muted" role="status">Leyendo el respaldo…</p>
        : typeof vista === 'string' ? <p className="error" role="alert">{vista}</p>
        : vista === null ? <p className="muted">No hay respaldo de este mueble.</p>
        : listo ? <p className="aviso-ok" role="status">Listo: las ubicaciones de {mueble.nombre} quedaron como estaban antes de Terminar.</p>
        : (
          <>
            <p className="small">Así quedan los espacios que se contaron uno por uno (la existencia no cambia):</p>
            <div className="tabla-scroll">
              <table className="tabla">
                <thead><tr><th>Espacio</th><th className="num">Hoy</th><th className="num">Antes de Terminar</th></tr></thead>
                <tbody>{v!.espacios.map(x => <tr key={x.id}><td>{x.nombre}</td><td className="num">{x.ahora}</td><td className="num">{x.antes}</td></tr>)}</tbody>
              </table>
            </div>
          </>
        )}
      {error && <p className="error" role="alert">{error}</p>}
      <AccionesModal>
        <button type="button" className="btn" onClick={onCerrar}>{listo ? 'Cerrar' : 'Cancelar'}</button>
        {!listo && <button type="submit" className="btn primario" disabled={enviando || !v}>{enviando ? 'Regresando…' : 'Regresar ubicaciones'}</button>}
      </AccionesModal>
    </MarcoModal>
  );
}

/** Códigos que no son de ningún producto. No cuentan como producto ni como diferencia. */
function CodigosSinAlta({ revision, productos, perfil, admin }: { revision: Revision; productos: Producto[]; perfil: PerfilUsuario; admin: boolean }) {
  const lista = useSinAltaRevision(db, revision.id);
  const plano = usePlano(db);
  const persona = useContext(PersonaIdentificada);
  const pendientes = (lista ?? []).filter(sinAltaPendiente).sort((a, b) => a.codigo.localeCompare(b.codigo));
  if (!pendientes.length) return null;
  const p = plano && plano !== 'error' ? plano : null;
  return (
    <section className="tallas-por-revisar codigos-sin-alta" aria-label="Códigos sin alta">
      <h4>Códigos sin alta <span className="muted small">· {pendientes.length}</span></h4>
      <p className="muted small">Se escanearon códigos que no son de ningún producto. No cuentan como producto ni como diferencia{admin ? '; la revisión no se puede cerrar con códigos pendientes' : ''}.</p>
      <ul>
        {pendientes.map((c: ConteoSinAlta) => admin ? (
          <CodigoSinAltaAdmin key={c.codigo} codigo={c.codigo} veces={c.total} lugar={lugaresSinAlta(p, c.porEspacio)} por={c.primeraVez.por} en={c.primeraVez.en}
            productos={productos} perfil={perfil}
            onResolver={a => correrEnvio(persona, () => resolverSinAltaRevision(db, revision.id, c.codigo, a, perfil, equipoActual()))} />
        ) : (
          <li key={c.codigo} className="fila-talla"><div className="fila-talla-datos"><strong><code>{c.codigo}</code> · {c.total}</strong><span className="small">{lugaresSinAlta(p, c.porEspacio)}</span></div></li>
        ))}
      </ul>
    </section>
  );
}
