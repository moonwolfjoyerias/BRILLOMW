// Ayuda dentro de BRILLO: "Cómo usar esta pantalla". TODO el texto vive aquí
// para actualizarlo fácil. Cada línea dice qué hace el botón, si mueve
// existencia, dinero o puntos del Plan MW, y si se puede deshacer.
//
// Escrito leyendo el código de cada vista. Lo que no está claro va en
// POR_CONFIRMAR (no se muestra en la ayuda). La prueba ayuda.test.ts revisa
// que cada botón de Caja, Corte, Pedidos, Vitrinas y Stock tenga su texto.
import { puede, type Accion } from '../sesion/permisos';
import type { Rol } from '../sesion/perfil';

/** Quién ve el botón (Administración siempre). Sin `roles` ni `accion`: todos los que ven la pantalla. */
export interface Quien { roles?: Rol[]; accion?: Accion }

export interface BotonAyuda {
  /** Texto del botón tal como se ve. */
  boton: string;
  /** Otros textos del mismo botón (p. ej. mientras guarda o con número). */
  tambien?: string[];
  texto: string;
  quien?: Quien;
}

export interface PantallaAyuda {
  /** Id de la sección del menú (Principal.tsx). */
  id: string;
  titulo: string;
  intro: string;
  /** Archivos de la vista que cubre (para la prueba). */
  archivos?: string[];
  /** Quién ve la pantalla (igual que el menú). */
  quien?: Quien;
  botones: BotonAyuda[];
}

const ADMIN: Quien = { roles: ['admin'] };
const ADMIN_ENC: Quien = { roles: ['admin', 'encargado'] };

/** Botones que significan lo mismo en todas las pantallas. */
export const GENERALES: BotonAyuda[] = [
  { boton: 'Cancelar', texto: 'Cierra la ventana sin guardar nada.' },
  { boton: 'Cerrar', texto: 'Cierra la ventana. Lo que ya guardaste se queda.' },
  { boton: 'Cerrar sin guardar', texto: 'Cierra la ventana y no guarda lo que escribiste.' },
  { boton: 'Guardar', tambien: ['Guardar cambios'], texto: 'Guarda lo que cambiaste en esa ventana.' },
  { boton: 'Volver', tambien: ['Regresar'], texto: 'Regresa al paso anterior sin guardar.' },
  { boton: 'Entendido', texto: 'Cierra el aviso.' }
];

export const PANTALLAS: PantallaAyuda[] = [
  {
    id: 'vender',
    titulo: 'Caja',
    quien: { roles: ['encargado'], accion: 'cobrar' },
    intro: 'Aquí se cobra. Cada cobro guarda la venta, baja la existencia de las piezas y, si es de una emprendedora o líder, cuenta para su Plan MW.',
    archivos: ['Vender.tsx', 'Corte.tsx', 'Concesiones.tsx', 'ReventaConcesion.tsx', 'BotonTicketWhatsapp.tsx'],
    botones: [
      { boton: 'Cobrar', texto: 'Pestaña para armar la venta y cobrarla.' },
      { boton: 'Corte del día', texto: 'Pestaña con lo cobrado hoy por caja y forma de pago.' },
      { boton: 'Concesiones', texto: 'Pestaña de las piezas dadas a concesión.' },
      { boton: 'Pasar a emprendedora', texto: 'En los abonos de una titular: hace que lo abonado cuente como compra de otras emprendedoras o líderes que vendieron sus piezas (Plan MW, puntos, comisiones y rangos). Nunca más que el monto del abono. Eliges el periodo en que cuenta.', quien: { roles: [] } },
      { boton: 'Le cuenta a ella misma', texto: 'En los abonos de una titular: el abono fue joyería que ella pagó para vender, así que cuenta como SU compra (Plan MW, puntos, comisiones y rangos). Abre la misma ventana que "Pasar a emprendedora" con ella ya en el primer renglón; puedes agregar a otras en el mismo paso. La concesión sigue sin contar; "No cuenta" funciona igual que con cualquier compra.', quien: { roles: [] } },
      { boton: 'Cuenta para el periodo', texto: 'En "Pasar a emprendedora" y "Le cuenta a ella misma": el periodo del Plan MW en que cuenta la compra (quincenas hasta diciembre 2026, meses desde enero 2027). Empieza en el periodo del día que pagó. Si eliges otro, todos los renglones cuentan desde el primer día de ese periodo y ningún recálculo lo regresa. Si ese periodo ya está pagado, avisa antes de guardar.', quien: { roles: [] } },
      { boton: 'Ventas', texto: 'Abre Documentos para buscar, reimprimir o cancelar tickets.' },
      { boton: '+ Nueva venta', texto: 'Abre otra venta en una pestaña nueva; la que tenías se queda guardada ahí.' },
      { boton: 'Agregar', texto: 'Agrega a la venta la pieza que escaneaste o buscaste. Todavía no cambia la existencia. Si elegiste a una emprendedora o líder y escaneas una pieza que tiene en sus apartados, entra como su pieza de apartado (con lo que falta por pagar) y en "Apartados de…" sale marcada "En el cobro". Si tiene varias iguales, cada escaneo agrega una (primero la que vence antes); cuando ya están todas, el siguiente escaneo es venta normal.' },
      { boton: 'Buscar en la cuenta', texto: 'Sale arriba de "Lo que lleva" cuando hay 5 piezas o más. Escribe nombre, código o variante para encontrar una pieza en la venta; la × limpia la búsqueda. Solo cambia lo que se ve: el total, el cobro y el ticket siguen con todas las piezas.' },
      { boton: 'Quitar', texto: 'Quita esa pieza (o ese renglón) de la venta. No cambia la existencia.' },
      { boton: 'Vaciar', texto: 'Quita todas las piezas y la clienta de la venta. No guarda nada.' },
      { boton: 'Público general', texto: 'La venta es para alguien sin cuenta: no suma al Plan MW.' },
      { boton: 'Emprendedora / líder', tambien: ['Cambiar e/l', 'Emprendedora', 'Líder'], texto: 'Elige a la emprendedora o líder: la compra suma a su Plan MW al cobrar.' },
      { boton: 'Mayoreo sin alta', texto: 'Precio de mayoreo para una persona que todavía no tiene cuenta (nombre y teléfono).' },
      { boton: 'Descuento', tambien: ['Cambiar descuento', 'Aplicar descuento', 'Porcentaje', 'Precio con descuento', 'Quitar descuento', 'Descuento al ticket', 'Aplicar'], texto: 'Pone o quita un descuento a una pieza o a todo el ticket. Cambia lo que se cobra; se puede quitar antes de cobrar.', quien: ADMIN_ENC },
      { boton: 'Cambiar precio', texto: 'Cambia el precio de esa pieza solo en esta venta (no en el catálogo).', quien: { roles: ['encargado'], accion: 'cambiarPrecio' } },
      { boton: '+ Servicio', texto: 'Agrega un servicio (por ejemplo una reparación). No baja existencia.' },
      { boton: '+ Artículo nuevo', tambien: ['Dar de alta este artículo'], texto: 'Da de alta en el inventario un artículo que no existe y lo agrega a la venta.', quien: { roles: ['encargado'], accion: 'altaDesdeCaja' } },
      { boton: 'Ticket falso', texto: 'Imprime un ticket de cotización con lo que hay en la venta. No es venta: no cobra ni baja existencia.' },
      { boton: 'Tickets de hoy', texto: 'Muestra los tickets cobrados hoy.' },
      { boton: 'Enviar ticket por WhatsApp', tambien: ['Volver a enviar por WhatsApp'], texto: 'El ticket de una emprendedora o líder ya NO sale solo por WhatsApp: se manda con este botón (al cerrar la venta o al abrir el ticket en Tickets de hoy, Documentos o su historial). Lo manda el bot de la tienda con el PDF al WhatsApp de su ficha y dice a qué número (últimos 4 dígitos). Se puede volver a mandar. El correo con el ticket sí sale solo, como siempre.' },
      { boton: 'Saldo a favor', texto: 'Agrega saldo a favor a una persona. Es dinero que entra a la caja.', quien: { accion: 'abonarSaldo' } },
      { boton: 'Retiro de efectivo', texto: 'Anota dinero que sale de la caja. Cambia el corte.' },
      { boton: 'Depósito de efectivo', texto: 'Anota dinero que entra a la caja sin ser venta. Cambia el corte.' },
      { boton: 'Garantía', texto: 'Registra una pieza que regresa por garantía. Si el folio ya tiene cambios, "Ver certificado" muestra sus piezas, el valor que cubre y los cambios que le quedan (solo consulta; se puede imprimir).' },
      { boton: 'Cambio físico', texto: 'Una pieza regresa y otra sale en su lugar: cambia la existencia de las dos.' },
      { boton: 'Cambios abiertos', texto: 'Lista los cambios físicos que todavía no se terminan.' },
      { boton: 'Cobrar en pantalla completa', tambien: ['⛶', 'Salir'], texto: 'Muestra la caja a pantalla completa; "Salir" regresa a la vista normal.' },
      { boton: 'Cobrar', tambien: ['Confirmar cobro', 'Terminar y generar ticket'], texto: 'Abre la ventana de cobro. En cada fila elige el método en la lista (empieza en "Elige cómo paga…", nunca en efectivo) y revisa el monto. No deja cobrar si una fila no tiene método. Al confirmar guarda la venta: baja la existencia, entra el dinero a la caja y suma al Plan MW si es de una e/l. Para deshacerla se cancela el ticket en Documentos.' },
      { boton: '+ Otro método de pago', texto: 'Agrega otra fila de pago para dividir el cobro (por ejemplo efectivo y tarjeta). La fila nueva empieza en "Elige cómo paga…": elige el método en la lista y se llena con lo que falta.' },
      { boton: 'Imprimir ticket', texto: 'Imprime el ticket de la venta que acabas de cobrar.' },
      { boton: 'Cobrar de todos modos', texto: 'Cobra aunque haya un aviso, con un motivo que queda guardado.', quien: ADMIN },
      { boton: 'Volver a la venta', texto: 'Regresa a la venta sin cobrar.' },
      // Corte del día (Corte.tsx)
      { boton: 'Entrada / salida de efectivo', tambien: ['Registrar'], texto: 'Anota dinero que entra o sale de esa caja. Cambia el corte.' },
      { boton: 'Anular', texto: 'Anula una entrada o salida de efectivo mal anotada (queda marcada, no se borra).', quien: ADMIN_ENC },
      { boton: 'Cerrar caja', tambien: ['Revisar cierre', 'Sí, cerrar caja', 'Corregir'], texto: 'Revisa el efectivo contado y cierra la caja del día. Ya cerrada, solo Administración la cambia.' },
      { boton: 'Imprimir', tambien: ['Imprimir corte general', 'Imprimir corte parcial', 'Reimprimir corte'], texto: 'Imprime el corte. No cambia nada.' }
    ]
  },
  {
    id: 'apartados',
    titulo: 'Pedidos',
    intro: 'Apartados de emprendedoras y líderes: depósitos, piezas apartadas, bolsitas, liquidación y cancelaciones.',
    archivos: ['Apartados.tsx'],
    botones: [
      { boton: '+ Nueva ventana de apartado', tambien: ['Abrir ventana'], texto: 'Abre un apartado nuevo para una emprendedora o líder. Cada pieza apartada baja 1 de la existencia.' },
      { boton: 'Emprendedora', tambien: ['Líder'], texto: 'Elige si el apartado es de una emprendedora o de una líder.' },
      { boton: 'Agregar pieza', tambien: ['+ Agregar a la lista'], texto: 'Aparta otra pieza en esa ventana: baja 1 de la existencia.' },
      { boton: 'Confirmar depósito', texto: 'Anota el depósito que hizo la clienta. Es dinero; se ve en su apartado.' },
      { boton: 'Pedir comprobante por WhatsApp', tambien: ['Contactar por WhatsApp'], texto: 'Abre WhatsApp con un mensaje listo. No cambia nada en BRILLO.' },
      { boton: 'No depositó', texto: 'Cancela el apartado porque no llegó el depósito: las piezas regresan a la existencia (+1 cada una) y se le avisa.' },
      { boton: 'Aprobar apartado VIP', texto: 'Aprueba un apartado VIP que estaba esperando.' },
      { boton: 'Mandar a caja', tambien: ['Cambiar lo mandado a caja', 'Quitar de la caja'], texto: 'Manda piezas a la caja para cobrarlas ahí. No cobra todavía.' },
      { boton: 'Liquidar (transferencia o saldo)', tambien: ['Ya pagó todo', 'Confirmar liquidación', 'Confirmar con su saldo'], texto: 'Marca las piezas como pagadas por transferencia o con su saldo: es dinero y cuenta para su Plan MW.' },
      { boton: 'Cancelar apartado', texto: 'Cancela todo el apartado: las piezas regresan a la existencia (+1 cada una) y el depósito queda como crédito.' },
      { boton: 'Aplicar excedente', tambien: ['Agregar excedente', '+ Agregar excedente'], texto: 'Usa el dinero de más del depósito para pagar piezas del apartado.' },
      { boton: 'Guardar en bolsita', tambien: ['✓ En bolsita'], texto: 'Marca que la pieza ya está guardada en su bolsita en el local. Se puede quitar la marca.' },
      { boton: 'Confirmar que se sacó de la bolsita', texto: 'Confirma que una pieza cancelada ya se sacó de su bolsita.' },
      { boton: '× Quitar pieza', tambien: ['Quitar pieza'], texto: 'Quita una pieza del apartado con un motivo de la lista. NO regresa la pieza a la existencia. Lo abonado regresa a su depósito. Se puede deshacer con "Descancelar".' },
      { boton: '↺ Descancelar (llegó de nuevo)', texto: 'Regresa al apartado una pieza que se había quitado: baja 1 de la existencia y le avisa a la clienta.' },
      { boton: 'Corregir motivo', tambien: ['Guardar motivo'], texto: 'Cambia el motivo de una pieza ya quitada. Queda en el historial y no le vuelve a avisar.', quien: ADMIN },
      { boton: 'Desapartar', texto: 'Para un apartado vencido sin respuesta: cancela sus piezas, regresan a la existencia (+1 cada una) y el depósito se pierde.' },
      { boton: 'Ver piezas', tambien: ['Ver fechas'], texto: 'Muestra más datos del apartado. No cambia nada.' },
      { boton: 'Quitar de la vista', tambien: ['Volver a mostrar'], texto: 'Esconde o vuelve a mostrar un apartado cerrado o vencido en la lista. No cambia nada del apartado.' },
      { boton: 'Cambiar', texto: 'Cambia el dato elegido en esa ventana antes de guardar.' }
    ]
  },
  {
    id: 'inventario',
    titulo: 'Inventario',
    intro: 'Productos, Stock (existencia) y Vitrinas (dónde está cada pieza en el local). Mover o retirar piezas en Vitrinas no cambia la existencia.',
    archivos: ['Stock.tsx', 'Vitrinas.tsx', 'HojaCategoria.tsx', 'CorreccionesPerdidas.tsx'],
    botones: [
      { boton: 'Hoja por categoría (Excel)', tambien: ['Descargar Excel'], texto: 'Solo Administración. Elige una categoría (o Todas: una hoja por categoría) y descarga un Excel para imprimir y llenar a mano al contar: código de barras, nombre, cantidad del sistema, ¿dónde está? (V1 a V10, MM, Caja) y un cuadrito por talla (gris si ese producto no tiene esa talla), con un renglón de observaciones debajo de cada producto. No cambia nada del inventario; queda en Actividad que se descargó.', quien: { roles: [] } },
      { boton: 'Sumar a la existencia', texto: 'En "Correcciones perdidas" (solo Administración): una pieza a la que se le corrigió la existencia al escanear y que Igualar volvió a bajar. Suma la cantidad (por omisión lo que bajó, menos lo ya sumado) como entrada con motivo "Recuperado de corrección al escanear". Pide motivo y confirmación; queda en Actividad.', quien: { roles: [] } },
      { boton: 'Ya está bien', texto: 'En "Correcciones perdidas": marca el renglón como revisado sin cambiar la existencia (queda quién y cuándo).', quien: { roles: [] } },
      // Stock
      { boton: 'Todo', tambien: ['Poco stock', 'Agotado'], texto: 'Filtra la lista. No cambia nada.' },
      { boton: '+ Entrada de mercancía', tambien: ['+ Entrada', 'Guardar entrada'], texto: 'Suma piezas que llegaron: sube la existencia. Para corregir, haz un ajuste.', quien: { accion: 'moverStock' } },
      { boton: 'Ajustar', tambien: ['Agregar piezas', 'Quitar piezas', 'Conteo físico (hay', 'Guardar ajuste'], texto: 'Corrige la existencia con un motivo: la sube o la baja. Queda en el historial.', quien: { accion: 'moverStock' } },
      { boton: 'Dar de baja', tambien: ['Confirmar baja'], texto: 'Baja piezas por pérdida o daño: baja la existencia. No se deshace sola; se corrige con una entrada.', quien: ADMIN },
      { boton: 'Historial', texto: 'Muestra los movimientos de existencia de esa pieza. No cambia nada.' },
      { boton: 'Mínimo:', texto: 'Cambia desde cuántas piezas se avisa "poco stock". No cambia la existencia.', quien: { accion: 'moverStock' } },
      { boton: 'Cambiar pieza', texto: 'Elige otra pieza en la ventana de entrada.' },
      // Vitrinas
      { boton: '+ Agregar artículo', tambien: ['Descartar lista', 'Seguir con la lista anterior'], texto: 'Escanea piezas para ponerlas en este espacio. No cambia la existencia (salvo que marques "Son piezas nuevas que llegaron").' },
      { boton: 'Otra talla o medida', tambien: ['Usar', 'Única'], texto: 'Cuando la pieza es de una talla que el producto no tiene: queda como "talla por revisar" para Administración.' },
      { boton: 'Guardar nombre', texto: 'Cambia el nombre o la etiqueta del espacio. No mueve piezas ni existencia.' },
      { boton: 'Ver', texto: 'Muestra la ficha de la pieza. No cambia nada.' },
      { boton: 'Mover', texto: 'Pasa piezas de este lugar a otro. La existencia no cambia. Se deshace moviéndolas de regreso.' },
      { boton: 'Retirar', texto: 'Quita la pieza de este lugar; sigue en la existencia. No se puede deshacer, vuelve a agregarla.' },
      { boton: 'Existencia', tambien: ['Guardar existencia', 'Igualar a las ubicadas', 'Ajustar aquí de todos modos', 'Ir al reporte'], texto: 'Corrige la existencia de esa pieza con un motivo. Sí cambia la existencia.', quien: ADMIN },
      { boton: 'Inventario', texto: 'Regresa al plano del local.' },
      { boton: 'Más opciones ▾', texto: 'Muestra más acciones del espacio.' },
      { boton: 'Limpiar', tambien: ['Empezar de nuevo'], texto: 'Borra lo que escribiste o escaneaste en esa ventana. No guarda nada.' },
      { boton: 'Editar', tambien: ['Editar espacios', 'Editar lugar y espacios', 'Renombrar', '+ Agregar espacio', '+ Agregar vitrina', '+ Caja', '+ Repisa', '+ Zona arriba', '+ Agregar lugar fuera del local', 'Agregar lugar', 'Agregar Esquina de la caja y Repisa de bustos', 'Separar lado izquierdo y derecho', 'Separar los dos lados'], texto: 'Cambia la distribución del local (muebles, espacios y nombres). No mueve piezas ni existencia.', quien: ADMIN },
      { boton: 'Quitar este espacio', tambien: ['Quitar', 'Quitar lugar', 'Quitar mueble', 'Pasar artículos y quitar', 'Dejar sin ubicar y quitar'], texto: 'Quita un espacio o mueble; sus piezas pasan a otro lugar o quedan sin ubicar. La existencia no cambia. Se puede deshacer durante 7 días.', quien: ADMIN },
      { boton: 'Deshacer', texto: 'Regresa lo último que se quitó o la talla que se pasó a otra. No se puede si las piezas ya se sumaron a la existencia.', quien: ADMIN },
      { boton: 'Sumar', tambien: ['Sumar a la existencia'], texto: 'Piezas ubicadas de más: las suma a la existencia (sube) con un motivo.', quien: ADMIN },
      { boton: 'Descartar', texto: 'Piezas ubicadas de más o tallas por revisar: las quita de ese lugar. La existencia no cambia.', quien: ADMIN },
      { boton: 'Es una talla que ya existe', tambien: ['Pasar ahí', 'Sí, pasar', 'Cambiar talla'], texto: 'Pasa una talla por revisar a una talla que el producto ya tiene. Pide confirmar. Se puede deshacer si no se sumó a la existencia.', quien: ADMIN },
      { boton: 'Pasar conteos', tambien: ['Pasar conteos a su lugar'], texto: 'Acomoda en su espacio las piezas contadas con el plano anterior. No cambia la existencia.', quien: ADMIN },
      { boton: 'Recuperar ubicaciones desde la bitácora', texto: 'Arma lo que había en cada espacio con la bitácora y lo vuelve a ubicar. No cambia la existencia.', quien: ADMIN }
    ]
  }
];

/** Pantallas sin botones explicados todavía: solo una línea de qué es. */
export const PANTALLAS_GENERALES: { id: string; titulo: string; intro: string; quien?: Quien }[] = [
  { id: 'inicio', titulo: 'Inicio', intro: 'Resumen del día y avisos.' },
  { id: 'checar', titulo: 'Checar', intro: 'Registra tu entrada, comida y salida con foto.' },
  { id: 'documentos', titulo: 'Documentos', intro: 'Buscar, reimprimir o cancelar tickets. En Ventas, si escribes un folio de abono de concesión (AB-000004, ab-4 o AB4) también busca ese abono y puedes ver y reimprimir su ticket; si no existe dice "No hay un abono con ese folio." En Garantías, toca un certificado (o el folio del certificado en un ticket) para ver su ventana con los cambios usados y los que le quedan; se puede imprimir.' },
  { id: 'catalogo', titulo: 'Catálogo', intro: 'Las piezas como se ven en la página.' },
  { id: 'deseos', titulo: 'Lista de deseos', intro: 'Piezas que las clientas pidieron.' },
  { id: 'emprendedoras', titulo: 'Emprendedoras y Líderes', intro: 'Contacto y saldo a favor de cada persona.' },
  { id: 'calendario', titulo: 'Calendario', intro: 'Fechas y eventos del local.' },
  { id: 'actividadesStaff', titulo: 'Actividades del Staff', intro: 'Actividades de la semana y quién las hace.' },
  { id: 'actividad', titulo: 'Bitácora', intro: 'Todo lo que se hizo en BRILLO y la página. Solo se consulta.' },
  { id: 'estadisticas', titulo: 'Estadísticas', intro: 'Números del periodo elegido. Solo se consulta; Administración puede descargarlo en Excel.', quien: ADMIN_ENC },
  { id: 'cuenta', titulo: 'Mi cuenta', intro: 'Tus datos y tu contraseña.' }
];

/** Dudas: no están en la ayuda hasta confirmarlas (van en el PR). */
export const POR_CONFIRMAR: { pantalla: string; boton: string; duda: string }[] = [
  { pantalla: 'Caja', boton: 'Asignar comisión', duda: '¿A quién se asigna y si cambia comisiones o puntos del Plan MW?' },
  { pantalla: 'Caja', boton: 'Pagos de la página', duda: '¿Qué pagos muestra y si cobrarlos aquí cambia el corte?' },
  { pantalla: 'Caja', boton: 'Ajustar esta pieza en la venta', duda: '¿Cambia la existencia o solo la venta?' },
  { pantalla: 'Caja', boton: 'Usar precios vigentes y volver a cobrar', duda: '¿Cuándo aparece (cambio de precio mientras se cobraba)?' },
  { pantalla: 'Caja', boton: 'Sí, está bien', duda: 'Confirmación de un aviso de la caja: ¿cuál aviso?' },
  { pantalla: 'Caja', boton: 'Después', duda: '¿Qué se deja para después (ticket de verificación)?' },
  { pantalla: 'Caja', boton: 'Imprimir ticket de verificación', duda: '¿Para qué se usa el ticket de verificación?' },
  { pantalla: 'Caja', boton: 'Ingresar al stock y vender', duda: '¿Suma la pieza a la existencia y la vende en un solo paso?' },
  { pantalla: 'Caja', boton: 'Regresar al inventario', duda: 'En un cambio físico: ¿sube la existencia de la pieza que regresa?' },
  { pantalla: 'Caja', boton: 'Aplicar mayoreo', duda: '¿Aplica el precio de mayoreo a todo el ticket?' },
  { pantalla: 'Vitrinas', boton: 'espacio · / vacío', duda: 'Son textos del plano (no botones de acción); revisar si necesitan ayuda.' },
  { pantalla: 'Respaldo', boton: 'Restaurar', duda: 'No hay una función de "restaurar" en BRILLO ni en el portal: el respaldo guarda brilloCortesInventario y sus partes, pero restaurar es a mano.' },
  { pantalla: 'Revisión del inventario', boton: 'Deshacer talla', duda: 'El Deshacer de "Es una talla que ya existe" se hizo para Vitrinas; en el reporte de la Revisión solo se agregó la confirmación.' },
  { pantalla: 'Otras pantallas', boton: '—', duda: 'Catálogo, Documentos, Emprendedoras, Calendario, Nómina, Plan MW, Configuración y demás: solo tienen una línea de qué son; falta explicar sus botones.' }
];

// ------------------------------------------------------------ uso

export interface PerfilAyuda { rol: Rol; permisosBrillo?: Parameters<typeof puede>[0]['permisosBrillo'] }

export function puedeVer(p: PerfilAyuda, q?: Quien): boolean {
  if (!q || p.rol === 'admin') return true;
  if (q.roles && !q.roles.includes(p.rol)) return false;
  if (q.accion && !puede({ rol: p.rol, permisosBrillo: p.permisosBrillo }, q.accion)) return false;
  return true;
}

/** La ayuda de una pantalla con SOLO los botones que esa persona puede usar. */
export function ayudaDe(id: string, p: PerfilAyuda): { titulo: string; intro: string; botones: BotonAyuda[] } | null {
  const x = PANTALLAS.find(s => s.id === id);
  if (x && !puedeVer(p, x.quien)) return null;
  if (x) return { titulo: x.titulo, intro: x.intro, botones: x.botones.filter(b => puedeVer(p, b.quien)) };
  const g = PANTALLAS_GENERALES.find(s => s.id === id && puedeVer(p, s.quien));
  return g ? { titulo: g.titulo, intro: g.intro, botones: [] } : null;
}

const normal = (t: string) => t.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();

/** Todo junto para la pantalla "Ayuda", con buscador (sin acentos). */
export function buscarAyuda(q: string, p: PerfilAyuda): { titulo: string; intro: string; botones: BotonAyuda[] }[] {
  const n = normal(q);
  const todas = [...PANTALLAS.map(x => ayudaDe(x.id, p)).filter((x): x is NonNullable<typeof x> => !!x), ...PANTALLAS_GENERALES.map(x => ayudaDe(x.id, p)).filter((x): x is NonNullable<typeof x> => !!x), { titulo: 'En todas las pantallas', intro: '', botones: GENERALES }];
  if (!n) return todas;
  return todas.map(s => {
    if (normal(`${s.titulo} ${s.intro}`).includes(n)) return s;
    return { ...s, botones: s.botones.filter(b => normal(`${b.boton} ${(b.tambien ?? []).join(' ')} ${b.texto}`).includes(n)) };
  }).filter(s => s.botones.length || normal(`${s.titulo} ${s.intro}`).includes(n));
}

/** Todos los textos de botones que la ayuda cubre (para la prueba). */
export function etiquetasCubiertas(): Set<string> {
  const s = new Set<string>();
  for (const b of [...GENERALES, ...PANTALLAS.flatMap(x => x.botones)]) [b.boton, ...(b.tambien ?? [])].forEach(t => s.add(normal(t)));
  for (const d of POR_CONFIRMAR) s.add(normal(d.boton));
  return s;
}
export const normalAyuda = normal;
