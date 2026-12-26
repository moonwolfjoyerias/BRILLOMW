import type { BoletoRifa } from './modelo';
import { resumenPorPersona } from './modelo';
import type { Hoja } from '../exportar/xlsx';
import type { FilaMesEnCurso } from './mesEnCurso';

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

/** "Boletos de {mes actual} — van hasta hoy": sin folios (todavía no son finales). */
export function hojaExcelMesEnCurso(filas: FilaMesEnCurso[]): Hoja {
  return {
    nombre: 'Boletos hasta hoy',
    columnas: [
      { titulo: 'Persona', ancho: 36 },
      { titulo: 'Puntos del mes', ancho: 16 },
      { titulo: 'Boletos que lleva', ancho: 18 },
      { titulo: 'Le faltan', ancho: 14 }
    ],
    filas: filas.map(f => [f.nombre, f.puntos, f.boletos, f.faltan])
  };
}
