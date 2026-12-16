// "Avisar piezas nuevas" (Staff, Encargado y Admin): elegir 5 o 10 piezas del
// catálogo y mandarlas por el bot como carrusel (función enviarPiezasNuevas
// de la página). Vista previa con cuántas personas lo recibirían, ventana
// "¿Mandar a N personas?", resumen y los últimos 20 envíos.
import { useMemo, useState } from 'react';
import type { PerfilUsuario } from '../sesion/perfil';
import { useCatalogo } from '../pagina/useCatalogo';
import type { Producto } from '../pagina/producto';
import {
  AUDIENCIAS, MENSAJE_TUTORIAL, alternarEleccion, candidatas, cuerpoCarrusel, mover, nombreAudiencia,
  puedeAvisarPiezas, puedeEnviarSeleccion, textoTarjeta, tieneFoto, type Audiencia, type Cantidad
} from '../piezasNuevas/modelo';
import {
  contarDestinatarios, llamarEnServidor, mandarPiezasNuevas, registrarEnvioEnBitacora, useHistorialEnvios,
  type LlamarFuncion, type ResumenEnvio
} from '../piezasNuevas/acciones';
import { Miniatura } from './Miniatura';
import { MarcoModal, useEnvio } from './Modal';
import { copiarTexto } from './MandarLinkApartar';
import { usePaginas, Paginas } from './Paginas';

const MXN = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' });
const dinero = (n: number) => MXN.format(n);
const fecha = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleString('es-MX', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
};

export function AvisarPiezasNuevas({ perfil, llamar = llamarEnServidor }: { perfil: PerfilUsuario; llamar?: LlamarFuncion }) {
  const catalogo = useCatalogo();
  if (!puedeAvisarPiezas(perfil.rol)) return <p className="error">Solo Staff, Encargado o Administración pueden avisar piezas nuevas.</p>;
  if (catalogo.estado === 'cargando') return <p className="muted">Cargando catálogo…</p>;
  if (catalogo.estado === 'error') return <p className="error">{catalogo.mensaje}</p>;
  return <PantallaAvisar perfil={perfil} productos={catalogo.productos} llamar={llamar} />;
}

export function PantallaAvisar({ perfil, productos, llamar, inicial }: {
  perfil: PerfilUsuario;
  productos: Producto[];
  llamar: LlamarFuncion;
  /** Solo para pruebas y la vista previa: selección inicial. */
  inicial?: { cantidad?: Cantidad; elegidas?: string[]; destinatarios?: number | null };
}) {
  const [cantidad, setCantidad] = useState<Cantidad>(inicial?.cantidad ?? 5);
  const [elegidas, setElegidas] = useState<string[]>(inicial?.elegidas ?? []);
  const [audiencia, setAudiencia] = useState<Audiencia>('todas');
  const [q, setQ] = useState('');
  const [destinatarios, setDestinatarios] = useState<number | null>(inicial?.destinatarios ?? null);
  const [contando, setContando] = useState(false);
  const [errorPrevia, setErrorPrevia] = useState<string | null>(null);
  const [confirmar, setConfirmar] = useState(false);
  const [resumen, setResumen] = useState<ResumenEnvio | null>(null);
  const [copiado, setCopiado] = useState(false);
  const { enviando, error, enviar } = useEnvio();
  const historial = useHistorialEnvios();

  const porId = useMemo(() => new Map(productos.map(p => [p.id, p])), [productos]);
  const lista = useMemo(() => candidatas(productos, q), [productos, q]);
  const pag = usePaginas(lista, q, 24);
  const elegidasProd = elegidas.map(id => porId.get(id)).filter((p): p is Producto => Boolean(p));
  const listo = puedeEnviarSeleccion(elegidas, cantidad);

  const cambiar = (f: () => void) => { f(); setDestinatarios(null); setErrorPrevia(null); setResumen(null); };

  async function verPrevia(): Promise<number | null> {
    setContando(true);
    setErrorPrevia(null);
    try {
      const n = await contarDestinatarios(elegidas, audiencia, llamar);
      setDestinatarios(n);
      return n;
    } catch (e) {
      setErrorPrevia(String((e as Error)?.message ?? e));
      return null;
    } finally {
      setContando(false);
    }
  }

  return (
    <section className="avisar-piezas">
      <div className="encabezado-seccion con-accion">
        <div>
          <h1>Avisar piezas nuevas</h1>
          <p className="muted">Elige {cantidad} piezas y mándalas por WhatsApp como carrusel. Cada tarjeta lleva el botón “Apartar 💜”.</p>
        </div>
        <div className="acciones">
          <button className="btn" onClick={async () => setCopiado(await copiarTexto(MENSAJE_TUTORIAL))}>
            {copiado ? 'Mensaje copiado ✓' : 'Copiar mensaje del tutorial'}
          </button>
        </div>
      </div>

      {resumen && (
        <div className="aviso-ok" role="status">
          <strong>Listo: se mandó a {resumen.enviados} de {resumen.destinatarios} personas.</strong>
          {resumen.detenido && <p>Meta pidió esperar y se detuvo: faltaron {resumen.detenido.faltaron}. Vuelve a intentarlo más tarde.</p>}
          {resumen.fallidos.length > 0 && (
            <details>
              <summary>{resumen.fallidos.length} no se pudieron mandar</summary>
              <ul>{resumen.fallidos.map(f => <li key={f.personaId}>{f.personaId}{f.telefono ? ` (${f.telefono})` : ''}: {f.motivo}</li>)}</ul>
            </details>
          )}
        </div>
      )}

      <div className="avisar-controles">
        <div className="pestanas" role="radiogroup" aria-label="Cuántas piezas">
          {([5, 10] as Cantidad[]).map(n => (
            <button key={n} type="button" role="radio" aria-checked={cantidad === n} className={`nav-boton${cantidad === n ? ' activo' : ''}`}
              onClick={() => cambiar(() => { setCantidad(n); setElegidas(e => e.slice(0, n)); })}>
              {n} piezas
            </button>
          ))}
        </div>
        <label className="campo-en-linea">
          <span>Para quién</span>
          <select value={audiencia} onChange={e => cambiar(() => setAudiencia(e.target.value as Audiencia))} aria-label="Para quién">
            {AUDIENCIAS.map(a => <option key={a.id} value={a.id}>{a.nombre}</option>)}
          </select>
        </label>
      </div>

      <div className="avisar-elegidas">
        <h2>Elegidas <span className={`chip ${listo ? 'ok' : 'pendiente'}`}>{elegidas.length} de {cantidad}</span></h2>
        {elegidasProd.length === 0 ? (
          <p className="muted">Toca las piezas de abajo para elegirlas. La primera es la primera tarjeta.</p>
        ) : (
          <ol className="avisar-orden">
            {elegidasProd.map((p, i) => (
              <li key={p.id}>
                <span className="avisar-num">{i + 1}</span>
                <Miniatura producto={p} className="avisar-mini" alt="" />
                <span className="avisar-nombre"><strong>{p.nombre}</strong><span className="muted">{p.codigo}</span></span>
                <span className="avisar-mover">
                  <button type="button" className="btn mini" aria-label={`Subir ${p.nombre}`} disabled={i === 0} onClick={() => cambiar(() => setElegidas(e => mover(e, p.id, -1)))}>↑</button>
                  <button type="button" className="btn mini" aria-label={`Bajar ${p.nombre}`} disabled={i === elegidasProd.length - 1} onClick={() => cambiar(() => setElegidas(e => mover(e, p.id, 1)))}>↓</button>
                  <button type="button" className="btn mini" onClick={() => cambiar(() => setElegidas(e => e.filter(x => x !== p.id)))}>Quitar</button>
                </span>
              </li>
            ))}
          </ol>
        )}
        <div className="avisar-botones">
          <button type="button" className="btn" disabled={!listo || contando} onClick={() => void verPrevia()}>
            {contando ? 'Contando…' : 'Vista previa'}
          </button>
          <button type="button" className="btn primario" disabled={!listo || contando || enviando}
            onClick={async () => { const n = destinatarios ?? (await verPrevia()); if (n !== null) setConfirmar(true); }}>
            Mandar a las e/l
          </button>
        </div>
        {errorPrevia && <p className="error" role="alert">{errorPrevia}</p>}
        {error && <p className="error" role="alert">{error}</p>}
      </div>

      {listo && destinatarios !== null && (
        <div className="avisar-previa">
          <h2>Vista previa</h2>
          <p className="avisar-costo"><strong>Se mandará a {destinatarios} personas.</strong> Son mensajes de marketing: cada uno tiene costo en Meta.</p>
          <div className="wa-burbuja">
            <p className="wa-texto">{cuerpoCarrusel('Valeria', elegidasProd.length)}</p>
            <div className="wa-carrusel" role="list" aria-label="Tarjetas del carrusel">
              {elegidasProd.map(p => (
                <div key={p.id} className="wa-tarjeta" role="listitem">
                  <Miniatura producto={p} className="wa-foto" alt={p.nombre} />
                  <p>{textoTarjeta(p)}</p>
                  <span className="wa-boton">Apartar 💜</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      <div className="avisar-candidatas">
        <div className="filtros">
          <input type="search" placeholder="Buscar por nombre o código" value={q} onChange={e => setQ(e.target.value)} aria-label="Buscar pieza" />
        </div>
        <p className="muted">{lista.length} piezas del catálogo con existencia · las más nuevas primero</p>
        <ul className="avisar-grid">
          {pag.visibles.map(p => {
            const foto = tieneFoto(p);
            const marcada = elegidas.includes(p.id);
            const lleno = !marcada && elegidas.length >= cantidad;
            return (
              <li key={p.id}>
                <button type="button" className={`avisar-pieza${marcada ? ' marcada' : ''}`} disabled={!foto || lleno} aria-pressed={marcada}
                  onClick={() => cambiar(() => setElegidas(e => alternarEleccion(e, p.id, cantidad)))}>
                  {foto ? <Miniatura producto={p} className="avisar-foto" alt="" /> : <span className="avisar-foto sin-foto" />}
                  <strong>{p.nombre || 'Sin nombre'}</strong>
                  <span className="muted">{p.codigo}</span>
                  <span className="precio">{dinero(p.precioEtiqueta)}</span>
                  {!foto && <span className="avisar-sin-foto">Sin foto: agrégala para poder mandarla</span>}
                  {marcada && <span className="chip ok">#{elegidas.indexOf(p.id) + 1}</span>}
                </button>
              </li>
            );
          })}
        </ul>
        {lista.length > 0 && <Paginas p={pag} />}
      </div>

      <div className="avisar-historial">
        <h2>Últimos envíos</h2>
        {historial === null ? <p className="muted">Cargando…</p> : historial.length === 0 ? <p className="muted">Todavía no hay envíos.</p> : (
          <div className="tabla-scroll">
            <table className="tabla">
              <thead><tr><th>Fecha</th><th>Quién</th><th>Piezas</th><th>Para quién</th><th>Enviados</th><th>Fallidos</th></tr></thead>
              <tbody>
                {historial.map(h => (
                  <tr key={h.id}>
                    <td>{fecha(h.fecha)}</td>
                    <td>{h.porNombre || '—'}</td>
                    <td>{h.productoIds.length}</td>
                    <td>{nombreAudiencia(h.audiencia)}</td>
                    <td>{h.enviados} de {h.destinatarios}</td>
                    <td>{h.fallidos.length}{h.detenido ? ` · faltaron ${h.detenido.faltaron}` : ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {confirmar && destinatarios !== null && (
        <MarcoModal titulo={`¿Mandar a ${destinatarios} personas?`} onCerrar={() => setConfirmar(false)} enviando={enviando} sinConfirmar>
          <p>Se mandarán {elegidas.length} piezas por WhatsApp a <strong>{destinatarios} personas</strong> ({nombreAudiencia(audiencia)}).</p>
          <p className="muted">Son mensajes de marketing: cada uno tiene costo en Meta. No se puede deshacer.</p>
          <div className="avisar-botones">
            <button type="button" className="btn" onClick={() => setConfirmar(false)} disabled={enviando}>Cancelar</button>
            <button type="button" className="btn primario" disabled={enviando} onClick={() => void enviar(async () => {
              const r = await mandarPiezasNuevas(elegidas, audiencia, llamar);
              await registrarEnvioEnBitacora(perfil, elegidas.length, audiencia, r).catch(() => {});
              setResumen(r);
              setConfirmar(false);
              setElegidas([]);
              setDestinatarios(null);
              return null;
            })}>
              {enviando ? 'Mandando…' : `Sí, mandar a ${destinatarios}`}
            </button>
          </div>
          {error && <p className="error" role="alert">{error}</p>}
        </MarcoModal>
      )}
    </section>
  );
}
