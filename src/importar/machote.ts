// Machote de carga masiva CON VARIANTES (Inventario → Carga masiva).
//
// Un renglón por variante: los renglones con el mismo "Código del producto"
// son un solo producto. Todo puro para poder probarlo; la escritura está en
// importar/aplicar.ts (aplicarMachote).
//
// Reglas:
// - Producto nuevo (su código no existe en BRILLO): se da de alta con todos
//   sus datos y sus variantes. Nombre, material, categoría y precio son
//   obligatorios. Sin descuento se usa el sugerido del material/categoría.
// - Producto que ya existe: solo se actualizan precio, descuento, el nombre
//   NOEM (si se escribe) y la existencia de cada variante, y se agregan las
//   variantes nuevas. Nombre,
//   fotos, material, categoría y "mostrar en catálogo" no se tocan (se
//   cambian en Editar). Las variantes que no vienen en el archivo se quedan
//   como están.
// - Una variante se reconoce por su código propio o, si no tiene, por su
//   color/piedra + talla.
// - Si hay cualquier error en el archivo no se importa nada: se dice qué
//   renglón corregir.
// - Anillos con la talla en el código ("ANIX001258088#8XP" en "Código del
//   producto"): se juntan por su base en un producto con una variante por
//   talla (talla y código de la variante salen del código). Si sus tallas
//   traen precios distintos, Admin elige uno antes de guardar.
import type { Celda, Hoja } from '../exportar/xlsx';
import type { ValorLeido } from '../exportar/leerXlsx';
import { CATEGORIAS, COLORES_ORO, MATERIALES, descuentoSugerido } from '../pagina/opciones';
import type { Material, Producto, VarianteProducto } from '../pagina/producto';
import { quitarPrefijoAim } from '../pagina/codigoProducto';
import { leerCodigoTalla, mismaTalla, nombreSinTalla, productosDelAnillo, variantesConTalla } from '../pagina/codigoTalla';

/** Columnas del machote, en orden. `*` = obligatoria. */
export const COLUMNAS_MACHOTE = [
  { clave: 'codigo', titulo: 'Código del producto *', ancho: 20, texto: true },
  { clave: 'nombre', titulo: 'Nombre *', ancho: 30 },
  // Opcional: los machotes de antes (sin esta columna) se siguen leyendo igual.
  { clave: 'nombreNoem', titulo: 'Nombre NOEM', ancho: 24 },
  { clave: 'descripcion', titulo: 'Descripción', ancho: 30 },
  { clave: 'material', titulo: 'Material *', ancho: 18 },
  { clave: 'categoria', titulo: 'Categoría *', ancho: 16 },
  { clave: 'colorOro', titulo: 'Color de oro', ancho: 14 },
  { clave: 'precio', titulo: 'Precio etiqueta *', ancho: 15 },
  { clave: 'descuento', titulo: 'Descuento %', ancho: 13 },
  { clave: 'mostrar', titulo: 'Mostrar en catálogo', ancho: 18 },
  { clave: 'color', titulo: 'Color / piedra', ancho: 18 },
  { clave: 'talla', titulo: 'Talla', ancho: 10, texto: true },
  { clave: 'existencia', titulo: 'Existencia *', ancho: 12 },
  { clave: 'codigoVariante', titulo: 'Código de la variante', ancho: 22, texto: true }
] as const;

type Clave = (typeof COLUMNAS_MACHOTE)[number]['clave'];

export interface VarianteMachote { renglon: number; color: string; talla: string; existencia: number; codigo: string }

export interface ProductoMachote {
  codigo: string;
  nombre: string;
  /** Nombre interno NOEM (no lo ven las clientas). */
  nombreNoem: string;
  descripcion: string;
  material: Material | '';
  categoria: string;
  colorOro: string;
  precio: number | null;
  descuento: number | null;
  mostrar: boolean | null;
  variantes: VarianteMachote[];
  /** Primer renglón del producto (para los avisos). */
  renglon: number;
  /** Anillo con tallas en el código cuyos renglones traen precios distintos: Admin elige (se pone en `precio`). */
  precios?: number[];
  /** Admin ya eligió el precio (de `precios`). */
  precioElegido?: boolean;
}

const sinAcentos = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '');
const norm = (s: string) => sinAcentos(s).toLowerCase().replace(/[*\s]+/g, ' ').trim();
const clave = (s: string) => norm(s).toUpperCase();
const txt = (v: ValorLeido | string | undefined) => (v === null || v === undefined ? '' : String(v).trim());

// ------------------------------------------------------------ machote para descargar

const EJEMPLOS: Celda[][] = [
  ['EJEMPLO-CADENA', 'Cadena Monolitos', 'CAD DO MONOLITOS 45', '45 cm de largo, 0.2 de ancho', 'Oro Laminado', 'Cadenas', 'Dorado', 259, 60, 'Sí', '', '', 3, ''],
  ['EJEMPLO-ANILLO', 'Anillo Corazón', 'AN AM CORAZON ZR', 'Con zirconia', 'Oro Laminado', 'Anillos', 'Amarillo', 349, 60, 'Sí', 'Zirconia roja', '6', 2, 'EJEMPLO-ANILLO-R6'],
  ['EJEMPLO-ANILLO', '', '', '', '', '', '', '', '', '', 'Zirconia roja', '7', 1, 'EJEMPLO-ANILLO-R7'],
  ['EJEMPLO-ANILLO', '', '', '', '', '', '', '', '', '', 'Zirconia blanca', '7', 4, 'EJEMPLO-ANILLO-B7']
];

const INSTRUCCIONES: string[] = [
  'CÓMO LLENAR EL MACHOTE DE INVENTARIO',
  '',
  '1. Llena la hoja "Inventario". Un renglón por cada VARIANTE (cada combinación de color/piedra y talla).',
  '2. Si el producto tiene varias variantes, repite el mismo "Código del producto" en cada renglón.',
  '   Los datos del producto (nombre, material, categoría, precio…) basta con ponerlos en el primer renglón.',
  '3. Si el producto no tiene variantes, usa un solo renglón y deja vacíos "Color / piedra" y "Talla".',
  '4. Borra los renglones de ejemplo (código EJEMPLO-…) antes de subirlo: BRILLO no deja subir el archivo si siguen ahí.',
  '',
  'COLUMNAS (* = obligatoria)',
  '• Código del producto *: el de la etiqueta. Es lo que identifica al producto; no lo repitas para productos distintos.',
  '• Nombre *: el nombre que ven las clientas.',
  '• Nombre NOEM: el nombre interno (no lo ven las clientas), por ejemplo AN AM CORAZON ZR. En un producto que ya existe, si lo escribes se actualiza; vacío = no se cambia.',
  '• Descripción: medidas, piedras, etc. (opcional).',
  `• Material *: ${MATERIALES.map(m => m.label).join(', ')}.`,
  `• Categoría *: ${CATEGORIAS.join(', ')}.`,
  `• Color de oro: ${COLORES_ORO.join(', ')} (opcional).`,
  '• Precio etiqueta *: precio al público, sin signo de pesos (por ejemplo 259).',
  '• Descuento %: descuento de mayoreo (por ejemplo 60). Vacío = el sugerido (oro laminado 60, acero 40…).',
  '• Mostrar en catálogo: Sí = sale en el catálogo de la página; No o vacío = solo tienda.',
  '• Color / piedra y Talla: lo que distingue a cada variante.',
  '• Existencia *: cuántas piezas hay de esa variante (número entero, 0 o más).',
  '• Código de la variante: si la variante tiene su propia etiqueta (opcional). Al escanearlo se agrega esa variante directo.',
  '',
  'AL SUBIRLO (BRILLO → Inventario → Carga masiva)',
  '• Producto NUEVO: se da de alta con todos sus datos y variantes.',
  '• Producto que YA EXISTE (mismo código): solo se actualizan precio, descuento, nombre NOEM (si lo escribes) y existencias, y se agregan las variantes nuevas.',
  '  Nombre, fotos, material, categoría y "mostrar en catálogo" no se tocan: eso se cambia en Editar.',
  '• Antes de guardar, BRILLO enseña qué va a hacer. Si hay un error, dice qué renglón corregir y no guarda nada.',
  '• Se puede volver a subir el mismo archivo: no se duplica nada.',
  '• Se puede subir este Excel tal cual o guardado como CSV.'
];

/** Las dos hojas del machote: "Inventario" (para llenar, con ejemplos) e "Instrucciones". */
export function hojasMachote(): Hoja[] {
  const indice = (c: Clave) => COLUMNAS_MACHOTE.findIndex(x => x.clave === c);
  return [
    {
      nombre: 'Inventario',
      columnas: COLUMNAS_MACHOTE.map(c => ({ titulo: c.titulo, ancho: c.ancho, ...('texto' in c ? { texto: true } : {}) })),
      filas: EJEMPLOS,
      listas: [
        { columna: indice('material'), valores: MATERIALES.map(m => m.label) },
        { columna: indice('categoria'), valores: CATEGORIAS },
        { columna: indice('colorOro'), valores: COLORES_ORO },
        { columna: indice('mostrar'), valores: ['Sí', 'No'] }
      ]
    },
    { nombre: 'Instrucciones', columnas: [{ titulo: '', ancho: 120 }], filas: INSTRUCCIONES.map(t => [t]), sinEncabezado: true }
  ];
}

// ------------------------------------------------------------ leer

/** ¿Estos renglones son del machote? (tiene la columna "Código del producto"). */
export function esMachote(filas: (ValorLeido | string)[][]): boolean {
  return indiceEncabezado(filas) >= 0;
}

function indiceEncabezado(filas: (ValorLeido | string)[][]): number {
  return filas.slice(0, 10).findIndex(f => f.some(c => norm(txt(c)) === 'codigo del producto'));
}

const leerMaterial = (v: string): Material | '' | null => {
  if (!v) return '';
  const m = MATERIALES.find(x => clave(x.label) === clave(v) || clave(x.key.replace(/-/g, ' ')) === clave(v.replace(/-/g, ' ')));
  return m ? m.key : null;
};
const deLista = (v: string, lista: readonly string[]): string | null => (!v ? '' : lista.find(x => clave(x) === clave(v)) ?? null);
const leerNumero = (v: string): number | null => {
  if (!v) return null;
  const n = Number(v.replace(/[$,\s%]/g, ''));
  return Number.isFinite(n) ? n : NaN;
};
const leerSiNo = (v: string): boolean | null | undefined => {
  if (!v) return null;
  const k = clave(v);
  if (['SI', 'S', 'X', 'TRUE', '1', 'VERDADERO'].includes(k)) return true;
  if (['NO', 'N', 'FALSE', '0', 'FALSO'].includes(k)) return false;
  return undefined;
};

/**
 * Lee los renglones del machote (de Excel o CSV) y los junta por producto.
 * Si hay errores, `errores` dice qué renglón corregir (renglón = el de Excel).
 */
export function leerMachote(filas: (ValorLeido | string)[][]): { productos: ProductoMachote[]; errores: string[] } {
  const errores: string[] = [];
  const i0 = indiceEncabezado(filas);
  if (i0 < 0) return { productos: [], errores: ['Este archivo no es el machote: falta la columna "Código del producto".'] };
  const cab = filas[i0].map(c => norm(txt(c)));
  const col = new Map<Clave, number>();
  for (const c of COLUMNAS_MACHOTE) {
    const i = cab.indexOf(norm(c.titulo));
    if (i >= 0) col.set(c.clave, i);
  }
  const faltan = COLUMNAS_MACHOTE.filter(c => c.titulo.includes('*') && !col.has(c.clave)).map(c => `"${c.titulo.replace(' *', '')}"`);
  if (faltan.length) return { productos: [], errores: [`Faltan columnas en el machote: ${faltan.join(', ')}. Descarga el machote otra vez.`] };

  const porCodigo = new Map<string, ProductoMachote>();
  const orden: ProductoMachote[] = [];
  const codigosVariante = new Map<string, number>();
  filas.slice(i0 + 1).forEach((f, k) => {
    const renglon = i0 + k + 2; // como lo numera Excel
    const dato = (c: Clave) => { const i = col.get(c); return i === undefined ? '' : txt(f[i]); };
    if (COLUMNAS_MACHOTE.every(c => !dato(c.clave))) return; // renglón vacío
    const r = `Renglón ${renglon}`;
    const codigoLeido = quitarPrefijoAim(dato('codigo'));
    if (!codigoLeido) { errores.push(`${r}: falta el código del producto.`); return; }
    // Anillo con la talla en el código: el producto es la base y la talla es la variante.
    const ct = leerCodigoTalla(codigoLeido);
    const codigo = ct ? ct.base : codigoLeido;
    if (ct && dato('talla') && !mismaTalla(dato('talla'), ct.talla)) errores.push(`${r}: el código ${ct.codigo} es de talla ${ct.talla}, pero la columna Talla dice ${dato('talla')}.`);
    if (/^EJEMPLO/i.test(codigo)) { errores.push(`${r}: es un renglón de ejemplo. Bórralo antes de subir el archivo.`); return; }
    if (/^\d+(\.\d+)?E[+-]?\d+$/i.test(codigo)) { errores.push(`${r}: el código "${codigo}" lo dañó Excel. Escríbelo otra vez como texto.`); return; }

    const material = leerMaterial(dato('material'));
    if (material === null) errores.push(`${r}: el material "${dato('material')}" no existe. Usa: ${MATERIALES.map(m => m.label).join(', ')}.`);
    const categoria = deLista(dato('categoria'), CATEGORIAS);
    if (categoria === null) errores.push(`${r}: la categoría "${dato('categoria')}" no existe. Elige una de la lista.`);
    const colorOro = deLista(dato('colorOro'), COLORES_ORO);
    if (colorOro === null) errores.push(`${r}: el color de oro "${dato('colorOro')}" no existe. Usa: ${COLORES_ORO.join(', ')}.`);
    const precio = leerNumero(dato('precio'));
    if (precio !== null && !(precio > 0)) errores.push(`${r}: el precio "${dato('precio')}" no es válido.`);
    const descuento = leerNumero(dato('descuento'));
    if (descuento !== null && !(descuento >= 0 && descuento <= 100)) errores.push(`${r}: el descuento "${dato('descuento')}" debe ser de 0 a 100.`);
    const mostrar = leerSiNo(dato('mostrar'));
    if (mostrar === undefined) errores.push(`${r}: en "Mostrar en catálogo" escribe Sí o No.`);
    const existencia = leerNumero(dato('existencia'));
    if (existencia === null) errores.push(`${r}: falta la existencia.`);
    else if (!(Number.isInteger(existencia) && existencia >= 0)) errores.push(`${r}: la existencia "${dato('existencia')}" debe ser un número entero, 0 o más.`);

    const variante: VarianteMachote = {
      renglon, color: dato('color'), talla: dato('talla') || ct?.talla || '', existencia: existencia && existencia > 0 ? existencia : 0,
      codigo: quitarPrefijoAim(dato('codigoVariante')) || ct?.codigo || ''
    };
    if (variante.codigo) {
      const antes = codigosVariante.get(clave(variante.codigo));
      if (antes) errores.push(`${r}: el código de variante "${variante.codigo}" ya está en el renglón ${antes}.`);
      else codigosVariante.set(clave(variante.codigo), renglon);
    }

    const sinTalla = (n: string) => (ct && n ? nombreSinTalla([n], [ct.talla]) : n);
    const datos = {
      nombre: sinTalla(dato('nombre')), nombreNoem: sinTalla(dato('nombreNoem')), descripcion: dato('descripcion'), material: material ?? '', categoria: categoria ?? '', colorOro: colorOro ?? '',
      precio: precio !== null && precio > 0 ? precio : null, descuento: descuento !== null && descuento >= 0 && descuento <= 100 ? descuento : null, mostrar: mostrar ?? null
    };
    const ya = porCodigo.get(clave(codigo));
    if (!ya) {
      const p: ProductoMachote = { codigo, ...datos, variantes: [variante], renglon };
      porCodigo.set(clave(codigo), p);
      orden.push(p);
      return;
    }
    // Más renglones del mismo producto: sus datos pueden ir vacíos, pero no distintos.
    const distintos: string[] = [];
    const mismo = (k: 'nombre' | 'nombreNoem' | 'descripcion' | 'material' | 'categoria' | 'colorOro' | 'precio' | 'descuento' | 'mostrar', titulo: string) => {
      const v = datos[k];
      if (v === '' || v === null) return;
      if (ya[k] === '' || ya[k] === null) { (ya as unknown as Record<string, unknown>)[k] = v; return; }
      // Tallas del mismo anillo con otro precio: se avisa y Admin elige (no es error).
      if (ct && k === 'precio' && typeof v === 'number' && v !== ya.precio) {
        ya.precios = [...new Set([...(ya.precios ?? [ya.precio as number]), v])].sort((a, b) => a - b);
        return;
      }
      if (typeof v === 'string' ? clave(v) !== clave(String(ya[k])) : v !== ya[k]) distintos.push(titulo);
    };
    mismo('nombre', 'nombre'); mismo('nombreNoem', 'nombre NOEM'); mismo('descripcion', 'descripción'); mismo('material', 'material'); mismo('categoria', 'categoría');
    mismo('colorOro', 'color de oro'); mismo('precio', 'precio'); mismo('descuento', 'descuento'); mismo('mostrar', 'mostrar en catálogo');
    if (distintos.length) errores.push(`${r}: el producto ${codigo} tiene otro ${distintos.join(', ')} que en el renglón ${ya.renglon}. Debe ser igual (o déjalo vacío).`);
    const repetida = ya.variantes.find(v => clave(v.color) === clave(variante.color) && (clave(v.talla) === clave(variante.talla) || mismaTalla(v.talla, variante.talla)));
    if (repetida) errores.push(`${r}: la variante ${etiquetaVariante(variante)} del producto ${codigo} ya está en el renglón ${repetida.renglon}.`);
    ya.variantes.push(variante);
  });
  if (!orden.length && !errores.length) errores.push('El machote no tiene productos: llena la hoja "Inventario".');
  return { productos: orden, errores };
}

export const etiquetaVariante = (v: { color: string; talla: string }) => [v.color, v.talla].filter(Boolean).join(' / ') || 'única';

// ------------------------------------------------------------ revisar contra BRILLO

export type AccionMachote =
  | { tipo: 'nuevo'; p: ProductoMachote; variantes: VarianteProducto[] }
  | { tipo: 'actualizar'; p: ProductoMachote; producto: Producto; variantes: VarianteProducto[]; cambios: string[] }
  | { tipo: 'igual'; p: ProductoMachote; producto: Producto };

export interface PlanMachote { acciones: AccionMachote[]; errores: string[]; avisos: string[] }

const r2 = (n: number) => Math.round(n * 100) / 100;

/** Qué se hará con cada producto del machote. `nuevoId` da ids de variante (se cambia en las pruebas). */
export function planearMachote(productos: ProductoMachote[], catalogo: Producto[], nuevoId: () => string): PlanMachote {
  const errores: string[] = [];
  const avisos: string[] = [];
  const porCodigo = new Map<string, Producto[]>();
  const agregar = (c: string, p: Producto) => { if (!c.trim()) return; const k = clave(c); porCodigo.set(k, [...(porCodigo.get(k) ?? []).filter(x => x.id !== p.id), p]); };
  for (const p of catalogo) { agregar(p.codigo, p); (p.codigosExtra ?? []).forEach(c => agregar(c, p)); }
  // Códigos de variante que ya usa otro producto.
  const varianteDe = new Map<string, Producto>();
  for (const p of catalogo) for (const v of p.variantes) if (v.codigo?.trim()) varianteDe.set(clave(v.codigo), p);

  const acciones: AccionMachote[] = [];
  for (const p of productos) {
    const r = `Renglón ${p.renglon} (${p.codigo})`;
    let encontrados = porCodigo.get(clave(p.codigo)) ?? [];
    // Anillo con tallas en el código: también el que ya tiene esas tallas (o está separado por talla).
    if (p.variantes.some(v => leerCodigoTalla(v.codigo))) {
      const del = productosDelAnillo(catalogo, clave(p.codigo));
      if (del.length > 1) { errores.push(`${r}: este anillo está separado en BRILLO en ${del.length} productos (${del.map(x => x.codigo).join(', ')}). Júntalos en Inventario → Juntar tallas y vuelve a subir el archivo.`); continue; }
      if (!encontrados.length && del.length) encontrados = del;
    }
    if (p.precios && p.precios.length > 1 && !p.precioElegido) { errores.push(`${r}: sus tallas traen precios distintos (${p.precios.map(x => `$${x}`).join(', ')}); elige uno.`); continue; }
    if (encontrados.length > 1) { errores.push(`${r}: en BRILLO hay ${encontrados.length} productos con ese código (${encontrados.map(x => x.nombre).join(', ')}). Corrígelo en Productos antes de subirlo.`); continue; }
    const actual = encontrados[0];
    for (const v of p.variantes) {
      if (!v.codigo) continue;
      const otro = varianteDe.get(clave(v.codigo)) ?? porCodigo.get(clave(v.codigo))?.[0];
      if (otro && otro.id !== actual?.id) errores.push(`Renglón ${v.renglon}: el código de variante "${v.codigo}" ya es de otro producto (${otro.nombre}).`);
    }
    if (!actual) {
      const falta = [!p.nombre && 'nombre', !p.material && 'material', !p.categoria && 'categoría', p.precio === null && 'precio'].filter(Boolean);
      if (falta.length) { errores.push(`${r}: es un producto nuevo y le falta ${falta.join(', ')}.`); continue; }
      acciones.push({ tipo: 'nuevo', p, variantes: p.variantes.map(v => ({ id: nuevoId(), color: v.color, talla: v.talla, stock: v.existencia, fotoId: null, ...(v.codigo ? { codigo: v.codigo } : {}) })) });
      continue;
    }
    if (actual.servicio) { errores.push(`${r}: en BRILLO es un servicio (sin existencia); no se carga inventario.`); continue; }

    // Producto que ya existe: precio, descuento, existencias y variantes nuevas.
    const cambios: string[] = [];
    if (p.precio !== null && r2(p.precio) !== r2(actual.precioEtiqueta)) cambios.push(`precio $${actual.precioEtiqueta} → $${p.precio}`);
    if (p.descuento !== null && p.descuento !== actual.descuento) cambios.push(`descuento ${actual.descuento}% → ${p.descuento}%`);
    if (p.nombreNoem && p.nombreNoem !== (actual.nombreNoem ?? '')) cambios.push(`NOEM ${actual.nombreNoem ? `"${actual.nombreNoem}"` : '(vacío)'} → "${p.nombreNoem}"`);
    let variantes = variantesConTalla(actual);
    const tocadas = new Set<string>();
    for (const v of p.variantes) {
      const existe = variantes.find(x => !tocadas.has(x.id) && v.codigo && x.codigo && clave(x.codigo) === clave(v.codigo))
        ?? variantes.find(x => !tocadas.has(x.id) && clave(x.color) === clave(v.color) && (clave(x.talla) === clave(v.talla) || mismaTalla(x.talla, v.talla)));
      if (existe) {
        tocadas.add(existe.id);
        const original = actual.variantes.find(x => x.id === existe.id);
        if (original && (original.talla !== existe.talla || (original.codigo ?? '') !== (existe.codigo ?? ''))) cambios.push(`${etiquetaVariante(existe)}: talla del código`);
        if (existe.stock !== v.existencia) cambios.push(`${etiquetaVariante(existe)}: ${existe.stock} → ${v.existencia}`);
        existe.stock = v.existencia;
        if (v.codigo && !existe.codigo) { existe.codigo = v.codigo; cambios.push(`${etiquetaVariante(existe)}: código ${v.codigo}`); }
      } else {
        const nueva: VarianteProducto = { id: nuevoId(), color: v.color, talla: v.talla, stock: v.existencia, fotoId: null, ...(v.codigo ? { codigo: v.codigo } : {}) };
        variantes.push(nueva);
        tocadas.add(nueva.id);
        cambios.push(`variante nueva ${etiquetaVariante(nueva)} (${v.existencia})`);
      }
    }
    // La variante "única" (sin color ni talla) que tenía antes, si ahora llegan variantes con nombre.
    const sola = actual.variantes.length === 1 && !variantes[0].color && !variantes[0].talla ? variantes[0] : null;
    if (sola && !tocadas.has(sola.id) && p.variantes.every(v => v.color || v.talla)) {
      if (sola.stock === 0) {
        variantes = variantes.filter(v => v.id !== sola.id);
        cambios.push('se quita la variante "única" (estaba en 0)');
      } else {
        avisos.push(`${actual.nombre} (${actual.codigo}): tenía ${sola.stock} pieza(s) sin variante. Se dejan así; revísalo en Editar.`);
      }
    }
    acciones.push(cambios.length ? { tipo: 'actualizar', p, producto: actual, variantes, cambios } : { tipo: 'igual', p, producto: actual });
  }
  return { acciones, errores, avisos };
}

/** Documento de un producto nuevo del machote (mismo formato que la página). */
export function documentoNuevo(id: string, a: Extract<AccionMachote, { tipo: 'nuevo' }>, fecha: string, empleado: string, origen: string): Record<string, unknown> {
  const p = a.p;
  const total = a.variantes.reduce((s, v) => s + v.stock, 0);
  return {
    id,
    nombre: p.nombre,
    nombreNoem: p.nombreNoem,
    nombrePublicoPendiente: false,
    codigosExtra: [],
    descripcion: p.descripcion,
    material: p.material,
    categoria: p.categoria,
    calidad: '',
    codigo: p.codigo,
    colorOro: p.colorOro,
    variantes: a.variantes,
    precioEtiqueta: p.precio,
    descuento: p.descuento ?? descuentoSugerido(p.material, p.categoria) ?? 0,
    disponible: total > 0,
    mostrarEnCatalogo: p.mostrar === true,
    galeria: [],
    imagen: '',
    // Sin fotos todavía: así las listas no intentan descargarlas.
    fotosIds: [],
    fechaAlta: fecha,
    ultimaAccion: { tipo: 'Agregado', empleado, fecha, origen }
  };
}

/** Campos que cambian en un producto que ya existe. */
export function cambiosDocumento(a: Extract<AccionMachote, { tipo: 'actualizar' }>, fecha: string, empleado: string, origen: string): Record<string, unknown> {
  return {
    variantes: a.variantes,
    disponible: a.variantes.reduce((s, v) => s + v.stock, 0) > 0,
    ...(a.p.precio !== null ? { precioEtiqueta: a.p.precio } : {}),
    ...(a.p.descuento !== null ? { descuento: a.p.descuento } : {}),
    ...(a.p.nombreNoem ? { nombreNoem: a.p.nombreNoem } : {}),
    ultimaAccion: { tipo: 'Editado', empleado, fecha, origen }
  };
}
