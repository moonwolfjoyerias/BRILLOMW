import { describe, expect, it } from 'vitest';
import { altoHojaMm } from './imprimir';

describe('altoHojaMm', () => {
  it('mantiene los tickets cortos en orientación vertical en ambos anchos', () => {
    expect(altoHojaMm(0, 80)).toBe(100);
    expect(altoHojaMm(0, 58)).toBe(78);
  });

  it('conserva el alto calculado para tickets largos', () => {
    expect(altoHojaMm(960, 80)).toBe(260);
  });
});
