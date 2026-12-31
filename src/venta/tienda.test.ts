import { describe, expect, it } from 'vitest';
import { TIENDA } from './tienda';

describe('encabezado del ticket', () => {
  it('teléfonos del local: 6685151408 / 4448100805', () => {
    expect(TIENDA.lineasEncabezado).toContain('6685151408 / 4448100805');
  });
});
