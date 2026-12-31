// Plan MW → Árbol → "Personas del árbol" (solo Administración): todas las
// personas del árbol con su cuenta de la página. Cambiar o quitar la cuenta
// mueve los puntos de diciembre 2026 en adelante, por eso antes de guardar se
// muestra cuántos se mueven. Nunca borra personas ni junta registros.
import { AvisoDiferencias } from './IgualarCuentas';
import { useLiderPorOmision } from '../personas/liderPorOmision';
import { guardarPersonas } from '../personas/acciones';
import type { PerfilUsuario } from '../sesion/perfil';
import { equipoActual } from '../plataforma';
import { useMemo, useState } from 'react';
import { db } from '../firebase';
import { collection, getDocs, query, where } from '../datos/firestore';
import { usePersonasAdmin } from '../personas/acciones';
import { nombreCompletoPersona } from '../personas/modelo';
import type { Miembro } from '../arbol/modelo';
import {
  contarPersonas,
  cuentasParaElegir,
  filasPersonasArbol,
  filtrarPersonas,
  resumenCambio,
  vinculadaCon,
  cambiarCuenta,
  cuentasParaLider,
  excluidasComoLider,
  guardadoCambioLider,
  revisarAntesDeGuardarLider,
  resumenCambioLider,
  textosCambioLider,
  LIDER_ACTUAL_NINGUNO,
  MENSAJE_CUENTA_OCUPADA,
  TEXTO_CUENTA_FUERA,
  TEXTO_OJO_LIDER,
  type ResumenLider,
  type CuentaPagina,
  type FiltroPersonas,
  type ResumenCambio,
  cuentasFueraDelArbol,
} from '../arbol/personasArbol';
import { COL_COMPRAS } from '../compras/modelo';
import { INICIO_PUNTOS_BRILLO, type CompraParaPuntos } from '../compras/puntos';
import { mesTiendaHoy, sincronizarPuntos } from '../compras/sincronizar';
import type { Guardar } from './ArbolEditar';
import { MarcoModal, useEnvio } from './Modal';
import { pts } from './ArbolDetalle';
import { agregarCuentaAlArbol, etiquetaMes } from '../arbol/modelo';
import {
  borrarConRespaldo,
  filasSinCuenta,
  idsSeguras,
  MESES_SIN_CUENTA,
  TEXTO_CONFIRMAR_BORRAR,
  TEXTO_POSIBLE_REPETIDA,
  TEXTO_TIENE_PUNTOS,
  type FilaSinCuenta
} from '../arbol/soloCuentas';

const n = (x: number) => x.toLocaleString('es-MX');
const FILTROS: [FiltroPersonas, string][] = [['todas', 'Todas'], ['sin-cuenta', 'Sin cuenta'], ['nombre-distinto', 'Nombre distinto'], ['vinculadas', 'Vinculadas']];
export const TEXTO_MESES_FIJOS = 'Agosto a noviembre no cambian.';

/** Compras de BRILLO de una cuenta (solo lectura). */
async function comprasDe(ids: string[]): Promise<CompraParaPuntos[]> {
  const listas = await Promise.all(ids.map(id => getDocs(query(collection(db, COL_COMPRAS), where('personaId', '==', id)))));
  return listas.flatMap(s => s.docs.map(d => d.data() as CompraParaPuntos));
}

/** Meses de diciembre 2026 al actual (los que cuentan con BRILLO). */
function mesesBrillo(hoy = new Date()): string[] {
  const fin = mesTiendaHoy(hoy);
  const out: string[] = [];
  for (let mk = INICIO_PUNTOS_BRILLO; mk <= fin;) {
    out.push(mk);
    const [a, m] = mk.split('-').map(Number);
    mk = m === 12 ? `${a + 1}-01` : `${a}-${String(m + 1).padStart(2, '0')}`;
  }
  return out;
}

type Pendiente = { miembro: Miembro; cuentaNueva: string; resumen: ResumenCambio };

/** Las cuentas de la página (personas/), en vivo: las mismas para "Personas del árbol" y "Árbol completo". */
export function useCuentasPagina(): { estado: 'cargando' | 'error' } | { estado: 'listo'; cuentas: Map<string, CuentaPagina> } {
  const personas = usePersonasAdmin(db, false);
  const cuentas = useMemo(() => {
    if (personas.estado !== 'listo') return null;
    return new Map(personas.personas.map(p => [p.id, { id: p.id, nombre: nombreCompletoPersona(p), usuario: p.usuario, activa: p.estado !== 'baja', liderId: p.liderId, tipo: p.tipo }]));
  }, [personas]);
  if (personas.estado === 'error') return { estado: 'error' };
  if (!cuentas) return { estado: 'cargando' };
  return { estado: 'listo', cuentas };
}

/** "Cambiar líder" en el árbol → la cuenta ligada toma la misma líder (personas.liderId). Regresa texto extra para el aviso. */
async function cuentaSigueAlArbol(r: ResumenLider, perfil: PerfilUsuario): Promise<string> {
  const cuentaId = String(r.persona.portalPersonaId ?? '');
  if (!cuentaId) return '';
  const liderCuenta = r.cuentaNueva?.id ?? (r.nueva?.portalPersonaId ? String(r.nueva.portalPersonaId) : null);
  if (r.nueva && !liderCuenta) return ' Su nueva líder no tiene cuenta: la líder de su cuenta no cambió.';
  const err = await guardarPersonas(db, {
    personas: [{ id: cuentaId, aplicar: c => ({ ...c, liderId: liderCuenta }) }],
    actividad: [{ modulo: 'emprendedoras', accion: 'cambiar_lider', descripcion: `${r.persona.fullName}: líder de su cuenta → ${r.nueva?.fullName ?? 'sin líder (líder por omisión)'} (desde Personas del árbol)` }]
  }, perfil, equipoActual());
  return err ? ` Pero no se pudo cambiar la líder de su cuenta: ${err}` : ' Su cuenta también quedó con esa líder.';
}

export function PersonasArbol({ miembros, guardar, abrirBorrar = false, perfil }: { miembros: Miembro[]; guardar: Guardar; abrirBorrar?: boolean; perfil?: PerfilUsuario }) {
  const personas = useCuentasPagina();
  const liderPorOmision = useLiderPorOmision(db) ?? null;
  const [borrar, setBorrar] = useState(abrirBorrar);
  const [filtro, setFiltro] = useState<FiltroPersonas>('todas');
  const [busca, setBusca] = useState('');
  const [elegir, setElegir] = useState<Miembro | null>(null);
  const [pendiente, setPendiente] = useState<Pendiente | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [moverLider, setMoverLider] = useState<Miembro | null>(null);
  const [pendienteLider, setPendienteLider] = useState<ResumenLider | null>(null);
  const { enviando, error, setError, enviar } = useEnvio();

  const cuentas = useMemo(() => (personas.estado === 'listo' ? personas.cuentas : new Map<string, CuentaPagina>()), [personas]);
  // Sin las personas ligadas a una cuenta dada de baja (solo en la lista; el árbol y sus puntos no cambian).
  const filas = useMemo(() => filasPersonasArbol(miembros, cuentas).filter(f => !f.cuenta || f.cuenta.activa), [miembros, cuentas]);
  const paraIgualar = useMemo(() => [...cuentas.values()].map(c => ({ id: c.id, nombre: c.nombre, usuario: c.usuario, tipo: c.tipo, liderId: c.liderId ?? null, estado: c.activa ? 'activa' : 'baja' })), [cuentas]);

  if (personas.estado === 'cargando') return <p className="muted">Cargando las cuentas de la página…</p>;
  if (personas.estado === 'error') return <p className="error">No se pudieron leer las cuentas de la página.</p>;

  const c = contarPersonas(filas);
  const vistas = filtrarPersonas(filas, filtro, busca);

  /** Paso 1: revisa la regla de una sola persona por cuenta y calcula los puntos que se mueven. */
  const preparar = (miembro: Miembro, cuentaNueva: string) =>
    enviar(async () => {
      if (cuentaNueva) {
        const otra = vinculadaCon(miembros, cuentaNueva, miembro.id);
        if (otra) return MENSAJE_CUENTA_OCUPADA(otra.fullName);
      }
      const ids = [String(miembro.portalPersonaId ?? ''), cuentaNueva].filter(Boolean);
      let compras: CompraParaPuntos[];
      try { compras = await comprasDe(ids); } catch { return 'No se pudieron leer las compras para calcular los puntos. Revisa la conexión.'; }
      const r = resumenCambio(miembros, miembro.id, cuentaNueva, cuentas, compras);
      if (typeof r === 'string') return r;
      setElegir(null);
      setPendiente({ miembro, cuentaNueva, resumen: r });
      return null;
    });

  /** Paso 2 (tras "Sí, cambiar"): guarda y recalcula los puntos de diciembre en adelante. */
  const confirmar = () => {
    if (!pendiente) return;
    const { miembro, cuentaNueva, resumen } = pendiente;
    const antes = resumen.anterior ? `${resumen.anterior.nombre} (${resumen.anterior.usuario || 'sin usuario'})` : 'sin cuenta';
    const despues = resumen.nueva ? `${resumen.nueva.nombre} (${resumen.nueva.usuario || 'sin usuario'})` : 'sin cuenta';
    void enviar(async () => {
      const err = await guardar(l => cambiarCuenta(l, miembro.id, cuentaNueva), 'pagos', cuentaNueva ? 'cambiar_cuenta_arbol' : 'quitar_cuenta_arbol',
        `Árbol: ${miembro.fullName}${miembro.clientCode ? ` (${miembro.clientCode})` : ''}: cuenta ${antes} → ${despues}`);
      if (err) return err;
      setPendiente(null);
      // Mes completo (no solo las dos cuentas): así la persona que se queda
      // sin cuenta vuelve a 0 en vez de conservar los puntos de la anterior.
      const fallas: string[] = [];
      for (const mk of mesesBrillo()) {
        const r = await sincronizarPuntos(db, mk);
        if (!r.ok) fallas.push(mk);
      }
      setAviso(`${miembro.fullName}: cuenta ${antes} → ${despues}.${fallas.length ? ` Se guardó, pero no se pudieron recalcular los puntos de ${fallas.join(', ')}: usa "Recalcular puntos".` : ' Puntos recalculados.'}`);
      return null;
    });
  };

  /** Cambiar líder, paso 1: revisa (sin escribir) y abre la confirmación. */
  const prepararLider = (persona: Miembro, eleccion: EleccionLider | null) => {
    // Con la persona que se vio en la lista: si la cuenta cambió de persona, error.
    const r = resumenCambioLider(miembros, persona.id, eleccion?.cuentaId ?? null, cuentas, eleccion?.miembroId);
    if (typeof r === 'string') return setError(r);
    setError(null);
    setMoverLider(null);
    setPendienteLider(r);
  };

  /** Cambiar líder, paso 2 (tras "Sí, cambiar"): reasignarLider sobre el árbol más reciente. */
  const confirmarLider = () => {
    if (!pendienteLider) return;
    const r = pendienteLider;
    const g = guardadoCambioLider(r);
    void enviar(async () => {
      // Se revisa otra vez con el árbol que se ve ahora; al guardar, reasignarLider
      // vuelve a revisar dentro de la transacción con el árbol más reciente.
      const vinculo = revisarAntesDeGuardarLider(r, miembros, cuentas);
      if (vinculo) return vinculo;
      const otraVez = resumenCambioLider(miembros, r.persona.id, r.cuentaNueva?.id ?? null, cuentas, r.nueva?.id);
      if (typeof otraVez === 'string') return otraVez;
      const err = await guardar(g.cambiar, 'arbol', g.accion, g.descripcion);
      if (err) return err;
      setPendienteLider(null);
      // La cuenta ligada toma la misma líder (manda la cuenta: así no se vuelven a separar).
      const extra = perfil ? await cuentaSigueAlArbol(r, perfil) : '';
      setAviso(`Listo: ${textosCambioLider(r).pasa.replace('pasará de', 'pasó de')}${extra}`);
      return null;
    });
  };

  const ocupado = !!(elegir || pendiente || moverLider || pendienteLider);

  if (borrar) return <BorrarSinCuenta miembros={miembros} cuentas={cuentas} guardar={guardar} onRegresar={() => setBorrar(false)} />;

  return (
    <div className="personas-arbol">
      <p className="muted small">
        Todas las personas del árbol y la cuenta de la página con la que están vinculadas. Sus compras en BRILLO le suman puntos a la persona del árbol
        con la que está su cuenta. Aquí no se junta a nadie, y solo se borra con "Borrar personas sin cuenta" (nunca las cuentas de la página).
      </p>
      <dl className="resumen-mudanza contadores-personas">
        <div><dt>Total</dt><dd>{n(c.total)}</dd></div>
        <div><dt>Vinculadas</dt><dd>{n(c.vinculadas)}</dd></div>
        <div><dt>Sin cuenta</dt><dd className="texto-peligro">{n(c.sinCuenta)}</dd></div>
        <div><dt>Nombre distinto</dt><dd className="texto-alerta">{n(c.nombreDistinto)}</dd></div>
      </dl>
      {perfil && <AvisoDiferencias miembros={miembros} personas={paraIgualar} liderPorOmisionId={liderPorOmision} perfil={perfil} />}
      <FueraDelArbol miembros={miembros} cuentas={cuentas} guardar={guardar} onAviso={setAviso} liderPorOmision={liderPorOmision} />
      {c.sinCuenta > 0 && (
        <div className="acciones izquierda">
          <button className="btn peligro" onClick={() => { setError(null); setAviso(null); setBorrar(true); }}>Borrar personas sin cuenta</button>
        </div>
      )}
      <div className="filtros-estadisticas no-fija">
        <label className="campo"><span>Buscar</span><input type="search" value={busca} onChange={e => setBusca(e.target.value)} placeholder="Nombre, código o usuario" /></label>
        <label className="campo"><span>Mostrar</span>
          <select value={filtro} onChange={e => setFiltro(e.target.value as FiltroPersonas)}>
            {FILTROS.map(([k, t]) => <option key={k} value={k}>{t}</option>)}
          </select>
        </label>
        <div className="muted small arbol-meta"><span>{n(vistas.length)} en la lista</span></div>
      </div>
      {error && !ocupado && <p className="error" role="alert">{error}</p>}
      {aviso && <p className="aviso-ok" role="status">{aviso}</p>}
      <div className="tabla-desplazable">
        <table className="tabla">
          <thead><tr><th>Persona en el árbol</th><th>Código</th><th>Líder en el árbol</th><th>Nivel</th><th>Cuenta en la página</th><th></th></tr></thead>
          <tbody>
            {vistas.map(f => (
              <tr key={f.miembro.id} className={f.cuenta ? '' : 'fila-sin-coincidir'}>
                <td><strong>{f.miembro.fullName || '(sin nombre)'}</strong></td>
                <td className="mono">{f.miembro.clientCode || '—'}</td>
                <td>{f.lider?.fullName ?? <span className="muted">—</span>}</td>
                <td>{f.nivel}</td>
                <td>
                  {f.cuenta ? (
                    <>
                      {f.cuenta.nombre} <span className="mono muted small">{f.cuenta.usuario || 'sin usuario'}</span>
                      {f.nombreDistinto && <> <span className="chip pendiente">Nombre distinto</span></>}
                      {!f.cuenta.activa && <> <span className="chip agotado">De baja</span></>}
                    </>
                  ) : (
                    <span className="chip agotado">{f.cuentaPerdida ? 'Sin cuenta (la vinculada ya no existe)' : 'Sin cuenta'}</span>
                  )}
                </td>
                <td>
                  <div className="acciones izquierda sin-margen">
                    <button className="btn mini" disabled={enviando} onClick={() => { setError(null); setElegir(f.miembro); }}>Cambiar cuenta</button>
                    <button className="btn mini" disabled={enviando} onClick={() => { setError(null); setMoverLider(f.miembro); }}>Cambiar líder</button>
                    {f.miembro.portalPersonaId && <button className="btn mini peligro" disabled={enviando} onClick={() => void preparar(f.miembro, '')}>Quitar vínculo</button>}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!vistas.length && <p className="muted">Nadie coincide con el filtro o la búsqueda.</p>}
      {elegir && (
        <ElegirCuenta
          miembro={elegir}
          miembros={miembros}
          cuentas={[...cuentas.values()]}
          enviando={enviando}
          error={error}
          onCerrar={() => { setElegir(null); setError(null); }}
          onElegir={id => void preparar(elegir, id)}
        />
      )}
      {moverLider && (
        <CambiarLider
          persona={moverLider}
          miembros={miembros}
          cuentas={[...cuentas.values()]}
          error={error}
          onCerrar={() => { setMoverLider(null); setError(null); }}
          onSeguir={nuevo => prepararLider(moverLider, nuevo)}
        />
      )}
      {pendienteLider && (
        <ConfirmarLider resumen={pendienteLider} enviando={enviando} error={error} onCancelar={() => { setPendienteLider(null); setError(null); }} onConfirmar={confirmarLider} />
      )}
      {pendiente && <ConfirmarCambio pendiente={pendiente} enviando={enviando} error={error} onCancelar={() => { setPendiente(null); setError(null); }} onConfirmar={confirmar} />}
    </div>
  );
}

export function ElegirCuenta({ miembro, miembros, cuentas, enviando, error, onCerrar, onElegir }: {
  miembro: Miembro;
  miembros: Miembro[];
  cuentas: CuentaPagina[];
  enviando: boolean;
  error: string | null;
  onCerrar: () => void;
  onElegir: (cuentaId: string) => void;
}) {
  const [busca, setBusca] = useState('');
  const opciones = useMemo(() => cuentasParaElegir(miembro, cuentas, busca).slice(0, 30), [miembro, cuentas, busca]);
  return (
    <MarcoModal titulo={`Cambiar cuenta de ${miembro.fullName}`} onCerrar={onCerrar} enviando={enviando} sinConfirmar>
      <p className="muted small">Elige la cuenta de la página que le corresponde. Las de nombre parecido salen primero.</p>
      <label className="campo"><span>Buscar cuenta activa</span><input type="search" autoFocus value={busca} onChange={e => setBusca(e.target.value)} placeholder="Nombre o usuario" /></label>
      {error && <p className="error" role="alert">{error}</p>}
      <ul className="lista-cuentas">
        {opciones.map(({ cuenta, sugerida }) => {
          const otra = vinculadaCon(miembros, cuenta.id, miembro.id);
          const actual = miembro.portalPersonaId === cuenta.id;
          return (
            <li key={cuenta.id}>
              <button type="button" className="btn opcion-cuenta" disabled={enviando || actual} onClick={() => onElegir(cuenta.id)}>
                <span><strong>{cuenta.nombre}</strong> <span className="mono muted small">{cuenta.usuario || 'sin usuario'}</span></span>
                <span>
                  {sugerida && <span className="chip ok">Nombre parecido</span>}
                  {actual && <span className="chip">Es la actual</span>}
                  {otra && <span className="chip pendiente">Con {otra.fullName}</span>}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      {!opciones.length && <p className="muted">Ninguna cuenta activa coincide.</p>}
    </MarcoModal>
  );
}

export function ConfirmarCambio({ pendiente, enviando, error, onCancelar, onConfirmar }: {
  pendiente: Pendiente;
  enviando: boolean;
  error: string | null;
  onCancelar: () => void;
  onConfirmar: () => void;
}) {
  const { miembro, resumen: r } = pendiente;
  const cuenta = (x: CuentaPagina | null) => (x ? <><strong>{x.nombre}</strong> <span className="mono muted small">{x.usuario || 'sin usuario'}</span></> : <span className="chip agotado">Sin cuenta</span>);
  return (
    <MarcoModal titulo={r.nueva ? '¿Cambiar la cuenta?' : '¿Quitar el vínculo?'} onCerrar={onCancelar} enviando={enviando} sinConfirmar>
      <p>Persona del árbol: <strong>{miembro.fullName}</strong>{miembro.clientCode ? <span className="mono muted small"> {miembro.clientCode}</span> : null}</p>
      <p className="cambio-cuenta">{cuenta(r.anterior)} <span aria-label="pasa a">→</span> {cuenta(r.nueva)}</p>
      <div className="aviso-pendiente">
        <strong>Puntos de diciembre 2026 en adelante que se moverán</strong>
        <ul>
          {r.anterior && (
            <li>{r.anteriorSigueAqui
              ? <>Los de {r.anterior.nombre} <strong>no se mueven</strong>: su membresía o su nombre coinciden con esta persona, así que se le seguirán sumando a ella.</>
              : <>{n(r.puntosAnterior)} puntos de {r.anterior.nombre} dejan de contar para {miembro.fullName}.</>}
            </li>
          )}
          {r.nueva && <li>{n(r.puntosNueva)} puntos de {r.nueva.nombre} pasan a {miembro.fullName}.</li>}
        </ul>
        <p>{TEXTO_MESES_FIJOS}</p>
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      {/* Sin AccionesModal: esa sube los botones a la cabeza y quita "Cancelar"; aquí se piden los dos. */}
      <div className="acciones">
        <button type="button" className="btn" disabled={enviando} onClick={onCancelar}>Cancelar</button>
        <button type="button" className="btn primario" disabled={enviando} onClick={onConfirmar}>{enviando ? 'Guardando y recalculando…' : 'Sí, cambiar'}</button>
      </div>
    </MarcoModal>
  );
}

/** La cuenta elegida y la persona del árbol que la tenía al elegirla. */
export type EleccionLider = { cuentaId: string; miembroId: string };

/**
 * Ventana "Cambiar líder": la nueva líder se busca por su CUENTA de la página
 * (nombre, usuario o código). No salen la cuenta de ella ni las de su equipo;
 * las cuentas que no están en el árbol salen en gris y no se pueden elegir.
 */
export function CambiarLider({ persona, miembros, cuentas, error, onCerrar, onSeguir }: {
  persona: Miembro;
  miembros: Miembro[];
  cuentas: CuentaPagina[];
  error: string | null;
  onCerrar: () => void;
  onSeguir: (eleccion: EleccionLider | null) => void;
}) {
  const [busca, setBusca] = useState('');
  const [sinLider, setSinLider] = useState(false);
  const [eleccion, setEleccion] = useState<EleccionLider | null>(null);
  const elegida = eleccion?.cuentaId ?? '';
  const [falta, setFalta] = useState<string | null>(null);
  const excluir = useMemo(() => excluidasComoLider(miembros, persona.id), [miembros, persona.id]);
  const opciones = useMemo(() => cuentasParaLider(miembros, persona.id, cuentas, busca).slice(0, 30), [miembros, persona.id, cuentas, busca]);
  const actual = persona.leaderId ? miembros.find(m => m.id === persona.leaderId) : undefined;
  return (
    <MarcoModal titulo={`Cambiar líder de ${persona.fullName}`} onCerrar={onCerrar} sinConfirmar>
      <p>Líder actual: <strong>{actual ? actual.fullName : LIDER_ACTUAL_NINGUNO}</strong></p>
      {!sinLider && (
        <>
          <label className="campo"><span>Nueva líder</span>
            <input type="search" autoFocus value={busca} onChange={e => { setBusca(e.target.value); setFalta(null); }} placeholder="Nombre de la cuenta, usuario o código" />
          </label>
          <ul className="lista-cuentas">
            {opciones.map(o => {
              const puede = !!o.miembro && !o.esActual;
              return (
                <li key={o.cuenta.id}>
                  <button
                    type="button"
                    className={`btn opcion-cuenta${elegida === o.cuenta.id ? ' elegida' : ''}${o.miembro ? '' : ' fuera-del-arbol'}`}
                    disabled={!puede}
                    aria-pressed={elegida === o.cuenta.id}
                    onClick={() => { if (o.miembro) setEleccion({ cuentaId: o.cuenta.id, miembroId: o.miembro.id }); setFalta(null); }}
                  >
                    <span>
                      <strong>{o.cuenta.nombre}</strong> <span className="mono muted small">{o.cuenta.usuario || o.miembro?.clientCode || 'sin usuario'}</span>
                      {o.miembro && o.nombreDistinto && <span className="muted small linea">En el árbol: {o.miembro.fullName}</span>}
                      {!o.miembro && <span className="muted small linea">{TEXTO_CUENTA_FUERA}</span>}
                    </span>
                    <span>
                      {o.esActual && <span className="chip">Es su líder actual</span>}
                      {elegida === o.cuenta.id && <span className="chip ok">Elegida</span>}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
          {!opciones.length && <p className="muted">Ninguna cuenta activa coincide.</p>}
        </>
      )}
      <label className="check"><input type="checkbox" checked={sinLider} onChange={e => { setSinLider(e.target.checked); setFalta(null); }} /> Dejar sin líder (raíz del árbol)</label>
      {excluir.size > 1 && <p className="muted small">No aparecen ella ni las {(excluir.size - 1).toLocaleString('es-MX')} personas de su equipo.</p>}
      {(falta || error) && <p className="error" role="alert">{falta || error}</p>}
      <div className="acciones">
        <button type="button" className="btn" onClick={onCerrar}>Cancelar</button>
        <button type="button" className="btn primario" onClick={() => {
          if (!sinLider && !eleccion) return setFalta('Elige la cuenta de la nueva líder, o marca "Dejar sin líder".');
          onSeguir(sinLider ? null : eleccion);
        }}>Continuar</button>
      </div>
    </MarcoModal>
  );
}

export function ConfirmarLider({ resumen, enviando, error, onCancelar, onConfirmar }: {
  resumen: ResumenLider;
  enviando: boolean;
  error: string | null;
  onCancelar: () => void;
  onConfirmar: () => void;
}) {
  const t = textosCambioLider(resumen);
  return (
    <MarcoModal titulo="¿Cambiar la líder?" onCerrar={onCancelar} enviando={enviando} sinConfirmar>
      <p className="cambio-cuenta">{t.pasa}</p>
      {t.equipo && <p>{t.equipo}</p>}
      <div className="aviso-pendiente"><p>{TEXTO_OJO_LIDER}</p></div>
      {error && <p className="error" role="alert">{error}</p>}
      {/* Fila propia (sin AccionesModal, que quita "Cancelar"), como en cambiar cuenta. */}
      <div className="acciones">
        <button type="button" className="btn" disabled={enviando} onClick={onCancelar}>Cancelar</button>
        <button type="button" className="btn primario" disabled={enviando} onClick={onConfirmar}>{enviando ? 'Guardando…' : 'Sí, cambiar'}</button>
      </div>
    </MarcoModal>
  );
}

// ------------------------------------------------------------ Borrar personas sin cuenta (solo Administración)

/** Lista de las personas sin cuenta, con casillas (todas desmarcadas al inicio). */
export function BorrarSinCuenta({ miembros, cuentas, guardar, onRegresar, marcadasAlInicio }: {
  miembros: Miembro[];
  cuentas: Map<string, CuentaPagina>;
  guardar: Guardar;
  onRegresar: () => void;
  /** Solo para vistas previas: casillas ya marcadas. */
  marcadasAlInicio?: string[];
}) {
  const filas = useMemo(() => filasSinCuenta(miembros, cuentas), [miembros, cuentas]);
  const [marcadas, setMarcadas] = useState<Set<string>>(() => new Set(marcadasAlInicio ?? []));
  const [confirmar, setConfirmar] = useState(false);
  const [resultado, setResultado] = useState<string | null>(null);
  const { enviando, error, setError, enviar } = useEnvio();
  // Solo cuentan las marcadas que siguen en la lista (sin cuenta).
  const elegidas = filas.filter(f => marcadas.has(f.miembro.id));
  const seguras = idsSeguras(filas);
  const conPuntos = filas.filter(f => f.tienePuntos).length;
  const repetidas = filas.filter(f => f.posibleRepetida).length;
  const alternar = (id: string) => setMarcadas(m => { const x = new Set(m); if (x.has(id)) x.delete(id); else x.add(id); return x; });

  const borrar = () =>
    void enviar(async () => {
      const r = await borrarConRespaldo({
        miembros,
        ids: elegidas.map(f => f.miembro.id),
        cuentas,
        guardar: (cambiar, tipo, accion, descripcion) => guardar(cambiar, tipo, accion, descripcion)
      });
      if (!r.ok) return r.error;
      setConfirmar(false);
      setMarcadas(new Set());
      setResultado(r.mensaje);
      return null;
    });

  return (
    <div className="personas-arbol borrar-sin-cuenta">
      <div className="acciones izquierda"><button className="btn" onClick={onRegresar} disabled={enviando}>‹ Regresar a Personas del árbol</button></div>
      <h3>Borrar personas sin cuenta</h3>
      <p className="muted small">
        Personas del árbol que no tienen cuenta de la página. Revisa cada una: si tiene puntos o se parece a alguien con cuenta, mejor vincúlala con
        "Cambiar cuenta". Las cuentas de la página nunca se borran.
      </p>
      <dl className="resumen-mudanza contadores-personas">
        <div><dt>Sin cuenta</dt><dd>{n(filas.length)}</dd></div>
        <div><dt>Con puntos</dt><dd className="texto-alerta">{n(conPuntos)}</dd></div>
        <div><dt>Posibles repetidas</dt><dd className="texto-peligro">{n(repetidas)}</dd></div>
        <div><dt>Marcadas</dt><dd>{n(elegidas.length)}</dd></div>
      </dl>
      {resultado && <p className="aviso-ok" role="status">{resultado}</p>}
      {error && !confirmar && <p className="error" role="alert">{error}</p>}
      <div className="acciones izquierda">
        <button className="btn" disabled={enviando || !seguras.size} onClick={() => setMarcadas(new Set(seguras))}>Marcar las que no tienen puntos ni posible repetida</button>
        <button className="btn" disabled={enviando || !marcadas.size} onClick={() => setMarcadas(new Set())}>Desmarcar todas</button>
        <button className="btn peligro" disabled={enviando || !elegidas.length} onClick={() => { setError(null); setResultado(null); setConfirmar(true); }}>
          Borrar {n(elegidas.length)} {elegidas.length === 1 ? 'persona' : 'personas'}
        </button>
      </div>
      {!filas.length ? (
        <p className="muted">Todas las personas del árbol tienen cuenta.</p>
      ) : (
        <div className="tabla-desplazable">
          <table className="tabla">
            <thead>
              <tr>
                <th></th><th>Persona en el árbol</th><th>Código</th><th>Líder</th><th>Directas</th>
                {MESES_SIN_CUENTA.map(mk => <th key={mk} className="num">{etiquetaMes(mk)}</th>)}
                <th className="num">Total</th>
              </tr>
            </thead>
            <tbody>
              {filas.map(f => <FilaBorrar key={f.miembro.id} f={f} marcada={marcadas.has(f.miembro.id)} alternar={alternar} deshabilitada={enviando} />)}
            </tbody>
          </table>
        </div>
      )}
      {confirmar && (
        <ConfirmarBorrar elegidas={elegidas.map(f => f.miembro)} enviando={enviando} error={error} onCancelar={() => { setConfirmar(false); setError(null); }} onConfirmar={borrar} />
      )}
    </div>
  );
}

export function ConfirmarBorrar({ elegidas, enviando, error, onCancelar, onConfirmar }: {
  elegidas: Miembro[];
  enviando: boolean;
  error: string | null;
  onCancelar: () => void;
  onConfirmar: () => void;
}) {
  return (
    <MarcoModal titulo="¿Borrar del árbol?" onCerrar={onCancelar} enviando={enviando} sinConfirmar>
      <p>Se borrarán <strong>{n(elegidas.length)}</strong> {elegidas.length === 1 ? 'persona' : 'personas'}:</p>
      <ul className="lista-borrar">
        {elegidas.map(m => <li key={m.id}>{m.fullName || '(sin nombre)'}{m.clientCode ? <span className="mono muted small"> {m.clientCode}</span> : null}</li>)}
      </ul>
      <div className="aviso-pendiente"><p>{TEXTO_CONFIRMAR_BORRAR}</p></div>
      <p className="muted small">Antes de borrar se bajará a esta computadora un respaldo del árbol completo (.json). Si no se puede bajar, no se borra nada.</p>
      {error && <p className="error" role="alert">{error}</p>}
      {/* Fila propia (sin AccionesModal, que quita "Cancelar"). */}
      <div className="acciones">
        <button type="button" className="btn" disabled={enviando} onClick={onCancelar}>Cancelar</button>
        <button type="button" className="btn peligro" disabled={enviando} onClick={onConfirmar}>{enviando ? 'Respaldando y borrando…' : 'Sí, borrar'}</button>
      </div>
    </MarcoModal>
  );
}

function FilaBorrar({ f, marcada, alternar, deshabilitada }: { f: FilaSinCuenta; marcada: boolean; alternar: (id: string) => void; deshabilitada: boolean }) {
  const r = f.posibleRepetida;
  return (
    <tr className={f.tienePuntos ? 'fila-con-puntos' : ''}>
      <td><input type="checkbox" aria-label={`Marcar a ${f.miembro.fullName}`} checked={marcada} disabled={deshabilitada} onChange={() => alternar(f.miembro.id)} /></td>
      <td>
        <strong>{f.miembro.fullName || '(sin nombre)'}</strong>
        {f.tienePuntos && <span className="chip pendiente linea-aviso">{TEXTO_TIENE_PUNTOS}</span>}
        {r && <span className="texto-peligro small linea-aviso">{TEXTO_POSIBLE_REPETIDA(r.cuenta.nombre, r.miembro.clientCode || r.cuenta.usuario)}</span>}
      </td>
      <td className="mono">{f.miembro.clientCode || '—'}</td>
      <td>{f.lider?.fullName ?? <span className="muted">—</span>}</td>
      <td className="num">{f.directas}</td>
      {f.porMes.map(x => <td key={x.mk} className="num">{x.puntos ? pts(x.puntos) : <span className="muted">0</span>}</td>)}
      <td className="num"><strong>{pts(f.total)}</strong></td>
    </tr>
  );
}

/**
 * Cuentas de la página que todavía no están en el árbol (por ejemplo, una
 * inscripción aprobada antes de este cambio, o desde la página): se agregan
 * debajo de su líder y ligadas a su cuenta, y se recalculan sus puntos.
 */
function FueraDelArbol({ miembros, cuentas, guardar, onAviso, liderPorOmision = null }: { miembros: Miembro[]; cuentas: Map<string, CuentaPagina>; guardar: Guardar; onAviso: (m: string | null) => void; liderPorOmision?: string | null }) {
  const fuera = useMemo(() => cuentasFueraDelArbol(miembros, cuentas), [miembros, cuentas]);
  const [abierta, setAbierta] = useState(false);
  const { enviando, error, enviar } = useEnvio();
  if (!fuera.length) return null;
  const omision = liderPorOmision ? miembros.find(m => m.portalPersonaId === liderPorOmision) ?? null : null;
  const liderDe = (cta: CuentaPagina) => (cta.liderId ? miembros.find(m => m.portalPersonaId === cta.liderId) ?? null : null);
  const agregar = (cta: CuentaPagina) =>
    enviar(async () => {
      let texto = '';
      const err = await guardar(l => {
        const a = agregarCuentaAlArbol(l, { id: cta.id, nombre: cta.nombre, usuario: cta.usuario, liderPersonaId: cta.liderId ?? null, fecha: new Date().toISOString() }, liderPorOmision);
        texto = a.lider ? `debajo de ${a.lider.fullName}` : 'sin líder (muévela con "Cambiar líder")';
        return null;
      }, 'arbol', 'registrar_persona', () => `Árbol: se agregó a ${cta.nombre} (${cta.usuario || 'sin usuario'}) ${texto}, ligada a su cuenta`);
      if (err) return err;
      const fallas: string[] = [];
      for (const mk of mesesBrillo()) {
        const r = await sincronizarPuntos(db, mk);
        if (!r.ok) fallas.push(mk);
      }
      onAviso(`${cta.nombre} ya está en el árbol ${texto}.${fallas.length ? ` No se pudieron recalcular los puntos de ${fallas.join(', ')}: usa "Recalcular puntos".` : ' Sus compras ya cuentan.'}`);
      return null;
    });
  return (
    <div className="aviso-pendiente fuera-del-arbol">
      <button type="button" className="link" aria-expanded={abierta} onClick={() => setAbierta(!abierta)}>
        <strong>{fuera.length === 1 ? '1 cuenta no está en el árbol' : `${n(fuera.length)} cuentas no están en el árbol`}</strong>: sus compras no le suman puntos. {abierta ? 'Ocultar' : 'Ver'}
      </button>
      {abierta && (
        <ul className="lineas">
          {fuera.map(cta => {
            const lider = liderDe(cta);
            return (
              <li key={cta.id} className="linea">
                <div>
                  <strong>{cta.nombre}</strong> <span className="muted small">{cta.usuario || 'sin usuario'}</span>
                  <span className="muted small bloque">{lider ? `Su líder en el árbol: ${lider.fullName}` : omision && cta.id !== liderPorOmision ? `${cta.liderId ? 'Su líder todavía no está en el árbol' : 'Sin líder asignada'}: quedará con ${omision.fullName} (líder por omisión)` : cta.liderId ? 'Su líder todavía no está en el árbol: quedará sin líder' : 'Sin líder asignada'}</span>
                </div>
                <button className="btn" disabled={enviando} onClick={() => agregar(cta)}>Agregar al árbol</button>
              </li>
            );
          })}
        </ul>
      )}
      {error && <p className="error" role="alert">{error}</p>}
    </div>
  );
}
