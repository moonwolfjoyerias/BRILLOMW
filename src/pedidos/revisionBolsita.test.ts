import { describe, expect, it } from 'vitest';
import { terminarRevision, type PiezaPagada } from './pagados';

const pz = (id: string, total: number, estado?: 'ok' | 'no'): PiezaPagada => ({ id, productoId: 'p' + id, varianteId: 'v', producto: 'P' + id, variante: '', colorOro: '', material: 'oro-laminado', precioEtiqueta: total * 2.5, total, ...(estado ? { bolsita: { estado, por: 'x', en: 'x' } } : {}) });

describe('revisión en bolsita pieza por pieza', () => {
  it('falta revisar alguna → null', () => {
    expect(terminarRevision({ piezas: [pz('a', 100, 'ok'), pz('b', 50)], categoria: 'normal' })).toBeNull();
  });
  it('quita las que no estaban y recalcula', () => {
    const r = terminarRevision({ piezas: [pz('a', 100, 'ok'), pz('b', 50, 'no')], categoria: 'normal' })!;
    expect(r).toMatchObject({ estado: 'pago_disponible', subtotal: 100, total: 100 });
    expect(r.piezas.map(x => x.id)).toEqual(['a']);
    expect(r.quitadas.map(x => x.id)).toEqual(['b']);
  });
  it('ninguna → cancelado', () => {
    expect(terminarRevision({ piezas: [pz('a', 100, 'no')], categoria: 'foranea' })!.estado).toBe('cancelado');
  });
});
