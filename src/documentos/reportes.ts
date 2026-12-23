// Reportes de Documentos (por rango de fechas), puros para probarlos:
// tipo de pago, tipo de pago por cliente, por usuario (quien cobró),
// descuentos manuales, piezas más vendidas y movimientos de efectivo.
import { normalTelefono } from '../personas/telefono';
import { dineroQueEntro, metodosDinero } from '../pagos/tipos';
import type { VentaRegistrada } from '../venta/registrarVenta';
import type { TurnoCaja } from '../caja/turno';

const r2 = (n: number) => Math.round(n * 100) / 100;

export interface FilaMetodo { metodo: string; tickets: number; monto: number }
export interface FilaGrupo { nombre: string; tickets: number; total: number; porMetodo: Record<string, { tickets: number; monto: number }> }

export type TipoClienteReporte = 'Público general' | 'Emprendedora' | 'Líder' | 'Emprendedora sin alta';

export function tipoCliente(v: Pick<VentaRegistrada, 'cliente'>): TipoClienteReporte {
  if (v.cliente.tipo === 'publico') return 'Público general';
  if (v.cliente.sinAlta) return 'Emprendedora sin alta';
  return v.cliente.tipo === 'lider' ? 'Líder' : 'Emprendedora';
}

function agrupar(ventas: VentaRegistrada[], clave: (v: VentaRegistrada) => string): FilaGrupo[] {
  const m = new Map<string, FilaGrupo>();
  for (const v of ventas) {
    const k = clave(v);
    const g = m.get(k) ?? { nombre: k, tickets: 0, total: 0, porMetodo: {} };
    g.tickets++;
    g.total = r2(g.total + v.totales.total);
    for (const p of v.pagos) {
      const x = (g.porMetodo[p.metodo] ??= { tickets: 0, monto: 0 });
      x.monto = r2(x.monto + p.monto);
    }
    for (const metodo of new Set(v.pagos.map(p => p.metodo))) g.porMetodo[metodo].tickets++;
    m.set(k, g);
  }
  return [...m.values()].sort((a, b) => b.total - a.total);
}

export interface Reporte {
  ventas: number;
  canceladas: number;
  total: number;
  piezas: number;
  ticketPromedio: number;
  /** Lo que entró en dinero (sin saldo a favor, cambio físico, gala, regalo, souvenir ni concesión). */
  dineroEntro: number;
  /** Lo pagado con saldo a favor (no es dinero que entra). */
  pagadoConSaldo: number;
  porMetodo: FilaMetodo[];
  porCliente: FilaGrupo[];
  porUsuario: FilaGrupo[];
  porCaja: FilaGrupo[];
  descuentos: { tickets: number; monto: number; porMotivo: { motivo: string; piezas: number }[] };
  masVendidas: { nombre: string; codigo: string; piezas: number; importe: number }[];
  movimientos: { fecha: string; caja: string; tipo: 'retiro' | 'ingreso'; monto: number; motivo: string; por: string }[];
  /** Quiénes compraron con "Mayoreo sin alta" (para invitarlas a darse de alta). */
  sinAlta: FilaSinAlta[];
  /** Promedio de dinero recibido por día con caja abierta (ver promedioDineroPorDia). */
  promedioDia: PromedioDia;
  /** Total de los tickets, antes de restar las devoluciones de concesión. */
  totalBruto: number;
  /** Piezas que regresaron de concesiones en el periodo (restan del total vendido y de las piezas, como una devolución). */
  devolucionesConcesion: DevueltoConcesion;
}

export interface DevueltoConcesion { monto: number; piezas: number; devoluciones: number }
const SIN_DEVOLUCIONES: DevueltoConcesion = { monto: 0, piezas: 0, devoluciones: 0 };

export interface PromedioDia {
  /** Días del periodo con al menos un turno de caja (abrió alguna caja). */
  dias: number;
  /** Dinero que entró (ventas + abonos a concesión) en el periodo. */
  total: number;
  /** Por día; null si no hubo días con caja. */
  porDia: number | null;
  efectivo: number;
  terminal: number;
  transferencia: number;
  /** Otros tipos de pago que son dinero (dados de alta en Configuración). */
  otros: number;
}

/**
 * Promedio de dinero recibido por día: solo el DINERO QUE ENTRÓ (efectivo,
 * terminal, transferencia y otros tipos que son dinero; nunca saldo a favor,
 * cambio físico, gala, regalo, souvenir, concesión ni tarjeta de regalo) de
 * las ventas completadas, más los abonos a concesión cobrados en caja,
 * entre los días en que abrió alguna caja (no entre todos los días).
 */
export function promedioDineroPorDia(todas: VentaRegistrada[], turnos: Pick<TurnoCaja, 'fecha' | 'abonosConcesion'>[]): PromedioDia {
  const dinero = new Set(metodosDinero());
  const por: Record<string, number> = {};
  const sumar = (metodo: string, monto: number) => { if (dinero.has(metodo)) por[metodo] = (por[metodo] ?? 0) + (Number(monto) || 0); };
  todas.filter(v => v.estado === 'completada').forEach(v => v.pagos.forEach(p => sumar(p.metodo, p.monto)));
  turnos.forEach(t => (t.abonosConcesion ?? []).forEach(a => sumar(a.metodo, a.monto)));
  const dias = new Set(turnos.map(t => t.fecha).filter(Boolean)).size;
  const total = r2(Object.values(por).reduce((a, b) => a + b, 0));
  const otros = Object.entries(por).filter(([m]) => !['efectivo', 'tarjeta', 'transferencia'].includes(m)).reduce((a, [, b]) => a + b, 0);
  const dia = (x: number) => (dias ? r2(x / dias) : 0);
  return {
    dias, total, porDia: dias ? r2(total / dias) : null,
    efectivo: dia(por.efectivo ?? 0), terminal: dia(por.tarjeta ?? 0), transferencia: dia(por.transferencia ?? 0), otros: dia(otros)
  };
}

export interface FilaSinAlta { nombre: string; telefono: string; compras: number; piezas: number; total: number; ultima: string; folios: string[] }

/** Ventas "Mayoreo sin alta" agrupadas por persona (mismo teléfono = misma persona). */
export function relacionSinAlta(ventas: VentaRegistrada[]): FilaSinAlta[] {
  const m = new Map<string, FilaSinAlta>();
  for (const v of ventas) {
    if (v.estado !== 'completada' || !v.cliente.sinAlta) continue;
    const tel = normalTelefono(v.cliente.sinAlta.telefono);
    const k = tel || v.cliente.nombre.trim().toLowerCase();
    const f = m.get(k) ?? { nombre: v.cliente.nombre, telefono: v.cliente.sinAlta.telefono || '', compras: 0, piezas: 0, total: 0, ultima: '', folios: [] };
    f.compras++;
    f.piezas += v.totales.piezas;
    f.total = r2(f.total + v.totales.total);
    f.folios.push(v.folio);
    if (v.fechaDia >= f.ultima) { f.ultima = v.fechaDia; f.nombre = v.cliente.nombre; }
    m.set(k, f);
  }
  return [...m.values()].sort((a, b) => b.ultima.localeCompare(a.ultima) || b.total - a.total);
}

export function calcularReporte(todas: VentaRegistrada[], turnos: TurnoCaja[] = [], devueltas: DevueltoConcesion = SIN_DEVOLUCIONES): Reporte {
  const ventas = todas.filter(v => v.estado === 'completada');
  const totalBruto = r2(ventas.reduce((s, v) => s + v.totales.total, 0));
  // Lo que regresó de concesiones resta del total vendido (no toca el dinero que entró).
  const total = r2(totalBruto - devueltas.monto);
  const metodos = new Map<string, FilaMetodo>();
  for (const v of ventas) {
    for (const p of v.pagos) {
      const f = metodos.get(p.metodo) ?? { metodo: p.metodo, tickets: 0, monto: 0 };
      f.monto = r2(f.monto + p.monto);
      metodos.set(p.metodo, f);
    }
    for (const metodo of new Set(v.pagos.map(p => p.metodo))) metodos.get(metodo)!.tickets++;
  }
  const motivos = new Map<string, number>();
  let ticketsDesc = 0;
  let montoDesc = 0;
  const piezas = new Map<string, { nombre: string; codigo: string; piezas: number; importe: number }>();
  for (const v of ventas) {
    const conDesc = v.lineas.filter(l => l.descuentoManual);
    if (conDesc.length) { ticketsDesc++; montoDesc += v.totales.descuentoManual ?? 0; }
    conDesc.forEach(l => motivos.set(l.descuentoManual!.motivo, (motivos.get(l.descuentoManual!.motivo) ?? 0) + l.cantidad));
    v.lineas.filter(l => !l.esServicio && !l.garantia).forEach(l => {
      const k = l.productoId ?? l.nombre;
      const p = piezas.get(k) ?? { nombre: l.nombre, codigo: l.codigo, piezas: 0, importe: 0 };
      p.piezas += l.cantidad;
      p.importe = r2(p.importe + l.importe);
      piezas.set(k, p);
    });
  }
  return {
    ventas: ventas.length,
    canceladas: todas.length - ventas.length,
    total,
    totalBruto,
    devolucionesConcesion: devueltas,
    piezas: ventas.reduce((s, v) => s + v.totales.piezas, 0) - devueltas.piezas,
    ticketPromedio: ventas.length ? r2(totalBruto / ventas.length) : 0,
    porMetodo: [...metodos.values()].sort((a, b) => b.monto - a.monto),
    dineroEntro: dineroQueEntro(Object.fromEntries([...metodos.values()].map(x => [x.metodo, { monto: x.monto }]))),
    pagadoConSaldo: r2(metodos.get('saldo_favor')?.monto ?? 0),
    porCliente: agrupar(ventas, tipoCliente),
    porUsuario: agrupar(ventas, v => v.cobradoPor?.nombre || 'Sin nombre'),
    porCaja: agrupar(ventas, v => v.caja),
    descuentos: { tickets: ticketsDesc, monto: r2(montoDesc), porMotivo: [...motivos].map(([motivo, n]) => ({ motivo, piezas: n })).sort((a, b) => b.piezas - a.piezas) },
    masVendidas: [...piezas.values()].sort((a, b) => b.piezas - a.piezas || b.importe - a.importe),
    movimientos: turnos.flatMap(t => (t.movimientos ?? []).map(m => ({ fecha: t.fecha, caja: t.caja, tipo: m.tipo, monto: m.monto, motivo: m.motivo, por: m.por?.nombre ?? '' })))
      .sort((a, b) => a.fecha.localeCompare(b.fecha)),
    sinAlta: relacionSinAlta(ventas),
    promedioDia: promedioDineroPorDia(ventas, turnos)
  };
}
