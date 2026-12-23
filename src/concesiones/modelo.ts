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
export type EstadoConcesion = 'abierta' | 'pagada' | 'cancelada';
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
}

const r2 = (n: number) => Math.round(n * 100) / 100;
/** Diferencias de menos de medio centavo cuentan como 0 (igual que la regla). */
const CASI_CERO = 0.005;

export const esConcesion = (p: Pick<PagoRegistrado, 'metodo'>) => p.metodo === METODO_CONCESION;
/** Solo Administración puede vender a concesión. */
export const puedeUsarConcesion = (rol: string) => rol === 'admin';
/** Lo que de una venta se va a concesión (si pagó una parte en dinero, solo el resto). */
export const montoConcesion = (pagos: Pick<PagoRegistrado, 'metodo' | 'monto'>[]) => r2(pagos.filter(esConcesion).reduce((s, p) => s + (Number(p.monto) || 0), 0));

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
 * con pagos 'concesion' que todavía no tienen su concesión. Las que no son
 * de una persona registrada se muestran con su problema y no se pasan.
 */
export function concesionesAnteriores(ventas: VentaConConcesion[], foliosYaPasados: Set<string>): ConcesionAnterior[] {
  return ventas
    .filter(v => v.estado !== 'cancelada' && v.pagos.some(esConcesion) && !foliosYaPasados.has(v.folio))
    .map(v => {
      const personaId = v.cliente.tipo !== 'publico' && v.cliente.personaId ? v.cliente.personaId : null;
      return {
        folio: v.folio, personaId, personaNombre: v.cliente.nombre || 'Público general', fecha: v.fechaLocal,
        monto: montoConcesion(v.pagos), piezas: piezasDeVenta(v.lineas),
        problema: personaId ? null : 'No es de una emprendedora o líder registrada: no se puede pasar.'
      };
    })
    .sort((a, b) => a.fecha.localeCompare(b.fecha));
}
