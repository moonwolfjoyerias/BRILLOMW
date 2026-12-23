// Stock: cuánto hay de cada pieza (por variante), poco stock, entradas de
// mercancía, ajustes con motivo e historial de cada pieza.
import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { db } from '../firebase';
import { equipoActual } from '../plataforma';
import type { PerfilUsuario } from '../sesion/perfil';
import { useCatalogo } from '../pagina/useCatalogo';
import { etiquetaVariante, nombreMaterial, type Producto } from '../pagina/producto';
import { filasStock, MOTIVOS_AJUSTE, MOTIVOS_BAJA, NOMBRES_MOVIMIENTO, type FilaStock, type MovimientoStock } from '../stock/modelo';
import { darDeBajaStock, guardarStockMinimo, leerHistorial, moverStock, puedeMoverStock, useStockMinimo } from '../stock/acciones';
import { AccionesModal, MarcoModal, useEnvio } from './Modal';
import { CampoPieza } from './CajaExtras';
import { BotonCamara } from '../escaner/EscanerQR';
import { limpiarCodigo, quitarPrefijoAim } from '../pagina/codigoProducto';
import { esDelAnillo, leerCodigoTalla, tallaFaltante } from '../pagina/codigoTalla';
import { coincidenciasPorCodigo, textoCodigos } from '../pagina/producto';
import { AvisoFaltaTalla } from './AvisoFaltaTalla';
import { fechaTicket } from '../venta/ticketFormato';
import { Miniatura } from './Miniatura';
import { Paginas, usePaginas } from './Paginas';

const normal = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
const ETIQUETA_ESTADO = { agotado: 'Agotado', poco: 'Poco stock', ok: 'Con existencia' } as const;
const CLASE_ESTADO = { agotado: 'agotado', poco: 'pendiente', ok: 'ok' } as const;

type Modal =
  | { tipo: 'entrada'; producto?: Producto; varianteId?: string }
  | { tipo: 'ajuste'; fila: FilaStock }
  | { tipo: 'baja'; fila: FilaStock }
  | { tipo: 'historial'; producto: Producto }
  | { tipo: 'minimo' };

export function Stock({ perfil, productoInicial, embebido = false }: { perfil: PerfilUsuario; productoInicial?: string; embebido?: boolean }) {
  const Titulo = embebido ? 'h2' : 'h1';
  const catalogo = useCatalogo();
  const minimo = useStockMinimo(db);
  const [q, setQ] = useState(productoInicial ?? '');
  const [vista, setVista] = useState<'todo' | 'poco' | 'agotado'>('todo');
  const [modal, setModal] = useState<Modal | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const puede = puedeMoverStock(perfil);

  const productos = catalogo.estado === 'listo' ? catalogo.productos : [];
  const filas = useMemo(() => filasStock(productos, minimo), [productos, minimo]);
  const conteo = { poco: filas.filter(f => f.estado === 'poco').length, agotado: filas.filter(f => f.estado === 'agotado').length };
  // Código de anillo con talla ("ANIX…#8XP"): se ven las tallas de ese anillo.
  const conTalla = useMemo(() => leerCodigoTalla(q), [q]);
  // Código exacto (de una variante, del producto o de un anillo con talla).
  const todas = useMemo(() => coincidenciasPorCodigo(productos, q), [productos, q]);
  const exacto = todas[0] ?? null;
  // Con el código de una variante se ve solo ese renglón (de cada producto que tenga el código).
  const conVariante = todas.some(c => c.varianteId);
  const esCoincidencia = (f: FilaStock) => todas.some(c => c.producto.id === f.producto.id && (!c.varianteId || c.varianteId === f.varianteId));
  const falta = useMemo(() => (conTalla && !exacto ? tallaFaltante(productos, q) : null), [conTalla, exacto, productos, q]);
  const visibles = useMemo(() => {
    const t = normal(quitarPrefijoAim(q));
    const delAnillo = (f: FilaStock) => !!conTalla && (exacto ? f.producto.id === exacto.producto.id && (!exacto.varianteId || f.varianteId === exacto.varianteId) : esDelAnillo(f.producto, conTalla.base));
    return filas
      .filter(f => vista === 'todo' || f.estado === vista)
      .filter(f => !t || (conVariante ? esCoincidencia(f) : delAnillo(f) || normal(`${f.producto.nombre} ${textoCodigos(f.producto)} ${f.variante} ${f.producto.categoria}`).includes(t)))
      .sort((a, b) => a.stock - b.stock || a.producto.nombre.localeCompare(b.producto.nombre, 'es'));
  }, [filas, q, vista, conTalla, exacto, conVariante, todas]);
  const pag = usePaginas(visibles, `${q}|${vista}`);
  const totalPiezas = filas.reduce((s, f) => s + f.stock, 0);

  if (catalogo.estado === 'cargando') return <p className="muted">Cargando existencias…</p>;
  if (catalogo.estado === 'error') return <p className="error">{catalogo.mensaje}</p>;

  return (
    <section>
      <div className="encabezado-seccion con-accion">
        <div>
          <Titulo>Stock</Titulo>
          <p className="muted">{totalPiezas} piezas en {filas.length} variantes · aviso de poco stock con {minimo} o menos</p>
        </div>
        {puede && (
          <AccionesModal>
            <button className="btn" onClick={() => setModal({ tipo: 'minimo' })}>Mínimo: {minimo}</button>
            <button className="btn primario" onClick={() => setModal({ tipo: 'entrada' })}>+ Entrada de mercancía</button>
          </AccionesModal>
        )}
      </div>
      {aviso && <p className="aviso-ok" role="status">{aviso}</p>}
      <nav className="pestanas" aria-label="Ver">
        <button className={vista === 'todo' ? 'nav-boton activo' : 'nav-boton'} onClick={() => setVista('todo')}>Todo</button>
        <button className={vista === 'poco' ? 'nav-boton activo' : 'nav-boton'} onClick={() => setVista('poco')}>Poco stock ({conteo.poco})</button>
        <button className={vista === 'agotado' ? 'nav-boton activo' : 'nav-boton'} onClick={() => setVista('agotado')}>Agotado ({conteo.agotado})</button>
      </nav>
      <div className="filtros-stock en-linea">
        <input type="search" value={q} onChange={e => setQ(e.target.value)} placeholder="Buscar por nombre, código, variante o categoría" aria-label="Buscar" />
        <BotonCamara titulo="Buscar por etiqueta" onCodigo={t => setQ(limpiarCodigo(t))} />
      </div>
      {falta && <AvisoFaltaTalla key={falta.codigo} falta={falta} perfil={perfil} onCerrar={() => setQ('')} />}
      {!visibles.length ? (
        <p className="muted vacio">No hay piezas con ese filtro.</p>
      ) : (
        <div className="tabla-scroll">
          <table className="tabla tabla-stock">
            <thead>
              <tr><th aria-label="Foto" /><th>Código</th><th>Producto</th><th>Variante</th><th className="num">Existencia</th><th>Estado</th><th aria-label="Acciones" /></tr>
            </thead>
            <tbody>
              {pag.visibles.map(f => (
                <tr key={`${f.producto.id}|${f.varianteId}`}>
                  <td><Miniatura producto={f.producto} className="miniatura" ampliable sinCargar={f.stock <= 0} /></td>
                  <td className="mono">{f.producto.codigo}</td>
                  <td>
                    <strong>{f.producto.nombre}</strong>
                    <span className="muted small bloque">{nombreMaterial(f.producto.material)}{f.producto.categoria ? ` · ${f.producto.categoria}` : ''}{f.producto.mostrarEnCatalogo ? '' : ' · solo tienda'}</span>
                  </td>
                  <td>{f.variante}</td>
                  <td className="num"><strong>{f.stock}</strong></td>
                  <td><span className={`chip ${CLASE_ESTADO[f.estado]}`}>{ETIQUETA_ESTADO[f.estado]}</span></td>
                  <td><div className="acciones-fila">
                    {puede && <button className="btn mini" onClick={() => setModal({ tipo: 'entrada', producto: f.producto, varianteId: f.varianteId })}>+ Entrada</button>}
                    {puede && <button className="btn mini" onClick={() => setModal({ tipo: 'ajuste', fila: f })}>Ajustar</button>}
                    {perfil.rol === 'admin' && f.stock > 0 && <button className="btn mini peligro" onClick={() => setModal({ tipo: 'baja', fila: f })}>Dar de baja</button>}
                    <button className="btn mini" onClick={() => setModal({ tipo: 'historial', producto: f.producto })}>Historial</button>
                  </div></td>
                </tr>
              ))}
            </tbody>
          </table>
          <Paginas p={pag} />
        </div>
      )}
      {modal?.tipo === 'entrada' && (
        <EntradaModal productos={productos} inicial={modal} perfil={perfil} onCerrar={() => setModal(null)} onListo={t => { setModal(null); setAviso(t); }} />
      )}
      {modal?.tipo === 'ajuste' && <AjusteModal fila={modal.fila} perfil={perfil} onCerrar={() => setModal(null)} onListo={t => { setModal(null); setAviso(t); }} />}
      {modal?.tipo === 'baja' && <DarBajaModal fila={modal.fila} perfil={perfil} onCerrar={() => setModal(null)} onListo={t => { setModal(null); setAviso(t); }} />}
      {modal?.tipo === 'historial' && <HistorialModal producto={modal.producto} onCerrar={() => setModal(null)} />}
      {modal?.tipo === 'minimo' && <MinimoModal actual={minimo} onCerrar={() => setModal(null)} onListo={t => { setModal(null); setAviso(t); }} />}
    </section>
  );
}

function EntradaModal({ productos, inicial, perfil, onCerrar, onListo }: {
  productos: Producto[];
  inicial: { producto?: Producto; varianteId?: string };
  perfil: PerfilUsuario;
  onCerrar: () => void;
  onListo: (aviso: string) => void;
}) {
  const [elegida, setElegida] = useState<{ p: Producto; v: string } | null>(inicial.producto && inicial.varianteId ? { p: inicial.producto, v: inicial.varianteId } : null);
  const [cantidad, setCantidad] = useState('1');
  const [proveedor, setProveedor] = useState('');
  const [nota, setNota] = useState('');
  const { enviando, error, setError, enviar } = useEnvio();
  const variante = elegida?.p.variantes.find(x => x.id === elegida.v);

  function guardar() {
    if (!elegida) return setError('Escanea o escribe el código de la pieza que llegó.');
    const n = Number(cantidad);
    void enviar(async () => {
      const err = await moverStock(db, { productoId: elegida.p.id, varianteId: elegida.v, tipo: 'entrada', cambio: { sumar: n }, proveedor, nota }, perfil, equipoActual());
      if (!err) onListo(`Entrada guardada: ${n} pza de ${elegida.p.nombre} (${variante ? etiquetaVariante(variante) : ''}).`);
      return err;
    });
  }

  return (
    // Sin <form> aquí: el campo de pieza ya es un formulario (escanear + Enter).
    <MarcoModal titulo="Entrada de mercancía" onCerrar={onCerrar} enviando={enviando}>
      {elegida && variante ? (
        <p className="pieza-elegida">
          <strong>{elegida.p.nombre}</strong> · {etiquetaVariante(variante)} · {elegida.p.codigo}
          <span className="muted small bloque">Hay {variante.stock} hoy.</span>
          <button type="button" className="btn mini" onClick={() => setElegida(null)}>Cambiar pieza</button>
        </p>
      ) : (
        <CampoPieza etiqueta="Pieza que llegó" productos={productos} onPieza={(p, v) => setElegida({ p, v })} autoFocus />
      )}
      <div className="rejilla-form">
        <label className="campo"><span>Cantidad *</span><input inputMode="numeric" value={cantidad} onChange={e => setCantidad(e.target.value)} /></label>
        <label className="campo ancho-2"><span>Proveedor (opcional)</span><input value={proveedor} onChange={e => setProveedor(e.target.value)} /></label>
        <label className="campo ancho-3"><span>Nota (opcional)</span><input value={nota} onChange={e => setNota(e.target.value)} placeholder="Ej. factura 1234" /></label>
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      <AccionesModal>
        <button type="button" className="btn primario" disabled={enviando} onClick={guardar}>{enviando ? 'Guardando…' : 'Guardar entrada'}</button>
      </AccionesModal>
    </MarcoModal>
  );
}

function AjusteModal({ fila, perfil, onCerrar, onListo }: { fila: FilaStock; perfil: PerfilUsuario; onCerrar: () => void; onListo: (aviso: string) => void }) {
  const [modo, setModo] = useState<'contar' | 'restar' | 'sumar'>('contar');
  const [valor, setValor] = useState(String(fila.stock));
  const [motivo, setMotivo] = useState<string>('Conteo físico');
  const [nota, setNota] = useState('');
  const { enviando, error, setError, enviar } = useEnvio();
  const n = Number(valor);
  const queda = modo === 'contar' ? n : modo === 'sumar' ? fila.stock + n : fila.stock - n;

  function guardar(e: FormEvent) {
    e.preventDefault();
    if (!Number.isInteger(n) || n < 0) return setError('Escribe un número entero, 0 o más.');
    const cambio = modo === 'contar' ? { fijar: n } : { sumar: modo === 'sumar' ? n : -n };
    void enviar(async () => {
      const err = await moverStock(db, { productoId: fila.producto.id, varianteId: fila.varianteId, tipo: 'ajuste', cambio, motivo, nota }, perfil, equipoActual());
      if (!err) onListo(`Existencia de ${fila.producto.nombre} (${fila.variante}) ajustada: ${fila.stock} → ${queda}.`);
      return err;
    });
  }

  return (
    <MarcoModal titulo={`Ajustar existencia · ${fila.producto.nombre}`} onCerrar={onCerrar} enviando={enviando} onEnviar={guardar}>
      <p className="muted">{fila.variante} · {fila.producto.codigo} · hoy hay <strong>{fila.stock}</strong></p>
      <nav className="pestanas" aria-label="Tipo de ajuste">
        {(['contar', 'restar', 'sumar'] as const).map(m => (
          <button type="button" key={m} className={modo === m ? 'nav-boton activo' : 'nav-boton'} onClick={() => { setModo(m); setValor(m === 'contar' ? String(fila.stock) : '1'); }}>
            {m === 'contar' ? 'Conteo físico (hay…)' : m === 'restar' ? 'Quitar piezas' : 'Agregar piezas'}
          </button>
        ))}
      </nav>
      <div className="rejilla-form">
        <label className="campo"><span>{modo === 'contar' ? 'Piezas que hay' : 'Cuántas'}</span><input inputMode="numeric" value={valor} onChange={e => setValor(e.target.value)} autoFocus /></label>
        <label className="campo ancho-2">
          <span>Motivo *</span>
          <select value={motivo} onChange={e => setMotivo(e.target.value)}>
            {MOTIVOS_AJUSTE.map(m => <option key={m} value={m}>{m}</option>)}
          </select>
        </label>
        <label className="campo ancho-3"><span>Nota{motivo === 'Otro' ? ' *' : ' (opcional)'}</span><input value={nota} onChange={e => setNota(e.target.value)} /></label>
      </div>
      {Number.isInteger(n) && n >= 0 && <p className={queda < 0 ? 'error' : 'muted'}>Queda en: <strong>{queda}</strong></p>}
      {error && <p className="error" role="alert">{error}</p>}
      <AccionesModal>
        <button type="submit" className="btn primario" disabled={enviando}>{enviando ? 'Guardando…' : 'Guardar ajuste'}</button>
      </AccionesModal>
    </MarcoModal>
  );
}

function DarBajaModal({ fila, perfil, onCerrar, onListo }: { fila: FilaStock; perfil: PerfilUsuario; onCerrar: () => void; onListo: (aviso: string) => void }) {
  const [cantidad, setCantidad] = useState('1');
  const [motivo, setMotivo] = useState<typeof MOTIVOS_BAJA[number]>('Pérdida');
  const [nota, setNota] = useState('');
  const { enviando, error, setError, enviar } = useEnvio();
  const n = Number(cantidad);
  const quedan = fila.stock - n;

  function guardar(e: FormEvent) {
    e.preventDefault();
    if (!Number.isInteger(n) || n < 1) return setError('Escribe una cantidad entera mayor a cero.');
    if (n > fila.stock) return setError(`Solo hay ${fila.stock} pieza${fila.stock === 1 ? '' : 's'} en esta variante.`);
    if (!nota.trim()) return setError('Escribe una nota que describa la pérdida o el daño.');
    const notaLimpia = nota.trim();
    const textoCantidad = `${n} pieza${n === 1 ? '' : 's'}`;
    if (!window.confirm(`¿Confirmas dar de baja ${textoCantidad} de ${fila.producto.nombre} (${fila.variante}) por ${motivo.toLowerCase()}? Quedarán ${quedan}. La baja se registrará en el historial.`)) return;
    void enviar(async () => {
      const err = await darDeBajaStock(db, { productoId: fila.producto.id, varianteId: fila.varianteId, cantidad: n, motivo, nota: notaLimpia }, perfil, equipoActual());
      if (!err) onListo(`Baja registrada: ${textoCantidad} de ${fila.producto.nombre} (${fila.variante}) por ${motivo.toLowerCase()}. Quedan ${quedan}.`);
      return err;
    });
  }

  return (
    <MarcoModal titulo={`Dar de baja · ${fila.producto.nombre}`} onCerrar={onCerrar} enviando={enviando} onEnviar={guardar} sinConfirmarGuardar>
      <p className="muted">{fila.variante} · {fila.producto.codigo} · existencia actual: <strong>{fila.stock}</strong></p>
      <div className="rejilla-form">
        <label className="campo"><span>Cantidad *</span><input inputMode="numeric" value={cantidad} onChange={e => { setCantidad(e.target.value); setError(null); }} /></label>
        <label className="campo ancho-2"><span>Motivo *</span>
          <select value={motivo} onChange={e => { setMotivo(e.target.value as typeof motivo); setError(null); }}>
            {MOTIVOS_BAJA.map(m => <option key={m} value={m}>{m}</option>)}
          </select>
        </label>
        <label className="campo ancho-3"><span>Nota obligatoria *</span><textarea rows={3} maxLength={300} value={nota} onChange={e => { setNota(e.target.value); setError(null); }} placeholder="Describe qué ocurrió" /></label>
      </div>
      {Number.isInteger(n) && n > 0 && n <= fila.stock && <p className="muted">Quedarán <strong>{quedan}</strong> piezas en esta variante.</p>}
      {error && <p className="error" role="alert">{error}</p>}
      <AccionesModal>
        <button type="submit" className="btn peligro-lleno" disabled={enviando}>{enviando ? 'Registrando…' : 'Confirmar baja'}</button>
      </AccionesModal>
    </MarcoModal>
  );
}

export function HistorialModal({ producto, onCerrar }: { producto: Producto; onCerrar: () => void }) {
  const [movs, setMovs] = useState<(MovimientoStock & { id: string })[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [variante, setVariante] = useState('');
  useEffect(() => {
    let vivo = true;
    leerHistorial(db, producto.id).then(m => vivo && setMovs(m)).catch(() => vivo && setError('No se pudo leer el historial. Revisa la conexión.'));
    return () => { vivo = false; };
  }, [producto.id]);
  const lista = (movs ?? []).filter(m => !variante || m.varianteId === variante);
  return (
    <MarcoModal titulo={`Historial · ${producto.nombre}`} onCerrar={onCerrar}>
      <p className="muted">{producto.codigo} · hoy: {producto.variantes.map(v => `${etiquetaVariante(v)} ${v.stock}`).join(' · ')}</p>
      {producto.variantes.length > 1 && (
        <select value={variante} onChange={e => setVariante(e.target.value)} aria-label="Variante">
          <option value="">Todas las variantes</option>
          {producto.variantes.map(v => <option key={v.id} value={v.id}>{etiquetaVariante(v)}</option>)}
        </select>
      )}
      {error && <p className="error">{error}</p>}
      {!movs && !error && <p className="muted">Cargando…</p>}
      {movs && !lista.length && <p className="muted">Sin movimientos registrados todavía. (Se registran desde que se agregó Stock.)</p>}
      {lista.length > 0 && (
        <ul className="lineas historial-stock">
          {lista.map(m => (
            <li key={m.id} className="linea">
              <div>
                <strong>{NOMBRES_MOVIMIENTO[m.tipo] ?? m.tipo}{m.motivo ? ` · ${m.motivo}` : ''}</strong>
                <span className="muted small bloque">
                  {fechaTicket(m.fecha)} · {m.variante} · {m.por}{m.referencia ? ` · ${m.referencia}` : ''}{m.proveedor ? ` · ${m.proveedor}` : ''}{m.nota ? ` · ${m.nota}` : ''}
                </span>
              </div>
              <span className="linea-importe">
                <strong className={m.cantidad < 0 ? 'peligro-texto' : 'ok-texto'}>{m.cantidad > 0 ? '+' : ''}{m.cantidad}</strong>
                {m.antes != null && m.despues != null && <span className="muted small bloque">{m.antes} → {m.despues}</span>}
              </span>
            </li>
          ))}
        </ul>
      )}
    </MarcoModal>
  );
}

function MinimoModal({ actual, onCerrar, onListo }: { actual: number; onCerrar: () => void; onListo: (aviso: string) => void }) {
  const [valor, setValor] = useState(String(actual));
  const { enviando, error, enviar } = useEnvio();
  return (
    <MarcoModal
      titulo="Aviso de poco stock"
      onCerrar={onCerrar}
      enviando={enviando}
      onEnviar={e => {
        e.preventDefault();
        void enviar(async () => {
          const err = await guardarStockMinimo(db, Number(valor));
          if (!err) onListo(`Ahora se avisa con ${valor} pieza(s) o menos.`);
          return err;
        });
      }}
    >
      <label className="campo"><span>Avisar cuando una variante tenga esta cantidad o menos</span><input inputMode="numeric" value={valor} onChange={e => setValor(e.target.value)} autoFocus /></label>
      {error && <p className="error" role="alert">{error}</p>}
      <AccionesModal><button type="submit" className="btn primario" disabled={enviando}>{enviando ? 'Guardando…' : 'Guardar'}</button></AccionesModal>
    </MarcoModal>
  );
}
