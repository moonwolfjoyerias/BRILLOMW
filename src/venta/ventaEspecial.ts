// Depósito de saldo a favor y venta de tarjetas de regalo en la caja.
// Cada uno es su propio ticket (una VENTA normal en brilloVentas) con un solo
// renglón sin producto: no toca existencias ni ubicaciones, el dinero entra
// al turno y al corte como cualquier venta, y cuenta para el Plan MW el día
// del depósito o de la venta (vt__{folio}). Gastarlo después no cuenta otra
// vez (saldo a favor y tarjeta de regalo no cuentan para recompensas).
import { metodosCapturables, metodosDinero } from '../pagos/tipos';
import { codigoBonito } from '../tarjetas/modelo';
import type { PerfilUsuario } from '../sesion/perfil';
import type { ClienteVenta, LineaCarrito, PagoRegistrado } from './carrito';

export const TEXTO_DEPOSITO = 'Depósito de saldo a favor';
export const textoTarjeta = (codigo: string) => `Tarjeta de regalo ${codigoBonito(codigo)}`;

/** Solo Encargado y Administración depositan saldo o venden tarjetas en la caja. */
export const puedeVentaEspecial = (rol: PerfilUsuario['rol']) => rol === 'encargado' || rol === 'admin';

/** Cómo se puede pagar: solo tipos de dinero activos (efectivo, tarjeta, transferencia…). */
export const metodosVentaEspecial = () => {
  const dinero = new Set(metodosDinero());
  return metodosCapturables().filter(m => dinero.has(m));
};

const r2 = (n: number) => Math.round(n * 100) / 100;

function base(clave: string, descripcion: string, monto: number): LineaCarrito {
  return {
    clave, productoId: null, varianteId: null, descripcion, nombre: descripcion,
    categoria: '', colorOro: '', variante: '', codigo: '', material: 'servicio',
    cantidad: 1, precioEtiqueta: r2(monto), descuentoMayoreo: 0,
    esServicio: true, tipoServicio: 'articulo', disponible: null
  };
}

export function lineaDeposito(monto: number): LineaCarrito {
  return { ...base('especial-deposito', TEXTO_DEPOSITO, monto), especial: { tipo: 'deposito_saldo' } };
}

export function lineaTarjeta(monto: number, para: string, venceEl: string | null): LineaCarrito {
  return { ...base('especial-tarjeta', 'Tarjeta de regalo', monto), especial: { tipo: 'tarjeta_regalo', para: para.trim().slice(0, 60), venceEl: venceEl || null } };
}

/** Revisa un ticket de depósito o de tarjeta antes de guardarlo. null = todo bien. */
export function problemaVentaEspecial(d: {
  carrito: LineaCarrito[]; pagos: PagoRegistrado[]; cliente: ClienteVenta; rol: PerfilUsuario['rol'];
  cambioId?: string | null; excedente?: number; conPromos?: boolean;
}): string | null {
  const esp = d.carrito.filter(l => l.especial);
  if (!esp.length) return null;
  if (!puedeVentaEspecial(d.rol)) return 'Solo Encargado o Administración depositan saldo a favor o venden tarjetas de regalo.';
  if (esp.length !== 1 || d.carrito.length !== 1) return 'El depósito de saldo o la tarjeta de regalo se cobran solos, en su propio ticket.';
  if (d.cambioId || (Number(d.excedente) || 0) > 0 || d.conPromos) return 'El depósito de saldo o la tarjeta de regalo se cobran solos, sin cambio físico, promociones ni saldo extra.';
  const l = esp[0];
  if (!(l.precioEtiqueta > 0)) return 'Escribe el monto.';
  const permitidos = new Set(metodosVentaEspecial());
  if (!d.pagos.length || d.pagos.some(p => !permitidos.has(p.metodo))) return 'Se paga solo con dinero (efectivo, tarjeta, transferencia…), no con saldo, tarjeta de regalo ni concesión.';
  if (l.especial!.tipo === 'deposito_saldo' && (d.cliente.tipo === 'publico' || !d.cliente.personaId)) return 'El saldo a favor es de una emprendedora o líder: elige a la persona primero.';
  if (l.especial!.tipo === 'tarjeta_regalo' && !l.especial!.para.trim()) return 'Escribe para quién es la tarjeta.';
  return null;
}

/** El ticket es un depósito de saldo o una tarjeta: no se edita (sus renglones). */
export const esVentaEspecial = (v: { lineas: { especial?: unknown }[] }) => v.lineas.some(l => !!l.especial);
