import { describe, expect, it } from 'vitest';
import { TIENDA } from './tienda';

describe('encabezado del ticket', () => {
  it('teléfonos del local: 4444487767 / 4448100805', () => {
    expect(TIENDA.lineasEncabezado).toContain('4444487767 / 4448100805');
  });
});
