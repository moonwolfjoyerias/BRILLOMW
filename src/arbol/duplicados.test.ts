import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { revisarDuplicadosArbol, sinVincular } from './duplicados';
import type { Miembro } from './modelo';

const m = (id: string, fullName: string, extra: Partial<Miembro> = {}): Miembro => ({ id, fullName, leaderId: null, ...extra });

describe('revisarDuplicadosArbol: repetidos exactos', () => {
  it('dos miembros con el mismo portalPersonaId → 1 grupo', () => {
    const r = revisarDuplicadosArbol([m('1', 'Ana Ruiz', { portalPersonaId: 'p1' }), m('2', 'Rosa Pérez', { portalPersonaId: 'p1' }), m('3', 'Luz Mar', { portalPersonaId: 'p2' })]);
    expect(r.repetidos).toHaveLength(1);
    expect(r.repetidos[0].motivos).toEqual(['cuenta de la página']);
    expect(r.repetidos[0].miembros.map(x => x.id)).toEqual(['1', '2']);
  });

  it('mismo clientCode (sin importar mayúsculas ni espacios) → 1 grupo', () => {
    const r = revisarDuplicadosArbol([m('1', 'Ana Ruiz', { clientCode: 'MW0001' }), m('2', 'Rosa Pérez', { clientCode: ' mw0001 ' }), m('3', 'Luz Mar', { clientCode: 'MW0002' })]);
    expect(r.repetidos).toHaveLength(1);
    expect(r.repetidos[0].motivos).toEqual(['membresía']);
  });

  it('mismo nombre normalizado → 1 grupo; y si además comparten membresía, sigue siendo 1 grupo', () => {
    expect(revisarDuplicadosArbol([m('1', 'ANA LÓPEZ'), m('2', 'Ana  Lopez')]).repetidos).toHaveLength(1);
    const r = revisarDuplicadosArbol([m('1', 'ANA LÓPEZ', { clientCode: 'MW1' }), m('2', 'Ana Lopez', { clientCode: 'MW1' })]);
    expect(r.repetidos).toHaveLength(1);
    expect(r.repetidos[0].motivos).toEqual(['membresía', 'nombre']);
    expect(r.posibles).toEqual([]);
  });

  it('sin repetidos → listas vacías', () => {
    const r = revisarDuplicadosArbol([m('1', 'Ana Ruiz', { clientCode: 'MW1', portalPersonaId: 'p1' }), m('2', 'Rosa Pérez', { clientCode: 'MW2', portalPersonaId: 'p2' }), m('3', 'Luz Mar')]);
    expect(r.repetidos).toEqual([]);
    expect(r.posibles).toEqual([]);
  });

  it('no cambia la lista que recibe', () => {
    const l = [m('1', 'Ana López', { portalPersonaId: 'p1' }), m('2', 'Ana López García', { portalPersonaId: 'p1' })];
    const antes = JSON.stringify(l);
    revisarDuplicadosArbol(l);
    expect(JSON.stringify(l)).toBe(antes);
  });
});

describe('revisarDuplicadosArbol: posibles repetidos (criterio de sugerirMiembro)', () => {
  it('"ANA LOPEZ" y "Ana López García" → posible repetido', () => {
    const r = revisarDuplicadosArbol([m('1', 'ANA LOPEZ'), m('2', 'Ana López García')]);
    expect(r.repetidos).toEqual([]);
    expect(r.posibles.map(p => [p.a.id, p.b.id])).toEqual([['1', '2']]);
  });

  it('"Ana López" y "Rosa Pérez" → no', () => {
    expect(revisarDuplicadosArbol([m('1', 'Ana López'), m('2', 'Rosa Pérez')]).posibles).toEqual([]);
  });

  it('una sola palabra en común no basta', () => {
    expect(revisarDuplicadosArbol([m('1', 'Ana López'), m('2', 'Ana Martínez')]).posibles).toEqual([]);
  });
});

describe('sin vincular', () => {
  it('quien no tiene portalPersonaId', () => {
    expect(sinVincular([m('1', 'A', { portalPersonaId: 'p1' }), m('2', 'B'), m('3', 'C', { portalPersonaId: ' ' })]).map(x => x.id)).toEqual(['2', '3']);
  });
});

describe('el historial de mi-equipo es solo respaldo', () => {
  it('ningún código de BRILLO lee historialMiEquipo / historialMiEquipoMiembros', () => {
    const raiz = join(__dirname, '..');
    const archivos: string[] = [];
    const recorrer = (d: string) => readdirSync(d).forEach(f => { const p = join(d, f); if (statSync(p).isDirectory()) recorrer(p); else if (/\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f)) archivos.push(p); });
    recorrer(raiz);
    const usan = archivos.filter(p => readFileSync(p, 'utf-8').split('\n').some(l => !/^\s*(\/\/|\*|\/\*)/.test(l) && /historialMiEquipo|historial-mi-equipo/i.test(l)));
    expect(usan.map(p => relative(raiz, p))).toEqual([]);
  });
});
