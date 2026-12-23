// El código propio de una variante se toma directo en TODAS las pantallas que
// leen códigos; solo se pregunta la variante con el código del producto (y
// varias variantes) y el producto cuando el código está repetido. Datos
// inventados "claude_prueba".
import { describe, expect, it, vi } from 'vitest';
import { coincidenciasPorCodigo, buscarPorCodigo, type Producto, type VarianteProducto } from './producto';
import { decidirCodigo } from './decidirCodigo';
import { resolverCodigoApartado, resolverCodigoConteo } from '../apartados/escanear';
import { planJuntar, gruposTallas } from './juntarTallas';
import { aplicarCodigosTalla, planCodigosTalla } from './codigosTallaVariante';

vi.mock('../firebase', () => ({ app: {}, db: {}, auth: {} }));
const { buscarProductosDonde } = await import('../vistas/DondePieza');

const v = (id: string, extra: Partial<VarianteProducto> = {}): VarianteProducto => ({ id, color: '', talla: '', stock: 2, fotoId: null, ...extra });
const prod = (id: string, codigo: string, variantes: VarianteProducto[], extra: Partial<Producto> = {}): Producto =>
  ({ id, nombre: `Pieza ${id}`, codigo, codigosExtra: [], variantes, galeria: [], precioEtiqueta: 650, mostrarEnCatalogo: true, disponible: true, ...extra }) as unknown as Producto;

const cadena = prod('claude_prueba_cadena', 'CAD-100', [v('c45', { talla: '45 cm', codigo: 'CAD-100-45' }), v('c50', { talla: '50 cm', codigo: 'CAD-100-50', stock: 0 })]);
const arete = prod('claude_prueba_arete', 'ARE-200', [v('a1', { color: 'Dorado' }), v('a2', { color: 'Plata' })]);
const dije = prod('claude_prueba_dije', 'DIJ-300', [v('d1')]);
// El mismo código "REP-1" en dos productos distintos.
const rep1 = prod('claude_prueba_rep1', 'REP-1', [v('r1')]);
const rep2 = prod('claude_prueba_rep2', 'OTRO-2', [v('r2a', { codigo: 'REP-1', talla: '7' }), v('r2b', { talla: '8' })]);
// Anillo ya juntado: el código viejo con talla quedó en codigosExtra.
const anillo = prod('claude_prueba_anillo', 'ANIX001258088XP', [v('t7', { talla: '7' }), v('t8', { talla: '8' })], { codigosExtra: ['ANIX001258088#7XP', 'ANIX001258088#8XP', 'MW-VIEJO'] });
const productos = [cadena, arete, dije, rep1, rep2, anillo];

describe('búsqueda central (coincidenciasPorCodigo / buscarPorCodigo)', () => {
  it('código de variante → esa variante', () => {
    expect(buscarPorCodigo(productos, ' cad-100-45 ')).toMatchObject({ producto: { id: cadena.id }, varianteId: 'c45' });
  });
  it('código del producto → sin variante', () => {
    expect(buscarPorCodigo(productos, 'ARE-200')).toMatchObject({ producto: { id: arete.id }, varianteId: null });
  });
  it('código repetido en dos productos → las dos', () => {
    expect(coincidenciasPorCodigo(productos, 'REP-1').map(c => [c.producto.id, c.varianteId])).toEqual([[rep2.id, 'r2a'], [rep1.id, null]]);
  });
  it('código viejo con talla en codigosExtra → la variante de esa talla', () => {
    expect(buscarPorCodigo(productos, 'ANIX001258088#8XP')).toMatchObject({ producto: { id: anillo.id }, varianteId: 't8' });
    expect(buscarPorCodigo(productos, ']Q1anix001258088#7xp')).toMatchObject({ varianteId: 't7' });
    // Un código extra sin talla sigue siendo del producto.
    expect(buscarPorCodigo(productos, 'MW-VIEJO')).toMatchObject({ producto: { id: anillo.id }, varianteId: null });
  });
});

describe('CampoPieza (Stock: entrada de mercancía, Apartados: reemplazo, cambio físico y garantías)', () => {
  it('código de variante: agrega directo', () => {
    expect(decidirCodigo(productos, 'CAD-100-45')).toMatchObject({ tipo: 'directo', varianteId: 'c45' });
    // Aunque se pueda escribir otra talla (cambio físico): con el código de la variante no pregunta.
    expect(decidirCodigo(productos, 'CAD-100-45', { conOtra: true })).toMatchObject({ tipo: 'directo', varianteId: 'c45' });
  });
  it('código de variante agotada, cuando se piden existencias: lo dice (no pregunta otra)', () => {
    expect(decidirCodigo(productos, 'CAD-100-50', { soloConExistencias: true })).toMatchObject({ tipo: 'sin_existencia' });
    // Para ingresar existencia (Stock) sí se toma.
    expect(decidirCodigo(productos, 'CAD-100-50')).toMatchObject({ tipo: 'directo', varianteId: 'c50' });
  });
  it('código del producto con varias variantes: pregunta', () => {
    expect(decidirCodigo(productos, 'ARE-200')).toMatchObject({ tipo: 'elegir_variante', producto: { id: arete.id } });
  });
  it('código del producto con una sola variante: directo', () => {
    expect(decidirCodigo(productos, 'DIJ-300')).toMatchObject({ tipo: 'directo', varianteId: 'd1' });
  });
  it('código repetido en 2 productos: pregunta cuál', () => {
    const d = decidirCodigo(productos, 'REP-1');
    expect(d.tipo).toBe('repetido');
  });
  it('anillo con talla en codigosExtra: toma la talla', () => {
    expect(decidirCodigo(productos, 'ANIX001258088#8XP')).toMatchObject({ tipo: 'directo', varianteId: 't8' });
  });
});

describe('Apartados (nueva ventana) y Revisión de inventario', () => {
  it('código de variante: directo', () => {
    expect(resolverCodigoApartado(productos, 'CAD-100-45')).toMatchObject({ tipo: 'encontrado', varianteId: 'c45' });
    expect(resolverCodigoConteo(productos, 'CAD-100-45')).toMatchObject({ tipo: 'encontrado', varianteId: 'c45' });
  });
  it('código del producto con varias variantes: sin variante (se pregunta)', () => {
    expect(resolverCodigoApartado(productos, 'ARE-200')).toMatchObject({ tipo: 'encontrado', varianteId: null });
    expect(resolverCodigoConteo(productos, 'ARE-200')).toMatchObject({ tipo: 'encontrado', varianteId: null });
  });
  it('código repetido: pregunta cuál', () => {
    expect(resolverCodigoApartado(productos, 'REP-1').tipo).toBe('repetido');
    expect(resolverCodigoConteo(productos, 'REP-1').tipo).toBe('repetido');
  });
  it('anillo con talla en codigosExtra: toma la talla', () => {
    expect(resolverCodigoApartado(productos, 'ANIX001258088#7XP')).toMatchObject({ tipo: 'encontrado', varianteId: 't7' });
    expect(resolverCodigoConteo(productos, 'ANIX001258088#7XP')).toMatchObject({ tipo: 'encontrado', varianteId: 't7' });
  });
});

describe('¿Dónde está la pieza?', () => {
  it('código de variante: marca esa variante', () => {
    expect(buscarProductosDonde(productos, 'CAD-100-45')).toMatchObject([{ producto: { id: cadena.id }, varianteId: 'c45' }]);
  });
  it('código repetido: salen los dos', () => {
    expect(buscarProductosDonde(productos, 'REP-1')).toHaveLength(2);
  });
  it('anillo con talla en codigosExtra: esa talla', () => {
    expect(buscarProductosDonde(productos, 'ANIX001258088#8XP')).toMatchObject([{ varianteId: 't8' }]);
  });
});

describe('Juntar tallas guarda el código viejo en su variante', () => {
  it('cada anillo deja su código con talla en la variante de su talla', () => {
    const s7 = prod('claude_prueba_s7', 'ANIR26#7XP', [v('u', { stock: 1 })]);
    const s8 = prod('claude_prueba_s8', 'ANIR26#8XP', [v('u', { stock: 3, codigo: 'ARONIUM-8' })]);
    const [g] = gruposTallas([s7, s8]);
    let n = 0;
    const plan = planJuntar(g, s7.id, () => `nueva-${n++}`);
    const porTalla = Object.fromEntries(plan.tallas.map(t => [t.variante.talla, t.variante.codigo]));
    expect(porTalla).toEqual({ 7: 'ANIR26#7XP', 8: 'ANIR26#8XP' });
    // El código que traía la variante no se pierde: pasa a los extra.
    expect(plan.codigosExtra).toContain('ARONIUM-8');
    expect(plan.codigosExtra).not.toContain('ANIR26#8XP');
    expect(plan.total).toBe(4);
  });
});

describe('Pasar códigos de talla a su variante', () => {
  it('vista previa: anillo, código y talla; solo variantes sin código', () => {
    const conCodigo = prod('claude_prueba_ya', 'ANIZ9XP', [v('z7', { talla: '7', codigo: 'ANIZ9#7XP' })], { codigosExtra: ['ANIZ9#7.0XP'] });
    expect(planCodigosTalla([anillo, conCodigo, cadena])).toEqual([
      { productoId: anillo.id, nombre: anillo.nombre, varianteId: 't7', talla: '7', codigo: 'ANIX001258088#7XP' },
      { productoId: anillo.id, nombre: anillo.nombre, varianteId: 't8', talla: '8', codigo: 'ANIX001258088#8XP' }
    ]);
  });
  it('al aplicar: código en la variante, fuera de los extra, existencia igual', () => {
    const crudas = [{ id: 't7', talla: '7', stock: 4, color: '' }, { id: 't8', talla: '8', stock: 1, color: '' }];
    const r = aplicarCodigosTalla(crudas, anillo.codigosExtra, planCodigosTalla([anillo]));
    expect(r.pasados).toBe(2);
    expect(r.variantes).toEqual([{ id: 't7', talla: '7', stock: 4, color: '', codigo: 'ANIX001258088#7XP' }, { id: 't8', talla: '8', stock: 1, color: '', codigo: 'ANIX001258088#8XP' }]);
    expect(r.codigosExtra).toEqual(['MW-VIEJO']);
  });
});
