import { describe, expect, it } from 'vitest';
import { cambiarLugar, filasDe, planoInicial, siguienteNombre, totalUbicado } from './modelo';

describe('plano del local', () => {
  it('10 vitrinas con 12 charolas y 4 cajas, y el Mueble Morado sin cajas', () => {
    const p = planoInicial();
    const vitrinas = p.muebles.filter(m => m.tipo === 'vitrina');
    expect(vitrinas).toHaveLength(10);
    expect(vitrinas[0].espacios.filter(e => e.tipo === 'charola')).toHaveLength(12);
    expect(vitrinas[0].espacios.filter(e => e.tipo === 'caja')).toHaveLength(4);
    const morado = p.muebles.find(m => m.nombre === 'Mueble Morado')!;
    expect(morado.espacios.filter(e => e.tipo === 'caja')).toHaveLength(0);
    expect(filasDe(morado).map(f => f.espacios.length)).toEqual([1, 3, 3, 3]);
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
});
