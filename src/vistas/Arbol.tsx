// Plan MW (solo Administración): todo lo de Emprendedoras y Líderes que va de
// la mano, en una sola sección con pestañas. Rangos, comisiones y boletos
// salen SIEMPRE del árbol de equipo (arbol/fuente.ts: solo la Firebase de MW):
//   Árbol completo · Comisiones (del árbol + pago y comprobante) ·
//   Rangos y logros · Constancia · Rifa del mes · Historiales · Editar · Personas del árbol
import { useEffect, useMemo, useRef, useState } from 'react';
import { db } from '../firebase';
import { equipoActual } from '../plataforma';
import type { PerfilUsuario } from '../sesion/perfil';
import { cambiarArbol } from '../arbol/acciones';
import { useArbol } from '../arbol/fuente';
import { PersonasArbol, useCuentasPagina } from './ArbolPersonas';
import { RecalcularResumenes } from './ArbolResumenes';
import { arbolVisible, coincideVista, textosBusquedaVista, TEXTO_OCULTAS, type ArbolVisible } from '../arbol/soloCuentas';
import { cuentaConBrillo, INICIO_PUNTOS_BRILLO } from '../compras/puntos';
import { sincronizarPuntos } from '../compras/sincronizar';
import { excelEquipo, excelHistorialComisiones, excelHistorialRangos, excelPagoComisiones } from '../arbol/excel';
import {
  comisionesDelMes,
  esMesMensual,
  etiquetaMes,
  fijarPagado,
  fijarSinAcompanamiento,
  fijarRangoManual,
  fijarRastreo,
  historialComisiones,
  historialRangos,
  lideres,
  mapaHijos,
  mesesConPuntos,
  normalizarNombre,
  puntosPeriodo,
  RANGOS,
  redondear2,
  subarbol,
  type Miembro,
  type RangoKey
} from '../arbol/modelo';
type Comision = NonNullable<ReturnType<typeof comisionesDelMes>>;
import { AuditoriaRango, ComisionesLider, mxn, pts, ResumenLineas } from './ArbolDetalle';
import { EditarArbol, ElegirPersona, type Guardar } from './ArbolEditar';
import { PagoComprobante, RangosYLogros } from './PlanMWArbol';
import { RangoConPase } from './PaseRango';
import { PlanConstanciaVista } from './PlanConstancia';
import { useComisiones } from '../comisiones/acciones';
import { clavePago, infoSubPeriodo, periodoPorPagar, type PeriodoPago } from '../comisiones/modelo';
import type { SubPeriodo } from '../planmw/modelo';
import { usePersonasAdmin } from '../personas/acciones';
import type { PersonaAdmin } from '../personas/modelo';
import { personasPorMiembro } from '../arbol/planmw';
import { Rifa } from './Rifa';

type Pestana = 'arbol' | 'comisiones' | 'rangos' | 'constancia' | 'rifa' | 'reportes' | 'editar' | 'personas';
type Ventana = { tipo: 'auditoria' | 'lineas' | 'comisiones' | 'pago'; id: string } | null;

const GRUPOS: { titulo: string; pestanas: [Pestana, string][] }[] = [
  { titulo: 'Pagos y premios', pestanas: [['comisiones', 'Comisiones'], ['rangos', 'Rangos y logros'], ['constancia', 'Constancia'], ['rifa', 'Rifa del mes']] },
  { titulo: 'Árbol', pestanas: [['arbol', 'Árbol completo'], ['reportes', 'Historiales'], ['editar', 'Editar árbol'], ['personas', 'Personas del árbol']] }
];
/** Pestañas que no usan el mes del árbol (tienen el suyo). */
const SIN_MES = new Set<Pestana>(['constancia', 'rifa', 'personas']);

const fechaHora = (iso: string | null) => (iso ? new Date(iso).toLocaleString('es-MX', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : 'Sin registros todavía');

export function PlanMW({ perfil }: { perfil: PerfilUsuario }) {
  const arbol = useArbol();
  const [pestana, setPestanaBase] = useState<Pestana>('comisiones');
  // "Revisar y borrar" (Árbol completo) abre Personas del árbol directo en la lista para borrar.
  const [abrirBorrar, setAbrirBorrar] = useState(false);
  const setPestana = (p: Pestana) => { setAbrirBorrar(false); setPestanaBase(p); };
  // Abre en el último periodo que ya cerró (el que toca pagar).
  const porPagar = useMemo(() => periodoPorPagar(), []);
  const [mk, setMk] = useState<string>('');
  const [sub, setSub] = useState<SubPeriodo | 'mes'>(porPagar.sub);
  const [ventana, setVentana] = useState<Ventana>(null);
  const miembros = arbol.estado === 'listo' ? arbol.miembros : null;
  const meses = useMemo(() => (miembros ? mesesConPuntos(miembros) : []), [miembros]);
  useEffect(() => { if (meses.length && !meses.includes(mk)) setMk(meses.includes(porPagar.mk) ? porPagar.mk : meses[0]); }, [meses, mk, porPagar]);

  if (perfil.rol !== 'admin') return <p className="muted">Solo Administración maneja el Plan MW.</p>;

  const navegacion = (
    <nav className="pestanas pestanas-plan" aria-label="Secciones del Plan MW">
      {GRUPOS.map(g => (
        <div key={g.titulo} className="grupo-pestanas">
          <span className="grupo-titulo">{g.titulo}</span>
          <div className="grupo-botones">
            {g.pestanas.map(([k, t]) => (
              <button key={k} className={pestana === k ? 'nav-boton activo' : 'nav-boton'} aria-current={pestana === k ? 'page' : undefined} onClick={() => setPestana(k)}>{t}</button>
            ))}
          </div>
        </div>
      ))}
    </nav>
  );
  const encabezado = (
    <div className="encabezado-seccion">
      <h1>Plan MW</h1>
      <p className="muted">Rangos, comisiones y boletos salen del árbol de equipo (guardado en la Firebase de MW).</p>
    </div>
  );

  // Constancia y Rifa no dependen del árbol para mostrarse.
  if (pestana === 'constancia' || pestana === 'rifa') {
    return (
      <section className="arbol plan-mw">
        {encabezado}
        {navegacion}
        {pestana === 'constancia' ? <PlanConstanciaVista perfil={perfil} embebido /> : <Rifa perfil={perfil} embebido />}
      </section>
    );
  }
  if (arbol.estado === 'error') return <section className="arbol plan-mw">{encabezado}{navegacion}<p className="error" role="alert">{arbol.mensaje}</p></section>;
  if (arbol.estado !== 'listo' || !miembros || !mk) return <section className="arbol plan-mw">{encabezado}{navegacion}<p className="muted">Cargando el árbol…</p></section>;

  const guardar: Guardar = async (cambiar, tipo, accion, descripcion) => {
    const r = await cambiarArbol(db, cambiar, tipo, perfil, equipoActual(), { accion, descripcion });
    return r.ok ? null : r.error;
  };

  // Auditoría de rango: pantalla completa (con "Regresar"), no ventana.
  if (ventana?.tipo === 'auditoria') {
    return <section className="arbol plan-mw"><AuditoriaRango miembros={miembros} id={ventana.id} mk={mk} perfil={perfil} guardar={guardar} onCerrar={() => setVentana(null)} /></section>;
  }

  return (
    <section className="arbol plan-mw">
      {encabezado}
      {navegacion}
      {!SIN_MES.has(pestana) && (
        <div className="filtros-estadisticas barra-mes-plan">
          <label className="campo"><span>Mes</span>
            <select value={mk} onChange={e => setMk(e.target.value)}>{meses.map(m => <option key={m} value={m}>{etiquetaMes(m)}</option>)}</select>
          </label>
          <details className="detalle-puntos">
            <summary className="muted small">Puntos al {fechaHora(arbol.meta.lastPointsUpdate)} · {miembros.length} personas</summary>
            <div className="muted small arbol-meta"><span>Árbol actualizado: {fechaHora(arbol.meta.lastTreeUpdate)}</span></div>
            <PuntosDesdeBrillo mk={mk} rol={perfil.rol} />
          </details>
        </div>
      )}
      {pestana === 'arbol' && <VistaArbol miembros={miembros} mk={mk} abrir={setVentana} irABorrar={() => { setAbrirBorrar(true); setPestana('personas'); }} />}
      {pestana === 'comisiones' && <Comisiones miembros={miembros} mk={mk} sub={sub} setSub={setSub} guardar={guardar} abrir={setVentana} perfil={perfil} />}
      {pestana === 'rangos' && <RangosYLogros miembros={miembros} mk={mk} perfil={perfil} guardar={guardar} abrirAuditoria={id => setVentana({ tipo: 'auditoria', id })} />}
      {pestana === 'reportes' && <Reportes miembros={miembros} />}
      {pestana === 'editar' && <EditarArbol miembros={miembros} mk={mk} guardar={guardar} />}
      {pestana === 'personas' && <><PersonasArbol key={abrirBorrar ? 'borrar' : 'lista'} miembros={miembros} guardar={guardar} abrirBorrar={abrirBorrar} perfil={perfil} /><RecalcularResumenes perfil={perfil} miembros={miembros} /></>}

      {ventana?.tipo === 'lineas' && <ResumenLineas miembros={miembros} id={ventana.id} mk={mk} onCerrar={() => setVentana(null)} />}
      {ventana?.tipo === 'comisiones' && <ComisionesLider miembros={miembros} id={ventana.id} mk={mk} onCerrar={() => setVentana(null)} />}
      {ventana?.tipo === 'pago' && <PagoComprobante miembros={miembros} liderId={ventana.id} mk={mk} perfil={perfil} onCerrar={() => setVentana(null)} />}
    </section>
  );
}

// ------------------------------------------------------------ Árbol completo

/**
 * Árbol completo: solo personas con cuenta de la página, con el nombre y el
 * usuario de la CUENTA. Las que no tienen cuenta no se muestran y su equipo
 * cuelga de su líder con cuenta más cercana (solo en la vista; no cambia datos).
 */
function VistaArbol({ miembros, mk, abrir, irABorrar }: { miembros: Miembro[]; mk: string; abrir: (v: Ventana) => void; irABorrar: () => void }) {
  const c = useCuentasPagina();
  const cuentas = c.estado === 'listo' ? c.cuentas : null;
  // Las cuentas dadas de baja no se muestran: su equipo cuelga de su líder con cuenta más cercana (solo en la vista).
  const vista = useMemo(() => (cuentas ? arbolVisible(miembros, new Map([...cuentas].filter(([, c]) => c.activa))) : null), [miembros, cuentas]);
  if (c.estado === 'error') return <p className="error">No se pudieron leer las cuentas de la página.</p>;
  if (!vista) return <p className="muted">Cargando las cuentas de la página…</p>;
  return <VistaArbolCuentas miembros={miembros} vista={vista} mk={mk} abrir={abrir} irABorrar={irABorrar} />;
}

export function VistaArbolCuentas({ miembros: todos, vista, mk, abrir, irABorrar }: { miembros: Miembro[]; vista: ArbolVisible; mk: string; abrir: (v: Ventana) => void; irABorrar: () => void }) {
  // "miembros" aquí son las copias de la vista (nombre de la cuenta, líder visible); los datos reales son "todos".
  const miembros = vista.miembrosVista;
  const hijos = useMemo(() => mapaHijos(miembros), [miembros]);
  const porId = useMemo(() => new Map(miembros.map(m => [m.id, m])), [miembros]);
  const [desde, setDesde] = useState('');
  const [zoom, setZoom] = useState(1);
  const [abiertos, setAbiertos] = useState<Set<string>>(() => new Set());
  const [elegido, setElegido] = useState('');
  const [busca, setBusca] = useState('');
  const [iCoincidencia, setICoincidencia] = useState(0);
  const contenedor = useRef<HTMLDivElement>(null);

  const raices = useMemo(() => {
    if (desde && porId.has(desde)) return [porId.get(desde)!];
    return miembros.filter(m => !m.leaderId || !porId.has(m.leaderId)).sort((a, b) => a.fullName.localeCompare(b.fullName));
  }, [miembros, porId, desde]);
  const visibles = useMemo(() => {
    const s = new Set<string>();
    for (const r of raices) subarbol(miembros, r.id).forEach(id => s.add(id));
    return s;
  }, [miembros, raices]);
  const q = normalizarNombre(busca);
  const coincidencias = useMemo(() => (busca.trim() ? miembros.filter(m => visibles.has(m.id) && coincideVista(vista.porId.get(m.id), busca)) : []), [miembros, visibles, busca, vista]);

  // Abre el camino hasta la persona y la muestra.
  function irA(id: string) {
    const camino = new Set(abiertos);
    for (let p = porId.get(id); p?.leaderId && porId.has(p.leaderId); p = porId.get(p.leaderId)) camino.add(p.leaderId);
    setAbiertos(camino);
    setElegido(id);
    setTimeout(() => contenedor.current?.querySelector(`[data-id="${id}"]`)?.scrollIntoView({ block: 'center', behavior: 'smooth' }), 50);
  }
  useEffect(() => { setICoincidencia(0); if (coincidencias[0]) irA(coincidencias[0].id); }, [q]); // eslint-disable-line react-hooks/exhaustive-deps

  const idsCoincidencias = useMemo(() => new Set(coincidencias.map(c => c.id)), [coincidencias]);
  const elegidoM = porId.get(elegido);
  const alternar = (id: string) => setAbiertos(a => { const n = new Set(a); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  const nodo = (m: Miembro, nivel: number): React.ReactElement => {
    const hs = (hijos.get(m.id) ?? []).slice().sort((a, b) => a.fullName.localeCompare(b.fullName));
    const abierto = abiertos.has(m.id) || nivel < 1;
    const p = puntosPeriodo(m, mk);
    const coincide = idsCoincidencias.has(m.id);
    return (
      <li key={m.id}>
        <div className={`nodo-arbol${elegido === m.id ? ' elegido' : ''}${coincide ? ' coincide' : ''}`} data-id={m.id}>
          {hs.length ? <button className="btn mini abrir-nodo" aria-label={abierto ? 'Cerrar equipo' : 'Abrir equipo'} onClick={() => alternar(m.id)}>{abierto ? '−' : '+'}</button> : <span className="abrir-nodo" />}
          <button className="nombre-nodo" onClick={() => setElegido(m.id)}>
            <strong>{m.fullName}</strong>
            <span className="muted small">{m.clientCode || 'sin usuario'} · {esMesMensual(mk) ? `Mes ${pts(p.p1 + p.p2)}` : `P1 ${pts(p.p1)} · P2 ${pts(p.p2)}`}{hs.length ? ` · ${hs.length} directa(s)` : ''}</span>
          </button>
        </div>
        {abierto && hs.length > 0 && <ul>{hs.map(h => nodo(h, nivel + 1))}</ul>}
      </li>
    );
  };

  const reales = new Map(todos.map(m => [m.id, m]));
  return (
    <div className="vista-arbol">
      {vista.ocultas.length > 0 && (
        <div className="aviso-pendiente aviso-ocultas" role="status">
          <span>{TEXTO_OCULTAS(vista.ocultas.length)}</span>
          <button className="btn mini" onClick={irABorrar}>Revisar y borrar</button>
        </div>
      )}
      <div className="filtros-estadisticas no-fija">
        <label className="campo"><span>Buscar persona</span><input type="search" value={busca} onChange={e => setBusca(e.target.value)} placeholder="Nombre de la cuenta, usuario o membresía" /></label>
        {q && (
          <div className="campo"><span>{coincidencias.length ? `${iCoincidencia + 1} de ${coincidencias.length}` : 'Sin coincidencias'}</span>
            <div className="en-linea">
              <button className="btn mini" disabled={!coincidencias.length} onClick={() => { const i = (iCoincidencia - 1 + coincidencias.length) % coincidencias.length; setICoincidencia(i); irA(coincidencias[i].id); }}>‹ Anterior</button>
              <button className="btn mini" disabled={!coincidencias.length} onClick={() => { const i = (iCoincidencia + 1) % coincidencias.length; setICoincidencia(i); irA(coincidencias[i].id); }}>Siguiente ›</button>
            </div>
          </div>
        )}
        <ElegirPersona miembros={miembros} valor={desde} onElegir={setDesde} etiqueta="Ver desde" placeholder="Todo el árbol" buscarEn={m => textosBusquedaVista(vista.porId.get(m.id))} />
        <div className="campo"><span>Zoom</span>
          <div className="en-linea">
            <button className="btn mini" onClick={() => setZoom(z => Math.max(0.6, z - 0.1))} aria-label="Alejar">−</button>
            <button className="btn mini" onClick={() => setZoom(1)}>{Math.round(zoom * 100)}%</button>
            <button className="btn mini" onClick={() => setZoom(z => Math.min(1.4, z + 0.1))} aria-label="Acercar">+</button>
          </div>
        </div>
        <div className="campo"><span>&nbsp;</span>
          <div className="en-linea">
            <button className="btn mini" onClick={() => setAbiertos(new Set(miembros.filter(m => hijos.has(m.id)).map(m => m.id)))}>Abrir todo</button>
            <button className="btn mini" onClick={() => setAbiertos(new Set())}>Cerrar todo</button>
          </div>
        </div>
      </div>
      {elegidoM && reales.get(elegidoM.id) && <FichaPersona miembros={todos} m={reales.get(elegidoM.id)!} nombre={elegidoM.fullName} usuario={elegidoM.clientCode ?? undefined} liderVista={elegidoM.leaderId ? porId.get(elegidoM.leaderId)?.fullName : undefined} mk={mk} abrir={abrir} verDesde={() => { setDesde(elegidoM.id); setAbiertos(a => new Set([...a, elegidoM.id])); }} />}
      {!miembros.length ? (
        <p className="muted">{todos.length ? 'Nadie del árbol tiene cuenta de la página todavía.' : 'El árbol está vacío. Registra personas o importa el Excel en "Editar árbol".'}</p>
      ) : (
        <div className="arbol-lienzo" ref={contenedor} style={{ fontSize: `${zoom}rem` }}>
          <ul className="arbol-raiz">{raices.map(r => nodo(r, 0))}</ul>
        </div>
      )}
    </div>
  );
}

function FichaPersona({ miembros, m, nombre, usuario, liderVista, mk, abrir, verDesde }: {
  miembros: Miembro[];
  m: Miembro;
  /** Nombre y usuario de la cuenta (lo que se ve en el árbol). */
  nombre: string;
  usuario?: string;
  /** Su líder con cuenta más cercana (la de la vista). */
  liderVista?: string;
  mk: string;
  abrir: (v: Ventana) => void;
  verDesde: () => void;
}) {
  const p = puntosPeriodo(m, mk);
  const equipo = subarbol(miembros, m.id).size - 1;
  const c = comisionesDelMes(miembros, m.id, mk);
  return (
    <div className="ficha-arbol">
      <div>
        <strong>{nombre}</strong>
        {normalizarNombre(nombre) !== normalizarNombre(m.fullName) && <span className="muted small"> (en el árbol: {m.fullName})</span>}
        <div className="muted small">
          {usuario || 'Sin usuario'}{m.clientCode && m.clientCode !== usuario ? ` · Membresía ${m.clientCode}` : ''} · Ticket {m.ticketNumber || '—'} · Líder: {liderVista ?? 'ninguno'}
          {m.joinedAt && ` · Se integró ${m.joinedAt}`}
        </div>
        <div className="small">{esMesMensual(mk) ? <>Puntos del mes <b>{pts(p.p1 + p.p2)}</b></> : <>P1 <b>{pts(p.p1)}</b> · P2 <b>{pts(p.p2)}</b> · Total <b>{pts(p.p1 + p.p2)}</b></>} · Equipo: <b>{equipo}</b>{c && equipo > 0 ? <> · Rango vigente: <b><RangoConPase info={c.rangoInfo} /></b> · Comisión: <b>{mxn(c.total)}</b></> : null}</div>
      </div>
      <div className="acciones izquierda">
        <button className="btn mini" onClick={() => abrir({ tipo: 'lineas', id: m.id })}>Resumen por línea</button>
        <button className="btn mini" onClick={() => abrir({ tipo: 'auditoria', id: m.id })}>Auditoría de rango</button>
        {equipo > 0 && <button className="btn mini" onClick={() => abrir({ tipo: 'comisiones', id: m.id })}>Comisiones</button>}
        {equipo > 0 && <button className="btn mini" onClick={() => excelEquipo(miembros, m.id, mk)}>Excel del equipo</button>}
        {equipo > 0 && <button className="btn mini" onClick={verDesde}>Ver desde aquí</button>}
      </div>
    </div>
  );
}

// ------------------------------------------------------------ Comisiones por líder

type VerPeriodo = SubPeriodo | 'mes';

function Comisiones({ miembros, mk, sub: subElegido, setSub, guardar, abrir, perfil }: { miembros: Miembro[]; mk: string; sub: VerPeriodo; setSub: (s: VerPeriodo) => void; guardar: Guardar; abrir: (v: Ventana) => void; perfil: PerfilUsuario }) {
  // Plan 2027: desde enero 2027 el mes es UN solo periodo (lo decide el mes, no la fecha de pago).
  const mensual = esMesMensual(mk);
  const sub: VerPeriodo = mensual ? 'mes' : subElegido;
  const [busca, setBusca] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [guardando, setGuardando] = useState<string | null>(null);
  const com = useComisiones(db);
  const per = usePersonasAdmin(db, false);
  const personaDe = useMemo(() => (per.estado === 'listo' ? personasPorMiembro(miembros, per.personas) : new Map<string, PersonaAdmin>()), [per, miembros]);
  const filas = useMemo(() => lideres(miembros).map(m => ({ m, c: comisionesDelMes(miembros, m.id, mk)! })), [miembros, mk]);
  const q = normalizarNombre(busca);
  const vistas = q ? filas.filter(f => normalizarNombre(f.m.fullName).includes(q)) : filas;

  // Lo de cada líder en el periodo elegido.
  const monto = (c: Comision) => redondear2(sub === 'p1' ? c.periodo1.totalComision : sub === 'p2' ? c.periodo2.totalComision : c.total);
  const pagoDe = (m: Miembro, s: PeriodoPago) => {
    const p = personaDe.get(m.id);
    return p && com.estado === 'listo' ? com.pagos[clavePago(p.id, mk, s)] : undefined;
  };
  const pagado = (m: Miembro) => (mensual ? pagoDe(m, 'mes')?.estado === 'pagada' : sub === 'mes' ? !!m.commissionPaid?.[mk] : pagoDe(m, sub)?.estado === 'pagada');
  const conMonto = filas.filter(f => monto(f.c) > 0);
  const total = filas.reduce((s, f) => s + monto(f.c), 0);
  const yaPagado = filas.filter(f => pagado(f.m)).reduce((s, f) => s + monto(f.c), 0);
  const info = mensual ? infoSubPeriodo(mk, 'mes') : sub === 'mes' ? null : infoSubPeriodo(mk, sub);

  // "No hizo acompañamiento" (solo meses mensuales): motivo obligatorio; queda en Actividad.
  async function acompanamiento(m: Miembro, c: Comision, marcar: boolean) {
    const p = pagoDe(m, 'mes');
    if (p?.estado === 'pagada' && !window.confirm(`Ojo: la comisión de ${m.fullName} de ${etiquetaMes(mk)} ya se registró como PAGADA (${mxn(p.montoPagado ?? 0)}). ${marcar ? 'Marcarla en $0' : 'Quitar la marca'} no cambia el pago ya registrado. ¿Seguir?`)) return;
    const motivo = window.prompt(marcar
      ? `¿Por qué ${m.fullName} no hizo acompañamiento en ${etiquetaMes(mk)}? (obligatorio; su comisión del mes queda en $0, calculada ${mxn(c.totalCalculado)})`
      : `¿Por qué se quita la marca de "No hizo acompañamiento" de ${m.fullName} en ${etiquetaMes(mk)}? (obligatorio)`);
    if (motivo === null) return;
    if (!motivo.trim()) { setError('Escribe el motivo: es obligatorio.'); return; }
    const antes = c.sinAcompanamiento?.motivo ?? '';
    await cambiar(m, 'acompanamiento', l => fijarSinAcompanamiento(l, m.id, mk, marcar ? motivo : null, perfil.nombre),
      marcar
        ? `Árbol: ${m.fullName} NO hizo acompañamiento en ${etiquetaMes(mk)}: comisión del mes $0 (calculada ${mxn(c.totalCalculado)}). Motivo: ${motivo.trim()}`
        : `Árbol: se quitó "No hizo acompañamiento" de ${m.fullName} en ${etiquetaMes(mk)} (vuelve a cobrar ${mxn(c.totalCalculado)}). Motivo: ${motivo.trim()}. Marca anterior: ${antes}`);
  }

  async function cambiar(m: Miembro, que: string, f: (l: Miembro[]) => string | null, desc: string) {
    setError(null);
    setGuardando(m.id + que);
    const err = await guardar(f, 'pagos', que, desc);
    setGuardando(null);
    if (err) setError(err);
  }

  return (
    <div className="comisiones-plan">
      <div className="periodo-comisiones" role="tablist" aria-label="Periodo">
        {mensual ? (
          <button role="tab" aria-selected className="nav-boton activo">
            {info!.label}
            <span className="muted small bloque">se paga el {info!.fechaPago}</span>
          </button>
        ) : (['p1', 'p2', 'mes'] as VerPeriodo[]).map(k => (
          <button key={k} role="tab" aria-selected={sub === k} className={sub === k ? 'nav-boton activo' : 'nav-boton'} onClick={() => setSub(k)}>
            {k === 'mes' ? 'Mes completo' : infoSubPeriodo(mk, k).label}
            <span className="muted small bloque">{k === 'mes' ? etiquetaMes(mk) : `se paga el ${infoSubPeriodo(mk, k).fechaPago}`}</span>
          </button>
        ))}
      </div>

      <div className="resumen-apartados resumen-comisiones">
        <div className="dato"><span>A pagar</span><strong>{mxn(total)}</strong><small className="muted">{conMonto.length} de {filas.length} líderes con comisión</small></div>
        <div className="dato"><span>Pagado</span><strong>{mxn(yaPagado)}</strong></div>
        <div className={`dato${total - yaPagado > 0.009 ? ' alerta' : ''}`}><span>Pendiente</span><strong>{mxn(total - yaPagado)}</strong></div>
      </div>

      <div className="filtros-estadisticas no-fija">
        <label className="campo"><span>Buscar líder</span><input type="search" value={busca} onChange={e => setBusca(e.target.value)} /></label>
        <button className="btn" onClick={() => setError(excelPagoComisiones(miembros, mk, mensual ? { sub: 'mes', etiqueta: info!.label, estado: m => (pagado(m) ? 'Pagado' : 'Pendiente') } : sub === 'mes' ? undefined : { sub, etiqueta: info!.label, estado: m => (pagado(m) ? 'Pagado' : 'Pendiente') }))}>Descargar Excel de pago</button>
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      <p className="muted small">
        {mensual
          ? `Plan mensual: ${etiquetaMes(mk)} se calcula y se paga completo (cierre el último día, se paga el ${info!.fechaPago}). Cobra quien compró en el mes lo mínimo de su rango (Plata y Oro $3,000; Diamante y Corona $6,000; sin rango $3,000). `
          : info ? `${info.label} de ${etiquetaMes(mk)} · se paga el ${info.fechaPago}. ` : `${etiquetaMes(mk)} completo. `}
        Con el rango logrado en el mes anterior (o el capturado a mano). Montos netos, sin IVA.
        {(mensual || sub !== 'mes') && ' "Pagado" sale de los pagos registrados en "Pagar".'}
      </p>
      <div className="tabla-desplazable">
        <table className="tabla tabla-comisiones-arbol">
          <thead>
            <tr>
              <th>Líder</th><th>Rango que se paga</th>
              {mensual ? <><th className="num">Comisión del mes</th><th>Acompañamiento</th><th>Pago</th></> : sub === 'mes' ? <><th className="num">Periodo 1</th><th className="num">Periodo 2</th><th className="num">Total</th><th>Pagado</th><th>Clave de rastreo</th></> : <><th className="num">Comisión</th><th>Pago</th></>}
              <th></th>
            </tr>
          </thead>
          <tbody>
            {vistas.map(({ m, c }) => {
              const p = mensual ? pagoDe(m, 'mes') : sub === 'mes' ? undefined : pagoDe(m, sub);
              const periodo = sub === 'p1' ? c.periodo1 : c.periodo2;
              return (
                <tr key={m.id} className={monto(c) > 0 ? '' : 'fila-apagada'}>
                  <td><strong>{m.fullName}</strong><div className="muted small">{c.equipo.length} en su equipo</div></td>
                  <td>
                    <select value={m.manualRank?.[mk] ?? ''} disabled={guardando === m.id + 'rango_manual'} aria-label={`Rango de ${m.fullName}`} onChange={e => {
                      const k = e.target.value as RangoKey | '';
                      void cambiar(m, 'rango_manual', l => fijarRangoManual(l, m.id, mk, k), `Árbol: rango manual de ${m.fullName} en ${etiquetaMes(mk)}: ${k ? RANGOS.find(r => r.key === k)?.label : 'calculado'}`);
                    }}>
                      <option value="">{c.esManual ? 'Calculado' : `${c.rangoInfo.rango.label} (calculado)`}</option>
                      {RANGOS.slice().reverse().map(r => <option key={r.key} value={r.key}>{r.label} (a mano)</option>)}
                    </select>
                  </td>
                  {mensual ? (
                    <>
                      <td className="num">
                        <strong>{mxn(c.total)}</strong>
                        {c.mes!.gated && <div className="error small">sin compra mínima del mes ({mxn(c.mes!.compraLiderPeriodo)} de {mxn(c.mes!.minRequerido)})</div>}
                        {c.sinAcompanamiento && <div className="muted small">calculada {mxn(c.totalCalculado)}</div>}
                      </td>
                      <td>
                        {c.sinAcompanamiento ? (
                          <>
                            <span className="chip agotado">No hizo acompañamiento</span>
                            <div className="muted small">Motivo: {c.sinAcompanamiento.motivo}</div>
                            <button className="btn mini" disabled={guardando === m.id + 'acompanamiento'} onClick={() => void acompanamiento(m, c, false)}>Quitar marca</button>
                          </>
                        ) : (
                          <button className="btn mini" disabled={guardando === m.id + 'acompanamiento'} onClick={() => void acompanamiento(m, c, true)}>No hizo acompañamiento</button>
                        )}
                      </td>
                      <td>
                        {p?.estado === 'pagada'
                          ? <span className="chip ok">Pagada {p.fechaPago ? new Date(p.fechaPago).toLocaleDateString('es-MX', { day: 'numeric', month: 'short' }) : ''}</span>
                          : !personaDe.get(m.id) && per.estado === 'listo' ? <span className="muted small">Sin vincular con la página</span>
                            : c.total > 0 ? <span className="chip pendiente">Pendiente</span> : <span className="muted small">—</span>}
                      </td>
                    </>
                  ) : sub === 'mes' ? (
                    <>
                      <td className="num">{mxn(c.periodo1.totalComision)}{c.periodo1.gated && <div className="error small">sin compra mínima</div>}</td>
                      <td className="num">{mxn(c.periodo2.totalComision)}{c.periodo2.gated && <div className="error small">sin compra mínima</div>}</td>
                      <td className="num"><strong>{mxn(c.total)}</strong></td>
                      <td>
                        <label className="check"><input type="checkbox" checked={!!m.commissionPaid?.[mk]} disabled={guardando === m.id + 'pagado'} onChange={e => {
                          const v = e.target.checked;
                          void cambiar(m, 'pagado', l => fijarPagado(l, m.id, mk, v), `Árbol: comisión de ${m.fullName} (${etiquetaMes(mk)}) marcada como ${v ? 'pagada' : 'pendiente'}`);
                        }} /> {m.commissionPaid?.[mk] ? 'Pagado' : 'Pendiente'}</label>
                      </td>
                      <td>
                        <input className="input-rastreo" defaultValue={m.commissionTracking?.[mk] ?? ''} key={`${m.id}-${mk}-${m.commissionTracking?.[mk] ?? ''}`} placeholder="SPEI…" onBlur={e => {
                          const v = e.target.value.trim();
                          if (v === (m.commissionTracking?.[mk] ?? '')) return;
                          void cambiar(m, 'rastreo', l => fijarRastreo(l, m.id, mk, v), `Árbol: clave de rastreo de ${m.fullName} (${etiquetaMes(mk)}): ${v || 'borrada'}`);
                        }} />
                      </td>
                    </>
                  ) : (
                    <>
                      <td className="num"><strong>{mxn(periodo.totalComision)}</strong>{periodo.gated && <div className="error small">sin compra mínima</div>}</td>
                      <td>
                        {p?.estado === 'pagada'
                          ? <span className="chip ok">Pagada {p.fechaPago ? new Date(p.fechaPago).toLocaleDateString('es-MX', { day: 'numeric', month: 'short' }) : ''}</span>
                          : !personaDe.get(m.id) && per.estado === 'listo' ? <span className="muted small">Sin vincular con la página</span>
                            : periodo.totalComision > 0 ? <span className="chip pendiente">Pendiente</span> : <span className="muted small">—</span>}
                      </td>
                    </>
                  )}
                  <td>
                    <div className="acciones izquierda sin-margen">
                      <button className="btn mini" onClick={() => abrir({ tipo: 'comisiones', id: m.id })}>Detalle</button>
                      <button className="btn mini primario" onClick={() => abrir({ tipo: 'pago', id: m.id })}>Pagar</button>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {!vistas.length && <p className="muted">{filas.length ? 'Ninguna líder coincide con la búsqueda.' : 'Todavía no hay ningún líder con equipo propio.'}</p>}
    </div>
  );
}

// ------------------------------------------------------------ Reportes e historiales

function Reportes({ miembros }: { miembros: Miembro[] }) {
  const [error, setError] = useState<string | null>(null);
  const rangos = useMemo(() => historialRangos(miembros, 6), [miembros]);
  const comisiones = useMemo(() => historialComisiones(miembros, 6), [miembros]);
  return (
    <div className="arbol-reportes">
      {error && <p className="error" role="alert">{error}</p>}
      <details className="tarjeta-caja" open>
        <summary><h3>Historial de rangos (6 meses)</h3></summary>
        <div className="tabla-desplazable">
          <table className="tabla">
            <thead><tr><th>Líder</th>{rangos.meses.map(m => <th key={m}>{etiquetaMes(m)}</th>)}</tr></thead>
            <tbody>{rangos.filas.map(f => <tr key={f.miembro.id}><td>{f.miembro.fullName}</td>{f.rangos.map((r, i) => <td key={i} className={`rango-${r.key}`}>{r.label}</td>)}</tr>)}</tbody>
          </table>
        </div>
        <div className="acciones"><button className="btn" onClick={() => setError(excelHistorialRangos(miembros))}>Descargar Excel</button></div>
      </details>
      <details className="tarjeta-caja">
        <summary><h3>Historial de comisiones (6 meses)</h3></summary>
        <div className="tabla-desplazable">
          <table className="tabla">
            <thead><tr><th>Líder</th>{comisiones.meses.map(m => <th key={m} className="num">{etiquetaMes(m)}</th>)}<th className="num">Acumulado</th></tr></thead>
            <tbody>{comisiones.filas.map(f => <tr key={f.miembro.id}><td>{f.miembro.fullName}</td>{f.montos.map((x, i) => <td key={i} className="num">{mxn(x)}</td>)}<td className="num"><strong>{mxn(f.acumulado)}</strong></td></tr>)}</tbody>
          </table>
        </div>
        <div className="acciones"><button className="btn" onClick={() => setError(excelHistorialComisiones(miembros))}>Descargar Excel</button></div>
      </details>
    </div>
  );
}

/** Desde la quincena del 1 de diciembre de 2026 los puntos salen solos de las compras de BRILLO. */
function PuntosDesdeBrillo({ mk, rol }: { mk: string; rol: string }) {
  const [enviando, setEnviando] = useState(false);
  const [aviso, setAviso] = useState<string | null>(null);
  if (!cuentaConBrillo(mk)) return <div className="puntos-brillo"><p className="muted small">Puntos de este mes: cargados con Excel antes de BRILLO. Desde {INICIO_PUNTOS_BRILLO === '2026-12' ? 'el 1 de diciembre de 2026' : INICIO_PUNTOS_BRILLO} salen solos de las compras de BRILLO.</p></div>;
  return (
    <div className="puntos-brillo">
      <p className="small"><strong>Puntos de este mes: automáticos desde las compras de BRILLO</strong> (caja, pedidos en línea y apartados liquidados; lo pagado sin souvenirs). Ya no se cargan con Excel.</p>
      {(rol === 'admin' || rol === 'encargado') && (
        <button className="btn mini" disabled={enviando} onClick={async () => {
          setEnviando(true);
          const r = await sincronizarPuntos(db, mk);
          setEnviando(false);
          setAviso(r.mensaje);
        }}>{enviando ? 'Recalculando…' : 'Recalcular puntos'}</button>
      )}
      {aviso && <p className="muted small">{aviso}</p>}
    </div>
  );
}
