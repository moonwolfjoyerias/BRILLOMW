// "Igualar existencia a lo contado" (solo Administración). Funciones puras.
//
// Lo ubicado en Vitrinas (brilloUbicacionPiezas) es el inventario real al
// momento del corte. Por variante:
//   nueva = max(0, ubicadas + movimientos netos desde el corte)
// Los pedidos pagados sin entregar NO se suman: ya se descontaron de la existencia
// al pedirse o al apartarse. Se muestran solo como información.
// Los movimientos de esta misma herramienta (tipo 'ajuste_conteo') no cuentan.
// Tallas por revisar ("nueva__…") y códigos sin alta quedan aparte: no se tocan.
//
// REGLA DE ORO: esta herramienta solo cambia productos.variantes[].stock (y
// disponible) y anota movimientos. Nunca escribe ubicaciones, plano, ventas,
// cortes de caja, comprasBrillo ni comisiones.
import type { Hoja } from '../exportar/xlsx';
import { etiquetaVariante, type Producto } from '../pagina/producto';
import { esTallaNueva } from '../pagina/tallaNueva';
import type { UbicadaDeMas } from '../ubicaciones/deMas';
import type { UbicacionPieza } from '../ubicaciones/modelo';
import type { MovimientoStock } from './modelo';

export const COL_CORTES = 'brilloCortesInventario';
export const SUB_PARTES = 'partes';
export const POR_PARTE = 300;
export const TIPO_CONTEO = 'ajuste_conteo' as const;
export const PALABRA_CONFIRMAR = 'IGUALAR';

/** "2026-12-28T00:00" en hora del centro de México (UTC−6, sin horario de verano) → ms. */
export const msHoraMexico = (local: string) => Date.parse(`${local.length === 16 ? `${local}:00` : local}-06:00`);
/** ms → "2026-12-28T00:00" en hora del centro de México. */
export const localMexico = (ms: number) => new Date(ms - 6 * 3600000).toISOString().slice(0, 16);
/** "27 dic 2026, 23:30" (hora de México). */
export const textoCorte = (ms: number) => new Date(ms).toLocaleString('es-MX', { timeZone: 'America/Mexico_City', dateStyle: 'medium', timeStyle: 'short' });
export const CORTE_POR_OMISION = '2026-12-28T00:00';
const NOTA_PEDIDOS_CORTA = 'ya descontados; si alguna sigue en vitrina, réstala a mano';
/** Nota de la columna de pedidos (tabla y Excel). */
export const NOTA_PEDIDOS = 'Solo información: ya descontados; si alguna sigue en vitrina, réstala a mano.';

export const claveVariante = (productoId: string, varianteId: string) => `${productoId}__${varianteId}`;

export interface FilaIgualar {
  productoId: string;
  varianteId: string;
  nombre: string;
  codigo: string;
  variante: string;
  /** Precio de venta (etiqueta). */
  precio: number;
  sistema: number;
  ubicadas: number;
  /** Ubicadas en espacios marcados "Aquí hay piezas apartadas (no contar)". */
  fueraApartados: number;
  movimientos: number;
  pedidos: number;
  nueva: number;
  delta: number;
}

export interface Pendiente { tipo: 'talla' | 'sin_alta' | 'sin_producto'; nombre: string; detalle: string; piezas: number }

export interface Grupo { variantes: number; piezas: number; valor: number }
export interface Totales { suben: Grupo; bajan: Grupo; iguales: number; sistema: number; nueva: number; fueraApartados: number }

export interface ResultadoIgualar { filas: FilaIgualar[]; pendientes: Pendiente[]; totales: Totales }

const r2 = (n: number) => Math.round(n * 100) / 100;

export function calcularIgualar(d: {
  productos: Pick<Producto, 'id' | 'nombre' | 'codigo' | 'precioEtiqueta' | 'variantes' | 'servicio'>[];
  ubicaciones: UbicacionPieza[];
  /** Movimientos con fecha ≥ corte (los de 'ajuste_conteo' se ignoran aquí). */
  movimientos: Pick<MovimientoStock, 'productoId' | 'varianteId' | 'tipo' | 'cantidad'>[];
  /** Pedidos pagados sin entregar por variante (Reservas.pedidos). Solo información: no cambian la nueva existencia. */
  pedidos: Map<string, number>;
  /** Espacios "Aquí hay piezas apartadas (no contar)". */
  excluir?: Set<string>;
  /** Ubicadas de más pendientes (para listar códigos sin alta). */
  deMas?: UbicadaDeMas[];
}): ResultadoIgualar {
  const excluir = d.excluir ?? new Set<string>();
  const ubic = new Map<string, { dentro: number; fuera: number }>();
  const pendientes: Pendiente[] = [];
  const porId = new Map(d.productos.map(p => [p.id, p]));
  for (const u of d.ubicaciones) {
    let dentro = 0, fuera = 0;
    for (const [e, n] of Object.entries(u.lugares ?? {})) {
      const c = Math.max(0, Math.floor(Number(n) || 0));
      if (excluir.has(e)) fuera += c; else dentro += c;
    }
    if (!dentro && !fuera) continue;
    const p = porId.get(u.productoId);
    if (esTallaNueva(u.varianteId)) {
      pendientes.push({ tipo: 'talla', nombre: p?.nombre ?? u.productoId, detalle: `Talla por revisar ${u.varianteId.replace(/^nueva__/, '')}`, piezas: dentro + fuera });
      continue;
    }
    if (!p || !p.variantes.some(v => v.id === u.varianteId)) {
      pendientes.push({ tipo: 'sin_producto', nombre: p?.nombre ?? u.productoId, detalle: p ? `La variante ${u.varianteId} ya no existe` : 'El producto ya no existe', piezas: dentro + fuera });
      continue;
    }
    const k = claveVariante(u.productoId, u.varianteId);
    const x = ubic.get(k) ?? { dentro: 0, fuera: 0 };
    x.dentro += dentro; x.fuera += fuera;
    ubic.set(k, x);
  }
  for (const m of d.deMas ?? []) {
    if (m.estado === 'pendiente' && m.tipo === 'sin_alta') pendientes.push({ tipo: 'sin_alta', nombre: m.codigo ?? m.nombre, detalle: `Código sin alta en ${m.lugar}`, piezas: m.cantidad });
  }
  const mov = new Map<string, number>();
  for (const m of d.movimientos) {
    if ((m.tipo as string) === TIPO_CONTEO) continue;
    const k = claveVariante(m.productoId, m.varianteId);
    mov.set(k, (mov.get(k) ?? 0) + (Number(m.cantidad) || 0));
  }
  const filas: FilaIgualar[] = [];
  for (const p of d.productos) {
    if (p.servicio) continue;
    for (const v of p.variantes) {
      if (esTallaNueva(v.id)) continue;
      const k = claveVariante(p.id, v.id);
      const u = ubic.get(k) ?? { dentro: 0, fuera: 0 };
      const sistema = Math.floor(Number(v.stock) || 0);
      const movimientos = mov.get(k) ?? 0;
      const pedidos = d.pedidos.get(k) ?? 0;
      const nueva = Math.max(0, u.dentro + movimientos);
      filas.push({
        productoId: p.id, varianteId: v.id, nombre: p.nombre, codigo: String((v as { codigo?: string }).codigo || p.codigo || ''),
        variante: etiquetaVariante(v) || 'Única', precio: Number(p.precioEtiqueta) || 0,
        sistema, ubicadas: u.dentro, fueraApartados: u.fuera, movimientos, pedidos, nueva, delta: nueva - sistema
      });
    }
  }
  filas.sort((a, b) => a.nombre.localeCompare(b.nombre) || a.variante.localeCompare(b.variante));
  return { filas, pendientes, totales: totalesDe(filas) };
}

export function totalesDe(filas: FilaIgualar[]): Totales {
  const g = (f: FilaIgualar[]): Grupo => ({ variantes: f.length, piezas: f.reduce((s, x) => s + Math.abs(x.delta), 0), valor: r2(f.reduce((s, x) => s + Math.abs(x.delta) * x.precio, 0)) });
  return {
    suben: g(filas.filter(f => f.delta > 0)),
    bajan: g(filas.filter(f => f.delta < 0)),
    iguales: filas.filter(f => f.delta === 0).length,
    sistema: filas.reduce((s, f) => s + Math.max(0, f.sistema), 0),
    nueva: filas.reduce((s, f) => s + f.nueva, 0),
    fueraApartados: filas.reduce((s, f) => s + f.fueraApartados, 0)
  };
}

const normal = (t: string) => t.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
/** Buscador (nombre, código, variante) y filtro suben/bajan/iguales. */
export function filtrarFilas(filas: FilaIgualar[], texto: string, filtro: 'todas' | 'suben' | 'bajan' | 'iguales'): FilaIgualar[] {
  const q = normal(texto.trim());
  return filas.filter(f =>
    (filtro === 'todas' || (filtro === 'suben' ? f.delta > 0 : filtro === 'bajan' ? f.delta < 0 : f.delta === 0))
    && (!q || normal(`${f.nombre} ${f.codigo} ${f.variante}`).includes(q)));
}

/** Movimientos en Vitrinas (agregar, mover, retirar…) después del corte: se avisan. */
const ACCIONES_VITRINAS = new Set(['ubicar_piezas', 'reasignar_ubicacion', 'ubicar_talla_nueva', 'codigo_sin_alta', 'descartar_ubicadas_de_mas', 'recuperar_ubicaciones', 'ubicar_por_revision', 'deshacer_quitar_espacio', 'descartar_talla_vitrina']);
export function advertenciasVitrinas<R extends { id: string; accion?: string; descripcion: string; modulo: string }>(registros: R[], msDe: (r: R) => number, corteMs: number): { ms: number; descripcion: string }[] {
  return registros
    .filter(r => r.modulo === 'inventario' && ACCIONES_VITRINAS.has(String(r.accion ?? '')) && msDe(r) > corteMs)
    .map(r => ({ ms: msDe(r), descripcion: r.descripcion }))
    .sort((a, b) => a.ms - b.ms);
}

export const nombreArchivo = (corteMs: number) => `Inventario sistema vs contado ${localMexico(corteMs).slice(0, 10)}`;

/** Excel de la vista previa: todas las columnas, más pendientes y resumen. */
export function hojasIgualar(r: ResultadoIgualar, corteMs: number, espaciosFuera: string[]): Hoja[] {
  const t = r.totales;
  return [
    {
      nombre: 'Sistema vs contado',
      columnas: [
        { titulo: 'Producto', ancho: 34 }, { titulo: 'Código', ancho: 16, texto: true }, { titulo: 'Variante', ancho: 14 }, { titulo: 'Precio de venta', ancho: 14 },
        { titulo: 'Existencia en sistema', ancho: 12 }, { titulo: 'Ubicadas', ancho: 10 }, { titulo: 'En espacios de apartados (no cuentan)', ancho: 14 },
        { titulo: 'Movimientos desde el corte', ancho: 14 }, { titulo: 'Pedidos pagados sin entregar (solo información: ya descontados; si alguna sigue en vitrina, réstala a mano)', ancho: 24 },
        { titulo: 'Nueva existencia', ancho: 12 }, { titulo: 'Diferencia', ancho: 11 }, { titulo: 'Valor de la diferencia', ancho: 16 },
        { titulo: 'Producto id', ancho: 22, texto: true }, { titulo: 'Variante id', ancho: 14, texto: true }
      ],
      filas: r.filas.map(f => [f.nombre, f.codigo, f.variante, { dinero: f.precio }, f.sistema, f.ubicadas, f.fueraApartados, f.movimientos, f.pedidos, f.nueva, f.delta, { dinero: r2(f.delta * f.precio) }, f.productoId, f.varianteId])
    },
    {
      nombre: 'Pendientes de Admin',
      columnas: [{ titulo: 'Tipo', ancho: 18 }, { titulo: 'Producto o código', ancho: 34 }, { titulo: 'Detalle', ancho: 40 }, { titulo: 'Piezas', ancho: 10 }],
      filas: r.pendientes.map(p => [p.tipo === 'talla' ? 'Talla por revisar' : p.tipo === 'sin_alta' ? 'Código sin alta' : 'Sin producto', p.nombre, p.detalle, p.piezas])
    },
    {
      nombre: 'Resumen',
      columnas: [{ titulo: 'Concepto', ancho: 40 }, { titulo: 'Valor', ancho: 22 }],
      filas: [
        ['Corte (hora de México)', textoCorte(corteMs)],
        ['Variantes que suben', t.suben.variantes], ['Piezas que suben', t.suben.piezas], ['Valor que sube', { dinero: t.suben.valor }],
        ['Variantes que bajan', t.bajan.variantes], ['Piezas que bajan', t.bajan.piezas], ['Valor que baja', { dinero: t.bajan.valor }],
        ['Variantes iguales', t.iguales], ['Piezas en sistema', t.sistema], ['Piezas nuevas', t.nueva],
        ['Piezas en espacios de apartados (no cuentan)', t.fueraApartados], ['Espacios de apartados', espaciosFuera.join(', ') || '—'],
        ['Pedidos pagados sin entregar', `No se suman: ${NOTA_PEDIDOS_CORTA}`]
      ]
    }
  ];
}

// ---------------------------------------------------------------- foto del corte

export type EstadoCorte = 'aplicando' | 'aplicado' | 'deshaciendo' | 'deshecho';

export interface FilaCorte {
  productoId: string; varianteId: string; nombre: string; variante: string; codigo: string; precio: number;
  /** De la vista previa. */
  antes: number; nueva: number; delta: number;
  aplicada: boolean;
  /** Lo que de verdad había y quedó al aplicar (respeta ventas entre la vista previa y Aplicar). */
  antesReal?: number; despuesReal?: number;
  deshecha?: boolean;
}

export const idCorte = (corteMs: number) => `CORTE-${corteMs}`;
export const idParte = (n: number) => String(n).padStart(3, '0');

/** Reparte las filas en partes de ≤300, con las variantes de un mismo producto juntas cuando se puede. */
export function partesDe(filas: FilaIgualar[]): FilaCorte[][] {
  const out: FilaCorte[][] = [];
  const orden = [...filas].sort((a, b) => a.productoId.localeCompare(b.productoId) || a.varianteId.localeCompare(b.varianteId));
  for (let i = 0; i < orden.length; i += POR_PARTE) {
    out.push(orden.slice(i, i + POR_PARTE).map(f => ({
      productoId: f.productoId, varianteId: f.varianteId, nombre: f.nombre, variante: f.variante, codigo: f.codigo, precio: f.precio,
      antes: f.sistema, nueva: f.nueva, delta: f.delta, aplicada: f.delta === 0
    })));
  }
  return out;
}

/** Nueva existencia al aplicar: lo que hay ahora + delta de la vista previa (nunca negativa). */
export const stockAlAplicar = (actual: number, delta: number) => Math.max(0, actual + delta);
/** Al deshacer: lo que hay ahora − lo que de verdad cambió al aplicar (nunca negativa). */
export const stockAlDeshacer = (actual: number, f: Pick<FilaCorte, 'antesReal' | 'despuesReal'>) => Math.max(0, actual - ((f.despuesReal ?? 0) - (f.antesReal ?? 0)));
