// Índice del catálogo (solo Administración):
// - "Revisar índice del catálogo" (Inventario) y una revisión automática al
//   día cuando Admin abre BRILLO. Si falla, aviso visible (nunca en silencio).
// - "Productos duplicados": al terminar la revisión, si hay productos con el
//   mismo código, se abre el modal para elegir cuál se queda.
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { db } from '../firebase';
import { equipoActual } from '../plataforma';
import type { PerfilUsuario } from '../sesion/perfil';
import { useCatalogo } from '../pagina/useCatalogo';
import { revisarIndiceCatalogo, textoResultado } from '../pagina/revisarIndice';
import { fichaDuplicado, gruposDuplicados, propuestoQueda, motivoNoEliminar, resolverDuplicado, usoDeProducto, type UsoProducto } from '../pagina/duplicados';
import type { Producto } from '../pagina/producto';
import { AccionesModal, MarcoModal } from './Modal';

// ------------------------------------------------------------ estado compartido

interface Estado {
  corriendo: boolean;
  avance: string | null;
  /** Último resultado (texto) y si fue error. */
  mensaje: string | null;
  error: boolean;
  /** El modal de duplicados está abierto. */
  duplicados: boolean;
}
let estado: Estado = { corriendo: false, avance: null, mensaje: null, error: false, duplicados: false };
const oyentes = new Set<() => void>();
const cambiar = (c: Partial<Estado>) => { estado = { ...estado, ...c }; oyentes.forEach(f => f()); };
const useEstado = () => useSyncExternalStore(f => { oyentes.add(f); return () => oyentes.delete(f); }, () => estado);

export const abrirDuplicados = () => cambiar({ duplicados: true });

/** Corre la revisión completa. `abrirSiHay`: al terminar, abre el modal si hay duplicados. */
export async function correrRevision(abrirSiHay = true): Promise<void> {
  if (estado.corriendo) return;
  cambiar({ corriendo: true, avance: 'Leyendo el catálogo…', mensaje: null, error: false });
  const r = await revisarIndiceCatalogo(db, { alAvanzar: (h, t) => cambiar({ avance: `Escribiendo el índice… ${h} de ${t}` }) });
  if (!r.ok) { cambiar({ corriendo: false, avance: null, mensaje: r.error, error: true }); return; }
  const hayDuplicados = gruposDuplicados([...r.productos].map(([id, d]) => ({ id, codigo: String(d.codigo ?? '') }))).length > 0;
  cambiar({
    corriendo: false,
    avance: null,
    error: false,
    mensaje: `Índice del catálogo revisado: ${textoResultado(r)}.${r.omitidos.length ? ` ${r.omitidos.length} producto(s) con un id que no se puede indexar: ${r.omitidos.slice(0, 5).join(', ')}.` : ''}`,
    duplicados: abrirSiHay && hayDuplicados ? true : estado.duplicados
  });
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
          <span>{e.error ? '⚠ No se pudo revisar el índice del catálogo. ' : ''}{e.mensaje}</span>
          <span className="acciones izquierda sin-margen">
            {e.error && <button className="btn mini" onClick={() => void correrRevision()}>Reintentar</button>}
            <button className="btn mini" onClick={() => cambiar({ mensaje: null, error: false })}>Cerrar</button>
          </span>
        </div>
      )}
      {e.duplicados && <ModalDuplicados perfil={perfil} onCerrar={() => cambiar({ duplicados: false })} />}
    </>
  );
}

/** Botones de Inventario (solo Admin). */
export function BotonesIndice({ perfil }: { perfil: PerfilUsuario }) {
  const e = useEstado();
  if (perfil.rol !== 'admin') return null;
  return (
    <>
      <button className="btn" disabled={e.corriendo} onClick={() => void correrRevision()}>{e.corriendo ? 'Revisando índice…' : 'Revisar índice del catálogo'}</button>
      <button className="btn" onClick={abrirDuplicados}>Productos duplicados</button>
    </>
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
        Productos con el mismo código (sin contar el prefijo del lector "]C1", espacios ni mayúsculas). Elige cuál se queda: el otro se guarda en un respaldo
        y se elimina. Si el que se iba a eliminar tiene ventas o apartados, no se elimina.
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

export function GrupoDuplicado({ clave, productos, perfil, usosIniciales = {} }: { clave: string; productos: Producto[]; perfil: PerfilUsuario; usosIniciales?: Record<string, UsoProducto | null> }) {
  const [queda, setQueda] = useState(() => propuestoQueda(productos).id);
  const [usos, setUsos] = useState<Record<string, UsoProducto | null>>(usosIniciales);
  const [existencia, setExistencia] = useState<Record<string, string>>(() => Object.fromEntries(propuestoQueda(productos).variantes.map(v => [v.id, String(v.stock)])));
  const [limpiar, setLimpiar] = useState(true);
  const [enviando, setEnviando] = useState(false);
  const [resultado, setResultado] = useState<{ ok: boolean; texto: string } | null>(null);
  const elegido = productos.find(p => p.id === queda) ?? productos[0];
  const ficha = fichaDuplicado(elegido);

  useEffect(() => {
    let vivo = true;
    productos.forEach(p => void usoDeProducto(db, p.id).then(u => vivo && setUsos(x => ({ ...x, [p.id]: u }))).catch(() => vivo && setUsos(x => ({ ...x, [p.id]: null }))));
    return () => { vivo = false; };
  }, [productos]);
  // Al cambiar cuál se queda, la existencia propuesta es la suya.
  useEffect(() => { setExistencia(Object.fromEntries(elegido.variantes.map(v => [v.id, String(v.stock)]))); }, [queda]); // eslint-disable-line react-hooks/exhaustive-deps

  const salen = productos.filter(p => p.id !== queda);
  const bloqueos = salen.map(p => (usos[p.id] ? motivoNoEliminar(p.nombre, usos[p.id]!) : null)).filter((x): x is string => !!x);
  const cargandoUsos = productos.some(p => !(p.id in usos));
  const existenciaValida = Object.values(existencia).every(v => /^\d+$/.test(v.trim()));

  async function resolver() {
    setEnviando(true);
    setResultado(null);
    for (const p of salen) {
      const err = await resolverDuplicado(db, {
        quedaId: queda, saleId: p.id, limpiarCodigo: ficha.conPrefijo && limpiar,
        existencia: Object.fromEntries(Object.entries(existencia).map(([k, v]) => [k, Number(v)]))
      }, perfil, equipoActual()).catch((e: unknown) => `No se pudo resolver: ${String((e as Error)?.message ?? e)}`);
      if (err) { setEnviando(false); setResultado({ ok: false, texto: err }); return; }
    }
    setEnviando(false);
    setResultado({ ok: true, texto: `Listo: se quedó "${elegido.nombre}" y se eliminó${salen.length > 1 ? 'n' : ''} ${salen.length} duplicado${salen.length > 1 ? 's' : ''} (con respaldo).` });
  }

  return (
    <section className="grupo-duplicado">
      <h3>Código <code>{clave}</code></h3>
      <div className="duplicados-lado">
        {productos.map(p => {
          const f = fichaDuplicado(p);
          const u = usos[p.id];
          return (
            <label key={p.id} className={`duplicado-ficha${p.id === queda ? ' queda' : ''}`}>
              <span className="duplicado-elegir"><input type="radio" name={`queda-${clave}`} checked={p.id === queda} onChange={() => setQueda(p.id)} disabled={enviando} /> {p.id === queda ? 'Se queda' : 'Se elimina'}</span>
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
        <span className="small"><strong>Existencia final</strong> de "{elegido.nombre}":</span>
        {elegido.variantes.map(v => (
          <label key={v.id} className="campo campo-mini">
            <span>{fichaDuplicado(elegido).variantes.find(x => x.id === v.id)?.etiqueta}</span>
            <input inputMode="numeric" value={existencia[v.id] ?? ''} onChange={e => setExistencia(x => ({ ...x, [v.id]: e.target.value }))} disabled={enviando} />
          </label>
        ))}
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
