// Bitácora con registros mezclados (texto, Timestamp, número, fechaMs). Datos "claude_prueba".
import { describe, expect, it } from 'vitest';
import { Timestamp } from 'firebase/firestore';
import { actividadVisible, msDeFecha, normalizarRegistro, nuevoRegistroActividad, unirRegistros } from './actividad';
import type { PerfilUsuario } from '../sesion/perfil';

const perfil: PerfilUsuario = { uid: 'claude-uid', usuario: 'ana.demo', nombre: 'Ana Demo', rol: 'staff' };
const crudos: [string, Record<string, unknown>][] = [
  ['viejo-texto', { usuarioNombre: 'Bea Demo', rol: 'staff', modulo: 'catalogo', descripcion: 'claude_prueba editó', fecha: '2026-12-12T10:00:00.000Z' }],
  ['viejo-ts', { usuarioNombre: 'Cris Demo', rol: 'staff', modulo: 'inventario', descripcion: 'Vitrina 4 › Charola 2', fecha: Timestamp.fromDate(new Date('2026-12-20T10:00:00Z')) }],
  ['num-seg', { usuarioNombre: 'Dora Demo', rol: 'staff', modulo: 'caja', descripcion: 'venta', fecha: Date.parse('2026-12-25T10:00:00Z') / 1000 }],
  ['nuevo', { ...nuevoRegistroActividad(perfil, 'inventario', 'ubicar_piezas', 'Revisión: Vitrina 4 terminada', 'Tablet', new Date('2026-12-28T09:00:00Z')) }]
];

describe('Bitácora: orden real', () => {
  it('nuevoRegistroActividad guarda fechaMs (número) junto a fecha (texto)', () => {
    const r = nuevoRegistroActividad(perfil, 'inventario', 'x', 'y', 'PC', new Date('2026-12-28T09:00:00Z'));
    expect(r.fecha).toBe('2026-12-28T09:00:00.000Z');
    expect(r.fechaMs).toBe(Date.parse('2026-12-28T09:00:00Z'));
  });

  it('lee la fecha venga como venga', () => {
    expect(crudos.map(([, d]) => new Date(msDeFecha(d)).toISOString())).toEqual(['2026-12-12T10:00:00.000Z', '2026-12-20T10:00:00.000Z', '2026-12-25T10:00:00.000Z', '2026-12-28T09:00:00.000Z']);
    expect(msDeFecha({ fecha: { seconds: 1, nanoseconds: 5e6 } })).toBe(1005);
    expect(msDeFecha({ fecha: 'no es fecha' })).toBe(0);
  });

  it('junta las dos consultas sin repetir y ordena de lo más reciente a lo más viejo', () => {
    const regs = crudos.map(([id, d]) => normalizarRegistro(id, d));
    // Como las devuelve Firestore ordenando por `fecha`: primero el texto viejo (los textos van antes que los Timestamp).
    const porFecha = [regs[0], regs[3], regs[1], regs[2]];
    const porMs = [regs[3]];
    expect(unirRegistros(porMs, porFecha).map(r => r.id)).toEqual(['nuevo', 'num-seg', 'viejo-ts', 'viejo-texto']);
    expect(regs[1].fecha).toBe('2026-12-20T10:00:00.000Z');
  });

  it('filtro Inventario y búsqueda por persona o texto (sin acentos ni mayúsculas)', () => {
    const regs = unirRegistros(crudos.map(([id, d]) => normalizarRegistro(id, d)));
    const sin = { rol: '', modulo: '', origen: '', texto: '' };
    expect(actividadVisible(regs, 'admin', { ...sin, modulo: 'inventario' }).map(r => r.id)).toEqual(['nuevo', 'viejo-ts']);
    expect(actividadVisible(regs, 'admin', { ...sin, texto: 'vitrina 4' }).map(r => r.id)).toEqual(['nuevo', 'viejo-ts']);
    expect(actividadVisible(regs, 'admin', { ...sin, texto: 'CRIS demo' }).map(r => r.id)).toEqual(['viejo-ts']);
    expect(actividadVisible(regs, 'admin', { ...sin, texto: 'revision' }).map(r => r.id)).toEqual(['nuevo']);
    // Staff ya ve Inventario (Vitrinas y revisión), no Caja.
    expect(actividadVisible(regs, 'staff', sin).map(r => r.id)).toEqual(['nuevo', 'viejo-ts', 'viejo-texto']);
  });
});
