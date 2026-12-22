import { describe, expect, it } from 'vitest';
import { leerInventario, planear, ajustarPlan, type AccionAnillo } from './aronium';
import { decodificarWindows1252, textoDeArchivo } from './codificacion';
import { COLUMNAS_MACHOTE, leerMachote, planearMachote } from './machote';
import { normalizarProducto } from '../pagina/producto';

const CAB = 'Name,ProductGroup,SKU,Barcode,MeasurementUnit,Markup,Price,Tax,IsTaxInclusivePrice,IsPriceChangeAllowed,IsUsingDefaultQuantity,IsService,IsEnabled,Description,Quantity,Supplier,ReorderPoint,PreferredQuantity,LowStockWarning,WarningQuantity,';
const renglon = (nombre: string, sku: string, precio: number, cantidad: number, grupo = '60/ANILLO') => `${nombre},${grupo},${sku},${sku},PZ,0,${precio},16,1,0,1,0,1,,${cantidad},,,,,,`;
const filasDe = (csv: string) => { const r = leerInventario(csv); if ('error' in r) throw new Error(r.error); return r.filas; };
let n = 0;
const ids = () => `vn${++n}`;

/** Bytes de un texto en Windows-1252 (solo Latin-1 en esta prueba). */
const enWindows1252 = (t: string) => Uint8Array.from([...t].map(c => c.charCodeAt(0)));

describe('archivo en Windows-1252', () => {
  it('detecta la codificación: acentos y Ñ salen bien', () => {
    const csv = `${CAB}\n${renglon('AN PEQUEÑA CORAZÓN #7', 'ANIR2611180001#7XP', 349, 2)}\n`;
    const bytes = enWindows1252(csv);
    // Leído como UTF-8 saldría con signos raros; se detecta como Windows-1252.
    expect(textoDeArchivo(bytes).codificacion).toBe('windows-1252');
    const filas = filasDe(textoDeArchivo(bytes).texto);
    expect(filas[0].nombre).toBe('AN PEQUEÑA CORAZÓN #7');
    // UTF-8 (con o sin BOM) se lee igual.
    const utf8 = new TextEncoder().encode('\uFEFF' + csv);
    expect(textoDeArchivo(utf8)).toMatchObject({ codificacion: 'utf-8' });
    expect(filasDe(textoDeArchivo(utf8).texto)[0].nombre).toBe('AN PEQUEÑA CORAZÓN #7');
    expect(decodificarWindows1252(Uint8Array.from([0x80, 0x93, 0xd1]))).toBe('€“Ñ');
  });
});

describe('Aronium: anillos con la talla en el código', () => {
  const csv = [
    CAB,
    renglon('AN BL PROMESA CLARA 1Z 7.2MM #7', 'ANIR2611180001#7XP', 349, 2),
    renglon('AN BL PROMESA CLARA 1Z 7.2MM #8', 'ANIR2611180001#8XP', 349, 1),
    renglon('AN BL PROMESA CLARA 1Z 7.2MM #9', 'ANIR2611180001#9XP', 349, 0),
    renglon('AN AM SOLITARIO #6', 'ANIX001325333#6XP', 299, 3),
    renglon('AN AM SOLITARIO #7', 'ANIX001325333#7XP', 319, 1),
    renglon('AN AM SOLITARIO #8', 'ANIX001325333#8XP', 299, 2),
    renglon('HU OLA', 'HUGX000988119XP', 170, 4, '60/HUGGIE')
  ].join('\n');

  it('junta las tallas en UN producto por base, con nombre sin talla', () => {
    const plan = planear(filasDe(csv), [], ids);
    expect(plan.acciones.map(a => a.tipo)).toEqual(['anillo', 'anillo', 'nuevo']);
    const a = plan.acciones[0] as AccionAnillo;
    expect(a).toMatchObject({ base: 'ANIR2611180001XP', nombre: 'AN BL PROMESA CLARA 1Z 7.2MM', producto: null, precios: [349] });
    expect(a.variantes.map(v => [v.talla, v.stock, v.codigo])).toEqual([['7', 2, 'ANIR2611180001#7XP'], ['8', 1, 'ANIR2611180001#8XP'], ['9', 0, 'ANIR2611180001#9XP']]);
    // Precios distintos entre tallas: se avisa (Admin elige).
    expect((plan.acciones[1] as AccionAnillo).precios).toEqual([299, 319]);
    // Ninguna talla sale como "código parecido" ni como repetida.
    expect(plan.acciones.some(x => x.tipo === 'parecido')).toBe(false);
    expect(plan.repetidos).toEqual([]);
  });

  it('anillo que ya existe: se actualiza talla por talla', () => {
    const existente = normalizarProducto('a1', {
      nombre: 'Anillo Promesa', codigo: 'ANIR2611180001XP', precioEtiqueta: 349,
      variantes: [{ id: 'v7', talla: '7', stock: 5 }, { id: 'v8', talla: '8', stock: 1, codigo: 'ANIR2611180001#8XP' }]
    });
    const plan = planear(filasDe(csv).slice(0, 3), [existente], ids);
    const a = plan.acciones[0] as AccionAnillo;
    expect(a.producto?.id).toBe('a1');
    expect(a.variantes.map(v => [v.id, v.talla, v.stock, v.codigo])).toEqual([
      ['v7', '7', 2, 'ANIR2611180001#7XP'], ['v8', '8', 1, 'ANIR2611180001#8XP'], [expect.any(String), '9', 0, 'ANIR2611180001#9XP']
    ]);
    expect(a.cambios).toEqual(['talla 7: 5 → 2', 'talla 7: código ANIR2611180001#7XP', 'talla nueva 9 (0)']);
    // Lo que BRILLO movió después de la hora del archivo se descuenta por talla.
    const ajustado = ajustarPlan(plan, new Map([['a1__v7', -1]])).acciones[0] as AccionAnillo;
    expect(ajustado.variantes[0].stock).toBe(1);
    expect(ajustado.variantes[2].id).toBe(a.variantes[2].id);
  });

  it('anillo separado en BRILLO (un producto por talla): no se carga, se pide juntarlo', () => {
    const p7 = normalizarProducto('p7', { nombre: 'x', codigo: 'ANIR2611180001#7XP', variantes: [{ id: 'v', stock: 1 }] });
    const p8 = normalizarProducto('p8', { nombre: 'y', codigo: 'ANIR2611180001#8XP', variantes: [{ id: 'v', stock: 1 }] });
    expect(planear(filasDe(csv).slice(0, 3), [p7, p8], ids).acciones.map(a => a.tipo)).toEqual(['separado']);
  });

  it('un solo producto de una talla: se vuelve el anillo y recibe las demás', () => {
    const p7 = normalizarProducto('p7', { nombre: 'x', codigo: 'ANIR2611180001#7XP', precioEtiqueta: 349, variantes: [{ id: 'v', stock: 9 }] });
    const a = planear(filasDe(csv).slice(0, 2), [p7], ids).acciones[0] as AccionAnillo;
    expect(a.variantes.map(v => [v.id, v.talla, v.stock])).toEqual([['v', '7', 2], [expect.any(String), '8', 1]]);
  });
});

describe('machote: anillos con talla en el código del producto', () => {
  const CABM = COLUMNAS_MACHOTE.map(c => c.titulo);
  const f = (codigo: string, nombre: string, precio: number | string, existencia: number) => {
    const r: (string | number)[] = Array(CABM.length).fill('');
    r[0] = codigo; r[1] = nombre; r[4] = nombre ? 'Oro Laminado' : ''; r[5] = nombre ? 'Anillos' : ''; r[7] = precio; r[12] = existencia;
    return r;
  };
  it('se juntan por base; precios distintos piden elegir', () => {
    const r = leerMachote([CABM, f('ANIX001325333#6XP', 'Anillo Solitario #6', 299, 3), f('ANIX001325333#7XP', '', 319, 1), f('ANIX001325333#8XP', '', '', 2)]);
    expect(r.errores).toEqual([]);
    expect(r.productos).toHaveLength(1);
    const p = r.productos[0];
    expect(p).toMatchObject({ codigo: 'ANIX001325333XP', nombre: 'Anillo Solitario', precios: [299, 319] });
    expect(p.variantes.map(v => [v.talla, v.existencia, v.codigo])).toEqual([['6', 3, 'ANIX001325333#6XP'], ['7', 1, 'ANIX001325333#7XP'], ['8', 2, 'ANIX001325333#8XP']]);
    expect(planearMachote(r.productos, [], ids).errores[0]).toMatch(/precios distintos/);
    const plan = planearMachote([{ ...p, precio: 299, precioElegido: true }], [], ids);
    expect(plan.errores).toEqual([]);
    expect(plan.acciones[0].tipo).toBe('nuevo');
  });
  it('anillo que ya existe: actualiza la existencia de cada talla', () => {
    const existente = normalizarProducto('a1', { nombre: 'x', codigo: 'ANIX001325333XP', precioEtiqueta: 299, descuento: 60, variantes: [{ id: 'v6', talla: '6', stock: 0 }] });
    const r = leerMachote([CABM, f('ANIX001325333#6XP', 'Anillo', 299, 3), f('ANIX001325333#7XP', '', '', 1)]);
    const plan = planearMachote(r.productos, [existente], ids);
    expect(plan.errores).toEqual([]);
    const a = plan.acciones[0];
    if (a.tipo !== 'actualizar') throw new Error(a.tipo);
    expect(a.variantes.map(v => [v.id, v.talla, v.stock, v.codigo])).toEqual([['v6', '6', 3, 'ANIX001325333#6XP'], [expect.any(String), '7', 1, 'ANIX001325333#7XP']]);
  });
});
