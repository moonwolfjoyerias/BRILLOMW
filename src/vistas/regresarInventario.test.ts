import { describe, expect, it } from 'vitest';
import { revisarAlRegresar } from './RegresarInventario';

describe('regresar al inventario: a qué piezas se les pide foto o catálogo', () => {
  it('a todo menos al oro laminado que no es XP', () => {
    expect(revisarAlRegresar({ material: 'oro-laminado', codigo: 'ANIX954876138XP' })).toBe(true);
    expect(revisarAlRegresar({ material: 'oro-laminado', codigo: 'BRO72071GT' })).toBe(false);
    expect(revisarAlRegresar({ material: 'oro-laminado', codigo: '' })).toBe(false);
    expect(revisarAlRegresar({ material: 'acero-inoxidable', codigo: 'PULG360100ACERO' })).toBe(true);
    expect(revisarAlRegresar({ material: 'fantasia', codigo: 'X1' })).toBe(true);
  });
});
