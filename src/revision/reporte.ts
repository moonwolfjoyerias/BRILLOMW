// Reporte de la revisión de inventario (Parte 2): qué no se encontró, qué
// no cuadra, el resumen y el historial de cada variante con lo sospechoso
// marcado. Funciones puras (sin Firebase).
import { esTallaNueva } from '../pagina/tallaNueva';
import { etiquetaVariante, type Producto } from '../pagina/producto';
import { NOMBRES_MOVIMIENTO, type MovimientoStock } from '../stock/modelo';
import type { Hoja } from '../exportar/xlsx';
import { diferenciaDeConteo, idConteo, type Conteo, esTallaPorRevisar } from './modelo';

/** "Fuera de vitrina" (lo que se llenó en "No se encontraron"). */
export const ESPACIO_FUERA = 'fuera';
export const LUGARES_FUERA = ['Apartados', 'Pedidos por entregar', 'Garantía', 'Bodega', 'Exhibidor', 'Otro'];

/** Conteo con lo que se llenó en "¿Dónde está? / ¿Cuántas hay?". */
export type ConteoRevision = Conteo & { lugarFuera?: string; fueraCantidad?: number };

export interface Decision {
  decision: 'ajustada' | 'sin_cambio';
  motivo: string;
  por: string;
  en: string;
  diferencia: number;
  antes?: number;
  despues?: number;
}

export interface PiezaReporte {
  clave: string;
  productoId: string;
  varianteId: string;
  producto: Producto | null;
  nombre: string;
  codigo: string;
  variante: string;
  precio: number;
  /** Existencia del sistema ahora. */
  sistema: number;
}

export interface FilaNoEncontrada extends PiezaReporte {
  /** Piezas en apartados activos y en pedidos pagados sin entregar (pueden no estar en vitrina a propósito). */
  enApartados: number;
  enPedidos: number;
}

export interface FilaDiferencia extends PiezaReporte {
  contado: number;
  /** Lo que se esperaba contar (existencia al contar, con la compensación por ventas). */
  esperado: number;
  diferencia: number;
  compensada: boolean;
  lugarFuera?: string;
  fueraCantidad?: number;
  conteo: ConteoRevision;
}

export interface ResumenReporte {
  piezasContadas: number;
  piezasSistema: number;
  faltantes: number;
  sobrantes: number;
  /** Diferencia total a precio de etiqueta (negativa = faltan). */
  valorDiferencia: number;
}

const r2 = (n: number) => Math.round(n * 100) / 100;

function pieza(p: Producto | null, productoId: string, varianteId: string, c?: Conteo): PiezaReporte {
  const v = p?.variantes.find(x => x.id === varianteId);
  return {
    clave: idConteo(productoId, varianteId), productoId, varianteId, producto: p,
    nombre: p?.nombre ?? c?.nombre ?? '', codigo: v?.codigo || p?.codigo || c?.codigo || '',
    variante: v ? etiquetaVariante(v) : c?.variante ?? '', precio: Number(p?.precioEtiqueta) || 0,
    sistema: Math.max(0, Number(v?.stock) || 0)
  };
}

/** Cuenta piezas por variante (productoId__varianteId) en apartados activos y pedidos sin entregar. */
export type Reservas = Map<string, { apartados: number; pedidos: number }>;

export function armarReporte(productos: Producto[], todos: ConteoRevision[], reservas: Reservas = new Map()): {
  noEncontradas: FilaNoEncontrada[]; diferencias: FilaDiferencia[]; resumen: ResumenReporte; tallasPorRevisar: ConteoRevision[];
} {
  // Tallas por revisar (variante provisional): van aparte hasta que Administración las resuelva.
  const tallasPorRevisar = todos.filter(esTallaPorRevisar).sort((a, b) => a.nombre.localeCompare(b.nombre) || a.variante.localeCompare(b.variante));
  const conteos = todos.filter(c => !esTallaNueva(c.varianteId));
  const porId = new Map(productos.map(p => [p.id, p]));
  const contados = new Map(conteos.map(c => [idConteo(c.productoId, c.varianteId), c]));
  const noEncontradas: FilaNoEncontrada[] = [];
  const diferencias: FilaDiferencia[] = [];
  let piezasSistema = 0;
  for (const p of productos) {
    if (p.servicio) continue;
    for (const v of p.variantes) {
      const stock = Math.max(0, Number(v.stock) || 0);
      piezasSistema += stock;
      const c = contados.get(idConteo(p.id, v.id));
      const respondida = c && (c.total > 0 || c.fueraCantidad !== undefined);
      if (stock > 0 && !respondida) {
        const r = reservas.get(idConteo(p.id, v.id));
        noEncontradas.push({ ...pieza(p, p.id, v.id), enApartados: r?.apartados ?? 0, enPedidos: r?.pedidos ?? 0 });
      }
    }
  }
  for (const c of conteos) {
    if (!(c.total > 0 || c.fueraCantidad !== undefined)) continue;
    const d = diferenciaDeConteo(c);
    if (d.diferencia === 0) continue;
    diferencias.push({
      ...pieza(porId.get(c.productoId) ?? null, c.productoId, c.varianteId, c),
      contado: c.total, esperado: d.esperado, diferencia: d.diferencia, compensada: d.compensada,
      ...(c.lugarFuera ? { lugarFuera: c.lugarFuera } : {}), ...(c.fueraCantidad !== undefined ? { fueraCantidad: c.fueraCantidad } : {}),
      conteo: c
    });
  }
  const orden = (a: PiezaReporte, b: PiezaReporte) => a.nombre.localeCompare(b.nombre) || a.variante.localeCompare(b.variante);
  noEncontradas.sort(orden);
  diferencias.sort((a, b) => Math.abs(b.diferencia * b.precio) - Math.abs(a.diferencia * a.precio) || orden(a, b));
  const faltanNoEncontradas = noEncontradas.reduce((s, f) => s + f.sistema, 0);
  const resumen: ResumenReporte = {
    piezasContadas: conteos.reduce((s, c) => s + c.total, 0),
    piezasSistema,
    faltantes: faltanNoEncontradas + diferencias.filter(d => d.diferencia < 0).reduce((s, d) => s - d.diferencia, 0),
    sobrantes: diferencias.filter(d => d.diferencia > 0).reduce((s, d) => s + d.diferencia, 0),
    valorDiferencia: r2(diferencias.reduce((s, d) => s + d.diferencia * d.precio, 0) - noEncontradas.reduce((s, f) => s + f.sistema * f.precio, 0))
  };
  return { noEncontradas, diferencias, resumen, tallasPorRevisar };
}

/** Piezas reservadas por variante: apartados activos y pedidos pagados que todavía no se entregan. */
export function reservasDe(
  ventanas: { estado: string; apartados: { productoId: string; varianteId: string; estado: string }[] }[],
  pedidos: { estado: string; piezas: { productoId: string | null; varianteId: string | null }[] }[]
): Reservas {
  const r: Reservas = new Map();
  const sumar = (k: string, campo: 'apartados' | 'pedidos') => { const x = r.get(k) ?? { apartados: 0, pedidos: 0 }; x[campo]++; r.set(k, x); };
  ventanas.filter(v => v.estado !== 'cerrada').forEach(v => v.apartados.filter(p => p.estado === 'activa').forEach(p => sumar(idConteo(p.productoId, p.varianteId), 'apartados')));
  const terminados = new Set(['entregado', 'cancelado', 'vencido', 'rechazado']);
  pedidos.filter(p => !terminados.has(p.estado)).forEach(p => p.piezas.forEach(x => { if (x.productoId && x.varianteId) sumar(idConteo(x.productoId, x.varianteId), 'pedidos'); }));
  return r;
}

// ------------------------------------------------------------ historial

export interface EventoHistorial {
  fecha: string;
  tipo: string;
  texto: string;
  por: string;
  /** Algo raro que puede explicar la diferencia (se pinta en rojo). */
  sospecha?: string;
}

export const DIAS_HISTORIAL = 60;
const TIPOS_CON_FOLIO = new Set(['venta', 'cancelacion_venta', 'apartado', 'cancelacion_apartado']);

/**
 * Historial de una variante: movimientos de existencia, ventas, apartados y
 * pedidos de los últimos 60 días (o desde su alta), del más reciente al más
 * viejo, con lo sospechoso marcado.
 */
export function historialVariante(d: {
  varianteId: string;
  movimientos: MovimientoStock[];
  /** Ventas por folio (de las que aparecen en los movimientos). */
  ventas: Map<string, { estado: string; editada: boolean; cliente?: string }>;
  piezasApartado: { fecha: string; estado: string; persona: string; ventanaId: string }[];
  piezasPedido: { fecha: string; estado: string; persona: string; id: string }[];
  ahora: Date;
  fechaAlta?: string;
}): EventoHistorial[] {
  const desde = new Date(d.ahora.getTime() - DIAS_HISTORIAL * 86400_000).toISOString();
  const inicio = d.fechaAlta && d.fechaAlta > desde ? d.fechaAlta : desde;
  const hayLiquidado = d.piezasApartado.some(p => p.estado === 'liquidada');
  const ev: EventoHistorial[] = [];
  for (const m of d.movimientos) {
    if (m.varianteId !== d.varianteId || m.fecha < inicio) continue;
    const cambio = m.antes !== null && m.despues !== null ? ` (${m.antes} → ${m.despues})` : '';
    const ref = m.referencia ? ` · ${m.tipo === 'venta' || m.tipo === 'cancelacion_venta' ? 'folio ' : ''}${m.referencia}` : '';
    const nota = [m.motivo, m.nota].filter(Boolean).join(': ');
    const e: EventoHistorial = { fecha: m.fecha, tipo: NOMBRES_MOVIMIENTO[m.tipo] ?? m.tipo, texto: `${m.cantidad > 0 ? '+' : ''}${m.cantidad}${cambio}${ref}${nota ? ` · ${nota}` : ''}`, por: m.por };
    if (/carga masiva/i.test(`${m.nota ?? ''} ${m.motivo ?? ''}`) && m.antes !== m.despues) e.sospecha = 'Carga masiva cambió existencia';
    else if (TIPOS_CON_FOLIO.has(m.tipo) && !m.referencia) e.sospecha = 'Movimiento sin folio';
    else if (m.tipo === 'venta' && m.referencia) {
      const v = d.ventas.get(m.referencia);
      if (v && (v.estado === 'cancelada' || v.editada)) e.sospecha = 'Venta editada o cancelada';
      else if (hayLiquidado) e.sospecha = 'Apartado liquidado y vendido en caja';
    }
    ev.push(e);
  }
  for (const p of d.piezasApartado) {
    if (p.fecha < inicio) continue;
    ev.push({ fecha: p.fecha, tipo: 'Apartado', texto: `Ventana ${p.ventanaId} de ${p.persona} · ${p.estado === 'activa' ? 'apartada' : p.estado}`, por: p.persona });
  }
  for (const p of d.piezasPedido) {
    if (p.fecha < inicio) continue;
    ev.push({ fecha: p.fecha, tipo: 'Pedido pagado', texto: `Pedido ${p.id} de ${p.persona} · ${p.estado.replace(/_/g, ' ')}`, por: p.persona });
  }
  return ev.sort((a, b) => b.fecha.localeCompare(a.fecha));
}

// ------------------------------------------------------------ Excel

export function hojasExcel(r: ReturnType<typeof armarReporte>, decisiones: Map<string, Decision>): Hoja[] {
  return [
    {
      nombre: 'No se encontraron',
      columnas: [{ titulo: 'Pieza', ancho: 32 }, { titulo: 'Código', ancho: 18, texto: true }, { titulo: 'Variante', ancho: 16 }, { titulo: 'En sistema', ancho: 12 }, { titulo: 'En apartados', ancho: 13 }, { titulo: 'En pedidos', ancho: 12 }, { titulo: 'Precio etiqueta', ancho: 15 }],
      filas: r.noEncontradas.map(f => [f.nombre, f.codigo, f.variante, f.sistema, f.enApartados, f.enPedidos, { dinero: f.precio }])
    },
    {
      nombre: 'Diferencias',
      columnas: [{ titulo: 'Pieza', ancho: 32 }, { titulo: 'Código', ancho: 18, texto: true }, { titulo: 'Variante', ancho: 16 }, { titulo: 'En tienda', ancho: 11 }, { titulo: 'En sistema al contar', ancho: 18 }, { titulo: 'Diferencia', ancho: 11 }, { titulo: 'Valor (precio etiqueta)', ancho: 20 }, { titulo: 'Fuera de vitrina', ancho: 22 }, { titulo: 'Decisión', ancho: 16 }, { titulo: 'Motivo', ancho: 30 }],
      filas: r.diferencias.map(f => {
        const dec = decisiones.get(f.clave);
        return [f.nombre, f.codigo, f.variante, f.contado, f.esperado, f.diferencia, { dinero: r2(f.diferencia * f.precio) },
          f.lugarFuera ? `${f.lugarFuera}: ${f.fueraCantidad ?? 0}` : '', dec ? (dec.decision === 'ajustada' ? 'Ajustada' : 'Se deja como está') : 'Pendiente', dec?.motivo ?? ''];
      })
    }
  ];
}
