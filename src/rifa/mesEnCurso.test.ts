// Rifa → "Boletos de {mes actual} — van hasta hoy". Datos inventados "claude_prueba".
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { Miembro } from '../arbol/modelo';
import { boletosMesEnCurso, faltanParaBoleto, filtrarMesEnCurso, resumenMesEnCurso, type PersonaRifa } from './mesEnCurso';
import { hojaExcelMesEnCurso } from './excel';

const MES = '2027-03';
const miembro = (id: string, nombre: string, p1: number, p2 = 0, persona?: string): Miembro =>
  ({ id, fullName: nombre, leaderId: null, pointsHistory: { [MES]: { p1, p2 } }, ...(persona ? { portalPersonaId: persona } : {}) }) as Miembro;
const miembros = [
  miembro('m1', 'Ana Demo', 2999, 0, 'claude_prueba_ana'),
  miembro('m2', 'Bea Demo', 2000, 1000, 'claude_prueba_bea'),
  miembro('m3', 'Cris Demo', 5000, 400, 'claude_prueba_cris'),
  miembro('m4', 'Dora Demo', 9000, 0, 'claude_prueba_dora'),
  miembro('m5', 'Eva Demo', 0, 0, 'claude_prueba_eva'),
  miembro('m6', 'Fer Demo', 120, 0, 'claude_prueba_fer')
];
const personas: PersonaRifa[] = [
  { id: 'claude_prueba_ana', nombre: 'Ana Demo' },
  { id: 'claude_prueba_bea', nombre: 'Bea Demo' },
  { id: 'claude_prueba_cris', nombre: 'Cris Demo' },
  { id: 'claude_prueba_dora', nombre: 'Dora Demo', estado: 'baja' },
  { id: 'claude_prueba_eva', nombre: 'Eva Demo' },
  { id: 'claude_prueba_fer', nombre: 'Fer Demo' },
  { id: 'claude_prueba_gil', nombre: 'Gil Demo' } // no está en el árbol
];

describe('boletos del mes en curso', () => {
  it('le faltan: 3,000 sin boleto; 2,999 → 1; 3,000 → 1,000; 5,400 → 600', () => {
    expect(faltanParaBoleto(0)).toBe(3000);
    expect(faltanParaBoleto(2999)).toBe(1);
    expect(faltanParaBoleto(3000)).toBe(1000);
    expect(faltanParaBoleto(5400)).toBe(600);
  });

  it('una fila por e/l activa en el árbol con puntos: sin bajas, sin puntos en 0 ni fuera del árbol; más boletos primero', () => {
    const filas = boletosMesEnCurso(personas, miembros, MES);
    expect(filas.map(f => [f.nombre, f.puntos, f.boletos, f.faltan])).toEqual([
      ['Cris Demo', 5400, 3, 600],
      ['Bea Demo', 3000, 1, 1000],
      ['Ana Demo', 2999, 0, 1],
      ['Fer Demo', 120, 0, 2880]
    ]);
    expect(filas.some(f => f.nombre === 'Dora Demo')).toBe(false); // de baja
    expect(filas.some(f => f.nombre === 'Eva Demo' || f.nombre === 'Gil Demo')).toBe(false);
  });

  it('resumen, buscador y filtro', () => {
    const filas = boletosMesEnCurso(personas, miembros, MES);
    expect(resumenMesEnCurso(filas)).toEqual({ conBoleto: 2, boletos: 4, cerca: 1 });
    expect(filtrarMesEnCurso(filas, '', true).map(f => f.nombre)).toEqual(['Cris Demo', 'Bea Demo']);
    expect(filtrarMesEnCurso(filas, 'ána', false).map(f => f.nombre)).toEqual(['Ana Demo']);
  });

  it('no se asignan folios: la lista y el Excel no traen folios y la pantalla solo sincroniza el mes pasado', () => {
    const filas = boletosMesEnCurso(personas, miembros, MES);
    expect(filas.every(f => !('folio' in f) && !('folios' in f))).toBe(true);
    const hoja = hojaExcelMesEnCurso(filas);
    expect(hoja.columnas.map(c => c.titulo)).toEqual(['Persona', 'Puntos del mes', 'Boletos que lleva', 'Le faltan']);
    expect(hoja.filas[0]).toEqual(['Cris Demo', 5400, 3, 600]);
    const vista = readFileSync(new URL('../vistas/Rifa.tsx', import.meta.url), 'utf8');
    const llamadas = vista.match(/sincronizarFolios\(db, [^,]+/g) ?? [];
    expect(llamadas).toEqual(['sincronizarFolios(db, mesPasado']);
  });
});
