// Igualar existencia a lo contado (cálculo puro). Datos "claude_prueba".
import { describe, expect, it } from 'vitest';
import { advertenciasVitrinas, calcularIgualar, filtrarFilas, hojasIgualar, localMexico, msHoraMexico, partesDe, stockAlAplicar, stockAlDeshacer } from './igualar';

const productos = [
  { id: 'cp_sube', nombre: 'Anillo Sube claude_prueba', codigo: 'CP1', precioEtiqueta: 100, variantes: [{ id: 'u', stock: 1 }] },
  { id: 'cp_baja', nombre: 'Arete Baja claude_prueba', codigo: 'CP2', precioEtiqueta: 200, variantes: [{ id: 'u', stock: 5 }] },
  { id: 'cp_igual', nombre: 'Dije Igual claude_prueba', codigo: 'CP3', precioEtiqueta: 50, variantes: [{ id: 'u', stock: 2 }] },
  { id: 'cp_tallas', nombre: 'Anillo Tallas claude_prueba', codigo: 'CP4', precioEtiqueta: 300, variantes: [{ id: 'v6', talla: '6', stock: 0 }, { id: 'v7', talla: '7', stock: 4 }] },
  { id: 'cp_servicio', nombre: 'Grabado claude_prueba', codigo: 'CP5', precioEtiqueta: 10, servicio: true, variantes: [{ id: 'u', stock: 0 }] }
] as never[];
const u = (productoId: string, varianteId: string, lugares: Record<string, number>) => ({ productoId, varianteId, lugares, espacios: Object.keys(lugares) });

describe('Igualar existencia a lo contado', () => {
  const datos = {
    productos,
    ubicaciones: [
      u('cp_sube', 'u', { 'v1-ch1': 2, 'v1-ch2': 1 }),        // 3 contadas, sistema 1 → sube
      u('cp_baja', 'u', { 'v2-ch1': 2 }),                      // 2, sistema 5 → baja
      u('cp_igual', 'u', { 'v3-ch1': 2 }),                     // igual
      u('cp_tallas', 'v6', { 'v4-ch1': 1, 'apartados-1': 2 }), // 2 en espacio de apartados (no cuentan)
      u('cp_tallas', 'nueva__8', { 'v4-ch1': 1 }),             // talla por revisar: no se toca
      u('cp_borrado', 'u', { 'v4-ch2': 1 })                    // producto que ya no existe
    ],
    movimientos: [
      { productoId: 'cp_sube', varianteId: 'u', tipo: 'venta' as const, cantidad: -1 },          // venta después del corte
      { productoId: 'cp_baja', varianteId: 'u', tipo: 'ajuste_conteo' as const, cantidad: 99 }   // de esta herramienta: no cuenta
    ],
    pedidos: new Map([['cp_tallas__v7', 1]]),                  // pedido pagado sin entregar
    excluir: new Set(['apartados-1']),
    deMas: [{ id: 'x', productoId: '', varianteId: '', nombre: 'MWX9', codigo: 'MWX9', cantidad: 1, espacioId: 'v1-ch1', lugar: 'Vitrina 1 › Charola 1', por: 'Bea Demo', en: '', estado: 'pendiente' as const, tipo: 'sin_alta' as const }]
  };
  const r = calcularIgualar(datos);
  const f = (p: string, v = 'u') => r.filas.find(x => x.productoId === p && x.varianteId === v)!;

  it('sube, baja, igual; venta después del corte; pedido sin entregar (solo información); espacios de apartados fuera', () => {
    expect(f('cp_sube')).toMatchObject({ sistema: 1, ubicadas: 3, movimientos: -1, nueva: 2, delta: 1 });
    expect(f('cp_baja')).toMatchObject({ sistema: 5, ubicadas: 2, movimientos: 0, nueva: 2, delta: -3 });
    expect(f('cp_igual')).toMatchObject({ nueva: 2, delta: 0 });
    expect(f('cp_tallas', 'v6')).toMatchObject({ ubicadas: 1, fueraApartados: 2, nueva: 1, delta: 1 });
    // El pedido pagado sin entregar ya se descontó: se muestra, pero no cambia la nueva existencia.
    expect(f('cp_tallas', 'v7')).toMatchObject({ ubicadas: 0, pedidos: 1, nueva: 0, delta: -4 });
    expect(calcularIgualar({ ...datos, pedidos: new Map() }).filas.find(x => x.varianteId === 'v7')!.nueva).toBe(0);
    expect(r.filas.some(x => x.productoId === 'cp_servicio')).toBe(false);
    expect(r.totales).toMatchObject({ suben: { variantes: 2, piezas: 2, valor: 400 }, bajan: { variantes: 2, piezas: 7, valor: 1800 }, iguales: 1, fueraApartados: 2 });
  });

  it('nunca negativa', () => {
    const x = calcularIgualar({ ...datos, movimientos: [{ productoId: 'cp_igual', varianteId: 'u', tipo: 'venta', cantidad: -5 }] });
    expect(x.filas.find(y => y.productoId === 'cp_igual')!.nueva).toBe(0);
  });

  it('talla "nueva__", producto que no existe y código sin alta: solo en Pendientes de Admin', () => {
    expect(r.filas.some(x => x.varianteId.startsWith('nueva__'))).toBe(false);
    expect(r.pendientes.map(p => p.tipo).sort()).toEqual(['sin_alta', 'sin_producto', 'talla']);
  });

  it('buscador, filtros, Excel y partes de ≤300', () => {
    expect(filtrarFilas(r.filas, '', 'suben').map(x => x.productoId)).toEqual(['cp_sube', 'cp_tallas']);
    expect(filtrarFilas(r.filas, 'arete', 'todas')).toHaveLength(1);
    const h = hojasIgualar(r, msHoraMexico('2026-12-27T21:30'), ['Apartados']);
    expect(h[0].filas).toHaveLength(r.filas.length);
    expect(h[0].columnas.map(c => c.titulo)).toContain('Pedidos pagados sin entregar (solo información: ya descontados; si alguna sigue en vitrina, réstala a mano)');
    const muchas = Array.from({ length: 650 }, (_, i) => ({ ...f('cp_igual'), productoId: `p${String(i).padStart(4, '0')}` }));
    expect(partesDe(muchas).map(p => p.length)).toEqual([300, 300, 50]);
  });

  it('hora de México y deltas al aplicar/deshacer', () => {
    expect(new Date(msHoraMexico('2026-12-28T00:00')).toISOString()).toBe('2026-12-28T06:00:00.000Z');
    expect(localMexico(msHoraMexico('2026-12-27T21:30'))).toBe('2026-12-27T21:30');
    expect(stockAlAplicar(4, -3)).toBe(1);  // una venta entre la vista previa y Aplicar: se respeta
    expect(stockAlAplicar(1, -3)).toBe(0);
    expect(stockAlDeshacer(0, { antesReal: 5, despuesReal: 2 })).toBe(3);
  });

  it('avisa movimientos de Vitrinas después del corte', () => {
    const c = Date.parse('2026-12-28T06:00:00Z');
    const regs = [
      { id: 'a', modulo: 'inventario', accion: 'ubicar_piezas', descripcion: '1 × X: sin ubicar → Vitrina 1 › Charola 1', ms: c + 1000 },
      { id: 'b', modulo: 'inventario', accion: 'ubicar_piezas', descripcion: 'antes', ms: c - 1000 },
      { id: 'c', modulo: 'caja', accion: 'venta', descripcion: 'venta', ms: c + 2000 }
    ];
    expect(advertenciasVitrinas(regs, x => x.ms, c).map(a => a.descripcion)).toEqual(['1 × X: sin ubicar → Vitrina 1 › Charola 1']);
  });
});
