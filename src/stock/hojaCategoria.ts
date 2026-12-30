// "Hoja por categoría (Excel)" de Inventario (solo Administración): una hoja
// para imprimir y llenar a mano al contar. Solo lee el catálogo; no escribe
// nada en Firebase. Un renglón por producto (no por talla) y, debajo, uno
// para observaciones.
//
// Columnas: Código de barras · Nombre · Cantidad (existencia del sistema, la
// suma de sus variantes) · "¿Dónde está?" (V1…V10, MM, Caja) · "Variante"
// (una por talla de la categoría, mínimo 5). Los cuadritos van vacíos; los de
// tallas que ese producto no tiene, en gris.
import type { Celda, EstiloCelda, Hoja } from '../exportar/xlsx';
import { CATEGORIAS } from '../pagina/opciones';

/** Lugares de "¿Dónde está?": vitrinas 1 a 10, Mueble Morado y Caja. */
export const LUGARES = ['V1', 'V2', 'V3', 'V4', 'V5', 'V6', 'V7', 'V8', 'V9', 'V10', 'MM', 'Caja'];
export const MINIMO_VARIANTES = 5;
export const TODAS = 'Todas';
const ALTO_PRODUCTO = 22;
const ALTO_OBSERVACIONES = 28;

export interface ProductoHoja { nombre: string; codigo: string; categoria: string; servicio?: boolean; variantes: { talla: string; stock: number }[] }

const sinAcentos = (t: string) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
/** La talla que cuenta como talla (no vacía ni "Única"). */
const talla = (t: string) => { const x = String(t ?? '').trim(); return x && !/^unica$/.test(sinAcentos(x)) ? x : ''; };
const comoNumero = (t: string) => (/^\d+([.,]\d+)?$/.test(t) ? Number(t.replace(',', '.')) : null);

/** Tallas o medidas de los productos, ordenadas: primero los números (en orden numérico), luego el resto. */
export function tallasDe(productos: ProductoHoja[]): string[] {
  const set = new Set(productos.flatMap(p => p.variantes.map(v => talla(v.talla)).filter(Boolean)));
  return [...set].sort((a, b) => {
    const na = comoNumero(a), nb = comoNumero(b);
    if (na !== null && nb !== null) return na - nb;
    if (na !== null) return -1;
    if (nb !== null) return 1;
    return a.localeCompare(b, 'es', { numeric: true, sensitivity: 'base' });
  });
}

/** Existencia del sistema: la suma de todas sus variantes. */
export const cantidadDe = (p: ProductoHoja) => p.variantes.reduce((s, v) => s + (Number(v.stock) || 0), 0);

/** Productos activos de la categoría (sin servicios), en orden alfabético por nombre. */
export function productosDe(productos: ProductoHoja[], categoria: string): ProductoHoja[] {
  const c = sinAcentos(categoria);
  return productos
    .filter(p => !p.servicio && sinAcentos(p.categoria) === c)
    .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es', { numeric: true, sensitivity: 'base' }));
}

/** "A", "B", …, "AA" (0 = A). */
function letra(i: number): string {
  let s = '';
  for (i++; i > 0; i = Math.floor((i - 1) / 26)) s = String.fromCharCode(65 + ((i - 1) % 26)) + s;
  return s;
}
const con = (estilo: EstiloCelda, valor?: string | number): Celda => (valor === undefined ? { estilo } : { valor, estilo });

/** Hoja de una categoría. `fecha`: AAAA-MM-DD (la del título). */
export function hojaCategoria(categoria: string, todos: ProductoHoja[], fecha: string): Hoja {
  const lista = productosDe(todos, categoria);
  const tallas = tallasDe(lista);
  const variantes = [...tallas, ...Array.from({ length: Math.max(0, MINIMO_VARIANTES - tallas.length) }, () => '')];
  const nLugar = LUGARES.length;
  const total = 3 + nLugar + variantes.length;
  const ultima = letra(total - 1);
  const iLugar = 3, iVariante = 3 + nLugar;

  // Fila 1: título. Filas 2 y 3: encabezado (arriba los títulos combinados, abajo cada columna).
  const titulo: Celda[] = [con('tituloHoja', `Hoja de conteo — ${categoria} — ${fecha}`)];
  const arriba: Celda[] = [con('encabezado', 'Código de barras'), con('encabezado', 'Nombre'), con('encabezado', 'Cantidad'),
    con('encabezado', '¿Dónde está?'), ...Array.from({ length: nLugar - 1 }, () => con('encabezado')),
    con('encabezado', 'Variante'), ...Array.from({ length: variantes.length - 1 }, () => con('encabezado'))];
  const abajo: Celda[] = [con('encabezado'), con('encabezado'), con('encabezado'), ...LUGARES.map(l => con('encabezado', l)), ...variantes.map(t => con('encabezado', t || undefined))];

  const filas: Celda[][] = [titulo, arriba, abajo];
  const altos: (number | undefined)[] = [24, 20, ALTO_PRODUCTO];
  const combinadas = [`A1:${ultima}1`, 'A2:A3', 'B2:B3', 'C2:C3', `${letra(iLugar)}2:${letra(iVariante - 1)}2`, `${letra(iVariante)}2:${ultima}2`];

  for (const p of lista) {
    const suyas = new Set(p.variantes.map(v => talla(v.talla)).filter(Boolean));
    filas.push([
      con('bordeTexto', p.codigo || ''), con('bordeNombre', p.nombre), con('bordeCentro', cantidadDe(p)),
      ...LUGARES.map(() => con('borde')),
      // Talla que este producto no tiene: gris. Cuadritos sin título (para completar 5): en blanco.
      ...variantes.map(t => con(t && !suyas.has(t) ? 'gris' : 'borde'))
    ]);
    altos.push(ALTO_PRODUCTO);
    // Observaciones: "Obs.:" chico en la columna del código y una línea de Nombre a la última columna.
    const r = filas.length + 1;
    filas.push([con('etiquetaChica', 'Obs.:'), ...Array.from({ length: total - 1 }, () => con('lineaAbajo'))]);
    altos.push(ALTO_OBSERVACIONES);
    combinadas.push(`B${r}:${ultima}${r}`);
  }

  return {
    nombre: categoria,
    sinEncabezado: true,
    columnas: [{ titulo: '', ancho: 16, texto: true }, { titulo: '', ancho: 42 }, { titulo: '', ancho: 9 },
      ...LUGARES.map(() => ({ titulo: '', ancho: 6 })), ...variantes.map(() => ({ titulo: '', ancho: 6 }))],
    filas, altos, combinadas,
    impresion: { horizontal: true, unaPaginaDeAncho: true, repetirFilas: [2, 3] }
  };
}

/** Categorías con productos: las de la lista oficial en su orden y luego las demás. */
export function categoriasConProductos(productos: ProductoHoja[]): string[] {
  const propias = new Map<string, string>();
  for (const p of productos) if (!p.servicio && p.categoria.trim()) propias.set(sinAcentos(p.categoria), p.categoria.trim());
  const oficiales = CATEGORIAS.filter(c => propias.has(sinAcentos(c)));
  const otras = [...propias.entries()].filter(([k]) => !CATEGORIAS.some(c => sinAcentos(c) === k)).map(([, v]) => v).sort((a, b) => a.localeCompare(b, 'es'));
  return [...oficiales, ...otras];
}

/** Libro: una categoría, o "Todas" (una hoja por categoría con productos). */
export function libroHoja(categoria: string, productos: ProductoHoja[], fecha: string): Hoja[] {
  if (categoria !== TODAS) return [hojaCategoria(categoria, productos, fecha)];
  const cats = categoriasConProductos(productos);
  return cats.length ? cats.map(c => hojaCategoria(c, productos, fecha)) : [hojaCategoria(TODAS, [], fecha)];
}

/** "Hoja Anillos 2026-12-30.xlsx" */
export const nombreArchivoHoja = (categoria: string, fecha: string) => `Hoja ${categoria} ${fecha}.xlsx`;
