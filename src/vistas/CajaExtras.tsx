// Piezas extra de la caja: cambio físico (con su preticket), cambios
// abiertos, garantías (primer y segundo cambio), ticket falso/presupuesto y
// ticket de verificación. La venta misma vive en Vender.tsx.
import { AccionesModal } from './Modal';
import { sonar } from '../caja/sonidos';
import { useState, type FormEvent } from 'react';
import { db } from '../firebase';
import { equipoActual } from '../plataforma';
import type { PerfilUsuario } from '../sesion/perfil';
import type { Producto } from '../pagina/producto';
import { etiquetaVariante, type CoincidenciaCodigo } from '../pagina/producto';
import { decidirCodigo, decidirCoincidencia, type DecisionCodigo } from '../pagina/decidirCodigo';
import { leerMonto } from '../caja/turno';
import { calcularTotales, precioUnitario, type ClienteVenta, type LineaCarrito } from '../venta/carrito';
import { certificadosAEntregar, conPrecioCambio, otraIgual, piezaDeCambio, piezaManual, piezaOtraVariante, valorCambio, type CambioFisico, type PiezaCambio } from '../venta/cambios';
import { puede } from '../sesion/permisos';
import { COL_GARANTIAS, lineasDeGarantia, normalizarFolio, piezaGarantia, piezasDelUltimoCambio, validarCambio, valorPara, type Garantia, type PiezaGarantia } from '../venta/garantias';
import { descartarCambio, guardarCambio } from '../venta/accionesVenta';
import { Fila, RenglonPieza, type AnchoTicket } from '../venta/Ticket';
import { fechaTicket, renglonPieza, alfabetico } from '../venta/ticketFormato';
import { doc, getDoc } from '../datos/firestore';
import { BotonCamara } from '../escaner/EscanerQR';
import { limpiarCodigo } from '../pagina/codigoProducto';
import type { ResultadoPromos } from '../promociones/modelo';
import { CertificadoGarantia } from './CertificadoGarantia';

const MXN = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' });
const dinero = (n: number) => MXN.format(n);
const normal = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();


/** Productos cuyo nombre (o código) tiene todas las palabras escritas. Máximo `limite`. */
export const porNombre = (productos: Producto[], texto: string, limite = 12) => {
  const palabras = normal(texto).split(/\s+/).filter(Boolean);
  if (!palabras.length || normal(texto).length < 3) return [];
  const out: Producto[] = [];
  for (const p of productos) {
    const h = normal(`${p.nombre} ${p.codigo ?? ''}`);
    if (palabras.every(w => h.includes(w))) out.push(p);
    if (out.length >= limite) break;
  }
  return out;
};

const normalTexto = (x: string) => x.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();

/** Campo "código de la pieza": escanear o escribir, y elegir variante si tiene varias. */
export function CampoPieza({ etiqueta, productos, soloConExistencias, onPieza, onOtra, autoFocus }: {
  etiqueta: string;
  productos: Producto[];
  soloConExistencias?: boolean;
  onPieza: (p: Producto, varianteId: string) => void;
  /** Si se da: se puede escribir una talla/medida/color que el artículo no tiene en el inventario. */
  onOtra?: (p: Producto, variante: string) => void;
  autoFocus?: boolean;
}) {
  const [codigo, setCodigo] = useState('');
  const [elegir, setElegir] = useState<Producto | null>(null);
  const [talla, setTalla] = useState('');
  const elegirVariante = (p: Producto, varianteId: string) => { sonar('aceptado'); onPieza(p, varianteId); setElegir(null); setTalla(''); setCodigo(''); };
  const usarOtra = (p: Producto, t: string) => { sonar('aceptado'); onOtra!(p, t.trim()); setElegir(null); setTalla(''); setCodigo(''); };
  const [repetidos, setRepetidos] = useState<CoincidenciaCodigo<Producto>[]>([]);
  const [error, setError] = useState<string | null>(null);
  const tomar = (e: FormEvent) => {
    e.preventDefault();
    buscar(codigo);
  };
  const [porTexto, setPorTexto] = useState(false);
  const buscar = (texto: string) => {
    const d = decidirCodigo(productos, texto, { soloConExistencias, conOtra: !!onOtra });
    if (d.tipo === 'no_encontrado') {
      // Sin código exacto: se busca por nombre.
      const nombres = porNombre(productos, texto);
      if (!nombres.length) { sonar('error'); return setError('No hay ningún producto con ese código ni con ese nombre.'); }
      setError(null);
      setPorTexto(true);
      return setRepetidos(nombres.map(producto => ({ producto, varianteId: null })));
    }
    if (d.tipo === 'repetido') {
      setError(null);
      setPorTexto(false);
      sonar('advertencia');
      return setRepetidos(d.opciones);
    }
    aplicar(d);
  };
  const usar = (p: Producto, varianteId: string | null = null) => aplicar(decidirCoincidencia({ producto: p, varianteId }, { soloConExistencias, conOtra: !!onOtra }));
  const aplicar = (d: DecisionCodigo) => {
    setRepetidos([]);
    if (d.tipo === 'sin_existencia') { sonar('advertencia'); return setError(d.mensaje); }
    setError(null);
    if (d.tipo === 'directo') {
      // Código de una variante (o producto de una sola): entra directo, sin preguntar.
      sonar('aceptado');
      onPieza(d.producto, d.varianteId);
      setCodigo('');
    } else if (d.tipo === 'elegir_variante') { sonar('advertencia'); setTalla(''); setElegir(d.producto); }
  };
  return (
    // data-escaneo: el Enter del lector solo agrega la pieza; no pregunta "¿Guardar?" de la ventana.
    <form className="campo-pieza" onSubmit={tomar} data-escaneo>
      <label className="campo">
        <span>{etiqueta}</span>
        <span className="en-linea">
          <input value={codigo} onChange={e => setCodigo(e.target.value)} placeholder="Escanea, escribe el código o busca por nombre" autoFocus={autoFocus} />
          <BotonCamara titulo={etiqueta} onCodigo={t => { const c = limpiarCodigo(t); setCodigo(c); buscar(c); }} />
          <button className="btn" type="submit">Agregar</button>
        </span>
      </label>
      {repetidos.length > 0 && (
        <div className="variantes-eleccion">
          <span className="muted small">{porTexto ? `Coinciden ${repetidos.length === 12 ? 'más de 12 (escribe más palabras)' : repetidos.length}: ¿cuál es?` : 'Ese código lo tienen varios productos: ¿cuál es?'}</span>
          {repetidos.map(({ producto: p, varianteId }) => {
            const v = varianteId ? p.variantes.find(x => x.id === varianteId) : undefined;
            return <button type="button" key={p.id} className="btn mini" onClick={() => usar(p, varianteId)}>{p.nombre}{v ? ` · ${etiquetaVariante(v)}` : ''}{porTexto && p.codigo ? ` · ${p.codigo}` : ''}</button>;
          })}
        </div>
      )}
      {elegir && (() => {
        const t = normalTexto(talla);
        const todas = elegir.variantes.filter(v => !soloConExistencias || v.stock > 0);
        const exactas = todas.filter(v => [v.talla, v.color, etiquetaVariante(v)].some(x => normalTexto(x) === t));
        const visibles = !t ? todas : exactas.length ? exactas : todas.filter(v => normalTexto(etiquetaVariante(v)).includes(t));
        return (
          <div className="variantes-eleccion">
            <span className="muted small">{elegir.nombre}: elige la talla/medida/color{onOtra ? ' (o escribe una que no esté)' : ''}</span>
            <input type="search" value={talla} onChange={e => setTalla(e.target.value)} autoFocus placeholder="Escribe y presiona Enter" aria-label="Talla, medida o color"
              onKeyDown={e => {
                if (e.key !== 'Enter') return;
                e.preventDefault();
                if (visibles.length === 1 && (exactas.length === 1 || !onOtra)) elegirVariante(elegir, visibles[0].id);
                else if (onOtra && talla.trim() && !exactas.length) usarOtra(elegir, talla);
                else sonar('error');
              }} />
            {visibles.map(v => (
              <button type="button" key={v.id} className="btn mini" onClick={() => elegirVariante(elegir, v.id)}>
                {etiquetaVariante(v) || 'Única'}
              </button>
            ))}
            {onOtra && talla.trim() && !exactas.length && (
              <button type="button" className="btn mini primario" onClick={() => usarOtra(elegir, talla)}>Usar "{talla.trim()}" (no está en el inventario)</button>
            )}
          </div>
        );
      })()}
      {error && <p className="error small">{error}</p>}
    </form>
  );
}

// ------------------------------------------------------------ cambio físico

/** Arma o edita el cambio físico de la e/l. Se guarda abierto hasta cerrar la venta. */
export function CambioFisicoModal({ cliente, inicial, productos, perfil, onGuardado, onCerrar, onImprimir }: {
  cliente: ClienteVenta;
  inicial: { id: string | null; piezas: PiezaCambio[] };
  productos: Producto[];
  perfil: PerfilUsuario;
  onGuardado: (c: { id: string | null; piezas: PiezaCambio[] } | null) => void;
  onCerrar: () => void;
  onImprimir: (piezas: PiezaCambio[]) => void;
}) {
  const [piezas, setPiezas] = useState<PiezaCambio[]>(inicial.piezas);
  const [cuantas, setCuantas] = useState('1');
  const [precioDe, setPrecioDe] = useState<string | null>(null);
  const [precioNuevo, setPrecioNuevo] = useState('');
  const [motivoPrecio, setMotivoPrecio] = useState('');
  const cambiaPrecio = puede(perfil, 'precioCambioFisico');
  // Varias piezas iguales de una vez (cada una queda en su renglón).
  const agregarVarias = (p: PiezaCambio) => {
    const n = Math.max(1, Math.min(50, Math.floor(Number(cuantas) || 1)));
    const ahora = Date.now();
    setPiezas(x => [...x, p, ...Array.from({ length: n - 1 }, (_, i) => otraIgual(p, ahora, i + 1))]);
    setCuantas('1');
  };
  const [manual, setManual] = useState(false);
  const [m, setM] = useState({ nombre: '', precio: '', descuento: '60' , material: 'oro-laminado' });
  const [error, setError] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const total = valorCambio(piezas);

  const sinDuena = !cliente.personaId || cliente.tipo === 'publico';
  async function guardar(imprimir: boolean) {
    // Todavía sin e/l: se queda en la venta y se guarda al elegirla.
    if (sinDuena) {
      if (imprimir) onImprimir(piezas);
      onGuardado({ id: null, piezas });
      return;
    }
    setEnviando(true);
    // El id se fija aquí para que el siguiente guardado actualice el mismo cambio.
    const r = await guardarCambio(db, { id: inicial.id, cliente, piezas }, perfil, equipoActual());
    setEnviando(false);
    if (r.error) return setError(r.error);
    if (imprimir) onImprimir(piezas);
    onGuardado({ id: r.id, piezas });
  }

  return (
    <div className="modal-fondo">
      <div className="modal" role="dialog" aria-modal="true" aria-label="Cambio físico">
        <div className="modal-cabeza">
          <h2>Cambio físico · {sinDuena ? 'sin emprendedora todavía' : cliente.nombre}</h2>
          <div className="modal-cabeza-botones"><div className="modal-ranura" /><button className="btn" onClick={onCerrar} disabled={enviando}>Cerrar sin guardar</button></div>
        </div>
        {sinDuena && <p className="aviso-pendiente small">Puedes armarlo ya. Se guarda a nombre de la emprendedora o líder en cuanto la elijas en la venta (antes de cobrar).</p>}
        <p className="muted small">Solo piezas intactas y con etiqueta. Cada pieza vale su precio de hoy con su descuento. El cambio queda abierto hasta cerrar la venta: se pueden agregar más piezas.</p>
        <label className="campo campo-corto"><span>Piezas iguales</span>
          <input inputMode="numeric" value={cuantas} onChange={e => setCuantas(e.target.value.replace(/\D/g, ''))} aria-label="Cuántas piezas iguales" data-sin-confirmar />
        </label>
        <CampoPieza etiqueta="Pieza que deja" productos={productos} onPieza={(p, v) => agregarVarias(piezaDeCambio(p, v))}
          onOtra={(p, t) => agregarVarias(piezaOtraVariante(p, t))} autoFocus />
        {!manual ? (
          <button className="btn mini" onClick={() => setManual(true)}>La pieza ya no está en el catálogo</button>
        ) : (
          <form className="fila-manual" onSubmit={e => {
            e.preventDefault();
            const precio = leerMonto(m.precio);
            const desc = Number(m.descuento);
            if (!m.nombre.trim() || precio === null || precio <= 0) return setError('Escribe el nombre y el precio etiqueta de la pieza.');
            if (!Number.isFinite(desc) || desc < 0 || desc > 100) return setError('El descuento va de 0 a 100.');
            agregarVarias(piezaManual(m.nombre, precio, desc, m.material || null));
            setM({ nombre: '', precio: '', descuento: m.descuento, material: m.material });
            setError(null);
          }}>
            <input placeholder="Nombre de la pieza" value={m.nombre} onChange={e => setM({ ...m, nombre: e.target.value })} />
            <input placeholder="Precio etiqueta" inputMode="decimal" value={m.precio} onChange={e => setM({ ...m, precio: e.target.value })} />
            <input placeholder="% desc." inputMode="numeric" value={m.descuento} onChange={e => setM({ ...m, descuento: e.target.value })} aria-label="Descuento" />
            <select value={m.material} onChange={e => setM({ ...m, material: e.target.value })} aria-label="Material">
              <option value="oro-laminado">Oro laminado</option>
              <option value="acero-inoxidable">Acero</option>
              <option value="">Otro</option>
            </select>
            <button className="btn" type="submit">Agregar</button>
          </form>
        )}
        <ul className="lineas">
          {[...piezas].reverse().map(p => ( // la última que se marcó, hasta arriba
            <li key={p.clave} className="linea">
              <div className="linea-desc">
                <strong>{p.nombre}{p.variante ? ` · ${p.variante}` : ''}</strong>
                <span className="muted small">{!p.codigo ? 'Fuera de catálogo (no regresa al inventario)' : !p.varianteId ? `${p.codigo} · esa talla/color no está en el inventario (no regresa sola)` : p.codigo} · {dinero(p.precioEtiqueta)}{p.descuento ? ` −${p.descuento}%` : ''}{p.precioCambiado ? ` · precio cambiado (antes ${dinero(p.precioCambiado.antes)}, ${p.precioCambiado.por})` : ''}</span>
                {precioDe === p.clave && (
                  <span className="en-linea">
                    <input inputMode="decimal" value={precioNuevo} onChange={e => setPrecioNuevo(e.target.value)} placeholder="Precio etiqueta" aria-label="Nuevo precio etiqueta" data-sin-confirmar style={{ width: '8em' }} />
                    <input value={motivoPrecio} onChange={e => setMotivoPrecio(e.target.value)} placeholder="Motivo (ej. lo compró a otro precio)" aria-label="Motivo" data-sin-confirmar />
                    <button className="btn mini primario" onClick={() => {
                      const n = leerMonto(precioNuevo);
                      if (n === null || n <= 0) return setError('Escribe el precio etiqueta, como 450 o 450.50.');
                      if (!motivoPrecio.trim()) return setError('Escribe el motivo del cambio de precio.');
                      setPiezas(x => x.map(y => (y.clave === p.clave ? conPrecioCambio(y, n, perfil.nombre, motivoPrecio) : y)));
                      setPrecioDe(null);
                      setError(null);
                    }}>Usar este precio</button>
                    <button className="btn mini" onClick={() => setPrecioDe(null)}>No</button>
                  </span>
                )}
              </div>
              <strong className="linea-importe">{dinero(p.valor)}</strong>
              <span className="acciones-fila">
                {cambiaPrecio && precioDe !== p.clave && <button className="btn mini" onClick={() => { setPrecioDe(p.clave); setPrecioNuevo(String(p.precioEtiqueta)); setMotivoPrecio(p.precioCambiado?.motivo ?? ''); }}>Cambiar precio</button>}
                <button className="btn mini" onClick={() => setPiezas(x => [...x, otraIgual(p)])}>+1 igual</button>
                <button className="btn mini" onClick={() => setPiezas(x => x.filter(y => y.clave !== p.clave))}>Quitar</button>
              </span>
            </li>
          ))}
          {!piezas.length && <li className="muted vacio">Escanea las piezas que deja.</li>}
        </ul>
        <dl className="totales"><dt className="total">A su favor</dt><dd className="total">{dinero(total)}</dd></dl>
        {error && <p className="error" role="alert">{error}</p>}
        <AccionesModal>
          <button className="btn" disabled={enviando || !piezas.length} onClick={() => void guardar(false)}>Guardar</button>
          <button className="btn primario" disabled={enviando || !piezas.length} onClick={() => void guardar(true)}>{enviando ? 'Guardando…' : 'Guardar e imprimir preticket'}</button>
        </AccionesModal>
      </div>
    </div>
  );
}

/** Cambios físicos que siguen abiertos: se retoman al cerrar la venta de esa e/l. */
export function CambiosAbiertosModal({ cambios, perfil, onRetomar, onCerrar }: {
  cambios: CambioFisico[];
  perfil: PerfilUsuario;
  onRetomar: (c: CambioFisico) => void;
  onCerrar: () => void;
}) {
  const [error, setError] = useState<string | null>(null);
  const [busca, setBusca] = useState('');
  const palabras = normal(busca).split(/\s+/).filter(Boolean);
  const visibles = palabras.length
    ? cambios.filter(c => { const h = normal(`${c.cliente.nombre} ${c.cliente.membresia ?? ''}`); return palabras.every(w => h.includes(w)); })
    : cambios;
  return (
    <div className="modal-fondo" onClick={onCerrar}>
      <div className="modal" role="dialog" aria-modal="true" aria-label="Cambios físicos abiertos" onClick={e => e.stopPropagation()}>
        <div className="modal-cabeza">
          <h2>Cambios físicos abiertos</h2>
          <button className="btn" onClick={onCerrar}>Cerrar</button>
        </div>
        {cambios.length > 0 && (
          <input value={busca} onChange={e => setBusca(e.target.value)} placeholder="Buscar por nombre o membresía (MW0001)" aria-label="Buscar cambio por nombre" autoFocus />
        )}
        {error && <p className="error">{error}</p>}
        <ul className="lineas">
          {visibles.map(c => (
            <li key={c.id} className="linea">
              <div className="linea-desc">
                <strong>{c.cliente.nombre}{c.cliente.membresia ? ` · ${c.cliente.membresia}` : ''}</strong>
                <span className="muted small">{c.piezas.length} pieza(s) · {fechaTicket(c.actualizadoEn)} · por {c.creadoPor.nombre}</span>
              </div>
              <strong className="linea-importe">{dinero(valorCambio(c.piezas))}</strong>
              <span className="acciones-fila">
                <button className="btn mini primario" onClick={() => onRetomar(c)}>Retomar</button>
                <button className="btn mini peligro" onClick={async () => {
                  if (!window.confirm(`¿Descartar el cambio físico de ${c.cliente.nombre}? Úsalo solo si se registró por error.`)) return;
                  setError(await descartarCambio(db, c, perfil, equipoActual()));
                }}>Descartar</button>
              </span>
            </li>
          ))}
          {!cambios.length && <li className="muted vacio">No hay cambios físicos abiertos.</li>}
          {cambios.length > 0 && !visibles.length && <li className="muted vacio">Ningún cambio abierto con ese nombre.</li>}
        </ul>
      </div>
    </div>
  );
}

// ------------------------------------------------------------ garantía

/** Garantía desde la caja: primer o segundo cambio. Agrega una línea a la venta. */
export function GarantiaModal({ cliente, productos, onAgregar, onCerrar }: {
  cliente: ClienteVenta;
  productos: Producto[];
  onAgregar: (l: LineaCarrito[], cliente: ClienteVenta) => string | null;
  onCerrar: () => void;
}) {
  const [numero, setNumero] = useState<1 | 2>(1);
  const [folio, setFolio] = useState('');
  const [previa, setPrevia] = useState<Garantia | null>(null);
  const [regresada, setRegresada] = useState<PiezaGarantia | null>(null);
  const [manual, setManual] = useState({ nombre: '', precio: '', descuento: cliente.tipo === 'publico' ? '0' : '60' });
  // Las piezas que se lleva (puede ser más de una).
  const [nuevas, setNuevas] = useState<{ p: Producto; v: string }[]>([]);
  // Segundo cambio: las piezas que regresa (hay que regresar todas las que se llevó).
  const [devueltas, setDevueltas] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [buscando, setBuscando] = useState(false);
  // Certificado que ya existe con ese folio (para "Ver certificado").
  const [existente, setExistente] = useState<Garantia | null>(null);
  const [verCert, setVerCert] = useState(false);

  const clienteG = numero === 2 && previa ? previa.cliente : cliente;
  const valorOriginal = numero === 2 && previa ? previa.valorOriginal : regresada?.valor ?? null;
  const porRegresar = numero === 2 && previa ? piezasDelUltimoCambio(previa) : [];
  const confirmada = numero === 2 && previa ? validarCambio(2, previa, devueltas) === null : false;
  const lineas = nuevas.length && regresada && valorOriginal !== null
    ? lineasDeGarantia(nuevas, normalizarFolio(folio), numero, regresada, valorOriginal, clienteG, porRegresar.length > 1 ? porRegresar : undefined)
    : [];
  const totalNuevas = lineas.reduce((t, l) => t + (l.garantia?.valorNueva ?? 0), 0);
  const diferencia = lineas.reduce((t, l) => t + (l.garantia?.diferencia ?? 0), 0);

  function cambiarNumero(n: 1 | 2) {
    setNumero(n);
    setPrevia(null);
    setRegresada(null);
    setNuevas([]);
    setDevueltas([]);
    setError(null);
    setExistente(null);
  }

  async function buscarFolio() {
    const f = normalizarFolio(folio);
    if (!f) return setError('Escribe el folio del certificado.');
    setBuscando(true);
    try {
      const s = await getDoc(doc(db, COL_GARANTIAS, f));
      const g = s.exists() ? (s.data() as Garantia) : null;
      setExistente(g);
      const err = validarCambio(numero, g, numero === 2 && g ? piezasDelUltimoCambio(g).map(x => x.codigo) : '');
      if (err) return setError(err);
      setError(null);
      if (numero === 2 && g) {
        setPrevia(g);
        setRegresada(g.cambios[g.cambios.length - 1].nueva);
      } else setPrevia(null);
    } catch {
      setError('No se pudo consultar el folio. Revisa la conexión.');
    } finally {
      setBuscando(false);
    }
  }

  // Qué falta (para que siempre se sepa qué sigue).
  const folioOk = numero === 1 ? !!normalizarFolio(folio) : !!previa;
  const regresaOk = numero === 1 ? !!regresada : confirmada;
  const siguiente = !normalizarFolio(folio)
    ? 'Escribe el folio del certificado de garantía.'
    : numero === 2 && !previa
      ? 'Presiona "Buscar" para traer la garantía.'
      : !regresaOk
        ? (numero === 1 ? 'Escanea la pieza que regresa (la defectuosa), a la izquierda.' : `Escanea las piezas que regresa, a la izquierda (${devueltas.length} de ${porRegresar.length}).`)
        : !lineas.length
          ? 'Escanea la pieza que se lleva, a la derecha. Puedes escanear varias.'
          : 'Listo: revisa el total y presiona "Agregar a la venta". Si se lleva otra, escanéala a la derecha.';
  const valorRegresa = valorOriginal ?? 0;

  return (
    <div className="modal-fondo">
      <div className="modal modal-amplio" role="dialog" aria-modal="true" aria-label="Garantía">
        <div className="modal-cabeza">
          <h2>Garantía</h2>
          <div className="modal-cabeza-botones"><div className="modal-ranura" /><button className="btn" onClick={onCerrar}>Cerrar</button></div>
        </div>
        <p className={cliente.tipo === 'publico' ? 'aviso-pendiente small' : 'muted small'}>
          {cliente.tipo === 'publico'
            ? 'Público general (precio etiqueta). Si es emprendedora o líder, elígela primero en la venta para aplicar su descuento.'
            : `Para ${cliente.nombre} (con su descuento de mayoreo).`}
        </p>

        <div className="garantia-folio">
          <nav className="pestanas" aria-label="Tipo de cambio">
            <button className={numero === 1 ? 'nav-boton activo' : 'nav-boton'} onClick={() => cambiarNumero(1)}>Primer cambio</button>
            <button className={numero === 2 ? 'nav-boton activo' : 'nav-boton'} onClick={() => cambiarNumero(2)}>Segundo cambio</button>
          </nav>
          <label className="campo">
            <span>Folio del certificado</span>
            <span className="en-linea">
              <input value={folio} onChange={e => { setFolio(e.target.value); setPrevia(null); setDevueltas([]); setExistente(null); }} autoFocus />
              <button className="btn" onClick={() => void buscarFolio()} disabled={buscando}>{buscando ? 'Revisando…' : numero === 1 ? 'Validar' : 'Buscar'}</button>
              {existente && <button type="button" className="btn" onClick={() => setVerCert(true)}>Ver certificado</button>}
            </span>
          </label>
        </div>

        {verCert && existente && <CertificadoGarantia g={existente} onCerrar={() => setVerCert(false)} />}

        <p className={`garantia-siguiente${lineas.length && regresaOk ? ' listo' : ''}`} role="status">{siguiente}</p>

        <div className="garantia-columnas">
          <section className={`garantia-col${regresaOk ? ' ok' : ''}`}>
            <h3><span className="paso">1</span> Regresa {regresaOk && <span className="chip ok">✓</span>}</h3>
            {numero === 1 ? (
              <>
                {regresada ? (
                  <div className="pieza-garantia">
                    <strong>{regresada.nombre}</strong>
                    <span className="muted small">{regresada.codigo || 'fuera de catálogo'} · vale {dinero(regresada.valor)}</span>
                    <button className="btn mini" onClick={() => setRegresada(null)}>Cambiar</button>
                  </div>
                ) : (
                  <>
                    <CampoPieza etiqueta="Escanea la pieza defectuosa" productos={productos} onPieza={(p, v) => setRegresada(piezaGarantia(p, v, cliente))} />
                    <details className="detalle-manual">
                      <summary className="muted small">Ya no está en el catálogo</summary>
                      <div className="fila-manual">
                        <input placeholder="Nombre" value={manual.nombre} onChange={e => setManual({ ...manual, nombre: e.target.value })} />
                        <input placeholder="Precio etiqueta" inputMode="decimal" value={manual.precio} onChange={e => setManual({ ...manual, precio: e.target.value })} />
                        <input placeholder="% desc." inputMode="numeric" value={manual.descuento} onChange={e => setManual({ ...manual, descuento: e.target.value })} aria-label="Descuento" />
                        <button className="btn" onClick={() => {
                          const precio = leerMonto(manual.precio);
                          const desc = Number(manual.descuento) || 0;
                          if (!manual.nombre.trim() || precio === null || precio <= 0) return setError('Escribe el nombre y el precio etiqueta.');
                          setRegresada({ productoId: null, varianteId: null, codigo: '', nombre: manual.nombre.trim(), variante: '', precioEtiqueta: precio, valor: valorPara({ precioEtiqueta: precio, descuento: desc }, cliente) });
                          setError(null);
                        }}>Usar</button>
                      </div>
                    </details>
                  </>
                )}
              </>
            ) : !previa ? (
              <p className="muted small">Busca el folio para ver qué piezas se llevó en el primer cambio.</p>
            ) : (
              <>
                <p className="muted small">{previa.cliente.nombre} · valor original {dinero(previa.valorOriginal)} (de {previa.cambios[0].regresada.nombre})</p>
                <p className="small">{porRegresar.length > 1 ? `Se llevó ${porRegresar.length} piezas: escanea todas.` : 'Escanea la pieza que se llevó:'}</p>
                <ul className="lista-garantia">
                  {porRegresar.map((x, i) => {
                    const ya = devueltas.filter(c => c.toUpperCase() === x.codigo.toUpperCase()).length > porRegresar.slice(0, i).filter(y => y.codigo === x.codigo).length;
                    return <li key={i} className={ya ? 'hecho' : ''}><span>{ya ? '✓' : '○'}</span> <strong>{x.nombre}</strong> <span className="muted small">{x.codigo}</span></li>;
                  })}
                </ul>
                {!confirmada && (
                  <CampoPieza etiqueta={`Escanea la que regresa (${devueltas.length} de ${porRegresar.length})`} productos={productos} onPieza={p => {
                    const falta = porRegresar.filter(x => x.codigo).map(x => x.codigo.toUpperCase());
                    devueltas.forEach(c => { const k = falta.indexOf(c.toUpperCase()); if (k >= 0) falta.splice(k, 1); });
                    if (!falta.includes(p.codigo.toUpperCase())) return setError(`Esa pieza (${p.codigo}) no es de las que se llevó en el primer cambio, o ya la escaneaste.`);
                    setDevueltas(d => [...d, p.codigo]);
                    setError(null);
                  }} />
                )}
              </>
            )}
            <p className="garantia-subtotal">Valor que se toma: <strong>{dinero(valorRegresa)}</strong></p>
          </section>

          <section className={`garantia-col${lineas.length ? ' ok' : ''}${regresaOk && folioOk ? '' : ' apagada'}`}>
            <h3><span className="paso">2</span> Se lleva {lineas.length > 0 && <span className="chip ok">{lineas.length}</span>}</h3>
            {regresaOk && folioOk ? (
              <CampoPieza etiqueta={nuevas.length ? '+ Escanea otra pieza que se lleva' : 'Escanea la pieza que se lleva'} productos={productos} soloConExistencias onPieza={(p, v) => setNuevas(n => [...n, { p, v }])} />
            ) : <p className="muted small">Primero el folio y lo que regresa.</p>}
            {lineas.length > 0 && (
              <ul className="lista-garantia">
                {[...lineas].reverse().map((l, ri) => {
                  const i = lineas.length - 1 - ri;
                  return (
                    <li key={l.clave}>
                      <span className="pieza-garantia">
                        <strong>{l.nombre}{l.variante ? ` · ${l.variante}` : ''}</strong>
                        <span className="muted small">{l.codigo} · vale {dinero(l.garantia!.valorNueva)}</span>
                      </span>
                      <button className="btn mini" onClick={() => setNuevas(n => n.filter((_, j) => j !== i))}>Quitar</button>
                    </li>
                  );
                })}
              </ul>
            )}
            <p className="garantia-subtotal">Valen en total: <strong>{dinero(totalNuevas)}</strong></p>
          </section>
        </div>

        <div className="garantia-total">
          <span>Se lleva {dinero(totalNuevas)} − regresa {dinero(valorRegresa)}</span>
          <strong>Paga {dinero(diferencia)}</strong>
        </div>
        {lineas.length > 0 && totalNuevas < valorRegresa && <p className="muted small">Lo que se lleva vale menos: no paga nada y lo que sobra no se guarda.</p>}
        {error && <p className="error" role="alert">{error}</p>}
        <AccionesModal>
          <button className="btn primario" disabled={!lineas.length || !normalizarFolio(folio) || (numero === 2 && (!previa || !confirmada))} onClick={async () => {
            if (!lineas.length) return;
            // Se vuelve a validar el folio justo antes de agregarlo.
            const s = await getDoc(doc(db, COL_GARANTIAS, normalizarFolio(folio))).catch(() => null);
            const err = validarCambio(numero, s?.exists() ? (s.data() as Garantia) : null, numero === 2 ? devueltas : regresada?.codigo ?? '');
            if (err) return setError(err);
            const e2 = onAgregar(lineas, clienteG);
            if (e2) setError(e2);
          }}>Agregar a la venta</button>
        </AccionesModal>
      </div>
    </div>
  );
}

// ------------------------------------------------------------ tickets para imprimir

/** Ticket falso / presupuesto: piezas del cambio físico, artículos y cuánto queda a favor o por pagar. */
export function TicketPresupuesto({ cliente, carrito, cambio, saldo, ancho, promos }: {
  cliente: ClienteVenta;
  carrito: LineaCarrito[];
  cambio: PiezaCambio[];
  saldo: number;
  ancho: AnchoTicket;
  /** Promociones que se ven en la caja. */
  promos?: ResultadoPromos;
}) {
  const totales = calcularTotales(carrito, cliente, promos);
  const aFavor = valorCambio(cambio);
  const diferencia = Math.round((totales.total - aFavor) * 100) / 100;
  return (
    <div className={ancho === 58 ? 'ticket t58' : 'ticket'}>
      <div className="t-centro t-fuerte">{carrito.length ? 'PRESUPUESTO' : 'CAMBIO FISICO'}</div>
      <div className="t-centro">No es comprobante de pago</div>
      <div>{fechaTicket(new Date().toISOString())}</div>
      <div className="t-linea" />
      <div className="t-fuerte">Cliente:</div>
      <div>{cliente.nombre.toUpperCase()}</div>
      {cliente.membresia && <div>{cliente.membresia}</div>}
      {cambio.length > 0 && (
        <>
          <div className="t-linea" />
          <div className="t-fuerte">Piezas que deja:</div>
          {alfabetico(cambio).map((p, i) => (
            <div key={i} className="t-art">
              <div>{renglonPieza({ categoria: p.categoria, colorOro: p.colorOro, nombre: p.nombre, variante: p.variante })}</div>
              <Fila izq={`1 PZ x ${MXN.format(p.precioEtiqueta)}${p.descuento ? ` (-${p.descuento}%)` : ''}`} der={MXN.format(p.valor)} />
            </div>
          ))}
          <Fila izq="A tu favor:" der={MXN.format(aFavor)} fuerte />
        </>
      )}
      {carrito.length > 0 && (
        <>
          <div className="t-linea" />
          <div className="t-fuerte">Artículos:</div>
          {alfabetico(carrito).map((l, i) => (
            <div key={i} className="t-art">
              <div>{l.garantia ? 'GARANTIA · ' : ''}<RenglonPieza l={l} /></div>
              <Fila izq={`${l.cantidad} PZ x ${MXN.format(precioUnitario(l, cliente))}`} der={MXN.format(precioUnitario(l, cliente) * l.cantidad)} />
            </div>
          ))}
          {(promos?.aplicadas ?? []).map(a => <Fila key={a.id} izq={`${a.cupon ? `Cupón ${a.cupon}` : 'Promoción'}: ${a.nombre}`} der={`-${MXN.format(a.monto)}`} />)}
          <Fila izq="Total:" der={MXN.format(totales.total)} fuerte />
        </>
      )}
      <div className="t-linea" />
      {cambio.length > 0 && carrito.length > 0 && (
        diferencia >= 0 ? <Fila izq="Por pagar:" der={MXN.format(diferencia)} fuerte /> : <Fila izq="Te queda a favor:" der={MXN.format(-diferencia)} fuerte />
      )}
      {saldo > 0 && <Fila izq="Saldo a favor guardado:" der={MXN.format(saldo)} />}
    </div>
  );
}

/**
 * Precio que sale en el ticket de verificación: SIEMPRE la etiqueta (el equipo
 * busca la pieza por ella). Las piezas de apartado cobran su saldo, así que
 * usan la etiqueta del producto (etiquetaOriginal); si no se encontró, vacío.
 */
export function etiquetaVerificacion(l: Pick<LineaCarrito, 'precioEtiqueta' | 'etiquetaOriginal' | 'apartado'>): number | null {
  if (l.apartado) return l.etiquetaOriginal ?? null;
  return l.etiquetaOriginal ?? l.precioEtiqueta;
}

/** Ticket de verificación: una casilla por cada pieza (no por modelo) y línea para quien verificó. */
export function TicketVerificacion({ cliente, carrito, cambio = [], ancho }: { cliente: ClienteVenta; carrito: LineaCarrito[]; cambio?: PiezaCambio[]; ancho: AnchoTicket }) {
  const piezas = alfabetico(carrito.filter(l => !l.esServicio)).flatMap(l => Array.from({ length: l.cantidad }, () => l));
  const cert = certificadosAEntregar(carrito, cambio);
  return (
    <div className={ancho === 58 ? 'ticket t58' : 'ticket'}>
      <div className="t-centro t-fuerte">TICKET DE VERIFICACION</div>
      <div>{fechaTicket(new Date().toISOString())} · {cliente.nombre}</div>
      <div className="t-espacio" />
      <div>Verificó: ______________________</div>
      <div className="t-linea" />
      {piezas.map((l, i) => (
        <div key={i} className="t-fila t-verifica">
          <span><span className="t-casilla">☐</span> <RenglonPieza l={l} /></span>
          <span>{(() => { const e = etiquetaVerificacion(l); return e === null ? '' : MXN.format(e); })()}</span>
        </div>
      ))}
      <div className="t-linea" />
      <div>Piezas: {piezas.length}</div>
      <div className="t-linea" />
      <div className="t-fuerte">CERTIFICADOS DE GARANTIA A ENTREGAR: {cert.certificados}</div>
      {cert.regresadas > 0 && <div>Oro laminado que se lleva: {cert.oro} - regresó en cambio físico: {cert.regresadas}</div>}
      <div>Entregados: ____ ☐</div>
    </div>
  );
}
