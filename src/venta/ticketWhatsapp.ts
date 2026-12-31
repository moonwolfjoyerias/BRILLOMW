// Ticket de venta como mensaje de WhatsApp (texto), para mandarlo a la
// clienta al cerrar la venta. Pura, para probarla.
import { nombreMetodo } from './carrito';
import { esDeApartado, fechaTicket, renglonPieza, textoDescuentoManual } from './ticketFormato';
import type { VentaRegistrada } from './registrarVenta';
import { codigoBonito, enlaceTarjeta } from '../tarjetas/modelo';

const MXN = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' });
const $ = (n: number) => MXN.format(n);

/** wa.me necesita la lada: a los teléfonos de 10 dígitos se les antepone 52. '' si no es un número válido. */
export function numeroWhatsappTicket(telefono: string): string {
  const d = String(telefono || '').replace(/\D/g, '');
  if (d.length === 10) return '52' + d;
  return d.length >= 12 && d.length <= 13 ? d : '';
}

export function textoTicketWhatsapp(v: VentaRegistrada): string {
  const nombre = v.cliente.tipo === 'publico' ? '' : v.cliente.nombre.trim().split(/\s+/)[0];
  const l: string[] = [];
  l.push(`¡Hola${nombre ? `, ${nombre}` : ''}! Gracias por tu compra en *MW Joyería* ✨`);
  l.push('');
  l.push(`*Ticket ${v.folio}*`);
  l.push(fechaTicket(v.fechaLocal));
  l.push('');
  for (const x of v.lineas) {
    const pieza = x.garantia ? `Garantía · ${x.nombre}` : renglonPieza({ categoria: x.categoria, colorOro: x.colorOro, nombre: x.nombre, variante: x.variante });
    l.push(`• ${pieza}${!x.garantia && esDeApartado(x) ? ' (apartado)' : ''}${x.cantidad > 1 ? ` x${x.cantidad}` : ''} — ${$(x.importe)}`);
    if (x.descuentoManual) l.push(`   ${textoDescuentoManual(x)}`);
  }
  l.push('');
  const ahorro = Math.round((v.totales.totalEtiqueta - v.totales.total) * 100) / 100;
  if (ahorro > 0) l.push(`Precio etiqueta: ${$(v.totales.totalEtiqueta)}`);
  l.push(`*Total: ${$(v.totales.total)}*`);
  for (const p of v.pagos) l.push(`${nombreMetodo(p.metodo)}: ${$(p.monto)}`);
  if (v.cambio > 0) { l.push(`Recibido: ${$(v.recibido)}`); l.push(`Cambio: ${$(v.cambio)}`); }
  if (v.saldoAFavor) l.push(`Tu saldo a favor: ${$(v.saldoAFavor.saldoFinal)}`);
  for (const c of v.tarjetasVendidas ?? []) l.push(`Tarjeta de regalo ${codigoBonito(c)}: ${enlaceTarjeta(c)}`);
  if (ahorro > 0) l.push(`*Ahorraste: ${$(ahorro)}*`);
  l.push('');
  l.push('Conserva este mensaje como comprobante. ¡Te esperamos pronto!');
  return l.join('\n');
}

/** Mensaje corto con el enlace al PDF del ticket. */
export function textoEnlaceTicket(v: Pick<VentaRegistrada, 'folio' | 'cliente' | 'totales'>, enlace: string): string {
  const nombre = v.cliente.tipo === 'publico' ? '' : v.cliente.nombre.trim().split(/\s+/)[0];
  return [
    `¡Hola${nombre ? `, ${nombre}` : ''}! Gracias por tu compra en *MW Joyería* ✨`,
    '',
    `Aquí está tu ticket *${v.folio}* (total ${new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' }).format(v.totales.total)}) en PDF:`,
    enlace,
    '',
    'Consérvalo como comprobante y para tu garantía. ¡Te esperamos pronto!'
  ].join('\n');
}
