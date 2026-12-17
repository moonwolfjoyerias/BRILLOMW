import { describe, expect, it } from 'vitest';
import { TIENDA } from './tienda';

describe('encabezado del ticket', () => {
  it('teléfonos: 668 515 1408 (WhatsApp) y 444 810 0805 (local)', () => {
    expect(TIENDA.lineasEncabezado).toContain('6685151408 / 4448100805');
    expect(TIENDA.lineasEncabezado.join(' ')).not.toMatch(/4444487767/);
  });
});
