import { Ayuda, BotonAyudaPantalla } from './Ayuda';
import { CorreccionesPerdidas } from './CorreccionesPerdidas';
import { BotonHojaCategoria } from './HojaCategoria';
import { AvisarPiezasNuevas } from './AvisarPiezasNuevas';
import { puedeAvisarPiezas } from '../piezasNuevas/modelo';
import { lazy, Suspense, useEffect, useState } from 'react';
import { PantallaPersonal, QuienHace } from './QuienHace';
import { esCuentaCompartida } from '../sesion/actor';
import { escucharSaldoCuenta } from '../venta/saldoCuenta';
import { AvisoIndice, BotonResolverProblemas, herramientasDe, useRevisionDiaria } from './IndiceCatalogo';
import { botonesInventario } from './botonesInventario';
import { claveFotoInterna, useFotoPerfil } from '../personas/fotos';
import { Campana } from './Campana';
import { useConfiguracion } from '../config/configuracion';
import { usePuntosBrillo } from '../compras/usePuntosBrillo';
import { cerrarSesion } from '../sesion/sesion';
import { ETIQUETA_ROL, type PerfilUsuario } from '../sesion/perfil';
import { useTiposPago } from '../pagos/acciones';
import { useEscucharCajas } from '../caja/accionesCajas';
import { useCajas } from '../caja/cajas';
import { puede, veModulo } from '../sesion/permisos';
import { db } from '../firebase';
import { Inicio } from './Inicio';
import { ESPERA_MS, escucharCuentasParaResumenes, fijarRegistroResumenes, registroConPerfil, revisarResumenesAlAbrir, usarEsperaResumenes, usarLectorArbolResumenes } from '../arbol/resumenEquipo';
import { leerArbolParaResumenes, refrescarResumenes } from '../arbol/fuente';
import { useTema } from '../tema';
import { PILOTO } from '../piloto';
import { useTablasTarjetas } from './tablasTarjetas';
import { Checar } from './Checar';
import { HorariosPersonal } from './HorariosPersonal';
import { RegistroChecador } from './RegistroChecador';
import { AvisosChecador } from './AvisosChecador';
import { CuentasNuevasAlArbol } from './CuentasNuevasAlArbol';

const BotonRevisionInventario = lazy(() => import('./RevisionInventario').then(m => ({ default: m.BotonRevisionInventario })));
const BotonRegresarInventario = lazy(() => import('./RegresarInventario').then(m => ({ default: m.BotonRegresarInventario })));
const BotonImportarAronium = lazy(() => import('./ImportarAronium').then(m => ({ default: m.BotonImportarAronium })));
const TarjetasRegalo = lazy(() => import('./TarjetasRegalo').then(m => ({ default: m.TarjetasRegalo })));
const Configuracion = lazy(() => import('./Configuracion').then(m => ({ default: m.Configuracion })));
const AlertasSeguridad = lazy(() => import('./AlertasSeguridad').then(m => ({ default: m.AlertasSeguridad })));
const Catalogo = lazy(() => import('./Catalogo').then(m => ({ default: m.Catalogo })));
const Productos = lazy(() => import('./Productos').then(m => ({ default: m.Productos })));
const Documentos = lazy(() => import('./Documentos').then(m => ({ default: m.Documentos })));
const Clientes = lazy(() => import('./Clientes').then(m => ({ default: m.Clientes })));
const TiposPago = lazy(() => import('./TiposPago').then(m => ({ default: m.TiposPago })));
const Usuarios = lazy(() => import('./Usuarios').then(m => ({ default: m.Usuarios })));
const Promociones = lazy(() => import('./Promociones').then(m => ({ default: m.Promociones })));
const Stock = lazy(() => import('./Stock').then(m => ({ default: m.Stock })));
const Vitrinas = lazy(() => import('./Vitrinas').then(m => ({ default: m.Vitrinas })));
const IgualarExistencia = lazy(() => import('./IgualarExistencia').then(m => ({ default: m.IgualarExistencia })));
const Vender = lazy(() => import('./Vender').then(m => ({ default: m.Vender })));
const ListaDeseos = lazy(() => import('./ListaDeseos').then(m => ({ default: m.ListaDeseos })));
const Actividad = lazy(() => import('./Actividad').then(m => ({ default: m.Actividad })));
const ActividadesStaff = lazy(() => import('./ActividadesStaff').then(m => ({ default: m.ActividadesStaff })));
const Calendario = lazy(() => import('./Calendario').then(m => ({ default: m.Calendario })));
const MiCuenta = lazy(() => import('./MiCuenta').then(m => ({ default: m.MiCuenta })));
const Nomina = lazy(() => import('./Nomina').then(m => ({ default: m.Nomina })));
const Emprendedoras = lazy(() => import('./Emprendedoras').then(m => ({ default: m.Emprendedoras })));
const Solicitudes = lazy(() => import('./Solicitudes').then(m => ({ default: m.Solicitudes })));
const PlanMW = lazy(() => import('./Arbol').then(m => ({ default: m.PlanMW })));
const Estadisticas = lazy(() => import('./Estadisticas').then(m => ({ default: m.Estadisticas })));
const Pedidos = lazy(() => import('./Pagados').then(m => ({ default: m.Pedidos })));

export type Seccion = 'inicio' | 'vender' | 'documentos' | 'tarjetas' | 'tiposPago' | 'promociones' | 'usuarios' | 'catalogo' | 'inventario' | 'apartados' | 'deseos' | 'actividad' | 'actividadesStaff' | 'calendario' | 'nomina' | 'emprendedoras' | 'solicitudes' | 'planmw' | 'estadisticas' | 'cuenta' | 'configuracion' | 'checar' | 'horarios' | 'registroChecador' | 'avisarPiezas' | 'alertasSeguridad' | 'ayuda';

interface Item { id: Seccion; nombre: string }

/**
 * El menú agrupado por área; cada rol ve solo lo que puede usar (igual que en la página).
 * - Inventario junta Productos y Stock (cada sub-pestaña sigue su permiso).
 * - Emprendedoras y Líderes junta lo que antes era Clientes: Staff y Encargado
 *   ven contacto y saldo a favor; Administración, además, el perfil completo.
 * - Plan MW junta Árbol, Comisiones, Rangos, Constancia y Rifa (del árbol).
 * - Bitácora (quién hizo qué) va en Configuración (Admin) o Resultados.
 */
export function menuPara(perfil: PerfilUsuario): { titulo: string | null; items: Item[] }[] {
  // Por uso diario: lo de todos los días arriba y lo de Administración abajo.
  // Cada sección sigue apareciendo solo para quien tiene permiso.
  const cobra = puede(perfil, 'cobrar');
  const admin = perfil.rol === 'admin';
  const staff = perfil.rol === 'staff';
  const ve = (id: string) => veModulo(perfil, id);
  const grupos: { titulo: string | null; items: Item[] }[] = [
    // Checar: cualquier sesión (pensado para la tablet de la tienda).
    { titulo: null, items: [{ id: 'inicio', nombre: 'Inicio' }, { id: 'checar', nombre: 'Checar' }] },
    {
      titulo: 'Ventas',
      items: [
        // Caja y venta van juntas: abrir la caja del día y cobrar en la misma pestaña (Staff no cobra).
        ...(cobra && ve('vender') ? [{ id: 'vender' as const, nombre: 'Caja' }] : []),
        ...(ve('apartados') ? [{ id: 'apartados' as const, nombre: 'Pedidos' }] : []),
        ...(cobra && ve('documentos') ? [{ id: 'documentos' as const, nombre: 'Documentos' }] : []),
        ...(admin ? [{ id: 'tarjetas' as const, nombre: 'Tarjetas de regalo' }] : [])
      ]
    },
    {
      titulo: 'Productos',
      items: [
        ...(ve('catalogo') ? [{ id: 'catalogo' as const, nombre: 'Catálogo' }] : []),
        ...(ve('productos') || ve('stock') ? [{ id: 'inventario' as const, nombre: 'Inventario' }] : []),
        ...(!staff && ve('promociones') ? [{ id: 'promociones' as const, nombre: 'Promociones' }] : []),
        ...(ve('deseos') ? [{ id: 'deseos' as const, nombre: 'Lista de deseos' }] : []),
        // Carrusel de piezas nuevas por el bot: Staff, Encargado y Administración.
        ...(puedeAvisarPiezas(perfil.rol) ? [{ id: 'avisarPiezas' as const, nombre: 'Avisar piezas nuevas' }] : [])
      ]
    },
    {
      titulo: 'Emprendedoras',
      items: [
        // Staff la ve en solo consulta: personas, compras y saldo a favor, sin editar.
        ...(admin || staff || ve('clientes') ? [{ id: 'emprendedoras' as const, nombre: 'Emprendedoras y Líderes' }] : []),
        ...(admin ? [{ id: 'solicitudes' as const, nombre: 'Solicitudes' }] : []),
        ...(admin ? [{ id: 'planmw' as const, nombre: 'Plan MW' }] : [])
      ]
    },
    {
      titulo: 'Equipo',
      items: [
        ...(ve('calendario') ? [{ id: 'calendario' as const, nombre: 'Calendario' }] : []),
        // Checador: horarios y registro, solo Administración y Encargado.
        ...(!staff ? [{ id: 'horarios' as const, nombre: 'Horarios' }, { id: 'registroChecador' as const, nombre: 'Registro del checador' }] : []),
        ...(ve('actividadesStaff') ? [{ id: 'actividadesStaff' as const, nombre: staff ? 'Mis actividades' : 'Actividades del Staff' }] : []),
        // Nómina: Encargado y Administrativo, como en la página (Staff ve su recibo en Mi cuenta).
        ...(!staff && ve('nomina') ? [{ id: 'nomina' as const, nombre: 'Nómina' }] : [])
      ]
    },
    {
      titulo: 'Administración',
      items: [
        ...(!staff && ve('estadisticas') ? [{ id: 'estadisticas' as const, nombre: 'Estadísticas' }] : []),
        ...(admin || ve('actividad') ? [{ id: 'actividad' as const, nombre: 'Bitácora' }] : []),
        ...(admin
          ? [
              { id: 'configuracion' as const, nombre: 'Configuración' },
              { id: 'usuarios' as const, nombre: 'Cuentas y seguridad' },
              { id: 'alertasSeguridad' as const, nombre: 'Alertas de seguridad' },
              { id: 'tiposPago' as const, nombre: 'Tipos de pago' }
            ]
          : [])
      ]
    }
  ];
  return grupos.filter(g => g.items.length);
}

/** Inventario: Productos y Stock en una sola sección con dos sub-pestañas. */
function Inventario({ perfil }: { perfil: PerfilUsuario }) {
  const base = ([['productos', 'Productos'], ['stock', 'Stock']] as const).filter(([k]) => veModulo(perfil, k));
  // Vitrinas: el inventario recorrido como el local (lo ve quien ve el inventario).
  // Igualar existencia a lo contado: solo Administración.
  // Correcciones perdidas al igualar: solo Administración, junto a Igualar.
  const opciones: (readonly ['productos' | 'stock' | 'vitrinas' | 'igualar' | 'correcciones', string])[] = base.length
    ? [...base, ['vitrinas', 'Vitrinas'] as const, ...(perfil.rol === 'admin' ? [['igualar', 'Igualar a lo contado'] as const, ['correcciones', 'Correcciones perdidas'] as const] : [])] : [];
  const [sub, setSub] = useState<'productos' | 'stock' | 'vitrinas' | 'igualar' | 'correcciones'>(opciones[0]?.[0] ?? 'productos');
  return (
    <section className="inventario">
      <div className="encabezado-seccion con-accion">
        <div>
          <h1>Inventario</h1>
          <p className="muted">Todas las piezas a la venta y su existencia por variante, con entradas, ajustes e historial.</p>
        </div>
        <div className="acciones-encabezado">
          {/* A la vista: revisión, regresar, carga masiva; lo demás en "Resolver problemas de inventario". */}
          {botonesInventario(perfil, herramientasDe(perfil).length > 0).map(b =>
            b === 'revision' ? <BotonRevisionInventario key={b} perfil={perfil} />
              : b === 'regresar' ? <BotonRegresarInventario key={b} perfil={perfil} />
                : b === 'carga' ? <BotonImportarAronium key={b} perfil={perfil} />
                  : b === 'hoja' ? <BotonHojaCategoria key={b} perfil={perfil} />
                    : <BotonResolverProblemas key={b} perfil={perfil} />)}
        </div>
      </div>
      {opciones.length > 1 && (
        <nav className="pestanas" aria-label="Inventario">
          {opciones.map(([k, t]) => <button key={k} className={sub === k ? 'nav-boton activo' : 'nav-boton'} aria-current={sub === k ? 'page' : undefined} onClick={() => setSub(k)}>{t}</button>)}
        </nav>
      )}
      {sub === 'productos' ? <Productos perfil={perfil} embebido /> : sub === 'stock' ? <Stock perfil={perfil} embebido /> : sub === 'igualar' ? <IgualarExistencia perfil={perfil} /> : sub === 'correcciones' ? <CorreccionesPerdidas perfil={perfil} /> : <Vitrinas perfil={perfil} />}
    </section>
  );
}

const IconoLuna = () => (
  <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z" />
  </svg>
);
const IconoSol = () => (
  <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
    <circle cx="12" cy="12" r="4.5" />
    <path d="M12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
  </svg>
);

// Resúmenes de equipo: en BRILLO se esperan 60 s para juntar ventas seguidas en una sola vuelta.
usarEsperaResumenes(ESPERA_MS);
// El árbol guardado se lee solo con arbol/fuente.ts.
usarLectorArbolResumenes(() => leerArbolParaResumenes());

export function Principal({ perfil }: { perfil: PerfilUsuario }) {
  const [saliendo, setSaliendo] = useState(false);
  const [tema, alternarTema] = useTema();
  const [seccion, setSeccion] = useState<Seccion>('inicio');
  // Tipos de pago configurados: los usa la caja, el corte y las comisiones.
  useTiposPago(db);
  // Cajas y lugares (Configuración → Cajas): al cambiar, se vuelve a pintar todo (nombres de caja).
  useEscucharCajas(db);
  useCajas();
  // Configuración de Admin (depósito y días de apartado, rangos, constancia…).
  useConfiguracion(db);
  useEffect(() => escucharSaldoCuenta(db), []);
  // Compras de BRILLO → puntos del árbol y constancia (desde la quincena del 1 de diciembre).
  usePuntosBrillo(perfil);
  // Índice del catálogo: revisión completa una vez al día al abrir (solo Admin).
  useRevisionDiaria(perfil);
  // Resúmenes de equipo (segundo plano): si alguno se recorta, se anota en Actividad a su nombre.
  useEffect(() => {
    fijarRegistroResumenes(registroConPerfil(db, perfil, true));
    return () => fijarRegistroResumenes(undefined);
  }, [perfil]);
  // Si cambia una cuenta de personas/ (nueva, borrada, nombre o teléfono; desde
  // BRILLO o desde el portal), los resúmenes se refrescan solos. Solo Admin y
  // Encargado escuchan, para no leer personas/ en cada caja.
  useEffect(() => {
    if (perfil.rol !== 'admin' && perfil.rol !== 'encargado') return;
    return escucharCuentasParaResumenes(db, () => void refrescarResumenes());
  }, [perfil.rol]);
  // Al abrir (Admin y Encargado): solo si el árbol es más nuevo que el último cálculo, una vuelta (en el worker).
  useEffect(() => {
    if (perfil.rol !== 'admin' && perfil.rol !== 'encargado') return;
    void revisarResumenesAlAbrir(db);
  }, [perfil.rol]);
  // En pantallas táctiles pequeñas, el menú se abre y cierra como panel.
  const [menuAbierto, setMenuAbierto] = useState(false);
  // En computadora el menú se puede ocultar con ☰ (se recuerda en este equipo).
  const [menuOculto, setMenuOculto] = useState(() => { try { return localStorage.getItem('brillo-menu-oculto') === '1'; } catch { return false; } });
  const pantallaAngosta = () => window.matchMedia('(max-width: 1000px), (max-width: 1100px) and (orientation: portrait)').matches;
  const alternarMenu = () => {
    if (pantallaAngosta()) { setMenuAbierto(!menuAbierto); return; }
    const nuevo = !menuOculto;
    setMenuOculto(nuevo);
    try { localStorage.setItem('brillo-menu-oculto', nuevo ? '1' : '0'); } catch { /* sin almacenamiento */ }
  };
  useTablasTarjetas('.contenido');
  useEffect(() => {
    if (!menuAbierto) return;
    const alTeclear = (e: KeyboardEvent) => e.key === 'Escape' && setMenuAbierto(false);
    window.addEventListener('keydown', alTeclear);
    return () => window.removeEventListener('keydown', alTeclear);
  }, [menuAbierto]);
  const miFoto = useFotoPerfil(db, claveFotoInterna(perfil));
  const grupos = menuPara(perfil);
  const disponibles = new Set<Seccion>([...grupos.flatMap(g => g.items.map(i => i.id)), 'cuenta', 'ayuda']);
  const actual = [...grupos.flatMap(g => g.items), { id: 'cuenta', nombre: 'Mi cuenta' }, { id: 'ayuda', nombre: 'Ayuda' }].find(i => i.id === seccion);
  // Solo se abre lo que está en el menú de este rol (aunque se llegue desde Inicio o un aviso).
  const vista: Seccion = disponibles.has(seccion) ? seccion : 'inicio';
  const ir = (s: Seccion) => {
    if (!disponibles.has(s)) return;
    setSeccion(s);
    setMenuAbierto(false);
    window.scrollTo({ top: 0 });
  };
  const boton = (i: Item) => (
    <button
      key={i.id}
      className={i.id === seccion ? 'menu-item activo' : 'menu-item'}
      aria-current={i.id === seccion ? 'page' : undefined}
      onClick={() => ir(i.id)}
    >
      {i.nombre}
    </button>
  );

  return (
    <div className="app">
      <header className="barra">
        <button className="btn boton-menu" aria-label={menuOculto ? 'Mostrar el menú' : 'Menú'} title={menuOculto ? 'Mostrar el menú' : 'Ocultar el menú'} aria-expanded={menuAbierto || !menuOculto} onClick={alternarMenu}>
          ☰
        </button>
        <div className="barra-marca">
          <img src="./isotipo.png" alt="" />
          <span className="marca">BRILLO MW</span>
          {PILOTO && <span className="chip-piloto" title="Práctica: nada se guarda">PILOTO</span>}
        </div>
        <span className="barra-seccion">{actual?.nombre}</span>
        <BotonAyudaPantalla pantalla={vista} perfil={perfil} onVerTodo={() => ir('ayuda')} />
        <div className="barra-usuario">
          <div className="quien">
            <strong>{esCuentaCompartida(perfil) ? 'Cuenta compartida' : perfil.nombre}</strong>
            <span>{ETIQUETA_ROL[perfil.rol]}</span>
          </div>
          {miFoto && !esCuentaCompartida(perfil) && <img className="barra-foto" src={miFoto} alt="" />}
          <Campana perfil={perfil} onIr={s => { if (disponibles.has(s)) ir(s); }} />
          <button
            className="btn boton-tema"
            onClick={alternarTema}
            aria-label={tema === 'oscuro' ? 'Cambiar a modo claro' : 'Cambiar a modo oscuro'}
            title={tema === 'oscuro' ? 'Modo claro' : 'Modo oscuro'}
          >
            {tema === 'oscuro' ? <IconoSol /> : <IconoLuna />}
          </button>
          <button
            className="btn"
            disabled={saliendo}
            onClick={() => {
              setSaliendo(true);
              void cerrarSesion();
            }}
          >
            Cerrar turno
          </button>
        </div>
      </header>
      <div className={menuOculto ? 'cuerpo menu-oculto' : 'cuerpo'}>
        {menuAbierto && <div className="menu-fondo" onClick={() => setMenuAbierto(false)} aria-hidden="true" />}
        <nav className={menuAbierto ? 'menu-lateral abierto' : 'menu-lateral'} aria-label="Secciones">
          {grupos.map(g => (
            <div key={g.titulo ?? 'principal'} className="menu-grupo">
              {g.titulo && <span className="menu-titulo">{g.titulo}</span>}
              {g.items.map(boton)}
            </div>
          ))}
          <div className="menu-grupo menu-pie">{boton({ id: 'ayuda', nombre: 'Ayuda' })}{boton({ id: 'cuenta', nombre: 'Mi cuenta' })}</div>
        </nav>
        <main className="contenido">
          <QuienHace perfil={perfil} />
          {vista !== 'checar' && <AvisosChecador onChecar={() => ir('checar')} />}
          {/* Cuentas nuevas de la página: directo al árbol del Plan MW (sin vincular a mano). */}
          {(perfil.rol === 'admin' || perfil.rol === 'encargado') && !PILOTO && <CuentasNuevasAlArbol perfil={perfil} />}
          <AvisoIndice perfil={perfil} />
          {vista === 'inicio' && <Inicio perfil={perfil} onIr={ir} />}
          {vista === 'ayuda' && <Ayuda perfil={perfil} />}
          {vista === 'checar' && <Checar perfil={perfil} />}
          {vista === 'horarios' && <HorariosPersonal perfil={perfil} />}
          {vista === 'registroChecador' && <RegistroChecador perfil={perfil} />}
          <Suspense fallback={<p className="muted" role="status">Cargando sección…</p>}>
            {vista === 'vender' && <Vender perfil={perfil} onVerDocumentos={puede(perfil, 'cobrar') && veModulo(perfil, 'documentos') ? () => ir('documentos') : undefined} />}
            {vista === 'cuenta' && <PantallaPersonal perfil={perfil} titulo="Mi cuenta">{p => <MiCuenta perfil={p} />}</PantallaPersonal>}
            {vista === 'catalogo' && <Catalogo perfil={perfil} />}
            {vista === 'avisarPiezas' && <AvisarPiezasNuevas perfil={perfil} />}
            {vista === 'inventario' && <Inventario perfil={perfil} />}
            {vista === 'documentos' && <Documentos perfil={perfil} />}
            {vista === 'tiposPago' && <TiposPago perfil={perfil} />}
            {vista === 'configuracion' && perfil.rol === 'admin' && <Configuracion perfil={perfil} />}
            {vista === 'alertasSeguridad' && perfil.rol === 'admin' && <AlertasSeguridad perfil={perfil} />}
            {vista === 'usuarios' && <Usuarios perfil={perfil} />}
            {vista === 'promociones' && <Promociones perfil={perfil} />}
            {vista === 'apartados' && <Pedidos perfil={perfil} />}
            {vista === 'tarjetas' && <TarjetasRegalo perfil={perfil} />}
            {vista === 'deseos' && <ListaDeseos perfil={perfil} />}
            {vista === 'actividadesStaff' && (esCuentaCompartida(perfil) ? <PantallaPersonal perfil={perfil} titulo="Mis actividades">{p => <ActividadesStaff perfil={p} />}</PantallaPersonal> : <ActividadesStaff perfil={perfil} />)}
            {vista === 'calendario' && <Calendario perfil={perfil} />}
            {vista === 'actividad' && <Actividad perfil={perfil} />}
            {vista === 'nomina' && <Nomina perfil={perfil} />}
            {vista === 'emprendedoras' && (perfil.rol === 'admin' ? <Emprendedoras perfil={perfil} /> : <Clientes perfil={perfil} />)}
            {vista === 'solicitudes' && <Solicitudes perfil={perfil} />}
            {vista === 'planmw' && <PlanMW perfil={perfil} />}
            {vista === 'estadisticas' && <Estadisticas perfil={perfil} />}
          </Suspense>
        </main>
      </div>
    </div>
  );
}
