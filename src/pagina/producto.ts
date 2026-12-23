// Documentos de `productos/{id}` tal como los guarda la PÁGINA WEB.
// BRILLO solo los LEE en la fase 0. Esta forma y la normalización copian
// js/catalogo-variantes-modelo.js (migrarProductoAVariantes) de la página;
// si la página cambia su forma, este archivo se ajusta a ella, nunca al revés.

/** Mismas claves que DESCUENTOS_POR_MATERIAL en js/catalogo-modelo.js. */
import { normalCodigo } from './codigoProducto';
import { esDelAnillo, leerCodigoTalla, varianteDeTalla, variantesConTalla } from './codigoTalla';

export type Material =
  | 'oro-laminado'
  | 'acero-inoxidable'
  | 'exhibidores'
  | 'fantasia'
  | 'souvenirs'
  | 'otros';

export const NOMBRE_MATERIAL: Record<Material, string> = {
  'oro-laminado': 'Oro laminado',
  'acero-inoxidable': 'Acero inoxidable',
  exhibidores: 'Exhibidores y cajas',
  fantasia: 'Fantasía',
  souvenirs: 'Souvenirs',
  otros: 'Otros'
};

export interface FotoProducto {
  id: string;
  src: string;
}

/** Una combinación color (piedra/zirconia) + talla con su propio stock. */
export interface VarianteProducto {
  id: string;
  color: string;
  talla: string;
  stock: number;
  /** Foto de producto.galeria; null = usa la foto principal. */
  fotoId: string | null;
  /** Código propio de esta variante (opcional): al escanearlo se agrega esta variante directo. */
  codigo?: string;
}

export interface Producto {
  id: string;
  /** Nombre público: el que ven las clientas (catálogo, tickets, caja). */
  nombre: string;
  /** Códigos adicionales del mismo artículo (etiquetas viejas, otro proveedor…): cualquiera lo encuentra. */
  codigosExtra: string[];
  /** Nombre interno NOEM ("AA AM 27 MZ"): solo dentro de BRILLO y la tienda; también se busca por él. */
  nombreNoem: string;
  /** Importado de Aronium: su nombre se tomó como público provisional y falta revisarlo. */
  nombrePublicoPendiente: boolean;
  descripcion: string;
  material: Material | string;
  categoria: string;
  /** Solo en Dijes: "religiosos" o "cruces"; vacío = dije normal (ver subcategoria.ts). */
  subcategoria?: string;
  calidad: string;
  /** Fecha de alta (ISO); la página la llena para los productos viejos. */
  fechaAlta?: string;
  codigo: string;
  /** Color de oro del modelo (vive en el producto, no en la variante). */
  colorOro: string;
  variantes: VarianteProducto[];
  precioEtiqueta: number;
  /** % de descuento de mayoreo. */
  descuento: number;
  disponible: boolean;
  /**
   * Se ve en el Catálogo (BRILLO y página de e/l): las piezas premium. false =
   * solo de tienda (sale en Productos y en la caja, no en el catálogo).
   */
  mostrarEnCatalogo: boolean;
  /** Existencia mínima antes de avisar "poco stock" (por variante); sin valor = la general. */
  stockMinimo?: number;
  galeria: FotoProducto[];
  /** Ids de las fotos guardadas aparte por la página (productosFotos); [] = sin fotos. */
  fotosIds?: string[];
  imagen: string;
  /** Servicio (reparaciones de Aronium): se cobra en la caja sin existencia. */
  servicio?: boolean;
  /** No cuenta para comisiones ni compras del Plan MW (grupo "NO COMISIONABLE" de Aronium). */
  noComisionable?: boolean;
  /** Código con el que viene en Aronium, si no es idéntico al de BRILLO (se confirmó que es el mismo). */
  codigoAronium?: string;
}

const texto = (v: unknown): string => (typeof v === 'string' ? v : v == null ? '' : String(v));
const numero = (v: unknown): number => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

/**
 * Convierte un documento crudo de Firestore a la forma actual, con las
 * mismas reglas de compatibilidad que la página: productos viejos sin
 * `variantes` se vuelven una sola variante; `colorOro` sube de la primera
 * variante al producto; `galeria` sale de la antigua foto única `imagen`.
 */
/**
 * Cuándo se dio de alta (para ordenar lo más nuevo arriba, como la página):
 * `fechaAlta`, o la hora que va en el id ('prod-' + milisegundos).
 */
export function marcaAlta(p: { id: string; fechaAlta?: string }): number {
  const f = Date.parse(p.fechaAlta ?? '');
  if (!Number.isNaN(f)) return f;
  const m = /^prod-(\d{12,14})/.exec(p.id);
  return m ? Number(m[1]) : 0;
}

export function normalizarProducto(id: string, crudo: Record<string, unknown>): Producto {
  const variantesCrudas: Record<string, unknown>[] = Array.isArray(crudo.variantes)
    ? (crudo.variantes as Record<string, unknown>[])
    : [{ id: 'v-legado', colorOro: crudo.colorOro, talla: crudo.talla, stock: crudo.stock }];

  const colorOro =
    crudo.colorOro !== undefined && crudo.colorOro !== null
      ? texto(crudo.colorOro)
      : texto(variantesCrudas[0]?.colorOro);

  const galeria: FotoProducto[] = Array.isArray(crudo.galeria)
    ? (crudo.galeria as Record<string, unknown>[]).map((f, i) => ({
        id: texto(f.id) || `foto-${i}`,
        src: texto(f.src)
      }))
    : crudo.imagen
      ? [{ id: 'foto-legado', src: texto(crudo.imagen) }]
      : [];

  const variantes: VarianteProducto[] = variantesCrudas.map((v, i) => ({
    id: texto(v.id) || `v-${i}`,
    color: texto(v.color),
    talla: texto(v.talla),
    stock: Math.max(0, Math.floor(numero(v.stock))),
    fotoId: v.fotoId ? texto(v.fotoId) : null,
    ...(texto(v.codigo) ? { codigo: texto(v.codigo) } : {})
  }));

  return {
    id,
    nombre: texto(crudo.nombre),
    codigosExtra: Array.isArray(crudo.codigosExtra) ? (crudo.codigosExtra as unknown[]).map(texto).filter(Boolean) : [],
    // Lo importado de Aronium antes de tener NOEM: su nombre de Aronium es el NOEM
    // y el público queda pendiente de revisar (hasta que alguien lo guarde).
    nombreNoem: texto(crudo.nombreNoem) || (crudo.grupoAronium !== undefined ? texto(crudo.nombre) : ''),
    nombrePublicoPendiente: crudo.nombrePublicoPendiente === true || (!texto(crudo.nombreNoem) && crudo.grupoAronium !== undefined),
    descripcion: texto(crudo.descripcion),
    material: texto(crudo.material),
    categoria: texto(crudo.categoria),
    ...(crudo.subcategoria ? { subcategoria: texto(crudo.subcategoria) } : {}),
    calidad: texto(crudo.calidad),
    ...(crudo.fechaAlta ? { fechaAlta: texto(crudo.fechaAlta) } : {}),
    codigo: texto(crudo.codigo),
    colorOro,
    variantes,
    precioEtiqueta: numero(crudo.precioEtiqueta),
    descuento: numero(crudo.descuento),
    disponible: variantes.some(v => v.stock > 0),
    mostrarEnCatalogo: crudo.mostrarEnCatalogo !== false,
    ...(crudo.stockMinimo != null && crudo.stockMinimo !== '' ? { stockMinimo: Math.max(0, Math.floor(numero(crudo.stockMinimo))) } : {}),
    galeria,
    ...(Array.isArray(crudo.fotosIds) ? { fotosIds: (crudo.fotosIds as unknown[]).map(String) } : {}),
    imagen: galeria[0]?.src || '',
    ...(crudo.servicio === true ? { servicio: true } : {}),
    ...(crudo.noComisionable === true ? { noComisionable: true } : {}),
    ...(typeof crudo.codigoAronium === 'string' && crudo.codigoAronium ? { codigoAronium: crudo.codigoAronium } : {})
  };
}

/** Mismo texto que etiquetaVariante() de la página. */
export function etiquetaVariante(v: Pick<VarianteProducto, 'color' | 'talla'>): string {
  return [v.color, v.talla].filter(Boolean).join(' · ') || 'Única';
}


/** Todos los códigos del artículo: principal, adicionales y de sus variantes. */
export function codigosDe(p: Pick<Producto, 'codigo' | 'codigosExtra' | 'variantes'>): string[] {
  return [p.codigo, ...(p.codigosExtra ?? []), ...p.variantes.map(v => v.codigo ?? '')].map(c => c.trim()).filter(Boolean);
}

/** Texto con todos los códigos, para los buscadores. */
export const textoCodigos = (p: Pick<Producto, 'codigo' | 'codigosExtra' | 'variantes'>) => codigosDe(p).join(' ');

export interface CoincidenciaCodigo<P> {
  producto: P;
  /** La variante del código (código propio de la variante, o código viejo con talla); null = código del producto. */
  varianteId: string | null;
}

/**
 * Todos los artículos que tienen ese código, uno por producto (si son 2 o
 * más, el código está repetido y hay que preguntar cuál). Sin distinguir
 * mayúsculas ni espacios. Por orden:
 *  1. código propio de una variante → esa variante;
 *  2. código del producto o código extra → si el extra trae talla
 *     ("ANIX001258088#8XP", de cuando se juntaron las tallas), la variante de
 *     esa talla; si no, el producto (varianteId null);
 *  3. si nada coincide y el código trae talla, la variante de esa talla del
 *     anillo con la misma base (ver codigoTalla.ts).
 */
export function coincidenciasPorCodigo<P extends Pick<Producto, 'id' | 'codigo' | 'codigosExtra' | 'variantes'>>(productos: P[], codigo: string): CoincidenciaCodigo<P>[] {
  const c = normalCodigo(codigo);
  if (!c) return [];
  const out: CoincidenciaCodigo<P>[] = [];
  const ya = new Set<string>();
  const agregar = (producto: P, varianteId: string | null) => {
    if (ya.has(producto.id)) return;
    ya.add(producto.id);
    out.push({ producto, varianteId });
  };
  for (const p of productos) {
    const v = p.variantes.find(x => x.codigo && normalCodigo(x.codigo) === c);
    if (v) agregar(p, v.id);
  }
  for (const p of productos) {
    if (p.codigo && normalCodigo(p.codigo) === c) { agregar(p, null); continue; }
    const extra = (p.codigosExtra ?? []).find(x => normalCodigo(x) === c);
    if (!extra) continue;
    const t = leerCodigoTalla(extra);
    const v = t ? varianteDeTalla(variantesConTalla(p), t) : undefined;
    agregar(p, v?.id ?? null);
  }
  if (out.length) return out;
  // Código de anillo con talla ("ANIX001258088#8XP"): el anillo con esa base y su variante de esa talla.
  const t = leerCodigoTalla(codigo);
  if (t) {
    for (const p of productos) {
      if (!esDelAnillo(p, t.base)) continue;
      const v = varianteDeTalla(variantesConTalla(p), t);
      if (v) agregar(p, v.id);
    }
  }
  return out;
}

/**
 * Artículo (y variante, si el código es de una variante) que tiene ese código:
 * la primera de coincidenciasPorCodigo. Las pantallas que escanean usan
 * coincidenciasPorCodigo para preguntar cuál cuando el código está repetido.
 */
export function buscarPorCodigo<P extends Pick<Producto, 'id' | 'codigo' | 'codigosExtra' | 'variantes'>>(productos: P[], codigo: string): CoincidenciaCodigo<P> | null {
  return coincidenciasPorCodigo(productos, codigo)[0] ?? null;
}

export function stockTotal(p: Pick<Producto, 'variantes'>): number {
  return p.variantes.reduce((suma, v) => suma + v.stock, 0);
}

/** Precio emprendedora — mismo redondeo que calcularPrecioEmprendedora() de la página. */
export function precioMayoreo(p: Pick<Producto, 'precioEtiqueta' | 'descuento'>): number {
  // Con centavos (sin redondear al peso): $179 con 60% = $71.60.
  return Math.round(p.precioEtiqueta * (1 - p.descuento / 100) * 100) / 100;
}

export function nombreMaterial(material: string): string {
  return NOMBRE_MATERIAL[material as Material] ?? (material || 'Sin material');
}

/**
 * Solo fotos que BRILLO puede mostrar: incrustadas (data:) o con URL completa.
 * La página a veces guarda rutas relativas a sus propios archivos (por
 * ejemplo su logo como foto de respaldo), que fuera de la página no existen.
 */
export function fotoMostrable(src: string): string {
  return /^(data:image\/|https?:\/\/|blob:)/i.test(src) ? src : '';
}

/** Qué le falta para salir en el catálogo: foto, descripción o categoría (igual que la página). */
export function faltantesCatalogo(p: Pick<Producto, 'galeria' | 'fotosIds' | 'descripcion' | 'categoria'>): string[] {
  const f: string[] = [];
  const sinFoto = !p.galeria.some(x => x.src) && Array.isArray(p.fotosIds) && !p.fotosIds.length;
  if (sinFoto) f.push('foto');
  if (!p.descripcion.trim()) f.push('descripción');
  if (!p.categoria.trim()) f.push('categoría');
  return f;
}

/** Está en el catálogo y completo (vista "Catálogo"); lo demás va en "Inventario e incompletos". */
/** Le falta el nombre público o el NOEM (o el público aún es el provisional de Aronium). */
export const faltaNombre = (p: Pick<Producto, 'nombre' | 'nombreNoem' | 'nombrePublicoPendiente'>) =>
  !p.nombre.trim() || !p.nombreNoem.trim() || p.nombrePublicoPendiente;

export const completoEnCatalogo = (p: Producto) => p.mostrarEnCatalogo && !faltantesCatalogo(p).length;
