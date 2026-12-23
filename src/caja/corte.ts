// Corte de caja: ventas, correcciones de tickets y efectivo. El cierre guarda
// una copia del resumen calculado para el turno.
import type { MetodoPago } from '../venta/carrito';
import type { VentaRegistrada } from '../venta/registrarVenta';
import type { AjusteVentaCorte, MovimientoEfectivo, TurnoCaja } from './turno';
import { abonosEnCorte, type AbonosEnCorte } from '../concesiones/modelo';

// Cambio físico y saldo a favor no son dinero: salen en el corte solo si se usaron.
export const METODOS: MetodoPago[] = ['efectivo', 'tarjeta', 'transferencia', 'gala', 'regalo', 'souvenir', 'cambio_fisico', 'saldo_favor'];
/** Las que siempre se muestran en el corte; las demás solo si se usaron. */
export const METODOS_BASE: MetodoPago[] = ['efectivo', 'tarjeta', 'transferencia'];
/** Formas de pago que se muestran en un corte (también sirve para cortes guardados antes de Gala/Regalo/Souvenir). */
export const metodosDelCorte = (c: Pick<ResumenCorte, 'porMetodo'>): MetodoPago[] => [
  ...METODOS.filter(m => METODOS_BASE.includes(m) || (c.porMetodo[m]?.pagos ?? 0) > 0 || (c.porMetodo[m]?.monto ?? 0) !== 0).filter(m => c.porMetodo[m]),
  // Tipos de pago agregados en Configuración que se usaron.
  // (El depósito de apartado no es forma de pago del corte: ya entró cuando se depositó; va aparte.)
  ...Object.keys(c.porMetodo).filter(m => !METODOS.includes(m) && m !== 'deposito_apartado' && ((c.porMetodo[m]?.pagos ?? 0) > 0 || (c.porMetodo[m]?.monto ?? 0) !== 0)).sort()
];

/** Depósitos de apartado aplicados en tickets de la caja (no es dinero de hoy). */
export const depositosApartado = (c: Pick<ResumenCorte, 'porMetodo'>) => c.porMetodo.deposito_apartado?.monto ?? 0;

export interface ReferenciaCorte {
  metodo: MetodoPago;
  referencia: string;
  monto: number;
  folio: string;
}

export interface ResumenCorte {
  ventas: number;
  piezas: number;
  /** Total cobrado (IVA incluido). */
  total: number;
  totalEtiqueta: number;
  descuentoMayoreo: number;
  /** Descuentos manuales de Encargado/Admin. */
  descuentoManual: number;
  baseSinIva: number;
  iva: number;
  souvenirs: number;
  /** Ventas a emprendedoras y líderes (con mayoreo) y a público general. */
  totalMayoreo: number;
  totalPublico: number;
  porMetodo: Record<MetodoPago, { monto: number; pagos: number }>;
  /** Pagos con tarjeta y transferencia, para cuadrar con la terminal y el banco. */
  referencias: ReferenciaCorte[];
  cambioEntregado: number;
  /** Lo que pagaron de más y se guardó como saldo a favor (entró dinero, no es venta). */
  excedenteASaldo: number;
  /**
   * Abonos a concesión cobrados en la caja: dinero que entró que NO es venta
   * (no está en porMetodo ni en el total vendido). Su efectivo sí suma al
   * efectivo esperado. Opcional: los cortes guardados antes no lo traen.
   */
  abonosConcesion?: AbonosEnCorte;
  ajustesEdicion: number;
  /**
   * Tickets editados que cambiaron el EFECTIVO (folio y diferencia). Ya están
   * dentro de porMetodo.efectivo; aquí solo se listan para el ticket de corte.
   * Opcional: los cortes guardados antes no lo traen.
   */
  edicionesEfectivo?: { folio: string; monto: number; anulado?: boolean }[];
  primerFolio: string | null;
  ultimoFolio: string | null;
  fondoInicial: number;
  ingresos: number;
  retiros: number;
  /**
   * fondo + efectivo de ventas + ingresos − retiros. El efectivo de ventas ya
   * incluye la diferencia de los tickets editados (del mismo día o de días
   * anteriores): un reembolso en efectivo baja el esperado sin registrar Salida.
   */
  efectivoEsperado: number;
}

const r2 = (n: number) => Math.round(n * 100) / 100;

function vacio(): ResumenCorte {
  return {
    ventas: 0,
    piezas: 0,
    total: 0,
    totalEtiqueta: 0,
    descuentoMayoreo: 0,
    descuentoManual: 0,
    baseSinIva: 0,
    iva: 0,
    souvenirs: 0,
    totalMayoreo: 0,
    totalPublico: 0,
    porMetodo: Object.fromEntries(METODOS.map(m => [m, { monto: 0, pagos: 0 }])) as ResumenCorte['porMetodo'],
    referencias: [],
    cambioEntregado: 0,
    excedenteASaldo: 0,
    abonosConcesion: { monto: 0, abonos: 0, porMetodo: {} },
    ajustesEdicion: 0,
    edicionesEfectivo: [],
    primerFolio: null,
    ultimoFolio: null,
    fondoInicial: 0,
    ingresos: 0,
    retiros: 0,
    efectivoEsperado: 0
  };
}

/** Corte de UNA caja: sus ventas del día más su fondo y movimientos. */
export function calcularCorte(
  turno: Pick<TurnoCaja, 'fondoInicial' | 'movimientos'> & Partial<Pick<TurnoCaja, 'abonosConcesion'>>,
  ventas: (Pick<VentaRegistrada, 'folio' | 'totales' | 'pagos' | 'cambio' | 'cliente' | 'estado'> & { excedenteASaldo?: number })[],
  ajustes: AjusteVentaCorte[] = []
): ResumenCorte {
  const c = vacio();
  const validas = ventas.filter(v => v.estado === 'completada').sort((a, b) => a.folio.localeCompare(b.folio));
  // Anuladas hoy (para reconocer ajustes de anulación guardados antes de que llevaran "tipo").
  const canceladas = new Set(ventas.filter(v => v.estado === 'cancelada').map(v => v.folio));
  for (const v of validas) {
    c.ventas++;
    c.piezas += v.totales.piezas;
    c.total += v.totales.total;
    c.totalEtiqueta += v.totales.totalEtiqueta;
    c.descuentoMayoreo += v.totales.descuentoMayoreo;
    c.descuentoManual += v.totales.descuentoManual ?? 0;
    c.baseSinIva += v.totales.baseSinIva;
    c.iva += v.totales.iva;
    c.souvenirs += v.totales.totalSouvenirs;
    if (v.cliente.tipo === 'publico') c.totalPublico += v.totales.total;
    else c.totalMayoreo += v.totales.total;
    c.cambioEntregado += v.cambio;
    c.excedenteASaldo += Number(v.excedenteASaldo) || 0;
    for (const p of v.pagos) {
      const m = (c.porMetodo[p.metodo] ??= { monto: 0, pagos: 0 });
      m.monto += p.monto;
      m.pagos++;
      if (p.referencia) c.referencias.push({ metodo: p.metodo, referencia: p.referencia, monto: p.monto, folio: v.folio });
    }
  }
  for (const ajuste of ajustes) {
    c.ajustesEdicion++;
    const d = ajuste.diferencia;
    // Anular un ticket pagado en efectivo = se le devuelve ese efectivo de la caja de hoy
    // (así lo pide la app al anular): baja el esperado UNA vez, igual que una edición.
    // Solo se marca para que en el corte no se vea como "editado".
    if (d.porMetodo.efectivo) {
      const anulado = ajuste.tipo === 'anulacion' || canceladas.has(ajuste.folio);
      c.edicionesEfectivo!.push({ folio: ajuste.folio, monto: r2(d.porMetodo.efectivo), ...(anulado ? { anulado: true } : {}) });
    }
    // Del mismo día: la venta ya trae sus pagos nuevos (porMetodo ya está bien).
    // Si se ANULÓ el mismo día, la venta está 'cancelada' y no entra en porMetodo:
    // su cobro y su devolución se cancelan entre sí, así que NO se resta otra vez
    // (el ajuste y el estado 'cancelada' se guardan en la misma transacción).
    if (ajuste.fechaVenta === ajuste.fechaDia) continue;
    c.piezas += d.piezas;
    c.total += d.total;
    c.totalEtiqueta += d.totalEtiqueta;
    c.descuentoMayoreo += d.descuentoMayoreo;
    c.descuentoManual += d.descuentoManual;
    c.baseSinIva += d.baseSinIva;
    c.iva += d.iva;
    c.souvenirs += d.souvenirs;
    c.totalMayoreo += d.totalMayoreo;
    c.totalPublico += d.totalPublico;
    c.cambioEntregado += d.cambioEntregado;
    c.excedenteASaldo += d.excedenteASaldo;
    Object.entries(d.porMetodo).forEach(([metodo, monto]) => {
      const m = (c.porMetodo[metodo] ??= { monto: 0, pagos: 0 });
      m.monto += monto;
    });
  }
  c.primerFolio = validas[0]?.folio ?? null;
  c.ultimoFolio = validas[validas.length - 1]?.folio ?? null;
  c.fondoInicial = turno.fondoInicial;
  c.ingresos = sumaMovimientos(turno.movimientos, 'ingreso');
  c.retiros = sumaMovimientos(turno.movimientos, 'retiro');
  const abonos = turno.abonosConcesion ?? [];
  c.abonosConcesion = abonosEnCorte(abonos);
  abonos.forEach(a => { if (a.referencia) c.referencias.push({ metodo: a.metodo, referencia: a.referencia, monto: a.monto, folio: a.folioAbono }); });
  return redondear(c);
}

function sumaMovimientos(movs: MovimientoEfectivo[], tipo: MovimientoEfectivo['tipo']) {
  return movs.filter(m => m.tipo === tipo && !m.anulado).reduce((s, m) => s + m.monto, 0);
}

/** Efectivo de los abonos a concesión (va a la caja, como el de las ventas). */
export const efectivoAbonos = (c: Pick<ResumenCorte, 'abonosConcesion'>) => c.abonosConcesion?.porMetodo.efectivo ?? 0;
/** Total de abonos a concesión del corte (0 en cortes de antes). */
export const totalAbonos = (c: Pick<ResumenCorte, 'abonosConcesion'>) => c.abonosConcesion?.monto ?? 0;

function redondear(c: ResumenCorte): ResumenCorte {
  const n = (k: keyof ResumenCorte) => ((c[k] as number) = r2(c[k] as number));
  (['total', 'totalEtiqueta', 'descuentoMayoreo', 'descuentoManual', 'baseSinIva', 'iva', 'souvenirs', 'totalMayoreo', 'totalPublico', 'cambioEntregado', 'excedenteASaldo', 'fondoInicial', 'ingresos', 'retiros'] as const).forEach(n);
  Object.keys(c.porMetodo).forEach(m => (c.porMetodo[m].monto = r2(c.porMetodo[m].monto)));
  c.efectivoEsperado = r2(c.fondoInicial + c.porMetodo.efectivo.monto + efectivoAbonos(c) + c.ingresos - c.retiros);
  return c;
}

/** Corte general: la suma de los cortes de cada caja. */
export function sumarCortes(cortes: ResumenCorte[]): ResumenCorte {
  const g = vacio();
  for (const c of cortes) {
    for (const k of ['ventas', 'piezas', 'total', 'totalEtiqueta', 'descuentoMayoreo', 'descuentoManual', 'baseSinIva', 'iva', 'souvenirs', 'totalMayoreo', 'totalPublico', 'cambioEntregado', 'excedenteASaldo', 'ajustesEdicion', 'fondoInicial', 'ingresos', 'retiros'] as const) {
      g[k] += Number(c[k]) || 0;
    }
    new Set([...METODOS, ...Object.keys(c.porMetodo)]).forEach(m => {
      const t = (g.porMetodo[m] ??= { monto: 0, pagos: 0 });
      t.monto += c.porMetodo[m]?.monto ?? 0;
      t.pagos += c.porMetodo[m]?.pagos ?? 0;
    });
    g.referencias.push(...c.referencias);
    const a = c.abonosConcesion;
    if (a) {
      g.abonosConcesion!.monto = r2(g.abonosConcesion!.monto + a.monto);
      g.abonosConcesion!.abonos += a.abonos;
      Object.entries(a.porMetodo).forEach(([m, x]) => { g.abonosConcesion!.porMetodo[m] = r2((g.abonosConcesion!.porMetodo[m] ?? 0) + x); });
    }
    g.edicionesEfectivo!.push(...(c.edicionesEfectivo ?? []));
    if (c.primerFolio && (!g.primerFolio || c.primerFolio < g.primerFolio)) g.primerFolio = c.primerFolio;
    if (c.ultimoFolio && (!g.ultimoFolio || c.ultimoFolio > g.ultimoFolio)) g.ultimoFolio = c.ultimoFolio;
  }
  g.referencias.sort((a, b) => a.folio.localeCompare(b.folio));
  redondear(g);
  g.efectivoEsperado = r2(cortes.reduce((s, c) => s + c.efectivoEsperado, 0));
  return g;
}

/** Diferencia del cierre: positivo = sobrante, negativo = faltante. */
export function diferenciaCierre(contado: number, esperado: number): number {
  return r2(contado - esperado);
}

export function textoDiferencia(dif: number, dinero: (n: number) => string): string {
  if (dif === 0) return 'Cuadra exacto';
  return dif > 0 ? `Sobrante de ${dinero(dif)}` : `Faltante de ${dinero(-dif)}`;
}

export function validarMovimiento(tipo: string, monto: number | null, motivo: string, efectivoEnCaja?: number): string | null {
  if (tipo !== 'retiro' && tipo !== 'ingreso') return 'Elige si es una salida o una entrada de efectivo.';
  if (monto === null || monto <= 0) return 'Escribe el monto, por ejemplo 500.';
  // No puede salir más efectivo del que debería haber en la caja.
  if (tipo === 'retiro' && efectivoEnCaja !== undefined && Math.round(monto * 100) > Math.round(efectivoEnCaja * 100)) {
    return `En la caja debería haber ${efectivoEnCaja.toLocaleString('es-MX', { style: 'currency', currency: 'MXN' })} en efectivo; no puede salir más que eso. Revisa el monto.`;
  }
  if (!motivo.trim()) return 'Escribe el motivo (por ejemplo: pago a proveedor, depósito al banco, más cambio).';
  return null;
}

/** Suma de la diferencia en efectivo de los tickets editados (para el renglón "Tickets editados"). */
export const totalEdicionesEfectivo = (c: Pick<ResumenCorte, 'edicionesEfectivo'>) => r2((c.edicionesEfectivo ?? []).reduce((s, x) => s + x.monto, 0));
