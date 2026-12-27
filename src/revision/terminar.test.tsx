// Terminar sin borrar lo que no se contó. Datos "claude_prueba".
import { describe, expect, it, vi } from 'vitest';

vi.mock('../datos/firestore', async () => ({ ...(await import('../pagina/firestoreFalsa')), onSnapshot: () => () => {} }));
vi.mock('../firebase', () => ({ app: {}, db: {}, auth: {} }));
vi.mock('../piloto', () => ({ PILOTO: false }));

const { armarRespaldo, deRespaldo, espaciosContados, planTerminar, quitadasAlTerminar, PIEZAS_POR_PARTE } = await import('./terminar');
const { espacioTodo } = await import('./modelo');
const { textoQuitar } = await import('../vistas/RevisionInventario');
import type { Conteo } from './modelo';

const m = { espacios: [{ id: 'v1-ch1', nombre: 'Charola 1', tipo: 'charola' as const, fila: 0 }, { id: 'v1-ch2', nombre: 'Charola 2', tipo: 'charola' as const, fila: 0 }, { id: 'v1-c1', nombre: 'Caja 1', tipo: 'caja' as const, fila: 99 }] };
const c = (productoId: string, porEspacio: Record<string, number>) => ({ productoId, varianteId: 'u', codigo: '', nombre: productoId, variante: '', porEspacio, total: 0 }) as unknown as Conteo;

describe('Terminar', () => {
  it('solo en "Todo el mueble": no reemplaza ningún espacio', () => {
    const p = planTerminar(m, [c('claude_prueba_a', { [espacioTodo('v1')]: 200 })]);
    expect(p).toEqual({ espacios: [], piezas: [], soloTodoElMueble: true });
  });

  it('contado por charola: solo esa charola; lo de "Todo el mueble" no cuenta', () => {
    const conteos = [c('claude_prueba_a', { 'v1-ch1': 2, [espacioTodo('v1')]: 5 }), c('claude_prueba_b', { 'v1-ch2': 0 })];
    expect(espaciosContados(m, conteos)).toEqual(['v1-ch1']);
    const p = planTerminar(m, conteos);
    expect(p.espacios).toEqual(['v1-ch1']);
    expect(p.piezas).toEqual([{ productoId: 'claude_prueba_a', varianteId: 'u', porEspacio: { 'v1-ch1': 2 } }]);
    const actuales: { productoId: string; varianteId: string; lugares: Record<string, number> }[] = [{ productoId: 'claude_prueba_a', varianteId: 'u', lugares: { 'v1-ch1': 6, 'v1-ch2': 4 } }, { productoId: 'claude_prueba_z', varianteId: 'u', lugares: { 'v1-ch1': 3 } }];
    expect(quitadasAlTerminar(actuales, p.espacios, p.piezas)).toEqual({ total: 4 + 3, porEspacio: { 'v1-ch1': 7 } });
  });

  it('respaldo en partes y de regreso igual', () => {
    const actuales = Array.from({ length: PIEZAS_POR_PARTE + 5 }, (_, i) => ({ productoId: `claude_prueba_${i}`, varianteId: 'u', lugares: { 'v1-ch1': 1, 'v9-ch1': 3 } }));
    const partes = armarRespaldo('rev1', 'v1', ['v1-ch1'], actuales, 'Staff Demo', '2026-12-28T10:00:00Z');
    expect(partes.map(p => [p.parte, p.piezas.length])).toEqual([[0, PIEZAS_POR_PARTE], [1, 5]]);
    expect(partes.every(p => p.espacios.join() === 'v1-ch1')).toBe(true);
    expect(partes[0].piezas[0].lugares).toEqual({ 'v1-ch1': 1 }); // solo los espacios respaldados
    const r = deRespaldo(partes);
    expect(r.espacios).toEqual(['v1-ch1']);
    expect(r.total).toBe(PIEZAS_POR_PARTE + 5);
    // Un espacio vacío también queda respaldado (para regresarlo vacío).
    expect(armarRespaldo('rev1', 'v1', ['v1-c1'], [], 'Staff Demo', 'x')).toEqual([{ revId: 'rev1', muebleId: 'v1', parte: 0, espacios: ['v1-c1'], piezas: [], en: 'x', por: 'Staff Demo' }]);
  });

  it('el texto de confirmación', () => {
    expect(textoQuitar(7, ['Charola 1'])).toBe('Se van a quitar 7 piezas de Charola 1 porque no se contaron ahí. ¿Seguro?');
    expect(textoQuitar(1, ['A', 'B', 'C', 'D', 'E', 'F'])).toBe('Se van a quitar 1 pieza de A, B, C, D y 2 más porque no se contaron ahí. ¿Seguro?');
  });
});
