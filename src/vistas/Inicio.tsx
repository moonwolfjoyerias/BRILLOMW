import { AvisoCajasSinCerrar } from './CajasSinCerrar';
// Inicio: el resumen de cada portal de la página (Staff, Encargado y
// Admin), con los mismos números, más lo propio de BRILLO (cajas y
// ventas del día). Cada tarjeta lleva a su pestaña.
import { esCuentaCompartida } from '../sesion/actor';
import { puede } from '../sesion/permisos';
import { useEffect, useState } from 'react';
import { collection, limit, onSnapshot, orderBy, query, where } from '../datos/firestore';
import { db } from '../firebase';
import { type PerfilUsuario } from '../sesion/perfil';
import type { Seccion } from './Principal';
import { useApartados } from '../apartados/acciones';
import { estaVencida } from '../apartados/modelo';
import { useListaDeseos } from '../deseos/acciones';
import { puedeConfirmarCompras } from '../compras/acciones';
import { useComprasPorConfirmar } from './ConfirmarCompras';
import { useEventos } from '../calendario/acciones';
import { useActividadesStaff } from '../actividadesStaff/acciones';
import { empleadoDeCuenta, estadoIndividual, misActividades } from '../actividadesStaff/modelo';
import { CAJAS, fechaLocal } from '../caja/turno';
import { useTurnosDelDia, useVentasDelDia } from '../caja/turnos';
import { useCatalogo } from '../pagina/useCatalogo';
import { usePersonas } from '../pagina/persona';
import { MODULOS_ACTIVIDAD, ROLES_ACTIVIDAD, normalizarRegistro, type RegistroLeido } from '../pagina/actividad';
import { periodoKeyDe, proximoPeriodoPago } from '../cuenta/nomina';
import { useArbol } from '../arbol/fuente';
import { comisionesDelMes, lideres, mesKey } from '../arbol/modelo';

const MXN = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' });
type Ir = (s: Seccion) => void;

function Dato({ titulo, valor, detalle, onClick }: { titulo: string; valor: string | number; detalle?: string; onClick?: () => void }) {
  const cuerpo = (
    <>
      <span>{titulo}</span>
      <strong>{valor}</strong>
      {detalle && <span className="small">{detalle}</span>}
    </>
  );
  return onClick ? <button className="dato dato-boton" onClick={onClick}>{cuerpo}</button> : <div className="dato">{cuerpo}</div>;
}

/** Saludo de Inicio. La cuenta compartida de Staff no lleva nombre (la usa cualquiera de la tienda). */
export function saludoInicio(perfil: Pick<PerfilUsuario, 'rol' | 'nombre'>, hora = new Date().getHours()): string {
  const saludo = hora < 12 ? 'Buenos días' : hora < 19 ? 'Buenas tardes' : 'Buenas noches';
  return esCuentaCompartida(perfil) ? saludo : `${saludo}, ${perfil.nombre.split(' ')[0]}`;
}

export function Inicio({ perfil, onIr }: { perfil: PerfilUsuario; onIr: Ir }) {
  return (
    <section className="inicio">
      {perfil.rol !== 'staff' && <AvisoCajasSinCerrar hoy={fechaLocal()} perfil={perfil} />}
      <div className="encabezado-seccion">
        <h1>{saludoInicio(perfil)}</h1>
        <p className="muted">{new Date().toLocaleDateString('es-MX', { weekday: 'long', day: 'numeric', month: 'long' })}</p>
      </div>
      {puede(perfil, 'cobrar') && <ResumenCaja onIr={onIr} />}
      <ResumenOperativo perfil={perfil} onIr={onIr} />
      {perfil.rol === 'staff' && <MisPendientes perfil={perfil} onIr={onIr} />}
      {perfil.rol === 'admin' && <ResumenAdmin onIr={onIr} />}
      {(perfil.rol === 'encargado' || perfil.rol === 'admin') && <Recordatorios rol={perfil.rol} />}
      <EventosSemana onIr={onIr} />
      {perfil.rol === 'admin' && <ActividadReciente onIr={onIr} />}
    </section>
  );
}

function ResumenCaja({ onIr }: { onIr: Ir }) {
  const hoy = fechaLocal();
  const turnos = useTurnosDelDia(hoy);
  const ventas = useVentasDelDia(hoy);
  if (turnos.estado !== 'listo' || ventas.estado !== 'listo') return null;
  const total = ventas.ventas.filter(v => v.estado === 'completada').reduce((s, v) => s + v.totales.total, 0) +
    ventas.ajustes.filter(a => a.fechaVenta !== a.fechaDia).reduce((s, a) => s + a.diferencia.total, 0);
  const enLinea = ventas.ventas.filter(v => v.estado === 'completada' && (v.caja as string) === 'en_linea');
  const totalLinea = enLinea.reduce((s, v) => s + v.totales.total, 0);
  const completadas = ventas.ventas.filter(v => v.estado === 'completada').length;
  const abiertas = turnos.turnos.filter(t => t.estado === 'abierta').length;
  const cerradas = turnos.turnos.filter(t => t.estado === 'cerrada').length;
  return (
    <>
      <h3>Caja de hoy</h3>
      <div className="resumen-apartados">
        <Dato titulo="Vendido hoy" valor={MXN.format(total)} detalle={`${completadas} venta${completadas === 1 ? '' : 's'}${enLinea.length ? ` · ${MXN.format(totalLinea)} en línea` : ''}`} onClick={() => onIr('vender')} />
        <Dato titulo="Cajas abiertas" valor={`${abiertas} de ${CAJAS.length}`} detalle={cerradas ? `${cerradas} ya con corte` : 'Ninguna con corte todavía'} onClick={() => onIr('vender')} />
      </div>
    </>
  );
}

/** Pedidos pagados abiertos (solo esos: menos lecturas que toda la colección). */
function usePagadosAbiertos(): { porConfirmar: number; porEntregar: number } | null {
  const [v, setV] = useState<{ porConfirmar: number; porEntregar: number } | null>(null);
  useEffect(
    () =>
      onSnapshot(
        query(collection(db, 'pedidosPagados'), where('estado', 'in', ['por_confirmar', 'confirmado', 'en_bolsita', 'empaquetado', 'enviado'])),
        s => {
          const estados = s.docs.map(d => String(d.data().estado));
          setV({ porConfirmar: estados.filter(e => e === 'por_confirmar').length, porEntregar: estados.filter(e => e !== 'por_confirmar').length });
        },
        () => setV(null)
      ),
    []
  );
  return v;
}

function ResumenOperativo({ perfil, onIr }: { perfil: PerfilUsuario; onIr: Ir }) {
  const apartados = useApartados(db);
  const deseos = useListaDeseos(db);
  const ventanas = apartados.estado === 'listo' ? apartados.ventanas : [];
  const lista = deseos.estado === 'listo' ? deseos.deseos : [];
  const activos = lista.filter(d => d.estado === 'pendiente' || d.estado === 'en_seguimiento').length;
  const porConfirmar = useComprasPorConfirmar();
  const pagados = usePagadosAbiertos();
  return (
    <>
      <h3>Resumen operativo</h3>
      <div className="resumen-apartados">
        <Dato titulo="Pagos por confirmar" valor={pagados ? pagados.porConfirmar : '…'} detalle="Pedidos pagados en la página" onClick={() => onIr('apartados')} />
        <Dato titulo="Pagados por entregar" valor={pagados ? pagados.porEntregar : '…'} detalle="Bolsita, paquete o envío" onClick={() => onIr('apartados')} />
        <Dato titulo="Pendientes de depósito" valor={apartados.estado === 'listo' ? ventanas.filter(v => v.estado === 'pendiente_deposito').length : '…'} onClick={() => onIr('apartados')} />
        <Dato titulo="Pedidos vencidos" valor={apartados.estado === 'listo' ? ventanas.filter(v => v.estado === 'activa' && estaVencida(v)).length : '…'} detalle="Por gestionar" onClick={() => onIr('apartados')} />
        <Dato
          titulo={perfil.rol === 'admin' ? 'Deseos activos' : 'Lista de deseos'}
          valor={deseos.estado === 'listo' ? (perfil.rol === 'admin' ? activos : lista.length) : '…'}
          detalle={perfil.rol === 'admin' ? 'Pendientes o en seguimiento' : `${activos} por atender`}
          onClick={() => onIr('deseos')}
        />
        {puedeConfirmarCompras(perfil.rol) && (
          <Dato titulo="Compras por confirmar" valor={porConfirmar ?? '…'} detalle="Liquidadas en la página" onClick={() => onIr('compras')} />
        )}
      </div>
    </>
  );
}

function MisPendientes({ perfil, onIr }: { perfil: PerfilUsuario; onIr: Ir }) {
  const d = useActividadesStaff(db);
  if (d.estado !== 'listo') return null;
  const yo = empleadoDeCuenta(perfil, d.empleados);
  if (!yo) return null;
  const mias = misActividades(d.asignaciones, yo.id);
  const porConfirmar = mias.filter(a => estadoIndividual(a, yo.id) === 'anunciado').length;
  return (
    <div className="resumen-apartados">
      <Dato titulo="Mis actividades de la semana" valor={mias.length} detalle={porConfirmar ? `${porConfirmar} por confirmar ("Enterado")` : 'Todas confirmadas'} onClick={() => onIr('actividadesStaff')} />
    </div>
  );
}

function ResumenAdmin({ onIr }: { onIr: Ir }) {
  const catalogo = useCatalogo();
  const personas = usePersonas();
  const [solicitudes, setSolicitudes] = useState<number | null>(null);
  useEffect(
    () => onSnapshot(query(collection(db, 'solicitudesInscripcion'), where('estado', '==', 'pendiente')), s => setSolicitudes(s.size), () => setSolicitudes(null)),
    []
  );
  const ps = personas.estado === 'listo' ? personas.personas : [];
  // Comisiones del mes en curso aún sin marcar como pagadas (árbol de equipo).
  const arbol = useArbol();
  const mk = mesKey(new Date());
  const porPagar = arbol.estado === 'listo'
    ? lideres(arbol.miembros).filter(m => !m.commissionPaid?.[mk] && (comisionesDelMes(arbol.miembros, m.id, mk)?.total ?? 0) > 0.005).length
    : null;
  return (
    <>
      <h3>Toda la tienda</h3>
      <div className="resumen-apartados">
        <Dato titulo="Productos disponibles" valor={catalogo.estado === 'listo' ? catalogo.productos.filter(p => p.variantes.some(v => v.stock > 0)).length : '…'} onClick={() => onIr('catalogo')} />
        <Dato titulo="Emprendedoras y líderes activas" valor={personas.estado === 'listo' ? ps.filter(p => p.estado === 'activa').length : '…'} onClick={() => onIr('emprendedoras')} />
        <Dato titulo="Comisiones por pagar" valor={porPagar ?? '…'} detalle="Líderes de este mes (Plan MW)" onClick={() => onIr('planmw')} />
        <Dato titulo="Solicitudes de inscripción" valor={solicitudes ?? '…'} detalle="Pendientes de revisar" onClick={() => onIr('solicitudes')} />
      </div>
    </>
  );
}

function Recordatorios({ rol }: { rol: string }) {
  const { fecha, dias } = proximoPeriodoPago();
  const sabado = new Date().getDay() === 6;
  return (
    <>
      <h3>{rol === 'encargado' ? 'Nómina y recordatorios' : 'Próximo pago'}</h3>
      <div className="tarjeta-caja recordatorios">
        <p>
          <strong>Próximo periodo de pago: {fecha.toLocaleDateString('es-MX', { day: 'numeric', month: 'long' })}</strong>{' '}
          <span className="chip pendiente">{dias === 0 ? 'Es hoy' : `En ${dias} día${dias === 1 ? '' : 's'}`}</span>
        </p>
        {rol === 'encargado' && (
          <ul className="muted">
            <li>Recuerda procesar la nómina de la semana del {new Date(`${periodoKeyDe()}T00:00:00`).toLocaleDateString('es-MX', { day: 'numeric', month: 'long' })} antes del cierre del periodo.</li>
            {sabado && <li>Revisa y confirma los horarios del personal de esta semana.</li>}
          </ul>
        )}
      </div>
    </>
  );
}

function EventosSemana({ onIr }: { onIr: Ir }) {
  const eventos = useEventos(db);
  const lunes = periodoKeyDe();
  const fin = new Date(`${lunes}T00:00:00`);
  fin.setDate(fin.getDate() + 6);
  const domingo = fechaLocal(fin);
  const semana = eventos.estado === 'listo' ? eventos.eventos.filter(e => e.fecha >= lunes && e.fecha <= domingo).sort((a, b) => a.fecha.localeCompare(b.fecha)) : [];
  return (
    <>
      <h3>Eventos de esta semana</h3>
      {eventos.estado !== 'listo' ? (
        <p className="muted">Cargando…</p>
      ) : !semana.length ? (
        <p className="muted">No hay eventos programados esta semana.</p>
      ) : (
        <div className="eventos-semana">
          {semana.map(e => {
            const d = new Date(`${e.fecha}T00:00:00`);
            return (
              <button key={e.id} className="evento-semana" onClick={() => onIr('calendario')}>
                <span className="evento-dia">
                  <span className="small">{d.toLocaleDateString('es-MX', { month: 'short' })}</span>
                  <strong>{d.getDate()}</strong>
                  <span className="small">{d.toLocaleDateString('es-MX', { weekday: 'short' })}</span>
                </span>
                <span className="fila-principal">
                  <strong>{e.titulo}</strong>
                  <span className="muted small">{e.hora} · {e.lugarTexto}</span>
                </span>
              </button>
            );
          })}
        </div>
      )}
    </>
  );
}

function ActividadReciente({ onIr }: { onIr: Ir }) {
  const [registros, setRegistros] = useState<RegistroLeido[] | null>(null);
  useEffect(
    () =>
      onSnapshot(
        query(collection(db, 'auditoria'), orderBy('fecha', 'desc'), limit(6)),
        s => setRegistros(s.docs.map(d => normalizarRegistro(d.id, d.data()))),
        () => setRegistros([])
      ),
    []
  );
  return (
    <>
      <h3>Actividad reciente</h3>
      {!registros ? (
        <p className="muted">Cargando…</p>
      ) : !registros.length ? (
        <p className="muted">Todavía no hay acciones registradas.</p>
      ) : (
        <ul className="historial">
          {registros.map(r => (
            <li key={r.id}>
              <strong>{r.descripcion}</strong>
              <span className="muted small bloque">
                {r.usuarioNombre} · {ROLES_ACTIVIDAD[r.rol] ?? r.rol} · {MODULOS_ACTIVIDAD[r.modulo] ?? r.modulo} · {new Date(r.fecha).toLocaleString('es-MX', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}
              </span>
            </li>
          ))}
        </ul>
      )}
      <div className="acciones"><button className="btn" onClick={() => onIr('actividad')}>Ver toda la bitácora</button></div>
    </>
  );
}
