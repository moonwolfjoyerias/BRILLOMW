// Alta y edición de productos desde BRILLO, con la MISMA forma de documento
// y las mismas validaciones que el formulario de la página
// (js/staff-catalogo.js → leerFormularioProducto). Funciones puras: no
// tocan Firebase, para poder probarlas.
import type { FotoProducto, Material, Producto, VarianteProducto } from './producto';
import { subcategoriaParaGuardar } from './subcategoria';
import { normalCodigo, quitarPrefijoAim } from './codigoProducto';

/** Lo que se captura en el formulario. */
export interface BorradorProducto {
  /** Códigos adicionales, separados por coma o espacio. */
  codigosExtra: string;
  nombre: string;
  nombreNoem: string;
  descripcion: string;
  material: Material | '';
  categoria: string;
  subcategoria: string;
  calidad: string;
  codigo: string;
  colorOro: string;
  precioEtiqueta: string;
  descuento: string;
  variantes: { id: string; color: string; talla: string; stock: string; fotoId: string | null; codigo?: string }[];
  galeria: FotoProducto[];
  mostrarEnCatalogo: boolean;
}

/** Los datos del producto tal como los guarda la página (sin id ni ultimaAccion). */
export interface DatosProducto {
  codigosExtra: string[];
  nombre: string;
  nombreNoem: string;
  nombrePublicoPendiente: boolean;
  descripcion: string;
  material: Material | '';
  categoria: string;
  subcategoria: string;
  calidad: string;
  codigo: string;
  colorOro: string;
  variantes: VarianteProducto[];
  precioEtiqueta: number;
  descuento: number;
  disponible: boolean;
  mostrarEnCatalogo: boolean;
  galeria: FotoProducto[];
  imagen: string;
}

export function nuevoIdVariante(): string {
  return `v-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
}

export function nuevoIdFoto(): string {
  return `foto-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
}

export function borradorVacio(): BorradorProducto {
  return {
    codigosExtra: '',
    nombre: '',
    nombreNoem: '',
    descripcion: '',
    material: '',
    categoria: '',
    subcategoria: '',
    // La página ya no maneja calidad estándar: todo se guarda como premium.
    calidad: 'premium',
    codigo: '',
    colorOro: '',
    precioEtiqueta: '',
    descuento: '',
    variantes: [{ id: nuevoIdVariante(), color: '', talla: '', stock: '1', fotoId: null }],
    galeria: [],
    mostrarEnCatalogo: true
  };
}

export function borradorDesde(p: Producto): BorradorProducto {
  return {
    codigosExtra: (p.codigosExtra ?? []).join(', '),
    nombre: p.nombre,
    nombreNoem: p.nombreNoem ?? '',
    descripcion: p.descripcion,
    material: (p.material as Material) || '',
    categoria: p.categoria,
    subcategoria: p.subcategoria ?? '',
    // Se respeta tal cual (incluso vacío): no inventar cambios al editar.
    calidad: p.calidad,
    codigo: p.codigo,
    colorOro: p.colorOro,
    precioEtiqueta: String(p.precioEtiqueta),
    descuento: String(p.descuento),
    variantes: p.variantes.map(v => ({ ...v, stock: String(v.stock) })),
    galeria: p.galeria.map(f => ({ ...f })),
    mostrarEnCatalogo: p.mostrarEnCatalogo
  };
}

const esEnteroNoNegativo = (s: string) => /^\d+$/.test(s.trim());
const esNumeroNoNegativo = (s: string) => /^\d+(\.\d+)?$/.test(s.trim());

export type ResultadoValidacion = { ok: true; datos: DatosProducto } | { ok: false, error: string };

/** Separa los códigos adicionales escritos (coma, punto y coma, espacio o renglón). */
export const separarCodigos = (texto: string) => [...new Set(texto.split(/[\s,;]+/).map(c => c.trim()).filter(Boolean))];

type ConCodigos = { id: string; codigo: string; codigosExtra?: string[]; variantes?: { codigo?: string }[] };

/**
 * Producto que ya usa ese código (principal, adicional o de variante), sin
 * distinguir mayúsculas ni espacios. Como productoConCodigo() de la página.
 */
export function productoConCodigo<T extends ConCodigos>(catalogo: T[], codigo: string, idExcluir?: string): T | null {
  const c = normalCodigo(codigo);
  if (!c) return null;
  return catalogo.find(p => p.id !== idExcluir && [p.codigo, ...(p.codigosExtra ?? []), ...(p.variantes ?? []).map(v => v.codigo ?? '')].some(x => x && normalCodigo(x) === c)) ?? null;
}

/**
 * Mismas reglas que la página, con mensajes en el mismo tono. `catalogo`
 * e `idEditando` sirven para exigir que el código sea único.
 */
export function validarBorrador(
  b: BorradorProducto,
  catalogo: (ConCodigos & { nombre: string })[] = [],
  idEditando?: string,
  /** Código guardado del producto que se edita: si no se cambió, se deja tal cual (no se limpia solo). */
  codigoGuardado?: string
): ResultadoValidacion {
  const nombre = b.nombre.trim();
  const descripcion = b.descripcion.trim();
  if (!nombre) return { ok: false, error: 'Escribe el nombre público del producto.' };
  if (!(b.nombreNoem ?? '').trim()) return { ok: false, error: 'Escribe el nombre NOEM (el nombre interno, por ejemplo "AA AM 27 MZ").' };
  if (!b.codigo.trim()) return { ok: false, error: 'Escribe el código del producto.' };
  const mismo = productoConCodigo(catalogo, b.codigo, idEditando);
  if (mismo) return { ok: false, error: `El código "${b.codigo.trim()}" ya lo tiene "${mismo.nombre}". Usa un código distinto.` };
  // Códigos adicionales y de variantes: únicos dentro del artículo y en todo el catálogo.
  const extras = separarCodigos(b.codigosExtra ?? '');
  const deVariantes = b.variantes.map(v => (v.codigo ?? '').trim()).filter(Boolean);
  const todos = [b.codigo.trim(), ...extras, ...deVariantes];
  const repetido = todos.find((c, i) => todos.findIndex(x => normalCodigo(x) === normalCodigo(c)) !== i);
  if (repetido) return { ok: false, error: `El código "${repetido}" está repetido en este artículo.` };
  for (const c of [...extras, ...deVariantes]) {
    const otro = productoConCodigo(catalogo, c, idEditando);
    if (otro) return { ok: false, error: `El código "${c}" ya lo tiene "${otro.nombre}". Usa un código distinto.` };
  }
  // La descripción solo es obligatoria si sale en el catálogo (lo de "solo tienda", como lo importado de Aronium, puede no tenerlas).
  if (!descripcion && b.mostrarEnCatalogo) return { ok: false, error: 'Agrega una descripción.' };
  if (!b.material) return { ok: false, error: 'Elige el material.' };
  if (!b.variantes.length) return { ok: false, error: 'Agrega al menos una variante.' };
  if (b.variantes.some(v => !esEnteroNoNegativo(v.stock))) {
    return { ok: false, error: 'La existencia de alguna variante no es válida (número entero, 0 o más).' };
  }
  if (!esNumeroNoNegativo(b.precioEtiqueta)) return { ok: false, error: 'El precio etiqueta no es válido.' };
  if (!esNumeroNoNegativo(b.descuento) || Number(b.descuento) > 100) {
    return { ok: false, error: 'El descuento no es válido (0 a 100).' };
  }
  // Sin límite de fotos: las galerías grandes se guardan una foto por documento (pagina/galeriaAparte.ts).

  const idsFotos = new Set(b.galeria.map(f => f.id));
  const variantes: VarianteProducto[] = b.variantes.map(v => ({
    id: v.id,
    color: v.color.trim(),
    talla: v.talla.trim(),
    stock: Number(v.stock.trim()),
    // Si se quitó la foto que tenía asignada, la variante vuelve a usar la principal.
    // 'propia' = la variante tiene su propia foto (productosFotosVariantes), aparte de la galería.
    fotoId: v.fotoId === 'propia' ? 'propia' : v.fotoId && idsFotos.has(v.fotoId) ? v.fotoId : null,
    ...(quitarPrefijoAim(v.codigo ?? '') ? { codigo: quitarPrefijoAim(v.codigo ?? '') } : {})
  }));
  // Lo escrito o escaneado se guarda sin el prefijo del lector ("]C1"); el
  // código ya guardado que no se tocó se queda como está.
  const codigo = codigoGuardado !== undefined && b.codigo.trim() === codigoGuardado.trim() ? b.codigo.trim() : quitarPrefijoAim(b.codigo);

  return {
    ok: true,
    datos: {
      codigosExtra: separarCodigos(b.codigosExtra ?? '').map(quitarPrefijoAim).filter(Boolean),
      nombre,
      nombreNoem: b.nombreNoem.trim(),
      // Al guardar desde el formulario ya se revisó el nombre público.
      nombrePublicoPendiente: false,
      descripcion,
      material: b.material,
      categoria: b.categoria,
      subcategoria: subcategoriaParaGuardar(b.categoria, b.subcategoria),
      calidad: 'premium',
      codigo,
      // Exhibidores no llevan color de oro (igual que la página).
      colorOro: b.material === 'exhibidores' ? '' : b.colorOro,
      variantes,
      precioEtiqueta: Number(b.precioEtiqueta.trim()),
      descuento: Number(b.descuento.trim()),
      disponible: variantes.some(v => v.stock > 0),
      mostrarEnCatalogo: b.mostrarEnCatalogo !== false,
      galeria: b.galeria,
      imagen: b.galeria[0]?.src || ''
    }
  };
}

export interface UltimaAccion {
  tipo: 'Agregado' | 'Editado';
  empleado: string;
  fecha: string;
  /** Extra de BRILLO: desde dónde se hizo ("BRILLO (Tablet)"). La página no lo usa. */
  origen: string;
}

/**
 * Documento final. En una edición parte del documento ACTUAL del servidor,
 * así se conservan los campos que BRILLO no conoce o no edita.
 */
export function armarDocumento(
  id: string,
  datos: DatosProducto,
  ultimaAccion: UltimaAccion,
  actual: Record<string, unknown> = {}
): Record<string, unknown> {
  const documento: Record<string, unknown> = { ...actual, id, ...datos, ultimaAccion };
  // `fotosIds: []` dice "no tiene fotos" (así lo dejan los productos importados,
  // para no descargar nada). Si ahora se le pusieron fotos, ya no aplica.
  if (datos.galeria.length && Array.isArray(documento.fotosIds) && !(documento.fotosIds as unknown[]).length) delete documento.fotosIds;
  return documento;
}

const NOMBRES_CAMPOS: [keyof DatosProducto, string][] = [
  ['nombre', 'nombre público'],
  ['nombreNoem', 'nombre NOEM'],
  ['descripcion', 'descripción'],
  ['material', 'material'],
  ['categoria', 'categoría'],
  ['codigo', 'código'],
  ['codigosExtra', 'códigos adicionales'],
  ['colorOro', 'color de oro'],
  ['precioEtiqueta', 'precio'],
  ['descuento', 'descuento'],
  ['mostrarEnCatalogo', 'mostrar en catálogo'],
  ['galeria', 'fotos']
];

/** Lista legible de lo que cambió en una edición, para la Actividad. */
export function describirCambios(antes: Producto, despues: DatosProducto): string[] {
  const cambios = NOMBRES_CAMPOS.filter(
    ([k]) => textoEstable(antes[k as keyof Producto]) !== textoEstable(despues[k])
  ).map(([, nombre]) => nombre);
  if ((antes.subcategoria ?? '') !== despues.subcategoria) cambios.push('tipo de dije');

  const estructura = (vs: VarianteProducto[]) => vs.map(v => [v.id, v.color, v.talla, v.fotoId, v.codigo ?? '']);
  if (textoEstable(estructura(antes.variantes)) !== textoEstable(estructura(despues.variantes))) {
    cambios.push('variantes');
  }
  const total = (vs: VarianteProducto[]) => vs.reduce((s, v) => s + v.stock, 0);
  const stockAntes = antes.variantes.map(v => v.stock).join(',');
  const stockDespues = despues.variantes.map(v => v.stock).join(',');
  if (stockAntes !== stockDespues) {
    cambios.push(`existencias ${total(antes.variantes)} → ${total(despues.variantes)}`);
  }
  return cambios;
}

/** Texto comparable sin importar el orden de las claves (mismo criterio que la página). */
export function textoEstable(valor: unknown): string {
  if (Array.isArray(valor)) return '[' + valor.map(textoEstable).join(',') + ']';
  if (valor && typeof valor === 'object') {
    const o = valor as Record<string, unknown>;
    return (
      '{' +
      Object.keys(o)
        .sort()
        .filter(k => o[k] !== undefined)
        .map(k => JSON.stringify(k) + ':' + textoEstable(o[k]))
        .join(',') +
      '}'
    );
  }
  return JSON.stringify(valor === undefined ? null : valor);
}
