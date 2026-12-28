// Apartados: el MISMO panel que Staff, Encargado y Admin tienen en la
// página (portal/*/…-apartados.html), sobre las mismas ventanas en
// Firestore. Lo que se haga aquí se ve al instante en la página y al revés.
import { precioEtiquetaPieza } from '../apartados/precioEtiqueta';
import { BotonCamara } from '../escaner/EscanerQR';
import { sonar } from '../caja/sonidos';
import { AvisoFaltaTalla } from './AvisoFaltaTalla';
import type { TallaFaltante } from '../pagina/codigoTalla';
import { elegidaParaApartado, resolverCodigoApartado, TEXTO_NO_ENCONTRADO, TEXTO_SIN_EXISTENCIA, type CodigoEscaneado } from '../apartados/escanear';
import { ElegirRepetido } from './ElegirRepetido';
import { piezasParaGuardar, puedeAgregar, totalLista, type RenglonPieza } from '../apartados/listaPiezas';
import type { CoincidenciaCodigo } from '../pagina/producto';
import { CreditosApartados } from './CorreccionesApartados';
import { Miniatura } from './Miniatura';
import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { db } from '../firebase';
import { doc, onSnapshot } from '../datos/firestore';
import { COL_SALDOS } from '../venta/cambios';
import { equipoActual } from '../plataforma';
import type { PerfilUsuario } from '../sesion/perfil';
import { useCatalogo } from '../pagina/useCatalogo';
import { etiquetaVariante, precioMayoreo, stockTotal, type Producto } from '../pagina/producto';
import { buscarPersonas, nombreCompleto, usePersonas, type Persona } from '../pagina/persona';
import { leerMonto } from '../caja/turno';
import { ejecutarAccion, guardarSinActividad, useApartados } from '../apartados/acciones';
import { AccionesModal, MarcoModal, useEnvio } from './Modal';
import { CampoPieza } from './CajaExtras';
import {
  CATEGORIAS,
  abrirVentana,
  agregarExcedente,
  agregarPieza,
  depositoFaltante,
  fechasVentana,
  alternarBolsita,
  marcarSacadaDeBolsita,
  ocultarPiezaCancelada,
  pendienteDeSacarDeBolsita,
  piezaOcultaDeLaVista,
  alternarOculta,
  aplicarExcedente,
  avisoLiquidarEnCero,
  planExcedente,
  aprobarVip,
  avisosDeVencimiento,
  calcularLiquidar,
  cancelarCompleta,
  cancelarSinDeposito,
  confirmarDeposito,
  desapartar,
  estaVencida,
  liquidar,
  marcarRevisado,
  piezasActivas,
  quitarPieza,
  corregirMotivoQuitada,
  mensajeQuitarPieza,
  pareceEntregada,
  AVISO_ENTREGADA,
  MOTIVOS_QUITAR,
  descancelarPieza,
  type Reemplazo,
  referenciaUsada,
  regla,
  registrarPedidoComprobante,
  slugUsuarioId,
  type MetodoApartado,
  type Pieza,
  type Resultado,
  type Ventana
} from '../apartados/modelo';

const MXN = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' });
const dinero = (n: number) => MXN.format(n);
const normal = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
const fechaHora = (iso: string) =>
  new Date(iso).toLocaleString('es-MX', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' });
const plural = (n: number, s: string, p = s + 's') => (n === 1 ? s : p);

const MENSAJE_WHATSAPP_VENCIDO = 'Tu pedido venció. Por favor contáctanos para revisar las opciones disponibles.';

/** wa.me necesita la lada: a los teléfonos de 10 dígitos se les antepone 52 (igual que la página). */
export function numeroWhatsapp(telefono: string): string {
  const d = String(telefono || '').replace(/\D/g, '');
  if (d.length === 10) return '52' + d;
  return d.length > 10 ? d : '';
}

export function mensajeComprobanteDeposito(v: Ventana): string {
  const nombre = String(v.usuarioNombre || '').trim().split(/\s+/)[0];
  return `¡Hola${nombre ? `, ${nombre}` : ''}! Vimos que seleccionaste piezas en la página, pero todavía no recibimos tu comprobante de depósito. Te recordamos que, para asegurar tus piezas, es necesario un depósito mínimo de $${depositoFaltante(v)}. Cuando lo tengas, envíanos tu comprobante por aquí. ¡Quedamos al pendiente!`;
}

const ESTADO_VENTANA: Record<string, { texto: string; clase: string }> = {
  pendiente_deposito: { texto: 'Pendiente de depósito', clase: 'pendiente' },
  pendiente_aprobacion: { texto: 'Pendiente de aprobación VIP', clase: 'pendiente' },
  activa: { texto: 'Activa', clase: 'ok' },
  vencida: { texto: 'Vencida', clase: 'agotado' },
  cerrada: { texto: 'Cerrada', clase: 'neutro' }
};
const ESTADO_PIEZA: Record<string, { texto: string; clase: string }> = {
  activa: { texto: 'Activa', clase: 'ok' },
  liquidada: { texto: 'Liquidada', clase: 'ok' },
  cancelada: { texto: 'Cancelada', clase: 'neutro' }
};
const RESOLUCION: Record<string, string> = {
  aplicado: 'Depósito aplicado a la compra',
  credito: 'Depósito guardado como crédito',
  perdido: 'Depósito perdido por vencimiento',
  no_aplica: 'Sin depósito que resolver',
  sin_deposito: 'Cancelada: no depositó'
};

function descripcionDeposito(v: Ventana): string {
  const r = regla(v.categoria);
  const conRef = (t: string) => (v.referenciaDeposito ? `${t} · Ref: ${v.referenciaDeposito}` : t);
  if (!r.requiereDeposito) return v.estado === 'pendiente_aprobacion' ? 'Esperando aprobación VIP' : 'Categoría VIP';
  if (v.estado === 'pendiente_deposito') return 'Esperando depósito';
  if (v.estado === 'vencida' || v.estado === 'cerrada') return conRef('Ventana finalizada');
  const base = v.metodoDeposito === 'credito_anterior' ? 'Crédito reutilizado' : conRef('Depósito confirmado');
  return Number(v.depositoExcedente) > 0 ? `${base} · Piso $${v.depositoPiso} + excedente $${v.depositoExcedente}` : base;
}

function descripcionPiezaApartadoPanel(producto: Producto | undefined): string {
  return String(producto?.descripcion || '').trim();
}

function textoVencimiento(v: Ventana): string {
  if (!v.fechaVencimiento) return 'Sin vencimiento';
  const f = new Date(v.fechaVencimiento).toLocaleDateString('es-MX', { day: 'numeric', month: 'short' });
  return v.estado === 'vencida' || estaVencida(v) ? `Venció el ${f}` : f;
}

type Filtro = 'todos' | 'pendiente_deposito' | 'activa' | 'vencida' | 'cerrada' | 'ocultas';
const FILTROS: { id: Filtro; nombre: string }[] = [
  { id: 'todos', nombre: 'Todos los estados' },
  { id: 'pendiente_deposito', nombre: 'Pendiente de depósito' },
  { id: 'activa', nombre: 'Activa' },
  { id: 'vencida', nombre: 'Vencida' },
  { id: 'cerrada', nombre: 'Cerrada' },
  { id: 'ocultas', nombre: 'Quitadas de la vista' }
];

/** Mismo filtro que obtenerVentanasFiltradas() de la página. */
export function filtrarVentanas(ventanas: Ventana[], filtro: Filtro, busqueda: string): Ventana[] {
  const t = normal(busqueda);
  return ventanas
    .filter(v => {
      if (filtro === 'ocultas') {
        if (!v.ocultaEnPanel) return false;
      } else {
        if (v.ocultaEnPanel) return false;
        if (v.estado === 'cerrada' && v.resolucionDeposito !== 'credito') return false;
      }
      // "Vencida" = activas que ya pasaron su fecha y siguen pendientes de
      // gestionar (vencer es solo un aviso: sigue activa hasta liquidarla o desapartarla).
      const coincideEstado =
        filtro === 'todos' || filtro === 'ocultas' || (filtro === 'vencida' ? v.estado === 'activa' && estaVencida(v) : v.estado === filtro);
      const texto = normal([v.usuarioNombre, ...v.apartados.map(p => p.producto)].join(' '));
      return coincideEstado && (!t || texto.includes(t));
    })
    .sort((a, b) => b.fechaInicio.localeCompare(a.fechaInicio));
}

// ------------------------------------------------------------ modales

/** Confirmación de "Descancelar" (también la usa ¿Dónde está la pieza? del Catálogo). */
export function confirmacionDescancelar(v: Ventana, p: Pieza): Confirmacion {
  return {
    titulo: 'Descancelar pieza',
    mensaje: `"${p.producto}" vuelve al apartado de ${v.usuarioNombre} y se descuenta una pieza de la existencia del catálogo (si acaba de llegar, primero súmala en el catálogo).${
      v.estado === 'cerrada' ? ' El apartado estaba cerrado: se reabre y, si su depósito quedó como crédito, vuelve a ser su depósito.' : ''
    } Le llegará un aviso.`,
    textoBoton: 'Sí, descancelar',
    ventanaId: v.id,
    descontar: p.productoId && p.varianteId ? { productoId: p.productoId, varianteId: p.varianteId } : undefined,
    sinExistencia: `No hay existencia de ${p.producto}${p.variante ? ` (${p.variante})` : ''} en el catálogo. Primero suma en el catálogo la pieza que llegó.`,
    accion: (a, u, creditoDe) => descancelarPieza(a, p.id, u, creditoDe(a.usuarioId)),
    productoOriginal: p.productoId || undefined,
    reemplazar: (a, u, creditoDe, r) => descancelarPieza(a, p.id, u, creditoDe(a.usuarioId), new Date(), r),
    exito: `"${p.producto}" volvió al apartado de ${v.usuarioNombre} y se le avisó.`
  };
}

export interface Confirmacion {
  titulo: string;
  mensaje: ReactNode;
  textoBoton: string;
  peligrosa?: boolean;
  ventanaId: string;
  accion: (v: Ventana, usuario: string, creditoDe: (usuarioId: string) => number) => Resultado;
  /** Pieza cuya existencia se descuenta al confirmar (descancelar). */
  descontar?: { productoId: string; varianteId: string };
  sinExistencia?: string;
  /** Producto de la pieza: si ya no existe en el catálogo, se pide escanear el nuevo y se usa `reemplazar`. */
  productoOriginal?: string;
  reemplazar?: (v: Ventana, usuario: string, creditoDe: (usuarioId: string) => number, r: Reemplazo) => Resultado;
  exito: string;
}

type Modal =
  | { tipo: 'nueva' }
  | { tipo: 'deposito'; v: Ventana }
  | { tipo: 'liquidar'; v: Ventana }
  | { tipo: 'mandar'; v: Ventana }
  | { tipo: 'quitar'; v: Ventana; pieza: Pieza }
  | { tipo: 'corregirMotivo'; v: Ventana; pieza: Pieza }
  | { tipo: 'comprobante'; v: Ventana }
  | { tipo: 'vencida'; v: Ventana }
  | { tipo: 'fechas'; v: Ventana }
  | { tipo: 'excedente'; v: Ventana }
  | { tipo: 'aplicarExcedente'; v: Ventana }
  | { tipo: 'confirmar'; c: Confirmacion };

export type Correr = (
  op: Parameters<typeof ejecutarAccion>[1],
  exito: string
) => Promise<string | null>;

export function Apartados({ perfil, pestanas }: { perfil: PerfilUsuario; pestanas?: ReactNode }) {
  const datos = useApartados(db);
  const catalogo = useCatalogo();
  const personas = usePersonas();
  const [filtro, setFiltro] = useState<Filtro>('todos');
  const [busqueda, setBusqueda] = useState('');
  const [abiertas, setAbiertas] = useState<Set<string>>(new Set());
  const [modal, setModal] = useState<Modal | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const yaRevisadas = useRef(new Set<string>());

  const ventanas = datos.estado === 'listo' ? datos.ventanas : [];
  const creditos = datos.estado === 'listo' ? datos.creditos : {};
  const productos = catalogo.estado === 'listo' ? catalogo.productos : [];
  const filtradas = useMemo(() => filtrarVentanas(ventanas, filtro, busqueda), [ventanas, filtro, busqueda]);

  // Avisos de vencimiento (a Admin cuando ya venció; a la clienta 1 día
  // y 2 horas antes). Antes solo los mandaba Admin y solo cuando cambiaba
  // algo; ahora cualquiera que tenga Apartados abierto, revisando cada 5
  // minutos. Cada aviso una sola vez: la bandera queda en la ventana
  // (en una transacción) y el aviso lleva un id fijo, así que aunque lo
  // revisen varias cajas o la página a la vez, no se duplica.
  const [pulso, setPulso] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setPulso(x => x + 1), 5 * 60000);
    return () => clearInterval(t);
  }, []);
  useEffect(() => {
    if (datos.estado !== 'listo') return;
    for (const v of datos.ventanas) {
      const clave = `${v.id}|${!!v.avisoVencimientoEnviado}|${!!v.avisoVencimiento1DiaEnviado}|${!!v.avisoVencimiento2HorasEnviado}`;
      if (yaRevisadas.current.has(clave) || !avisosDeVencimiento(v)) continue;
      yaRevisadas.current.add(clave);
      void guardarSinActividad(db, v.id, actual => avisosDeVencimiento(actual)).catch(() => yaRevisadas.current.delete(clave));
    }
  }, [datos, pulso]);

  useEffect(() => {
    if (!aviso) return;
    const t = setTimeout(() => setAviso(null), 5000);
    return () => clearTimeout(t);
  }, [aviso]);

  const correr: Correr = async (op, exito) => {
    const r = await ejecutarAccion(db, op, perfil, equipoActual());
    if (!r.ok) return r.error;
    setModal(null);
    setAviso(exito);
    return null;
  };

  function alternarFila(v: Ventana) {
    const s = new Set(abiertas);
    if (s.has(v.id)) s.delete(v.id);
    else {
      s.add(v.id);
      // Al abrir la fila se da por revisado el cambio que hizo la clienta.
      if (v.cambioClienteSinRevisar) void guardarSinActividad(db, v.id, actual => {
        const n = marcarRevisado(actual);
        return n ? { ventana: n } : null;
      }).catch(() => undefined);
    }
    setAbiertas(s);
  }

  function confirmar(c: Confirmacion) {
    setModal({ tipo: 'confirmar', c });
  }

  const resumen = {
    activas: ventanas.filter(v => v.estado === 'activa').length,
    piezas: ventanas.reduce((t, v) => t + piezasActivas(v).length, 0),
    vencidas: ventanas.filter(v => v.estado === 'activa' && estaVencida(v)).length,
    pendientes: ventanas.filter(v => v.estado === 'pendiente_deposito').length
  };

  return (
    <section className="apartados">
      <div className="encabezado-seccion con-accion">
        <div>
          <h1>Pedidos</h1>
          <p className="muted">Las mismas ventanas de apartado que en la página.</p>
        </div>
        <button className="btn primario" onClick={() => setModal({ tipo: 'nueva' })} disabled={datos.estado !== 'listo'}>
          + Nueva ventana de apartado
        </button>
      </div>
      {pestanas}

      {aviso && <p className="aviso-ok" role="status">{aviso}</p>}

      {datos.estado === 'cargando' && <p className="muted">Cargando apartados…</p>}
      {datos.estado === 'error' && <p className="error" role="alert">{datos.mensaje}</p>}

      {datos.estado === 'listo' && (
        <>
          <div className="resumen-apartados">
            <div className="dato"><span>Ventanas activas</span><strong>{resumen.activas}</strong></div>
            <div className="dato"><span>Piezas activas</span><strong>{resumen.piezas}</strong></div>
            <div className="dato"><span>Ventanas vencidas</span><strong>{resumen.vencidas}</strong></div>
            <div className="dato"><span>Pendientes de depósito</span><strong>{resumen.pendientes}</strong></div>
          </div>

          {/* Pidieron usar su saldo a favor (no mandan comprobante): el equipo lo confirma aquí. */}
          {(() => {
            const conSaldo = ventanas.filter(v => (v.estado === 'pendiente_deposito' || v.estado === 'activa') && solicitudSaldo(v));
            if (!conSaldo.length) return null;
            return (
              <div className="aviso-pendiente pidieron-saldo" role="status">
                <strong>💳 Pidieron usar su saldo a favor ({conSaldo.length})</strong>
                <p className="small muted">No mandan comprobante: revisa y confirma aquí. Se descuenta de su saldo al confirmar.</p>
                <ul className="lista-garantia">
                  {conSaldo.map(v => {
                    const s = solicitudSaldo(v)!;
                    return (
                      <li key={v.id}>
                        <span><strong>{v.usuarioNombre}</strong> · {dinero(s.monto)} para {s.para === 'deposito' ? 'el depósito' : 'liquidar sus piezas'}</span>
                        <button className="btn primario mini" onClick={() => setModal(s.para === 'deposito' && v.estado === 'pendiente_deposito' ? { tipo: 'deposito', v } : { tipo: 'liquidar', v })}>
                          Confirmar con su saldo
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </div>
            );
          })()}

          <div className="filtros">
            <input type="search" placeholder="Buscar por nombre o pieza…" value={busqueda} onChange={e => setBusqueda(e.target.value)} aria-label="Buscar apartado" />
            <select value={filtro} onChange={e => setFiltro(e.target.value as Filtro)} aria-label="Filtrar por estado">
              {FILTROS.map(f => <option key={f.id} value={f.id}>{f.nombre}</option>)}
            </select>
          </div>
          <p className="muted small">{filtradas.length} {plural(filtradas.length, 'ventana')} de apartado</p>

          {!filtradas.length ? (
            <p className="muted vacio">No se encontraron ventanas de apartado. Prueba con otro filtro o búsqueda.</p>
          ) : (
            <ul className="ventanas">
              {filtradas.map(v => (
                <FilaVentana
                  key={v.id}
                  v={v}
                  abierta={abiertas.has(v.id)}
                  productos={productos}
                  onAlternar={() => alternarFila(v)}
                  onModal={setModal}
                  onConfirmar={confirmar}
                  esAdmin={perfil.rol === 'admin'}
                />
              ))}
            </ul>
          )}
        </>
      )}

      {perfil.rol === 'admin' && <CreditosApartados creditos={creditos} ventanas={ventanas} perfil={perfil} onAviso={setAviso} />}

      {modal?.tipo === 'nueva' && (
        <NuevaVentana
          ventanas={ventanas}
          creditos={creditos}
          productos={productos}
          personas={personas.estado === 'listo' ? personas.personas : []}
          perfil={perfil}
          correr={correr}
          onCerrar={() => setModal(null)}
        />
      )}
      {modal?.tipo === 'deposito' && <ConfirmarDeposito v={modal.v} ventanas={ventanas} perfil={perfil} correr={correr} onCerrar={() => setModal(null)} />}
      {modal?.tipo === 'liquidar' && <Liquidar v={modal.v} ventanas={ventanas} perfil={perfil} correr={correr} onCerrar={() => setModal(null)} />}
      {modal?.tipo === 'mandar' && <MandarACaja v={modal.v} perfil={perfil} correr={correr} onCerrar={() => setModal(null)} />}
      {modal?.tipo === 'quitar' && <QuitarPieza v={modal.v} pieza={modal.pieza} perfil={perfil} correr={correr} onCerrar={() => setModal(null)} />}
      {modal?.tipo === 'corregirMotivo' && <QuitarPieza v={modal.v} pieza={modal.pieza} perfil={perfil} correr={correr} onCerrar={() => setModal(null)} corregir />}
      {modal?.tipo === 'comprobante' && <PedirComprobante v={modal.v} perfil={perfil} correr={correr} onCerrar={() => setModal(null)} />}
      {modal?.tipo === 'vencida' && <ContactoVencida v={modal.v} onCerrar={() => setModal(null)} />}
      {modal?.tipo === 'fechas' && <FechasApartado v={ventanas.find(x => x.id === modal.v.id) ?? modal.v} onCerrar={() => setModal(null)} />}
      {modal?.tipo === 'aplicarExcedente' && <AplicarExcedente v={modal.v} perfil={perfil} correr={correr} onCerrar={() => setModal(null)} />}
      {modal?.tipo === 'excedente' && <AgregarExcedente v={modal.v} ventanas={ventanas} perfil={perfil} correr={correr} onCerrar={() => setModal(null)} />}
      {modal?.tipo === 'confirmar' && <Confirmar c={modal.c} perfil={perfil} correr={correr} onCerrar={() => setModal(null)} />}
    </section>
  );
}

// ------------------------------------------------------------ fila

function FilaVentana({
  v,
  abierta,
  productos,
  onAlternar,
  onModal,
  onConfirmar,
  esAdmin = false
}: {
  v: Ventana;
  abierta: boolean;
  productos: Producto[];
  onAlternar: () => void;
  onModal: (m: Modal) => void;
  onConfirmar: (c: Confirmacion) => void;
  /** "Corregir motivo" de piezas quitadas: solo Administración. */
  esAdmin?: boolean;
}) {
  const estado = ESTADO_VENTANA[v.estado] ?? { texto: v.estado, clase: 'neutro' };
  const cat = regla(v.categoria);
  const activas = piezasActivas(v);
  const sinBolsita = activas.filter(p => !p.enBolsita).length;
  const vencida = v.estado === 'activa' && estaVencida(v);
  const n = activas.length;

  const acciones: ReactNode[] = [];
  if (v.estado === 'pendiente_deposito') {
    acciones.push(
      <button key="dep" className="btn primario mini" onClick={() => onModal({ tipo: 'deposito', v })}>Confirmar depósito</button>,
      <button key="wa" className="btn mini" onClick={() => onModal({ tipo: 'comprobante', v })}>Pedir comprobante por WhatsApp</button>,
      <button
        key="nodep"
        className="btn peligro mini"
        onClick={() =>
          onConfirmar({
            titulo: 'No depositó',
            mensaje: `Se cancelará el apartado de ${v.usuarioNombre} porque no se recibió su depósito. ${n === 1 ? 'Su pieza regresa' : `Sus ${n} piezas regresan`} al inventario y se le avisa en la página.`,
            textoBoton: 'Cancelar apartado',
            peligrosa: true,
            ventanaId: v.id,
            accion: (a, u) => cancelarSinDeposito(a, u),
            exito: 'Apartado cancelado: las piezas regresaron al inventario.'
          })
        }
      >
        No depositó
      </button>
    );
  }
  if (v.estado === 'pendiente_aprobacion') {
    acciones.push(
      <button
        key="vip"
        className="btn primario mini"
        onClick={() =>
          onConfirmar({
            titulo: 'Aprobar apartado VIP',
            mensaje: `Estás a punto de aprobar el apartado VIP de "${v.usuarioNombre}".`,
            textoBoton: 'Aprobar',
            ventanaId: v.id,
            accion: (a, u) => aprobarVip(a, u),
            exito: 'Apartado VIP aprobado.'
          })
        }
      >
        Aprobar apartado VIP
      </button>
    );
  }
  if (v.estado === 'activa') {
    if (n) {
      acciones.push(
        ...(v.porCobrarEnCaja ? [<span key="encaja" className="chip estado-aviso">En caja por cobrar ({v.porCobrarEnCaja.piezas.length} {plural(v.porCobrarEnCaja.piezas.length, 'pieza')})</span>] : []),
        <button key="caja" className="btn primario mini" onClick={() => onModal({ tipo: 'mandar', v })}>
          {v.porCobrarEnCaja ? 'Cambiar lo mandado a caja' : 'Mandar a caja'}
        </button>,
        <button key="liq" className="btn mini" onClick={() => onModal({ tipo: 'liquidar', v })}>
          {v.fechaDeclaracionPago ? 'Ya pagó todo' : 'Liquidar (transferencia o saldo)'}
        </button>,
        <button
          key="can"
          className="btn peligro mini"
          onClick={() =>
            onConfirmar({
              titulo: 'Cancelar apartado',
              mensaje: `Se cancelará el apartado completo de ${v.usuarioNombre} (${n} ${plural(n, 'pieza')}). ${n === 1 ? 'La pieza regresa a la existencia (+1)' : `Las ${n} piezas regresan a la existencia (+1 cada una)`}${v.depositoApartadoDisponible > 0 ? ` y el depósito de ${dinero(v.depositoApartadoDisponible)} se guarda como crédito` : ''}.`,
              textoBoton: 'Cancelar apartado',
              peligrosa: true,
              ventanaId: v.id,
              accion: (a, u) => cancelarCompleta(a, u),
              exito: 'Apartado cancelado.'
            })
          }
        >
          Cancelar apartado
        </button>
      );
      if (Number(v.depositoExcedente) > 0 && activas.some(p => p.saldo > 0)) {
        acciones.push(
          <button
            key="exc"
            className="btn mini"
            onClick={() => onModal({ tipo: 'aplicarExcedente', v })}
          >
            Aplicar excedente ({dinero(v.depositoExcedente)})
          </button>
        );
      }
    }
    if (cat.requiereDeposito) {
      acciones.push(
        <button key="agrexc" className="btn mini" onClick={() => onModal({ tipo: 'excedente', v })}>
          + Agregar excedente
        </button>
      );
    }
    if (vencida) {
      acciones.push(
        <button key="wav" className="btn mini" onClick={() => onModal({ tipo: 'vencida', v })}>Contactar por WhatsApp</button>,
        <button
          key="des"
          className="btn peligro mini"
          onClick={() =>
            onConfirmar({
              titulo: 'Desapartar',
              mensaje: `El apartado de ${v.usuarioNombre} venció. Las piezas regresan al inventario${v.depositoApartadoDisponible > 0 ? ` y el depósito de ${dinero(v.depositoApartadoDisponible)} se pierde` : ''}.`,
              textoBoton: 'Desapartar',
              peligrosa: true,
              ventanaId: v.id,
              accion: (a, u) => desapartar(a, u),
              exito: 'Apartado desapartado: las piezas regresaron al inventario.'
            })
          }
        >
          Desapartar
        </button>
      );
    }
  }
  if (v.estado === 'cerrada' || v.estado === 'vencida') {
    const ocultar = !v.ocultaEnPanel;
    acciones.push(
      <button
        key="vista"
        className="btn mini"
        onClick={() =>
          onConfirmar({
            titulo: ocultar ? 'Quitar de la vista' : 'Volver a mostrar',
            mensaje: ocultar
              ? `La ventana de ${v.usuarioNombre} dejará de aparecer en la lista. No se borra nada: podrás consultarla en el filtro "Quitadas de la vista".`
              : `La ventana de ${v.usuarioNombre} volverá a aparecer en la lista.`,
            textoBoton: ocultar ? 'Quitar de la vista' : 'Volver a mostrar',
            ventanaId: v.id,
            accion: (a, u) => alternarOculta(a, ocultar, u),
            exito: ocultar ? 'Ventana quitada de la vista. Puedes verla en el filtro "Quitadas de la vista".' : 'La ventana volvió a la vista.'
          })
        }
      >
        {ocultar ? 'Quitar de la vista' : 'Volver a mostrar'}
      </button>
    );
  }

  return (
    <li className="ventana">
      <div className="ventana-cabeza">
        <button className="ventana-quien" onClick={onAlternar} aria-expanded={abierta}>
          <strong>{v.usuarioNombre}</strong>
          <span className="muted small">{v.telefono}</span>
          <span className="enlace small">{abierta ? '▾' : '▸'} Ver piezas ({v.apartados.length})</span>
          {n > 0 &&
            (sinBolsita ? (
              <span className="small alerta-texto">{sinBolsita} de {n} sin guardar en bolsita</span>
            ) : (
              <span className="small ok-texto">✓ Todas en bolsita</span>
            ))}
          {v.cambioClienteSinRevisar && <span className="small marca-revisar">⚠ {v.cambioClienteSinRevisar.texto} — sin revisar</span>}
          {solicitudSaldo(v) && <span className="small marca-revisar">💳 Pidió usar {dinero(solicitudSaldo(v)!.monto)} de su saldo a favor ({solicitudSaldo(v)!.para === 'deposito' ? 'depósito' : 'liquidar'}) — elige "Saldo a favor" como método</span>}
        </button>
        <div className="ventana-datos">
          <span className="chip neutro">{cat.etiqueta}</span>
          <div>
            <strong>{cat.requiereDeposito ? dinero(v.depositoApartadoDisponible) : 'No requiere'}</strong>
            <span className="muted small bloque">{descripcionDeposito(v)}</span>
          </div>
          <div>
            <span className={`chip ${estado.clase}`}>{estado.texto}</span>
            {v.resolucionDeposito && <span className="muted small bloque">{RESOLUCION[v.resolucionDeposito] ?? ''}</span>}
            {vencida && <span className="small bloque peligro-texto">Vencida — pendiente de gestionar</span>}
          </div>
          <button type="button" className="boton-fechas small" onClick={() => onModal({ tipo: 'fechas', v })} title="Ver las fechas del apartado">
            {textoVencimiento(v)}
            <span className="enlace bloque">Ver fechas</span>
          </button>
        </div>
        {acciones.length > 0 && <div className="ventana-acciones">{acciones}</div>}
      </div>

      {abierta && (
        <div className="ventana-detalle">
          <h3>Piezas del apartado</h3>
          {!v.apartados.some(p => !piezaOcultaDeLaVista(p)) && <p className="muted small">Sin piezas</p>}
          {v.apartados.filter(p => !piezaOcultaDeLaVista(p)).map(p => {
            const producto = productos.find(x => x.id === p.productoId);
            const descripcion = descripcionPiezaApartadoPanel(producto);
            const ep = ESTADO_PIEZA[p.estado] ?? { texto: p.estado, clase: 'neutro' };
            return (
              <div key={p.id} className="pieza">
                {p.estado === 'cancelada' && !pendienteDeSacarDeBolsita(p) && (
                  <button
                    type="button"
                    className="pieza-quitar-vista"
                    aria-label={`Quitar de la vista ${p.producto}`}
                    title="Quitar de la vista esta pieza cancelada"
                    onClick={() =>
                      onConfirmar({
                        titulo: 'Quitar de la vista',
                        mensaje: `¿Quitar de la vista "${p.producto}" (cancelada) del apartado de ${v.usuarioNombre}? Ya no aparecerá en BRILLO ni en la página para nadie; queda en el historial del apartado.`,
                        textoBoton: 'Sí, quitar de la vista',
                        ventanaId: v.id,
                        accion: (a, u) => ocultarPiezaCancelada(a, p.id, u),
                        exito: 'Pieza quitada de la vista.'
                      })
                    }
                  >
                    ×
                  </button>
                )}
                <Miniatura producto={producto} />
                <div className="pieza-texto">
                  <strong>{p.producto}</strong>
                  {descripcion && <span className="muted small">{descripcion}</span>}
                  <span className="muted small">{[p.colorOro, p.variante].filter(Boolean).join(' · ')} · {dinero(precioEtiquetaPieza(p, producto))} etiqueta{p.estado === 'activa' && p.saldo !== p.total ? ` · debe ${dinero(p.saldo)}` : ''}</span>
                  <div className="pieza-acciones">
                    <span className={`chip ${ep.clase}`}>{ep.texto}</span>
                    {p.estado === 'activa' ? (
                      <>
                        <button
                          className={p.enBolsita ? 'btn primario mini' : 'btn mini'}
                          onClick={() =>
                            onConfirmar({
                              titulo: p.enBolsita ? 'Quitar marca de bolsita' : 'Guardar en bolsita',
                              mensaje: p.enBolsita
                                ? `"${p.producto}" de ${v.usuarioNombre} dejará de aparecer como guardada en su bolsita.`
                                : `¿Confirmas que "${p.producto}" de ${v.usuarioNombre} ya está guardada en su bolsita física en el local?`,
                              textoBoton: p.enBolsita ? 'Quitar marca' : 'Sí, ya está guardada',
                              ventanaId: v.id,
                              accion: (a, u) => alternarBolsita(a, p.id, u),
                              exito: p.enBolsita ? 'Se quitó la marca de bolsita.' : 'Pieza marcada como guardada en bolsita.'
                            })
                          }
                        >
                          {p.enBolsita ? '✓ En bolsita' : 'Guardar en bolsita'}
                        </button>
                        <button className="btn peligro mini" onClick={() => onModal({ tipo: 'quitar', v, pieza: p })}>× Quitar pieza</button>
                      </>
                    ) : pendienteDeSacarDeBolsita(p) ? (
                      <button
                        className="btn primario mini"
                        onClick={() =>
                          onConfirmar({
                            titulo: 'Sacar de la bolsita',
                            mensaje: `¿Confirmas que "${p.producto}" de ${v.usuarioNombre} ya se sacó de su bolsita física?`,
                            textoBoton: 'Sí, ya se sacó',
                            ventanaId: v.id,
                            accion: (a, u) => marcarSacadaDeBolsita(a, p.id, u),
                            exito: 'Pieza sacada de la bolsita.'
                          })
                        }
                      >
                        Confirmar que se sacó de la bolsita
                      </button>
                    ) : p.sacadaDeBolsita ? (
                      <span className="chip ok">✓ Sacada de la bolsita</span>
                    ) : (
                      p.enBolsita && <span className="chip ok">✓ Estuvo en bolsita</span>
                    )}
                  </div>
                  {p.enBolsita && <span className="muted small bloque">En bolsita desde {fechaHora(p.enBolsita.fecha)} · {p.enBolsita.usuario}</span>}
                  {pendienteDeSacarDeBolsita(p) && <span className="small bloque peligro-texto">Se canceló y sigue en su bolsita: sácala y confirma aquí.</span>}
                  {p.sacadaDeBolsita && <span className="muted small bloque">Sacada de la bolsita {fechaHora(p.sacadaDeBolsita.fecha)} · {p.sacadaDeBolsita.usuario}</span>}
                  {p.retiro && <span className="small bloque peligro-texto">Quitada del apartado: {p.retiro.motivo} · {p.retiro.usuario} · {fechaHora(p.retiro.fecha)}{p.retiro.sinAviso ? ' · no se avisó a la clienta' : ''}</span>}
                  {p.retiro?.corregido && <span className="muted small bloque">Motivo corregido por {p.retiro.corregido.usuario} · {fechaHora(p.retiro.corregido.fecha)} (antes: {p.retiro.motivoOriginal})</span>}
                  {p.retiro && p.estado === 'cancelada' && esAdmin && (
                    <button className="btn mini" onClick={() => onModal({ tipo: 'corregirMotivo', v, pieza: p })}>Corregir motivo</button>
                  )}
                  {p.retiro && p.estado === 'cancelada' && v.estado !== 'vencida' && (
                    <button className="btn mini descancelar" onClick={() => onConfirmar(confirmacionDescancelar(v, p))}>↺ Descancelar (llegó de nuevo)</button>
                  )}
                  {typeof p.descancelada === 'object' && p.descancelada && (
                    <span className="muted small bloque">Descancelada {fechaHora((p.descancelada as { fecha: string }).fecha)} · {(p.descancelada as { usuario: string }).usuario}</span>
                  )}
                </div>
              </div>
            );
          })}
          <h3>Historial de la ventana</h3>
          {!v.auditoria.length && <p className="muted small">Sin movimientos registrados.</p>}
          <ul className="historial">
            {v.auditoria.slice().reverse().map((a, i) => (
              <li key={i}>
                <strong>{a.texto}</strong>
                <span className="muted small bloque">{a.usuario} · {fechaHora(a.fecha)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </li>
  );
}

// ------------------------------------------------------------ confirmación genérica

export function Confirmar({ c, perfil, correr, onCerrar }: { c: Confirmacion; perfil: PerfilUsuario; correr: Correr; onCerrar: () => void }) {
  const { enviando, error, enviar } = useEnvio();
  const catalogo = useCatalogo();
  const [nueva, setNueva] = useState<{ producto: Producto; varianteId: string } | null>(null);
  // La pieza era de un producto que se eliminó del catálogo: se liga al que se escanee.
  const falta = !!(c.reemplazar && c.productoOriginal && catalogo.estado === 'listo' && !catalogo.productos.some(x => x.id === c.productoOriginal));
  const reemplazo: Reemplazo | null = nueva ? {
    productoId: nueva.producto.id,
    varianteId: nueva.varianteId,
    producto: nueva.producto.nombre,
    variante: etiquetaVariante(nueva.producto.variantes.find(x => x.id === nueva.varianteId) ?? { color: '', talla: '' }),
    codigo: nueva.producto.codigo
  } : null;
  const ejecutar = () => enviar(() => correr(
    falta && reemplazo
      ? { ventanaId: c.ventanaId, descontar: { productoId: reemplazo.productoId, varianteId: reemplazo.varianteId }, sinExistencia: `No hay existencia de ${reemplazo.producto}. Primero súmala en el catálogo.`, accion: (a, creditoDe) => (a ? c.reemplazar!(a, perfil.nombre, creditoDe, reemplazo) : { ok: false, error: 'Ese apartado ya no existe.' }) }
      : { ventanaId: c.ventanaId, descontar: c.descontar, sinExistencia: c.sinExistencia, accion: (a, creditoDe) => (a ? c.accion(a, perfil.nombre, creditoDe) : { ok: false, error: 'Ese apartado ya no existe.' }) },
    c.exito
  ));
  return (
    <MarcoModal titulo={c.titulo} onCerrar={onCerrar} enviando={enviando}>
      {falta ? (
        <>
          <p className="aviso-pendiente">El producto de esta pieza <strong>se eliminó del catálogo</strong>. Escanea o busca la pieza que la reemplaza (por ejemplo, la que se dio de alta otra vez): la pieza del apartado queda ligada a ella, con el mismo precio.</p>
          {nueva ? (
            <p className="small">Se liga a: <strong>{reemplazo!.producto}</strong>{reemplazo!.variante && reemplazo!.variante !== 'Única' ? ` · ${reemplazo!.variante}` : ''} <span className="muted">({reemplazo!.codigo})</span> <button className="btn mini" onClick={() => setNueva(null)} disabled={enviando}>Cambiar</button></p>
          ) : (
            <CampoPieza etiqueta="Pieza que la reemplaza" productos={catalogo.estado === 'listo' ? catalogo.productos : []} soloConExistencias onPieza={(producto, varianteId) => setNueva({ producto, varianteId })} autoFocus />
          )}
        </>
      ) : <p>{c.mensaje}</p>}
      {error && <p className="error" role="alert">{error}</p>}
      <AccionesModal>
        <button className="btn" onClick={onCerrar} disabled={enviando}>Volver</button>
        <button
          className={c.peligrosa ? 'btn peligro-lleno' : 'btn primario'}
          disabled={enviando || (falta && !reemplazo)}
          autoFocus={!falta}
          onClick={() => void ejecutar()}
        >
          {enviando ? 'Guardando…' : c.textoBoton}
        </button>
      </AccionesModal>
    </MarcoModal>
  );
}

// ------------------------------------------------------------ nueva ventana

function NuevaVentana({
  ventanas,
  creditos,
  productos,
  personas,
  perfil,
  correr,
  onCerrar
}: {
  ventanas: Ventana[];
  creditos: Record<string, number>;
  productos: Producto[];
  personas: Persona[];
  perfil: PerfilUsuario;
  correr: Correr;
  onCerrar: () => void;
}) {
  const [nombre, setNombre] = useState('');
  const [persona, setPersona] = useState<Persona | null>(null);
  const [telefono, setTelefono] = useState('');
  const [categoria, setCategoria] = useState('normal');
  const [qProducto, setQProducto] = useState('');
  const [productoId, setProductoId] = useState('');
  const [varianteId, setVarianteId] = useState('');
  const [precio, setPrecio] = useState('');
  // Piezas de la ventana (varias, de varios modelos; la misma variante varias veces si hay existencia).
  const [lista, setLista] = useState<RenglonPieza[]>([]);
  const [avisoLista, setAvisoLista] = useState<string | null>(null);
  const [avisoCodigo, setAvisoCodigo] = useState<string | null>(null);
  const [faltaTalla, setFaltaTalla] = useState<TallaFaltante<Producto> | null>(null);
  const [repetidos, setRepetidos] = useState<CoincidenciaCodigo<Producto>[]>([]);
  const { enviando, error, setError, enviar } = useEnvio();

  const sugerencias = persona ? [] : buscarPersonas(personas, nombre, 6);
  const disponibles = useMemo(() => {
    const t = normal(qProducto);
    return productos
      .filter(p => stockTotal(p) > 0)
      .filter(p => !t || normal(`${p.nombre} ${p.codigo}`).includes(t))
      .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'))
      .slice(0, 60);
  }, [productos, qProducto]);
  const producto = productos.find(p => p.id === productoId) ?? null;
  const variantes = producto ? producto.variantes.filter(v => v.stock > 0) : [];
  const usuarioId = persona ? persona.id : slugUsuarioId(nombre);
  const existente = usuarioId ? ventanas.find(v => v.usuarioId === usuarioId && v.estado !== 'vencida' && v.estado !== 'cerrada') : undefined;
  const credito = Number(creditos[usuarioId] || 0);

  function elegirPersona(p: Persona) {
    setPersona(p);
    setNombre(nombreCompleto(p));
    if (p.telefono) setTelefono(p.telefono);
    if (p.categoria in CATEGORIAS) setCategoria(p.categoria);
  }

  function elegirProducto(id: string) {
    setProductoId(id);
    const p = productos.find(x => x.id === id);
    const vs = p ? p.variantes.filter(v => v.stock > 0) : [];
    setVarianteId(vs.length === 1 ? vs[0].id : '');
    setPrecio(p ? String(precioMayoreo(p)) : '');
  }

  // Código leído con la cámara o con el lector de mano (Enter en el buscador), como en la Caja.
  function alEscanearPieza(texto: string) {
    if (!texto.trim()) return;
    tomarCodigo(resolverCodigoApartado(productos, texto));
  }

  function tomarCodigo(r: CodigoEscaneado) {
    setFaltaTalla(r.tipo === 'falta_talla' ? r.falta : null);
    setRepetidos(r.tipo === 'repetido' ? r.opciones : []);
    if (r.tipo === 'encontrado') {
      setQProducto('');
      setAvisoCodigo(null);
      // Código de una variante (o producto de una sola): entra directo a la lista.
      const vs = r.producto.variantes.filter(v => v.stock > 0);
      const directa = r.varianteId ?? (vs.length === 1 ? vs[0].id : null);
      if (directa) { agregarALista(r.producto, directa); return; }
      elegirProducto(r.producto.id);
      return;
    }
    if (r.tipo === 'repetido') {
      sonar('advertencia');
      setQProducto('');
      setAvisoCodigo(null);
      return;
    }
    sonar('error');
    if (r.tipo === 'falta_talla') {
      setQProducto('');
      setAvisoCodigo(null);
    } else if (r.tipo === 'sin_existencia') {
      setQProducto('');
      setAvisoCodigo(TEXTO_SIN_EXISTENCIA);
    } else {
      setQProducto(r.codigo);
      setAvisoCodigo(TEXTO_NO_ENCONTRADO);
    }
  }

  function agregarALista(p: Producto, vId: string, precioTexto?: string) {
    const err = puedeAgregar(lista, p, vId);
    if (err) { sonar('error'); setAvisoLista(err); return false; }
    sonar('aceptado');
    setAvisoLista(null);
    setLista(l => [...l, { clave: `${p.id}|${vId}|${Date.now()}|${l.length}`, productoId: p.id, varianteId: vId, precio: precioTexto ?? String(precioMayoreo(p)) }]);
    setProductoId('');
    setVarianteId('');
    setPrecio('');
    return true;
  }

  function guardar(e: FormEvent) {
    e.preventDefault();
    if (!nombre.trim()) return setError('Escribe el nombre de la persona.');
    // Si eligió una pieza y no la pasó a la lista, cuenta también (igual que antes con una sola).
    let renglones = lista;
    if (producto && varianteId) {
      const err = puedeAgregar(lista, producto, varianteId);
      if (err) return setError(err);
      renglones = [...lista, { clave: 'pendiente', productoId: producto.id, varianteId, precio }];
    }
    const r = piezasParaGuardar(renglones, productos, leerMonto);
    if (!r.ok) return setError(r.error);
    const piezas = r.piezas;
    const nombreLimpio = nombre.trim();
    void enviar(() =>
      correr(
        {
          ventanaId: existente?.id ?? null,
          descontar: piezas.map(x => ({ productoId: x.productoId, varianteId: x.varianteId })),
          accion: (actual, creditoDe) =>
            actual && actual.estado !== 'vencida' && actual.estado !== 'cerrada'
              ? agregarPieza(actual, piezas, perfil.nombre)
              : abrirVentana(
                  { usuarioId, usuarioNombre: nombreLimpio, telefono: telefono.trim(), categoria },
                  piezas,
                  creditoDe(usuarioId),
                  perfil.nombre
                )
        },
        existente
          ? `${piezas.length === 1 ? 'Pieza agregada' : `${piezas.length} piezas agregadas`} a la ventana activa de ${nombreLimpio}.`
          : `Ventana creada para ${nombreLimpio} con ${piezas.length} pieza${piezas.length === 1 ? '' : 's'}.`
      )
    );
  }

  return (
    <MarcoModal titulo="Nueva ventana de apartado" onCerrar={onCerrar} enviando={enviando} onEnviar={guardar}>
      <p className="muted small">
        Si la persona ya tiene crédito guardado de una ventana anterior, se usará automáticamente y no se pedirá otro depósito.
      </p>
      <label className="campo">
        <span>Nombre completo</span>
        <input
          value={nombre}
          onChange={e => {
            setNombre(e.target.value);
            setPersona(null);
          }}
          placeholder="Empieza a escribir para buscarla"
          autoComplete="off"
          autoFocus
        />
      </label>
      {sugerencias.length > 0 && (
        <ul className="resultados-cliente">
          {sugerencias.map(p => (
            <li key={p.id}>
              <button type="button" className="btn izq" onClick={() => elegirPersona(p)}>
                <strong>{nombreCompleto(p)}</strong>
                <span className="muted small">{[p.usuario, p.tipo === 'lider' ? 'Líder' : 'Emprendedora', p.telefono].filter(Boolean).join(' · ')}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {persona && <p className="muted small">Cuenta real encontrada: categoría y teléfono se llenaron de su perfil.</p>}
      {existente && <p className="nota-apartado">{nombre.trim()} ya tiene una ventana abierta: las piezas se sumarán ahí.</p>}
      {!existente && credito > 0 && <p className="nota-apartado">Tiene {dinero(credito)} de crédito guardado: la ventana se abre sin pedir depósito.</p>}
      <div className="rejilla-form dos">
        <label className="campo">
          <span>Teléfono</span>
          <input value={telefono} onChange={e => setTelefono(e.target.value)} inputMode="tel" placeholder="Ej. 444 123 4567" />
        </label>
        <label className="campo">
          <span>Categoría</span>
          <select value={categoria} onChange={e => setCategoria(e.target.value)}>
            <option value="normal">Emprendedora normal ({regla('normal').dias} días)</option>
            <option value="foranea">Emprendedora foránea ({regla('foranea').dias} días)</option>
            <option value="vip">Líder VIP (sin depósito, sin vencimiento)</option>
          </select>
        </label>
      </div>
      <div className="campo">
        <span>Agregar pieza (busca o escanea; con el código de la variante entra directo)</span>
        <div className="buscar-con-camara">
          <input
            type="search"
            value={qProducto}
            onChange={e => { setQProducto(e.target.value); setAvisoCodigo(null); }}
            // El lector de mano termina con Enter: solo busca el código, nunca envía la ventana.
            onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); alEscanearPieza(qProducto); } }}
            placeholder="Buscar por nombre o código"
            aria-label="Buscar producto"
            enterKeyHint="search"
          />
          <BotonCamara titulo="Escanear pieza" etiqueta="📷 Escanear" onCodigo={alEscanearPieza} />
        </div>
      </div>
      {avisoCodigo && <p className="error" role="alert">{avisoCodigo}</p>}
      {repetidos.length > 0 && <ElegirRepetido opciones={repetidos} onElegir={c => tomarCodigo(elegidaParaApartado(c))} onCerrar={() => setRepetidos([])} />}
      {faltaTalla && <AvisoFaltaTalla falta={faltaTalla} perfil={perfil} onCerrar={() => setFaltaTalla(null)} />}
      <select value={productoId} onChange={e => elegirProducto(e.target.value)} aria-label="Producto">
        <option value="">Selecciona un producto…</option>
        {producto && !disponibles.includes(producto) && <option value={producto.id}>{producto.nombre}</option>}
        {disponibles.map(p => (
          <option key={p.id} value={p.id}>{p.nombre}{p.codigo ? ` (${p.codigo})` : ''} — {dinero(precioMayoreo(p))}</option>
        ))}
      </select>
      {producto && (() => {
        const v = producto.variantes.find(x => x.id === varianteId);
        const propio = v?.codigo && v.codigo !== producto.codigo ? v.codigo : '';
        return (producto.codigo || propio) ? (
          <p className="muted small codigo-elegido">
            {producto.codigo && <>Código: {producto.codigo}</>}
            {propio && <>{producto.codigo ? ' · ' : ''}Código de la variante: {propio}</>}
          </p>
        ) : null;
      })()}
      <div className="rejilla-form dos">
        <label className="campo">
          <span>Variante (color / talla) *</span>
          <select value={varianteId} onChange={e => setVarianteId(e.target.value)} disabled={!producto || !variantes.length}>
            <option value="">{!producto ? 'Primero selecciona un producto' : variantes.length ? 'Selecciona…' : 'Sin existencia disponible'}</option>
            {variantes.map(v => (
              <option key={v.id} value={v.id}>{etiquetaVariante(v)} — {Math.max(0, v.stock - lista.filter(r => r.productoId === producto!.id && r.varianteId === v.id).length)} disponibles</option>
            ))}
          </select>
        </label>
        <label className="campo">
          <span>Precio (mayoreo ya aplicado)</span>
          <input value={precio} onChange={e => setPrecio(e.target.value)} inputMode="decimal" placeholder="Se llena al elegir el producto" />
        </label>
      </div>
      <div className="acciones izquierda">
        <button type="button" className="btn" disabled={!producto || !varianteId} onClick={() => producto && agregarALista(producto, varianteId, precio)}>+ Agregar a la lista</button>
      </div>
      {avisoLista && <p className="error" role="alert">{avisoLista}</p>}
      <div className="lista-piezas-ventana">
        <h3>Piezas de la ventana {lista.length > 0 && <span className="chip">{lista.length}</span>}</h3>
        {!lista.length ? (
          <p className="muted small">Aún no hay piezas. Escanea o elige una y presiona “Agregar a la lista”.</p>
        ) : (
          <>
            <ul>
              {lista.map((r, i) => {
                const p = productos.find(x => x.id === r.productoId);
                const v = p?.variantes.find(x => x.id === r.varianteId);
                return (
                  <li key={r.clave}>
                    <span className="lp-nombre"><strong>{p?.nombre ?? 'Pieza'}</strong><span className="muted small">{v ? etiquetaVariante(v) : ''}{v?.codigo ? ` · ${v.codigo}` : p?.codigo ? ` · ${p.codigo}` : ''}</span></span>
                    <label className="lp-precio"><span className="sr-only">Precio de {p?.nombre}</span>
                      <input value={r.precio} inputMode="decimal" aria-label={`Precio de ${p?.nombre ?? 'la pieza'}`} onChange={e => { const t = e.target.value; setLista(l => l.map((x, j) => (j === i ? { ...x, precio: t } : x))); }} />
                    </label>
                    <button type="button" className="btn mini" onClick={() => { setLista(l => l.filter((_, j) => j !== i)); setAvisoLista(null); }} aria-label={`Quitar ${p?.nombre ?? 'pieza'}`}>Quitar</button>
                  </li>
                );
              })}
            </ul>
            <p className="lp-total">Total <strong>{dinero(totalLista(lista, leerMonto))}</strong></p>
          </>
        )}
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      <AccionesModal>
        <button type="submit" className="btn primario" disabled={enviando}>
          {enviando ? 'Guardando…' : existente ? (lista.length > 1 ? `Agregar ${lista.length} piezas` : 'Agregar pieza') : lista.length > 1 ? `Abrir ventana con ${lista.length} piezas` : 'Abrir ventana'}
        </button>
      </AccionesModal>
    </MarcoModal>
  );
}

// ------------------------------------------------------------ depósito

/** Lo que la e/l pidió desde la página: usar su saldo a favor en el depósito o al liquidar. */
function solicitudSaldo(v: Ventana): { monto: number; para: 'deposito' | 'liquidar' } | null {
  const s = (v as Ventana & { solicitudSaldo?: { monto?: number; para?: string } | null }).solicitudSaldo;
  return s && Number(s.monto) > 0 ? { monto: Number(s.monto), para: s.para === 'deposito' ? 'deposito' : 'liquidar' } : null;
}

/** Saldo a favor de la persona, en vivo. */
function useSaldoPersona(personaId: string): number {
  const [saldo, setSaldo] = useState(0);
  useEffect(() => (personaId ? onSnapshot(doc(db, COL_SALDOS, personaId), s => setSaldo(Number(s.exists() ? s.data().saldo : 0) || 0), () => setSaldo(0)) : undefined), [personaId]);
  return saldo;
}

export function CamposPago({ metodo, setMetodo, referencia, setReferencia, saldo = 0, sinLocal = false }: {
  /** Liquidar: el pago en tienda pasa por la caja ("Mandar a caja"); aquí solo pagos a distancia. */
  sinLocal?: boolean;
  metodo: MetodoApartado;
  setMetodo: (m: MetodoApartado) => void;
  referencia: string;
  setReferencia: (r: string) => void;
  /** Saldo a favor disponible (si hay, se puede pagar con él). */
  saldo?: number;
}) {
  return (
    <div className="rejilla-form dos">
      <label className="campo">
        <span>Método</span>
        <select value={metodo} onChange={e => setMetodo(e.target.value as MetodoApartado)}>
          <option value="transferencia">Transferencia</option>
          {!sinLocal && <option value="local">Pago en local</option>}
          {(saldo > 0 || metodo === 'saldo_favor') && <option value="saldo_favor">Saldo a favor ({dinero(saldo)})</option>}
        </select>
      </label>
      {metodo === 'transferencia' && (
        <label className="campo">
          <span>Referencia *</span>
          <input value={referencia} onChange={e => setReferencia(e.target.value)} placeholder="Núm. de referencia" />
        </label>
      )}
    </div>
  );
}

function ConfirmarDeposito({ v, ventanas, perfil, correr, onCerrar }: { v: Ventana; ventanas: Ventana[]; perfil: PerfilUsuario; correr: Correr; onCerrar: () => void }) {
  // $50 normal, $200 foránea, menos el crédito previo que ya trae aplicado.
  const minimo = depositoFaltante(v);
  const credito = Number(v.depositoApartadoDisponible || 0);
  const [monto, setMonto] = useState(String(minimo || ''));
  const saldo = useSaldoPersona(v.usuarioId);
  const pidio = solicitudSaldo(v);
  const [metodo, setMetodo] = useState<MetodoApartado>(pidio?.para === 'deposito' ? 'saldo_favor' : 'transferencia');
  const [referencia, setReferencia] = useState('');
  const { enviando, error, setError, enviar } = useEnvio();

  function guardar(e: FormEvent) {
    e.preventDefault();
    const m = leerMonto(monto);
    if (m === null || m <= 0 || m < minimo) return setError(`El monto mínimo del depósito es $${minimo} MXN.`);
    if (metodo === 'saldo_favor' && m > saldo) return setError(`Su saldo a favor es de ${dinero(saldo)}.`);
    if (metodo === 'saldo_favor' && m !== minimo) return setError(`Con saldo a favor se paga solo el depósito (${dinero(minimo)}): queda como depósito del apartado, aparte de su saldo.`);
    const ref = metodo === 'transferencia' ? referencia.trim() : '';
    if (metodo === 'transferencia' && !ref) return setError('La referencia es obligatoria para una transferencia.');
    if (ref && referenciaUsada(ventanas, ref)) return setError('Ese número de referencia ya se usó en otro apartado.');
    void enviar(() =>
      correr(
        {
          ventanaId: v.id,
          referencia: ref ? { metodo: 'transferencia', referencia: ref, monto: m } : undefined,
          usarSaldo: metodo === 'saldo_favor' ? { personaId: v.usuarioId, nombre: v.usuarioNombre, monto: m } : undefined,
          accion: a => (a ? confirmarDeposito(a, { monto: m, metodo, referencia: ref || null }, perfil.nombre) : { ok: false, error: 'Ese apartado ya no existe.' })
        },
        `Depósito de ${dinero(m)} confirmado.`
      )
    );
  }

  return (
    <MarcoModal titulo="Confirmar depósito" onCerrar={onCerrar} enviando={enviando} onEnviar={guardar}>
      <p className="muted">
        {v.usuarioNombre} · mínimo {dinero(minimo)}
        {v.categoria === 'foranea' ? ' (foránea)' : ''}
        {credito > 0 ? ` · ya trae ${dinero(credito)} de crédito previo` : ''}
      </p>
      <p className="muted small">Si transfirió más del mínimo, anota el monto exacto recibido: lo demás queda como excedente.</p>
      <label className="campo">
        <span>Monto del depósito</span>
        <input value={monto} onChange={e => setMonto(e.target.value)} inputMode="decimal" autoFocus />
      </label>
      <CamposPago metodo={metodo} setMetodo={setMetodo} referencia={referencia} setReferencia={setReferencia} saldo={saldo} />
      {error && <p className="error" role="alert">{error}</p>}
      <AccionesModal>
        <button type="submit" className="btn primario" disabled={enviando}>{enviando ? 'Guardando…' : 'Confirmar depósito'}</button>
      </AccionesModal>
    </MarcoModal>
  );
}

export const NOTA_PAGO_LOCAL_EXCEDENTE = 'Solo dinero que entró hoy a la caja. Si es su saldo a favor, elige Saldo a favor.';

/** La e/l ya tiene su apartado activo y manda más dinero: se suma como excedente. */
function AgregarExcedente({ v, ventanas, perfil, correr, onCerrar }: { v: Ventana; ventanas: Ventana[]; perfil: PerfilUsuario; correr: Correr; onCerrar: () => void }) {
  const [monto, setMonto] = useState('');
  const saldo = useSaldoPersona(v.usuarioId);
  const [metodo, setMetodo] = useState<MetodoApartado>('transferencia');
  const [referencia, setReferencia] = useState('');
  const { enviando, error, setError, enviar } = useEnvio();

  function guardar(e: FormEvent) {
    e.preventDefault();
    const m = leerMonto(monto);
    if (m === null || m <= 0) return setError('Escribe el monto recibido.');
    if (metodo === 'saldo_favor' && m > saldo) return setError(`Su saldo a favor es de ${dinero(saldo)}.`);
    const ref = metodo === 'transferencia' ? referencia.trim() : '';
    if (metodo === 'transferencia' && !ref) return setError('La referencia es obligatoria para una transferencia.');
    if (ref && referenciaUsada(ventanas, ref)) return setError('Ese número de referencia ya se usó en otro apartado.');
    void enviar(() =>
      correr(
        {
          ventanaId: v.id,
          referencia: ref ? { metodo: 'transferencia', referencia: ref, monto: m } : undefined,
          // Con saldo a favor SÍ se descuenta de su saldo (igual que el depósito).
          usarSaldo: metodo === 'saldo_favor' ? { personaId: v.usuarioId, nombre: v.usuarioNombre, monto: m } : undefined,
          accion: a => (a ? agregarExcedente(a, { monto: m, metodo, referencia: ref || null }, perfil.nombre) : { ok: false, error: 'Ese apartado ya no existe.' })
        },
        metodo === 'saldo_favor' ? `Excedente de ${dinero(m)} agregado con su saldo a favor (se descontó de su saldo).` : `Excedente de ${dinero(m)} agregado.`
      )
    );
  }

  return (
    <MarcoModal titulo="Agregar excedente" onCerrar={onCerrar} enviando={enviando} onEnviar={guardar}>
      <p className="muted">{v.usuarioNombre} · depósito actual {dinero(Number(v.depositoApartadoDisponible || 0))}</p>
      <p className="muted small">Anota el dinero que mandó de más: se suma a su depósito como excedente y después lo puedes aplicar a sus piezas con "Aplicar excedente". El vencimiento no cambia.</p>
      <label className="campo">
        <span>Monto recibido</span>
        <input value={monto} onChange={e => setMonto(e.target.value)} inputMode="decimal" placeholder="Ej. 300" autoFocus />
      </label>
      <CamposPago metodo={metodo} setMetodo={setMetodo} referencia={referencia} setReferencia={setReferencia} saldo={saldo} />
      {metodo === 'local' && <p className="nota-apartado">{NOTA_PAGO_LOCAL_EXCEDENTE}</p>}
      {metodo === 'saldo_favor' && <p className="muted small">Se descuenta de su saldo a favor ({dinero(saldo)}) y queda en su depósito como excedente.</p>}
      {error && <p className="error" role="alert">{error}</p>}
      <AccionesModal>
        <button type="submit" className="btn primario" disabled={enviando}>{enviando ? 'Guardando…' : 'Agregar excedente'}</button>
      </AccionesModal>
    </MarcoModal>
  );
}

/** Aplicar excedente: muestra a qué piezas va cuánto y deja quitar piezas antes de confirmar. */
export function AplicarExcedente({ v, perfil, correr, onCerrar }: { v: Ventana; perfil: PerfilUsuario; correr: Correr; onCerrar: () => void }) {
  const [excluir, setExcluir] = useState<string[]>([]);
  const { enviando, error, enviar } = useEnvio();
  const plan = planExcedente(v, excluir);
  const conSaldo = piezasActivas(v).filter(p => p.saldo > 0);
  return (
    <MarcoModal titulo="Aplicar excedente de depósito" onCerrar={onCerrar} enviando={enviando} sinConfirmar>
      <p className="muted">{v.usuarioNombre} · excedente {dinero(v.depositoExcedente)}</p>
      <p className="small">Así se reparte entre sus piezas. Quita las que no deban recibirlo (por ejemplo, si ya se cobraron en caja).</p>
      <ul className="reparto-excedente">
        {conSaldo.map(p => {
          const a = plan.asignaciones.find(x => x.pieza.id === p.id);
          const fuera = excluir.includes(p.id);
          return (
            <li key={p.id} className={fuera ? 'fuera' : ''}>
              <span className="re-nombre">{p.producto}{p.variante ? ` · ${p.variante}` : ''}<span className="muted small bloque">Debe {dinero(p.saldo)}</span></span>
              <strong className="re-monto">{fuera ? 'Quitada' : a ? `${dinero(a.monto)}${a.deSaldo > 0 ? ' (saldo a favor)' : ''}` : '—'}</strong>
              <button type="button" className="btn mini" onClick={() => setExcluir(x => (fuera ? x.filter(y => y !== p.id) : [...x, p.id]))}>{fuera ? 'Regresar' : 'Quitar'}</button>
            </li>
          );
        })}
      </ul>
      <p className="resumen-cobro">Se aplican {dinero(plan.aplicado)}{plan.restante > 0 ? ` · quedan ${dinero(plan.restante)} de excedente` : ''}</p>
      {error && <p className="error" role="alert">{error}</p>}
      <AccionesModal>
        <button className="btn" onClick={onCerrar} disabled={enviando}>Cancelar</button>
        <button className="btn primario" disabled={enviando || !plan.asignaciones.length} onClick={() => void enviar(() => correr(
          { ventanaId: v.id, accion: a => (a ? aplicarExcedente(a, perfil.nombre, new Date(), excluir) : { ok: false, error: 'Ese apartado ya no existe.' }) },
          `Excedente aplicado: ${dinero(plan.aplicado)}.`
        ))}>{enviando ? 'Aplicando…' : `Aplicar ${dinero(plan.aplicado)}`}</button>
      </AccionesModal>
    </MarcoModal>
  );
}

// ------------------------------------------------------------ fechas

const NOMBRE_PAGO: Record<string, string> = { liquidacion: 'Liquidación', excedente_aplicado: 'Excedente aplicado', ajuste_descancelar: 'Ajuste al descancelar' };

function FechasApartado({ v, onCerrar }: { v: Ventana; onCerrar: () => void }) {
  const f = fechasVentana(v);
  const cuando = (iso: string | null) => (iso ? fechaHora(iso) : '—');
  const Fila = ({ titulo, valor, extra }: { titulo: string; valor: string; extra?: string }) => (
    <div className="fechas-fila">
      <span className="muted">{titulo}</span>
      <strong>{valor}</strong>
      {extra && <span className="muted small">{extra}</span>}
    </div>
  );
  return (
    <MarcoModal titulo="Fechas del apartado" onCerrar={onCerrar}>
      <p className="muted">{v.usuarioNombre} · {regla(v.categoria).etiqueta}</p>
      <div className="fechas-ventana">
        <Fila titulo="Abrió su ventana" valor={cuando(f.apertura)} />
        {f.requiereDeposito && (
          <Fila
            titulo="Depósito confirmado"
            valor={v.estado === 'pendiente_deposito' ? 'Pendiente' : cuando(f.depositoConfirmado)}
            extra={f.depositoConfirmado && f.depositoUsuario ? `por ${f.depositoUsuario}` : undefined}
          />
        )}
        {f.excedentes.map((x, i) => (
          <Fila key={i} titulo="Excedente agregado" valor={cuando(x.fecha)} extra={`${x.texto.replace(/^Excedente de depósito agregado: /, '')}${x.usuario ? ` · por ${x.usuario}` : ''}`} />
        ))}
        <Fila titulo="Vencimiento" valor={f.vencimiento ? cuando(f.vencimiento) : 'Sin vencimiento'} />
      </div>
      <h3>Piezas ({f.piezas.length})</h3>
      <ul className="fechas-piezas">
        {!f.piezas.length && <li className="muted">Sin piezas</li>}
        {f.piezas.map(p => {
          const ep = ESTADO_PIEZA[p.estado] ?? { texto: p.estado, clase: 'neutro' };
          return (
            <li key={p.id} className="fechas-pieza">
              <div className="fechas-pieza-cabeza">
                <strong>{p.producto || 'Pieza'}</strong>
                <span className={`chip ${ep.clase}`}>{ep.texto}</span>
              </div>
              <Fila titulo="Se apartó" valor={cuando(p.apartada)} />
              {p.pagos.map((x, i) => (
                <Fila
                  key={i}
                  titulo={NOMBRE_PAGO[x.tipo] ?? 'Pago'}
                  valor={cuando(x.fecha)}
                  extra={`${dinero(Number(x.monto))}${x.metodo ? ` · ${x.metodo === 'transferencia' ? 'transferencia' : x.metodo === 'local' ? 'en local' : x.metodo === 'saldo_favor' ? 'saldo a favor' : x.metodo}` : ''}${x.referencia ? ` · ref. ${x.referencia}` : ''}`}
                />
              ))}
              {p.estado === 'activa' && !p.liquidada && <Fila titulo="Pago" valor="Pendiente" />}
              {p.quitada && <Fila titulo="Se quitó" valor={cuando(p.quitada)} />}
            </li>
          );
        })}
      </ul>
    </MarcoModal>
  );
}

// ------------------------------------------------------------ liquidar

function Liquidar({ v, ventanas, perfil, correr, onCerrar }: { v: Ventana; ventanas: Ventana[]; perfil: PerfilUsuario; correr: Correr; onCerrar: () => void }) {
  const activas = piezasActivas(v);
  const declaradas = new Set(Array.isArray(v.piezasDeclaradasPago) ? v.piezasDeclaradasPago : []);
  const [elegidas, setElegidas] = useState<string[]>(() => activas.filter(p => !declaradas.size || declaradas.has(p.id)).map(p => p.id));
  const [decision, setDecision] = useState<'aplicar' | 'credito'>('aplicar');
  const saldo = useSaldoPersona(v.usuarioId);
  const [metodo, setMetodo] = useState<MetodoApartado>(solicitudSaldo(v)?.para === 'liquidar' ? 'saldo_favor' : 'transferencia');
  const [referencia, setReferencia] = useState('');
  const { enviando, error, setError, enviar } = useEnvio();
  const calc = calcularLiquidar(v, elegidas, decision);
  const avisoCero = avisoLiquidarEnCero(v, elegidas);
  const [revisado, setRevisado] = useState(false);

  function alternar(id: string) {
    setElegidas(es => (es.includes(id) ? es.filter(x => x !== id) : [...es, id]));
  }

  function guardar(e: FormEvent) {
    e.preventDefault();
    if (!elegidas.length) return setError('Elige al menos una pieza para liquidar.');
    if (avisoCero && !revisado) return setError('Marca que ya revisaste que no se cobraron en caja.');
    const cobra = calc.monto > 0;
    const ref = cobra && metodo === 'transferencia' ? referencia.trim() : '';
    if (cobra && metodo === 'transferencia' && !ref) return setError('La referencia es obligatoria para una transferencia.');
    if (ref && referenciaUsada(ventanas, ref)) return setError('Ese número de referencia ya se usó en otro apartado.');
    if (cobra && metodo === 'saldo_favor' && calc.monto > saldo) return setError(`Su saldo a favor es de ${dinero(saldo)}: no alcanza para ${dinero(calc.monto)}.`);
    const ids = [...elegidas];
    void enviar(() =>
      correr(
        {
          ventanaId: v.id,
          referencia: ref ? { metodo: 'transferencia', referencia: ref, monto: calc.monto } : undefined,
          usarSaldo: cobra && metodo === 'saldo_favor' ? { personaId: v.usuarioId, nombre: v.usuarioNombre, monto: calc.monto } : undefined,
          accion: a =>
            a
              ? liquidar(a, ids, { metodo: cobra ? metodo : null, referencia: ref || null }, calcularLiquidar(a, ids, decision).hayDeposito ? decision : null, perfil.nombre)
              : { ok: false, error: 'Ese apartado ya no existe.' }
        },
        `Liquidado: ${dinero(calc.monto)}.`
      )
    );
  }

  return (
    <MarcoModal titulo="Liquidar apartado" onCerrar={onCerrar} enviando={enviando} onEnviar={guardar}>
      <p className="muted">{v.usuarioNombre} · {activas.length} {plural(activas.length, 'pieza')}</p>
      {v.fechaDeclaracionPago && (
        <p className="nota-apartado">
          {v.usuarioNombre} avisó que ya pagó el {fechaHora(v.fechaDeclaracionPago)}
          {declaradas.size && declaradas.size < activas.length ? ` — solo ${declaradas.size} de ${activas.length} piezas (ya marcadas abajo)` : ''} (informativo — confirma con la hora real del depósito recibido).
        </p>
      )}
      <fieldset className="piezas-liquidar">
        <legend>Piezas a liquidar</legend>
        {activas.map(p => (
          <label key={p.id} className="check">
            <input type="checkbox" checked={elegidas.includes(p.id)} onChange={() => alternar(p.id)} />
            <span>{p.producto}{p.variante ? ` · ${p.variante}` : ''}</span>
            <strong>{dinero(p.saldo)}</strong>
          </label>
        ))}
      </fieldset>
      {calc.hayDeposito && (
        <fieldset className="nota-apartado">
          <legend>Esta selección paga TODO el apartado — ¿qué hacer con el depósito de {dinero(v.depositoApartadoDisponible)}?</legend>
          <label className="check"><input type="radio" checked={decision === 'aplicar'} onChange={() => setDecision('aplicar')} /> Aplicarlo a esta compra</label>
          <label className="check"><input type="radio" checked={decision === 'credito'} onChange={() => setDecision('credito')} /> Guardarlo como crédito</label>
        </fieldset>
      )}
      <p className="resumen-cobro">Monto a cobrar: {dinero(calc.monto)}</p>
      {avisoCero && (
        <div className="aviso-doble-cobro" role="alert">
          <p>{avisoCero}</p>
          <label className="check"><input type="checkbox" checked={revisado} onChange={e => setRevisado(e.target.checked)} /> Ya revisé: no se cobraron en caja</label>
        </div>
      )}
      {calc.monto > 0 && <CamposPago metodo={metodo} setMetodo={setMetodo} referencia={referencia} setReferencia={setReferencia} saldo={saldo} sinLocal />}
      {calc.monto > 0 && <p className="muted small">¿Paga en tienda? Usa “Mandar a caja”: se cobra ahí, sale su ticket y entra al corte.</p>}
      {error && <p className="error" role="alert">{error}</p>}
      <AccionesModal>
        <button type="submit" className="btn primario" disabled={enviando || !elegidas.length || (!!avisoCero && !revisado)}>{enviando ? 'Guardando…' : 'Confirmar liquidación'}</button>
      </AccionesModal>
    </MarcoModal>
  );
}

// ------------------------------------------------------------ mandar a caja

/**
 * Pago en tienda: las piezas elegidas quedan "por cobrar en caja" (la caja
 * las muestra arriba; al cobrarlas sale el ticket y entran al corte).
 */
function MandarACaja({ v, perfil, correr, onCerrar }: { v: Ventana; perfil: PerfilUsuario; correr: Correr; onCerrar: () => void }) {
  const activas = piezasActivas(v);
  const ya = v.porCobrarEnCaja?.piezas ?? [];
  const [elegidas, setElegidas] = useState<string[]>(() => (ya.length ? activas.filter(p => ya.includes(p.id)) : activas).map(p => p.id));
  const { enviando, error, setError, enviar } = useEnvio();
  const total = activas.filter(p => elegidas.includes(p.id)).reduce((s, p) => s + p.saldo, 0);
  const todas = elegidas.length === activas.length;
  const alternar = (id: string) => setElegidas(es => (es.includes(id) ? es.filter(x => x !== id) : [...es, id]));
  function guardar(e: FormEvent) {
    e.preventDefault();
    if (!elegidas.length) return setError('Elige al menos una pieza.');
    const ids = [...elegidas];
    void enviar(() => correr({
      ventanaId: v.id,
      accion: a => {
        if (!a) return { ok: false, error: 'Ese apartado ya no existe.' };
        const nueva = { ...a, porCobrarEnCaja: { piezas: ids, por: perfil.nombre, fecha: new Date().toISOString() } };
        return { ok: true, ventana: nueva, efectos: { actividad: { accion: 'mandar_a_caja', descripcion: `${ids.length} ${plural(ids.length, 'pieza')} del apartado de ${a.usuarioNombre} mandadas a cobrar en caja` } } };
      }
    }, `Mandado a caja: ${v.usuarioNombre} (${dinero(total)}).`));
  }
  function quitar() {
    void enviar(() => correr({
      ventanaId: v.id,
      accion: a => (a ? { ok: true, ventana: { ...a, porCobrarEnCaja: null }, efectos: { actividad: { accion: 'quitar_de_caja', descripcion: `Se quitó de la caja el apartado de ${a.usuarioNombre}` } } } : { ok: false, error: 'Ese apartado ya no existe.' })
    }, 'Se quitó de la lista de la caja.'));
  }
  return (
    <MarcoModal titulo="Mandar a caja" onCerrar={onCerrar} enviando={enviando} onEnviar={guardar}>
      <p className="muted">{v.usuarioNombre} paga en tienda: la caja lo verá en “Apartados mandados a caja”, lo cobra ahí, sale su ticket y entra al corte.</p>
      <fieldset className="piezas-liquidar">
        <legend>Piezas que va a pagar</legend>
        {activas.map(p => (
          <label key={p.id} className="check">
            <input type="checkbox" checked={elegidas.includes(p.id)} onChange={() => alternar(p.id)} />
            <span>{p.producto}{p.variante ? ` · ${p.variante}` : ''}</span>
            <strong>{dinero(p.saldo)}</strong>
          </label>
        ))}
      </fieldset>
      <p className="resumen-cobro">Por cobrar en caja: {dinero(total)}</p>
      {v.depositoApartadoDisponible > 0 && (
        <p className="muted small">{todas
          ? `Son todas sus piezas: en la caja se pregunta si usa su depósito de ${dinero(v.depositoApartadoDisponible)}.`
          : `El depósito de ${dinero(v.depositoApartadoDisponible)} solo se puede usar si paga todas sus piezas.`}</p>
      )}
      {error && <p className="error" role="alert">{error}</p>}
      <AccionesModal>
        {v.porCobrarEnCaja && <button type="button" className="btn" disabled={enviando} onClick={quitar}>Quitar de la caja</button>}
        <button type="submit" className="btn primario" disabled={enviando || !elegidas.length}>{enviando ? 'Guardando…' : 'Mandar a caja'}</button>
      </AccionesModal>
    </MarcoModal>
  );
}

// ------------------------------------------------------------ quitar pieza

function QuitarPieza({ v, pieza, perfil, correr, onCerrar, corregir = false }: { v: Ventana; pieza: Pieza; perfil: PerfilUsuario; correr: Correr; onCerrar: () => void; corregir?: boolean }) {
  const [opcion, setOpcion] = useState('');
  const [otro, setOtro] = useState('');
  const [noAvisar, setNoAvisar] = useState(false);
  const { enviando, error, setError, enviar } = useEnvio();
  const puedeNoAvisar = perfil.rol === 'admin' || perfil.rol === 'encargado';
  const motivo = opcion === 'Otro' ? otro.trim() : opcion;
  const entregada = opcion === 'Otro' && pareceEntregada(otro);
  function guardar(e: FormEvent) {
    e.preventDefault();
    if (!opcion) return setError('Elige el motivo.');
    if (!motivo) return setError('Escribe el motivo.');
    if (entregada) return setError(AVISO_ENTREGADA);
    void enviar(() =>
      corregir
        ? correr(
          { ventanaId: v.id, accion: a => (a ? corregirMotivoQuitada(a, pieza.id, motivo, perfil.nombre) : { ok: false, error: 'Ese apartado ya no existe.' }) },
          'Motivo corregido. No se le volvió a avisar a la clienta.'
        )
        : correr(
          { ventanaId: v.id, accion: a => (a ? quitarPieza(a, pieza.id, motivo, perfil.nombre, new Date(), { avisar: !(puedeNoAvisar && noAvisar) }) : { ok: false, error: 'Ese apartado ya no existe.' }) },
          puedeNoAvisar && noAvisar ? `Se quitó "${pieza.producto}". No se le avisó a ${v.usuarioNombre}.` : `Se quitó "${pieza.producto}" y se le avisó a ${v.usuarioNombre}.`
        )
    );
  }
  return (
    <MarcoModal titulo={corregir ? 'Corregir motivo' : 'Quitar pieza del apartado'} onCerrar={onCerrar} enviando={enviando} onEnviar={guardar}>
      <p><strong>{pieza.producto}</strong> de {v.usuarioNombre}.</p>
      {corregir ? (
        <p className="muted small">Motivo guardado: «{pieza.retiro?.motivo}». Se cambia aquí y en el historial; a la clienta no se le vuelve a avisar.</p>
      ) : (
        <>
          <p className="aviso-quitar"><strong>Quitar pieza NO regresa la pieza a la existencia.</strong> Si la pieza sí está y vuelve a la venta, usa <strong>Cancelar apartado</strong>.</p>
          <p className="muted small">Lo que ya abonó a esta pieza regresa a su depósito.</p>
        </>
      )}
      <fieldset className="campo motivos-quitar">
        <legend>Motivo *</legend>
        {MOTIVOS_QUITAR.map(m => (
          <label key={m} className="opcion-radio">
            <input type="radio" name="motivo-quitar" value={m} checked={opcion === m} onChange={() => { setOpcion(m); setError(null); }} />
            <span>{m}</span>
          </label>
        ))}
      </fieldset>
      {opcion === 'Otro' && (
        <label className="campo">
          <span>Escribe el motivo *</span>
          <textarea value={otro} onChange={e => setOtro(e.target.value)} rows={2} autoFocus placeholder="Ej. La pieza llegó dañada" />
        </label>
      )}
      {entregada && <p className="error" role="alert">{AVISO_ENTREGADA}</p>}
      {!corregir && motivo && !entregada && (
        <div className="mensaje-clienta" aria-live="polite">
          <span className="muted small">{puedeNoAvisar && noAvisar ? 'No se le avisará a la clienta.' : `Mensaje que le llegará a ${v.usuarioNombre}:`}</span>
          {!(puedeNoAvisar && noAvisar) && <blockquote>{mensajeQuitarPieza(pieza.producto, motivo)}</blockquote>}
        </div>
      )}
      {!corregir && puedeNoAvisar && (
        <label className="check"><input type="checkbox" checked={noAvisar} onChange={e => setNoAvisar(e.target.checked)} /> No avisar a la clienta</label>
      )}
      {error && !entregada && <p className="error" role="alert">{error}</p>}
      <AccionesModal>
        <button type="submit" className={corregir ? 'btn primario' : 'btn peligro-lleno'} disabled={enviando || !motivo || entregada}>{enviando ? 'Guardando…' : corregir ? 'Guardar motivo' : 'Quitar pieza'}</button>
      </AccionesModal>
    </MarcoModal>
  );
}

// ------------------------------------------------------------ WhatsApp

function PedirComprobante({ v, perfil, correr, onCerrar }: { v: Ventana; perfil: PerfilUsuario; correr: Correr; onCerrar: () => void }) {
  const numero = numeroWhatsapp(v.telefono);
  const mensaje = mensajeComprobanteDeposito(v);
  const { enviando, error, enviar } = useEnvio();
  return (
    <MarcoModal titulo="Pedir comprobante por WhatsApp" onCerrar={onCerrar} enviando={enviando}>
      <dl className="datos">
        <dt>Emprendedora/Líder</dt><dd>{v.usuarioNombre}</dd>
        <dt>Teléfono</dt><dd>{v.telefono || 'Sin teléfono'}</dd>
      </dl>
      {numero ? (
        <>
          <p className="nota-apartado">{mensaje}</p>
          {error && <p className="error" role="alert">{error}</p>}
          <AccionesModal>
            <a
              className="btn primario"
              href={`https://wa.me/${numero}?text=${encodeURIComponent(mensaje)}`}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() =>
                void enviar(() =>
                  correr(
                    { ventanaId: v.id, accion: a => (a ? registrarPedidoComprobante(a, perfil.nombre) : { ok: false, error: 'Ese apartado ya no existe.' }) },
                    'Se registró que se le pidió el comprobante.'
                  )
                )
              }
            >
              Abrir WhatsApp
            </a>
          </AccionesModal>
        </>
      ) : (
        <p className="error">{v.usuarioNombre} no tiene un teléfono válido registrado.</p>
      )}
    </MarcoModal>
  );
}

function ContactoVencida({ v, onCerrar }: { v: Ventana; onCerrar: () => void }) {
  const numero = numeroWhatsapp(v.telefono);
  return (
    <MarcoModal titulo="Contactar por WhatsApp" onCerrar={onCerrar}>
      <p className="muted">El apartado de {v.usuarioNombre} venció. Si no responde, usa "Desapartar" para cerrarlo y liberar las piezas.</p>
      <dl className="datos">
        <dt>Emprendedora</dt><dd>{v.usuarioNombre}</dd>
        <dt>Teléfono</dt><dd>{v.telefono || 'Sin teléfono'}</dd>
      </dl>
      {numero ? (
        <AccionesModal>
          <a className="btn primario" href={`https://wa.me/${numero}?text=${encodeURIComponent(MENSAJE_WHATSAPP_VENCIDO)}`} target="_blank" rel="noopener noreferrer">
            Abrir WhatsApp
          </a>
        </AccionesModal>
      ) : (
        <p className="error">Esta persona no tiene un número de teléfono válido.</p>
      )}
    </MarcoModal>
  );
}
