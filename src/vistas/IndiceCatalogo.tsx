// Índice del catálogo (solo Administración):
// - "Revisar índice del catálogo" (Inventario) y una revisión automática al
//   día cuando Admin abre BRILLO. Si falla, aviso visible (nunca en silencio).
// - "Productos duplicados": al terminar la revisión, si hay productos con el
//   mismo código, se abre el modal para elegir cuál se queda.
// - "Reparar fotos que no se ven": pasa aparte las fotos que quedaron dentro
//   del producto (sin fotosIds), para que Catálogo, Productos y la página las vean.
// - "Recuperar fotos de duplicados": copia las fotos de los respaldos a los
//   productos que se quedaron sin fotos al resolver un duplicado.
// - "Juntar tallas": anillos separados en un producto por talla
//   ("ANIX…#7XP", "ANIX…#8XP") se juntan en uno con una variante por talla.
// - "Pasar códigos de talla a su variante": el código viejo de cada anillo
//   juntado ("ANIX…#8XP") que quedó en sus códigos extra pasa al código de
//   su variante. Vista previa primero; solo al confirmar escribe.
// - "Regenerar catálogo público": arma catalogoPublico desde productos (lo
//   crea si no existe), igual que el botón de la página.
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { db } from '../firebase';
import { equipoActual } from '../plataforma';
import type { PerfilUsuario } from '../sesion/perfil';
import { useCatalogo } from '../pagina/useCatalogo';
import { revisarIndiceCatalogo, textoResultado } from '../pagina/revisarIndice';
import { regenerarCatalogoPublico } from '../pagina/catalogoPublico';
import { buscarFotosPorRecuperar, fichaDuplicado, gruposDuplicados, propuestoQueda, motivoNoEliminar, recuperarFotos, resolverDuplicado, usoDeProducto, type FotosPorRecuperar, type UsoProducto } from '../pagina/duplicados';
import type { Producto } from '../pagina/producto';
import { olvidarFotos } from '../pagina/fotosProducto';
import { buscarFotosDentro, repararFotos, type FotosPorReparar, type ResultadoReparacion } from '../pagina/repararFotos';
import { AccionesModal, MarcoModal } from './Modal';
import { fotosDe, gruposTallas, planJuntar, type GrupoTallas } from '../pagina/juntarTallas';
import { juntarTallas, pasarCodigosTalla } from '../pagina/tallas';
import { planCodigosTalla } from '../pagina/codigosTallaVariante';
import { etiquetaVariante } from '../pagina/producto';

// ------------------------------------------------------------ estado compartido

interface Estado {
  corriendo: boolean;
  avance: string | null;
  /** Último resultado (texto) y si fue error. */
  mensaje: string | null;
  error: boolean;
  /** El modal de duplicados está abierto. */
  duplicados: boolean;
  /** El modal de recuperar fotos está abierto. */
  recuperar: boolean;
  /** El modal de reparar fotos está abierto. */
  reparar: boolean;
  /** El modal de juntar tallas está abierto. */
  tallas: boolean;
  /** El modal de pasar códigos de talla a su variante está abierto. */
  codigosTalla: boolean;
}
let estado: Estado = { corriendo: false, avance: null, mensaje: null, error: false, duplicados: false, recuperar: false, reparar: false, tallas: false, codigosTalla: false };
const oyentes = new Set<() => void>();
const cambiar = (c: Partial<Estado>) => { estado = { ...estado, ...c }; oyentes.forEach(f => f()); };
const useEstado = () => useSyncExternalStore(f => { oyentes.add(f); return () => oyentes.delete(f); }, () => estado, () => estado);

/** Solo lectura (pruebas): qué ventanas están abiertas y si corre algo. */
export const estadoIndice = (): Readonly<Estado> => estado;
export const abrirDuplicados = () => cambiar({ duplicados: true });
export const abrirRecuperarFotos = () => cambiar({ recuperar: true });
export const abrirRepararFotos = () => cambiar({ reparar: true });
export const abrirJuntarTallas = () => cambiar({ tallas: true });
export const abrirCodigosTalla = () => cambiar({ codigosTalla: true });

/** Corre la revisión completa. `abrirSiHay`: al terminar, abre el modal si hay duplicados. */
export async function correrRevision(abrirSiHay = true): Promise<void> {
  if (estado.corriendo) return;
  cambiar({ corriendo: true, avance: 'Leyendo el catálogo…', mensaje: null, error: false });
  const r = await revisarIndiceCatalogo(db, { alAvanzar: (h, t) => cambiar({ avance: `Escribiendo el índice… ${h} de ${t}` }) });
  if (!r.ok) { cambiar({ corriendo: false, avance: null, mensaje: `No se pudo revisar el índice del catálogo. ${r.error}`, error: true }); return; }
  const hayDuplicados = gruposDuplicados([...r.productos].map(([id, d]) => ({ id, codigo: String(d.codigo ?? '') }))).length > 0;
  cambiar({
    corriendo: false,
    avance: null,
    error: false,
    mensaje: `Índice del catálogo revisado: ${textoResultado(r)}.${r.omitidos.length ? ` ${r.omitidos.length} producto(s) con un id que no se puede indexar: ${r.omitidos.slice(0, 5).join(', ')}.` : ''}${r.publico ? ` ${r.publico}` : ''}`,
    duplicados: abrirSiHay && hayDuplicados ? true : estado.duplicados
  });
}

/** "Regenerar catálogo público": lo arma desde productos y lo crea si no existe. */
export async function correrRegenerarPublico(): Promise<void> {
  if (estado.corriendo) return;
  cambiar({ corriendo: true, avance: 'Armando el catálogo público…', mensaje: null, error: false });
  const r = await regenerarCatalogoPublico(db, { crear: true });
  if (!r.ok) { cambiar({ corriendo: false, avance: null, mensaje: r.error, error: true }); return; }
  cambiar({ corriendo: false, avance: null, error: false, mensaje: r.omitido ? 'No había nada que regenerar.' : `Catálogo público regenerado: ${r.total} pieza${r.total === 1 ? '' : 's'} en ${r.partes} parte${r.partes === 1 ? '' : 's'} (${r.kb} KB).` });
}

const CLAVE_DIA = 'brillo.revisionIndice';
const hoyMx = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Mexico_City' });

/** Una revisión al día cuando Admin abre BRILLO (si falla, queda el aviso visible). */
export function useRevisionDiaria(perfil: PerfilUsuario) {
  useEffect(() => {
    if (perfil.rol !== 'admin') return;
    let hecha = '';
    try { hecha = localStorage.getItem(CLAVE_DIA) ?? ''; } catch { /* sin almacenamiento: se corre igual */ }
    if (hecha === hoyMx()) return;
    const t = setTimeout(() => {
      void correrRevision().then(() => {
        if (!estado.error) { try { localStorage.setItem(CLAVE_DIA, hoyMx()); } catch { /* noop */ } }
      });
    }, 15000);
    return () => clearTimeout(t);
  }, [perfil.rol]);
}

// ------------------------------------------------------------ aviso y botones

/** Aviso arriba de todo (solo Admin): avance, resultado o error de la revisión, y el modal de duplicados. */
export function AvisoIndice({ perfil }: { perfil: PerfilUsuario }) {
  const e = useEstado();
  if (perfil.rol !== 'admin') return null;
  return (
    <>
      {e.corriendo && <p className="aviso-indice" role="status">⟳ {e.avance}</p>}
      {!e.corriendo && e.mensaje && (
        <div className={`aviso-indice${e.error ? ' error-indice' : ''}`} role={e.error ? 'alert' : 'status'}>
          <span>{e.error ? '⚠ ' : ''}{e.mensaje}</span>
          <span className="acciones izquierda sin-margen">
            {e.error && <button className="btn mini" onClick={() => void correrRevision()}>Reintentar</button>}
            <button className="btn mini" onClick={() => cambiar({ mensaje: null, error: false })}>Cerrar</button>
          </span>
        </div>
      )}
      {e.duplicados && <ModalDuplicados perfil={perfil} onCerrar={() => cambiar({ duplicados: false })} />}
      {e.recuperar && <ModalRecuperarFotos perfil={perfil} onCerrar={() => cambiar({ recuperar: false })} />}
      {e.reparar && <ModalRepararFotos perfil={perfil} onCerrar={() => cambiar({ reparar: false })} />}
      {e.tallas && <ModalJuntarTallas perfil={perfil} onCerrar={() => cambiar({ tallas: false })} />}
      {e.codigosTalla && <ModalCodigosTalla perfil={perfil} onCerrar={() => cambiar({ codigosTalla: false })} />}
    </>
  );
}

/**
 * Herramientas para resolver problemas del inventario. Cada una con su permiso
 * (hoy todas son de Administración) y una línea de para qué sirve. Abren lo
 * mismo que antes: los avisos de avance y las ventanas viven en AvisoIndice,
 * así que siguen aunque se cierre "Resolver problemas de inventario".
 */
export interface HerramientaIndice { id: string; texto: string; ayuda: string; puede: (perfil: PerfilUsuario) => boolean; usaRevision: boolean; abrir: () => void }
const soloAdmin = (perfil: PerfilUsuario) => perfil.rol === 'admin';
export const HERRAMIENTAS_INDICE: HerramientaIndice[] = [
  { id: 'indice', texto: 'Revisar índice del catálogo', ayuda: 'Vuelve a armar el índice para que todas las piezas aparezcan en las búsquedas.', puede: soloAdmin, usaRevision: true, abrir: () => void correrRevision() },
  { id: 'duplicados', texto: 'Productos duplicados', ayuda: 'Productos con el mismo código: eliges cuál se queda.', puede: soloAdmin, usaRevision: false, abrir: abrirDuplicados },
  { id: 'tallas', texto: 'Juntar tallas', ayuda: 'Anillos dados de alta uno por talla se juntan en un producto con sus tallas.', puede: soloAdmin, usaRevision: false, abrir: abrirJuntarTallas },
  { id: 'codigosTalla', texto: 'Pasar códigos de talla a su variante', ayuda: 'El código viejo con talla (…#8XP) queda como código de su variante.', puede: soloAdmin, usaRevision: false, abrir: abrirCodigosTalla },
  { id: 'reparar', texto: 'Reparar fotos que no se ven', ayuda: 'Pasa aparte las fotos guardadas dentro del producto para que se vean en todos lados.', puede: soloAdmin, usaRevision: false, abrir: abrirRepararFotos },
  { id: 'recuperar', texto: 'Recuperar fotos de duplicados', ayuda: 'Copia las fotos de los respaldos a productos que se quedaron sin foto.', puede: soloAdmin, usaRevision: false, abrir: abrirRecuperarFotos },
  { id: 'publico', texto: 'Regenerar catálogo público', ayuda: 'Vuelve a armar el catálogo que ve la página (lo crea si no existe).', puede: soloAdmin, usaRevision: true, abrir: () => void correrRegenerarPublico() }
];
export const herramientasDe = (perfil: PerfilUsuario) => HERRAMIENTAS_INDICE.filter(h => h.puede(perfil));

/** "Resolver problemas de inventario": un botón que abre las herramientas (solo si tiene permiso para alguna). */
export function BotonResolverProblemas({ perfil }: { perfil: PerfilUsuario }) {
  const e = useEstado();
  const [abierto, setAbierto] = useState(false);
  const lista = herramientasDe(perfil);
  if (!lista.length) return null;
  return (
    <>
      <button className="btn" onClick={() => setAbierto(true)}>{e.corriendo ? '⟳ Resolver problemas de inventario' : 'Resolver problemas de inventario'}</button>
      {abierto && (
        <MarcoModal titulo="Resolver problemas de inventario" onCerrar={() => setAbierto(false)} sinConfirmar clase="modal-amplio">
          <p className="muted small">Herramientas para cuando algo no cuadra en el catálogo. El avance se sigue viendo arriba aunque cierres esta ventana.</p>
          {e.corriendo && <p className="aviso-indice" role="status">⟳ {e.avance}</p>}
          <ul className="herramientas-inventario">
            {lista.map(h => (
              <li key={h.id}>
                <button className="btn" disabled={h.usaRevision && e.corriendo} onClick={() => { h.abrir(); setAbierto(false); }}>
                  {h.id === 'indice' && e.corriendo ? 'Revisando índice…' : h.texto}
                </button>
                <span className="muted small">{h.ayuda}</span>
              </li>
            ))}
          </ul>
        </MarcoModal>
      )}
    </>
  );
}


// ------------------------------------------------------------ códigos de talla a su variante

export function ModalCodigosTalla({ perfil, onCerrar }: { perfil: PerfilUsuario; onCerrar: () => void }) {
  const catalogo = useCatalogo();
  const plan = useMemo(() => (catalogo.estado === 'listo' ? planCodigosTalla(catalogo.productos) : []), [catalogo]);
  const [enviando, setEnviando] = useState(false);
  const [resultado, setResultado] = useState<{ ok: boolean; texto: string } | null>(null);

  async function pasar() {
    setEnviando(true); setResultado(null);
    const r = await pasarCodigosTalla(db, plan, perfil, equipoActual());
    setEnviando(false);
    setResultado('error' in r ? { ok: false, texto: r.error } : { ok: true, texto: `Listo: se pasaron ${r.pasados} código${r.pasados === 1 ? '' : 's'} a su variante en ${r.productos} anillo${r.productos === 1 ? '' : 's'}. Las existencias no cambiaron.` });
  }

  return (
    <MarcoModal titulo="Pasar códigos de talla a su variante" onCerrar={onCerrar} clase="modal-amplio" sinConfirmar>
      <p className="muted small">
        Anillos que se juntaron por tallas y cuyo código viejo con talla (por ejemplo ANIX001258088#8XP) quedó en los códigos extra y no en su variante.
        Al pasarlo, ese código queda como el código de la variante de su talla. No cambian existencias, precios ni ventas. Las etiquetas se siguen leyendo igual.
      </p>
      {catalogo.estado !== 'listo' ? <p className="muted">Cargando catálogo…</p>
        : resultado?.ok ? null
          : !plan.length ? <p className="aviso-ok">No hay códigos de talla por pasar.</p>
            : (
              <>
                <p className="small"><strong>Vista previa:</strong> {plan.length} código{plan.length === 1 ? '' : 's'} en {new Set(plan.map(c => c.productoId)).size} anillo{new Set(plan.map(c => c.productoId)).size === 1 ? '' : 's'}. Aún no se ha guardado nada.</p>
                <div className="tabla-scroll">
                  <table className="tabla">
                    <thead><tr><th>Anillo</th><th>Código</th><th>Talla</th></tr></thead>
                    <tbody>
                      {plan.map(c => <tr key={`${c.productoId}-${c.varianteId}`}><td>{c.nombre}</td><td className="mono">{c.codigo}</td><td>{c.talla}</td></tr>)}
                    </tbody>
                  </table>
                </div>
              </>
            )}
      {resultado && <p className={resultado.ok ? 'aviso-ok' : 'error'} role={resultado.ok ? 'status' : 'alert'}>{resultado.texto}</p>}
      {!resultado?.ok && plan.length > 0 && (
        <AccionesModal>
          <button className="btn primario" onClick={() => void pasar()} disabled={enviando}>{enviando ? 'Pasando…' : `Pasar ${plan.length} código${plan.length === 1 ? '' : 's'}`}</button>
        </AccionesModal>
      )}
    </MarcoModal>
  );
}

// ------------------------------------------------------------ juntar tallas

export function ModalJuntarTallas({ perfil, onCerrar }: { perfil: PerfilUsuario; onCerrar: () => void }) {
  const catalogo = useCatalogo();
  const grupos = useMemo(() => (catalogo.estado === 'listo' ? gruposTallas(catalogo.productos) : []), [catalogo]);
  // Lo ya juntado (el grupo desaparece de la lista al actualizarse el catálogo).
  const [hechos, setHechos] = useState<string[]>([]);
  return (
    <MarcoModal titulo="Juntar tallas" onCerrar={onCerrar} clase="modal-amplio" sinConfirmar>
      <p className="muted small">
        Anillos dados de alta como un producto por talla (mismo código sin "#talla", por ejemplo ANIX001258088#7XP y ANIX001258088#8XP).
        Al juntarlos queda un solo producto con una variante por talla, con su existencia y su código. Los que se van se guardan en un respaldo
        y se eliminan; la existencia total no cambia. Las ventas, apartados y pedidos de antes se quedan como están.
      </p>
      {catalogo.estado !== 'listo' ? <p className="muted">Cargando catálogo…</p>
        : !grupos.length ? <p className={hechos.length ? 'muted small' : 'aviso-ok'}>No hay {hechos.length ? 'más ' : ''}anillos separados por talla.</p>
          : <p className="small"><strong>{grupos.length}</strong> anillo{grupos.length === 1 ? '' : 's'} por juntar.</p>}
      {hechos.map((t, i) => <p key={i} className="aviso-ok" role="status">{t}</p>)}
      {grupos.map(g => <GrupoJuntar key={g.base} grupo={g} perfil={perfil} onListo={t => setHechos(h => [...h, t])} />)}
    </MarcoModal>
  );
}

export function GrupoJuntar({ grupo, perfil, onListo }: { grupo: GrupoTallas; perfil: PerfilUsuario; onListo?: (texto: string) => void }) {
  const [quedaId, setQuedaId] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const [resultado, setResultado] = useState<{ ok: boolean; texto: string } | null>(null);
  // Ids nuevos solo si dos variantes traen el mismo (la vista previa no guarda nada).
  const plan = useMemo(() => { let n = 0; return planJuntar(grupo, quedaId, () => `v-nueva-${n++}`); }, [grupo, quedaId]);
  const precios = [...new Set(grupo.productos.map(p => p.precioEtiqueta))];

  async function juntar() {
    setEnviando(true); setResultado(null);
    const err = await juntarTallas(db, grupo, plan.queda.id, perfil, equipoActual()).catch((e: unknown) => `No se juntó nada: ${String((e as Error)?.message ?? e)}`);
    setEnviando(false);
    const texto = err ?? `Listo: "${plan.nombre}" (${plan.base}) quedó con ${plan.tallas.length} tallas y ${plan.total} pieza${plan.total === 1 ? '' : 's'}; se eliminaron ${plan.salen.length} producto${plan.salen.length === 1 ? '' : 's'} (con respaldo).`;
    setResultado({ ok: !err, texto });
    if (!err) onListo?.(texto);
  }

  return (
    <section className="grupo-duplicado">
      <h3>Anillo <code>{grupo.base}</code></h3>
      <p className="small"><strong>Producto que queda</strong> (propuesto: el que tiene más fotos)</p>
      <div className="duplicados-lado">
        {grupo.productos.map(p => (
          <label key={p.id} className={`duplicado-ficha${p.id === plan.queda.id ? ' queda' : ''}`}>
            <span className="duplicado-elegir">
              <input type="radio" name={`tallas-${grupo.base}`} checked={p.id === plan.queda.id} onChange={() => setQuedaId(p.id)} disabled={enviando || resultado?.ok} /> {p.id === plan.queda.id ? 'Se queda' : 'Se va'}
            </span>
            <dl className="datos">
              <dt>Código</dt><dd className="mono">{p.codigo}</dd>
              <dt>Nombre</dt><dd><strong>{p.nombre}</strong></dd>
              <dt>Precio</dt><dd>{dinero(p.precioEtiqueta)}</dd>
              <dt>Existencia</dt><dd>{p.variantes.map(v => `${etiquetaVariante(v)}: ${v.stock}`).join(' · ')}</dd>
              <dt>Fotos</dt><dd>{fotosDe(p) || 'No'}</dd>
            </dl>
          </label>
        ))}
      </div>
      <div className="tarjeta parecido">
        <p className="small"><strong>Así queda:</strong> {plan.nombre} · código <code>{plan.base}</code> · {dinero(plan.queda.precioEtiqueta)}</p>
        <table className="tabla">
          <thead><tr><th>Talla</th><th>Existencia</th><th>Código</th></tr></thead>
          <tbody>
            {plan.tallas.map(t => (
              <tr key={t.variante.id}><td>{etiquetaVariante(t.variante)}</td><td>{t.variante.stock}</td><td className="mono">{t.variante.codigo || '—'}</td></tr>
            ))}
          </tbody>
        </table>
        <p className="small">Existencia total: <strong>{plan.total}</strong> (no cambia).</p>
        <p className="small">
          Fotos: {plan.fotosPasanDe ? `pasan ${fotosDe(plan.fotosPasanDe)} de ${plan.fotosPasanDe.codigo}` : plan.fotos ? `se quedan las ${plan.fotos} del que queda` : 'ninguno tiene fotos'}
          {plan.salen.some(p => fotosDe(p) > 0 && p !== plan.fotosPasanDe) ? '; las de los que se van quedan en su respaldo.' : '.'}
        </p>
        <p className="small">Se van: {plan.salen.map(p => p.codigo).join(', ')}.</p>
        {precios.length > 1 && <p className="aviso-sin-stock small">Los precios no son iguales ({precios.map(dinero).join(', ')}). El precio no cambia: queda el del producto que se queda.</p>}
      </div>
      {resultado && <p className={resultado.ok ? 'aviso-ok' : 'error'} role={resultado.ok ? 'status' : 'alert'}>{resultado.texto}</p>}
      {!resultado?.ok && (
        <div className="acciones izquierda">
          <button className="btn primario" disabled={enviando} onClick={() => void juntar()}>{enviando ? 'Juntando…' : `Juntar en un solo producto`}</button>
        </div>
      )}
    </section>
  );
}

// ------------------------------------------------------------ modal de duplicados

const fecha = (iso: string) => (iso ? new Date(iso).toLocaleDateString('es-MX', { day: 'numeric', month: 'short', year: 'numeric' }) : '—');
const dinero = (n: number) => `$${Number(n || 0).toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export function ModalDuplicados({ perfil, onCerrar }: { perfil: PerfilUsuario; onCerrar: () => void }) {
  const catalogo = useCatalogo();
  const grupos = useMemo(() => (catalogo.estado === 'listo' ? gruposDuplicados(catalogo.productos) : []), [catalogo]);
  return (
    <MarcoModal titulo="Productos duplicados" onCerrar={onCerrar} clase="modal-amplio" sinConfirmar>
      <p className="muted small">
        Productos con el mismo código (sin contar el prefijo del lector "]C1", espacios ni mayúsculas). Elige cuál se queda y, aparte, con qué existencia:
        el otro se guarda en un respaldo y se elimina. Si el que se queda no tiene fotos, recibe las del otro. Si el que se iba a eliminar tiene ventas
        o apartados, no se elimina.
      </p>
      {catalogo.estado !== 'listo' ? <p className="muted">Cargando catálogo…</p>
        : !grupos.length ? <p className="aviso-ok">No hay productos duplicados.</p>
          : <p className="small"><strong>{grupos.length}</strong> grupo{grupos.length === 1 ? '' : 's'} por revisar.</p>}
      {grupos.map(g => <GrupoDuplicado key={g.clave} clave={g.clave} productos={g.productos} perfil={perfil} />)}
      <AccionesModal>
        <button className="btn" onClick={onCerrar}>Resolver después</button>
      </AccionesModal>
    </MarcoModal>
  );
}

/** Existencia de un producto por etiqueta de variante ("Única", "Oro · 7"…). */
const existenciaDe = (p: Producto) => Object.fromEntries(fichaDuplicado(p).variantes.map(v => [v.etiqueta, String(v.stock)]));

export function GrupoDuplicado({ clave, productos, perfil, usosIniciales = {} }: { clave: string; productos: Producto[]; perfil: PerfilUsuario; usosIniciales?: Record<string, UsoProducto | null> }) {
  const [queda, setQueda] = useState(() => propuestoQueda(productos).id);
  const [usos, setUsos] = useState<Record<string, UsoProducto | null>>(usosIniciales);
  // Existencia por variante (etiqueta "Color · Talla"), aparte de cuál se queda:
  // cambiar cuál se queda no borra lo que se escribió.
  const [existencia, setExistencia] = useState<Record<string, string>>(() => existenciaDe(propuestoQueda(productos)));
  const [limpiar, setLimpiar] = useState(true);
  const [enviando, setEnviando] = useState(false);
  const [resultado, setResultado] = useState<{ ok: boolean; texto: string } | null>(null);
  const elegido = productos.find(p => p.id === queda) ?? productos[0];
  const ficha = fichaDuplicado(elegido);
  const variantesQueda = ficha.variantes;

  useEffect(() => {
    let vivo = true;
    productos.forEach(p => void usoDeProducto(db, p.id).then(u => vivo && setUsos(x => ({ ...x, [p.id]: u }))).catch(() => vivo && setUsos(x => ({ ...x, [p.id]: null }))));
    return () => { vivo = false; };
  }, [productos]);
  // Al cambiar cuál se queda, se conserva la existencia escrita; solo se llenan sus variantes que no estaban.
  useEffect(() => { setExistencia(x => ({ ...existenciaDe(elegido), ...x })); }, [queda]); // eslint-disable-line react-hooks/exhaustive-deps

  const salen = productos.filter(p => p.id !== queda);
  const bloqueos = salen.map(p => (usos[p.id] ? motivoNoEliminar(p.nombre, usos[p.id]!) : null)).filter((x): x is string => !!x);
  const cargandoUsos = productos.some(p => !(p.id in usos));
  const existenciaValida = variantesQueda.every(v => /^\d+$/.test((existencia[v.etiqueta] ?? '').trim()));
  const pasanFotos = !ficha.fotos && salen.some(p => fichaDuplicado(p).fotos);

  async function resolver() {
    setEnviando(true);
    setResultado(null);
    for (const p of salen) {
      const err = await resolverDuplicado(db, {
        quedaId: queda, saleId: p.id, limpiarCodigo: ficha.conPrefijo && limpiar,
        existencia: Object.fromEntries(variantesQueda.map(v => [v.id, Number(existencia[v.etiqueta])]))
      }, perfil, equipoActual()).catch((e: unknown) => `No se pudo resolver: ${String((e as Error)?.message ?? e)}`);
      if (err) { setEnviando(false); setResultado({ ok: false, texto: err }); return; }
    }
    setEnviando(false);
    setResultado({ ok: true, texto: `Listo: se quedó "${elegido.nombre}"${pasanFotos ? ' (con las fotos del otro)' : ''} y se eliminó${salen.length > 1 ? 'n' : ''} ${salen.length} duplicado${salen.length > 1 ? 's' : ''} (con respaldo).` });
  }

  return (
    <section className="grupo-duplicado">
      <h3>Código <code>{clave}</code></h3>
      <p className="small"><strong>1. ¿Cuál se queda?</strong></p>
      <div className="duplicados-lado">
        {productos.map(p => {
          const f = fichaDuplicado(p);
          const u = usos[p.id];
          return (
            <label key={p.id} className={`duplicado-ficha${p.id === queda ? ' queda' : ''}`}>
              <span className="duplicado-elegir"><input type="radio" name={`queda-${clave}`} checked={p.id === queda} onChange={() => setQueda(p.id)} disabled={enviando} /> {p.id === queda ? 'Se queda' : 'Se elimina'}</span>
              {p.id !== queda && f.fotos && !ficha.fotos && <span className="aviso-ok small">Sus fotos pasan al que se queda</span>}
              <dl className="datos">
                <dt>Código</dt><dd className="mono">{f.codigo}{f.conPrefijo && <span className="chip pendiente"> trae "]C1"</span>}</dd>
                <dt>Nombre</dt><dd><strong>{f.nombre}</strong></dd>
                <dt>Material</dt><dd>{f.material || '—'}</dd>
                <dt>Categoría</dt><dd>{f.categoria || '—'}</dd>
                <dt>Precio</dt><dd>{dinero(f.precio)}</dd>
                <dt>Existencia</dt><dd>{f.variantes.map(v => `${v.etiqueta}: ${v.stock}`).join(' · ')}</dd>
                <dt>Fotos</dt><dd>{f.fotos ? 'Sí' : 'No'}</dd>
                <dt>Alta</dt><dd>{fecha(f.fechaAlta)}{u?.alta ? <span className="muted small bloque">{u.alta}</span> : null}</dd>
                <dt>Historial</dt><dd>{u === undefined ? 'Revisando…' : u === null ? 'No se pudo revisar' : `${u.ventas} venta(s) · ${u.apartados} apartado(s) · ${u.movimientos} movimiento(s)`}</dd>
              </dl>
              <span className="muted small mono">{p.id}</span>
            </label>
          );
        })}
      </div>
      <div className="duplicado-final">
        <span className="small"><strong>2. Existencia final</strong> de "{elegido.nombre}" (escríbela o copia la de alguno):</span>
        {variantesQueda.map(v => (
          <label key={v.id} className="campo campo-mini">
            <span>{v.etiqueta}</span>
            <input inputMode="numeric" value={existencia[v.etiqueta] ?? ''} onChange={e => setExistencia(x => ({ ...x, [v.etiqueta]: e.target.value }))} disabled={enviando} />
          </label>
        ))}
        <span className="acciones izquierda sin-margen">
          {productos.map((p, i) => (
            <button key={p.id} type="button" className="btn mini" disabled={enviando} onClick={() => setExistencia(x => ({ ...x, ...existenciaDe(p) }))}>
              Usar la {p.id === queda ? 'del que se queda' : productos.length > 2 ? `del que se elimina (${i + 1})` : 'del que se elimina'} ({fichaDuplicado(p).variantes.map(v => v.stock).join(' · ')})
            </button>
          ))}
        </span>
        {ficha.conPrefijo && (
          <label className="check"><input type="checkbox" checked={limpiar} onChange={e => setLimpiar(e.target.checked)} disabled={enviando} /> Guardar su código limpio ({ficha.codigo.replace(/^\][A-Za-z][0-9]/, '')})</label>
        )}
      </div>
      {bloqueos.map((b, i) => <p key={i} className="aviso-pendiente small">{b}</p>)}
      {resultado && <p className={resultado.ok ? 'aviso-ok' : 'error'} role={resultado.ok ? 'status' : 'alert'}>{resultado.texto}</p>}
      {!resultado?.ok && (
        <div className="acciones izquierda">
          <button className="btn primario" disabled={enviando || cargandoUsos || bloqueos.length > 0 || !existenciaValida} onClick={() => void resolver()}>
            {enviando ? 'Resolviendo…' : cargandoUsos ? 'Revisando historial…' : `Quedarme con "${elegido.nombre}"`}
          </button>
        </div>
      )}
    </section>
  );
}

// ------------------------------------------------------------ recuperar fotos de duplicados

export function ModalRecuperarFotos({ perfil, onCerrar, buscar = () => buscarFotosPorRecuperar(db) }: { perfil: PerfilUsuario; onCerrar: () => void; buscar?: () => Promise<FotosPorRecuperar[]> }) {
  const [lista, setLista] = useState<FotosPorRecuperar[] | null>(null);
  const [errorLectura, setErrorLectura] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const [resultados, setResultados] = useState<Record<string, string | null>>({});
  useEffect(() => {
    let vivo = true;
    buscar().then(l => vivo && setLista(l)).catch((e: unknown) => vivo && setErrorLectura(String((e as Error)?.message ?? e)));
    return () => { vivo = false; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const pendientes = (lista ?? []).filter(x => !(x.respaldoId in resultados) || resultados[x.respaldoId] !== null);
  async function recuperar() {
    setEnviando(true);
    for (const x of pendientes) {
      const err = await recuperarFotos(db, x, perfil, equipoActual());
      setResultados(r => ({ ...r, [x.respaldoId]: err }));
    }
    setEnviando(false);
  }
  const hechos = Object.values(resultados).filter(v => v === null).length;

  return (
    <MarcoModal titulo="Recuperar fotos de duplicados" onCerrar={onCerrar} clase="modal-amplio" sinConfirmar>
      <p className="muted small">
        Productos que se quedaron sin fotos al resolver un duplicado, mientras el que se eliminó sí tenía. Sus fotos siguen en el respaldo: se copian al
        producto que se quedó (queda en Actividad). Los respaldos no se borran.
      </p>
      {errorLectura ? <p className="error" role="alert">No se pudieron leer los respaldos: {errorLectura}</p>
        : !lista ? <p className="muted">Buscando en los respaldos…</p>
          : !lista.length ? <p className="aviso-ok">No hay fotos por recuperar.</p>
            : (
              <table className="tabla">
                <thead><tr><th>Producto</th><th>Código</th><th>Fotos</th><th>Se eliminó</th><th /></tr></thead>
                <tbody>
                  {lista.map(x => {
                    const r = resultados[x.respaldoId];
                    return (
                      <tr key={x.respaldoId}>
                        <td><strong>{x.nombre}</strong><span className="muted small mono bloque">{x.quedaId}</span></td>
                        <td className="mono">{x.codigo}</td>
                        <td>{x.fotos}</td>
                        <td className="muted small mono">{x.saleId}</td>
                        <td>{r === undefined ? (enviando ? '…' : '') : r === null ? <span className="aviso-ok small">Recuperadas</span> : <span className="error small">{r}</span>}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
      {hechos > 0 && !enviando && <p className="aviso-ok" role="status">Listo: se recuperaron las fotos de {hechos} producto{hechos === 1 ? '' : 's'}.</p>}
      <AccionesModal>
        {!!pendientes.length && (
          <button className="btn primario" disabled={enviando} onClick={() => void recuperar()}>
            {enviando ? 'Recuperando…' : `Recuperar fotos (${pendientes.length} producto${pendientes.length === 1 ? '' : 's'})`}
          </button>
        )}
      </AccionesModal>
    </MarcoModal>
  );
}

// ------------------------------------------------------------ reparar fotos que no se ven

export function ModalRepararFotos({ perfil, onCerrar, buscar = () => buscarFotosDentro(db) }: { perfil: PerfilUsuario; onCerrar: () => void; buscar?: () => Promise<FotosPorReparar[]> }) {
  const [lista, setLista] = useState<FotosPorReparar[] | null>(null);
  const [errorLectura, setErrorLectura] = useState<string | null>(null);
  const [avance, setAvance] = useState<{ hechos: number; total: number } | null>(null);
  const [resultado, setResultado] = useState<ResultadoReparacion | null>(null);
  const enviando = !!avance && !resultado;
  useEffect(() => {
    let vivo = true;
    buscar().then(l => vivo && setLista(l)).catch((e: unknown) => vivo && setErrorLectura(String((e as Error)?.message ?? e)));
    return () => { vivo = false; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  /** La primera vez, todos; después, solo los que fallaron. */
  const porHacer = !lista ? [] : resultado ? lista.filter(x => resultado.fallidos.some(f => f.id === x.id)) : lista;
  const fotos = porHacer.reduce((n, x) => n + x.fotos, 0);
  async function reparar() {
    const objetivo = porHacer;
    setResultado(null);
    setAvance({ hechos: 0, total: objetivo.length });
    const r = await repararFotos(db, objetivo, perfil, equipoActual(), { alAvanzar: setAvance });
    [...r.movidos, ...r.yaEstaban].forEach(olvidarFotos);
    setResultado(r);
  }
  const estadoDe = (id: string) => (!resultado ? null : resultado.movidos.includes(id) || resultado.yaEstaban.includes(id) ? 'ok' : resultado.fallidos.find(f => f.id === id)?.error ?? null);

  return (
    <MarcoModal titulo="Reparar fotos que no se ven" onCerrar={onCerrar} clase="modal-amplio" sinConfirmar sinCerrar={enviando}>
      <p className="muted small">
        Productos que tienen fotos guardadas dentro del producto, sin la lista de fotos (fotosIds), así que Catálogo, Productos, Compartir y la página no
        las encuentran. Se pasan aparte, como se guardan hoy. No cambia precios, existencias ni nada más; queda en Actividad.
      </p>
      {errorLectura ? <p className="error" role="alert">No se pudieron leer los productos: {errorLectura}</p>
        : !lista ? <p className="muted">Buscando productos con fotos que no se ven…</p>
          : !lista.length ? <p className="aviso-ok">No hay fotos por reparar: todas se ven.</p>
            : (
              <>
                <p><strong>{lista.length.toLocaleString('es-MX')}</strong> producto{lista.length === 1 ? '' : 's'} · {lista.reduce((n, x) => n + x.fotos, 0).toLocaleString('es-MX')} fotos</p>
                <div className="tabla-scroll lista-reparar">
                  <table className="tabla">
                    <thead><tr><th>Producto</th><th>Código</th><th className="num">Fotos</th><th /></tr></thead>
                    <tbody>
                      {lista.map(x => {
                        const e = estadoDe(x.id);
                        return (
                          <tr key={x.id}>
                            <td><strong>{x.nombre || 'Sin nombre'}</strong><span className="muted small mono bloque">{x.id}</span></td>
                            <td className="mono">{x.codigo}</td>
                            <td className="num">{x.fotos}</td>
                            <td>{e === 'ok' ? <span className="aviso-ok small">Reparado</span> : e ? <span className="error small">{e}</span> : null}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </>
            )}
      {enviando && avance && <p className="aviso-indice" role="status">⟳ Reparando… {avance.hechos} de {avance.total}</p>}
      {resultado && (
        resultado.fallidos.length
          ? <div className="error" role="alert">
              Se repararon {resultado.movidos.length + resultado.yaEstaban.length}. No se pudieron reparar {resultado.fallidos.length}:
              <ul>{resultado.fallidos.map(f => <li key={f.id}><strong>{f.nombre || f.id}</strong>: {f.error}</li>)}</ul>
            </div>
          : <p className="aviso-ok" role="status">Listo: se repararon las fotos de {resultado.movidos.length + resultado.yaEstaban.length} producto{resultado.movidos.length + resultado.yaEstaban.length === 1 ? '' : 's'}.</p>
      )}
      <AccionesModal>
        {!!porHacer.length && (
          <button className="btn primario" disabled={enviando} onClick={() => void reparar()}>
            {enviando ? 'Reparando…' : resultado ? `Reintentar los que fallaron (${porHacer.length})` : `Reparar ${porHacer.length} producto${porHacer.length === 1 ? '' : 's'} (${fotos} fotos)`}
          </button>
        )}
      </AccionesModal>
    </MarcoModal>
  );
}
