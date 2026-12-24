// Concesiones: crédito a nombre de una e/l. Se crea al vender con el método
// "Concesión" (solo Administración) y se paga con abonos en Caja.
//
// Documento concesiones/{id} (la misma forma que valida firestore.rules del
// portal, rama claude/concesiones-credito):
//   { personaId, personaNombre, folioVenta, fecha, piezas: [{id, nombre, precio}],
//     total, abonos: [{monto, metodo, folioAbono, caja, por, fecha}],
//     pagado, saldo, estado: 'abierta'|'pagada'|'cancelada', creadaPor, notas }
//
// NO son compras: no cuentan para Plan MW, comisiones, rangos, constancia,
// puntos ni "Total invertido" (ver compraDeVenta en compras/modelo.ts).
// Aquí solo hay cálculos (sin Firestore), para probarlos.
import type { PagoRegistrado } from '../venta/carrito';
import type { LineaVendida } from '../venta/registrarVenta';

export const COL_CONCESIONES = 'concesiones';
export const METODO_CONCESION = 'concesion';
/** Contador de folios de abonos (brilloContadores/abonosConcesion). */
export const CONTADOR_ABONOS = 'abonosConcesion';

export interface PiezaConcesion { id: string; nombre: string; precio: number }
export interface AbonoConcesion {
  monto: number;
  metodo: string;
  folioAbono: string;
  /** Turno de caja donde se cobró (brilloTurnosCaja/{id}). */
  caja: string;
  por: string;
  fecha: string;
}
/** 'devuelta': regresó todas sus piezas sin haber abonado nada. */
export type EstadoConcesion = 'abierta' | 'pagada' | 'cancelada' | 'devuelta';

/** Una pieza que regresó (su lugar en concesiones/{id}.piezas, la variante y lo que baja). */
export interface PiezaDevuelta { indice: number; productoId: string; varianteId: string; nombre: string; variante: string; precio: number; valor: number }
/** "Regresó piezas": la e/l devuelve piezas sin pagarlas. No es dinero ni compra. */
export interface DevolucionConcesion {
  piezas: PiezaDevuelta[]; monto: number; por: string; fecha: string; motivo?: string;
  /** true: las piezas ya se habían regresado al inventario a mano; no se sumaron existencias. */
  yaEnInventario?: boolean;
}
export interface Concesion {
  id: string;
  personaId: string;
  personaNombre: string;
  folioVenta: string;
  fecha: string;
  piezas: PiezaConcesion[];
  total: number;
  abonos: AbonoConcesion[];
  pagado: number;
  saldo: number;
  estado: EstadoConcesion;
  creadaPor: string;
  notas: string;
  /** Piezas que regresó (no existe en las concesiones nuevas: la regla de alta no la permite). */
  devoluciones?: DevolucionConcesion[];
  motivoCancelacion?: string;
  canceladaPor?: string;
  canceladaEn?: string;
}

/** Abono guardado también en el turno de la caja: así entra a su corte. */
export interface AbonoTurno {
  folioAbono: string;
  concesionId: string;
  personaNombre: string;
  monto: number;
  metodo: string;
  referencia?: string;
  saldoQueda: number;
  por: string;
  fecha: string;
  /**
   * Pago a nombre de la persona (varias concesiones con un solo folio): es UNA
   * entrada en el turno con el monto completo, así el corte lo suma una vez.
   * Aquí va cómo se repartió; concesionId es la primera que tocó y saldoQueda
   * es lo que la persona sigue debiendo en total.
   */
  personaId?: string;
  reparto?: RepartoPago[];
  /** "¿Esta venta es de otra emprendedora?": a quién le contó como compra (solo informativo; el dinero ya está en monto). */
  ventaDe?: { personaId: string; personaNombre: string; monto: number }[];
}

const r2 = (n: number) => Math.round(n * 100) / 100;
/** Diferencias de menos de medio centavo cuentan como 0 (igual que la regla). */
const CASI_CERO = 0.005;

export const esConcesion = (p: Pick<PagoRegistrado, 'metodo'>) => p.metodo === METODO_CONCESION;
/** Solo Administración puede vender a concesión. */
export const puedeUsarConcesion = (rol: string) => rol === 'admin';
/** Lo que de una venta se va a concesión (si pagó una parte en dinero, solo el resto). */
export const montoConcesion = (pagos: Pick<PagoRegistrado, 'metodo' | 'monto'>[]) => r2(pagos.filter(esConcesion).reduce((s, p) => s + (Number(p.monto) || 0), 0));
/** Método viejo «Crédito» (antes de Concesión): sus ventas también se pueden pasar a concesión. */
export const METODO_CREDITO = 'credito';
/**
 * Lo que de una venta quedó a crédito: lo pagado con «Concesión» o, si no
 * hay, con el método viejo «Crédito». Lo usan "Pasar concesiones anteriores"
 * y "Regresó piezas" (para la parte proporcional de una venta mixta).
 */
export function montoACredito(pagos: Pick<PagoRegistrado, 'metodo' | 'monto'>[]): number {
  const conc = montoConcesion(pagos);
  return conc > 0 ? conc : r2(pagos.filter(p => p.metodo === METODO_CREDITO).reduce((s, p) => s + (Number(p.monto) || 0), 0));
}
const tieneCredito = (pagos: Pick<PagoRegistrado, 'metodo'>[]) => pagos.some(p => p.metodo === METODO_CONCESION || p.metodo === METODO_CREDITO);

/** Piezas de la venta (una por pieza, con su precio cobrado). Los servicios no. */
export function piezasDeVenta(lineas: Pick<LineaVendida, 'productoId' | 'codigo' | 'nombre' | 'descripcion' | 'importe' | 'cantidad' | 'esServicio'>[]): PiezaConcesion[] {
  const out: PiezaConcesion[] = [];
  for (const l of lineas) {
    if (l.esServicio) continue;
    const n = Math.max(1, Math.round(Number(l.cantidad) || 1));
    const precio = r2((Number(l.importe) || 0) / n);
    for (let i = 0; i < n; i++) out.push({ id: String(l.productoId || l.codigo || ''), nombre: l.nombre || l.descripcion || 'Pieza', precio });
  }
  return out;
}

/** Documento nuevo (sin id). */
export function nuevaConcesion(d: { personaId: string; personaNombre: string; folioVenta: string; fecha: string; piezas: PiezaConcesion[]; total: number; creadaPor: string; notas?: string }): Omit<Concesion, 'id'> {
  const total = r2(d.total);
  return {
    personaId: d.personaId, personaNombre: d.personaNombre, folioVenta: d.folioVenta, fecha: d.fecha, piezas: d.piezas,
    total, abonos: [], pagado: 0, saldo: total, estado: 'abierta', creadaPor: d.creadaPor, notas: d.notas ?? ''
  };
}

/** Problema con un abono (null si se puede). */
export function problemaAbono(c: Pick<Concesion, 'estado' | 'saldo'>, monto: number, metodo: string, metodosDinero: string[]): string | null {
  if (c.estado !== 'abierta') return c.estado === 'pagada' ? 'Esta concesión ya está pagada.' : 'Esta concesión está cancelada.';
  if (!Number.isFinite(monto) || monto <= 0) return 'Escribe cuánto abona, por ejemplo 500.';
  if (monto > c.saldo + CASI_CERO) return `El abono no puede ser mayor que el saldo (${c.saldo.toFixed(2)}).`;
  if (!metodosDinero.includes(metodo)) return 'El abono solo se recibe en dinero (efectivo, tarjeta o transferencia).';
  return null;
}

/**
 * La concesión después del abono. Hace EXACTAMENTE la cuenta que revisa la
 * regla de Firestore: pagado = pagado + monto; saldo = total - pagado (0 si
 * queda menos de medio centavo, y entonces pasa a 'pagada').
 */
export function conAbono<C extends Pick<Concesion, 'total' | 'pagado' | 'saldo' | 'estado' | 'abonos'>>(c: C, abono: AbonoConcesion): C {
  const pagado = c.pagado + abono.monto;
  const resta = c.total - pagado;
  const liquida = resta < CASI_CERO;
  return { ...c, abonos: [...c.abonos, abono], pagado, saldo: liquida ? 0 : resta, estado: liquida ? 'pagada' : 'abierta' };
}

export const folioAbono = (numero: number) => `AB-${String(numero).padStart(6, '0')}`;

/** Lo que debe una persona (suma de saldos de sus concesiones abiertas). */
export const deudaDe = (cs: Pick<Concesion, 'estado' | 'saldo'>[]) => r2(cs.filter(c => c.estado === 'abierta').reduce((s, c) => s + c.saldo, 0));

const sinAcentos = (t: string) => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
/** Buscador de la pantalla Concesiones: por nombre o teléfono (de la persona). */
export function filtrarConcesiones<C extends Pick<Concesion, 'personaId' | 'personaNombre'>>(cs: C[], q: string, telefonos: Record<string, string> = {}): C[] {
  const t = sinAcentos(q.trim());
  if (!t) return cs;
  const digitos = t.replace(/\D/g, '');
  return cs.filter(c => sinAcentos(c.personaNombre).includes(t) || (digitos.length >= 3 && (telefonos[c.personaId] ?? '').replace(/\D/g, '').includes(digitos)));
}

// ------------------------------------------------------------ por persona

export interface GrupoPersona<C> { personaId: string; personaNombre: string; concesiones: C[]; abiertas: number; deuda: number; masVieja: string }

/** Pantalla Concesiones: un renglón por persona (sus abiertas de la más vieja a la más nueva), de más a menos deuda. */
export function agruparPorPersona<C extends Pick<Concesion, 'id' | 'personaId' | 'personaNombre' | 'estado' | 'saldo' | 'fecha'>>(cs: C[]): GrupoPersona<C>[] {
  const grupos = new Map<string, C[]>();
  for (const c of cs) {
    if (c.estado !== 'abierta') continue;
    const k = c.personaId || `nombre:${c.personaNombre}`;
    grupos.set(k, [...(grupos.get(k) ?? []), c]);
  }
  return [...grupos.values()].map(lista => {
    const ordenadas = ordenarPorFecha(lista);
    return { personaId: ordenadas[0].personaId, personaNombre: ordenadas[0].personaNombre, concesiones: ordenadas, abiertas: ordenadas.length, deuda: deudaDe(ordenadas), masVieja: ordenadas[0].fecha };
  }).sort((a, b) => b.deuda - a.deuda || a.masVieja.localeCompare(b.masVieja) || a.personaNombre.localeCompare(b.personaNombre));
}

/** De la más vieja a la más nueva (si tienen la misma fecha, por id para que siempre salga igual). */
export const ordenarPorFecha = <C extends Pick<Concesion, 'id' | 'fecha'>>(cs: C[]) => [...cs].sort((a, b) => a.fecha.localeCompare(b.fecha) || a.id.localeCompare(b.id));

/** Cuánto le toca a cada concesión de un pago a nombre de la persona. */
export interface RepartoPago { concesionId: string; folioVenta: string; saldoAntes: number; monto: number; saldoQueda: number }

/**
 * Reparte un pago: primero a la concesión más vieja hasta saldarla, luego a
 * la siguiente. Solo las abiertas con saldo. Las que no tocan no salen.
 */
export function repartirPago(cs: Pick<Concesion, 'id' | 'folioVenta' | 'fecha' | 'estado' | 'saldo'>[], monto: number): RepartoPago[] {
  let resta = r2(monto);
  const out: RepartoPago[] = [];
  for (const c of ordenarPorFecha(cs.filter(x => x.estado === 'abierta' && x.saldo > 0))) {
    if (resta < CASI_CERO) break;
    const toca = r2(Math.min(resta, c.saldo));
    if (toca <= 0) continue;
    resta = r2(resta - toca);
    out.push({ concesionId: c.id, folioVenta: c.folioVenta, saldoAntes: c.saldo, monto: toca, saldoQueda: r2(Math.max(0, c.saldo - toca)) });
  }
  return out;
}

/** Problema con un pago a nombre de la persona (null si se puede). */
export function problemaPagoPersona(deuda: number, monto: number, metodo: string, metodosDinero: string[]): string | null {
  if (!(deuda > 0)) return 'Esta persona ya no debe nada en concesiones.';
  if (!Number.isFinite(monto) || monto <= 0) return 'Escribe cuánto paga, por ejemplo 500.';
  if (monto > deuda + CASI_CERO) return `No puede pagar más de lo que debe (${deuda.toFixed(2)}).`;
  if (!metodosDinero.includes(metodo)) return 'El pago solo se recibe en dinero (efectivo, tarjeta o transferencia).';
  return null;
}

/** Texto del reparto para mostrar antes de confirmar: "con-…: $X, queda $0". */
export const textoReparto = (r: RepartoPago, $: (n: number) => string) => `${r.concesionId}: ${$(r.monto)}, queda ${$(r.saldoQueda)}`;

// ------------------------------------------------------------ corte

export interface AbonosEnCorte { monto: number; abonos: number; porMetodo: Record<string, number> }

/** Abonos cobrados en un turno: total, cuántos y por forma de pago. */
export function abonosEnCorte(abonos: Pick<AbonoTurno, 'monto' | 'metodo'>[] = []): AbonosEnCorte {
  const porMetodo: Record<string, number> = {};
  let monto = 0;
  for (const a of abonos) {
    monto += a.monto;
    porMetodo[a.metodo] = r2((porMetodo[a.metodo] ?? 0) + a.monto);
  }
  return { monto: r2(monto), abonos: abonos.length, porMetodo };
}

// ------------------------------------------------------------ concesiones de antes

export interface VentaConConcesion {
  folio: string;
  fechaLocal: string;
  estado: string;
  cliente: { tipo: string; personaId?: string | null; nombre: string };
  pagos: Pick<PagoRegistrado, 'metodo' | 'monto'>[];
  lineas: Pick<LineaVendida, 'productoId' | 'codigo' | 'nombre' | 'descripcion' | 'importe' | 'cantidad' | 'esServicio'>[];
}
export interface ConcesionAnterior { folio: string; personaId: string | null; personaNombre: string; fecha: string; monto: number; piezas: PiezaConcesion[]; problema: string | null }

/**
 * Vista previa de "Pasar concesiones anteriores": las ventas (no canceladas)
 * con pagos 'concesion' (o del método viejo 'credito') que todavía no tienen su concesión. Las que no son
 * de una persona registrada se muestran con su problema y no se pasan.
 */
export function concesionesAnteriores(ventas: VentaConConcesion[], foliosYaPasados: Set<string>): ConcesionAnterior[] {
  return ventas
    .filter(v => v.estado !== 'cancelada' && tieneCredito(v.pagos) && !foliosYaPasados.has(v.folio))
    .map(v => {
      const personaId = v.cliente.tipo !== 'publico' && v.cliente.personaId ? v.cliente.personaId : null;
      return {
        folio: v.folio, personaId, personaNombre: v.cliente.nombre || 'Público general', fecha: v.fechaLocal,
        monto: montoACredito(v.pagos), piezas: piezasDeVenta(v.lineas),
        problema: personaId ? null : 'No es de una emprendedora o líder registrada: no se puede pasar.'
      };
    })
    .sort((a, b) => a.fecha.localeCompare(b.fecha));
}

// ------------------------------------------------------------ regresó piezas

/** "Regresó piezas": Administración y Encargado. */
export const puedeDevolverConcesion = (rol: string) => rol === 'admin' || rol === 'encargado';

export const MENSAJE_SALDO_NEGATIVO = 'Ya abonó más de lo que quedaría. Revísalo con Administración.';

/** Lugares (índices de piezas) que ya regresaron antes. */
export const indicesDevueltos = (c: Pick<Concesion, 'devoluciones'>) => new Set((c.devoluciones ?? []).flatMap(d => d.piezas.map(p => p.indice)));

type LineaParaVariante = Pick<LineaVendida, 'productoId' | 'varianteId' | 'variante' | 'cantidad' | 'esServicio'>;

/**
 * La variante de cada pieza de la concesión, sacada de las líneas de la venta
 * original. Las piezas se guardaron en el mismo orden que las líneas (una por
 * pieza, ver piezasDeVenta), así que primero se emparejan por lugar; si no
 * cuadra, por producto cuando todas sus líneas son de la misma variante.
 * null = no se puede saber: hay que elegirla.
 */
export function variantesDePiezas(piezas: Pick<PiezaConcesion, 'id'>[], lineas: LineaParaVariante[]): ({ varianteId: string; variante: string } | null)[] {
  const expandidas: LineaParaVariante[] = [];
  for (const l of lineas) {
    if (l.esServicio) continue;
    const n = Math.max(1, Math.round(Number(l.cantidad) || 1));
    for (let i = 0; i < n; i++) expandidas.push(l);
  }
  const porLugar = expandidas.length === piezas.length && expandidas.every((l, i) => String(l.productoId ?? '') === piezas[i].id);
  return piezas.map((p, i) => {
    const l = porLugar ? expandidas[i] : null;
    if (l?.varianteId) return { varianteId: l.varianteId, variante: l.variante ?? '' };
    const delProducto = lineas.filter(x => !x.esServicio && String(x.productoId ?? '') === p.id && x.varianteId);
    const unicas = [...new Set(delProducto.map(x => x.varianteId))];
    return unicas.length === 1 ? { varianteId: unicas[0]!, variante: delProducto[0].variante ?? '' } : null;
  });
}

/**
 * Qué parte del precio de cada pieza se fue a concesión: 1 si la venta fue
 * toda en concesión; si fue mixta, monto en concesión ÷ suma de precios.
 */
export function factorConcesion(piezas: Pick<PiezaConcesion, 'precio'>[], montoEnConcesion: number): number {
  const suma = piezas.reduce((t, p) => t + (Number(p.precio) || 0), 0);
  if (suma <= 0 || montoEnConcesion <= 0) return 1;
  return Math.min(1, montoEnConcesion / suma);
}

/** Lo que baja cada pieza devuelta (su precio × factor, al centavo). */
export const valorDevuelto = (precio: number, factor: number) => r2((Number(precio) || 0) * factor);

/** Problema con una devolución (null si se puede). */
export function problemaDevolucion(c: Pick<Concesion, 'estado' | 'saldo'>, monto: number, piezas: number): string | null {
  if (c.estado !== 'abierta') return c.estado === 'pagada' ? 'Esta concesión ya está pagada.' : c.estado === 'devuelta' ? 'Esta concesión ya se devolvió completa.' : 'Esta concesión está cancelada.';
  if (!piezas) return 'Elige al menos una pieza que regresó.';
  if (monto > c.saldo + CASI_CERO) return MENSAJE_SALDO_NEGATIVO;
  return null;
}

/**
 * La concesión después de la devolución. Hace EXACTAMENTE la cuenta que debe
 * revisar la regla: total = total − monto; saldo = total − pagado (0 si queda
 * menos de medio centavo, y entonces 'pagada', o 'devuelta' si no abonó nada).
 */
export function conDevolucion<C extends Pick<Concesion, 'total' | 'pagado' | 'saldo' | 'estado' | 'devoluciones'>>(c: C, dev: DevolucionConcesion): C {
  const total = c.total - dev.monto;
  const resta = total - c.pagado;
  const liquida = resta < CASI_CERO;
  return { ...c, devoluciones: [...(c.devoluciones ?? []), dev], total, saldo: liquida ? 0 : resta, estado: liquida ? (c.pagado > 0 ? 'pagada' : 'devuelta') : 'abierta' };
}

/** Para Reportes: lo devuelto en concesiones dentro del periodo (resta del total vendido). */
export function devolucionesEnPeriodo(cs: Pick<Concesion, 'devoluciones'>[], desde: string, hasta: string, diaDe: (iso: string) => string): { monto: number; piezas: number; devoluciones: number } {
  let monto = 0, piezas = 0, devoluciones = 0;
  for (const c of cs) for (const d of c.devoluciones ?? []) {
    const dia = diaDe(d.fecha);
    if (dia < desde || dia > hasta) continue;
    monto += d.monto; piezas += d.piezas.length; devoluciones++;
  }
  return { monto: r2(monto), piezas, devoluciones };
}

// ------------------------------------------------------------ escanear piezas que regresan

export type ResultadoEscaneo =
  | { tipo: 'marcada'; indice: number; varianteId: string | null }
  | { tipo: 'todas_marcadas' }
  | { tipo: 'no_esta' };

export const TEXTO_TODAS_MARCADAS = 'Ya marcaste todas las piezas de este código';
export const TEXTO_NO_ESTA = 'Esta pieza no está en esta concesión';

/**
 * Qué pieza de la concesión marca un código escaneado. `coincidencias`: lo que
 * encontró coincidenciasPorCodigo (producto y, si el código es de variante, su
 * variante). Cuenta solo piezas no devueltas; si la venta dice la variante de
 * una pieza, tiene que ser la misma del código. Si hay varias iguales, marca la
 * siguiente libre. `varianteId` = la del código (para las piezas de variante
 * desconocida, así ya no hay que elegirla).
 */
export function marcarPorEscaneo(
  piezas: Pick<PiezaConcesion, 'id'>[],
  conocidas: ({ varianteId: string } | null)[],
  coincidencias: { productoId: string; varianteId: string | null }[],
  devueltas: Set<number>,
  marcadas: Set<number>
): ResultadoEscaneo {
  let hayDelCodigo = false;
  for (const c of coincidencias) {
    const candidatas = piezas.map((_, i) => i).filter(i =>
      piezas[i].id === c.productoId && !devueltas.has(i)
      && (!c.varianteId || !conocidas[i] || conocidas[i]!.varianteId === c.varianteId));
    if (!candidatas.length) continue;
    hayDelCodigo = true;
    const libre = candidatas.find(i => !marcadas.has(i));
    if (libre !== undefined) return { tipo: 'marcada', indice: libre, varianteId: c.varianteId };
  }
  return hayDelCodigo ? { tipo: 'todas_marcadas' } : { tipo: 'no_esta' };
}
