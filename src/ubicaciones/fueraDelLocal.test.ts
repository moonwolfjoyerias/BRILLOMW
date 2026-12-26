// Lugares fuera del local (Oficina…): parte de la misma existencia, solo otro
// lugar. Datos inventados "claude_prueba".
import { describe, expect, it } from 'vitest';
import { aplicarLugarFuera, buscarEspacio, esFueraDelLocal, normalizarPlano, planoInicial, quitarLugarFuera, type Plano } from './modelo';

let n = 0;
const ids = { esp: () => `claude-esp-${++n}`, lugar: () => 'claude-oficina' };
const conOficina = (): Plano => {
  const p = aplicarLugarFuera(planoInicial(), { nombre: 'Oficina', espacios: [{ nombre: 'Caja 1', tipo: 'caja' }, { nombre: 'Estante A', tipo: 'zona' }] }, new Set(), ids.esp, ids.lugar);
  if (typeof p === 'string') throw new Error(p);
  return p;
};

describe('lugar fuera del local', () => {
  it('se agrega como Mueble con lugar extra, sin tocar vitrinas ni el Mueble Morado', () => {
    const p = conOficina();
    const of = p.muebles.find(m => m.nombre === 'Oficina')!;
    expect(of).toMatchObject({ tipo: 'mueble', lugar: 'extra', fueraDelLocal: true });
    expect(of.espacios.map(e => [e.nombre, e.tipo])).toEqual([['Caja 1', 'caja'], ['Estante A', 'zona']]);
    expect(esFueraDelLocal(of)).toBe(true);
    expect(p.muebles.filter(m => !esFueraDelLocal(m))).toEqual(planoInicial().muebles);
    // Se guarda y se vuelve a leer igual.
    const leido = normalizarPlano(JSON.parse(JSON.stringify(p)))!;
    expect(leido.muebles.find(m => m.id === of.id)).toEqual(of);
    // "¿Dónde está?" lo nombra como "Oficina › Caja 1".
    const x = buscarEspacio(p, of.espacios[0].id)!;
    expect(`${x.mueble.nombre} › ${x.espacio.nombre}`).toBe('Oficina › Caja 1');
  });

  it('pide nombre, espacios con nombre y sin repetir', () => {
    const p = planoInicial();
    expect(aplicarLugarFuera(p, { nombre: ' ', espacios: [{ nombre: 'Caja 1', tipo: 'caja' }] })).toMatch(/nombre del lugar/);
    expect(aplicarLugarFuera(p, { nombre: 'Oficina', espacios: [] })).toMatch(/al menos un espacio/);
    expect(aplicarLugarFuera(p, { nombre: 'Oficina', espacios: [{ nombre: 'Caja 1', tipo: 'caja' }, { nombre: 'caja 1', tipo: 'zona' }] })).toMatch(/dos espacios/);
    expect(aplicarLugarFuera(p, { nombre: 'Vitrina 1', espacios: [{ nombre: 'Caja 1', tipo: 'caja' }] })).toMatch(/Ya hay/);
    expect(aplicarLugarFuera(p, { nombre: 'Oficina', espacios: [{ nombre: 'X', tipo: 'charola' }] })).toMatch(/caja, zona o compartimento/);
  });

  it('Admin renombra, agrega y quita espacios; uno con piezas no se quita', () => {
    const p = conOficina();
    const of = p.muebles.find(m => m.nombre === 'Oficina')!;
    const [caja, estante] = of.espacios;
    const r = aplicarLugarFuera(p, { id: of.id, nombre: 'Oficina Centro', espacios: [{ id: caja.id, nombre: 'Caja Uno', tipo: 'caja' }, { nombre: 'Cajón B', tipo: 'compartimento' }] }, new Set(), ids.esp) as Plano;
    const nueva = r.muebles.find(m => m.id === of.id)!;
    expect(nueva.nombre).toBe('Oficina Centro');
    expect(nueva.espacios.map(e => e.nombre)).toEqual(['Caja Uno', 'Cajón B']);
    expect(nueva.espacios[0].id).toBe(caja.id); // conserva el id (y sus piezas)
    // Estante A con piezas (por el conteo del plano o por las ubicaciones): no se quita.
    const conPiezas = { ...p, conteo: { [estante.id]: 2 } };
    expect(aplicarLugarFuera(conPiezas, { id: of.id, nombre: 'Oficina', espacios: [{ id: caja.id, nombre: 'Caja 1', tipo: 'caja' }] })).toMatch(/Estante A: tiene piezas/);
    expect(aplicarLugarFuera(p, { id: of.id, nombre: 'Oficina', espacios: [{ id: caja.id, nombre: 'Caja 1', tipo: 'caja' }] }, new Set([estante.id]))).toMatch(/tiene piezas/);
    // Quitar el lugar completo: solo vacío.
    expect(quitarLugarFuera(conPiezas, of.id)).toMatch(/tiene piezas/);
    expect((quitarLugarFuera(p, of.id) as Plano).muebles.some(m => m.id === of.id)).toBe(false);
    // Una vitrina no se edita ni se quita con esto.
    expect(aplicarLugarFuera(p, { id: 'v1', nombre: 'Vitrina 1', espacios: [{ nombre: 'Caja 1', tipo: 'caja' }] })).toMatch(/ya no existe/);
    expect(quitarLugarFuera(p, 'v1')).toMatch(/ya no existe/);
  });
});
