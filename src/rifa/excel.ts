import type { BoletoRifa } from './modelo';
import { resumenPorPersona } from './modelo';
import type { Hoja } from '../exportar/xlsx';

export function hojaExcelBoletos(boletos: BoletoRifa[]): Hoja {
  return {
    nombre: 'Boletos',
    columnas: [
      { titulo: 'Persona', ancho: 36 },
      { titulo: 'Boletos', ancho: 12 },
      { titulo: 'Folios', ancho: 36, texto: true }
    ],
    filas: resumenPorPersona(boletos).map(p => [
      p.personaNombre,
      p.boletos.length,
      p.boletos.map(b => b.folio).sort((a, b) => a - b).join(', ')
    ])
  };
}
