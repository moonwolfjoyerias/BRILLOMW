// Emprendedoras/Líderes para Administración: lo mismo que
// admin-emprendedoras-lideres.html de la página, sobre los mismos documentos.
// Buscar y filtrar; perfil con Información, Compras, Apartados, Plan MW y
// (si es Líder) Equipo y rango; editar, cambiar de líder, reactivar,
// convertir Emprendedora ↔ Líder (reasignando su equipo), confirmar o
// rechazar cambios de rama, armar el equipo y limpiar el historial de compras.
import { asignarSinLider, guardarLiderPorOmision, sinLider, useLiderPorOmision } from '../personas/liderPorOmision';
import { BorrarCuenta } from './BorrarCuenta';
import { HistorialComprasPersona } from './HistorialComprasPersona';
import { FichaConcesiones } from './Concesiones';
import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { collection, getDocs, query, where } from '../datos/firestore';
import { COL_SALDOS } from '../venta/cambios';
import type { ClienteVenta } from '../venta/carrito';
import { SaldoAFavorModal } from './SaldoAFavor';
import { imprimirTicket, anchoGuardado } from '../venta/imprimir';
import { db } from '../firebase';
import { descargarXlsx } from '../exportar/xlsx';
import { hojaPersonas, nombreArchivoPersonas, sinComprasDesde, textoUltimaCompra, ultimaCompraPorPersona } from '../personas/excelPersonas';
import { conOrigen, nuevoRegistroActividad } from '../pagina/actividad';
import { doc, setDoc } from '../datos/firestore';
import { equipoActual } from '../plataforma';
import type { PerfilUsuario } from '../sesion/perfil';
import { AccionesModal, MarcoModal, useEnvio } from './Modal';
import { PlanMWPersona } from './PlanMWArbol';
import { useArbol } from '../arbol/fuente';
import { comisionesDelMes, mesKey as mesKeyArbol, subarbol } from '../arbol/modelo';
import { personasPorMiembro } from '../arbol/planmw';
import { useApartados } from '../apartados/acciones';
import { regla, type Ventana } from '../apartados/modelo';
import { BotonesImportarClientes } from './ImportarClientes';
import { NumerosRepetidos } from './NumerosRepetidos';
import { guardarPersonas, usePersonasAdmin, type CambioPersonas } from '../personas/acciones';
import { useComprasBrillo } from '../compras/acciones';
import { TOTAL_VACIO, useTotalesInvertidos } from '../compras/totalInvertido';
import { CuadroTotalInvertido, textoTotal } from './TotalInvertido';
import { quitarFotoPerfil, useFotoPerfil } from '../personas/fotos';
import { COL_COMPRAS, ComprasBrillo } from '../compras/modelo';
import {
  fechaCortaMexico,
  fechaMexico,
  rangoFechaMexico,
  resumirComprasDesde,
  type CompraActivaDesde,
  type ResumenCompraDesde
} from '../personas/activasDesde';
import {
  aplicarInfo,
  CATEGORIAS_PERSONA,
  comprasDe,
  convertirEnEmprendedora,
  convertirEnLider,
  descendencia,
  equipoActivoDirecto,
  ESTADOS_CUENTA_PERSONA,
  filtrarPersonas,
  lideresDisponibles,
  limpiarComprasVentana,
  nombreCompletoPersona,
  RANGOS_MW,
  rangoLabel,
  reactivar,
  reactivarBaja,
  devolverAcceso,
  esDadaDeBaja,
  sinBajas,
  personasVisibles,
  reasignacionAlGuardar,
  sinSolicitudRama,
  superiorSugerida,
  validarCambioLider,
  validarInfo,
  type DatosInfo,
  type Financiero,
  type FiltrosPersonas,
  type PersonaAdmin
} from '../personas/modelo';

const $ = (n: number) => `$${Number(n || 0).toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} MXN`;
const fecha = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleDateString('es-MX', { day: 'numeric', month: 'short', year: 'numeric' }) : '—');
const ESTADOS_VENTANA: Record<string, string> = {
  pendiente_deposito: 'Pendiente de depósito',
  pendiente_aprobacion: 'Pendiente de aprobación VIP',
  activa: 'Ventana activa',
  vencida: 'Vencida',
  cerrada: 'Cerrada'
};
const ESTADOS_PIEZA: Record<string, string> = { activa: 'Apartada', liquidada: 'Liquidada', cancelada: 'Cancelada' };
const CHIP_ESTADO: Record<string, string> = { activa: 'chip ok', inactiva: 'chip pendiente', baja: 'chip agotado' };

type Tab = 'info' | 'compras' | 'apartados' | 'planmw' | 'equipo';

const MXN_SALDO = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' });

export function Emprendedoras({ perfil }: { perfil: PerfilUsuario }) {
  const datos = usePersonasAdmin(db, true);
  const apartados = useApartados(db);
  const totalesInv = useTotalesInvertidos(db, apartados.estado === 'listo' ? apartados.ventanas : null);
  const [orden, setOrden] = useState<'nombre' | 'invertido'>('nombre');
  const arbol = useArbol();
  // Rango vigente de cada líder (con el que cobra este mes), del árbol de equipo.
  const rangos = useMemo(() => {
    const m = new Map<string, string>();
    if (arbol.estado !== 'listo' || datos.estado !== 'listo') return m;
    const mk = mesKeyArbol(new Date());
    personasPorMiembro(arbol.miembros, datos.personas).forEach((persona, miembroId) => {
      if (subarbol(arbol.miembros, miembroId).size <= 1) return;
      const k = comisionesDelMes(arbol.miembros, miembroId, mk)?.rangoInfo.rango.key;
      m.set(persona.id, !k || k === 'sinRango' ? 'sin_rango' : k);
    });
    return m;
  }, [arbol, datos]);
  const [f, setF] = useState<FiltrosPersonas>({ texto: '', tipo: '', estado: '', categoria: '', liderId: '', rango: '' });
  const [seleccion, setSeleccion] = useState<string | null>(null);
  // Computadora y tablet horizontal: al abrir una ficha, la página sube hasta las dos columnas
  // (cada una con su propio scroll y del alto de la pantalla).
  const columnasRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = columnasRef.current;
    if (!seleccion || !el || typeof window.matchMedia !== 'function' || !window.matchMedia('(min-width: 900px)').matches) return;
    const arriba = el.getBoundingClientRect().top + window.scrollY - 69;
    if (Math.abs(window.scrollY - arriba) > 2) window.scrollTo({ top: arriba });
  }, [seleccion]);
  const [cambiarLider, setCambiarLider] = useState<PersonaAdmin | null>(null);
  // Saldo a favor (antes en la pestaña Clientes, que ahora es esta misma).
  const [saldos, setSaldos] = useState<Record<string, number>>({});
  const [saldoDe, setSaldoDe] = useState<PersonaAdmin | null>(null);
  const [conSaldo, setConSaldo] = useState(false);
  // Las dadas de baja no se ven; solo Admin puede mostrarlas para encontrarlas.
  const [verBajas, setVerBajas] = useState(false);
  const [paraImprimir, setParaImprimir] = useState<ReactNode>(null);
  const [activaDesde, setActivaDesdeBase] = useState('');
  // "Sin compras desde…": lo contrario de "Activas desde…" (no pueden estar los dos).
  const [sinDesde, setSinDesdeBase] = useState('');
  const setActivaDesde = (v: string) => { setActivaDesdeBase(v); if (v) setSinDesdeBase(''); };
  const setSinDesde = (v: string) => { setSinDesdeBase(v); if (v) setActivaDesdeBase(''); };
  const fechaDesde = activaDesde || sinDesde;
  const [mostrarFechaManual, setMostrarFechaManual] = useState(false);
  const [mostrarSinManual, setMostrarSinManual] = useState(false);
  const fechaActivaRef = useRef<HTMLInputElement>(null);
  const fechaSinRef = useRef<HTMLInputElement>(null);
  const libroCompras = useComprasBrillo(db);
  const ultimaCompra = useMemo(() => (libroCompras instanceof ComprasBrillo ? ultimaCompraPorPersona(libroCompras.docs.values() as Iterable<{ personaId?: string; estado?: string; fechaCuenta?: string | null }>) : new Map<string, string>()), [libroCompras]);
  const [resumenDesde, setResumenDesde] = useState<Map<string, ResumenCompraDesde>>(new Map());
  const [cargandoDesde, setCargandoDesde] = useState(false);
  const [errorDesde, setErrorDesde] = useState<string | null>(null);
  const leerSaldos = () =>
    getDocs(collection(db, COL_SALDOS))
      .then(s => setSaldos(Object.fromEntries(s.docs.map(d => [d.id, Number(d.data().saldo) || 0]))))
      .catch(() => {});
  useEffect(() => { void leerSaldos(); }, []);
  useEffect(() => {
    if (!paraImprimir) return;
    const t = setTimeout(() => { imprimirTicket(anchoGuardado()); setParaImprimir(null); }, 50);
    return () => clearTimeout(t);
  }, [paraImprimir]);
  useEffect(() => {
    if (!fechaDesde) {
      setResumenDesde(new Map());
      setCargandoDesde(false);
      setErrorDesde(null);
      return;
    }
    let vigente = true;
    const { desde, hasta } = rangoFechaMexico(fechaDesde);
    setResumenDesde(new Map());
    setCargandoDesde(true);
    setErrorDesde(null);
    void getDocs(query(
      collection(db, COL_COMPRAS),
      where('fechaCuenta', '>=', desde),
      where('fechaCuenta', '<=', hasta)
    )).then(s => {
      if (!vigente) return;
      const compras = s.docs.map(d => d.data() as CompraActivaDesde);
      setResumenDesde(resumirComprasDesde(compras, desde, hasta));
      setCargandoDesde(false);
    }).catch(() => {
      if (!vigente) return;
      setResumenDesde(new Map());
      setErrorDesde('No se pudieron consultar las compras desde esa fecha. Revisa la conexión e inténtalo de nuevo.');
      setCargandoDesde(false);
    });
    return () => { vigente = false; };
  }, [fechaDesde]);

  if (datos.estado === 'cargando') return <p className="muted">Cargando emprendedoras y líderes…</p>;
  if (datos.estado === 'error') return <p className="error">No se pudieron cargar las emprendedoras y líderes. Revisa la conexión.</p>;
  const { personas, financiero } = datos;
  const ventanas = apartados.estado === 'listo' ? apartados.ventanas : [];
  const conBajas = verBajas && perfil.rol === 'admin';
  const personasFiltradas = filtrarPersonas(personasVisibles(personas, verBajas, perfil.rol), { ...f, rango: '' })
    .filter(p => !f.rango || (p.tipo === 'lider' && (rangos.get(p.id) ?? 'sin_rango') === f.rango))
    .filter(p => !conSaldo || (saldos[p.id] ?? 0) > 0);
  const lista = activaDesde ? personasFiltradas.filter(p => resumenDesde.has(p.id)) : sinDesde ? (cargandoDesde ? [] : sinComprasDesde(personasFiltradas, resumenDesde)) : personasFiltradas;
  if (orden === 'invertido' && totalesInv) lista.sort((a, b) => (totalesInv.totales.get(b.id)?.total ?? 0) - (totalesInv.totales.get(a.id)?.total ?? 0));
  const totalDesde = lista.reduce((total, p) => total + (resumenDesde.get(p.id)?.monto ?? 0), 0);
  const elegida = seleccion ? personas.find(p => p.id === seleccion) : undefined;
  const set = (k: keyof FiltrosPersonas, v: string) => setF(x => ({ ...x, [k]: v }));
  const lideres = sinBajas(personas).filter(p => p.tipo === 'lider').sort((a, b) => nombreCompletoPersona(a).localeCompare(nombreCompletoPersona(b), 'es'));
  const abrirCalendarioSin = () => {
    const input = fechaSinRef.current;
    if (input && typeof input.showPicker === 'function') {
      try { input.showPicker(); return; } catch { /* sin selector: campo visible */ }
    }
    setMostrarSinManual(true);
  };
  // Los filtros usados, en texto (encabezado y nombre del Excel).
  const filtrosUsados = [
    f.texto && `Búsqueda "${f.texto}"`,
    f.tipo && (f.tipo === 'lider' ? 'Líderes' : 'Emprendedoras'),
    f.estado && (ESTADOS_CUENTA_PERSONA[f.estado] ?? f.estado),
    f.categoria && (CATEGORIAS_PERSONA[f.categoria] ?? f.categoria),
    f.liderId && `Líder ${nombreCompletoPersona(personas.find(x => x.id === f.liderId) ?? { nombre: '', apellidos: '' } as PersonaAdmin)}`,
    f.rango && `Rango ${RANGOS_MW.find(r => r.key === f.rango)?.label ?? f.rango}`,
    activaDesde && `Activas desde ${activaDesde}`,
    sinDesde && `Sin compras desde ${sinDesde}`,
    conSaldo && 'Con saldo a favor',
    conBajas && 'Con dadas de baja',
    orden === 'invertido' && 'Por total invertido'
  ].filter((x): x is string => !!x);
  const descargarExcel = () => {
    const hoy = fechaMexico();
    descargarXlsx(hojaPersonas({
      lista, personas, rangos, saldos, ultimaCompra, filtros: filtrosUsados, hoy,
      totales: totalesInv ? new Map([...totalesInv.totales].map(([id, t]) => [id, t.total])) : null,
      desde: fechaDesde ? { fecha: fechaDesde, resumen: resumenDesde } : null
    }), nombreArchivoPersonas(filtrosUsados, hoy));
    const reg = nuevoRegistroActividad(perfil, 'emprendedoras', 'descargar_excel_personas', conOrigen(`Descargó Excel de Emprendedoras y Líderes (${lista.length} personas, filtros: ${filtrosUsados.join(', ') || 'ninguno'})`, equipoActual()), equipoActual());
    void setDoc(doc(db, 'auditoria', reg.id), reg).catch(() => {});
  };
  const abrirCalendarioActivo = () => {
    const input = fechaActivaRef.current;
    if (input && typeof input.showPicker === 'function') {
      try {
        input.showPicker();
        return;
      } catch {
        setMostrarFechaManual(true);
        return;
      }
    }
    setMostrarFechaManual(true);
  };

  return (
    <section className="emprendedoras">
      <div className="encabezado-seccion con-accion">
        <div>
          <h1>Emprendedoras y Líderes</h1>
          <p className="muted">Busca, consulta su perfil completo, edita y maneja su saldo a favor. Lo mismo que en la página: lo que se cambie aquí o allá se ve en los dos.</p>
        </div>
        {perfil.rol === 'admin' && (
          <div className="acciones-encabezado">
            <NumerosRepetidos personas={sinBajas(personas)} onVer={setSeleccion} />
            <BotonesImportarClientes perfil={perfil} personas={personas} miembros={arbol.estado === 'listo' ? arbol.miembros : null} />
          </div>
        )}
      </div>
      {perfil.rol === 'admin' && <LiderPorOmision personas={personas} perfil={perfil} />}
      <div className="filtros-personas">
        <input type="search" placeholder="Nombre, usuario, código MW o teléfono…" value={f.texto} onChange={e => set('texto', e.target.value)} aria-label="Buscar" />
        <select value={f.tipo} onChange={e => set('tipo', e.target.value)} aria-label="Tipo">
          <option value="">Emprendedoras y líderes</option>
          <option value="emprendedora">Emprendedoras</option>
          <option value="lider">Líderes</option>
        </select>
        <select value={f.estado} onChange={e => set('estado', e.target.value)} aria-label="Estado">
          <option value="">Todos los estados</option>
          {Object.entries(ESTADOS_CUENTA_PERSONA).filter(([k]) => conBajas || k !== 'baja').map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
        <select value={f.categoria} onChange={e => set('categoria', e.target.value)} aria-label="Categoría">
          <option value="">Todas las categorías</option>
          {Object.entries(CATEGORIAS_PERSONA).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
        <select value={f.liderId} onChange={e => set('liderId', e.target.value)} aria-label="Líder">
          <option value="">Todas las líderes</option>
          {lideres.map(l => <option key={l.id} value={l.id}>{nombreCompletoPersona(l)}</option>)}
        </select>
        <select value={f.rango} onChange={e => set('rango', e.target.value)} aria-label="Rango">
          <option value="">Todos los rangos</option>
          {RANGOS_MW.map(r => <option key={r.key} value={r.key}>{r.label}</option>)}
        </select>
        <div className="filtro-activa-desde-control">
          <button type="button" className="btn" onClick={abrirCalendarioActivo}>Activas desde…</button>
          <input
            ref={fechaActivaRef}
            type="date"
            className={`filtro-activa-desde-input${mostrarFechaManual ? ' visible' : ''}`}
            aria-label="Activas desde"
            value={activaDesde}
            max={fechaMexico()}
            onChange={e => { setActivaDesde(e.target.value); setMostrarFechaManual(false); }}
          />
        </div>
        {activaDesde && (
          <span className="chip neutro con-boton">
            Compraron desde {fechaCortaMexico(activaDesde)}
            <button type="button" aria-label="Quitar filtro de compras desde" onClick={() => setActivaDesde('')}>×</button>
          </span>
        )}
        <div className="filtro-activa-desde-control">
          <button type="button" className="btn" onClick={abrirCalendarioSin}>Sin compras desde…</button>
          <input
            ref={fechaSinRef}
            type="date"
            className={`filtro-activa-desde-input${mostrarSinManual ? ' visible' : ''}`}
            aria-label="Sin compras desde"
            value={sinDesde}
            max={fechaMexico()}
            onChange={e => { setSinDesde(e.target.value); setMostrarSinManual(false); }}
          />
        </div>
        {sinDesde && (
          <span className="chip neutro con-boton">
            Sin compras desde {fechaCortaMexico(sinDesde)}
            <button type="button" aria-label="Quitar filtro de sin compras desde" onClick={() => setSinDesde('')}>×</button>
          </span>
        )}
        <label className="check"><input type="checkbox" checked={conSaldo} onChange={e => setConSaldo(e.target.checked)} /> Con saldo a favor</label>
        {perfil.rol === 'admin' && (
          <label className="check"><input type="checkbox" checked={verBajas} onChange={e => { setVerBajas(e.target.checked); if (!e.target.checked && f.estado === 'baja') set('estado', ''); }} /> Ver dadas de baja</label>
        )}
        <select value={orden} onChange={e => setOrden(e.target.value as 'nombre' | 'invertido')} aria-label="Ordenar">
          <option value="nombre">Ordenar por nombre</option>
          <option value="invertido">Total invertido (mayor a menor)</option>
        </select>
      </div>
      {activaDesde ? (
        <>
          <div className="resumen-activa-desde">
            <p className="muted small">
              {cargandoDesde ? 'Buscando compras…' : `${lista.length === 1 ? '1 emprendedora o líder compró' : `${lista.length} emprendedoras y líderes compraron`} desde ${fechaCortaMexico(activaDesde)} · total ${MXN_SALDO.format(totalDesde)}`}
            </p>
            <button
              type="button"
              className="btn"
              disabled={cargandoDesde || !lista.length}
              onClick={() => descargarXlsx({
                nombre: 'Compras desde',
                columnas: [
                  { titulo: 'Nombre', ancho: 28 }, { titulo: 'Tipo', ancho: 16 }, { titulo: 'Teléfono', ancho: 16, texto: true },
                  { titulo: 'Líder', ancho: 28 }, { titulo: 'Número de compras', ancho: 20 }, { titulo: 'Monto que cuenta', ancho: 18 },
                  { titulo: 'Última compra', ancho: 20 }
                ],
                filas: lista.map(p => {
                  const r = resumenDesde.get(p.id)!;
                  const lider = p.liderId ? personas.find(l => l.id === p.liderId) : undefined;
                  return [nombreCompletoPersona(p), p.tipo === 'lider' ? 'Líder' : 'Emprendedora', p.telefono, lider ? nombreCompletoPersona(lider) : '', r.compras, { dinero: r.monto }, fechaCortaMexico(r.ultimaCompra)];
                })
              }, `activas-desde-${activaDesde}.xlsx`)}
            >Descargar lista (Excel)</button>
          </div>
          {activaDesde < '2026-12-01' && <p className="muted small">Antes de diciembre 2026 las compras venían de Aronium y pueden no estar completas aquí.</p>}
          {errorDesde && <p className="error small" role="alert">{errorDesde}</p>}
        </>
      ) : sinDesde ? (
        <>
          <div className="resumen-activa-desde">
            <p className="muted small">{cargandoDesde ? 'Buscando compras…' : `${lista.length === 1 ? '1 emprendedora o líder' : `${lista.length} emprendedoras y líderes`} sin compras desde ${fechaCortaMexico(sinDesde)}`}</p>
          </div>
          {sinDesde < '2026-12-01' && <p className="muted small">Antes de diciembre 2026 las compras venían de Aronium y pueden no estar completas aquí.</p>}
          {errorDesde && <p className="error small" role="alert">{errorDesde}</p>}
        </>
      ) : <p className="muted small">{lista.length} persona{lista.length === 1 ? '' : 's'}</p>}
      {perfil.rol === 'admin' && (
        <div className="acciones izquierda sin-margen descargar-personas">
          <button type="button" className="btn" disabled={cargandoDesde || !lista.length} onClick={descargarExcel}>Descargar Excel</button>
          <span className="muted small">La lista tal como se ve ({lista.length} persona{lista.length === 1 ? '' : 's'}).</span>
        </div>
      )}
      <div ref={columnasRef} className={elegida ? 'personas-columnas con-detalle' : 'personas-columnas'}>
        <div className="lista-personas">
          {!lista.length ? (
            <p className="muted">No encontramos personas. Prueba con otro nombre, usuario o teléfono.</p>
          ) : (
            lista.map(p => {
              const lider = p.liderId ? personas.find(l => l.id === p.liderId) : undefined;
              const comprasDesde = resumenDesde.get(p.id);
              return (
                <div key={p.id} className={p.id === seleccion ? 'tarjeta-persona activa' : 'tarjeta-persona'}>
                  <button className="tarjeta-persona-cuerpo" onClick={() => setSeleccion(p.id)}>
                    <Avatar id={p.id} nombre={p.nombre} />
                    <span className="fila-principal">
                      <strong>{nombreCompletoPersona(p) || 'Sin nombre'}</strong>
                      <span className="etiquetas"><Insignias p={p} rango={rangos.get(p.id) ?? 'sin_rango'} /></span>
                      <span className="muted small">{p.usuario}{lider ? ` · Líder: ${nombreCompletoPersona(lider)}` : ' · Sin líder asignada'}</span>
                      <span className="small total-invertido-fila">Total invertido: <strong>{textoTotal(totalesInv?.totales.get(p.id), !totalesInv)}</strong></span>
                      {sinDesde && !cargandoDesde && <span className="muted small ultima-compra">{textoUltimaCompra(ultimaCompra.get(p.id))}</span>}
                      {activaDesde && comprasDesde && (
                        <span className="muted small">
                          {comprasDesde.compras} compras · {MXN_SALDO.format(comprasDesde.monto)} · Última {fechaCortaMexico(comprasDesde.ultimaCompra)}
                        </span>
                      )}
                    </span>
                  </button>
                  <div className="acciones-fila">
                    <button className="btn mini" onClick={() => setSaldoDe(p)} title="Saldo a favor">{(saldos[p.id] ?? 0) > 0 ? `Saldo ${MXN_SALDO.format(saldos[p.id])}` : 'Saldo a favor'}</button>
                    {p.tipo === 'emprendedora' && <button className="btn mini" onClick={() => setCambiarLider(p)}>Cambiar líder</button>}
                  </div>
                </div>
              );
            })
          )}
        </div>
        {elegida && (
          <Perfil
            key={elegida.id}
            p={elegida}
            personas={personas}
            financiero={financiero.get(elegida.id)}
            rango={rangos.get(elegida.id) ?? 'sin_rango'}
            ventanas={ventanas}
            perfil={perfil}
            onCerrar={() => setSeleccion(null)}
          />
        )}
      </div>
      {cambiarLider && <CambiarLider p={cambiarLider} personas={personas} perfil={perfil} onCerrar={() => setCambiarLider(null)} />}
      {saldoDe && (
        <SaldoAFavorModal
          cliente={{ tipo: saldoDe.tipo, personaId: saldoDe.id, nombre: nombreCompletoPersona(saldoDe), membresia: saldoDe.usuario || null } as ClienteVenta}
          saldo={saldos[saldoDe.id] ?? 0}
          perfil={perfil}
          onImprimir={t => setParaImprimir(t)}
          onCerrar={() => { setSaldoDe(null); void leerSaldos(); }}
        />
      )}
      <div className="ticket-impresion" aria-hidden="true">{paraImprimir}</div>
    </section>
  );
}

function Insignias({ p, rango }: { p: PersonaAdmin; rango: string }) {
  return (
    <>
      <span className="chip neutro">{p.tipo === 'lider' ? 'Líder' : 'Emprendedora'}</span>
      <span className={CHIP_ESTADO[p.estado] ?? 'chip neutro'}>{ESTADOS_CUENTA_PERSONA[p.estado] ?? p.estado}</span>
      <span className="chip neutro">{CATEGORIAS_PERSONA[p.categoria] ?? p.categoria}</span>
      {p.tipo === 'lider' && <span className="chip neutro" title="Rango vigente (árbol de equipo)">{rangoLabel(rango)}</span>}
      {p.solicitudCambioRamaPendiente && <span className="chip agotado">Solicitud de cambio de rama</span>}
    </>
  );
}

/** Ejecuta un cambio con confirmación, mostrando el error si lo hay. */
function useCambio(perfil: PerfilUsuario) {
  const { enviando, error, setError, enviar } = useEnvio();
  const aplicar = (c: CambioPersonas, pregunta?: string, alTerminar?: () => void) => {
    if (pregunta && !window.confirm(pregunta)) return;
    void enviar(async () => {
      const err = await guardarPersonas(db, c, perfil, equipoActual());
      if (!err) alTerminar?.();
      return err;
    });
  };
  return { enviando, error, setError, aplicar };
}

/** Foto de perfil (la sube cada quien desde la página) o la inicial. */
function Avatar({ id, nombre, grande }: { id: string; nombre?: string; grande?: boolean }) {
  const foto = useFotoPerfil(db, id);
  const cls = grande ? 'inicial grande' : 'inicial';
  if (foto) return <span className={`${cls} con-foto`}><img src={foto} alt="" /></span>;
  return <span className={cls}>{(nombre || '?').trim().charAt(0).toUpperCase()}</span>;
}

/** Admin/Encargado pueden quitar una foto que no sea apropiada (no subir otra). */
function QuitarFoto({ id, nombre, perfil }: { id: string; nombre: string; perfil: PerfilUsuario }) {
  const foto = useFotoPerfil(db, id);
  const [confirmar, setConfirmar] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!foto) return null;
  const quitar = async () => {
    setEnviando(true);
    const e = await quitarFotoPerfil(db, id, nombre, perfil, equipoActual());
    setEnviando(false);
    setError(e);
    if (!e) setConfirmar(false);
  };
  return (
    <div className="quitar-foto">
      {!confirmar
        ? <button className="btn" onClick={() => setConfirmar(true)}>Quitar foto de perfil</button>
        : <>
            <span>¿Quitar la foto de {nombre}? Ella podrá subir otra desde su cuenta.</span>
            <button className="btn" onClick={() => setConfirmar(false)} disabled={enviando}>No</button>
            <button className="btn peligro" onClick={() => void quitar()} disabled={enviando}>{enviando ? 'Quitando…' : 'Sí, quitar'}</button>
          </>}
      {error && <p className="error">{error}</p>}
    </div>
  );
}

function Perfil({ p, personas, financiero, rango, ventanas, perfil, onCerrar }: {
  p: PersonaAdmin;
  personas: PersonaAdmin[];
  financiero: Financiero | undefined;
  rango: string;
  ventanas: Ventana[];
  perfil: PerfilUsuario;
  onCerrar: () => void;
}) {
  const [tab, setTab] = useState<Tab>('info');
  // La ficha tiene su propio scroll (en computadora): al cambiar de persona o de pestaña vuelve arriba.
  const fichaRef = useRef<HTMLDivElement>(null);
  useEffect(() => { if (fichaRef.current) fichaRef.current.scrollTop = 0; }, [p.id, tab]);
  const [modal, setModal] = useState<null | 'editar' | 'convertir' | 'reasignar' | 'borrar'>(null);
  const [avisoBorrar, setAvisoBorrar] = useState<string | null>(null);
  const { enviando, error, aplicar } = useCambio(perfil);
  const esLider = p.tipo === 'lider';
  const nombre = nombreCompletoPersona(p);
  const lider = p.liderId ? personas.find(x => x.id === p.liderId) : undefined;
  const tabs: [Tab, string][] = [['info', 'Información'], ['compras', 'Compras'], ['apartados', 'Pedidos'], ['planmw', 'Plan MW'], ...(esLider ? [['equipo', 'Equipo'] as [Tab, string]] : [])];

  const convertirLider = () =>
    aplicar(
      { personas: [{ id: p.id, aplicar: convertirEnLider }], actividad: [{ accion: 'convertir_lider', descripcion: `${nombre} fue convertida de Emprendedora a Líder` }] },
      `¿Convertir a ${nombre} de Emprendedora a Líder?`
    );
  const convertirEmprendedora = () => {
    if (equipoActivoDirecto(personas, p.id).length) { setModal('convertir'); return; }
    aplicar(
      { personas: [{ id: p.id, aplicar: convertirEnEmprendedora }], actividad: [{ accion: 'convertir_emprendedora', descripcion: `${nombre} fue convertida de Líder a Emprendedora` }] },
      `¿Convertir a ${nombre} de Líder a Emprendedora?`
    );
  };

  return (
    <div className="tarjeta-caja perfil-persona" ref={fichaRef}>
      {/* Nombre, chips, Cerrar y pestañas se quedan fijos arriba al deslizar la ficha. */}
      <div className="perfil-persona-fija">
      <div className="fila-titulo">
        <div className="perfil-persona-cabeza">
          <Avatar id={p.id} nombre={p.nombre} grande />
          <div>
            <h2>{nombre || 'Sin nombre'}</h2>
            <div className="etiquetas"><Insignias p={p} rango={rango} /></div>
          </div>
        </div>
        <button className="btn" onClick={onCerrar}>Cerrar</button>
      </div>
      <QuitarFoto id={p.id} nombre={nombre} perfil={perfil} />
      <nav className="pestanas" aria-label="Perfil">
        {tabs.map(([k, v]) => <button key={k} className={tab === k ? 'nav-boton activo' : 'nav-boton'} onClick={() => setTab(k)}>{v}</button>)}
      </nav>
      </div>

      {tab === 'info' && (
        <>
          <dl className="datos">
            <dt>Nombre</dt><dd>{p.nombre}</dd>
            <dt>Apellidos</dt><dd>{p.apellidos || '—'}</dd>
            <dt>Teléfono</dt><dd>{p.telefono || '—'}</dd>
            <dt>Correo</dt><dd>{p.correo || '—'}</dd>
            <dt>Usuario</dt><dd>{p.usuario || '—'}</dd>
            <dt>Fecha de alta</dt><dd>{fecha(p.fechaAlta)}</dd>
            <dt>Categoría</dt><dd>{CATEGORIAS_PERSONA[p.categoria] ?? p.categoria}</dd>
            <dt>Estado de cuenta</dt><dd>{ESTADOS_CUENTA_PERSONA[p.estado] ?? p.estado}</dd>
            <dt>Líder actual</dt><dd>{lider ? nombreCompletoPersona(lider) : 'Sin líder asignada'}</dd>
            <dt>Tipo de cuenta</dt><dd>{esLider ? 'Líder' : 'Emprendedora'}</dd>
          </dl>
          <FichaConcesiones personaId={p.id} perfil={perfil} nombre={nombreCompletoPersona(p)} />
          {esLider && (
            <>
              <h3>Datos bancarios</h3>
              {financiero?.datosBancarios && (financiero.datosBancarios.titular || financiero.datosBancarios.banco || financiero.datosBancarios.clabe) ? (
                <dl className="datos">
                  <dt>Titular</dt><dd>{financiero.datosBancarios.titular || '—'}</dd>
                  <dt>Banco</dt><dd>{financiero.datosBancarios.banco || '—'}</dd>
                  <dt>CLABE</dt><dd>{financiero.datosBancarios.clabe || '—'}</dd>
                </dl>
              ) : (
                <p className="muted small">Todavía no registra sus datos bancarios. (La carátula de la CLABE se ve en la página.)</p>
              )}
            </>
          )}
          {avisoBorrar && <p className="nota-apartado small" role="status">{avisoBorrar}</p>}
          {perfil.rol === 'admin' && p.estado !== 'baja' && (
            <div className="zona-peligro">
              <div><strong>Borrar cuenta</strong><p className="muted small">Ya no podrá entrar a la página; sus ventas y comisiones pasadas se conservan. Si tiene otra cuenta, se le pasan sus datos.</p></div>
              <button className="btn peligro" onClick={() => setModal('borrar')}>Borrar cuenta</button>
            </div>
          )}
          {p.estado === 'inactiva' && (
            <div className="nota-apartado">
              <strong>Cuenta inactiva</strong>
              <p className="small">No tuvo compra mínima de $500 en 6 meses seguidos (o Admin la marcó así). Al reactivarla queda sin líder asignada; luego puedes asignarle una.</p>
              <div className="acciones izq">
                <button className="btn primario" disabled={enviando} onClick={() => aplicar(
                  { personas: [{ id: p.id, aplicar: reactivar }], actividad: [{ accion: 'reactivar_cuenta', descripcion: `${nombre} reactivada manualmente por Admin — vuelve a la raíz del árbol, sin líder asignada` }] },
                  `¿Reactivar a ${nombre}? Quedará activa y sin líder asignada.`
                )}>Reactivar cuenta</button>
              </div>
            </div>
          )}
          {perfil.rol === 'admin' && esDadaDeBaja(p) && (
            <div className="nota-apartado">
              <strong>Cuenta dada de baja</strong>
              <p className="small">No aparece en listas ni buscadores; sus ventas, tickets, comisiones y Plan MW pasados se conservan. Al reactivarla queda activa y sin líder asignada, pero <strong>sin acceso a la página</strong> hasta que se lo devuelvas.</p>
              <div className="acciones izq">
                <button className="btn primario" disabled={enviando} onClick={() => aplicar(
                  { personas: [{ id: p.id, aplicar: reactivarBaja }], actividad: [{ accion: 'reactivar_cuenta_baja', descripcion: `${nombre} reactivada por Admin (estaba dada de baja) — sin líder y sin acceso a la página todavía` }] },
                  `¿Reactivar a ${nombre}? Quedará activa y sin líder asignada, todavía sin acceso a la página.`
                )}>Reactivar</button>
              </div>
            </div>
          )}
          {perfil.rol === 'admin' && !esDadaDeBaja(p) && p.crudo.accesoSuspendido === true && (
            <div className="nota-apartado">
              <strong>Sin acceso a la página</strong>
              <p className="small">{p.firebaseUid ? 'Se reactivó después de estar dada de baja. Cuando quieras que vuelva a entrar, devuélvele el acceso.' : 'Se reactivó después de estar dada de baja y ya no tiene acceso ligado: para que entre, créale un acceso nuevo.'}</p>
              {p.firebaseUid && (
                <div className="acciones izq">
                  <button className="btn" disabled={enviando} onClick={() => aplicar(
                    { personas: [{ id: p.id, aplicar: devolverAcceso }], actividad: [{ accion: 'devolver_acceso', descripcion: `Admin devolvió el acceso a la página a ${nombre}` }] },
                    `¿Devolver el acceso a la página a ${nombre}?`
                  )}>Devolver acceso</button>
                </div>
              )}
            </div>
          )}
          {p.solicitudCambioRamaPendiente && (() => {
            const sol = p.solicitudCambioRamaPendiente;
            const propuesta = personas.find(x => x.id === sol.liderPropuestaId);
            const actual = sol.liderActualId ? personas.find(x => x.id === sol.liderActualId) : undefined;
            return (
              <div className="nota-apartado">
                <strong>Solicitud de cambio de rama pendiente</strong>
                <p className="small">
                  {sol.solicitadoPorNombre} solicitó cambiarla de {actual ? nombreCompletoPersona(actual) : 'sin líder'} a {propuesta ? nombreCompletoPersona(propuesta) : '—'}{sol.motivo ? `: "${sol.motivo}"` : ''}.
                </p>
                <div className="acciones izq">
                  <button className="btn" disabled={enviando} onClick={() => aplicar(
                    { personas: [{ id: p.id, aplicar: sinSolicitudRama }], actividad: [{ accion: 'rechazar_solicitud_cambio_rama', descripcion: `Solicitud de cambio de rama de ${nombre} rechazada` }] },
                    '¿Rechazar la solicitud de cambio de rama?'
                  )}>Rechazar</button>
                  <button className="btn primario" disabled={enviando || !propuesta} onClick={() => aplicar(
                    {
                      personas: [{ id: p.id, aplicar: c => ({ ...sinSolicitudRama(c), liderId: sol.liderPropuestaId }) }],
                      actividad: [{ accion: 'cambio_rama', descripcion: `${nombre} cambió de rama — ahora en el equipo de ${propuesta ? nombreCompletoPersona(propuesta) : ''}` }],
                      avisos: [{ texto: `Tu rama cambió — ahora perteneces al equipo de ${propuesta ? nombreCompletoPersona(propuesta) : ''}.`, link: 'cuenta', paraId: p.id, rolDestino: 'emprendedora_lider', origen: 'admin' }]
                    },
                    `${nombre} pasará al equipo de ${propuesta ? nombreCompletoPersona(propuesta) : ''}. ¿Confirmas el cambio?`
                  )}>Confirmar cambio</button>
                </div>
              </div>
            );
          })()}
          {error && <p className="error">{error}</p>}
          <AccionesModal>
            {esLider && equipoActivoDirecto(personas, p.id).length > 0 && (
              <button className="btn" disabled={enviando} onClick={() => setModal('reasignar')}>Reasignar su equipo ({equipoActivoDirecto(personas, p.id).length})</button>
            )}
            {esLider ? (
              <button className="btn" disabled={enviando} onClick={convertirEmprendedora}>Convertir en Emprendedora</button>
            ) : (
              <button className="btn" disabled={enviando} onClick={convertirLider}>Convertir en Líder</button>
            )}
            <button className="btn primario" disabled={enviando} onClick={() => setModal('editar')}>Editar</button>
          </AccionesModal>
        </>
      )}
      {tab === 'compras' && <Compras p={p} ventanas={ventanas} perfil={perfil} />}
      {tab === 'apartados' && <Apartados p={p} ventanas={ventanas} />}
      {tab === 'planmw' && <PlanMWPersona personaId={p.id} usuario={p.usuario} nombre={nombreCompletoPersona(p)} esLider={p.tipo === 'lider'} />}
      {tab === 'equipo' && esLider && <Equipo p={p} personas={personas} perfil={perfil} />}

      {modal === 'borrar' && <BorrarCuenta p={p} personas={personas} perfil={perfil} onCerrar={() => setModal(null)} onListo={m => { setModal(null); setAvisoBorrar(m); }} />}
      {modal === 'editar' && <EditarInfo p={p} personas={personas} ventanas={ventanas} perfil={perfil} onCerrar={() => setModal(null)} />}
      {modal === 'convertir' && (
        <Reasignar
          p={p}
          personas={personas}
          perfil={perfil}
          titulo={`Convertir a ${nombre} en Emprendedora — reasignar su equipo`}
          explicacion="Una Emprendedora no puede tener equipo propio: se pasa a otra líder antes de continuar, igual que al dar de baja a una líder."
          boton="Convertir y reasignar equipo"
          aplicarPersona={convertirEnEmprendedora}
          accion="convertir_emprendedora_comprimir_equipo"
          texto={(movidos, destino) => `${nombre} convertida de Líder a Emprendedora — equipo de ${movidos} persona${movidos === 1 ? '' : 's'} ${destino ? `reasignado a ${destino}` : 'dejado sin líder asignada (pendiente de decidir)'}`}
          onCerrar={() => setModal(null)}
        />
      )}
      {modal === 'reasignar' && (
        // Si una líder ya no está activa o se da de baja, su equipo pasa a la líder superior.
        <Reasignar
          p={p}
          personas={personas}
          perfil={perfil}
          titulo={`Reasignar el equipo de ${nombre}`}
          explicacion="Su equipo pasa a la líder inmediata superior cuando ya no está activa. Confirma o cambia el destino."
          boton="Reasignar equipo"
          aplicarPersona={c => c}
          accion="reasignar_equipo_lider"
          texto={(movidos, destino) => `${nombre} reasignación de equipo — equipo de ${movidos} persona${movidos === 1 ? '' : 's'} ${destino ? `reasignado a ${destino}` : 'dejado sin líder asignada (pendiente de decidir)'}`}
          onCerrar={() => setModal(null)}
        />
      )}
    </div>
  );
}

function EditarInfo({ p, personas, ventanas, perfil, onCerrar }: { p: PersonaAdmin; personas: PersonaAdmin[]; ventanas: Ventana[]; perfil: PerfilUsuario; onCerrar: () => void }) {
  const [d, setD] = useState<DatosInfo>({ nombre: p.nombre, apellidos: p.apellidos, telefono: p.telefono, correo: p.correo, usuario: p.usuario, categoria: p.categoria, estado: p.estado, liderId: p.liderId });
  const [reasignar, setReasignar] = useState<'baja' | 'inactiva' | null>(null);
  const { enviando, error, setError, enviar } = useEnvio();
  const set = <K extends keyof DatosInfo>(k: K, v: DatosInfo[K]) => setD(x => ({ ...x, [k]: v }));
  const candidatas = personas.filter(x => x.tipo === 'lider' && x.id !== p.id && (!esDadaDeBaja(x) || x.id === p.liderId)).sort((a, b) => nombreCompletoPersona(a).localeCompare(nombreCompletoPersona(b), 'es'));
  const nombre = [d.nombre.trim(), d.apellidos.trim()].filter(Boolean).join(' ');

  const cambio = (): CambioPersonas => ({
    personas: [{ id: p.id, aplicar: c => aplicarInfo(c, d) }],
    actividad: [{ accion: 'editar_informacion', descripcion: `Información actualizada: ${nombre}` }],
    ...(d.categoria !== p.categoria ? { categoria: { personaId: p.id, categoria: d.categoria, ventanaIds: ventanas.filter(v => v.usuarioId === p.id).map(v => v.id) } } : {})
  });

  const guardar = (ev: FormEvent) => {
    ev.preventDefault();
    const err = validarInfo(d, p, personas);
    if (err) { setError(err); return; }
    const motivo = reasignacionAlGuardar(p, d, personas);
    if (motivo) { setReasignar(motivo); return; }
    void enviar(async () => {
      const r = await guardarPersonas(db, cambio(), perfil, equipoActual());
      if (!r) onCerrar();
      return r;
    });
  };

  if (reasignar) {
    const baja = reasignar === 'baja';
    return (
      <Reasignar
        p={p}
        personas={personas}
        perfil={perfil}
        titulo={baja ? `Dar de baja a ${nombre} — reasignar su equipo` : `${nombre} pasa a inactiva — ¿reasignar su equipo?`}
        explicacion={`Su equipo pasa a la líder inmediata superior ${baja ? 'al darla de baja' : 'si ya no está activa'}. Confirma o cambia el destino antes de continuar.`}
        boton={baja ? 'Dar de baja y reasignar' : 'Guardar cambios'}
        aplicarPersona={c => aplicarInfo(c, d)}
        accion={baja ? 'baja_lider_comprimir_equipo' : 'reasignar_equipo_lider'}
        texto={(movidos, destino) => `${nombre} ${baja ? 'dada de baja' : 'pasó a inactiva'} — ${movidos ? `equipo de ${movidos} persona${movidos === 1 ? '' : 's'} ${destino ? `reasignado a ${destino}` : 'dejado sin líder asignada (pendiente de decidir)'}` : 'su equipo se queda con ella'}`}
        permitirMantener={!baja}
        extra={d.categoria !== p.categoria ? cambio().categoria : undefined}
        onCerrar={onCerrar}
      />
    );
  }

  return (
    <MarcoModal titulo={`Editar — ${nombreCompletoPersona(p)}`} onCerrar={onCerrar} onEnviar={guardar} enviando={enviando}>
      <div className="rejilla-form">
        <label className="campo"><span>Nombre *</span><input value={d.nombre} onChange={e => set('nombre', e.target.value)} /></label>
        <label className="campo"><span>Apellidos</span><input value={d.apellidos} onChange={e => set('apellidos', e.target.value)} /></label>
        <label className="campo"><span>Teléfono</span><input value={d.telefono} onChange={e => set('telefono', e.target.value)} /></label>
        <label className="campo"><span>Correo</span><input type="email" value={d.correo} onChange={e => set('correo', e.target.value)} /></label>
        <label className="campo"><span>Usuario</span><input value={d.usuario} onChange={e => set('usuario', e.target.value)} /></label>
        <label className="campo">
          <span>Categoría</span>
          <select value={d.categoria} onChange={e => set('categoria', e.target.value)}>{Object.entries(CATEGORIAS_PERSONA).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
        </label>
        <label className="campo">
          <span>Estado de cuenta</span>
          <select value={d.estado} onChange={e => set('estado', e.target.value)}>{Object.entries(ESTADOS_CUENTA_PERSONA).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
        </label>
        <label className="campo">
          <span>Líder actual</span>
          <select value={d.liderId ?? ''} onChange={e => set('liderId', e.target.value || null)}>
            <option value="">Sin líder asignada</option>
            {candidatas.map(l => <option key={l.id} value={l.id}>{nombreCompletoPersona(l)}</option>)}
          </select>
        </label>
      </div>
      {d.categoria !== p.categoria && <p className="nota-apartado small">Sus apartados abiertos toman las condiciones de {CATEGORIAS_PERSONA[d.categoria]} y se le avisa.</p>}
      {d.usuario.trim() !== p.usuario && <p className="muted small">El usuario cambia en su perfil; la contraseña de acceso no cambia.</p>}
      {error && <p className="error">{error}</p>}
      <AccionesModal><button className="btn primario" type="submit" disabled={enviando}>{enviando ? 'Guardando…' : 'Guardar cambios'}</button></AccionesModal>
    </MarcoModal>
  );
}

/** Reasignar el equipo directo antes de dar de baja, pasar a inactiva o convertir a Emprendedora (nunca automático). */
function Reasignar({ p, personas, perfil, titulo, explicacion, boton, aplicarPersona, accion, texto, extra, permitirMantener, onCerrar }: {
  p: PersonaAdmin;
  personas: PersonaAdmin[];
  perfil: PerfilUsuario;
  titulo: string;
  explicacion: string;
  boton: string;
  aplicarPersona: (c: Record<string, unknown>) => Record<string, unknown>;
  accion: string;
  texto: (movidos: number, destino: string | null) => string;
  extra?: CambioPersonas['categoria'];
  /** Ofrecer que su equipo se quede con ella (al pasar a inactiva). */
  permitirMantener?: boolean;
  onCerrar: () => void;
}) {
  const equipo = equipoActivoDirecto(personas, p.id);
  const MANTENER = '__mantener';
  const sugerida = superiorSugerida(personas, p);
  const [destino, setDestino] = useState(sugerida?.id ?? '');
  const { enviando, error, enviar } = useEnvio();
  const opciones = lideresDisponibles(personas, p.id);
  const confirmar = () => {
    const mantener = destino === MANTENER;
    const d = destino && !mantener ? personas.find(x => x.id === destino) : undefined;
    const mover = mantener ? [] : equipo;
    void enviar(async () => {
      const err = await guardarPersonas(
        db,
        {
          personas: [{ id: p.id, aplicar: aplicarPersona }, ...mover.map(m => ({ id: m.id, aplicar: (c: Record<string, unknown>) => ({ ...c, liderId: destino || null }) }))],
          actividad: [{ accion, descripcion: texto(mover.length, d ? nombreCompletoPersona(d) : null) }],
          // Cada integrante sabe a qué rama pasó, y la líder que la recibe, a quién recibe.
          avisos: d
            ? [
                ...mover.map(m => ({ texto: `Administración cambió tu equipo — ahora perteneces a la rama de ${nombreCompletoPersona(d)}.`, link: 'cuenta', paraId: m.id, rolDestino: 'emprendedora_lider' as const, origen: 'admin' })),
                ...(mover.length ? [{ texto: `Se sumaron a tu equipo: ${mover.map(m => nombreCompletoPersona(m)).join(', ')}.`, link: 'equipo', paraId: d.id, rolDestino: 'emprendedora_lider' as const, origen: 'admin' }] : [])
              ]
            : [],
          ...(extra ? { categoria: extra } : {})
        },
        perfil,
        equipoActual()
      );
      if (!err) onCerrar();
      return err;
    });
  };
  return (
    <MarcoModal titulo={titulo} onCerrar={onCerrar} enviando={enviando}>
      <p>{equipo.length} persona{equipo.length === 1 ? '' : 's'} depende{equipo.length === 1 ? '' : 'n'} directamente de ella. {explicacion}</p>
      <ul className="lista-simple">{equipo.map(m => <li key={m.id}>{nombreCompletoPersona(m)}</li>)}</ul>
      <label className="campo">
        <span>Nueva líder para este equipo</span>
        <select value={destino} onChange={e => setDestino(e.target.value)}>
          {permitirMantener && <option value={MANTENER}>— Mantener su equipo con ella —</option>}
          <option value="">— Dejar sin líder por ahora (decidir después) —</option>
          {opciones.map(l => <option key={l.id} value={l.id}>{nombreCompletoPersona(l)}{l.id === sugerida?.id ? ' (líder superior — sugerida)' : ''}</option>)}
        </select>
      </label>
      {!sugerida && <p className="muted small">No tenía líder superior activa: elige a quién pasa su equipo, o déjalo sin asignar por ahora.</p>}
      {error && <p className="error">{error}</p>}
      <AccionesModal><button className="btn peligro" disabled={enviando} onClick={confirmar}>{boton}</button></AccionesModal>
    </MarcoModal>
  );
}

function CambiarLider({ p, personas, perfil, onCerrar }: { p: PersonaAdmin; personas: PersonaAdmin[]; perfil: PerfilUsuario; onCerrar: () => void }) {
  const [liderId, setLiderId] = useState('');
  const { enviando, error, setError, enviar } = useEnvio();
  const nombre = nombreCompletoPersona(p);
  const anterior = p.liderId ? personas.find(x => x.id === p.liderId) : undefined;
  return (
    <MarcoModal
      titulo={`Cambiar líder de ${nombre}`}
      onCerrar={onCerrar}
      enviando={enviando}
      onEnviar={ev => {
        ev.preventDefault();
        const err = validarCambioLider(personas, p, liderId);
        if (err) { setError(err); return; }
        const nueva = personas.find(x => x.id === liderId)!;
        void enviar(async () => {
          const r = await guardarPersonas(
            db,
            {
              personas: [{ id: p.id, aplicar: c => ({ ...sinSolicitudRama(c), liderId }) }],
              actividad: [{ accion: 'cambiar_lider_directo', descripcion: `${nombre} pasó de ${anterior ? nombreCompletoPersona(anterior) : 'sin líder'} a ${nombreCompletoPersona(nueva)}` }],
              avisos: [{ texto: `Administración cambió tu equipo — ahora perteneces a la rama de ${nombreCompletoPersona(nueva)}.`, link: 'cuenta', paraId: p.id, rolDestino: 'emprendedora_lider', origen: 'admin' }]
            },
            perfil,
            equipoActual()
          );
          if (!r) onCerrar();
          return r;
        });
      }}
    >
      <p className="muted">Efecto inmediato, sin solicitud ni aprobación. Si tiene equipo propio, se mueve con ella.</p>
      <label className="campo">
        <span>Nueva líder</span>
        <select value={liderId} onChange={e => setLiderId(e.target.value)}>
          <option value="">Elige una líder…</option>
          {lideresDisponibles(personas, p.id).map(l => <option key={l.id} value={l.id}>{nombreCompletoPersona(l)}</option>)}
        </select>
      </label>
      {error && <p className="error">{error}</p>}
      <AccionesModal><button className="btn primario" type="submit" disabled={enviando}>Cambiar ahora</button></AccionesModal>
    </MarcoModal>
  );
}

function Compras({ p, ventanas, perfil }: { p: PersonaAdmin; ventanas: Ventana[]; perfil: PerfilUsuario }) {
  const compras = comprasDe(ventanas, p.id);
  const libro = useComprasBrillo(db);
  const { enviando, error, aplicar } = useCambio(perfil);
  const lb = libro instanceof ComprasBrillo ? libro : null;
  const estado = (c: (typeof compras)[number]) => lb?.pieza(c.ventanaId, c.piezaId)?.estado ?? 'pendiente';
  // Lo cobrado en la caja de BRILLO ya cuenta solo.
  const caja = lb ? [...lb.ventasDe(p.id)].sort((a, b) => b.fechaCuenta.localeCompare(a.fechaCuenta)) : [];
  const ids = [...new Set(compras.map(c => c.ventanaId))];
  const total = compras.reduce((s, c) => s + c.total, 0);
  const cuentan = compras.filter(c => estado(c) === 'confirmada').reduce((s, c) => s + c.total, 0) + caja.reduce((s, v) => s + v.normal + v.souvenir, 0);
  const porConfirmar = compras.filter(c => estado(c) === 'pendiente').length;
  const invertido = useTotalesInvertidos(db, ventanas);
  return (
    <>
      <CuadroTotalInvertido t={invertido ? invertido.totales.get(p.id) ?? TOTAL_VACIO : null} desde={invertido?.desde ?? null} />
      <div className="resumen-apartados">
        <div className="dato"><span>Compras en tienda y en línea</span><strong>{lb ? caja.length : '…'}</strong><span className="small">{lb ? $(caja.reduce((s, v) => s + v.normal + v.souvenir, 0)) : ''}</span></div>
        <div className="dato"><span>Apartados liquidados</span><strong>{compras.length}</strong><span className="small">{$(total)}</span></div>
        <div className="dato"><span>Ya cuentan para Plan MW</span><strong>{lb ? $(cuentan) : '…'}</strong><span className="small">por confirmar: {lb ? porConfirmar : '…'}</span></div>
      </div>
      {libro === 'error' && <p className="error">No se pudo leer qué compras están confirmadas.</p>}
      <HistorialComprasPersona
        personaId={p.id}
        nombre={p.nombre}
        perfil={perfil}
        apartados={compras.map(c => ({ clave: `${c.ventanaId}__${c.piezaId}`, producto: c.producto, total: c.total, fecha: c.fecha, estado: lb ? estado(c) : 'pendiente', ventanaId: c.ventanaId, noCuenta: (lb?.pieza(c.ventanaId, c.piezaId) as { noCuenta?: { motivo: string } } | null)?.noCuenta?.motivo }))}
        libro={lb}
      />
      {error && <p className="error">{error}</p>}
      {compras.length > 0 && <AccionesModal>
        <button className="btn peligro" disabled={enviando} onClick={() => aplicar(
          {
            personas: [],
            limpiarCompras: { ventanaIds: ids, aplicar: v => limpiarComprasVentana(v, perfil.nombre, new Date())?.ventana ?? null },
            actividad: [{ accion: 'limpiar_historial_compras', descripcion: `Limpió el historial de compras de ${nombreCompletoPersona(p)}: ${compras.length} compra${compras.length === 1 ? '' : 's'} (${$(total)}).` }]
          },
          `Se quitarán las ${compras.length} compras de ${nombreCompletoPersona(p)} (${$(total)}). Dejarán de contar para su rango, comisiones, rifa y constancia. Sus apartados no se borran. ¿Continuar?`
        )}>Limpiar historial de compras</button>
      </AccionesModal>}
    </>
  );
}

function Apartados({ p, ventanas }: { p: PersonaAdmin; ventanas: Ventana[] }) {
  const suyas = ventanas.filter(v => v.usuarioId === p.id);
  if (!suyas.length) return <p className="muted">{p.nombre} no tiene ventanas de apartado activas ni anteriores.</p>;
  return (
    <div className="lista-nomina">
      {suyas.map(v => (
        <div key={v.id} className="tarjeta-caja">
          <div className="fila-titulo"><strong>Ventana {v.id}</strong><span className="chip neutro">{ESTADOS_VENTANA[v.estado] ?? v.estado}</span></div>
          <p className="muted small">
            Categoría: {regla(v.categoria).etiqueta} · Depósito: {$(v.depositoApartadoDisponible)}{v.metodoDeposito ? ` (${v.metodoDeposito})` : ''} · Desde {fecha(v.fechaInicio)}{v.fechaVencimiento ? ` hasta ${fecha(v.fechaVencimiento)}` : ''}
          </p>
          <ul className="historial">
            {v.apartados.length ? v.apartados.map(pz => (
              <li key={pz.id}>
                <strong>{pz.producto}{[pz.colorOro, pz.variante].filter(Boolean).length ? ` · ${[pz.colorOro, pz.variante].filter(Boolean).join(' · ')}` : ''}</strong>
                <span className="muted small bloque">{$(pz.saldo)} saldo · {ESTADOS_PIEZA[pz.estado] ?? pz.estado}</span>
              </li>
            )) : <li className="muted">Sin piezas registradas</li>}
          </ul>
        </div>
      ))}
    </div>
  );
}

function Equipo({ p, personas: todas, perfil }: { p: PersonaAdmin; personas: PersonaAdmin[]; perfil: PerfilUsuario }) {
  // Su equipo sin las dadas de baja (siguen en sus ventas y comisiones pasadas).
  const personas = useMemo(() => sinBajas(todas), [todas]);
  const { conNivel, porLider } = useMemo(() => descendencia(personas, p.id), [personas, p.id]);
  const [nivelAbierto, setNivelAbierto] = useState<number | null>(null);
  const [agregar, setAgregar] = useState('');
  const { enviando, error, aplicar } = useCambio(perfil);
  const directo = personas.filter(x => x.liderId === p.id);
  const nombre = nombreCompletoPersona(p);
  const porNivel = (n: number) => conNivel.filter(x => x.nivel === n).map(x => x.persona);
  // Nadie de su línea hacia arriba (quedaría siendo líder de su propia líder).
  const arriba = new Set<string>();
  for (let x = p.liderId ? personas.find(y => y.id === p.liderId) : undefined; x && !arriba.has(x.id); x = x.liderId ? personas.find(y => y.id === x!.liderId) : undefined) arriba.add(x.id);
  const candidatas = personas
    .filter(x => x.id !== p.id && x.liderId !== p.id && !arriba.has(x.id))
    .sort((a, b) => nombreCompletoPersona(a).localeCompare(nombreCompletoPersona(b), 'es'));

  const Nodo = ({ x, nivel }: { x: PersonaAdmin; nivel: number }) => (
    <li>
      <span className={nivel === 0 ? 'nodo raiz' : 'nodo'}>
        <strong>{nombreCompletoPersona(x)}</strong>
        <span className="muted small"> · {nivel === 0 ? (x.tipo === 'lider' ? 'Líder' : 'Emprendedora') : `Nivel ${nivel}`}{x.alertaInactividad ? ' · Sin actividad' : ''}</span>
      </span>
      {(porLider[x.id] ?? []).length > 0 && nivel < 12 && <ul>{porLider[x.id].map(h => <Nodo key={h.id} x={h} nivel={nivel + 1} />)}</ul>}
    </li>
  );

  return (
    <>
      <p className="muted small">Su rango y lo que le falta para el siguiente salen del árbol de equipo: pestaña Plan MW.</p>
      <h3>Equipo</h3>
      <div className="resumen-apartados niveles">
        {[1, 2, 3, 4, 5].map(n => (
          <button key={n} className={nivelAbierto === n ? 'dato dato-boton activo' : 'dato dato-boton'} onClick={() => setNivelAbierto(nivelAbierto === n ? null : n)}>
            <span>Nivel {n}</span><strong>{porNivel(n).length}</strong><span className="small">Toca para ver</span>
          </button>
        ))}
      </div>
      {nivelAbierto && (
        <ul className="historial">
          {porNivel(nivelAbierto).length ? porNivel(nivelAbierto).map(x => (
            <li key={x.id}><strong>{nombreCompletoPersona(x)}</strong> <span className="muted small">{x.tipo === 'lider' ? 'Líder' : 'Emprendedora'} · {ESTADOS_CUENTA_PERSONA[x.estado] ?? x.estado}{x.alertaInactividad ? ' · Sin actividad' : ''}</span></li>
          )) : <li className="muted">Todavía no hay integrantes en este nivel.</li>}
        </ul>
      )}
      <h3>Árbol del equipo</h3>
      <div className="arbol-equipo"><ul><Nodo x={p} nivel={0} /></ul></div>
      <h3>Equipo directo</h3>
      <div className="etiquetas">
        {directo.length ? directo.map(m => (
          <span key={m.id} className="chip neutro con-boton">
            {nombreCompletoPersona(m)}
            <button aria-label={`Quitar a ${nombreCompletoPersona(m)}`} disabled={enviando} onClick={() => aplicar(
              { personas: [{ id: m.id, aplicar: c => ({ ...c, liderId: null }) }], actividad: [{ accion: 'equipo_quitar', descripcion: `${nombreCompletoPersona(m)} removida del equipo de ${nombre}` }] },
              `¿Quitar a ${nombreCompletoPersona(m)} del equipo de ${nombre}? Quedará sin líder asignada.`
            )}>×</button>
          </span>
        )) : <span className="muted small">Sin integrantes directos todavía.</span>}
      </div>
      <div className="acciones izq">
        <select value={agregar} onChange={e => setAgregar(e.target.value)} aria-label="Agregar integrante">
          <option value="">Agregar integrante…</option>
          {candidatas.map(x => <option key={x.id} value={x.id}>{nombreCompletoPersona(x)}</option>)}
        </select>
        <button className="btn" disabled={!agregar || enviando} onClick={() => {
          const x = personas.find(y => y.id === agregar);
          if (!x) return;
          aplicar(
            { personas: [{ id: x.id, aplicar: c => ({ ...c, liderId: p.id }) }], actividad: [{ accion: 'equipo_agregar', descripcion: `${nombreCompletoPersona(x)} asignada al equipo de ${nombre}` }] },
            `¿Asignar a ${nombreCompletoPersona(x)} al equipo de ${nombre}?`,
            () => setAgregar('')
          );
        }}>Agregar</button>
      </div>
      {error && <p className="error">{error}</p>}
      <p className="muted small">Sus comisiones por nivel se ven en la pestaña Comisiones, y sus requisitos de rango en Plan MW.</p>
    </>
  );
}

/** Admin: líder por omisión. Al abrir esta pantalla, quien no tenga líder queda debajo de ella. */
function LiderPorOmision({ personas, perfil }: { personas: PersonaAdmin[]; perfil: PerfilUsuario }) {
  const actual = useLiderPorOmision(db);
  const [editando, setEditando] = useState(false);
  const [eleccion, setEleccion] = useState('');
  const [aviso, setAviso] = useState<string | null>(null);
  const corrio = useRef(false);
  const lider = actual ? personas.find(p => p.id === actual) : undefined;
  const pendientes = actual ? sinLider(personas, actual).length : 0;
  useEffect(() => {
    if (!actual || corrio.current || !pendientes) return;
    corrio.current = true;
    void asignarSinLider(db, personas, actual, perfil, equipoActual()).then(n => n && setAviso(`${n} persona(s) sin líder quedaron debajo de ${lider ? nombreCompletoPersona(lider) : 'la líder por omisión'}.`));
  }, [actual, pendientes, personas, perfil, lider]);
  if (actual === undefined) return null;
  return (
    <div className="lider-omision">
      <span>Líder por omisión: <strong>{lider ? nombreCompletoPersona(lider) : 'sin elegir'}</strong> <span className="muted small">— quien no tenga líder queda debajo de ella.</span></span>
      {!editando ? (
        <button className="btn mini" onClick={() => { setEditando(true); setEleccion(actual ?? ''); }}>{actual ? 'Cambiar' : 'Elegir'}</button>
      ) : (
        <span className="en-linea">
          <select value={eleccion} onChange={e => setEleccion(e.target.value)} aria-label="Líder por omisión">
            <option value="">Elige una líder…</option>
            {lideresDisponibles(personas).map(l => <option key={l.id} value={l.id}>{nombreCompletoPersona(l)}{l.usuario ? ` · ${l.usuario}` : ''}</option>)}
          </select>
          <button className="btn mini primario" disabled={!eleccion} onClick={async () => {
            const err = await guardarLiderPorOmision(db, eleccion, perfil);
            if (err) return setAviso(err);
            setEditando(false);
            corrio.current = false;
          }}>Guardar</button>
          <button className="btn mini" onClick={() => setEditando(false)}>Cancelar</button>
        </span>
      )}
      {!actual && <span className="error small">Elige una para que nadie quede sin líder.</span>}
      {aviso && <span className="muted small">{aviso}</span>}
    </div>
  );
}
