import type { BoletoRifa } from './modelo';
import { resumenPorPersona } from './modelo';
import type { Hoja } from '../exportar/xlsx';

export interface DatosPersonaBoleto {
  personaId: string;
  telefono: string;
  lider: string;
  puntos: number | null;
}

export function hojasExcelBoletos(boletos: BoletoRifa[], personas: DatosPersonaBoleto[]): Hoja[] {
  const porId = new Map(personas.map(p => [p.personaId, p]));
  const resumen = resumenPorPersona(boletos);
  const totalPorPersona = new Map(resumen.map(p => [p.personaId, p.boletos.length]));
  return [
    {
      nombre: 'Boletos',
      columnas: [
        { titulo: 'Folio', ancho: 12 },
        { titulo: 'Nombre completo', ancho: 28 },
        { titulo: 'Teléfono', ancho: 16, texto: true },
        { titulo: 'Líder', ancho: 28 },
        { titulo: 'Puntos del mes (p1 + p2)', ancho: 22 },
        { titulo: 'Total de boletos', ancho: 18 }
      ],
      filas: [...boletos].sort((a, b) => a.folio - b.folio).map(b => {
        const p = porId.get(b.personaId);
        return [b.folio, b.personaNombre, p?.telefono ?? '', p?.lider ?? '', p?.puntos ?? '', totalPorPersona.get(b.personaId) ?? 0];
      })
    },
    {
      nombre: 'Por persona',
      columnas: [
        { titulo: 'Nombre completo', ancho: 28 },
        { titulo: 'Teléfono', ancho: 16, texto: true },
        { titulo: 'Líder', ancho: 28 },
        { titulo: 'Boletos', ancho: 12 },
        { titulo: 'Folios', ancho: 36, texto: true }
      ],
      filas: resumen.map(p => {
        const datos = porId.get(p.personaId);
        return [p.personaNombre, datos?.telefono ?? '', datos?.lider ?? '', p.boletos.length, p.boletos.map(b => b.folio).sort((a, b) => a - b).join(', ')];
      })
    }
  ];
}
