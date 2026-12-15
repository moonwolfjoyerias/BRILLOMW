// Caja: ¿la pieza que se va a cobrar está en un apartado? Evita el cobro
// doble (cobrar en caja las mismas piezas que ya se pagaron en su apartado).
//
// Cuenta como "en apartado" una pieza (producto + variante):
//  - activa en una ventana abierta (esperando depósito, VIP por aprobar o activa), o
//  - liquidada y sin entregar (su pedido de Pedidos → Pagados no está entregado ni cancelado).
// Si el ticket es de la misma persona dueña del apartado, se bloquea (solo
// Administración sigue, con motivo). Si es otra clienta o público, solo se
// avisa: es otra pieza física de la misma variante.
import type { Ventana } from './modelo';
import type { PedidoPagado } from '../pedidos/pagados';

/** Ventanas abiertas: sus piezas activas están "en apartado". La caja solo escucha estas (useApartadosParaCaja). */
export const VENTANA_ABIERTA = ['pendiente_deposito', 'pendiente_aprobacion', 'activa'];
const PEDIDO_TERMINADO = ['entregado', 'cancelado', 'vencido'];

/**
 * Ventanas que la caja tiene que leer aparte (no vinieron en la consulta de
 * abiertas): las de pedidos de apartado sin entregar, porque sus piezas
 * liquidadas siguen "en apartado" aunque la ventana ya esté cerrada.
 */
export function idsVentanasSinEntregar(pedidos: Pick<PedidoPagado, 'origen' | 'ventanaId' | 'estado'>[], yaTraidas: ReadonlySet<string>): string[] {
  const ids = new Set<string>();
  for (const p of pedidos) {
    if (p.origen !== 'apartado' || !p.ventanaId || PEDIDO_TERMINADO.includes(p.estado) || yaTraidas.has(p.ventanaId)) continue;
    ids.add(p.ventanaId);
  }
  return [...ids].sort();
}

export interface PiezaEnApartado {
  /** Clave de la línea del carrito (productoId|varianteId). */
  clave: string;
  producto: string;
  dueñaId: string;
  dueña: string;
  ventanaId: string;
  /** Liquidada pero sin entregar (si no, está activa en su apartado). */
  liquidada: boolean;
  /** El ticket es de la misma persona: se bloquea. */
  mismaPersona: boolean;
}

export function piezasEnApartado(
  lineas: { clave: string; productoId: string | null; varianteId: string | null; nombre?: string; descripcion?: string }[],
  clientePersonaId: string | null | undefined,
  ventanas: Ventana[],
  pedidos: Pick<PedidoPagado, 'origen' | 'ventanaId' | 'estado' | 'piezas'>[]
): PiezaEnApartado[] {
  const sinEntregar = new Set<string>();
  for (const p of pedidos) {
    if (p.origen !== 'apartado' || !p.ventanaId || PEDIDO_TERMINADO.includes(p.estado)) continue;
    for (const x of p.piezas ?? []) sinEntregar.add(`${p.ventanaId}__${x.id}`);
  }
  const out: PiezaEnApartado[] = [];
  for (const l of lineas) {
    if (!l.productoId || !l.varianteId) continue;
    const hallazgos: PiezaEnApartado[] = [];
    for (const v of ventanas) {
      for (const p of v.apartados ?? []) {
        if (p.productoId !== l.productoId || p.varianteId !== l.varianteId) continue;
        const activa = p.estado === 'activa' && VENTANA_ABIERTA.includes(v.estado);
        const liquidada = p.estado === 'liquidada' && sinEntregar.has(`${v.id}__${p.id}`);
        if (!activa && !liquidada) continue;
        hallazgos.push({
          clave: l.clave, producto: p.producto || l.nombre || l.descripcion || '', dueñaId: v.usuarioId, dueña: v.usuarioNombre, ventanaId: v.id,
          liquidada, mismaPersona: !!clientePersonaId && v.usuarioId === clientePersonaId
        });
      }
    }
    // Si alguna es de la misma persona, esa manda (se bloquea).
    const mia = hallazgos.find(h => h.mismaPersona);
    if (mia) out.push(mia);
    else if (hallazgos.length) out.push(hallazgos[0]);
  }
  return out;
}

/** Bloqueadas: las que son de la misma persona del ticket. */
export const bloqueadas = (ps: PiezaEnApartado[]) => ps.filter(p => p.mismaPersona);

export function textoPiezaEnApartado(p: PiezaEnApartado): string {
  return p.mismaPersona
    ? `"${p.producto}" está en el apartado de ${p.dueña}${p.liquidada ? ' (liquidada, sin entregar)' : ''}. Cóbrala desde Apartados.`
    : `Ojo: esta variante de "${p.producto}" también está en el apartado de ${p.dueña}. Asegúrate de cobrar otra pieza, no la de su apartado.`;
}
