// Estadísticas generales con datos reales de Firestore. Filtros arriba
// (fechas, categoría de producto y, para Administración, equipo de una
// líder); cada sección dice de dónde sale y qué no incluye.
//
// Permisos (iguales a la página): Administración ve todo. Encargado ve
// ventas, productos, actividades del staff y uso de la plataforma, y Nómina
// solo si tiene ese permiso. Staff no entra (no está en su menú).
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { db } from '../firebase';
import type { PerfilUsuario } from '../sesion/perfil';
import { useApartados } from '../apartados/acciones';
import { useCatalogo } from '../pagina/useCatalogo';
import { usePersonasAdmin } from '../personas/acciones';
import { nombreCompletoPersona, rangoLabel, type Financiero, type PersonaAdmin } from '../personas/modelo';
import { useAronium, useComisiones } from '../comisiones/acciones';
import { useComprasBrillo } from '../compras/acciones';
import { ComprasBrillo } from '../compras/modelo';
import { LibroCompras } from '../planmw/modelo';
import { useSolicitudes } from '../solicitudes/acciones';
import { useNomina } from '../nomina/acciones';
import { textoEstado } from '../nomina/modelo';
import { useActividadesStaff } from '../actividadesStaff/acciones';
import { registrarDescargaExcel, useActividadRango, useVentasRango } from '../estadisticas/acciones';
import { HOJAS, juntar, libroEstadisticas, nombreArchivoEstadisticas, tablaBarras, tablaLista, tablaTiempo, type EstadoSeccion, type NombreHoja, type SeccionExcel } from '../estadisticas/excel';
import { descargarXlsx } from '../exportar/xlsx';
import { equipoActual } from '../plataforma';
import * as E from '../estadisticas/modelo';
import type { Producto } from '../pagina/producto';
import type { Ventana } from '../apartados/modelo';
import { BarrasH, BarrasTiempo, dinero, entero, Indicador, pct, SinDatos, TarjetaGrafica } from './Graficas';

const PRESETS: { id: E.Preset; nombre: string }[] = [
  { id: 'mes', nombre: 'Este mes' },
  { id: 'mesAnterior', nombre: 'Mes anterior' },
  { id: '3m', nombre: 'Últimos 3 meses' },
  { id: '12m', nombre: 'Últimos 12 meses' },
  { id: 'anio', nombre: 'Este año' }
];
const MODULOS: Record<string, string> = {
  apartados: 'Pedidos', catalogo: 'Catálogo', personas: 'Emprendedoras', comisiones: 'Comisiones', nomina: 'Nómina', caja: 'Caja',
  configuracion: 'Configuración', solicitudes: 'Solicitudes', deseos: 'Lista de deseos', listaDeseos: 'Lista de deseos', lista_deseos: 'Lista de deseos', actividades_staff: 'Actividades del Staff', plan_mw: 'Plan MW', calendario: 'Calendario',
  planmw: 'Plan MW', actividadesStaff: 'Actividades del Staff', cuentas: 'Cuentas'
};

const Cargando = () => <p className="muted small">Cargando…</p>;
const ErrorLectura = ({ que }: { que: string }) => <p className="error small">No se pudo leer {que}. Revisa la conexión; lo demás sigue al día.</p>;

// "Descargar Excel" (solo Administración): cada sección entrega aquí lo que ya
// calculó para la pantalla (mismos filtros y mismas funciones). Cuando se
// desmonta o vuelve a cargar, su parte se borra (nunca se baja un dato viejo).
type Reportar = (clave: string, e: EstadoSeccion) => void;
const RegistroExcel = createContext<Reportar>(() => {});
function useReportar(hoja: NombreHoja, parte: string, e: EstadoSeccion) {
  const reportar = useContext(RegistroExcel);
  useEffect(() => {
    reportar(`${hoja}|${parte}`, e);
    return () => reportar(`${hoja}|${parte}`, null);
  }, [reportar, hoja, parte, e]);
}
/** Para ramas sin componente propio (error de lectura). */
function Reporte({ hoja, parte = '1', e }: { hoja: NombreHoja; parte?: string; e: EstadoSeccion }) {
  useReportar(hoja, parte, e);
  return null;
}
const ind = (etiqueta: string, valor: string | number, o: { dinero?: boolean; nota?: string } = {}) => ({ etiqueta, valor, ...o });

export function Estadisticas({ perfil }: { perfil: PerfilUsuario }) {
  const esAdmin = perfil.rol === 'admin';
  const verNomina = esAdmin || (perfil.rol === 'encargado' && !!perfil.permisoNomina);
  const [preset, setPreset] = useState<E.Preset | 'personalizado'>('mes');
  const [rango, setRango] = useState<E.Rango>(() => E.rangoPreset('mes'));
  const [categoria, setCategoria] = useState('');
  const [liderId, setLiderId] = useState('');

  const catalogo = useCatalogo();
  const ap = useApartados(db);
  const caja = useVentasRango(db, rango);
  const productos = catalogo.estado === 'listo' ? catalogo.productos : null;
  const mapa = useMemo(() => new Map((productos ?? []).map(p => [p.id, p])), [productos]);
  const categorias = useMemo(() => [...new Set((productos ?? []).map(p => p.categoria).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'es')), [productos]);
  const ventanas = ap.estado === 'listo' ? ap.ventanas : null;

  const elegirPreset = (p: E.Preset | 'personalizado') => {
    setPreset(p);
    if (p !== 'personalizado') setRango(E.rangoPreset(p));
  };
  const fechaValida = (r: E.Rango) => r.desde && r.hasta && r.desde <= r.hasta;

  // Registro de lo que cada sección calculó (para el Excel).
  const partes = useRef(new Map<string, EstadoSeccion>());
  const reportar = useCallback<Reportar>((clave, e) => { if (e === null) partes.current.delete(clave); else partes.current.set(clave, e); }, []);
  const [nombreLider, setNombreLider] = useState('');
  const [preparando, setPreparando] = useState(false);
  const [errorExcel, setErrorExcel] = useState<string | null>(null);
  async function descargarExcel() {
    setPreparando(true); setErrorExcel(null);
    // Un momento para que el botón muestre "Preparando…" antes de armar el archivo.
    await new Promise(r => setTimeout(r, 30));
    try {
      const porHoja = new Map<string, EstadoSeccion>();
      for (const h of HOJAS) {
        const ps = [...partes.current.entries()].filter(([k]) => k.startsWith(`${h}|`)).sort(([a], [b]) => a.localeCompare(b)).map(([, v]) => v);
        porHoja.set(h, ps.length ? juntar(ps) : null);
      }
      const periodo = preset === 'personalizado' ? 'Fechas exactas' : PRESETS.find(p => p.id === preset)?.nombre ?? '';
      const filtros = [categoria ? `Categoría: ${categoria}` : 'Todas las categorías', liderId ? `Equipo de ${nombreLider || liderId}` : 'Todas las líderes'];
      const meta = { desde: rango.desde, hasta: rango.hasta, periodo, filtros, descargadoEn: new Date(), por: perfil.nombre };
      descargarXlsx(libroEstadisticas(meta, porHoja), nombreArchivoEstadisticas(meta));
      await registrarDescargaExcel(db, perfil, equipoActual(), `${periodo}: ${rango.desde} a ${rango.hasta}, ${filtros.join(', ')}`).catch(() => undefined);
    } catch {
      setErrorExcel('No se pudo armar el Excel. Inténtalo de nuevo.');
    }
    setPreparando(false);
  }

  return (
    <RegistroExcel.Provider value={reportar}>
    <section className="estadisticas">
      <div className="encabezado-seccion con-accion">
        <div>
          <h1>Estadísticas</h1>
          <p className="muted">Datos reales de la página y de BRILLO, al momento. Toca “Ver tabla” en cualquier gráfica para ver los números exactos.</p>
        </div>
        {esAdmin && fechaValida(rango) && (
          <div className="acciones-encabezado">
            <button type="button" className="btn primario boton-excel" disabled={preparando} onClick={() => void descargarExcel()}>
              {preparando ? 'Preparando…' : 'Descargar Excel'}
            </button>
          </div>
        )}
      </div>
      {errorExcel && <p className="error" role="alert">{errorExcel}</p>}

      <div className="filtros-estadisticas" role="group" aria-label="Filtros">
        <label className="campo">
          <span>Periodo</span>
          <select value={preset} onChange={e => elegirPreset(e.target.value as E.Preset | 'personalizado')}>
            {PRESETS.map(p => <option key={p.id} value={p.id}>{p.nombre}</option>)}
            <option value="personalizado">Fechas exactas…</option>
          </select>
        </label>
        {preset === 'personalizado' && (
          <>
            <label className="campo"><span>Desde</span><input type="date" value={rango.desde} max={rango.hasta} onChange={e => e.target.value && setRango(r => ({ ...r, desde: e.target.value }))} /></label>
            <label className="campo"><span>Hasta</span><input type="date" value={rango.hasta} min={rango.desde} onChange={e => e.target.value && setRango(r => ({ ...r, hasta: e.target.value }))} /></label>
          </>
        )}
        <label className="campo">
          <span>Categoría de producto</span>
          <select value={categoria} onChange={e => setCategoria(e.target.value)}>
            <option value="">Todas</option>
            {categorias.map(c => <option key={c} value={c}>{c}</option>)}
          </select>
        </label>
        {esAdmin && <FiltroLider valor={liderId} onCambio={(id, nombre) => { setLiderId(id); setNombreLider(nombre); }} />}
      </div>

      {!fechaValida(rango) ? (
        <p className="error">Revisa las fechas: “Desde” debe ser antes de “Hasta”.</p>
      ) : (
        <>
          {esAdmin ? (
            <SeccionesAdmin rango={rango} categoria={categoria} liderId={liderId} productos={productos} mapa={mapa} ventanas={ventanas} caja={caja} errorApartados={ap.estado === 'error'} catalogoError={catalogo.estado === 'error'} />
          ) : (
            <SeccionVentas rango={rango} categoria={categoria} personas={null} mapa={mapa} productos={productos} ventanas={ventanas} caja={caja} errorApartados={ap.estado === 'error'} catalogoError={catalogo.estado === 'error'} notaEquipo={null} />
          )}
          <SeccionStaff rango={rango} verNomina={verNomina} />
          <SeccionUso rango={rango} />
        </>
      )}
    </section>
    </RegistroExcel.Provider>
  );
}

function FiltroLider({ valor, onCambio }: { valor: string; onCambio: (id: string, nombre: string) => void }) {
  const per = usePersonasAdmin(db, false);
  const lideres = per.estado === 'listo' ? per.personas.filter(p => p.tipo === 'lider' && p.estado !== 'baja').sort((a, b) => nombreCompletoPersona(a).localeCompare(nombreCompletoPersona(b), 'es')) : [];
  return (
    <label className="campo">
      <span>Equipo de</span>
      <select value={valor} onChange={e => onCambio(e.target.value, e.target.selectedOptions[0]?.textContent ?? '')}>
        <option value="">Todas las líderes</option>
        {lideres.map(l => <option key={l.id} value={l.id}>{nombreCompletoPersona(l)}</option>)}
      </select>
    </label>
  );
}

interface BaseVentas {
  rango: E.Rango;
  categoria: string;
  productos: Producto[] | null;
  mapa: Map<string, Producto>;
  ventanas: Ventana[] | null;
  caja: ReturnType<typeof useVentasRango>;
  errorApartados: boolean;
  catalogoError: boolean;
}

function SeccionesAdmin(props: BaseVentas & { liderId: string }) {
  const { rango, liderId } = props;
  const per = usePersonasAdmin(db, true);
  const com = useComisiones(db);
  const aronium = useAronium(db);
  const compras = useComprasBrillo(db);
  const sol = useSolicitudes(db);
  const personas = per.estado === 'listo' ? per.personas : null;
  const financiero = per.estado === 'listo' ? per.financiero : null;
  const libro = useMemo(
    () => (props.ventanas && aronium && compras instanceof ComprasBrillo ? new LibroCompras(props.ventanas, aronium, compras) : null),
    [props.ventanas, aronium, compras]
  );
  const ids = useMemo(() => (personas ? E.universo(personas, liderId) : null), [personas, liderId]);
  const lider = liderId && personas ? personas.find(p => p.id === liderId) : undefined;
  const notaEquipo = lider ? `Solo el equipo de ${nombreCompletoPersona(lider)} (ella incluida); no incluye ventas a público general.` : null;

  return (
    <>
      <SeccionVentas {...props} personas={liderId ? ids : null} notaEquipo={notaEquipo} />
      <section className="seccion-estadistica" id="est-emprendedoras">
        <h2>Emprendedoras y líderes</h2>
        <p className="muted small">“Con compra” usa las compras que cuentan para el Plan MW (confirmadas en BRILLO, caja y Aronium), por quincena completa.{notaEquipo ? ` ${notaEquipo}` : ''}</p>
        {per.estado === 'error' ? <><ErrorLectura que="las emprendedoras" /><Reporte hoja="Emprendedoras" e="error" /></> : !personas ? <Cargando /> : <Emprendedoras personas={personas} libro={libro} rango={rango} ids={ids} />}
      </section>
      <section className="seccion-estadistica" id="est-equipos">
        <h2>Equipos y líderes</h2>
        <p className="muted small">Equipo completo de cada líder (todos los niveles), sin bajas.</p>
        {!personas || !libro ? (per.estado === 'error' ? <><ErrorLectura que="los equipos" /><Reporte hoja="Equipos" e="error" /></> : <Cargando />) : <Equipos personas={personas} libro={libro} rango={rango} liderId={liderId} ids={ids} />}
      </section>
      <section className="seccion-estadistica" id="est-comisiones">
        <h2>Comisiones y Plan MW</h2>
        <p className="muted small">Mismo cálculo que la pantalla Comisiones (con ajustes manuales), por mes completo dentro del periodo.</p>
        {com.estado === 'error' ? <><ErrorLectura que="las comisiones" /><Reporte hoja="Comisiones" e="error" /></> : !personas || !libro || com.estado !== 'listo' ? <Cargando /> : <Comisiones personas={personas} libro={libro} d={com} rango={rango} liderId={liderId} ids={ids} />}
      </section>
      <section className="seccion-estadistica" id="est-inscripciones">
        <h2>Inscripciones</h2>
        {sol.estado === 'error' ? <><ErrorLectura que="las solicitudes" /><Reporte hoja="Inscripciones" e="error" /></> : sol.estado !== 'listo' ? <Cargando /> : <Inscripciones solicitudes={sol.solicitudes} rango={rango} />}
      </section>
      <section className="seccion-estadistica" id="est-constancia">
        <h2>Reto de Constancia</h2>
        <p className="muted small">Estado actual (no depende del periodo elegido).{notaEquipo ? ` ${notaEquipo}` : ''}</p>
        {!personas || !financiero ? (per.estado === 'error' ? <Reporte hoja="Constancia" e="error" /> : <Cargando />) : <Constancia personas={personas} financiero={financiero} ids={ids} />}
      </section>
    </>
  );
}

function SeccionVentas({ rango, categoria, personas, mapa, productos, ventanas, caja, errorApartados, catalogoError, notaEquipo }: BaseVentas & { personas: Set<string> | null; notaEquipo: string | null }) {
  const listo = caja.estado === 'listo' && ventanas && productos;
  const ventas = useMemo(
    () => (listo ? E.filtrarVentas(E.ventasTienda(caja.datos, ventanas, mapa), { rango, personas, categoria }) : null),
    [listo, caja, ventanas, mapa, rango, personas, categoria]
  );
  const r = ventas ? E.resumenVentas(ventas, rango) : null;
  const ranking = useMemo(() => (ventas ? E.rankingProductos(ventas, mapa) : []), [ventas, mapa]);
  const inv = productos ? E.inventario(productos, ranking, categoria) : null;
  const menos = [...ranking].reverse().slice(0, 8);
  const notaVentas = `Cobros en la caja de BRILLO (a cualquier cliente) y piezas de apartado liquidadas, en el día en que se pagaron. Las ventas que solo se registraron en Aronium no están aquí.${categoria ? ` Solo la categoría “${categoria}”.` : ''}${notaEquipo ? ` ${notaEquipo}` : ''}`;
  const errorVentas = caja.estado === 'error' || errorApartados;
  const expVentas = useMemo<EstadoSeccion>(() => errorVentas ? 'error' : !r ? null : {
    notas: [notaVentas],
    indicadores: [ind('Ventas totales', r.total, { dinero: true }), ind('Compras', r.compras, { nota: `${entero(r.ticketsCaja)} en caja · ${entero(r.piezasApartado)} apartados` }), ind('Piezas vendidas', r.unidades), ind('Compra promedio', r.compras ? r.promedio : '—', { dinero: true })],
    tablas: [tablaTiempo(`Ventas por ${r.gran === 'dia' ? 'día' : 'mes'}`, r.serie, [{ clave: 'caja', nombre: 'Caja' }, { clave: 'apartado', nombre: 'Pedidos' }], { dinero: true, periodo: r.gran === 'dia' ? 'Día' : 'Mes' })]
  }, [errorVentas, r, notaVentas]);
  useReportar('Ventas', '1', expVentas);
  const expProductos = useMemo<EstadoSeccion>(() => errorVentas || catalogoError ? 'error' : !inv || !ventas ? null : {
    notas: ['Por piezas vendidas en el periodo (servicios como reparaciones no cuentan como pieza).'],
    indicadores: [ind('Productos en catálogo', inv.total), ind('Con venta en el periodo', ranking.filter(f => mapa.has(f.clave)).length), ind('Agotados o no disponibles', inv.agotados.length), ind('Sin rotación', inv.sinRotacion.length, { nota: 'con existencia y sin ventas en el periodo' })],
    tablas: [
      tablaBarras('Más vendidos', ranking.map(f => ({ etiqueta: f.nombre, valor: f.unidades })), { valor: 'Piezas', extra: { titulo: 'Importe', dinero: true, valores: ranking.map(f => f.importe) } }),
      tablaLista('Menos vendidos', [{ titulo: 'Nombre' }, { titulo: 'Piezas' }, { titulo: 'Importe', dinero: true }], [...ranking].reverse().map(f => [f.nombre, f.unidades, f.importe]), 'No hubo ventas en el periodo.'),
      tablaBarras('Sin rotación (mayor existencia)', inv.sinRotacion.map(p => ({ etiqueta: p.nombre, valor: p.stock, detalle: p.categoria })), { valor: 'Piezas en existencia', detalle: 'Categoría', vacio: 'Todo lo que tiene existencia se vendió en el periodo.' }),
      tablaLista('Agotados o no disponibles', [{ titulo: 'Producto' }, { titulo: 'Estado' }], inv.agotados.map(p => [p.nombre, p.disponible ? 'sin existencia' : 'no disponible']), 'No hay productos agotados.')
    ]
  }, [errorVentas, catalogoError, inv, ventas, ranking, mapa]);
  useReportar('Productos', '1', expProductos);
  return (
    <>
      <section className="seccion-estadistica" id="est-ventas">
        <h2>Ventas</h2>
        <p className="muted small">
          Cobros en la caja de BRILLO (a cualquier cliente) y piezas de apartado liquidadas, en el día en que se pagaron. Las ventas que solo se registraron en Aronium no están aquí.
          {categoria ? ` Solo la categoría “${categoria}”.` : ''}{notaEquipo ? ` ${notaEquipo}` : ''}
        </p>
        {caja.estado === 'error' || errorApartados ? <ErrorLectura que="las ventas" /> : !r ? <Cargando /> : (
          <>
            <div className="indicadores">
              <Indicador etiqueta="Ventas totales" valor={dinero(r.total)} />
              <Indicador etiqueta="Compras" valor={entero(r.compras)} nota={`${entero(r.ticketsCaja)} en caja · ${entero(r.piezasApartado)} apartados`} />
              <Indicador etiqueta="Piezas vendidas" valor={entero(r.unidades)} />
              <Indicador etiqueta="Compra promedio" valor={r.compras ? dinero(r.promedio) : '—'} />
            </div>
            <div className="rejilla-graficas">
              <div className="ancha">
                <BarrasTiempo
                  titulo={`Ventas por ${r.gran === 'dia' ? 'día' : 'mes'}`}
                  datos={r.serie}
                  series={[{ clave: 'caja', nombre: 'Caja', color: 1 }, { clave: 'apartado', nombre: 'Pedidos', color: 2 }]}
                  formato={dinero}
                />
              </div>
            </div>
          </>
        )}
      </section>
      <section className="seccion-estadistica" id="est-productos">
        <h2>Productos</h2>
        <p className="muted small">Por piezas vendidas en el periodo (servicios como reparaciones no cuentan como pieza).</p>
        {caja.estado === 'error' || errorApartados || catalogoError ? <ErrorLectura que="los productos" /> : !inv || !ventas ? <Cargando /> : (
          <>
            <div className="indicadores">
              <Indicador etiqueta="Productos en catálogo" valor={entero(inv.total)} />
              <Indicador etiqueta="Con venta en el periodo" valor={entero(ranking.filter(f => mapa.has(f.clave)).length)} />
              <Indicador etiqueta="Agotados o no disponibles" valor={entero(inv.agotados.length)} />
              <Indicador etiqueta="Sin rotación" valor={entero(inv.sinRotacion.length)} nota="con existencia y sin ventas en el periodo" />
            </div>
            <div className="rejilla-graficas">
              <BarrasH titulo="Más vendidos" nota="Piezas" filas={ranking.slice(0, 8).map(f => ({ clave: f.clave, etiqueta: f.nombre, valor: f.unidades, detalle: dinero(f.importe) }))} formato={entero} />
              <BarrasH titulo="Menos vendidos" nota="Entre los que sí se vendieron" filas={ranking.length > 8 ? menos.map(f => ({ clave: f.clave, etiqueta: f.nombre, valor: f.unidades, detalle: dinero(f.importe) })) : []} formato={entero} vacio={ranking.length ? 'Se vendieron 8 productos o menos: todos aparecen en “Más vendidos”.' : undefined} />
              <BarrasH titulo="Sin rotación (mayor existencia)" nota="Piezas en existencia" filas={inv.sinRotacion.slice(0, 8).map(p => ({ clave: p.id, etiqueta: p.nombre, valor: p.stock, detalle: p.categoria }))} formato={entero} vacio="Todo lo que tiene existencia se vendió en el periodo." />
              <TarjetaGrafica titulo="Agotados o no disponibles" nota={inv.agotados.length > 12 ? `Los primeros 12 de ${inv.agotados.length}` : undefined}>
                {inv.agotados.length ? (
                  <ul className="lista-simple">
                    {inv.agotados.slice(0, 12).map(p => <li key={p.id}>{p.nombre} <span className="muted small">· {p.disponible ? 'sin existencia' : 'no disponible'}</span></li>)}
                  </ul>
                ) : <SinDatos texto="No hay productos agotados." />}
              </TarjetaGrafica>
            </div>
          </>
        )}
      </section>
    </>
  );
}


function Emprendedoras({ personas, libro, rango, ids }: { personas: PersonaAdmin[]; libro: LibroCompras | null; rango: E.Rango; ids: Set<string> | null }) {
  const r = useMemo(() => E.resumenEmprendedoras(personas, libro, rango, ids), [personas, libro, rango, ids]);
  const gran = E.cubetas(rango).gran;
  const exp = useMemo<SeccionExcel>(() => ({
    indicadores: [ind('Registradas', r.registradas, { nota: `${entero(r.emprendedoras)} emprendedoras · ${entero(r.lideres)} líderes` }), ind('Activas', r.activas, { nota: `${entero(r.inactivas)} inactivas · ${entero(r.bajas)} bajas` }), ind('Con compra en el periodo', r.conCompra === null ? '…' : r.conCompra), ind('Nuevas en el periodo', r.nuevas)],
    tablas: [tablaTiempo(`Altas por ${gran === 'dia' ? 'día' : 'mes'}`, r.altas, [{ clave: 'emprendedoras', nombre: 'Emprendedoras' }, { clave: 'lideres', nombre: 'Líderes' }], { periodo: gran === 'dia' ? 'Día' : 'Mes' })]
  }), [r, gran]);
  useReportar('Emprendedoras', '1', exp);
  return (
    <>
      <div className="indicadores">
        <Indicador etiqueta="Registradas" valor={entero(r.registradas)} nota={`${entero(r.emprendedoras)} emprendedoras · ${entero(r.lideres)} líderes`} />
        <Indicador etiqueta="Activas" valor={entero(r.activas)} nota={`${entero(r.inactivas)} inactivas · ${entero(r.bajas)} bajas`} />
        <Indicador etiqueta="Con compra en el periodo" valor={r.conCompra === null ? '…' : entero(r.conCompra)} nota={r.conCompra !== null && r.registradas ? `${pct(r.conCompra / r.registradas)} de las registradas` : undefined} />
        <Indicador etiqueta="Nuevas en el periodo" valor={entero(r.nuevas)} />
      </div>
      <BarrasTiempo
        titulo={`Altas por ${E.cubetas(rango).gran === 'dia' ? 'día' : 'mes'}`}
        datos={r.altas}
        series={[{ clave: 'emprendedoras', nombre: 'Emprendedoras', color: 1 }, { clave: 'lideres', nombre: 'Líderes', color: 2 }]}
        formato={entero}
      />
    </>
  );
}

function Equipos({ personas, libro, rango, liderId, ids }: { personas: PersonaAdmin[]; libro: LibroCompras; rango: E.Rango; liderId: string; ids: Set<string> | null }) {
  const filas = useMemo(() => E.resumenLideres(personas, libro, rango, liderId), [personas, libro, rango, liderId]);
  const ascensos = useMemo(() => E.ascensosEn(personas, rango, ids), [personas, rango, ids]);
  const exp = useMemo<SeccionExcel>(() => !filas.length ? { indicadores: [], tablas: [], notas: ['Todavía no hay líderes activas.'] } : {
    notas: ['Equipo completo de cada líder (todos los niveles), sin bajas.'],
    indicadores: [ind('Líderes activas', filas.length), ind('Ascensos de rango en el periodo', ascensos.length), ind('Compra de los equipos', filas.reduce((s, f) => s + f.compraEquipo, 0), { dinero: true })],
    tablas: [
      tablaBarras('Compra del equipo por líder', filas.map(f => ({ etiqueta: nombreCompletoPersona(f.lider), valor: f.compraEquipo, detalle: rangoLabel(f.lider.rangoActualKey) })), { valor: 'Compra del equipo', dinero: true, detalle: 'Rango', vacio: 'Ningún equipo tiene compras en el periodo.' }),
      tablaBarras('Integrantes con compra', filas.map(f => ({ etiqueta: nombreCompletoPersona(f.lider), valor: f.conCompra, detalle: `de ${f.equipo} · ${f.activas} activas` })), { valor: 'Con compra', detalle: 'Equipo', nota: 'Del equipo completo', vacio: 'Nadie de los equipos compró en el periodo.' })
    ]
  }, [filas, ascensos]);
  useReportar('Equipos', '1', exp);
  if (!filas.length) return <SinDatos texto="Todavía no hay líderes activas." />;
  return (
    <>
      <div className="indicadores">
        <Indicador etiqueta="Líderes activas" valor={entero(filas.length)} />
        <Indicador etiqueta="Ascensos de rango en el periodo" valor={entero(ascensos.length)} />
        <Indicador etiqueta="Compra de los equipos" valor={dinero(filas.reduce((s, f) => s + f.compraEquipo, 0))} />
      </div>
      <div className="rejilla-graficas">
        <BarrasH titulo="Compra del equipo por líder" filas={filas.slice(0, 10).map(f => ({ clave: f.lider.id, etiqueta: nombreCompletoPersona(f.lider), valor: f.compraEquipo, detalle: rangoLabel(f.lider.rangoActualKey) }))} formato={dinero} vacio="Ningún equipo tiene compras en el periodo." />
        <BarrasH titulo="Integrantes con compra" nota="Del equipo completo" filas={filas.slice(0, 10).map(f => ({ clave: f.lider.id, etiqueta: nombreCompletoPersona(f.lider), valor: f.conCompra, detalle: `de ${f.equipo} · ${f.activas} activas` }))} formato={entero} vacio="Nadie de los equipos compró en el periodo." />
      </div>
    </>
  );
}

function Comisiones({ personas, libro, d, rango, liderId, ids }: { personas: PersonaAdmin[]; libro: LibroCompras; d: Parameters<typeof E.resumenComisiones>[2]; rango: E.Rango; liderId: string; ids: Set<string> | null }) {
  const r = useMemo(() => E.resumenComisiones(personas, libro, d, rango, liderId), [personas, libro, d, rango, liderId]);
  const rangos = useMemo(() => {
    const m = new Map<string, number>();
    personas.filter(p => p.tipo === 'lider' && p.estado !== 'baja' && (!ids || ids.has(p.id))).forEach(p => m.set(p.rangoActualKey, (m.get(p.rangoActualKey) ?? 0) + 1));
    return [...m.entries()];
  }, [personas, ids]);
  const exp = useMemo<SeccionExcel>(() => ({
    notas: ['Mismo cálculo que la pantalla Comisiones (con ajustes manuales), por mes completo dentro del periodo.'],
    indicadores: [ind('Comisiones generadas', r.total, { dinero: true }), ind('Pagadas', r.pagado, { dinero: true }), ind('Por pagar', r.pendiente, { dinero: true }), ind('Líderes por rango', rangos.length ? rangos.map(([k, v]) => `${v} ${rangoLabel(k)}`).join(' · ') : '—')],
    tablas: [
      tablaTiempo('Comisiones por mes', r.porMes, [{ clave: 'total', nombre: 'Comisión' }], { dinero: true, periodo: 'Mes' }),
      tablaBarras('Comisión por líder', r.porLider.map(f => ({ etiqueta: nombreCompletoPersona(f.lider), valor: f.total, detalle: f.pagado >= f.total && f.total > 0 ? 'pagada' : f.pagado > 0 ? 'pago parcial' : '' })), { valor: 'Comisión', dinero: true, detalle: 'Pago', extra: { titulo: 'Pagado', dinero: true, valores: r.porLider.map(f => f.pagado) }, vacio: 'Ninguna líder generó comisión en el periodo.' })
    ]
  }), [r, rangos]);
  useReportar('Comisiones', '1', exp);
  return (
    <>
      <div className="indicadores">
        <Indicador etiqueta="Comisiones generadas" valor={dinero(r.total)} />
        <Indicador etiqueta="Pagadas" valor={dinero(r.pagado)} />
        <Indicador etiqueta="Por pagar" valor={dinero(r.pendiente)} />
        <Indicador etiqueta="Líderes por rango" valor={rangos.length ? rangos.map(([k, v]) => `${v} ${rangoLabel(k)}`).join(' · ') : '—'} />
      </div>
      <div className="rejilla-graficas">
        <BarrasTiempo titulo="Comisiones por mes" datos={r.porMes} series={[{ clave: 'total', nombre: 'Comisión', color: 1 }]} formato={dinero} />
        <BarrasH titulo="Comisión por líder" filas={r.porLider.slice(0, 10).map(f => ({ clave: f.lider.id, etiqueta: nombreCompletoPersona(f.lider), valor: f.total, detalle: f.pagado >= f.total && f.total > 0 ? 'pagada' : f.pagado > 0 ? 'pago parcial' : undefined }))} formato={dinero} vacio="Ninguna líder generó comisión en el periodo." />
      </div>
    </>
  );
}

function Inscripciones({ solicitudes, rango }: { solicitudes: Parameters<typeof E.resumenInscripciones>[0]; rango: E.Rango }) {
  const r = useMemo(() => E.resumenInscripciones(solicitudes, rango), [solicitudes, rango]);
  const exp = useMemo<SeccionExcel>(() => ({
    indicadores: [ind('Recibidas', r.recibidas), ind('Aprobadas', r.aprobadas, { nota: r.recibidas ? pct(r.aprobadas / r.recibidas) : undefined }), ind('Pendientes', r.pendientes), ind('Rechazadas', r.rechazadas)],
    tablas: [tablaTiempo('Solicitudes recibidas', r.serie, [{ clave: 'recibidas', nombre: 'Solicitudes' }])]
  }), [r]);
  useReportar('Inscripciones', '1', exp);
  return (
    <>
      <div className="indicadores">
        <Indicador etiqueta="Recibidas" valor={entero(r.recibidas)} />
        <Indicador etiqueta="Aprobadas" valor={entero(r.aprobadas)} nota={r.recibidas ? pct(r.aprobadas / r.recibidas) : undefined} />
        <Indicador etiqueta="Pendientes" valor={entero(r.pendientes)} />
        <Indicador etiqueta="Rechazadas" valor={entero(r.rechazadas)} />
      </div>
      <BarrasTiempo titulo="Solicitudes recibidas" datos={r.serie} series={[{ clave: 'recibidas', nombre: 'Solicitudes', color: 1 }]} formato={entero} />
    </>
  );
}

function Constancia({ personas, financiero, ids }: { personas: PersonaAdmin[]; financiero: Map<string, Financiero>; ids: Set<string> | null }) {
  const r = useMemo(() => E.resumenConstancia(personas, financiero, ids), [personas, financiero, ids]);
  const exp = useMemo<SeccionExcel>(() => !r.conDatos ? { indicadores: [], tablas: [], notas: ['Todavía no hay registros del Reto de Constancia.'] } : {
    notas: ['Estado actual (no depende del periodo elegido).'],
    indicadores: [ind('Participando', r.participantes, { nota: `con al menos 1 compra cumplida, de ${entero(r.personas)}` }), ind('Ya llegaron a la meta este mes', r.alcanzanMetaMes), ind('Premios entregados', r.hitosEntregados), ind('Premios por confirmar', r.premiosPorConfirmar)],
    tablas: [tablaBarras('Compras cumplidas (meses seguidos)', r.grupos.map(g => ({ etiqueta: g.etiqueta, valor: g.valor })), { valor: 'Personas', nota: `El primer premio (${r.proximoHito.premio}) es a las ${r.proximoHito.meses}` })]
  }, [r]);
  useReportar('Constancia', '1', exp);
  if (!r.conDatos) return <SinDatos texto="Todavía no hay registros del Reto de Constancia." />;
  return (
    <>
      <div className="indicadores">
        <Indicador etiqueta="Participando" valor={entero(r.participantes)} nota={`con al menos 1 compra cumplida, de ${entero(r.personas)}`} />
        <Indicador etiqueta="Ya llegaron a la meta este mes" valor={entero(r.alcanzanMetaMes)} />
        <Indicador etiqueta="Premios entregados" valor={entero(r.hitosEntregados)} />
        <Indicador etiqueta="Premios por confirmar" valor={entero(r.premiosPorConfirmar)} />
      </div>
      <BarrasH titulo="Compras cumplidas (meses seguidos)" nota={`El primer premio (${r.proximoHito.premio}) es a las ${r.proximoHito.meses}`} filas={r.grupos.map(g => ({ clave: g.etiqueta, etiqueta: g.etiqueta, valor: g.valor }))} formato={entero} />
    </>
  );
}

function SeccionStaff({ rango, verNomina }: { rango: E.Rango; verNomina: boolean }) {
  const act = useActividadesStaff(db);
  const a = useMemo(() => (act.estado === 'listo' ? E.resumenActividades(act.asignaciones, rango) : null), [act, rango]);
  const exp = useMemo<EstadoSeccion>(() => act.estado === 'error' ? 'error' : !a ? null : {
    indicadores: !a.anunciadas && !a.sinResponsable ? [] : [ind('Anunciadas', a.anunciadas), ind('Cumplidas (firmadas)', a.firmadas, { nota: a.cumplimiento === null ? undefined : `${pct(a.cumplimiento)} de cumplimiento` }), ind('Esperando firma', a.enteradas), ind('Sin confirmar por Staff', a.pendientes), ind('En organización', a.sinResponsable, { nota: 'todavía sin anunciar' })],
    tablas: [],
    notas: !a.anunciadas && !a.sinResponsable ? ['Actividades del staff: no hay actividades en las semanas de este periodo.'] : []
  }, [act.estado, a]);
  useReportar('Nómina y staff', '2-actividades', exp);
  return (
    <section className="seccion-estadistica" id="est-staff">
      <h2>Nómina y staff</h2>
      {verNomina ? <Nomina rango={rango} /> : <p className="muted small">Nómina: tu cuenta no tiene ese permiso (lo asigna Administración).</p>}
      <h3>Actividades del staff</h3>
      {act.estado === 'error' ? <ErrorLectura que="las actividades" /> : !a ? <Cargando /> : !a.anunciadas && !a.sinResponsable ? <SinDatos texto="No hay actividades en las semanas de este periodo." /> : (
        <div className="indicadores">
          <Indicador etiqueta="Anunciadas" valor={entero(a.anunciadas)} />
          <Indicador etiqueta="Cumplidas (firmadas)" valor={entero(a.firmadas)} nota={a.cumplimiento === null ? undefined : `${pct(a.cumplimiento)} de cumplimiento`} />
          <Indicador etiqueta="Esperando firma" valor={entero(a.enteradas)} />
          <Indicador etiqueta="Sin confirmar por Staff" valor={entero(a.pendientes)} />
          <Indicador etiqueta="En organización" valor={entero(a.sinResponsable)} nota="todavía sin anunciar" />
        </div>
      )}
    </section>
  );
}

function Nomina({ rango }: { rango: E.Rango }) {
  const n = useNomina(db);
  const r = useMemo(() => (n.estado === 'listo' ? E.resumenNomina(n.periodos, rango) : null), [n, rango]);
  const exp = useMemo<EstadoSeccion>(() => n.estado === 'error' ? 'error' : !r ? null : !r.capturadas ? { indicadores: [], tablas: [], notas: ['No hay nóminas capturadas en las semanas de este periodo.'] } : {
    indicadores: [ind('Nóminas capturadas', r.capturadas, { nota: 'semanas × empleados' }), ind('Total a pagar', r.totalAPagar, { dinero: true }), ind('Pagadas', r.pagadas, { nota: dinero(r.totalPagado) })],
    tablas: [tablaBarras('Nóminas por estado', r.porEstado.map(e => ({ etiqueta: textoEstado(e.estado), valor: e.valor })), { valor: 'Nóminas' })]
  }, [n.estado, r]);
  useReportar('Nómina y staff', '1-nomina', exp);
  if (n.estado === 'error') return <ErrorLectura que="la nómina" />;
  if (!r) return <Cargando />;
  if (!r.capturadas) return <SinDatos texto="No hay nóminas capturadas en las semanas de este periodo." />;
  return (
    <>
      <div className="indicadores">
        <Indicador etiqueta="Nóminas capturadas" valor={entero(r.capturadas)} nota="semanas × empleados" />
        <Indicador etiqueta="Total a pagar" valor={dinero(r.totalAPagar)} />
        <Indicador etiqueta="Pagadas" valor={entero(r.pagadas)} nota={dinero(r.totalPagado)} />
      </div>
      <BarrasH titulo="Nóminas por estado" filas={r.porEstado.map(e => ({ clave: e.estado, etiqueta: textoEstado(e.estado), valor: e.valor }))} formato={entero} />
    </>
  );
}

function SeccionUso({ rango }: { rango: E.Rango }) {
  const act = useActividadRango(db, rango);
  const r = useMemo(() => (act.estado === 'listo' ? E.resumenUso(act.datos, rango) : null), [act, rango]);
  const exp = useMemo<EstadoSeccion>(() => act.estado === 'error' ? 'error' : !r ? null : {
    notas: ['Acciones registradas en Actividad (página y BRILLO): altas, cambios, cobros, confirmaciones, etc.'],
    indicadores: [ind('Acciones registradas', r.acciones), ind('Desde BRILLO', r.desdeBrillo, { nota: r.acciones ? pct(r.desdeBrillo / r.acciones) : undefined }), ind('Personas que hicieron algo', r.personas)],
    tablas: [
      tablaTiempo('Acciones en el tiempo', r.serie, [{ clave: 'pagina', nombre: 'Página' }, { clave: 'brillo', nombre: 'BRILLO' }]),
      tablaBarras('Por módulo', r.modulos.map(m => ({ etiqueta: MODULOS[m.modulo] ?? m.modulo, valor: m.valor })), { valor: 'Acciones' })
    ]
  }, [act.estado, r]);
  useReportar('Uso de la plataforma', '1', exp);
  return (
    <section className="seccion-estadistica" id="est-uso">
      <h2>Uso de la plataforma</h2>
      <p className="muted small">Acciones registradas en Actividad (página y BRILLO): altas, cambios, cobros, confirmaciones, etc.</p>
      {act.estado === 'error' ? <ErrorLectura que="la Actividad" /> : !r ? <Cargando /> : (
        <>
          <div className="indicadores">
            <Indicador etiqueta="Acciones registradas" valor={entero(r.acciones)} />
            <Indicador etiqueta="Desde BRILLO" valor={entero(r.desdeBrillo)} nota={r.acciones ? pct(r.desdeBrillo / r.acciones) : undefined} />
            <Indicador etiqueta="Personas que hicieron algo" valor={entero(r.personas)} />
          </div>
          <div className="rejilla-graficas">
            <BarrasTiempo titulo="Acciones en el tiempo" datos={r.serie} series={[{ clave: 'pagina', nombre: 'Página', color: 1 }, { clave: 'brillo', nombre: 'BRILLO', color: 2 }]} formato={entero} />
            <BarrasH titulo="Por módulo" filas={r.modulos.slice(0, 8).map(m => ({ clave: m.modulo, etiqueta: MODULOS[m.modulo] ?? m.modulo, valor: m.valor }))} formato={entero} />
          </div>
        </>
      )}
    </section>
  );
}
