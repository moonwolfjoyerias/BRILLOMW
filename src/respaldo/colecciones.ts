// Colecciones de moonwolf-portal que entran en el respaldo.
//
// Lista sacada de las reglas del portal (firestore.rules de -mw-joyeria-portal:
// cada "match /coleccion/{id}") y de los nombres que usa el código de BRILLO
// (las "brillo…" que caen en la regla general). Si se agrega una colección
// nueva, agrégala aquí; la prueba de respaldo/colecciones.test.ts compara
// esta lista contra las reglas cuando están a la mano.

export interface ColeccionRespaldo {
  nombre: string;
  /** Texto para el avance: "Leyendo {etiqueta}…". */
  etiqueta: string;
  /** Subcolecciones de cada documento (se leen documento por documento). */
  sub?: string[];
  /** Solo se pueden leer estos documentos (la regla no deja listar). */
  soloDocs?: string[];
}

const c = (nombre: string, etiqueta: string, extra: Partial<ColeccionRespaldo> = {}): ColeccionRespaldo => ({ nombre, etiqueta, ...extra });

/** Datos (todo menos fotos). */
export const COLECCIONES_DATOS: ColeccionRespaldo[] = [
  // Catálogo
  c('productos', 'productos'),
  c('catalogoMeta', 'datos del catálogo'),
  c('catalogoResumen', 'resumen del catálogo'),
  c('catalogoPublico', 'catálogo público'),
  c('catalogoTarjetas', 'tarjetas del catálogo'),
  c('huellasCatalogo', 'huellas del catálogo'),
  // Personas y cuentas
  c('users', 'cuentas'),
  c('personas', 'personas'),
  c('personasMeta', 'datos de personas'),
  c('personasFinanciero', 'datos financieros'),
  c('terminosAceptaciones', 'términos aceptados'),
  c('solicitudesInscripcion', 'solicitudes de inscripción'),
  c('comisionesDestino', 'destino de comisiones'),
  // Ventas y caja (BRILLO)
  c('brilloVentas', 'ventas'),
  c('brilloTicketsPersona', 'tickets por persona'),
  c('brilloTurnosCaja', 'turnos y cortes de caja'),
  c('brilloAjustesVentas', 'ajustes de ventas'),
  c('brilloContadores', 'contadores de folios'),
  c('brilloReferenciasPago', 'referencias de pago'),
  c('brilloSaldos', 'saldos a favor'),
  c('brilloSaldoMovimientos', 'movimientos de saldo'),
  c('brilloMovimientosStock', 'movimientos de stock'),
  c('brilloCambiosFisicos', 'cambios físicos'),
  c('brilloGarantias', 'garantías'),
  c('brilloPromociones', 'promociones'),
  c('brilloPromocionUsos', 'usos de promociones'),
  c('brilloUbicacionPiezas', 'ubicación de piezas'),
  c('brilloPlanoTienda', 'plano de la tienda'),
  c('brilloPlanoConteo', 'piezas por espacio de cada mueble'),
  c('brilloRespaldosProductos', 'respaldos de productos'),
  c('brilloRevisionesInventario', 'revisiones de inventario', { sub: ['conteos', 'ajustes'] }),
  c('brilloCortesInventario', 'cortes de inventario (igualar a lo contado)', { sub: ['partes'] }),
  c('brilloConfig', 'configuración de BRILLO'),
  c('brilloArbol', 'árbol de equipo', { soloDocs: ['arbol', 'meta'] }),
  c('linksPieza', 'links para apartar piezas'),
  c('tarjetasRegalo', 'tarjetas de regalo'),
  c('tarjetasRegaloMovimientos', 'movimientos de tarjetas de regalo'),
  c('concesiones', 'concesiones'),
  // Compras, apartados y pedidos
  c('comprasBrillo', 'compras de BRILLO'),
  c('comprasAronium', 'compras de Aronium'),
  c('comprasAroniumMeta', 'datos de compras de Aronium'),
  c('comprasAroniumPersona', 'compras de Aronium por persona'),
  c('ventanasApartado', 'apartados'),
  c('apartadosMeta', 'datos de apartados'),
  c('carritos', 'carritos'),
  c('pedidosPagados', 'pedidos pagados'),
  c('comprobantesPedidos', 'comprobantes de pedidos'),
  // Equipo, rangos y comisiones
  c('resumenEquipo', 'resumen de equipo'),
  c('resumenEquipoMeta', 'datos del resumen de equipo'),
  c('historialMiEquipo', 'historial de equipo'),
  c('historialMiEquipoMiembros', 'historial de miembros'),
  c('comisionesAjustes', 'ajustes de comisiones'),
  c('comisionesHistorialAjustes', 'historial de ajustes de comisiones'),
  c('comisionesPagos', 'pagos de comisiones'),
  c('comisionesBonos', 'bonos'),
  c('comisionesRangoManual', 'rangos manuales'),
  c('comisionesMeta', 'datos de comisiones'),
  c('planConstancia', 'plan de constancia'),
  // Nómina y checador
  c('nominaEmpleados', 'empleados de nómina'),
  c('nominaConceptos', 'conceptos de nómina'),
  c('nominaPeriodos', 'periodos de nómina'),
  c('nominaHistorialAjustes', 'historial de ajustes de nómina'),
  c('nominaHistorialEstados', 'historial de estados de nómina'),
  c('nominaSolicitudes', 'solicitudes de nómina'),
  c('nominaMeta', 'datos de nómina'),
  c('checadas', 'checadas'),
  c('checadorDia', 'checador por día'),
  c('horariosPersonal', 'horarios'),
  c('checadorConfig', 'configuración del checador'),
  c('checadorPrivacidad', 'privacidad del checador'),
  // Actividades, eventos, rifas y avisos
  c('actividadesCatalogoStaff', 'catálogo de actividades'),
  c('actividadesStaff', 'actividades de staff'),
  c('historialActividadesStaff', 'historial de actividades'),
  c('actividadesStaffMeta', 'datos de actividades'),
  c('eventos', 'eventos'),
  c('eventosMeta', 'datos de eventos'),
  c('eventosAsistencia', 'asistencia a eventos'),
  c('solicitudesEventos', 'solicitudes de eventos'),
  c('rifaMensualConfigs', 'rifas'),
  c('rifaMensualSolicitudes', 'solicitudes de rifa'),
  c('rifaMensualVotos', 'votos de rifa'),
  c('rifaBoletos', 'boletos de rifa'),
  c('notificaciones', 'notificaciones'),
  c('notificacionesMeta', 'datos de notificaciones'),
  c('avisosPiezasNuevas', 'avisos de piezas nuevas'),
  c('publicacionesGrupo', 'publicaciones de grupo'),
  // Lista de deseos
  c('listaDeseos', 'lista de deseos'),
  c('listaDeseosHistorialEstados', 'historial de lista de deseos'),
  c('listaDeseosMeta', 'datos de lista de deseos'),
  c('huellasDeseos', 'huellas de deseos'),
  c('solicitudesResurtido', 'solicitudes de resurtido'),
  // Configuración y bitácora
  c('configuracion', 'configuración'),
  c('configuracionVersiones', 'versiones de configuración'),
  c('auditoria', 'bitácora de actividad'),
  // Seguridad (las escribe el servidor; solo Admin las lee)
  c('brilloAlertasSeguridad', 'alertas de seguridad'),
  c('brilloArbolHistorial', 'historial del árbol de equipo')
];

/** Fotos: solo con la casilla "Incluir fotos (más pesado)". */
export const COLECCIONES_FOTOS: ColeccionRespaldo[] = [
  c('productosFotos', 'fotos de productos'),
  c('productosFotosGaleria', 'galería de fotos'),
  c('productosFotosVariantes', 'fotos de variantes'),
  c('productosMiniaturas', 'miniaturas'),
  c('fotosSitio', 'fotos del sitio'),
  c('fotosPerfil', 'fotos de perfil'),
  c('listaDeseosFotos', 'fotos de lista de deseos')
];

export function coleccionesDelRespaldo(incluirFotos: boolean): ColeccionRespaldo[] {
  return incluirFotos ? [...COLECCIONES_DATOS, ...COLECCIONES_FOTOS] : COLECCIONES_DATOS;
}
