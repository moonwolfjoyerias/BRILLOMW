import { describe, expect, it } from 'vitest';
import { motivoError } from './aplicar';

describe('por qué falló la carga masiva', () => {
  it('dice el motivo y si hay que detenerse', () => {
    expect(motivoError({ code: 'permission-denied' })).toMatchObject({ detener: false, motivo: expect.stringMatching(/sin permiso/) });
    expect(motivoError({ code: 'not-found' })).toMatchObject({ detener: false, motivo: expect.stringMatching(/ya no existe/) });
    expect(motivoError({ code: 'unavailable' })).toMatchObject({ detener: true });
  });
});
