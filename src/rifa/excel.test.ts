import { describe, expect, it } from 'vitest';
import { hojasExcelBoletos } from './excel';
import type { BoletoRifa } from './modelo';

const boletos: BoletoRifa[] = [
  { folio: 3, personaId: 'ana', personaNombre: 'Ana Luz', mesKey: '2026-11', asignadoEn: '' },
  { folio: 1, personaId: 'ana', personaNombre: 'Ana Luz', mesKey: '2026-11', asignadoEn: '' },
  { folio: 2, personaId: 'bety', personaNombre: 'Bety Sol', mesKey: '2026-11', asignadoEn: '' }
];

describe('Excel de boletos de rifa', () => {
  it('crea una fila por folio y agrupa los mismos boletos por persona', () => {
    const hojas = hojasExcelBoletos(boletos, [
      { personaId: 'ana', telefono: '0123456789', lider: 'Luz', puntos: 4200 },
      { personaId: 'bety', telefono: '0987654321', lider: '', puntos: 3000 }
    ]);
    expect(hojas.map(h => h.nombre)).toEqual(['Boletos', 'Por persona']);
    expect(hojas[0].filas).toEqual([
      [1, 'Ana Luz', '0123456789', 'Luz', 4200, 2],
      [2, 'Bety Sol', '0987654321', '', 3000, 1],
      [3, 'Ana Luz', '0123456789', 'Luz', 4200, 2]
    ]);
    expect(hojas[1].filas).toEqual([
      ['Ana Luz', '0123456789', 'Luz', 2, '1, 3'],
      ['Bety Sol', '0987654321', '', 1, '2']
    ]);
    expect(hojas[1].filas.reduce((suma, fila) => suma + Number(fila[3]), 0)).toBe(hojas[0].filas.length);
  });
});
