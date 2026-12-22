import { describe, expect, it } from 'vitest';
import { leerCodigoTalla, mismaTalla, nombreSinTalla, tallaFaltante } from './codigoTalla';
import { buscarPorCodigo, normalizarProducto } from './producto';
import { resolverCodigoApartado, resolverCodigoConteo } from '../apartados/escanear';
import { gruposTallas, planJuntar, cambiosQueda } from './juntarTallas';

const prod = (id: string, d: Record<string, unknown>) => normalizarProducto(id, { nombre: id, precioEtiqueta: 349, ...d });

describe('código con talla', () => {
  it('lee base y talla de los códigos del archivo', () => {
    expect(leerCodigoTalla('ANIX001258088#8XP')).toEqual({ base: 'ANIX001258088XP', talla: '8', codigo: 'ANIX001258088#8XP' });
    for (const t of ['7', '8', '9']) expect(leerCodigoTalla(`ANIR2611180001#${t}XP`)).toMatchObject({ base: 'ANIR2611180001XP', talla: t });
    for (const t of ['6', '7', '8']) expect(leerCodigoTalla(`ANIX001325333#${t}XP`)).toMatchObject({ base: 'ANIX001325333XP', talla: t });
    expect(leerCodigoTalla('ANIX001258088#6.5XP')).toMatchObject({ base: 'ANIX001258088XP', talla: '6.5' });
    expect(leerCodigoTalla('anix001258088#6,5xp')).toMatchObject({ base: 'ANIX001258088XP', talla: '6.5' });
    // Sin importar espacios, mayúsculas ni el prefijo del lector.
    expect(leerCodigoTalla(' ]C1anix 001258088 #8 xp ')).toMatchObject({ base: 'ANIX001258088XP', talla: '8' });
    expect(leerCodigoTalla('ANIX001258088XP')).toBeNull();
    expect(leerCodigoTalla('HUGX000988119XP')).toBeNull();
  });
  it('misma talla y nombre sin talla', () => {
    expect(mismaTalla('8', 'Talla 8')).toBe(true);
    expect(mismaTalla('6,5', '6.5')).toBe(true);
    expect(mismaTalla('', '')).toBe(false);
    expect(nombreSinTalla(['AN BL PROMESA CLARA 1Z 7.2MM #7', 'AN BL PROMESA CLARA 1Z 7.2MM #8'], ['7', '8'])).toBe('AN BL PROMESA CLARA 1Z 7.2MM');
    expect(nombreSinTalla(['AN BL PROMESA CLARA 1Z 7.2MM T9'], ['9'])).toBe('AN BL PROMESA CLARA 1Z 7.2MM');
    expect(nombreSinTalla(['AN BL PROMESA CLARA 1Z 7.2MM'], ['7'])).toBe('AN BL PROMESA CLARA 1Z 7.2MM');
  });
});

describe('escanear un código con talla', () => {
  const anillo = prod('a1', {
    codigo: 'ANIR2611180001XP',
    variantes: [
      { id: 'v7', talla: '7', stock: 2 },
      { id: 'v8', talla: '8', stock: 0, codigo: 'ANIR2611180001#8XP' }
    ]
  });
  const otros = [prod('x', { codigo: 'HUGX000988119XP', variantes: [{ id: 'u', stock: 1 }] })];
  it('primero el código exacto de la variante; si no, la talla del anillo con esa base', () => {
    expect(buscarPorCodigo([...otros, anillo], 'ANIR2611180001#8XP')).toMatchObject({ producto: { id: 'a1' }, varianteId: 'v8' });
    expect(buscarPorCodigo([...otros, anillo], 'anir2611180001#7xp')).toMatchObject({ producto: { id: 'a1' }, varianteId: 'v7' });
    expect(resolverCodigoApartado([anillo], 'ANIR2611180001#7XP')).toMatchObject({ tipo: 'encontrado', varianteId: 'v7' });
  });
  it('una talla que no existe: avisa (no "no encontrado")', () => {
    expect(buscarPorCodigo([anillo], 'ANIR2611180001#9XP')).toBeNull();
    const f = tallaFaltante([anillo], 'ANIR2611180001#9XP');
    expect(f).toMatchObject({ producto: { id: 'a1' }, talla: '9', codigo: 'ANIR2611180001#9XP' });
    expect(resolverCodigoApartado([anillo], 'ANIR2611180001#9XP').tipo).toBe('falta_talla');
    expect(resolverCodigoConteo([anillo], 'ANIR2611180001#9XP').tipo).toBe('falta_talla');
    // Anillo que no existe: no encontrado.
    expect(tallaFaltante([anillo], 'ANIX001325333#6XP')).toBeNull();
    expect(resolverCodigoConteo([anillo], 'ANIX001325333#6XP').tipo).toBe('no_encontrado');
  });
  it('anillo separado por talla: cada código encuentra su producto', () => {
    const p7 = prod('p7', { codigo: 'ANIX001325333#7XP', variantes: [{ id: 'v-legado', stock: 1 }] });
    const p8 = prod('p8', { codigo: 'ANIX001325333#8XP', variantes: [{ id: 'v-legado', stock: 3 }] });
    expect(buscarPorCodigo([p7, p8], 'ANIX001325333#8XP')).toMatchObject({ producto: { id: 'p8' } });
    expect(tallaFaltante([p7, p8], 'ANIX001325333#6XP')).toMatchObject({ talla: '6', productos: [{ id: 'p7' }, { id: 'p8' }] });
  });
});

describe('juntar tallas', () => {
  const p6 = prod('prod-1000000000001', { nombre: 'AN PROMESA #6', codigo: 'ANIX001325333#6XP', variantes: [{ id: 'v-legado', stock: 2 }], fotosIds: [] });
  const p7 = prod('prod-1000000000002', { nombre: 'AN PROMESA #7', codigo: 'ANIX001325333#7XP', variantes: [{ id: 'v-legado', stock: 1 }], fotosIds: ['f1', 'f2'], codigosExtra: ['VIEJO7'] });
  const p8 = prod('prod-1000000000003', { nombre: 'AN PROMESA #8', codigo: 'ANIX001325333#8XP', variantes: [{ id: 'v-legado', stock: 4 }], fotosIds: ['f3'] });
  const suelto = prod('s', { codigo: 'HUGX000988119XP', variantes: [{ id: 'u', stock: 1 }] });

  it('agrupa por base', () => {
    const g = gruposTallas([p6, suelto, p7, p8]);
    expect(g).toHaveLength(1);
    expect(g[0].base).toBe('ANIX001325333XP');
    expect(g[0].productos.map(p => p.id)).toEqual([p6.id, p7.id, p8.id]);
  });
  it('junta 3 productos en uno con la existencia correcta', () => {
    let n = 0;
    const plan = planJuntar(gruposTallas([p6, p7, p8])[0], null, () => `nueva${++n}`);
    // Se queda el de más fotos.
    expect(plan.queda.id).toBe(p7.id);
    expect(plan.salen.map(p => p.id)).toEqual([p6.id, p8.id]);
    expect(plan.tallas.map(t => [t.variante.talla, t.variante.stock, t.variante.codigo])).toEqual([
      ['6', 2, 'ANIX001325333#6XP'], ['7', 1, 'ANIX001325333#7XP'], ['8', 4, 'ANIX001325333#8XP']
    ]);
    // Ids de variante sin repetirse (los tres eran "v-legado").
    expect(new Set(plan.tallas.map(t => t.variante.id)).size).toBe(3);
    expect(plan.total).toBe(7);
    expect(plan.tallas.reduce((s, t) => s + t.variante.stock, 0)).toBe(7);
    expect(plan.fotosPasanDe).toBeNull();
    const c = cambiosQueda(plan);
    expect(c).toMatchObject({ codigo: 'ANIX001325333XP', nombre: 'AN PROMESA', codigosExtra: ['VIEJO7'], disponible: true });
    // Ya junto: escanear cada talla lleva a su variante.
    const junto = normalizarProducto(p7.id, { ...c, precioEtiqueta: 349 });
    expect(buscarPorCodigo([junto], 'ANIX001325333#8XP')?.varianteId).toBe(plan.tallas[2].variante.id);
    expect(gruposTallas([junto])).toHaveLength(0);
  });
});
