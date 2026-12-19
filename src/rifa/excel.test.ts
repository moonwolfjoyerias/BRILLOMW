import { describe, expect, it } from 'vitest';
import { hojaExcelBoletos } from './excel';
import type { BoletoRifa } from './modelo';

const boletos: BoletoRifa[] = [
  { folio: 3, personaId: 'ana', personaNombre: 'Ana Luz', mesKey: '2026-11', asignadoEn: '' },
  { folio: 1, personaId: 'ana', personaNombre: 'Ana Luz', mesKey: '2026-11', asignadoEn: '' },
  { folio: 2, personaId: 'bety', personaNombre: 'Bety Sol', mesKey: '2026-11', asignadoEn: '' }
];

describe('Excel de boletos de rifa', () => {
  it('exporta una fila por persona con el total y los folios ordenados', () => {
    const hoja = hojaExcelBoletos(boletos);
    expect(hoja.nombre).toBe('Boletos');
    expect(hoja.columnas.map(c => c.titulo)).toEqual(['Persona', 'Boletos', 'Folios']);
    expect(hoja.filas).toEqual([
      ['Ana Luz', 2, '1, 3'],
      ['Bety Sol', 1, '2']
    ]);
    expect(hoja.filas.reduce((suma, fila) => suma + Number(fila[1]), 0)).toBe(boletos.length);
  });
});
