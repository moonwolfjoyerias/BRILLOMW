// Plan MW → Árbol → "Personas del árbol" (solo Administración): todas las
// personas del árbol con su cuenta de la página. Cambiar o quitar la cuenta
// mueve los puntos de diciembre 2026 en adelante, por eso antes de guardar se
// muestra cuántos se mueven. Nunca borra personas ni junta registros.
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
  type ResumenCambio
} from '../arbol/personasArbol';
import { COL_COMPRAS } from '../compras/modelo';
import { INICIO_PUNTOS_BRILLO, type CompraParaPuntos } from '../compras/puntos';
import { mesTiendaHoy, sincronizarPuntos } from '../compras/sincronizar';
import type { Guardar } from './ArbolEditar';
import { MarcoModal, useEnvio } from './Modal';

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

export function PersonasArbol({ miembros, guardar }: { miembros: Miembro[]; guardar: Guardar }) {
  const personas = usePersonasAdmin(db, false);
  const [filtro, setFiltro] = useState<FiltroPersonas>('todas');
  const [busca, setBusca] = useState('');
  const [elegir, setElegir] = useState<Miembro | null>(null);
  const [pendiente, setPendiente] = useState<Pendiente | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [moverLider, setMoverLider] = useState<Miembro | null>(null);
  const [pendienteLider, setPendienteLider] = useState<ResumenLider | null>(null);
  const { enviando, error, setError, enviar } = useEnvio();

  const cuentas = useMemo(() => {
    if (personas.estado !== 'listo') return new Map<string, CuentaPagina>();
    return new Map(personas.personas.map(p => [p.id, { id: p.id, nombre: nombreCompletoPersona(p), usuario: p.usuario, activa: p.estado !== 'baja' }]));
  }, [personas]);
  const filas = useMemo(() => filasPersonasArbol(miembros, cuentas), [miembros, cuentas]);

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
      setAviso(`Listo: ${textosCambioLider(r).pasa.replace('pasará de', 'pasó de')}`);
      return null;
    });
  };

  const ocupado = !!(elegir || pendiente || moverLider || pendienteLider);

  return (
    <div className="personas-arbol">
      <p className="muted small">
        Todas las personas del árbol y la cuenta de la página con la que están vinculadas. Sus compras en BRILLO le suman puntos a la persona del árbol
        con la que está su cuenta. Aquí no se borra ni se junta a nadie.
      </p>
      <dl className="resumen-mudanza contadores-personas">
        <div><dt>Total</dt><dd>{n(c.total)}</dd></div>
        <div><dt>Vinculadas</dt><dd>{n(c.vinculadas)}</dd></div>
        <div><dt>Sin cuenta</dt><dd className="texto-peligro">{n(c.sinCuenta)}</dd></div>
        <div><dt>Nombre distinto</dt><dd className="texto-alerta">{n(c.nombreDistinto)}</dd></div>
      </dl>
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
