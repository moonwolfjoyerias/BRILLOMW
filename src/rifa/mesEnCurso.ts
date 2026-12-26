// Rifa del mes → "Boletos de {mes actual} — van hasta hoy" (solo lectura).
// Mismo cálculo que los boletos del mes pasado y la ficha del árbol:
// buscarPersonaEnArbol + puntosPeriodo (p1 + p2) + boletosPorPuntos y metaBoleto.
// Todavía no son finales: los folios solo se asignan al mes terminado.
import { boletosPorPuntos, buscarPersonaEnArbol, metaBoleto, puntosPeriodo, type Miembro } from '../arbol/modelo';

export interface PersonaRifa { id: string; usuario?: string; nombre: string; estado?: string }
export interface FilaMesEnCurso {
  personaId: string;
  nombre: string;
  puntos: number;
  boletos: number;
  /** Puntos para el siguiente boleto. */
  faltan: number;
  /** Puntos donde se gana el siguiente boleto (para la barra). */
  meta: number;
}

/** Puntos que le faltan para el siguiente boleto (meta si no tiene; si ya tiene, meta + boletos × monto extra − total). */
export const faltanParaBoleto = (total: number, mk?: string) => metaBoleto(total, mk) - total;

/** Una fila por e/l activa (no baja), que esté en el árbol y tenga puntos este mes. Más boletos primero; empate: le faltan menos. */
export function boletosMesEnCurso(personas: PersonaRifa[], miembros: Miembro[], mesKey: string): FilaMesEnCurso[] {
  return personas
    .filter(p => p.estado !== 'baja')
    .flatMap(p => {
      const enArbol = buscarPersonaEnArbol(miembros, { id: p.id, usuario: p.usuario, nombre: p.nombre });
      if (!enArbol) return [];
      const pts = puntosPeriodo(enArbol.miembro, mesKey);
      const total = pts.p1 + pts.p2;
      if (!(total > 0)) return [];
      return [{ personaId: p.id, nombre: p.nombre, puntos: total, boletos: boletosPorPuntos(total, mesKey), faltan: faltanParaBoleto(total, mesKey), meta: metaBoleto(total, mesKey) }];
    })
    .sort((a, b) => b.boletos - a.boletos || a.faltan - b.faltan || a.nombre.localeCompare(b.nombre));
}

export const CERCA_DE_BOLETO = 500;

export function resumenMesEnCurso(filas: FilaMesEnCurso[]): { conBoleto: number; boletos: number; cerca: number } {
  return {
    conBoleto: filas.filter(f => f.boletos > 0).length,
    boletos: filas.reduce((s, f) => s + f.boletos, 0),
    cerca: filas.filter(f => f.faltan < CERCA_DE_BOLETO).length
  };
}

const normal = (t: string) => t.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();

/** Buscador por nombre y "Solo las que ya tienen boleto". */
export function filtrarMesEnCurso(filas: FilaMesEnCurso[], texto: string, soloConBoleto: boolean): FilaMesEnCurso[] {
  const t = normal(texto);
  return filas.filter(f => (!soloConBoleto || f.boletos > 0) && (!t || normal(f.nombre).includes(t)));
}
