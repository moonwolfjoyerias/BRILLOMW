// Esquina de la caja (muebles junto y bajo la caja) y Repisa de bustos: dos muebles separados.
// Son solo lugares nuevos (no cambian existencias). Datos inventados "claude_prueba".
import { describe, expect, it } from 'vitest';
import {
  FILA_ARRIBA, GRUPO_BAJO, GRUPO_JUNTO, agregarEsquinaCaja, aplicarLugarFuera, buscarEspacio, esquinaCaja, gruposDe,
  normalizarPlano, planoInicial, quitarLugarFuera, repisaBustos, rutaEspacio, tieneEsquinaCaja, type Plano
} from './modelo';

const ruta = (p: Plano, id: string) => { const x = buscarEspacio(p, id)!; return rutaEspacio(x.mueble, x.espacio); };

describe('Esquina de la caja y Repisa de bustos', () => {
  it('Repisa de bustos: 7 bustos arriba; Esquina: Superficie + 2×4 junto a la caja y 2×4 bajo la caja', () => {
    const b = repisaBustos();
    expect(b).toMatchObject({ id: 'bustos', nombre: 'Repisa de bustos', lugar: 'bustos', tipo: 'mueble' });
    expect(b.espacios.map(e => [e.nombre, e.tipo, e.fila, e.grupo])).toEqual([1, 2, 3, 4, 5, 6, 7].map(n => [`Busto ${n}`, 'busto', FILA_ARRIBA, undefined]));
    const m = esquinaCaja();
    expect(m).toMatchObject({ id: 'caja', nombre: 'Esquina de la caja', lugar: 'caja', tipo: 'mueble' });
    const g = gruposDe(m);
    expect(g.map(x => x.grupo)).toEqual([GRUPO_JUNTO, GRUPO_BAJO]);
    expect(g[0].espacios.map(e => e.nombre)).toEqual(['Superficie', 'Repisa 1 izq', 'Repisa 1 der', 'Repisa 2 izq', 'Repisa 2 der', 'Repisa 3 izq', 'Repisa 3 der', 'Repisa 4 izq', 'Repisa 4 der']);
    expect(g[0].espacios[0].tipo).toBe('zona');
    expect(g[1].espacios.map(e => e.nombre)).toEqual(g[0].espacios.slice(1).map(e => e.nombre));
    expect(g[1].espacios.every(e => e.tipo === 'compartimento')).toBe(true);
    const ids = [...m.espacios, ...b.espacios].map(e => e.id);
    expect(new Set(ids).size).toBe(ids.length);
    // Se guardan y se vuelven a leer igual.
    const p = agregarEsquinaCaja(planoInicial()) as Plano;
    const leido = normalizarPlano(JSON.parse(JSON.stringify(p)))!;
    expect(leido.muebles.find(x => x.lugar === 'caja')).toEqual(m);
    expect(leido.muebles.find(x => x.lugar === 'bustos')).toEqual(b);
    // "¿Dónde está?"
    expect(ruta(p, 'bustos-b3')).toBe('Repisa de bustos › Busto 3');
    expect(ruta(p, 'caja-u2i')).toBe('Esquina de la caja › Mueble bajo la caja › Repisa 2 izq');
    expect(ruta(p, 'v1-ch1')).toBe('Vitrina 1 › Charola 1');
  });

  it('el botón agrega los dos, cada uno una sola vez, sin tocar lo demás ni el conteo', () => {
    const guardado: Plano = { ...planoInicial(), conteo: { 'v1-ch1': 3, 'morado-izq1': 2 } };
    expect(tieneEsquinaCaja(guardado)).toBe(false);
    const p = agregarEsquinaCaja(guardado) as Plano;
    expect(p.muebles.slice(0, guardado.muebles.length)).toEqual(guardado.muebles);
    expect(p.muebles.slice(guardado.muebles.length).map(m => m.id)).toEqual(['caja', 'bustos']);
    expect(p.conteo).toEqual(guardado.conteo);
    expect(tieneEsquinaCaja(p)).toBe(true);
    expect(agregarEsquinaCaja(p)).toMatch(/ya están/);
    // Si ya tenía solo uno, agrega solo el que falta.
    const soloEsquina: Plano = { ...guardado, muebles: [...guardado.muebles, esquinaCaja()] };
    expect(tieneEsquinaCaja(soloEsquina)).toBe(false);
    const r = agregarEsquinaCaja(soloEsquina) as Plano;
    expect(r.muebles.filter(m => m.lugar === 'caja')).toHaveLength(1);
    expect(r.muebles[r.muebles.length - 1].id).toBe('bustos');
  });

  it('plano guardado con la primera versión (bustos dentro de la Esquina): pasan a la Repisa de bustos con su mismo id y sus piezas', () => {
    const vieja = esquinaCaja();
    const bustosViejos = [1, 2, 3, 4, 5, 6, 7].map(n => ({ id: `caja-b${n}`, nombre: `Busto ${n}`, tipo: 'busto' as const, fila: FILA_ARRIBA, grupo: 'Repisa de bustos' }));
    const guardado: Plano = { ...planoInicial(), muebles: [...planoInicial().muebles, { ...vieja, espacios: [...bustosViejos, ...vieja.espacios] }], conteo: { 'caja-b3': 2, 'caja-u2i': 1, 'v1-ch1': 4 } };
    expect(tieneEsquinaCaja(guardado)).toBe(false);
    const p = agregarEsquinaCaja(guardado) as Plano;
    expect(p.conteo).toEqual(guardado.conteo);
    expect(p.muebles.find(m => m.lugar === 'caja')).toEqual(vieja);
    const b = p.muebles.find(m => m.lugar === 'bustos')!;
    expect([b.id, b.nombre]).toEqual(['bustos', 'Repisa de bustos']);
    expect(b.espacios.map(e => [e.id, e.nombre, e.grupo])).toEqual([1, 2, 3, 4, 5, 6, 7].map(n => [`caja-b${n}`, `Busto ${n}`, undefined]));
    expect(ruta(p, 'caja-b3')).toBe('Repisa de bustos › Busto 3');
    expect(tieneEsquinaCaja(p)).toBe(true);
    expect(agregarEsquinaCaja(p)).toMatch(/ya están/);
  });

  it('Admin renombra, agrega y quita espacios (solo vacíos) en cada uno; no se quitan completos', () => {
    const p = agregarEsquinaCaja(planoInicial()) as Plano;
    const b = p.muebles.find(x => x.lugar === 'bustos')!;
    const sinB7 = b.espacios.filter(e => e.id !== 'bustos-b7').map(e => ({ id: e.id, nombre: e.id === 'bustos-b1' ? 'Busto entrada' : e.nombre, tipo: e.tipo }));
    const nuevo = () => 'claude-nuevo-' + Math.random().toString(36).slice(2, 6);
    const r = aplicarLugarFuera(p, { id: b.id, nombre: b.nombre, espacios: [...sinB7, { nombre: 'Busto extra', tipo: 'busto' }] }, new Set(), nuevo) as Plano;
    const nb = r.muebles.find(x => x.lugar === 'bustos')!;
    expect(nb.espacios.find(e => e.id === 'bustos-b1')!.nombre).toBe('Busto entrada');
    expect(nb.espacios.some(e => e.id === 'bustos-b7')).toBe(false);
    const extra = nb.espacios.find(e => e.nombre === 'Busto extra')!;
    expect([extra.tipo, extra.grupo, extra.fila]).toEqual(['busto', undefined, FILA_ARRIBA]);
    expect(aplicarLugarFuera({ ...p, conteo: { 'bustos-b7': 1 } }, { id: b.id, nombre: b.nombre, espacios: sinB7 })).toMatch(/Busto 7: tiene piezas/);
    expect(aplicarLugarFuera(p, { id: b.id, nombre: b.nombre, espacios: [{ nombre: 'X', tipo: 'charola' }] })).toMatch(/busto o zona/);
    // Esquina: compartimento nuevo en el Mueble bajo la caja, en una repisa nueva debajo de la 4.
    const m = p.muebles.find(x => x.lugar === 'caja')!;
    const todos = m.espacios.map(e => ({ id: e.id, nombre: e.nombre, tipo: e.tipo, grupo: e.grupo }));
    const r2 = aplicarLugarFuera(p, { id: m.id, nombre: m.nombre, espacios: [...todos, { nombre: 'Cajón extra', tipo: 'compartimento', grupo: GRUPO_BAJO }] }, new Set(), nuevo) as Plano;
    const cajon = r2.muebles.find(x => x.lugar === 'caja')!.espacios.find(e => e.nombre === 'Cajón extra')!;
    expect([cajon.grupo, cajon.fila]).toEqual([GRUPO_BAJO, 4]);
    expect(aplicarLugarFuera(p, { id: m.id, nombre: m.nombre, espacios: [{ nombre: 'X', tipo: 'busto' }] })).toMatch(/compartimento, zona o caja/);
    expect(quitarLugarFuera(p, m.id)).toMatch(/ya no existe/);
    expect(quitarLugarFuera(p, b.id)).toMatch(/ya no existe/);
  });
});
