// Caja: ya no se baja toda la colección de apartados. Se escuchan solo las
// ventanas abiertas y se leen aparte las de pedidos sin entregar; una pieza
// liquidada sin entregar de una ventana CERRADA sigue bloqueando.
import { describe, expect, it } from 'vitest';
import * as M from './modelo';
import { VENTANA_ABIERTA, bloqueadas, idsVentanasSinEntregar, piezasEnApartado } from './enCaja';
import type { DatosPieza, Resultado, Ventana } from './modelo';

const T0 = new Date('2026-12-01T15:00:00Z');
const ok = (r: Resultado) => { if (!r.ok) throw new Error(r.error); return r.ventana; };
const pieza = (n: number, total: number): DatosPieza => ({ productoId: `p${n}`, varianteId: 'v1', producto: `Anillo ${n}`, variante: '6', colorOro: 'Dorado', material: 'oro-laminado', total });
const linea = (n: number) => ({ clave: `p${n}|v1`, productoId: `p${n}`, varianteId: 'v1' });

/** Rosa liquida su única pieza: la ventana queda cerrada y la pieza pasa a Pedidos → Pagados. */
function cerradaConPedido(): { v: Ventana; pedido: { origen: 'apartado'; ventanaId: string; estado: never; piezas: never } } {
  let v = ok(M.abrirVentana({ usuarioId: 'p-rosa', usuarioNombre: 'Rosa', telefono: '', categoria: 'normal' }, pieza(1, 300), 0, 'V', T0));
  v = ok(M.confirmarDeposito(v, { monto: 50, metodo: 'transferencia', referencia: 'R1' }, 'V', T0));
  v = ok(M.liquidar(v, [v.apartados[0].id], { metodo: 'local', referencia: null }, 'aplicar', 'V', T0));
  return { v, pedido: { origen: 'apartado', ventanaId: v.id, estado: 'en_bolsita' as never, piezas: [{ id: v.apartados[0].id }] as never } };
}

describe('caja: solo ventanas abiertas + las de pedidos sin entregar', () => {
  it('la consulta de la caja usa las mismas ventanas abiertas que piezasEnApartado', () => {
    expect(VENTANA_ABIERTA).toEqual(['pendiente_deposito', 'pendiente_aprobacion', 'activa']);
  });

  it('una pieza liquidada sin entregar de una ventana CERRADA sigue bloqueando', () => {
    const { v, pedido } = cerradaConPedido();
    expect(VENTANA_ABIERTA).not.toContain(v.estado);          // no viene en la consulta de abiertas…
    const ids = idsVentanasSinEntregar([pedido], new Set());   // …se lee aparte por su pedido
    expect(ids).toEqual([v.id]);
    const ventanasCaja = [v];                                  // lo que regresa useApartadosParaCaja
    const b = bloqueadas(piezasEnApartado([linea(1)], 'p-rosa', ventanasCaja, [pedido]));
    expect(b).toHaveLength(1);
    expect(b[0]).toMatchObject({ dueña: 'Rosa', liquidada: true, mismaPersona: true });
  });

  it('no se vuelve a leer lo que ya vino abierto ni los pedidos terminados o que no son de apartado', () => {
    const { v, pedido } = cerradaConPedido();
    expect(idsVentanasSinEntregar([pedido], new Set([v.id]))).toEqual([]);
    for (const estado of ['entregado', 'cancelado', 'vencido']) expect(idsVentanasSinEntregar([{ ...pedido, estado: estado as never }], new Set())).toEqual([]);
    expect(idsVentanasSinEntregar([{ ...pedido, origen: 'carrito' as never }], new Set())).toEqual([]);
    // varios pedidos de la misma ventana: un solo id, siempre en el mismo orden
    expect(idsVentanasSinEntregar([pedido, { ...pedido }, { ...pedido, ventanaId: 'A' }], new Set())).toEqual(['A', v.id].sort());
  });
});
