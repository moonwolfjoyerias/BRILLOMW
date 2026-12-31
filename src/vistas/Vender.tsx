import { Miniatura } from './Miniatura';
import { doc, getDoc, setDoc } from '../datos/firestore';
import { ejecutarAccion, useApartadosParaCaja } from '../apartados/acciones';
import { apartadosDeCliente, piezaApartadaPorEscaneo, conDeposito, depositosDelCarrito, mandadosACaja, METODO_DEPOSITO, totalDepositoAplicado, lineaDeApartado, etiquetaDeProducto, conEtiquetaOriginal, type MandadoACaja } from '../apartados/cobroEnCaja';
import { ApartadosDeClienta, DepositosEnCaja, MandadosACaja } from './ApartadosEnCaja';
import { bloqueadas, piezasEnApartado, textoPiezaEnApartado, type PiezaEnApartado } from '../apartados/enCaja';
import { conOrigen, nuevoRegistroActividad } from '../pagina/actividad';
import { COL_TARJETAS, leerCodigo, METODO_TARJETA, normalizarTarjeta, problemaTarjeta } from '../tarjetas/modelo';
import { pagosEnCaja, terminarPagoEnCaja, usePedidosPagados, type PedidoPagado } from '../pedidos/pagados';
import { sonar } from '../caja/sonidos';
import { filtrarCuenta, PIEZAS_PARA_BUSCAR } from '../venta/buscarEnCuenta';
import { AltaRapida, CambiarPrecio, ElegirTalla } from './CajaAltas';
import { puedeAltaDesdeCaja, puedeCambiarPrecio } from '../venta/altaCaja';
import { AccionesModal, MarcoModal, useEnvio } from './Modal';
import { TicketsDeHoy } from './TicketsDeHoy';
import { Fragment, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode, type SetStateAction } from 'react';
import { db } from '../firebase';
import { equipoActual } from '../plataforma';
import { moverStock, puedeMoverStock } from '../stock/acciones';
import { puedeEditarNomina, type PerfilUsuario } from '../sesion/perfil';
import { useCatalogo } from '../pagina/useCatalogo';
import { etiquetaVariante, stockTotal, type Producto, coincidenciasPorCodigo, textoCodigos, type CoincidenciaCodigo } from '../pagina/producto';
import { ElegirRepetido } from './ElegirRepetido';
import { buscarPersonas, nombreCompleto, personaDeTarjeta, usePersonas, usuarioDeTarjeta } from '../pagina/persona';
import { fechaLocal, leerMonto, nombreCaja, type IdCaja } from '../caja/turno';
import { cajaDelEquipo, cajasActivas, cajasCargadas, useCajas } from '../caja/cajas';
import { useTurnosDelDia, useVentasDelDia } from '../caja/turnos';
import { calcularCorte } from '../caja/corte';
import { numeroConfig } from '../config/configuracion';
import { TarjetaCaja } from './Caja';
import { Corte, Movimiento } from './Corte';
import { AvisoCajasSinCerrar } from './CajasSinCerrar';
import { EnviarTicketWhatsapp } from './EnviarTicketWhatsapp';
import { BotonTicketWhatsapp } from './BotonTicketWhatsapp';
import {
  nombreMetodo,
  llevaReferencia,
  PUBLICO_GENERAL,
  agregarLinea,
  calcularTotales,
  cambiarCantidad,
  clienteDesdePersona,
  clienteSinAlta,
  aplicarDescuento,
  validarDescuento,
  validarPrecioFinal,
  descuentoPorPrecio,
  descuentoManualPorPieza,
  repartirPrecioFinal,
  precioSinManual,
  totalSinManual,
  PORCENTAJES_DESCUENTO,
  MOTIVOS_DESCUENTO,
  type DescuentoManual,
  lineaDeProducto,
  lineaDeServicio,
  TIPOS_SERVICIO,
  type TipoServicio,
  precioUnitario,
  type ClienteVenta,
  type LineaCarrito,
  type MetodoPago,
  type PagoCaptura,
  type PagoRegistrado,
  precioOriginal
} from '../venta/carrito';
import { registrarVenta, type VentaRegistrada } from '../venta/registrarVenta';
import { cambioRaro, elegirMetodo, ELIGE_COMO_PAGA, filaVacia, resumenCobro, textoAvisoCambio, textoResumenCobro, todasConMetodo, type FilaCobro } from '../venta/cobroMetodo';
import { aplicarPreciosVigentesAlCarrito, type PrecioDesactualizado } from '../venta/preciosVigentes';
import { ModalComisionVenta, ResumenComisionVenta } from './ComisionVenta';
import { Ticket, type AnchoTicket } from '../venta/Ticket';
import { anchoGuardado, imprimirTicket } from '../venta/imprimir';
import { aplicarCreditos, piezasPorRegresar, valorCambio } from '../venta/cambios';
import { armarCobro, creditosDelCobro, errorSaldoParcial, maximoSaldo } from '../venta/cobroSaldo';
import { RegresarInventarioModal, usePorRegresar } from './RegresarInventario';
import { guardarCambio, leerVenta, useCambiosAbiertos, useSaldoAFavor } from '../venta/accionesVenta';
import { CambioFisicoModal, CambiosAbiertosModal, GarantiaModal, TicketPresupuesto, TicketVerificacion } from './CajaExtras';
import { nombrePestana, tieneAlgo, useVentasAbiertas, type VentaAbierta } from '../venta/ventasAbiertas';
import { PILOTO } from '../piloto';
import { BotonCamara } from '../escaner/EscanerQR';
import { AvisoFaltaTalla } from './AvisoFaltaTalla';
import { tallaFaltante, type TallaFaltante } from '../pagina/codigoTalla';
import { BotonBuscarPorFoto } from './BuscarPorFoto';
import { limpiarCodigo } from '../pagina/codigoProducto';
import { garantiaParaCliente, repartirGarantias } from '../venta/garantias';
import { calcularPromociones, SIN_PROMOCIONES } from '../promociones/modelo';
import { usePromociones } from '../promociones/acciones';
import { metodosCapturables } from '../pagos/tipos';
import { METODO_CONCESION, puedeUsarConcesion } from '../concesiones/modelo';
import { Concesiones } from './Concesiones';
import { SaldoAFavorModal } from './SaldoAFavor';
import { BotonesVentaEspecial, VentaEspecialModal } from './VentaEspecial';

const MXN = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' });
const dinero = (n: number) => MXN.format(n);
const normal = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
const CLAVE_CAJA = 'brillo.cajaDelEquipo';

/** La caja que se eligió en este equipo (se revisa contra las activas al llegar la configuración). */
function cajaGuardada(): IdCaja {
  try {
    return localStorage.getItem(CLAVE_CAJA) || 'caja1';
  } catch {
    /* sin almacenamiento local: se usa Caja 1 */
  }
  return 'caja1';
}

export function Vender({ perfil, onVerDocumentos }: { perfil: PerfilUsuario; /** "Ventas" lleva a Documentos (donde están todos los tickets). */ onVerDocumentos?: () => void }) {
  const hoy = fechaLocal();
  const [caja, setCaja] = useState<IdCaja>(cajaGuardada);
  const configCajas = useCajas();
  const activas = cajasActivas(configCajas);
  const turnos = useTurnosDelDia(hoy);
  const ventasDia = useVentasDelDia(hoy);
  const catalogo = useCatalogo();
  // Varias compras abiertas a la vez (pestañas); todo lo de abajo es de la activa.
  const ventas = useVentasAbiertas(caja);
  const { carrito, cliente, cambio } = ventas.actual;
  const cupones = ventas.actual.cupones ?? [];
  const cambiarVenta = <K extends keyof VentaAbierta>(k: K) => (x: SetStateAction<VentaAbierta[K]>) =>
    ventas.actualizar(v => ({ ...v, [k]: typeof x === 'function' ? (x as (p: VentaAbierta[K]) => VentaAbierta[K])(v[k]) : x }));
  const setCarrito = cambiarVenta('carrito');
  const setCliente = cambiarVenta('cliente');
  // Cambio físico de esta e/l (abierto hasta que se cierre la venta).
  const setCambio = cambiarVenta('cambio');
  const setCupones = cambiarVenta('cupones');
  const [aviso, setAviso] = useState<string | null>(null);
  // Aviso verde corto: "Se agregó de su apartado: …".
  const [nota, setNota] = useState<string | null>(null);
  // "Buscar en la cuenta": solo filtra lo que se ve en "Lo que lleva".
  const [qCuenta, setQCuenta] = useState('');
  const [reasignandoCambio, setReasignandoCambio] = useState(false);
  const reasignacionEnCurso = useRef(false);
  const [cobrando, setCobrando] = useState(false);
  const [revisionPrecios, setRevisionPrecios] = useState<PrecioDesactualizado[] | null>(null);
  const [ticket, setTicket] = useState<VentaRegistrada | null>(null);
  // Venta de la que salió el ticket: al terminar se cierra esa pestaña.
  const [extra, setExtra] = useState<null | 'cambio' | 'abiertos' | 'garantia' | 'saldo' | 'regresar' | 'retiro' | 'deposito' | 'tickets'>(null);
  /** Descuento manual abierto: a una pieza (su clave) o a todo el ticket. */
  const [descuentoDe, setDescuentoDe] = useState<string | 'todas' | null>(null);
  const daDescuentos = perfil.rol === 'admin' || perfil.rol === 'encargado';
  const porRegresar = usePorRegresar();
  const cambiosAbiertos = useCambiosAbiertos(db);
  const saldo = useSaldoAFavor(db, cliente.tipo !== 'publico' ? cliente.personaId : null) ?? 0;
  // Presupuesto, preticket y verificación se imprimen sin salir de la venta.
  const [paraImprimir, setParaImprimir] = useState<ReactNode>(null);
  useEffect(() => {
    if (!paraImprimir) return;
    const t = window.setTimeout(() => {
      imprimirTicket(anchoGuardado());
      setParaImprimir(null);
    }, 50);
    return () => window.clearTimeout(t);
  }, [paraImprimir]);

  const turno = turnos.estado === 'listo' ? turnos.turnos.find(t => t.caja === caja) : undefined;
  const cajaAbierta = turno?.estado === 'abierta';
  // Pagos de la página que el equipo mandó a esta caja: el cajero termina la venta y el ticket.
  const pedidosPagados = usePedidosPagados(db);
  // Piezas que están en un apartado: no se cobran dos veces (ver apartados/enCaja.ts).
  // Solo las ventanas abiertas y las de pedidos sin entregar (no toda la colección).
  const ventanasCaja = useApartadosParaCaja(db, pedidosPagados.estado === 'listo' ? pedidosPagados.pedidos : null);
  const enApartado = (lineas: typeof carrito) => piezasEnApartado(lineas, cliente.tipo !== 'publico' ? cliente.personaId : null, ventanasCaja, pedidosPagados.estado === 'listo' ? pedidosPagados.pedidos : []);
  // Apartados que se cobran aquí (ver apartados/cobroEnCaja.ts).
  const apartadosClienta = cliente.tipo !== 'publico' ? apartadosDeCliente(ventanasCaja, cliente.personaId) : [];
  const depositos = depositosDelCarrito(carrito, ventanasCaja);
  const depositoAplicado = totalDepositoAplicado(depositos);
  const hayApartados = carrito.some(l => l.apartado);
  const [seLleva, setSeLleva] = useState(true);
  const mandados = mandadosACaja(ventanasCaja);
  const [autorizadas, setAutorizadas] = useState<Set<string>>(new Set());
  const [bloqueo, setBloqueo] = useState<PiezaEnApartado[] | null>(null);
  function intentarCobrar() {
    if (cambio && !cambio.id) return setAviso('El cambio físico todavía no tiene dueña: elige a la emprendedora o líder antes de cobrar.');
    const b = bloqueadas(enApartado(carrito)).filter(x => !autorizadas.has(`${x.dueñaId}|${x.clave}`));
    if (b.length) return setBloqueo(b);
    setCobrando(true);
  }
  const pagosPagina = pedidosPagados.estado === 'listo' ? pagosEnCaja(pedidosPagados.pedidos, caja) : [];
  const [pagoAbierto, setPagoAbierto] = useState<string | null>(null);
  const [pospuestos, setPospuestos] = useState<Set<string>>(new Set());
  const [ticketPagina, setTicketPagina] = useState<VentaRegistrada | null>(null);
  // Depósito de saldo a favor o venta de tarjeta de regalo (su propio ticket).
  const [especial, setEspecial] = useState<'deposito' | 'tarjeta' | null>(null);
  const pagoActual = pagosPagina.find(p => p.id === pagoAbierto) ?? null;
  // En cuanto llega uno, se abre solo (salvo que el cajero lo haya dejado para después).
  useEffect(() => {
    if (!cajaAbierta || pagoAbierto || ticketPagina || cobrando) return;
    const nuevo = pagosPagina.find(p => !pospuestos.has(p.id));
    if (nuevo) setPagoAbierto(nuevo.id);
  }, [cajaAbierta, pagoAbierto, ticketPagina, cobrando, pagosPagina, pospuestos]);
  // Efectivo que debería haber en esta caja; si pasa del límite, se pide un retiro (obligatorio).
  const efectivoEsperado = useMemo(
    () => (turno && cajaAbierta && ventasDia.estado === 'listo' ? calcularCorte(turno, ventasDia.ventas.filter(v => v.caja === caja), ventasDia.ajustes.filter(a => a.caja === caja)).efectivoEsperado : 0),
    [turno, cajaAbierta, ventasDia, caja]
  );
  const avisoRetiroDesde = numeroConfig('caja', 'retiro_aviso_desde', 2000);
  const dejarEnCaja = numeroConfig('caja', 'retiro_dejar', 1255);
  const pideRetiro = cajaAbierta && efectivoEsperado > avisoRetiroDesde;
  // Con la caja abierta, cobrar ocupa toda la pantalla (sin menú ni barra de BRILLO).
  const [completa, setCompleta] = useState(true);
  useEffect(() => {
    if (cajaAbierta) setCompleta(true);
  }, [cajaAbierta]);
  // Promociones vigentes: se aplican solas (y las de cupón, si se escribió el código).
  const promosActivas = usePromociones(db, true);
  const promos = useMemo(
    () => (promosActivas?.length && carrito.length ? calcularPromociones(carrito, cliente, promosActivas, { hoy, cupones }) : SIN_PROMOCIONES),
    [promosActivas, carrito, cliente, hoy, cupones]
  );
  const totales = calcularTotales(carrito, cliente, promos);
  const aFavor = cambio ? valorCambio(cambio.piezas) : 0;
  const hayVenta = carrito.length > 0 || !!cambio;

  async function cambiarCliente(c: ClienteVenta): Promise<boolean> {
    if (reasignacionEnCurso.current) {
      setAviso('Espera a que termine de reasignarse el cambio físico.');
      return false;
    }
    // Un segundo cambio es de la clienta del certificado; un primer cambio
    // toma los precios del cliente que se elija (con su descuento si es e/l).
    if (carrito.some(l => l.garantia?.numero === 2) && c.personaId !== cliente.personaId) {
      setAviso('Hay un segundo cambio de garantía en la venta: es de la clienta del certificado. Quítalo antes de cambiar de cliente.');
      return false;
    }
    if (cambio && c.personaId !== cliente.personaId) {
      if (c.personaId && c.tipo !== 'publico') {
        reasignacionEnCurso.current = true;
        setReasignandoCambio(true);
        setAviso(`Reasignando el cambio físico a ${c.nombre}; se conservarán sus piezas…`);
        try {
          const r = await guardarCambio(db, { id: cambio.id, cliente: c, piezas: cambio.piezas }, perfil, equipoActual());
          if (r.error) {
            setAviso(`No se pudo reasignar el cambio físico a ${c.nombre}: ${r.error}`);
            return false;
          }
          setCambio({ id: r.id, piezas: cambio.piezas });
          setAviso(`Cambio físico reasignado a ${c.nombre}; se conservaron sus ${cambio.piezas.length} pieza(s).`);
        } finally {
          reasignacionEnCurso.current = false;
          setReasignandoCambio(false);
        }
      } else if (cambio.id) {
        setCambio(null);
        setAviso(`El cambio físico sigue abierto para ${cliente.nombre}; puedes retomarlo desde “Cambios abiertos”.`);
      }
    }
    setCliente(c);
    setNota(null);
    if (carrito.some(l => l.garantia)) setCarrito(cs => repartirGarantias(cs.map(l => garantiaParaCliente(l, c, productos))));
    // Las piezas de apartado son de su dueña: si cambia la clienta, se quitan.
    if (carrito.some(l => l.apartado && l.apartado.usuarioId !== c.personaId)) setCarrito(cs => cs.filter(l => !l.apartado || l.apartado.usuarioId === c.personaId));
    return true;
  }

  /** Apartado mandado desde Apartados: elige a la clienta y carga sus piezas. */
  async function cargarMandado(m: MandadoACaja) {
    const persona = personasCaja.estado === 'listo' ? personasCaja.personas.find(p => p.id === m.ventana.usuarioId) : undefined;
    if (!persona) { setAviso(`No encuentro a ${m.ventana.usuarioNombre} en Emprendedoras y Líderes: elígela a mano.`); return; }
    if (cliente.personaId !== persona.id && !(await cambiarCliente(clienteDesdePersona(persona, nombreCompleto(persona))))) return;
    setCarrito(cs => [...cs.filter(l => l.apartado?.ventanaId !== m.ventana.id), ...m.piezas.map(p => lineaDeApartado(m.ventana, p, true, etiquetaDeProducto(productos, p.productoId)))]);
    setAviso(null);
  }
  async function quitarMandado(m: MandadoACaja) {
    const r = await ejecutarAccion(db, {
      ventanaId: m.ventana.id,
      accion: a => (a ? { ok: true, ventana: { ...a, porCobrarEnCaja: null }, efectos: { actividad: { accion: 'quitar_de_caja', descripcion: `Se quitó de la caja el apartado de ${a.usuarioNombre}` } } } : { ok: false, error: 'Ese apartado ya no existe.' })
    }, perfil, equipoActual());
    if (!r.ok) setAviso(r.error);
  }
  const productos = catalogo.estado === 'listo' ? catalogo.productos : [];
  const personasCaja = usePersonas();
  // Tarjeta virtual escaneada en el buscador de productos: elige a la e/l.
  function tarjetaEscaneada(texto: string) {
    if (personasCaja.estado !== 'listo') { setAviso('Todavía se están cargando las emprendedoras; vuelve a escanear en un momento.'); return; }
    const r = personaDeTarjeta(personasCaja.personas, texto);
    if (!r) return;
    if ('error' in r) { setAviso(r.error); return; }
    void cambiarCliente(clienteDesdePersona(r.persona, nombreCompleto(r.persona))).then(cambioCliente => {
      if (cambioCliente) setAviso(`Clienta: ${nombreCompleto(r.persona)} (${r.persona.usuario}) — precio de ${r.persona.tipo === 'lider' ? 'líder' : 'emprendedora'}.`);
    });
  }

  // Si la caja de este equipo se desactivó (o ya no existe), pasa a la primera activa.
  // Nunca mientras tiene su turno abierto: con turno abierto no se puede desactivar.
  const cajaValida = cajaDelEquipo(configCajas, caja, cajasCargadas());
  useEffect(() => {
    if (cajaValida !== caja && !reasignandoCambio) elegirCaja(cajaValida);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cajaValida, caja]);

  function elegirCaja(c: IdCaja) {
    setCaja(c);
    try {
      localStorage.setItem(CLAVE_CAJA, c);
    } catch {
      /* noop */
    }
  }

  // Carrito al día entre dos escaneos seguidos (antes de que se vuelva a pintar).
  const carritoAhora = useRef(carrito);
  carritoAhora.current = carrito;
  useEffect(() => { if (!carrito.length) setQCuenta(''); }, [carrito.length]);

  /**
   * Se escaneó un código: si la e/l elegida tiene esa pieza en sus apartados (y
   * no está ya en el cobro), entra como su pieza de apartado (lo que falta), igual
   * que "Agregar al cobro". Si no, false y se vende normal (como siempre).
   */
  function escaneoDeApartado(productoId: string, varianteId: string | null): boolean {
    if (cliente.tipo === 'publico') return false;
    const x = piezaApartadaPorEscaneo(apartadosClienta, carritoAhora.current, productoId, varianteId);
    if (!x) return false;
    const l = lineaDeApartado(x.ventana, x.pieza, true, etiquetaDeProducto(productos, x.pieza.productoId));
    carritoAhora.current = [...carritoAhora.current, l];
    setCarrito(cs => (cs.some(c => c.clave === l.clave) ? cs : [...cs, l]));
    sonar('aceptado');
    setAviso(null);
    setNota(`Se agregó de su apartado: ${x.pieza.producto}${x.pieza.variante ? ` · ${x.pieza.variante}` : ''} (falta ${dinero(x.pieza.saldo)})`);
    return true;
  }

  function agregar(l: LineaCarrito) {
    setNota(null);
    const r = agregarLinea(carrito, l);
    const ap = r.error ? undefined : enApartado([l])[0];
    sonar(r.error || ap?.mismaPersona ? 'error' : 'aceptado');
    // La última pieza escaneada se muestra hasta arriba (la lista se ve al revés).
    const lista = r.error ? r.carrito : [...r.carrito.filter(x => x.clave !== l.clave), ...r.carrito.filter(x => x.clave === l.clave)];
    setCarrito(lista);
    setAviso(r.error ?? (ap ? textoPiezaEnApartado(ap) : null));
  }
  const [precioDe, setPrecioDe] = useState<string | null>(null);

  const [modo, setModo] = useState<'cobrar' | 'corte' | 'concesiones'>('cobrar');

  /** Deja vacía la venta de la pestaña activa. */
  function vaciar() {
    ventas.actualizar(v => ({ ...v, carrito: [], cliente: PUBLICO_GENERAL, cambio: null }));
    setAviso(null);
  }

  /** Ya se cobró: se cierra la pestaña de esa venta. */
  function terminarVenta() {
    setTicket(null);
    setAviso(null);
  }

  const pantallaCompleta = modo === 'cobrar' && cajaAbierta && completa;
  function salir() {
    setCompleta(false);
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
  }
  function pantallaNavegador() {
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
    else void document.documentElement.requestFullscreen?.().catch(() => {});
  }

  const pestanas = (
    <nav className="pestanas-venta" aria-label="Ventas abiertas">
      {ventas.ventas.map((v, i) => {
        const piezas = v.carrito.reduce((s, l) => s + l.cantidad, 0);
        return (
          <span key={v.id} className={v.id === ventas.activaId ? 'pestana-venta activa' : 'pestana-venta'}>
            <button className="pestana-elegir" disabled={reasignandoCambio} onClick={() => { ventas.elegir(v.id); setAviso(null); }} aria-current={v.id === ventas.activaId ? 'page' : undefined}>
              <span className="pestana-nombre">{nombrePestana(v, i)}</span>
              {(piezas > 0 || v.cambio) && <span className="pestana-cuenta">{piezas}{v.cambio ? ' + cambio' : ''}</span>}
            </button>
            {ventas.ventas.length > 1 && (
              <button
                className="pestana-cerrar"
                aria-label={`Cerrar ${nombrePestana(v, i)}`}
                disabled={reasignandoCambio}
                onClick={() => {
                  if (tieneAlgo(v) && !window.confirm(`¿Cerrar "${nombrePestana(v, i)}"? Se quitan sus artículos${v.cambio?.id ? ' (su cambio físico sigue guardado en "Cambios abiertos")' : ''}.`)) return;
                  ventas.cerrar(v.id);
                }}
              >
                ×
              </button>
            )}
          </span>
        );
      })}
      <button className="btn mini pestana-nueva" disabled={reasignandoCambio} onClick={() => { ventas.nueva(); setAviso(null); }}>+ Nueva venta</button>
    </nav>
  );

  const vistaCobro = (
    <>
      <AvisoCajasSinCerrar hoy={hoy} perfil={perfil} />
      {pestanas}
        <div className="vender-columnas">
          <div className="col-venta">
            <BuscadorProductos perfil={perfil} productos={productos} cargando={catalogo.estado === 'cargando'} enCarrito={carrito} onAgregar={agregar} onTarjeta={tarjetaEscaneada} onApartado={escaneoDeApartado} />
            <section className="panel-carrito" aria-label="Lo que lleva">
              <div className="panel-carrito-cabeza"><h2>Lo que lleva</h2><span className="chip neutro">{totales.piezas} pieza{totales.piezas === 1 ? '' : 's'}</span></div>
            {nota && <p className="aviso-ok" role="status">{nota}</p>}
            {totales.piezas >= PIEZAS_PARA_BUSCAR && (
              <div className="buscar-cuenta">
                <input type="text" placeholder="Buscar en la cuenta" aria-label="Buscar en la cuenta" value={qCuenta} onChange={e => setQCuenta(e.target.value)} />
                {qCuenta && <button type="button" className="btn mini" aria-label="Limpiar búsqueda en la cuenta" onClick={() => setQCuenta('')}>×</button>}
                {qCuenta.trim() && <span className="muted small">Mostrando {filtrarCuenta(carrito, qCuenta).length} de {carrito.length}</span>}
              </div>
            )}
            {carrito.length === 0 ? (
              <p className="muted vacio carrito-vacio">{cambio ? 'Agrega lo que se lleva, o cobra para guardar todo como saldo a favor.' : 'Agrega productos para empezar la venta.'}</p>
            ) : (
              <ul className="lineas">
                {qCuenta.trim() && !filtrarCuenta(carrito, qCuenta).length && <li className="muted small">Ninguna pieza de la cuenta coincide con «{qCuenta.trim()}».</li>}
                {filtrarCuenta([...carrito].reverse(), qCuenta).map(l => {
                  const pu = precioUnitario(l, cliente);
                  if (l.apartado) {
                    return (
                      <li key={l.clave} className="linea con-foto linea-apartado">
                        <span className="sin-foto" aria-hidden="true">⧗</span>
                        <div className="linea-desc">
                          <strong><span className="chip pendiente">Apartado</span> {l.descripcion.replace(/^Apartado · /, '')}</strong>
                          <span className="muted small">Lo que falta por pagar · ya se descontó del inventario al apartar</span>
                        </div>
                        <button className="btn mini" onClick={() => setCarrito(c => c.filter(x => x.clave !== l.clave))}>Quitar</button>
                        <strong className="linea-importe">{dinero(pu)}</strong>
                      </li>
                    );
                  }
                  if (l.garantia) {
                    return (
                      <li key={l.clave} className="linea con-foto">
                        <span className="sin-foto" aria-hidden="true">↺</span>
                        <div className="linea-desc">
                          <strong>Garantía · {l.descripcion}</strong>
                          <span className="muted small">Folio {l.garantia.folio} · {l.garantia.numero === 1 ? '1er' : '2º'} cambio · regresa {l.garantia.regresada.nombre} · se lleva una de {dinero(l.precioEtiqueta)}</span>
                        </div>
                        <button className="btn mini" onClick={() => setCarrito(c => c.filter(x => x.clave !== l.clave))}>Quitar</button>
                        <strong className="linea-importe">{dinero(pu)}</strong>
                      </li>
                    );
                  }
                  return (
                    <li key={l.clave} className="linea con-foto">
                      {(() => { const prod = productos.find(x => x.id === l.productoId); return prod ? <Miniatura producto={prod} /> : <span className="sin-foto" />; })()}
                      <div className="linea-desc">
                        <strong>{l.descripcion}</strong>
                        <span className="muted small">
                          {l.codigo && `${l.codigo} · `}
                          {pu !== l.precioEtiqueta && <s>{dinero(l.precioEtiqueta)}</s>} {dinero(pu)} c/u
                          {l.descuentoManual && <> · <span className="chip pendiente">{l.descuentoManual.precioFinal != null && descuentoManualPorPieza(l, cliente) > 0 ? `Precio con descuento −${dinero(descuentoManualPorPieza(l, cliente) * l.cantidad)}` : `−${l.descuentoManual.porcentaje}%`} {l.descuentoManual.motivo}</span></>}
                        </span>
                        {l.precioCambiado && <span className="chip pendiente">Precio cambiado: {l.precioCambiado.motivo}</span>}
                        <span className="en-linea">
                          {daDescuentos && <button className="btn mini enlace" onClick={() => setDescuentoDe(l.clave)}>{l.descuentoManual ? 'Cambiar descuento' : 'Descuento'}</button>}
                          {puedeCambiarPrecio(perfil) && !l.esServicio && <button className="btn mini enlace" onClick={() => setPrecioDe(l.clave)}>Cambiar precio</button>}
                        </span>
                      </div>
                      <div className="cantidad">
                        <button className="btn mini" aria-label="Quitar uno" onClick={() => { const r = cambiarCantidad(carrito, l.clave, l.cantidad - 1); setCarrito(r.carrito); setAviso(r.error ?? null); }}>−</button>
                        <span aria-label="Cantidad">{l.cantidad}</span>
                        <button className="btn mini" aria-label="Agregar uno" onClick={() => { const r = cambiarCantidad(carrito, l.clave, l.cantidad + 1); setCarrito(r.carrito); setAviso(r.error ?? null); }}>+</button>
                      </div>
                      <strong className="linea-importe">{dinero(pu * l.cantidad)}</strong>
                    </li>
                  );
                })}
              </ul>
            )}
            {carrito.length > 0 && <CampoCupon cupones={cupones} onCambio={setCupones} avisos={promos.avisos} />}
            </section>
          </div>
          <div className="panel-venta">
            <MandadosACaja mandados={mandados} onCargar={m => void cargarMandado(m)} onQuitar={m => void quitarMandado(m)} />
            <SelectorCliente cliente={cliente} onCambiar={cambiarCliente} deshabilitado={reasignandoCambio} />
            {hayApartados && (
              <label className="check se-lleva">
                <input type="checkbox" checked={seLleva} onChange={e => setSeLleva(e.target.checked)} /> Se lleva las piezas apartadas ahora
                {!seLleva && <span className="muted small"> (quedan en su bolsita, como hoy)</span>}
              </label>
            )}
            {aviso && <p className="error" role="alert">{aviso}</p>}
            {cambio && (
              <p className="nota-apartado small">
                Cambio físico: {cambio.piezas.length} pieza(s) · <strong>{dinero(aFavor)} a favor</strong>. Queda abierto hasta cerrar la venta.
              </p>
            )}
            <dl className="totales">
              <dt>Artículos</dt>
              <dd>{totales.piezas}</dd>
              {totales.descuentoMayoreo > 0 && (
                <>
                  <dt>Precio etiqueta</dt>
                  <dd>{dinero(totales.totalEtiqueta)}</dd>
                  <dt>Descuento mayoreo</dt>
                  <dd>−{dinero(totales.descuentoMayoreo)}</dd>
                </>
              )}
              {(totales.descuentoManual ?? 0) > 0 && (
                <>
                  <dt>Descuentos manuales</dt>
                  <dd>−{dinero(totales.descuentoManual!)}</dd>
                </>
              )}
              {promos.aplicadas.map(a => (
                <Fragment key={a.id}>
                  <dt className="promo-aplicada">{a.cupon ? `Cupón ${a.cupon}` : 'Promoción'}: {a.nombre}</dt>
                  <dd className="promo-aplicada">−{dinero(a.monto)}</dd>
                </Fragment>
              ))}
              <dt className="muted small">IVA incluido (16%)</dt>
              <dd className="muted small">{dinero(totales.iva)}</dd>
              <dt className="total">Total</dt>
              <dd className="total">{dinero(totales.total)}</dd>
              {depositoAplicado > 0 && (
                <>
                  <dt>Depósito de apartado</dt>
                  <dd>−{dinero(depositoAplicado)}</dd>
                </>
              )}
              {cambio && (
                <>
                  <dt>Cambio físico</dt>
                  <dd>−{dinero(Math.min(aFavor, totales.total))}</dd>
                  {aFavor > totales.total && (
                    <>
                      <dt>Queda a su favor</dt>
                      <dd>{dinero(aFavor - totales.total)}</dd>
                    </>
                  )}
                </>
              )}
              {saldo > 0 && (
                <>
                  <dt className="muted small">Saldo a favor guardado</dt>
                  <dd className="muted small">{dinero(saldo)}</dd>
                </>
              )}
            </dl>
            <AccionesModal>
              <button className="btn" onClick={() => { if (window.confirm('¿Vaciar la venta? Se quitarán todas las piezas y la clienta.')) vaciar(); }} disabled={!hayVenta || reasignandoCambio}>
                Vaciar
              </button>
              <button className="btn primario cobrar" onClick={intentarCobrar} disabled={!hayVenta || reasignandoCambio}>
                Cobrar {dinero(aplicarCreditos(Math.max(0, totales.total - depositoAplicado), aFavor, 0, false).porPagar)}
              </button>
            </AccionesModal>
            <div className="acciones-caja-mosaico">
              <span className="titulo-grupo">Cambios y garantías</span>
              <button className="btn-mosaico" disabled={reasignandoCambio} title={!cliente.personaId ? 'Puedes armarlo antes y elegir después a la emprendedora o líder' : undefined} onClick={() => setExtra('cambio')}>
                <Icono d="M4 7h11l-3-3M20 17H9l3 3" /> <span>Cambio físico</span>{cambio && <small>{dinero(aFavor)}</small>}
              </button>
              <button className="btn-mosaico" disabled={reasignandoCambio} onClick={() => setExtra('abiertos')}>
                <Icono d="M4 6h16M4 12h16M4 18h10" /> <span>Cambios abiertos</span>{cambiosAbiertos?.length ? <small>{cambiosAbiertos.length}</small> : null}
              </button>
              <button className="btn-mosaico" disabled={reasignandoCambio} onClick={() => setExtra('garantia')}>
                <Icono d="M12 3l7 3v6c0 4-3 7-7 9-4-2-7-5-7-9V6z" /> <span>Garantía</span>
              </button>
              <button className="btn-mosaico" onClick={() => setExtra('regresar')}>
                <Icono d="M9 14L4 9l5-5M4 9h11a5 5 0 010 10h-3" /> <span>Regresar al inventario</span>{porRegresar?.length ? <small>{porRegresar.length}</small> : null}
              </button>
              <span className="titulo-grupo">Caja y ticket</span>
              <button className="btn-mosaico" onClick={() => setExtra('tickets')}>
                <Icono d="M7 3h10v18l-2-1-2 1-2-1-2 1-2-1zM10 8h4M10 12h4M10 16h2" /> <span>Tickets de hoy</span>{ventasDia.estado === 'listo' && ventasDia.ventas.length ? <small>{ventasDia.ventas.filter(v => v.estado !== 'cancelada').length}</small> : null}
              </button>
              {daDescuentos && (
                <button className="btn-mosaico" disabled={!carrito.some(l => !l.garantia)} onClick={() => setDescuentoDe('todas')}>
                  <Icono d="M19 5L5 19M7 7h.01M17 17h.01" /> <span>Descuento al ticket</span>
                </button>
              )}
              {cliente.personaId && (
                <button className="btn-mosaico" onClick={() => setExtra('saldo')}>
                  <Icono d="M12 3v18M17 7H9.5a3 3 0 000 6h5a3 3 0 010 6H6" /> <span>Saldo a favor</span>{saldo > 0 ? <small>{dinero(saldo)}</small> : null}
                </button>
              )}
              <BotonesVentaEspecial rol={perfil.rol} cliente={cliente} onElegir={setEspecial} />
              <button className="btn-mosaico" disabled={!hayVenta} onClick={() => setParaImprimir(<TicketPresupuesto promos={promos} cliente={cliente} carrito={carrito} cambio={cambio?.piezas ?? []} saldo={saldo} ancho={anchoGuardado()} />)}>
                <Icono d="M7 3h10v18l-2-1-2 1-2-1-2 1-2-1zM10 8h4M10 12h4" /> <span>Ticket falso</span>
              </button>
              <button className="btn-mosaico" onClick={() => setExtra('retiro')}>
                <Icono d="M3 7h18v10H3zM12 10v4M7 12h.01M17 12h.01" /> <span>Retiro de efectivo</span>
              </button>
              <button className="btn-mosaico" onClick={() => setExtra('deposito')}>
                <Icono d="M3 11v8h18v-8M12 3v10M8 9l4 4 4-4" /> <span>Depósito de efectivo</span>
              </button>
            </div>
            {/* Apartados de la e/l elegida: abajo de los botones de caja (pedido de Camila 30-dic). */}
            {cliente.tipo !== 'publico' && <ApartadosDeClienta nombre={cliente.nombre} grupos={apartadosClienta} carrito={carrito} onAgregar={ls => { setCarrito(cs => [...cs, ...ls]); sonar('aceptado'); }} />}
          </div>
        </div>
    </>
  );

  return (
    <section className="vender">
      {pantallaCompleta && (
        <div className="caja-completa">
          <div className="barra-caja">
            <div className="barra-caja-info">
              <strong>{nombreCaja(caja)}</strong>
              {PILOTO && <span className="chip-piloto">PILOTO</span>}
              <span className="muted small">abierta por {turno!.abiertaPor.nombre} · {perfil.nombre}</span>
              {pagosPagina.length > 0 && (
                <button className="btn primario mini" onClick={() => setPagoAbierto(pagosPagina[0].id)}>
                  Pagos de la página ({pagosPagina.length})
                </button>
              )}
            </div>
            <AccionesModal>
              <button className="btn" onClick={pantallaNavegador} title="Pantalla completa del navegador (F11)">⛶</button>
              <button className="btn" onClick={salir}>Salir</button>
            </AccionesModal>
          </div>
          {vistaCobro}
        </div>
      )}
      <div className="encabezado-seccion con-accion">
        <div>
          <h1>Caja</h1>
          <p className="muted">
            {nombreCaja(caja)} ·{' '}
            {turnos.estado !== 'listo'
              ? 'consultando…'
              : cajaAbierta
                ? `abierta por ${turno!.abiertaPor.nombre} · fondo ${dinero(turno!.fondoInicial)}`
                : turno?.estado === 'cerrada'
                  ? 'cerrada hoy (ve el corte en «Corte del día»)'
                  : 'sin abrir hoy'}
          </p>
        </div>
        <nav className="pestanas" aria-label="Caja">
          <button className={modo === 'cobrar' ? 'nav-boton activo' : 'nav-boton'} onClick={() => setModo('cobrar')}>Cobrar</button>
          <button className={modo === 'corte' ? 'nav-boton activo' : 'nav-boton'} onClick={() => setModo('corte')}>Corte del día</button>
          <button className={modo === 'concesiones' ? 'nav-boton activo' : 'nav-boton'} onClick={() => setModo('concesiones')}>Concesiones</button>
          {onVerDocumentos && <button className="nav-boton" onClick={onVerDocumentos} title="Buscar, reimprimir o cancelar tickets (en Documentos)">Ventas</button>}
        </nav>
        <label className="campo-en-linea">
          <span>Este equipo es</span>
          <select value={caja} disabled={reasignandoCambio} onChange={e => elegirCaja(e.target.value)}>
            {activas.map(c => (
              <option key={c.id} value={c.id}>{c.nombre}</option>
            ))}
            {!activas.some(c => c.id === caja) && <option value={caja}>{nombreCaja(caja)}</option>}
          </select>
        </label>
      </div>

      {!cajaAbierta && <AvisoCajasSinCerrar hoy={hoy} perfil={perfil} />}
      {modo === 'corte' ? (
        <Corte perfil={perfil} />
      ) : modo === 'concesiones' ? (
        <Concesiones perfil={perfil} caja={caja} fechaDia={hoy} cajaAbierta={!!cajaAbierta} />
      ) : turnos.estado === 'listo' && !cajaAbierta ? (
        // Caja y venta en una sola pestaña: si la caja de este equipo no se
        // ha abierto hoy, aquí mismo se abre con su fondo inicial.
        <div className="cajas">
          <TarjetaCaja caja={caja} nombre={nombreCaja(caja)} turno={turno} hoy={hoy} perfil={perfil} />
        </div>
      ) : pantallaCompleta ? null : (
        <>
          {/* Fuera de la pantalla completa: el regreso a ella. */}
          <div className="acciones izq">
            <button className="btn primario" onClick={() => setCompleta(true)}>Cobrar en pantalla completa</button>
          </div>
          {vistaCobro}
        </>
      )}

      {bloqueo && (
        <PiezasEnApartado
          piezas={bloqueo}
          perfil={perfil}
          onCerrar={() => setBloqueo(null)}
          onSeguir={async motivo => {
            const ahora = new Date();
            const r = nuevoRegistroActividad(perfil, 'caja', 'cobrar_pieza_de_apartado',
              conOrigen(`Se cobró en caja ${bloqueo.length === 1 ? 'una pieza' : `${bloqueo.length} piezas`} que está${bloqueo.length === 1 ? '' : 'n'} en el apartado de ${bloqueo[0].dueña}: ${bloqueo.map(b => b.producto).join(', ')}. Motivo: ${motivo}`, equipoActual()), equipoActual(), ahora);
            try { await setDoc(doc(db, 'auditoria', r.id), r); } catch { return 'No se pudo guardar el motivo. Revisa la conexión.'; }
            setAutorizadas(x => new Set([...x, ...bloqueo.map(b => `${b.dueñaId}|${b.clave}`)]));
            setBloqueo(null);
            setCobrando(true);
            return null;
          }}
        />
      )}
      {cobrando && (
        <Cobro
          total={Math.max(0, Math.round((totales.total - depositoAplicado) * 100) / 100)}
          aFavor={aFavor}
          saldo={cliente.tipo !== 'publico' ? saldo : 0}
          puedeGuardarSaldo={cliente.tipo !== 'publico' && !!cliente.personaId}
          puedeConcesion={puedeUsarConcesion(perfil.rol)}
          deposito={depositos.some(d => d.disponible > 0) ? <DepositosEnCaja depositos={depositos} onUsar={(id, usar) => setCarrito(cs => conDeposito(cs, id, usar))} /> : null}
          onVerificacion={() => setParaImprimir(<TicketVerificacion cliente={cliente} carrito={conEtiquetaOriginal(carrito, productos)} cambio={cambio?.piezas ?? []} ancho={anchoGuardado()} />)}
          onCancelar={() => setCobrando(false)}
          onConfirmar={async (pagos, recibido, cambioEfectivo, comentarios, excedente) => {
            // El depósito del apartado (si se usa) va como su propio pago: sale en el ticket, no es dinero de hoy.
            const conDep = depositoAplicado > 0 ? [{ metodo: METODO_DEPOSITO, monto: depositoAplicado, referencia: null }, ...pagos.filter(p => p.monto > 0)] : pagos;
            const r = await registrarVenta(db, { caja, fechaDia: hoy, cliente, carrito, pagos: conDep, recibido, cambio: cambioEfectivo, excedente, perfil, equipo: equipoActual(), cambioId: cambio?.id ?? null, comentarios, promociones: promos.total > 0 ? { resultado: promos, cupones } : undefined, seLlevaApartados: seLleva });
            if (!r.ok) {
              if (r.preciosDesactualizados) {
                setRevisionPrecios(r.preciosDesactualizados);
                setCobrando(false);
                return null;
              }
              return r.error;
            }
            setCobrando(false);
            // La venta ya quedó guardada: su pestaña se cierra en ese momento,
            // así no se puede volver a cobrar aunque se recargue la página.
            ventas.cerrar(ventas.activaId);
            setTicket(r.venta);
            return null;
          }}
        />
      )}
      {revisionPrecios && (
        <MarcoModal titulo="Revisar precios vigentes" onCerrar={() => setRevisionPrecios(null)}>
          <p>El catálogo cambió mientras preparabas esta venta. No se guardó ni se cobró nada. Revisa los precios vigentes; al continuar se actualizará únicamente esta venta y tendrás que confirmar de nuevo el total y los pagos.</p>
          <ul className="lista-simple">
            {revisionPrecios.map(c => (
              <li key={c.clave}>
                <strong>{c.nombre}{c.variante ? ` · ${c.variante}` : ''}</strong>
                <div>{dinero(c.precioAnterior)} → <strong>{dinero(c.precioVigente)}</strong> por pieza</div>
                {puedeCambiarPrecio(perfil) && !c.esGarantia && <button type="button" className="btn mini" onClick={() => {
                  setCarrito(actual => aplicarPreciosVigentesAlCarrito(actual, cliente, revisionPrecios));
                  setRevisionPrecios(null);
                  setPrecioDe(c.clave);
                }}>Ajustar esta pieza en la venta</button>}
              </li>
            ))}
          </ul>
          <AccionesModal>
            <button type="button" className="btn" onClick={() => setRevisionPrecios(null)}>Volver a la venta</button>
            <button type="button" className="btn primario" onClick={() => {
              setCarrito(actual => aplicarPreciosVigentesAlCarrito(actual, cliente, revisionPrecios));
              setRevisionPrecios(null);
              setCobrando(true);
            }}>Usar precios vigentes y volver a cobrar</button>
          </AccionesModal>
        </MarcoModal>
      )}
      {ticket && <VentaTerminada venta={ticket} perfil={perfil} onNueva={terminarVenta} />}
      {pagoActual && !ticketPagina && (
        <TerminarPagoPagina
          p={pagoActual}
          caja={caja}
          perfil={perfil}
          otros={pagosPagina.filter(x => x.id !== pagoActual.id)}
          onOtro={id => setPagoAbierto(id)}
          onDespues={() => { setPospuestos(x => new Set([...x, pagoActual.id])); setPagoAbierto(null); }}
          onListo={v => { setPagoAbierto(null); setTicketPagina(v); }}
        />
      )}
      {especial && cajaAbierta && (
        <VentaEspecialModal
          tipo={especial}
          caja={caja}
          hoy={hoy}
          cliente={cliente}
          saldo={cliente.tipo !== 'publico' ? saldo : 0}
          perfil={perfil}
          onCerrar={() => setEspecial(null)}
          // Ticket aparte: la venta que se estaba armando sigue igual.
          onListo={v => { setEspecial(null); setTicketPagina(v); }}
        />
      )}
      {ticketPagina && <VentaTerminada venta={ticketPagina} perfil={perfil} textoListo="Listo" onNueva={() => setTicketPagina(null)} />}
      {extra === 'cambio' && (
        <CambioFisicoModal
          cliente={cliente}
          inicial={cambio ?? { id: null, piezas: [] }}
          productos={productos}
          perfil={perfil}
          onCerrar={() => setExtra(null)}
          onGuardado={c => { setCambio(c); setExtra(null); }}
          onImprimir={piezas => setParaImprimir(<TicketPresupuesto promos={promos} cliente={cliente} carrito={carrito} cambio={piezas} saldo={saldo} ancho={anchoGuardado()} />)}
        />
      )}
      {extra === 'regresar' && <RegresarInventarioModal perfil={perfil} onCerrar={() => setExtra(null)} />}
      {extra === 'tickets' && (
        <TicketsDeHoy ventas={ventasDia.estado === 'listo' ? ventasDia.ventas : ventasDia.estado === 'error' ? [] : null} caja={caja} hoy={hoy} perfil={perfil} onCerrar={() => setExtra(null)} />
      )}
      {extra === 'retiro' && !pideRetiro && (
        <Movimiento caja={caja} fecha={hoy} perfil={perfil} soloRetiro onCerrar={() => setExtra(null)} onListo={m => { setExtra(null); setAviso(m); }} />
      )}
      {extra === 'deposito' && !pideRetiro && (
        <Movimiento caja={caja} fecha={hoy} perfil={perfil} solo="ingreso" onCerrar={() => setExtra(null)} onListo={m => { setExtra(null); setAviso(m); }} />
      )}
      {pideRetiro && !ticket && !ticketPagina && !especial && (
        <Movimiento
          key={`retiro-${Math.round(efectivoEsperado)}`}
          caja={caja}
          fecha={hoy}
          perfil={perfil}
          soloRetiro
          obligatorio
          montoInicial={String(Math.round((efectivoEsperado - dejarEnCaja) * 100) / 100)}
          motivoInicial="Retiro de efectivo (exceso en caja)"
          aviso={`En ${nombreCaja(caja)} debería haber ${dinero(efectivoEsperado)} en efectivo. Retira lo que pase de ${dinero(dejarEnCaja)} y regístralo para seguir cobrando.`}
          onCerrar={() => {}}
          onListo={m => setAviso(m)}
        />
      )}
      {extra === 'abiertos' && (
        <CambiosAbiertosModal
          cambios={cambiosAbiertos ?? []}
          perfil={perfil}
          onCerrar={() => setExtra(null)}
          onRetomar={c => {
            if (carrito.length && c.personaId !== cliente.personaId) {
              setAviso(`La venta en curso es de otra persona. Cóbrala o vacíala antes de retomar el cambio de ${c.cliente.nombre}.`);
            } else {
              setCliente(c.cliente);
              setCambio({ id: c.id, piezas: c.piezas });
              setAviso(null);
            }
            setExtra(null);
          }}
        />
      )}
      {extra === 'garantia' && (
        <GarantiaModal
          cliente={cliente}
          productos={productos}
          onCerrar={() => setExtra(null)}
          onAgregar={(ls, clienteG) => {
            if (clienteG.personaId !== cliente.personaId) {
              if (carrito.length || cambio) return `Esta garantía es de ${clienteG.nombre}. Cobra o vacía la venta en curso primero.`;
              setCliente(clienteG);
            }
            if (carrito.some(x => x.garantia && ls.some(l => l.garantia?.folio === x.garantia!.folio))) return 'Esa garantía ya está en la venta.';
            setCarrito(c => [...c, ...ls]);
            setExtra(null);
            return null;
          }}
        />
      )}
      {descuentoDe && (() => {
        const linea = descuentoDe === 'todas' ? null : carrito.find(l => l.clave === descuentoDe);
        if (descuentoDe !== 'todas' && !linea) return null;
        return (
          <ModalDescuento
            titulo={linea ? `Descuento: ${linea.descripcion}` : 'Descuento a todo el ticket'}
            actual={linea?.descuentoManual ?? null}
            precioActual={linea ? precioSinManual(linea, cliente) : totalSinManual(carrito, cliente)}
            todaLaCompra={!linea}
            esMayoreo={cliente.tipo !== 'publico'}
            por={perfil.nombre}
            onCerrar={() => setDescuentoDe(null)}
            onAplicar={d => { setCarrito(c => aplicarDescuento(c, linea ? [linea.clave] : 'todas', d)); setDescuentoDe(null); }}
            onPrecio={(precio, motivo) => {
              if (linea) {
                setCarrito(c => aplicarDescuento(c, [linea.clave], descuentoPorPrecio(precio, precioSinManual(linea, cliente), motivo, perfil.nombre)));
              } else {
                const r = repartirPrecioFinal(carrito, cliente, precio, motivo, perfil.nombre);
                if (!r.ok) return r.error;
                setCarrito(r.carrito);
              }
              setDescuentoDe(null);
              return null;
            }}
          />
        );
      })()}
      {precioDe && (() => {
        const l = carrito.find(x => x.clave === precioDe);
        if (!l) return null;
        return (
          <CambiarPrecio linea={l} precioActual={precioOriginal(l, cliente)} onCerrar={() => setPrecioDe(null)}
            onQuitar={l.precioCambiado ? () => { setCarrito(c => c.map(x => { if (x.clave !== precioDe) return x; const { precioCambiado: _, ...resto } = x; return resto; })); setPrecioDe(null); } : undefined}
            onAplicar={(precio, motivo) => { setCarrito(c => c.map(x => (x.clave === precioDe ? { ...x, precioCambiado: { precio, antes: precioOriginal(x, cliente), motivo, por: perfil.nombre } } : x))); setPrecioDe(null); }} />
        );
      })()}
      {extra === 'saldo' && cliente.personaId && (
        <SaldoAFavorModal cliente={cliente} saldo={saldo} perfil={perfil} onImprimir={t => setParaImprimir(t)} onCerrar={() => setExtra(null)} />
      )}
      <div className="ticket-impresion" aria-hidden="true">{paraImprimir}</div>
    </section>
  );
}

// ------------------------------------------------------------ productos

/** Pieza agotada en la caja: se avisa y, si se puede, se ingresa al stock para venderla (nunca queda en negativo). */
function SinExistencia({ producto, perfil, onCerrar, onIngresado }: { producto: Producto; perfil: PerfilUsuario; onCerrar: () => void; onIngresado: (varianteId: string, n: number) => void }) {
  const [varianteId, setVarianteId] = useState(producto.variantes[0]?.id ?? '');
  const [cantidad, setCantidad] = useState('1');
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const puede = puedeMoverStock(perfil);
  async function ingresar() {
    const n = Number(cantidad);
    if (!Number.isInteger(n) || n < 1) { setError('Escribe cuántas piezas ingresas (1 o más).'); return; }
    setGuardando(true); setError(null);
    const e = await moverStock(db, { productoId: producto.id, varianteId, tipo: 'entrada', cambio: { sumar: n }, nota: 'Ingresada desde la caja para venderla' }, perfil, equipoActual());
    setGuardando(false);
    if (e) setError(e);
    else onIngresado(varianteId, n);
  }
  return (
    <div className="aviso-sin-stock" role="alert">
      <p><strong>Ya no hay stock de este producto</strong>: {producto.nombre}{producto.codigo ? ` (${producto.codigo})` : ''}.{' '}
        {puede ? 'Si deseas venderlo, ingrésalo al stock.' : 'Para venderlo, pide a Encargado o Administración que lo ingrese al stock.'}</p>
      {puede && (
        <div className="fila-sin-stock">
          {producto.variantes.length > 1 && (
            <select value={varianteId} onChange={e => setVarianteId(e.target.value)} aria-label="Variante">
              {producto.variantes.map(v => <option key={v.id} value={v.id}>{etiquetaVariante(v)}</option>)}
            </select>
          )}
          <input type="number" min={1} step={1} inputMode="numeric" value={cantidad} onChange={e => setCantidad(e.target.value)} aria-label="Piezas a ingresar" />
          <button type="button" className="btn primario" disabled={guardando} onClick={() => void ingresar()}>{guardando ? 'Ingresando…' : 'Ingresar al stock y vender'}</button>
        </div>
      )}
      {error && <p className="error">{error}</p>}
      <button type="button" className="btn mini" onClick={onCerrar} disabled={guardando}>Cerrar</button>
    </div>
  );
}

function Icono({ d }: { d: string }) {
  return <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} /></svg>;
}

function BuscadorProductos({
  perfil,
  productos,
  cargando,
  enCarrito,
  onAgregar,
  onTarjeta,
  onApartado
}: {
  perfil: PerfilUsuario;
  productos: Producto[];
  cargando: boolean;
  enCarrito: LineaCarrito[];
  onAgregar: (l: LineaCarrito) => void;
  /** Se escaneó la tarjeta virtual de una e/l en el buscador de productos. */
  onTarjeta?: (texto: string) => void;
  /** Código escaneado: si es una pieza de los apartados de la e/l elegida, la agrega como apartado y da true. */
  onApartado?: (productoId: string, varianteId: string | null) => boolean;
}) {
  const [q, setQ] = useState('');
  // Encargado no ve existencias: vende aunque esté en 0 (queda en negativo y se avisa a Admin).
  const sinLimite = perfil.rol === 'encargado';
  const [elegir, setElegir] = useState<Producto | null>(null);
  const [servicio, setServicio] = useState(false);
  const [sinExistencia, setSinExistencia] = useState<Producto | null>(null);
  // Artículo nuevo desde la caja (con el código que no se encontró, si lo hay).
  const [alta, setAlta] = useState<string | null>(null);
  const [noEncontrado, setNoEncontrado] = useState<string | null>(null);
  // Código de anillo con una talla que no está dada de alta.
  const [faltaTalla, setFaltaTalla] = useState<TallaFaltante<Producto> | null>(null);
  // El mismo código en dos o más productos: se pregunta cuál.
  const [repetidos, setRepetidos] = useState<CoincidenciaCodigo<Producto>[]>([]);
  const puedeAlta = puedeAltaDesdeCaja(perfil);
  const entrada = useRef<HTMLInputElement>(null);

  const resultados = useMemo(() => {
    const t = normal(q);
    const lista = t ? productos.filter(p => normal(`${p.nombre} ${p.nombreNoem} ${textoCodigos(p)} ${p.categoria}`).includes(t)) : productos;
    const venta = (p: Producto) => sinLimite || stockTotal(p) > 0 || p.servicio === true;
    // Al buscar también salen (al final) las piezas agotadas, para poder ingresarlas al stock y venderlas.
    return [...lista.filter(venta), ...(t ? lista.filter(p => !venta(p)) : [])].slice(0, 40);
  }, [productos, q]);

  function tomar(p: Producto, varianteId: string | null = null) {
    // Código propio de una variante: se agrega esa variante directo, sin elegir talla.
    const v = varianteId ? p.variantes.find(x => x.id === varianteId) : null;
    if (v && !p.servicio) {
      if (sinLimite) { setSinExistencia(null); onAgregar({ ...lineaDeProducto(p, v.id), disponible: null }); return; }
      if (v.stock > 0) { setSinExistencia(null); onAgregar(lineaDeProducto(p, v.id)); return; }
      sonar('advertencia'); setSinExistencia(p); return;
    }
    // Servicios del inventario (reparaciones): se cobran sin existencia.
    if (p.servicio) { setSinExistencia(null); onAgregar(lineaDeProducto(p, p.variantes[0].id)); return; }
    if (sinLimite) {
      setSinExistencia(null);
      if (p.variantes.length === 1) onAgregar({ ...lineaDeProducto(p, p.variantes[0].id), disponible: null });
      else { sonar('advertencia'); setElegir(p); }
      return;
    }
    const conStock = p.variantes.filter(v => v.stock > 0);
    // Escaneado o escrito con todo agotado: nunca se vende en negativo; se ofrece ingresarlo al stock.
    if (!conStock.length) { sonar('advertencia'); setSinExistencia(p); return; }
    setSinExistencia(null);
    if (conStock.length === 1 && p.variantes.length === 1) onAgregar(lineaDeProducto(p, conStock[0].id));
    else { sonar('advertencia'); setElegir(p); }
  }

  // Lector de QR o código de barras tipo teclado: escribe el código y da Enter.
  function alEnviar(e: FormEvent) {
    e.preventDefault();
    if (usuarioDeTarjeta(q) && onTarjeta) { onTarjeta(q); setQ(''); entrada.current?.focus(); return; }
    const todas = coincidenciasPorCodigo(productos, q);
    const exacto = todas.length === 1 ? todas[0] : null;
    const falta = todas.length ? null : tallaFaltante(productos, q);
    setFaltaTalla(falta);
    setRepetidos(todas.length > 1 ? todas : []);
    if (todas.length > 1) {
      sonar('advertencia');
      setQ('');
    } else if (exacto) {
      if (!onApartado?.(exacto.producto.id, exacto.varianteId)) tomar(exacto.producto, exacto.varianteId);
      setQ('');
    } else if (falta) {
      sonar('advertencia');
      setQ('');
    } else if (resultados.length === 1) {
      tomar(resultados[0]);
      setQ('');
    } else if (q.trim() && !resultados.length) {
      sonar('error');
      setNoEncontrado(q.trim());
    }
    entrada.current?.focus();
  }

  // QR leído con la cámara: si es el código de un producto se agrega; si
  // no, queda escrito en el buscador para ver qué hay parecido.
  function alEscanear(texto: string) {
    if (usuarioDeTarjeta(texto) && onTarjeta) { onTarjeta(texto); setQ(''); return; }
    const todas = coincidenciasPorCodigo(productos, limpiarCodigo(texto));
    const exacto = todas.length === 1 ? todas[0] : null;
    const falta = todas.length ? null : tallaFaltante(productos, limpiarCodigo(texto));
    setFaltaTalla(falta);
    setRepetidos(todas.length > 1 ? todas : []);
    if (todas.length > 1) {
      sonar('advertencia');
      setQ('');
    } else if (exacto) {
      if (!onApartado?.(exacto.producto.id, exacto.varianteId)) tomar(exacto.producto, exacto.varianteId);
      setQ('');
    } else if (falta) {
      sonar('advertencia');
      setQ('');
    } else {
      sonar('error');
      setQ(limpiarCodigo(texto));
      setNoEncontrado(limpiarCodigo(texto));
    }
    entrada.current?.focus();
  }

  const cantidadEnCarrito = (p: Producto) => enCarrito.filter(l => l.productoId === p.id).reduce((s, l) => s + l.cantidad, 0);

  return (
    <div className="panel-productos">
      <form onSubmit={alEnviar} className="buscador">
        <input
          ref={entrada}
          type="search"
          placeholder="Busca por nombre o código, o escanea la etiqueta"
          value={q}
          onChange={e => { setQ(e.target.value); setSinExistencia(null); setNoEncontrado(null); setFaltaTalla(null); setRepetidos([]); }}
          aria-label="Buscar producto"
          autoFocus
        />
        <BotonCamara titulo="Escanear artículo" onCodigo={alEscanear} />
        <BotonBuscarPorFoto productos={productos} onElegir={p => { tomar(p); setQ(''); entrada.current?.focus(); }} />
        <button type="button" className="btn" onClick={() => setServicio(true)}>
          + Servicio
        </button>
        {puedeAlta && <button type="button" className="btn" onClick={() => setAlta('')}>+ Artículo nuevo</button>}
      </form>
      {faltaTalla && <AvisoFaltaTalla falta={faltaTalla} perfil={perfil} onCerrar={() => { setFaltaTalla(null); entrada.current?.focus(); }} />}
      {repetidos.length > 0 && (
        <ElegirRepetido opciones={repetidos}
          onElegir={c => { setRepetidos([]); setQ(''); tomar(c.producto, c.varianteId); entrada.current?.focus(); }}
          onCerrar={() => { setRepetidos([]); entrada.current?.focus(); }} />
      )}
      {noEncontrado && (
        <div className="aviso-sin-stock" role="alert">
          <p><strong>No se encontró</strong> "{noEncontrado}" en el inventario.{puedeAlta ? ' ¿Es un artículo nuevo?' : ' Revisa el código o búscalo por nombre.'}</p>
          <span className="en-linea">
            {puedeAlta && <button type="button" className="btn primario" onClick={() => { setAlta(noEncontrado); setNoEncontrado(null); }}>Dar de alta este artículo</button>}
            <button type="button" className="btn mini" onClick={() => { setNoEncontrado(null); entrada.current?.focus(); }}>Cerrar</button>
          </span>
        </div>
      )}
      {alta !== null && (
        <AltaRapida codigo={alta} productos={productos} perfil={perfil}
          onCerrar={() => { setAlta(null); entrada.current?.focus(); }}
          onCreado={l => { onAgregar(l); setAlta(null); setQ(''); entrada.current?.focus(); }} />
      )}
      {sinExistencia && (
        <SinExistencia
          producto={sinExistencia}
          perfil={perfil}
          onCerrar={() => { setSinExistencia(null); entrada.current?.focus(); }}
          onIngresado={(varianteId, n) => {
            // El catálogo tarda un instante en traer la nueva existencia: la línea ya lleva lo que se ingresó.
            onAgregar({ ...lineaDeProducto(sinExistencia, varianteId), disponible: n });
            setSinExistencia(null);
            entrada.current?.focus();
          }}
        />
      )}
      {cargando ? (
        <p className="muted small">Cargando catálogo…</p>
      ) : !q.trim() ? null : (
        <ul className="lista-venta resultados-flotantes">
          {resultados.map(p => {
            const ya = cantidadEnCarrito(p);
            return (
              <li key={p.id}>
                <button className="item-venta" onClick={() => { tomar(p); setQ(''); entrada.current?.focus(); }}>
                  <Miniatura producto={p} />
                  <span className="item-texto">
                    <strong>{p.nombre}</strong>
                    <span className="muted small">{[p.codigo, p.colorOro].filter(Boolean).join(' · ')}</span>
                  </span>
                  <span className="item-precio">
                    {dinero(p.precioEtiqueta)}
                    <span className="muted small">{p.servicio ? 'servicio' : sinLimite ? '' : `${stockTotal(p)} disp.`}{ya ? `${sinLimite ? '' : ' · '}${ya} en venta` : ''}</span>
                  </span>
                </button>
              </li>
            );
          })}
          {!resultados.length && <li className="muted vacio">Ningún producto coincide con "{q}".</li>}
        </ul>
      )}

      {elegir && (
        <ElegirTalla producto={elegir} perfil={perfil} sinLimite={sinLimite}
          onCerrar={() => { setElegir(null); entrada.current?.focus(); }}
          onElegir={l => { onAgregar(l); setElegir(null); entrada.current?.focus(); }} />
      )}

      {servicio && (
        <FormServicio
          onCancelar={() => setServicio(false)}
          onAgregar={(desc, precio, tipo) => {
            onAgregar(lineaDeServicio(`${Date.now()}`, desc, precio, tipo));
            setServicio(false);
          }}
        />
      )}
    </div>
  );
}

function FormServicio({ onCancelar, onAgregar }: { onCancelar: () => void; onAgregar: (d: string, p: number, t: TipoServicio) => void }) {
  const [tipo, setTipo] = useState<TipoServicio>('reparacion');
  const [desc, setDesc] = useState('');
  const [precio, setPrecio] = useState('');
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="modal-fondo">
      <form
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-label="Agregar servicio"
        onSubmit={e => {
          e.preventDefault();
          const p = leerMonto(precio);
          if (!desc.trim()) return setError('Describe el servicio (ej. Grabado de nombre).');
          if (p === null || p <= 0) return setError('Escribe el precio.');
          onAgregar(desc.trim(), p, tipo);
        }}
      >
        <div className="modal-cabeza">
          <h2>Servicio o artículo libre</h2>
          <div className="modal-cabeza-botones"><div className="modal-ranura" /><button type="button" className="btn" onClick={onCancelar}>Cerrar sin guardar</button></div>
        </div>
        <p className="muted small">Grabado, reparación, ajuste… No descuenta inventario ni lleva descuento de mayoreo.</p>
        <label className="campo">
          <span>Tipo</span>
          <select value={tipo} onChange={e => setTipo(e.target.value as TipoServicio)}>
            {Object.entries(TIPOS_SERVICIO).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </label>
        {tipo === 'grabado' && <p className="muted small">El grabado no cuenta como compra de la emprendedora o líder.</p>}
        <label className="campo">
          <span>Descripción</span>
          <input value={desc} onChange={e => setDesc(e.target.value)} autoFocus />
        </label>
        <label className="campo">
          <span>Precio</span>
          <input inputMode="decimal" value={precio} onChange={e => setPrecio(e.target.value)} placeholder="0.00" />
        </label>
        {error && <p className="error" role="alert">{error}</p>}
        <AccionesModal>
          <button type="button" className="btn" onClick={onCancelar}>Cancelar</button>
          <button type="submit" className="btn primario">Agregar</button>
        </AccionesModal>
      </form>
    </div>
  );
}

// ------------------------------------------------------------ cliente

function SelectorCliente({ cliente, onCambiar, deshabilitado = false }: { cliente: ClienteVenta; onCambiar: (c: ClienteVenta) => void; deshabilitado?: boolean }) {
  const [buscando, setBuscando] = useState(false);
  const [q, setQ] = useState('');
  const [errorTarjeta, setErrorTarjeta] = useState<string | null>(null);
  const [sinAlta, setSinAlta] = useState<{ nombre: string; telefono: string; error: string | null } | null>(null);
  const personas = usePersonas();
  const resultados = personas.estado === 'listo' ? buscarPersonas(personas.personas, q.replace(/^\s*MWE\s*:/i, '')) : [];

  // Tarjeta virtual (QR "MWE:<usuario>") o usuario exacto: queda elegida al momento.
  function porTarjeta(texto: string): boolean {
    if (personas.estado !== 'listo') return false;
    const r = personaDeTarjeta(personas.personas, texto);
    if (!r) return false;
    if ('error' in r) { setErrorTarjeta(r.error); return true; }
    onCambiar(clienteDesdePersona(r.persona, nombreCompleto(r.persona)));
    setErrorTarjeta(null);
    setBuscando(false);
    setQ('');
    return true;
  }
  const camara = deshabilitado ? null : <BotonCamara conEntrada titulo="Escanear tarjeta de la emprendedora" etiqueta="Escanear tarjeta" className="btn mini" onCodigo={t => { if (!porTarjeta(t)) setErrorTarjeta('Ese QR no es una tarjeta de emprendedora o líder.'); }} />;

  if (!buscando) {
    return (
      <div className="cliente">
        <div className="cliente-actual">
          <span className="muted small">Cliente</span>
          <strong>
            {cliente.nombre}
            {cliente.membresia && <span className="muted"> · {cliente.membresia}</span>}
          </strong>
          {cliente.sinAlta && <span className="muted small">Tel. {cliente.sinAlta.telefono}</span>}
          {cliente.tipo !== 'publico' && <span className="chip ok">{cliente.sinAlta ? 'Emprendedora sin alta' : cliente.tipo === 'lider' ? 'Líder' : 'Emprendedora'} · precio mayoreo</span>}
        </div>
        <div className="selector-tipo-cliente" role="group" aria-label="Tipo de cliente">
          <button type="button" className={cliente.tipo === 'publico' ? 'seg activo' : 'seg'} aria-pressed={cliente.tipo === 'publico'} disabled={deshabilitado} onClick={() => onCambiar(PUBLICO_GENERAL)}>Público general</button>
          <button type="button" className={cliente.tipo !== 'publico' && !cliente.sinAlta ? 'seg activo' : 'seg'} aria-pressed={cliente.tipo !== 'publico' && !cliente.sinAlta} disabled={deshabilitado} onClick={() => setBuscando(true)}>
            {cliente.tipo !== 'publico' && !cliente.sinAlta ? 'Cambiar e/l' : 'Emprendedora / líder'}
          </button>
          <button type="button" className={cliente.sinAlta ? 'seg activo' : 'seg'} aria-pressed={!!cliente.sinAlta} disabled={deshabilitado} onClick={() => setSinAlta({ nombre: cliente.sinAlta ? cliente.nombre : '', telefono: cliente.sinAlta?.telefono ?? '', error: null })}>Mayoreo sin alta</button>
          {camara}
        </div>
        {errorTarjeta && <p className="error small" role="alert">{errorTarjeta}</p>}
        {sinAlta && (
          <MarcoModal
            titulo="Precio de mayoreo sin alta"
            onCerrar={() => setSinAlta(null)}
            onEnviar={e => {
              e.preventDefault();
              if (!sinAlta.nombre.trim()) return setSinAlta({ ...sinAlta, error: 'Escribe su nombre.' });
              if (sinAlta.telefono.replace(/\D/g, '').length < 10) return setSinAlta({ ...sinAlta, error: 'Escribe su teléfono a 10 dígitos.' });
              onCambiar(clienteSinAlta(sinAlta.nombre, sinAlta.telefono));
              setSinAlta(null);
            }}
          >
            <p className="muted small">Para una emprendedora que todavía no está dada de alta: lleva el descuento de mayoreo de cada pieza (60% oro, 40% acero…). Su nombre y teléfono quedan en el ticket. No cuenta para comisiones ni Plan MW hasta que tenga cuenta.</p>
            <label className="campo"><span>Nombre completo</span><input value={sinAlta.nombre} disabled={deshabilitado} onChange={e => setSinAlta({ ...sinAlta, nombre: e.target.value, error: null })} autoFocus /></label>
            <label className="campo"><span>Teléfono</span><input inputMode="tel" value={sinAlta.telefono} disabled={deshabilitado} onChange={e => setSinAlta({ ...sinAlta, telefono: e.target.value, error: null })} /></label>
            {sinAlta.error && <p className="error" role="alert">{sinAlta.error}</p>}
            <AccionesModal>
              <button type="button" className="btn" disabled={deshabilitado} onClick={() => setSinAlta(null)}>Cancelar</button>
              <button type="submit" className="btn primario" disabled={deshabilitado}>Aplicar mayoreo</button>
            </AccionesModal>
          </MarcoModal>
        )}
      </div>
    );
  }
  return (
    <div className="cliente buscando">
      <form className="en-linea" onSubmit={e => { e.preventDefault(); if (!deshabilitado && !porTarjeta(q) && resultados.length === 1) { onCambiar(clienteDesdePersona(resultados[0], nombreCompleto(resultados[0]))); setBuscando(false); setQ(''); } }}>
        <input
          type="search"
          placeholder="Nombre, membresía (MW0001), teléfono o escanea su tarjeta"
          value={q}
          disabled={deshabilitado}
          onChange={e => { setQ(e.target.value); setErrorTarjeta(null); }}
          autoFocus
          aria-label="Buscar emprendedora o líder"
        />
        {camara}
      </form>
      {errorTarjeta && <p className="error small" role="alert">{errorTarjeta}</p>}
      {personas.estado === 'error' && <p className="error">No se pudieron cargar las emprendedoras.</p>}
      <ul className="resultados-cliente">
        {resultados.map(p => (
          <li key={p.id}>
            <button
              className="btn ancho izq"
              disabled={deshabilitado}
              onClick={() => {
                onCambiar(clienteDesdePersona(p, nombreCompleto(p)));
                setBuscando(false);
                setQ('');
              }}
            >
              <strong>{nombreCompleto(p)}</strong>
              <span className="muted small">
                {p.tipo === 'lider' ? 'Líder' : 'Emprendedora'}
                {p.usuario && ` · ${p.usuario}`}
                {p.estado !== 'activa' && ` · ${p.estado}`}
              </span>
            </button>
          </li>
        ))}
        {q && personas.estado === 'listo' && !resultados.length && <li className="muted">Nadie coincide.</li>}
      </ul>
      <button className="btn mini" disabled={deshabilitado} onClick={() => setBuscando(false)}>Cancelar</button>
    </div>
  );
}

// ------------------------------------------------------------ cobro

export function Cobro({
  total: totalVenta,
  aFavor,
  saldo,
  puedeGuardarSaldo,
  puedeConcesion = false,
  deposito = null,
  onVerificacion,
  onCancelar,
  onConfirmar
}: {
  total: number;
  /** Valor del cambio físico de esta venta (0 si no hay). */
  aFavor: number;
  /** Saldo a favor guardado de la e/l (0 si es público general). */
  saldo: number;
  /** Solo Administración ve el método "Concesión" (crédito a nombre de la e/l). */
  puedeConcesion?: boolean;
  /** e/l con cuenta: lo que pague de más se puede guardar como saldo a favor. */
  puedeGuardarSaldo: boolean;
  /** Depósito del apartado: "¿usarlo? Sí / No" (o el aviso). Va arriba de los métodos de pago. */
  deposito?: ReactNode;
  onVerificacion: () => void;
  onCancelar: () => void;
  onConfirmar: (pagos: PagoRegistrado[], recibido: number, cambio: number, comentarios: string, excedente: number) => Promise<string | null>;
}) {
  const [comentarios, setComentarios] = useState('');
  const [excedenteASaldo, setExcedenteASaldo] = useState(false);
  const [usarSaldo, setUsarSaldo] = useState(saldo > 0);
  // Cuánto usar del saldo (una parte, si quieren): por omisión, todo lo que se puede.
  const maxSaldo = maximoSaldo(totalVenta, aFavor, saldo);
  const [montoSaldo, setMontoSaldo] = useState(() => (saldo > 0 ? String(maxSaldo) : ''));
  // El saldo puede llegar después de abrir el cobro: mientras el cajero no
  // toque la casilla ni el monto, sigue al saldo (antes se quedaba sin marcar).
  const tocoSaldo = useRef(false);
  useEffect(() => {
    if (tocoSaldo.current) return;
    setUsarSaldo(saldo > 0);
    setMontoSaldo(saldo > 0 ? String(maximoSaldo(totalVenta, aFavor, saldo)) : '');
  }, [saldo, totalVenta, aFavor]);
  const creditos = creditosDelCobro({ totalVenta, aFavor, saldo, usarSaldo, montoSaldo });
  const errorSaldo = usarSaldo && saldo > 0 ? errorSaldoParcial(montoSaldo, maxSaldo) : null;
  // Lo que falta después del cambio físico y el saldo: es lo que se cobra en dinero.
  const total = creditos.porPagar;
  // Empieza SIN método: al tocar uno se llena lo que falta (nada de "efectivo" por omisión).
  const [filas, setFilas] = useState<FilaCobro[]>([filaVacia()]);
  // Cambio raro (más de $1,000 o más del doble del total): se pide confirmarlo.
  const [avisoCambio, setAvisoCambio] = useState<{ cambio: number; recibido: number } | null>(null);
  const cambioConfirmado = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  // Si cambia lo que se cobra (p. ej. se usa o no el depósito del apartado),
  // lo que falta va en la primera fila al instante (las demás se quedan).
  const totalAntes = useRef(total);
  useEffect(() => {
    if (totalAntes.current === total) return;
    totalAntes.current = total;
    setFilas(fs => {
      const otros = fs.slice(1).reduce((x, f) => x + (leerMonto(f.monto) ?? 0), 0);
      const primera = Math.max(0, Math.round((total - otros) * 100) / 100);
      return fs.map((f, i) => (i === 0 && f.metodo ? { ...f, monto: String(primera) } : f));
    });
  }, [total]);

  useEffect(() => {
    const alTeclear = (e: KeyboardEvent) => e.key === 'Escape' && !enviando && onCancelar();
    window.addEventListener('keydown', alTeclear);
    return () => window.removeEventListener('keydown', alTeclear);
  }, [enviando, onCancelar]);

  // Sin nada que cobrar en dinero no se pide método (como antes: efectivo en 0).
  const conMetodo = total <= 0 || todasConMetodo(filas);
  // Solo se cobra con todas las filas con método (conMetodo); armarCobro recibe lo mismo que antes.
  const capturados: PagoCaptura[] = total <= 0
    ? [{ metodo: 'efectivo', monto: 0, referencia: '' }]
    : filas.map(f => ({ metodo: (f.metodo || 'efectivo') as MetodoPago, monto: f.metodo ? leerMonto(f.monto) ?? NaN : NaN, referencia: f.referencia }));
  // Resumen: una fila sin método no cuenta en lo recibido, pero no invalida las demás.
  const resumen = total <= 0 ? { recibido: 0, montosValidos: true, sinMetodo: [] as number[], diferencia: 0 } : resumenCobro(total, filas);
  const montosValidos = resumen.montosValidos;
  const recibido = resumen.recibido;
  const diferencia = resumen.diferencia;

  const cambiarFila = (i: number, cambio: Partial<FilaCobro>) => {
    cambioConfirmado.current = false;
    setAvisoCambio(null);
    setFilas(fs => fs.map((f, j) => (j === i ? { ...f, ...cambio } : f)));
  };
  const tocarMetodo = (i: number, m: MetodoPago) => {
    cambioConfirmado.current = false;
    setAvisoCambio(null);
    setError(null);
    setFilas(fs => elegirMetodo(fs, i, m, total));
  };

  async function confirmar(e: FormEvent) {
    e.preventDefault();
    // Sin método no se cobra (tampoco con Enter en el monto).
    if (!conMetodo) return setError(`Elige cómo paga en la lista (${resumen.sinMetodo.length === 1 ? `fila ${resumen.sinMetodo[0]}` : `filas ${resumen.sinMetodo.join(', ')}`}).`);
    if (!capturados.every(p => Number.isFinite(p.monto))) return setError('Revisa los montos: escribe cantidades como 500 o 1,250.50.');
    if (!montosValidos) return setError('Revisa los montos: escribe cantidades como 500 o 1,250.50.');
    if (filas.some(f => f.metodo === METODO_CONCESION) && !puedeGuardarSaldo) return setError('La concesión queda a nombre de una emprendedora o líder registrada: elige a la persona antes de cobrar.');
    // Mismo armado de siempre (cambio físico, saldo y demás pagos), con la parte del saldo que se eligió.
    const r = armarCobro({ totalVenta, aFavor, saldo, usarSaldo, montoSaldo, capturados, excedenteASaldo, puedeGuardarSaldo });
    if (!r.ok) return setError(r.error);
    setError(null);
    if (!cambioConfirmado.current && cambioRaro(recibido, total, r.cambio)) {
      setAvisoCambio({ cambio: r.cambio, recibido });
      return;
    }
    setAvisoCambio(null);
    setEnviando(true);
    const err = await onConfirmar(r.pagos, r.recibido, r.cambio, comentarios, r.excedente);
    setEnviando(false);
    if (err) setError(err);
  }

  return (
    <div className="modal-fondo">
      <form className="modal" role="dialog" aria-modal="true" aria-label="Cobrar" onSubmit={confirmar} noValidate>
        <div className="modal-cabeza">
          <h2>Cobrar {dinero(total)}</h2>
          <div className="modal-cabeza-botones"><div className="modal-ranura" /><button type="button" className="btn" onClick={onCancelar} disabled={enviando}>Cerrar sin guardar</button></div>
        </div>
        {deposito && <div className="deposito-cobro">{deposito}</div>}
        {(aFavor > 0 || saldo > 0) && (
          <dl className="totales">
            <dt>Total de la venta</dt>
            <dd>{dinero(totalVenta)}</dd>
            {creditos.usarCambio > 0 && (<><dt>Cambio físico</dt><dd>−{dinero(creditos.usarCambio)}</dd></>)}
            {creditos.sobrante > 0 && (<><dt>Se guarda como saldo a favor</dt><dd>{dinero(creditos.sobrante)}</dd></>)}
            {saldo > 0 && (
              <>
                <dt>
                  <label className="check">
                    <input type="checkbox" checked={usarSaldo} onChange={e => {
                      tocoSaldo.current = true;
                      setUsarSaldo(e.target.checked);
                      // Al marcarla vuelve a traer el máximo que se puede usar.
                      setMontoSaldo(String(maxSaldo));
                      const c = aplicarCreditos(totalVenta, aFavor, saldo, e.target.checked, maxSaldo);
                      setFilas(fs => [{ ...filaVacia(), metodo: fs[0]?.metodo ?? '', monto: fs[0]?.metodo ? String(c.porPagar) : '' }]);
                    }} /> Usar saldo a favor ({dinero(saldo)})
                  </label>
                </dt>
                <dd>{creditos.usarSaldo > 0 ? `−${dinero(creditos.usarSaldo)}` : ''}</dd>
                {usarSaldo && (
                  <dd className="saldo-parcial">
                    <CampoSaldoParcial valor={montoSaldo} maximo={maxSaldo} onCambio={v => {
                      tocoSaldo.current = true;
                      setMontoSaldo(v);
                      // Lo que falta en dinero se pone en la primera fila (las demás se quedan como están).
                      const c = creditosDelCobro({ totalVenta, aFavor, saldo, usarSaldo: true, montoSaldo: v });
                      setFilas(fs => {
                        const otros = fs.slice(1).reduce((x, f) => x + (leerMonto(f.monto) ?? 0), 0);
                        const primera = Math.max(0, Math.round((c.porPagar - otros) * 100) / 100);
                        return fs.map((f, i) => (i === 0 && f.metodo ? { ...f, monto: String(primera) } : f));
                      });
                    }} />
                  </dd>
                )}
              </>
            )}
          </dl>
        )}
        {total <= 0 && <p className="nota-apartado small">No hay nada que cobrar en dinero.</p>}
        {total > 0 && filas.map((f, i) => (
          <div key={i} className={f.metodo ? 'fila-pago' : 'fila-pago sin-metodo'}>
            <select value={f.metodo} onChange={e => { if (e.target.value) tocarMetodo(i, e.target.value as MetodoPago); }} aria-label={`Método de pago${filas.length > 1 ? ` (fila ${i + 1})` : ''}`}>
              <option value="" disabled>{ELIGE_COMO_PAGA}</option>
              {metodosCapturables().filter(m => m !== METODO_CONCESION || puedeConcesion).map(m => (
                <option key={m} value={m}>{nombreMetodo(m)}</option>
              ))}
            </select>
            <input inputMode="decimal" value={f.monto} disabled={!f.metodo} onChange={e => cambiarFila(i, { monto: e.target.value })} aria-label="Monto" placeholder="Monto" />
            {!f.metodo ? (
              <span className="muted small">Elige el método en la lista.</span>
            ) : f.metodo === METODO_TARJETA ? (
              <CampoTarjetaRegalo valor={f.referencia} falta={Math.max(0, Math.round((total - (recibido - (leerMonto(f.monto) ?? 0))) * 100) / 100)}
                onCodigo={t => cambiarFila(i, { referencia: t })} onMonto={m => cambiarFila(i, { monto: String(m) })} />
            ) : llevaReferencia(f.metodo) ? (
              <input value={f.referencia} onChange={e => cambiarFila(i, { referencia: e.target.value })} aria-label="Número de referencia" placeholder="Núm. de referencia *" />
            ) : (
              <span className="muted small">Si pagan con más, escribe lo recibido.</span>
            )}
            {filas.length > 1 && (
              <button type="button" className="btn mini" onClick={() => setFilas(fs => fs.filter((_, j) => j !== i))}>Quitar</button>
            )}
          </div>
        ))}
        {total > 0 && (
          <button
            type="button"
            className="btn"
            disabled={!todasConMetodo(filas)}
            onClick={() => setFilas(fs => [...fs, filaVacia()])}
          >
            + Otro método de pago
          </button>
        )}
        {filas.some(f => f.metodo === METODO_CONCESION) && (
          <p className="nota-apartado small">
            Concesión: {dinero(filas.filter(f => f.metodo === METODO_CONCESION).reduce((x, f) => x + (leerMonto(f.monto) ?? 0), 0))} quedan como crédito a nombre de la persona. No cuentan para Plan MW, comisiones ni rangos.
          </p>
        )}
        <p className={diferencia < 0 || !conMetodo ? 'resumen-cobro falta' : 'resumen-cobro'}>
          {textoResumenCobro(resumen, dinero) ?? (diferencia > 0 ? (excedenteASaldo && puedeGuardarSaldo ? `Pagó de más: ${dinero(diferencia)} a su saldo a favor` : `Cambio: ${dinero(diferencia)}`) : 'Pago exacto')}
        </p>
        {montosValidos && diferencia > 0 && puedeGuardarSaldo && (
          <label className="check">
            <input type="checkbox" checked={excedenteASaldo} onChange={e => setExcedenteASaldo(e.target.checked)} />
            {' '}Guardar lo que sobra ({dinero(diferencia)}) como saldo a favor (no se da cambio)
          </label>
        )}
        <label className="campo">
          <span>Comentarios (salen en el ticket)</span>
          <textarea rows={2} maxLength={300} value={comentarios} onChange={e => setComentarios(e.target.value)} placeholder="Opcional" />
        </label>
        {error && <p className="error" role="alert">{error}</p>}
        {avisoCambio && (
          <div className="aviso-cambio" role="alertdialog" aria-label="Revisa el cambio">
            <p><strong>{textoAvisoCambio(avisoCambio.cambio, avisoCambio.recibido, dinero)}</strong></p>
            <div className="acciones">
              <button type="button" className="btn primario" onClick={e => {
                cambioConfirmado.current = true;
                setAvisoCambio(null);
                (e.currentTarget.form as HTMLFormElement | null)?.requestSubmit();
              }}>Sí, está bien</button>
              <button type="button" className="btn" onClick={e => {
                setAvisoCambio(null);
                (e.currentTarget.form?.querySelector('.fila-pago input[aria-label="Monto"]') as HTMLInputElement | null)?.focus();
              }}>Corregir</button>
            </div>
          </div>
        )}
        {/* Arriba, junto a "Cerrar sin guardar": el ticket de verificación. */}
        <AccionesModal>
          <button type="button" className="btn primario" onClick={onVerificacion}>Imprimir ticket de verificación</button>
        </AccionesModal>
        {/* Abajo, al final de la ventana: Enter también confirma. */}
        <button type="submit" className="btn ancho boton-confirmar-cobro" disabled={enviando || !!errorSaldo || !conMetodo}>
          {enviando ? 'Registrando…' : 'Confirmar cobro'}
        </button>
      </form>
    </div>
  );
}

/** "Cuánto usar del saldo": una parte del saldo a favor; lo demás se cobra con otro método. */
export function CampoSaldoParcial({ valor, maximo, onCambio }: { valor: string; maximo: number; onCambio: (v: string) => void }) {
  const error = errorSaldoParcial(valor, maximo);
  return (
    <div className="campo-saldo-parcial">
      <label className="campo">
        <span>Cuánto usar del saldo</span>
        <input inputMode="decimal" value={valor} onChange={e => onCambio(e.target.value)} aria-label="Cuánto usar del saldo" aria-invalid={!!error} />
      </label>
      {error ? <p className="error small" role="alert">{error}</p> : <p className="muted small">Puedes usar solo una parte del saldo y cobrar el resto con otro método.</p>}
    </div>
  );
}

// ------------------------------------------------------------ ticket

/** Pago de la página mandado a esta caja: últimos pasos (transferencia con su referencia, editable) o dejarlo para después. */
function TerminarPagoPagina({ p, caja, perfil, otros, onOtro, onDespues, onListo }: {
  p: PedidoPagado; caja: IdCaja; perfil: PerfilUsuario; otros: PedidoPagado[];
  onOtro: (id: string) => void; onDespues: () => void; onListo: (v: VentaRegistrada) => void;
}) {
  const [ref, setRef] = useState(p.enCaja?.referencia ?? '');
  const { enviando, error, enviar } = useEnvio();
  const conSaldo = Math.min(p.total, Number(p.comprobante?.saldoSolicitado) || 0);
  const transferencia = p.enCaja?.monto ?? 0;
  const terminar = () => void enviar(async () => {
    const r = await terminarPagoEnCaja(db, p, caja, ref, perfil, equipoActual());
    if (!r.ok) return r.error;
    onListo(r.venta);
    return null;
  });
  return (
    <MarcoModal titulo={`Pago de la página · ${p.personaNombre}`} onCerrar={onDespues} enviando={enviando} sinConfirmar>
      <p className="muted small">Mandado por {p.enCaja?.por ?? 'el equipo'}{p.enCaja?.en ? ` a las ${new Date(p.enCaja.en).toLocaleTimeString('es-MX', { hour: 'numeric', minute: '2-digit' })}` : ''}. Ya está pagado: solo falta generar el ticket.</p>
      <ul className="lista-simple">
        {p.piezas.map(x => <li key={x.id}>{x.producto}{x.variante && x.variante !== 'Única' ? ` · ${x.variante}` : ''} <strong>{dinero(x.total)}</strong></li>)}
        {Number(p.envio) > 0 && <li>Envío <strong>{dinero(p.envio)}</strong></li>}
      </ul>
      <dl className="totales">
        <dt className="total">Total</dt><dd className="total">{dinero(p.total)}</dd>
        {conSaldo > 0 && <><dt>Saldo a favor</dt><dd>{dinero(conSaldo)}</dd></>}
        {transferencia > 0 && <><dt>Transferencia</dt><dd>{dinero(transferencia)}</dd></>}
      </dl>
      {transferencia > 0 && (
        <label className="campo">Referencia de la transferencia
          <input value={ref} onChange={e => setRef(e.target.value)} maxLength={60} data-sin-confirmar />
        </label>
      )}
      {otros.length > 0 && (
        <p className="small">También esperan: {otros.map(o => (
          <button key={o.id} type="button" className="btn mini" onClick={() => onOtro(o.id)}>{o.personaNombre}</button>
        ))}</p>
      )}
      {error && <p className="error" role="alert">{error}</p>}
      <AccionesModal>
        <button type="button" className="btn" onClick={onDespues} disabled={enviando}>Después</button>
        <button type="button" className="btn primario" onClick={terminar} disabled={enviando}>{enviando ? 'Generando…' : 'Terminar y generar ticket'}</button>
      </AccionesModal>
    </MarcoModal>
  );
}

function VentaTerminada({ venta: inicial, perfil, onNueva, textoListo = 'Nueva venta' }: { venta: VentaRegistrada; perfil: PerfilUsuario; onNueva: () => void; textoListo?: string }) {
  const [venta, setVenta] = useState(inicial);
  const [ancho, setAncho] = useState<AnchoTicket>(anchoGuardado);
  const [regresar, setRegresar] = useState(false);
  const [asignarComision, setAsignarComision] = useState(false);
  const ticketRef = useRef<HTMLDivElement>(null);
  const faltan = venta.cambioFisico ? piezasPorRegresar(venta.cambioFisico).length : 0;
  return (
    <div className="modal-fondo">
      <div className="modal modal-ticket" role="dialog" aria-modal="true" aria-label="Venta registrada">
        <div className="modal-cabeza">
          <h2>Venta {venta.folio}</h2>
          {venta.cambio > 0 && <span className="chip ok grande">Cambio: {dinero(venta.cambio)}</span>}
          <div className="modal-cabeza-botones"><div className="modal-ranura" /></div>
        </div>
        {venta.saldoAFavor && venta.saldoAFavor.guardado > 0 && (
          <p className="nota-apartado small">Se guardaron <strong>{dinero(venta.saldoAFavor.guardado)}</strong> de saldo a favor a nombre de {venta.cliente.nombre}. Su saldo: {dinero(venta.saldoAFavor.saldoFinal)}.</p>
        )}
        {venta.cambioFisico && (faltan > 0 ? (
          <button className="btn ancho" onClick={() => setRegresar(true)}>
            Regresar al inventario ({faltan} pieza{faltan === 1 ? '' : 's'} del cambio físico)
          </button>
        ) : venta.cambioFisico.piezas.some(p => p.productoId) ? (
          <p className="chip ok">Las piezas del cambio físico ya están a la venta.</p>
        ) : null)}
        {regresar && (
          <RegresarInventarioModal
            perfil={perfil}
            folio={venta.folio}
            onCerrar={() => setRegresar(false)}
            onListo={() => void leerVenta(db, venta.folio).then(v => v && setVenta(v))}
          />
        )}
        {venta.comisionesVenta?.length ? (
          <ResumenComisionVenta comisiones={venta.comisionesVenta} />
        ) : puedeEditarNomina(perfil) ? (
          <button type="button" className="btn ancho" onClick={() => setAsignarComision(true)}>Asignar comisión</button>
        ) : null}
        {asignarComision && (
          <ModalComisionVenta
            venta={venta}
            perfil={perfil}
            onCerrar={() => setAsignarComision(false)}
            onAsignada={comisiones => { setVenta(actual => ({ ...actual, comisionesVenta: comisiones })); setAsignarComision(false); }}
          />
        )}
        <div className="ticket-vista" ref={ticketRef}>
          <Ticket venta={venta} ancho={ancho} />
        </div>
        <AccionesModal>
          <button className="btn" onClick={async () => { await imprimirTicket(); setAncho(anchoGuardado()); }}>Imprimir ticket</button>
          <EnviarTicketWhatsapp venta={venta} ticket={ticketRef} ancho={ancho} subirAlMostrar soloAutomatico />
          <BotonTicketWhatsapp venta={venta} perfil={perfil} />
          <button className="btn primario" onClick={onNueva} autoFocus>{textoListo}</button>
        </AccionesModal>
      </div>
      <div className="ticket-impresion" aria-hidden="true">
        <Ticket venta={venta} ancho={ancho} />
      </div>
    </div>
  );
}

/** Cupones de promoción de la venta: escribir un código y quitarlo. */
function CampoCupon({ cupones, onCambio, avisos }: { cupones: string[]; onCambio: (c: string[]) => void; avisos: string[] }) {
  const [texto, setTexto] = useState('');
  const agregar = () => {
    const c = texto.trim().toUpperCase().replace(/\s+/g, '');
    if (c && !cupones.includes(c)) onCambio([...cupones, c]);
    setTexto('');
  };
  return (
    <div className="campo-cupon">
      <span className="en-linea">
        <input value={texto} onChange={e => setTexto(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); agregar(); } }} placeholder="Cupón de promoción" aria-label="Cupón de promoción" />
        <button type="button" className="btn mini" onClick={agregar}>Aplicar</button>
      </span>
      {cupones.length > 0 && (
        <span className="chips-cupon">
          {cupones.map(c => (
            <span key={c} className="chip neutro con-boton">{c}<button type="button" aria-label={`Quitar cupón ${c}`} onClick={() => onCambio(cupones.filter(x => x !== c))}>×</button></span>
          ))}
        </span>
      )}
      {avisos.map(a => <p key={a} className="aviso-pendiente small">{a}</p>)}
    </div>
  );
}

/**
 * Descuento manual (Encargado/Admin), con motivo: un porcentaje (los de siempre
 * o uno personalizado) o el precio con descuento (el precio final: por pieza,
 * o el total si es a toda la compra).
 */
function ModalDescuento({ titulo, actual, precioActual, todaLaCompra, esMayoreo, por, onCerrar, onAplicar, onPrecio }: {
  titulo: string;
  actual: DescuentoManual | null;
  /** Precio sin descuento manual: el de la pieza, o el total de las piezas si es a toda la compra. */
  precioActual: number;
  todaLaCompra: boolean;
  esMayoreo: boolean;
  por: string;
  onCerrar: () => void;
  onAplicar: (d: DescuentoManual | null) => void;
  /** Precio con descuento; regresa el error si no se pudo. */
  onPrecio: (precio: number, motivo: string) => string | null;
}) {
  const [modo, setModo] = useState<'porcentaje' | 'precio'>(actual?.precioFinal != null ? 'precio' : 'porcentaje');
  const [porcentaje, setPorcentaje] = useState(actual && actual.precioFinal == null ? String(actual.porcentaje) : '');
  const [precio, setPrecio] = useState(actual?.precioFinal != null ? actual.precioFinal.toFixed(2) : '');
  const motivoInicial = actual ? (MOTIVOS_DESCUENTO.includes(actual.motivo) ? actual.motivo : 'Otro') : '';
  const [motivo, setMotivo] = useState(motivoInicial);
  const [otro, setOtro] = useState(actual && motivoInicial === 'Otro' ? actual.motivo : '');
  const [error, setError] = useState<string | null>(null);
  const precioEscrito = leerMonto(precio);
  const ahorro = precioEscrito != null && precioEscrito > 0 && precioEscrito < precioActual ? Math.round((precioActual - precioEscrito) * 100) / 100 : null;
  const aplicar = (e: FormEvent) => {
    e.preventDefault();
    const m = motivo === 'Otro' ? otro.trim() : motivo;
    if (modo === 'precio') {
      const p = precioEscrito ?? NaN;
      const err = validarPrecioFinal(p, precioActual, m) ?? onPrecio(p, m);
      if (err) setError(err);
      return;
    }
    const p = Number(porcentaje);
    const err = validarDescuento(p, m);
    if (err) { setError(err); return; }
    onAplicar({ porcentaje: Math.round(p * 100) / 100, motivo: m, por });
  };
  const cambiarModo = (m: 'porcentaje' | 'precio') => { setModo(m); setError(null); };
  return (
    <MarcoModal titulo={titulo} onCerrar={onCerrar} onEnviar={aplicar}>
      <div className="modo-descuento" role="radiogroup" aria-label="Tipo de descuento">
        <button type="button" role="radio" aria-checked={modo === 'porcentaje'} className={modo === 'porcentaje' ? 'btn primario' : 'btn'} onClick={() => cambiarModo('porcentaje')}>Porcentaje</button>
        <button type="button" role="radio" aria-checked={modo === 'precio'} className={modo === 'precio' ? 'btn primario' : 'btn'} onClick={() => cambiarModo('precio')}>Precio con descuento</button>
      </div>
      {modo === 'porcentaje' ? (
        <>
          <p className="muted small">{esMayoreo ? 'Se descuenta sobre el precio de mayoreo.' : 'Se descuenta sobre el precio etiqueta.'} Queda en el ticket y en Actividad con su motivo.</p>
          <div className="opciones-descuento">
            {PORCENTAJES_DESCUENTO.map(n => (
              <button key={n} type="button" className={Number(porcentaje) === n ? 'btn primario' : 'btn'} onClick={() => { setPorcentaje(String(n)); setError(null); }}>{n}%</button>
            ))}
          </div>
          <label className="campo"><span>Otro porcentaje</span><input inputMode="decimal" value={porcentaje} onChange={e => { setPorcentaje(e.target.value); setError(null); }} placeholder="Ej. 12" /></label>
        </>
      ) : (
        <>
          <p className="muted small">
            {todaLaCompra
              ? <>Escribe cuánto pagará en total por las piezas. Hoy suman <strong>{dinero(precioActual)}</strong>{esMayoreo ? ' a precio de mayoreo' : ''}. Se reparte entre las piezas según su precio.</>
              : <>Escribe el precio final por pieza. Hoy cuesta <strong>{dinero(precioActual)}</strong>{esMayoreo ? ' a precio de mayoreo' : ''}.</>}
            {' '}Queda en el ticket y en Actividad con su motivo.
          </p>
          <label className="campo"><span>{todaLaCompra ? 'Precio total con descuento' : 'Precio con descuento (por pieza)'}</span>
            <input inputMode="decimal" value={precio} onChange={e => { setPrecio(e.target.value); setError(null); }} placeholder={`Menos de ${dinero(precioActual)}`} autoFocus />
          </label>
          {ahorro != null && <p className="small">Descuento: <strong>−{dinero(ahorro)}</strong>{todaLaCompra ? '' : ' por pieza'}</p>}
        </>
      )}
      <label className="campo">
        <span>Motivo</span>
        <select value={motivo} onChange={e => { setMotivo(e.target.value); setError(null); }}>
          <option value="">Elige el motivo…</option>
          {MOTIVOS_DESCUENTO.map(m => <option key={m} value={m}>{m}</option>)}
        </select>
      </label>
      {motivo === 'Otro' && <label className="campo"><span>¿Cuál?</span><input value={otro} onChange={e => { setOtro(e.target.value); setError(null); }} maxLength={80} /></label>}
      {error && <p className="error" role="alert">{error}</p>}
      <AccionesModal>
        {actual && <button type="button" className="btn peligro" onClick={() => onAplicar(null)}>Quitar descuento</button>}
        <button type="button" className="btn" onClick={onCerrar}>Cancelar</button>
        <button type="submit" className="btn primario">Aplicar descuento</button>
      </AccionesModal>
    </MarcoModal>
  );
}

/** En el cobro: escanear el QR de la tarjeta de regalo (o escribir su código) y ver su balance. */
function CampoTarjetaRegalo({ valor, falta, onCodigo, onMonto }: { valor: string; falta: number; onCodigo: (t: string) => void; onMonto: (m: number) => void }) {
  const codigo = leerCodigo(valor);
  const [info, setInfo] = useState<{ codigo: string; texto: string; ok: boolean } | null>(null);
  const hoy = fechaLocal();
  useEffect(() => {
    if (codigo.length < 12) { setInfo(null); return; }
    let vivo = true;
    getDoc(doc(db, COL_TARJETAS, codigo)).then(sn => {
      if (!vivo) return;
      const t = sn.exists() ? normalizarTarjeta(codigo, sn.data()) : null;
      const problema = problemaTarjeta(t, 0, hoy);
      if (problema || !t) return setInfo({ codigo, texto: problema ?? 'No existe.', ok: false });
      setInfo({ codigo, texto: `Balance ${dinero(t.saldo)} · para ${t.para}${t.venceEl ? ` · vence ${t.venceEl}` : ''}`, ok: true });
      onMonto(Math.min(t.saldo, falta));
    }).catch(() => vivo && setInfo({ codigo, texto: 'No se pudo revisar la tarjeta. Revisa la conexión.', ok: false }));
    return () => { vivo = false; };
    // Solo al cambiar de tarjeta.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [codigo]);
  return (
    <span className="campo-tarjeta">
      <input value={valor} onChange={e => onCodigo(e.target.value)} aria-label="Código de la tarjeta de regalo" placeholder="Escanea el QR o escribe el código" data-sin-confirmar />
      <BotonCamara titulo="Escanear tarjeta de regalo" etiqueta="📷" className="btn mini" onCodigo={t => onCodigo(t)} />
      {info && info.codigo === codigo && <span className={info.ok ? 'chip ok' : 'error small'}>{info.texto}</span>}
    </span>
  );
}

/** Piezas del ticket que están en el apartado de la misma persona: se cobran desde Apartados. Solo Administración sigue, con motivo. */
export function PiezasEnApartado({ piezas, perfil, onCerrar, onSeguir }: { piezas: PiezaEnApartado[]; perfil: PerfilUsuario; onCerrar: () => void; onSeguir: (motivo: string) => Promise<string | null> }) {
  const [motivo, setMotivo] = useState('');
  const { enviando, error, enviar } = useEnvio();
  const admin = perfil.rol === 'admin';
  return (
    <MarcoModal titulo="Esta pieza está en un apartado" onCerrar={onCerrar} enviando={enviando} sinConfirmar>
      <ul className="piezas-en-apartado">{piezas.map(p => <li key={p.clave}>{textoPiezaEnApartado(p)}</li>)}</ul>
      <p className="small">Cobrarla aquí sería un cobro doble y contaría doble para Plan MW. Quítala de la venta y cóbrala desde Apartados.</p>
      {admin && (
        <label className="campo">Solo Administración: motivo para cobrarla aquí de todos modos (queda en la bitácora)
          <input value={motivo} onChange={e => setMotivo(e.target.value)} maxLength={200} placeholder="Ej. Se quitó de su apartado y la compra aquí" />
        </label>
      )}
      {error && <p className="error" role="alert">{error}</p>}
      <AccionesModal>
        <button className="btn primario" onClick={onCerrar} disabled={enviando}>Entendido</button>
        {admin && <button className="btn peligro" disabled={enviando || !motivo.trim()} onClick={() => void enviar(() => onSeguir(motivo.trim()))}>Cobrar de todos modos</button>}
      </AccionesModal>
    </MarcoModal>
  );
}
