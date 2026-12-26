// Códigos sin alta: mensaje, renglón que suma y ligar el código. Datos inventados.
import { describe, expect, it } from 'vitest';
import { claveCodigo, codigoSinAlta, idConteoSinAlta, ligarCodigo, pareceCodigo, sinAltaPendiente, sumarSinAlta, textoSinAlta, varianteParaCodigo } from './codigoSinAlta';
import type { Producto } from './producto';

const p = { codigo: 'MWPUL100', codigosExtra: ['AX-1'], variantes: [{ id: 'a', color: '', talla: '18', stock: 1, fotoId: null, codigo: '' }, { id: 'b', color: '', talla: '21', stock: 1, fotoId: null, codigo: 'MWPUL100-21' }] } as never as Producto;

describe('códigos sin alta', () => {
  it('mensaje para todos', () => {
    expect(textoSinAlta('MWZZ900')).toBe('Código sin registrar: MWZZ900. Aparta esta pieza y entrégala a Admin.');
  });
  it('el mismo código (sin importar mayúsculas, espacios ni prefijo del lector) es el mismo renglón y suma', () => {
    expect(codigoSinAlta(' mwzz 900 ')).toBe('MWZZ900');
    expect(idConteoSinAlta(']C1mwzz900')).toBe('sinalta__MWZZ900');
    expect(claveCodigo('A/B 1')).toBe('A-B1');
    let r = sumarSinAlta(null, 'mwzz900', 'v1-ch1', 'Staff Demo', '2026-12-27T10:00:00.000Z');
    r = sumarSinAlta(r, 'MWZZ900', 'v1-ch1', 'Otra Demo', '2026-12-27T10:01:00.000Z');
    r = sumarSinAlta(r, 'MWZZ900', 'v1-ch2', 'Otra Demo', '2026-12-27T10:02:00.000Z');
    expect([r.tipo, r.codigo, r.total, r.porEspacio, r.primeraVez.por, r.contadoPor]).toEqual(['sin_alta', 'MWZZ900', 3, { 'v1-ch1': 2, 'v1-ch2': 1 }, 'Staff Demo', 'Otra Demo']);
    expect(sinAltaPendiente(r)).toBe(true);
    expect(sinAltaPendiente({ ...r, resuelto: { como: 'descartado', por: 'x', en: '' } })).toBe(false);
  });
  it('ligar: a códigos extra o a una variante sin código; si ya lo tiene, nada', () => {
    expect(ligarCodigo(p, {}, 'xq-777', 'extra')).toEqual({ codigosExtra: ['AX-1', 'XQ-777'] });
    expect(ligarCodigo(p, { variantes: [{ id: 'a' }, { id: 'b' }] }, 'XQ-777', 'variante', 'a')).toEqual({ variantes: [{ id: 'a', codigo: 'XQ-777' }, { id: 'b' }] });
    expect(ligarCodigo(p, {}, 'XQ-777', 'variante', 'b')).toEqual({ error: expect.stringMatching(/ya tiene el código/) });
    expect(ligarCodigo(p, {}, 'ax-1', 'extra')).toBeNull();
    expect(varianteParaCodigo(p, 'MWPUL100-21')).toBe('b');
    expect(varianteParaCodigo(p, 'XQ', 'a')).toBe('a');
    expect(varianteParaCodigo(p, 'XQ')).toBe('a');
  });
  it('en Vitrinas, lo escrito se toma como código solo si lo parece (no un nombre)', () => {
    expect(pareceCodigo('MWZZ900')).toBe(true);
    expect(pareceCodigo('anillo')).toBe(false);
    expect(pareceCodigo('anillo luna 18')).toBe(false);
  });
});
