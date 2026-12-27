// Piezas por espacio fuera del plano (brilloPlanoConteo/{mueble}). Datos "claude_prueba".
import { describe, expect, it } from 'vitest';
import { FirebaseError } from 'firebase/app';
import { CambiosConteo, combinarConteo, mueblesDe, normalizarConteo, repartirConteo } from './conteo';
import { normalizarPlano, planoInicial } from './modelo';
import { MENSAJE_CHOQUE, esChoque } from './acciones';

const plano = planoInicial();

describe('conteo por mueble', () => {
  it('mientras no se reparte: lo que se ve = conteo viejo del plano + diferencia de cada mueble', () => {
    const viejo = { 'v1-ch1': 3, 'v2-ch1': 1 };
    expect(combinarConteo(viejo, { v1: { 'v1-ch1': -1, 'v1-ch2': 2 } })).toEqual({ 'v1-ch1': 2, 'v1-ch2': 2, 'v2-ch1': 1 });
    // Nunca menos de 0 y sin ceros.
    expect(combinarConteo({ 'v1-ch1': 1 }, { v1: { 'v1-ch1': -3 } })).toEqual({});
  });

  it('CambiosConteo solo toca los muebles que cambian y guarda la diferencia sobre el viejo', () => {
    const c = new CambiosConteo(plano, { 'v1-ch1': 3 }, new Map<string, Record<string, number>>([['v1', {}], ['v2', { 'v2-ch1': 1 }]]));
    c.sumar('v1-ch1', -1);
    c.sumar('v2-ch1', 1);
    expect(c.actual('v1-ch1')).toBe(2);
    expect(c.escrituras()).toEqual([{ muebleId: 'v1', conteo: { 'v1-ch1': -1 } }, { muebleId: 'v2', conteo: { 'v2-ch1': 2 } }]);
    c.fijar('v1-ch1', 3); // vuelve a lo del viejo: diferencia 0
    expect(c.escrituras()[0]).toEqual({ muebleId: 'v1', conteo: {} });
    c.sumar('v1-ch1', -10);
    expect(c.actual('v1-ch1')).toBe(0);
    expect(() => c.sumar('v3-ch1', 1)).toThrow(/Falta leer/);
    expect(mueblesDe(plano, ['v1-ch1', null, 'v1-ch2', 'morado-izq1', 'no-existe'])).toEqual(['v1', 'morado']);
  });

  it('repartir: totales antes = después, por mueble; espacios que ya no existen se dicen aparte', () => {
    const viejo = { 'v1-ch1': 3, 'v2-ch2': 4, 'morado-arriba': 1, 'espacio-borrado': 2 };
    const r = repartirConteo(plano, viejo, { v1: { 'v1-ch1': -1, 'v1-ch3': 5 } });
    expect(r.antes).toBe(2 + 5 + 4 + 1);
    expect(r.despues).toBe(r.antes);
    expect(r.huerfanas).toEqual([{ espacioId: 'espacio-borrado', n: 2 }]);
    expect(r.escrituras.find(w => w.muebleId === 'v1')!.conteo).toEqual({ 'v1-ch1': 2, 'v1-ch3': 5 });
    expect(r.escrituras.find(w => w.muebleId === 'morado')!.conteo).toEqual({ 'morado-arriba': 1 });
    // Ya repartido: lo de cada mueble es el total.
    const despues = Object.fromEntries(r.escrituras.map(w => [w.muebleId, w.conteo]));
    expect(combinarConteo({}, despues)).toEqual(Object.fromEntries(Object.entries(combinarConteo(viejo, { v1: { 'v1-ch1': -1, 'v1-ch3': 5 } })).filter(([e]) => e !== 'espacio-borrado')));
  });

  it('el plano repartido ya no trae conteo viejo; normalizarConteo ignora basura', () => {
    expect(normalizarPlano({ ...plano, conteo: { 'v1-ch1': 3 } })!.conteo).toEqual({ 'v1-ch1': 3 });
    expect(normalizarPlano({ ...plano, conteo: { 'v1-ch1': 3 }, conteoRepartido: true })!.conteo).toEqual({});
    expect(normalizarConteo({ conteo: { a: 2, b: 0, c: 'x' } })).toEqual({ a: 2 });
    expect(normalizarConteo(null)).toEqual({});
  });

  it('choque de transacciones: mensaje claro', () => {
    expect(esChoque(new FirebaseError('aborted', 'x'))).toBe(true);
    expect(esChoque(new FirebaseError('failed-precondition', 'x'))).toBe(true);
    expect(esChoque(new FirebaseError('permission-denied', 'x'))).toBe(false);
    expect(MENSAJE_CHOQUE).toBe('Mucha gente está guardando al mismo tiempo. Espera unos segundos y vuelve a intentar.');
  });
});
