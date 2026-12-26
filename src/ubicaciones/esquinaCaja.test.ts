// Esquina de la caja: repisa de bustos y los muebles junto y bajo la caja.
// Son solo lugares nuevos (no cambian existencias). Datos inventados "claude_prueba".
import { describe, expect, it } from 'vitest';
import {
  FILA_ARRIBA, GRUPO_BAJO, GRUPO_BUSTOS, GRUPO_JUNTO, agregarEsquinaCaja, aplicarLugarFuera, buscarEspacio, esquinaCaja, gruposDe,
  normalizarPlano, planoInicial, quitarLugarFuera, tieneEsquinaCaja, type Plano
} from './modelo';

describe('Esquina de la caja', () => {
  it('7 bustos arriba, Superficie + 2×4 junto a la caja y 2×4 bajo la caja', () => {
    const m = esquinaCaja();
    expect(m).toMatchObject({ nombre: 'Esquina de la caja', lugar: 'caja', tipo: 'mueble' });
    const g = gruposDe(m);
    expect(g.map(x => x.grupo)).toEqual([GRUPO_BUSTOS, GRUPO_JUNTO, GRUPO_BAJO]);
    expect(g[0].espacios.map(e => [e.nombre, e.tipo, e.fila])).toEqual([1, 2, 3, 4, 5, 6, 7].map(n => [`Busto ${n}`, 'busto', FILA_ARRIBA]));
    expect(g[1].espacios.map(e => e.nombre)).toEqual(['Superficie', 'Repisa 1 izq', 'Repisa 1 der', 'Repisa 2 izq', 'Repisa 2 der', 'Repisa 3 izq', 'Repisa 3 der', 'Repisa 4 izq', 'Repisa 4 der']);
    expect(g[1].espacios[0].tipo).toBe('zona');
    expect(g[2].espacios.map(e => e.nombre)).toEqual(g[1].espacios.slice(1).map(e => e.nombre));
    expect(g[2].espacios.every(e => e.tipo === 'compartimento')).toBe(true);
    expect(new Set(m.espacios.map(e => e.id)).size).toBe(m.espacios.length);
    // Se guarda y se vuelve a leer igual (con su grupo y el tipo busto).
    const p = agregarEsquinaCaja(planoInicial()) as Plano;
    expect(normalizarPlano(JSON.parse(JSON.stringify(p)))!.muebles.find(x => x.lugar === 'caja')).toEqual(m);
    // "¿Dónde está?" la nombra "Esquina de la caja › Busto 3".
    const x = buscarEspacio(p, 'caja-b3')!;
    expect(`${x.mueble.nombre} › ${x.espacio.nombre}`).toBe('Esquina de la caja › Busto 3');
  });

  it('se agrega una sola vez a un plano ya guardado, sin tocar lo demás ni el conteo', () => {
    const guardado: Plano = { ...planoInicial(), conteo: { 'v1-ch1': 3, 'morado-izq1': 2 } };
    expect(tieneEsquinaCaja(guardado)).toBe(false);
    const p = agregarEsquinaCaja(guardado) as Plano;
    expect(p.muebles.slice(0, guardado.muebles.length)).toEqual(guardado.muebles);
    expect(p.conteo).toEqual(guardado.conteo);
    expect(tieneEsquinaCaja(p)).toBe(true);
    expect(agregarEsquinaCaja(p)).toMatch(/ya está/);
  });

  it('Admin renombra, agrega y quita espacios (solo vacíos); la esquina no se quita completa', () => {
    const p = agregarEsquinaCaja(planoInicial()) as Plano;
    const m = p.muebles.find(x => x.lugar === 'caja')!;
    const sinB7 = m.espacios.filter(e => e.id !== 'caja-b7').map(e => ({ id: e.id, nombre: e.id === 'caja-b1' ? 'Busto entrada' : e.nombre, tipo: e.tipo, grupo: e.grupo }));
    const r = aplicarLugarFuera(p, { id: m.id, nombre: m.nombre, espacios: [...sinB7, { nombre: 'Busto extra', tipo: 'busto', grupo: GRUPO_BUSTOS }, { nombre: 'Cajón extra', tipo: 'compartimento', grupo: GRUPO_BAJO }] }, new Set(), () => 'claude-nuevo-' + Math.random().toString(36).slice(2, 6)) as Plano;
    const n = r.muebles.find(x => x.lugar === 'caja')!;
    expect(n.espacios.find(e => e.id === 'caja-b1')!.nombre).toBe('Busto entrada');
    expect(n.espacios.some(e => e.id === 'caja-b7')).toBe(false);
    const extra = n.espacios.find(e => e.nombre === 'Busto extra')!;
    expect([extra.tipo, extra.grupo, extra.fila]).toEqual(['busto', GRUPO_BUSTOS, FILA_ARRIBA]);
    const cajon = n.espacios.find(e => e.nombre === 'Cajón extra')!;
    expect([cajon.grupo, cajon.fila]).toEqual([GRUPO_BAJO, 4]); // repisa nueva debajo de la 4
    // Con piezas no se quita.
    expect(aplicarLugarFuera({ ...p, conteo: { 'caja-b7': 1 } }, { id: m.id, nombre: m.nombre, espacios: sinB7 })).toMatch(/Busto 7: tiene piezas/);
    expect(aplicarLugarFuera(p, { id: m.id, nombre: m.nombre, espacios: [{ nombre: 'X', tipo: 'charola' }] })).toMatch(/busto, compartimento, zona o caja/);
    expect(quitarLugarFuera(p, m.id)).toMatch(/ya no existe/);
  });
});
