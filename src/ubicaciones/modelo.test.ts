import { describe, expect, it } from 'vitest';
import { cambiarLugar, filasDe, normalizarPlano, planoInicial, siguienteNombre, totalUbicado } from './modelo';

describe('plano del local', () => {
  it('10 vitrinas con 12 charolas y 4 cajas, y el Mueble Morado sin cajas', () => {
    const p = planoInicial();
    const vitrinas = p.muebles.filter(m => m.tipo === 'vitrina');
    expect(vitrinas).toHaveLength(10);
    expect(vitrinas[0].espacios.filter(e => e.tipo === 'charola')).toHaveLength(12);
    expect(vitrinas[0].espacios.filter(e => e.tipo === 'caja')).toHaveLength(4);
    expect(vitrinas[0].espacios.filter(e => e.tipo === 'vidrio')).toHaveLength(4);
    expect(vitrinas[0].espacios.filter(e => e.fila === -1).map(e => e.nombre)).toEqual(['Encima de la vitrina']);
    const morado = p.muebles.find(m => m.nombre === 'Mueble Morado')!;
    expect(morado.espacios.filter(e => e.tipo === 'caja')).toHaveLength(0);
    expect(filasDe(morado).map(f => f.espacios.length)).toEqual([1, 6, 6, 6]);
    expect(filasDe(morado, 'izq').map(f => f.espacios.map(e => e.nombre))).toEqual([['Izquierda 1', 'Izquierda 2', 'Izquierda 3'], ['Izquierda 4', 'Izquierda 5', 'Izquierda 6'], ['Izquierda 7', 'Izquierda 8', 'Izquierda 9']]);
    expect(siguienteNombre(morado, 'compartimento', 'der')).toBe('Derecha 10');
    // Vitrinas 1–4 de abajo hacia arriba en el lado izquierdo.
    expect(p.muebles.slice(0, 4).map(m => m.lugar)).toEqual(['izq-4', 'izq-3', 'izq-2', 'izq-1']);
    expect(new Set(p.muebles.flatMap(m => m.espacios.map(e => e.id))).size).toBe(p.muebles.reduce((s, m) => s + m.espacios.length, 0));
  });
  it('siguiente nombre por tipo', () => {
    const v = planoInicial().muebles[0];
    expect(siguienteNombre(v, 'charola')).toBe('Charola 13');
    expect(siguienteNombre(v, 'caja')).toBe('Caja 5');
  });
});

describe('repartir la existencia entre espacios', () => {
  it('no deja ubicar más piezas de las que hay en existencia', () => {
    const u = { lugares: { a: 3 } };
    expect(cambiarLugar(u, 'b', 2, 5)).toEqual({ ok: true, lugares: { a: 3, b: 2 } });
    const r = cambiarLugar(u, 'b', 3, 5);
    expect(r.ok ? '' : r.error).toMatch(/Solo quedan 2/);
  });
  it('retirar no baja de cero y borra el espacio vacío', () => {
    expect(cambiarLugar({ lugares: { a: 2 } }, 'a', -2, 5)).toEqual({ ok: true, lugares: {} });
    const r = cambiarLugar({ lugares: { a: 2 } }, 'a', -3, 5);
    expect(r.ok ? '' : r.error).toMatch(/solo hay 2/);
    expect(totalUbicado({ lugares: { a: 2, b: 4 } })).toBe(6);
  });
  it('los planos guardados sin vidrios los reciben al leerse (mismos ids siempre)', () => {
    const p = planoInicial();
    const sin = { ...p, muebles: p.muebles.map(m => ({ ...m, espacios: m.espacios.filter(e => e.tipo !== 'vidrio' && !(m.tipo === 'vitrina' && e.fila === -1)) })) };
    const n = normalizarPlano(JSON.parse(JSON.stringify(sin)))!;
    expect(n.muebles[0].espacios.filter(e => e.tipo === 'vidrio').map(e => e.id)).toEqual(p.muebles[0].espacios.filter(e => e.tipo === 'vidrio').map(e => e.id));
    expect(n.muebles.find(m => m.tipo === 'mueble')!.espacios.some(e => e.tipo === 'vidrio')).toBe(false);
    expect(n.muebles[0].espacios.some(e => e.id === 'v1-encima')).toBe(true);
  });
});
