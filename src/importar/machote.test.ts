import { describe, expect, it } from 'vitest';
import { writeFileSync } from 'node:fs';
import { xlsx } from '../exportar/xlsx';
import { leerLibroXlsx } from '../exportar/leerXlsx';
import { normalizarProducto, type Producto } from '../pagina/producto';
import { COLUMNAS_MACHOTE, cambiosDocumento, documentoNuevo, esMachote, hojasMachote, leerMachote, planearMachote } from './machote';

const CAB = COLUMNAS_MACHOTE.map(c => c.titulo);
// codigo, nombre, desc, material, categoria, colorOro, precio, desc%, mostrar, color, talla, existencia, codVariante
// (la columna "Nombre NOEM" va después de Nombre: aquí queda vacía; filaNoem la llena)
const fila = (...v: (string | number)[]) => { const f: (string | number)[] = [...v, ...Array(13 - v.length).fill('')]; f.splice(2, 0, ''); return f; };
const filaNoem = (noem: string, ...v: (string | number)[]) => { const f = fila(...v); f[2] = noem; return f; };
let n = 0;
const ids = () => `v${++n}`;
const prod = (id: string, d: Record<string, unknown>): Producto => normalizarProducto(id, { nombre: id, precioEtiqueta: 100, descuento: 60, ...d });

describe('machote de inventario con variantes', () => {
  it('junta los renglones por código y hereda los datos del primero', () => {
    const r = leerMachote([
      CAB,
      fila('ANI1', 'Anillo Corazón', 'Con zirconia', 'Oro Laminado', 'Anillos', 'Amarillo', '349', '60', 'Sí', 'Roja', '6', 2, 'ANI1-R6'),
      fila('ANI1', '', '', '', '', '', '', '', '', 'Roja', '7', 1),
      fila('CAD1', 'Cadena', '', 'acero inoxidable', 'cadenas', '', 199, '', 'no', '', '', 3)
    ]);
    expect(r.errores).toEqual([]);
    expect(r.productos).toHaveLength(2);
    const [a, c] = r.productos;
    expect([a.codigo, a.material, a.precio, a.mostrar, a.variantes.length]).toEqual(['ANI1', 'oro-laminado', 349, true, 2]);
    expect(a.variantes[1]).toMatchObject({ color: 'Roja', talla: '7', existencia: 1, renglon: 3 });
    expect([c.material, c.categoria, c.descuento, c.mostrar]).toEqual(['acero-inoxidable', 'Cadenas', null, false]);
  });

  it('dice qué renglón corregir', () => {
    const r = leerMachote([
      ['Machote'],
      CAB,
      fila('', 'Sin código', '', 'Oro Laminado', 'Anillos', '', 100, '', '', '', '', 1),
      fila('X1', 'Uno', '', 'Plata', 'Anillos', '', 100, '', '', '', '', 1),
      fila('X2', 'Dos', '', 'Oro Laminado', 'Gorras', '', 100, '', 'tal vez', '', '', -1),
      fila('X3', 'Tres', '', 'Oro Laminado', 'Anillos', '', 100, '', '', 'Roja', '6', 1),
      fila('X3', 'Otro nombre', '', '', '', '', '', '', '', 'roja', '6', 2),
      fila('4.12103E+11', 'Dañado', '', 'Oro Laminado', 'Anillos', '', 100, '', '', '', '', 1)
    ]);
    const t = r.errores.join('\n');
    expect(t).toMatch(/Renglón 3: falta el código/);
    expect(t).toMatch(/Renglón 4: el material "Plata"/);
    expect(t).toMatch(/Renglón 5: la categoría "Gorras"/);
    expect(t).toMatch(/Renglón 5: en "Mostrar en catálogo"/);
    expect(t).toMatch(/Renglón 5: la existencia "-1"/);
    expect(t).toMatch(/Renglón 7: el producto X3 tiene otro nombre/);
    expect(t).toMatch(/Renglón 7: la variante roja \/ 6 del producto X3 ya está en el renglón 6/i);
    expect(t).toMatch(/Renglón 8: el código "4.12103E\+11" lo dañó Excel/);
    expect(leerMachote([['Name', 'SKU']]).errores[0]).toMatch(/no es el machote/);
  });

  it('producto nuevo: pide lo obligatorio y arma el documento con sus variantes', () => {
    const { productos } = leerMachote([CAB, fila('N1', 'Nuevo', 'x', 'Oro Laminado', 'Anillos', 'Dorado', 250, '', 'Sí', 'Roja', '6', 2), fila('N1', '', '', '', '', '', '', '', '', 'Roja', '7', 0), fila('N2', 'Sin precio', '', 'Oro Laminado', 'Anillos', '', '', '', '', '', '', 1)]);
    const plan = planearMachote(productos, [], ids);
    expect(plan.errores).toEqual([expect.stringMatching(/N2\): es un producto nuevo y le falta precio/)]);
    const a = plan.acciones[0];
    if (a.tipo !== 'nuevo') throw new Error('debía ser nuevo');
    const d = documentoNuevo('prod-1', a, '2026-12-04T10:00:00Z', 'Ana', 'BRILLO');
    expect(d).toMatchObject({ codigo: 'N1', material: 'oro-laminado', categoria: 'Anillos', colorOro: 'Dorado', precioEtiqueta: 250, descuento: 60, mostrarEnCatalogo: true, disponible: true, fotosIds: [] });
    expect((d.variantes as { color: string; talla: string; stock: number }[]).map(v => [v.color, v.talla, v.stock])).toEqual([['Roja', '6', 2], ['Roja', '7', 0]]);
  });

  it('producto que ya existe: precio, existencias y variantes nuevas; lo demás no se toca', () => {
    const existente = prod('P1', { codigo: 'ANI1', material: 'oro-laminado', categoria: 'Anillos', variantes: [{ id: 'a', color: 'Roja', talla: '6', stock: 1, fotoId: null }, { id: 'b', color: 'Blanca', talla: '6', stock: 5, fotoId: null }] });
    const { productos } = leerMachote([CAB, fila('ani1', 'Otro nombre', '', 'Acero Inoxidable', 'Aretes', '', 399, '', '', 'roja', '6', 3), fila('ANI1', '', '', '', '', '', '', '', '', 'Roja', '7', 2, 'ANI1-R7')]);
    const plan = planearMachote(productos, [existente], ids);
    expect(plan.errores).toEqual([]);
    const a = plan.acciones[0];
    if (a.tipo !== 'actualizar') throw new Error('debía actualizarse');
    expect(a.cambios).toEqual(['precio $100 → $399', 'Roja / 6: 1 → 3', 'variante nueva Roja / 7 (2)']);
    const c = cambiosDocumento(a, 'f', 'Ana', 'BRILLO');
    expect(Object.keys(c).sort()).toEqual(['disponible', 'precioEtiqueta', 'ultimaAccion', 'variantes']);
    expect((c.variantes as { id: string; stock: number; codigo?: string }[]).map(v => [v.id, v.stock, v.codigo ?? ''])).toEqual([['a', 3, ''], ['b', 5, ''], [expect.any(String), 2, 'ANI1-R7']]);
    // Subirlo otra vez con lo mismo ya no cambia nada.
    const despues = prod('P1', { ...existente, precioEtiqueta: 399, variantes: c.variantes });
    expect(planearMachote(productos, [despues], ids).acciones[0].tipo).toBe('igual');
  });

  it('variante "única" de antes: se quita si estaba en 0; si tenía piezas, se avisa', () => {
    const conCero = prod('P1', { codigo: 'C1', variantes: [{ id: 'u', color: '', talla: '', stock: 0, fotoId: null }] });
    const { productos } = leerMachote([CAB, fila('C1', '', '', '', '', '', '', '', '', 'Roja', '', 2)]);
    const a = planearMachote(productos, [conCero], ids).acciones[0];
    expect(a.tipo === 'actualizar' && a.variantes.map(v => v.color)).toEqual(['Roja']);
    const conPiezas = prod('P1', { codigo: 'C1', variantes: [{ id: 'u', color: '', talla: '', stock: 4, fotoId: null }] });
    const p = planearMachote(productos, [conPiezas], ids);
    expect(p.avisos[0]).toMatch(/tenía 4 pieza\(s\) sin variante/);
  });

  it('no deja usar un código de variante que ya es de otro producto', () => {
    const otro = prod('P2', { codigo: 'ZZZ', variantes: [{ id: 'z', color: '', talla: '', stock: 1, fotoId: null, codigo: 'COD-V' }] });
    const { productos } = leerMachote([CAB, fila('N1', 'Nuevo', '', 'Oro Laminado', 'Anillos', '', 100, '', '', 'Roja', '6', 1, 'cod-v')]);
    expect(planearMachote(productos, [otro], ids).errores[0]).toMatch(/ya es de otro producto/);
  });

  it('el Excel descargable se vuelve a leer igual (con listas y códigos como texto)', async () => {
    const bytes = xlsx(hojasMachote());
    writeFileSync(process.env.MACHOTE_SALIDA || '/dev/null', bytes);
    const hojas = await leerLibroXlsx(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
    expect(hojas.map(h => h.nombre)).toEqual(['Inventario', 'Instrucciones']);
    expect(esMachote(hojas[0].filas)).toBe(true);
    // Los ejemplos se rechazan (para que nadie los suba sin querer); cambiándoles el código se leen bien.
    expect(leerMachote(hojas[0].filas).errores).toHaveLength(4);
    expect(leerMachote(hojas[0].filas).errores[0]).toMatch(/Renglón 2: es un renglón de ejemplo/);
    const r = leerMachote(hojas[0].filas.map((f, i) => (i ? [String(f[0]).replace('EJEMPLO-', 'X'), ...f.slice(1)] : f)));
    expect(r.errores).toEqual([]);
    expect(r.productos.map(p => [p.codigo, p.variantes.length])).toEqual([['XCADENA', 1], ['XANILLO', 3]]);
    const texto = new TextDecoder().decode(bytes);
    expect(texto).toContain('<dataValidation type="list"');
    expect(texto).toContain('style="3"');
  });

  it('Nombre NOEM: se guarda en los productos nuevos y se actualiza en los que ya existen; vacío no cambia nada', () => {
    const r = leerMachote([
      CAB,
      filaNoem('AN AM CORAZON ZR', 'ANI9', 'Anillo Corazón', '', 'Oro Laminado', 'Anillos', '', 349, '', '', 'Roja', '6', 1),
      fila('ANI9', '', '', '', '', '', '', '', '', 'Roja', '7', 1),
      filaNoem('CAD DO MONO', 'CAD9', '', '', '', '', '', '', '', '', '', '', 2),
      fila('PUL9', '', '', '', '', '', '', '', '', '', '', 5)
    ]);
    expect(r.errores).toEqual([]);
    expect(r.productos.map(p => p.nombreNoem)).toEqual(['AN AM CORAZON ZR', 'CAD DO MONO', '']);
    const catalogo = [prod('cad', { codigo: 'CAD9', nombreNoem: 'CAD VIEJO', variantes: [{ id: 'a', stock: 2 }] }), prod('pul', { codigo: 'PUL9', nombreNoem: 'PUL ACTUAL', variantes: [{ id: 'b', stock: 5 }] })];
    const plan = planearMachote(r.productos, catalogo, ids);
    const [nuevo, cad, pul] = plan.acciones;
    expect(nuevo.tipo).toBe('nuevo');
    expect(documentoNuevo('x', nuevo as never, '2026-12-11', 'Admin', 'brillo').nombreNoem).toBe('AN AM CORAZON ZR');
    expect(cad.tipo === 'actualizar' && cad.cambios).toEqual(['NOEM "CAD VIEJO" → "CAD DO MONO"']);
    expect(cambiosDocumento(cad as never, '2026-12-11', 'Admin', 'brillo').nombreNoem).toBe('CAD DO MONO');
    expect(pul.tipo).toBe('igual'); // NOEM vacío: no se toca
  });

  it('un machote de antes, sin la columna Nombre NOEM, se sigue leyendo', () => {
    const viejo = CAB.filter(t => t !== 'Nombre NOEM');
    const r = leerMachote([viejo, ['ANI8', 'Anillo', '', 'Oro Laminado', 'Anillos', '', 100, '', '', '', '', 1, '']]);
    expect(r.errores).toEqual([]);
    expect(r.productos[0]).toMatchObject({ codigo: 'ANI8', nombre: 'Anillo', nombreNoem: '' });
  });

  it('el mismo producto no puede traer dos NOEM distintos', () => {
    const r = leerMachote([CAB, filaNoem('UNO', 'X9', 'Uno', '', 'Oro Laminado', 'Anillos', '', 100, '', '', 'A', '', 1), filaNoem('DOS', 'X9', '', '', '', '', '', '', '', '', 'B', '', 1)]);
    expect(r.errores.join(' ')).toMatch(/nombre NOEM/);
  });
});
