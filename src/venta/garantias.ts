// Garantías: se registran en la caja con dos opciones, primer o segundo
// cambio. Aplican a todos (público general, emprendedoras y líderes).
//
// - Primer cambio: folio del certificado + código de la pieza regresada +
//   código de la pieza que se lleva. La pieza regresada fija el VALOR
//   ORIGINAL (su precio de hoy, con descuento si es e/l).
// - Segundo cambio: mismo folio del certificado; se confirma que la pieza que
//   regresa es la que se llevó en el primer cambio y se elige la nueva.
// - En los dos, la diferencia es lo que cuesta la nueva menos el valor
//   original. Si la nueva cuesta menos, no se paga ni se deja saldo.
// - La pieza defectuosa NO vuelve a la venta: se guarda (zirconias).
// - Después del segundo cambio la garantía queda terminada.
// - Se puede llevar VARIAS piezas en un cambio: el valor original se reparte
//   entre ellas (se paga solo lo que pasen del valor original, en total).
//   Para el segundo cambio hay que regresar TODAS las que se llevó.
import { precioMayoreo, type Producto } from '../pagina/producto';
import type { ClienteVenta, LineaCarrito } from './carrito';

export const COL_GARANTIAS = 'brilloGarantias';

const r2 = (n: number) => Math.round(n * 100) / 100;

export interface PiezaGarantia {
  productoId: string | null;
  varianteId: string | null;
  codigo: string;
  nombre: string;
  variante: string;
  precioEtiqueta: number;
  /** Lo que vale para esta clienta (con su descuento si es e/l). */
  valor: number;
}

export interface CambioGarantia {
  numero: 1 | 2;
  fecha: string;
  folioVenta: string;
  regresada: PiezaGarantia;
  /** En el segundo cambio, todas las que regresó (si se llevó varias en el primero). */
  regresadas?: PiezaGarantia[];
  /** La primera pieza que se llevó (las de antes solo tienen esta). */
  nueva: PiezaGarantia;
  /** Todas las piezas que se llevó en este cambio. */
  nuevas?: PiezaGarantia[];
  diferencia: number;
  por: string;
}

/** Las piezas que se llevó en el último cambio (las que hay que regresar en el segundo). */
export const piezasDelUltimoCambio = (g: Pick<Garantia, 'cambios'>): PiezaGarantia[] => {
  const u = g.cambios[g.cambios.length - 1];
  return u ? (u.nuevas?.length ? u.nuevas : [u.nueva]) : [];
};

export interface Garantia {
  /** Folio del certificado (id del documento). */
  folio: string;
  cliente: ClienteVenta;
  valorOriginal: number;
  cambios: CambioGarantia[];
  estado: 'abierta' | 'terminada';
}

/** Normaliza el folio que se escribe a mano (mayúsculas, sin espacios). */
export const normalizarFolio = (f: string) => f.trim().toUpperCase().replace(/\s+/g, '');

export function valorPara(p: Pick<Producto, 'precioEtiqueta' | 'descuento'>, cliente: ClienteVenta): number {
  return cliente.tipo === 'publico' ? p.precioEtiqueta : precioMayoreo(p);
}

export function piezaGarantia(p: Producto, varianteId: string, cliente: ClienteVenta): PiezaGarantia {
  const v = p.variantes.find(x => x.id === varianteId);
  if (!v) throw new Error('Variante inexistente');
  return {
    productoId: p.id,
    varianteId: v.id,
    codigo: p.codigo,
    nombre: p.nombre,
    variante: [v.color, v.talla].filter(Boolean).join(' · '),
    precioEtiqueta: p.precioEtiqueta,
    valor: valorPara(p, cliente)
  };
}

export const diferenciaGarantia = (valorNueva: number, valorOriginal: number) => r2(Math.max(0, valorNueva - valorOriginal));

/** ¿Se puede hacer este cambio con lo que ya hay guardado de ese folio? Devuelve el error, o null. */
export function validarCambio(numero: 1 | 2, existente: Garantia | null, codigosRegresados: string | string[]): string | null {
  if (numero === 1) return existente ? 'Ese folio de certificado ya tiene un primer cambio. Usa "Segundo cambio".' : null;
  if (!existente) return 'No hay un primer cambio con ese folio. Revisa el folio o usa "Primer cambio".';
  if (existente.estado === 'terminada' || existente.cambios.length >= 2) return 'Esa garantía ya tuvo sus dos cambios.';
  // Hay que regresar TODAS las piezas que se llevó en el primer cambio.
  const quedan = (Array.isArray(codigosRegresados) ? codigosRegresados : [codigosRegresados]).map(c => c.trim().toUpperCase());
  for (const p of piezasDelUltimoCambio(existente)) {
    if (!p.codigo) continue;
    const i = quedan.indexOf(p.codigo.toUpperCase());
    if (i < 0) return `Falta regresar ${p.nombre} (código ${p.codigo}), que se llevó en el primer cambio: hay que regresar todas para hacer válida la garantía.`;
    quedan.splice(i, 1);
  }
  return null;
}

/**
 * Reparte el valor original de cada garantía entre las piezas que se lleva
 * (en orden): cada renglón paga lo que pase del crédito que le tocó. En
 * total se paga lo que las nuevas pasen del valor original (nunca menos de 0).
 */
export function repartirGarantias(carrito: LineaCarrito[]): LineaCarrito[] {
  const credito = new Map<string, number>();
  return carrito.map(l => {
    const g = l.garantia;
    if (!g) return l;
    const queda = credito.has(g.folio) ? credito.get(g.folio)! : g.valorOriginal;
    const usa = Math.min(queda, g.valorNueva);
    credito.set(g.folio, r2(queda - usa));
    return { ...l, garantia: { ...g, diferencia: r2(Math.max(0, g.valorNueva - usa)) } };
  });
}

/** Varias piezas que se lleva en un mismo cambio (un renglón por pieza, con el valor repartido). */
export function lineasDeGarantia(
  piezas: { p: Producto; v: string }[], folio: string, numero: 1 | 2, regresada: PiezaGarantia, valorOriginal: number, cliente: ClienteVenta,
  regresadas?: PiezaGarantia[]
): LineaCarrito[] {
  const lineas = piezas.map(({ p, v }, i) => {
    const l = lineaDeGarantia(p, v, folio, numero, regresada, valorOriginal, cliente);
    return { ...l, clave: `garantia-${folio}-${i}`, garantia: { ...l.garantia!, ...(regresadas && regresadas.length > 1 ? { regresadas } : {}) } };
  });
  return repartirGarantias(lineas);
}

/** Cómo queda el documento de una garantía después de cobrar este cambio (todas sus piezas). */
export function garantiaDespuesVarias(existente: Garantia | null, lineas: LineaCarrito[], cliente: ClienteVenta, folioVenta: string, por: string, ahora: string): Garantia {
  const base = garantiaDespues(existente, lineas[0], cliente, folioVenta, por, ahora);
  const nuevas = lineas.map(l => ({ productoId: l.productoId, varianteId: l.varianteId, codigo: l.codigo, nombre: l.nombre, variante: l.variante, precioEtiqueta: l.precioEtiqueta, valor: l.garantia!.valorNueva }));
  const ultimo = base.cambios[base.cambios.length - 1];
  const g = lineas[0].garantia!;
  base.cambios[base.cambios.length - 1] = {
    ...ultimo,
    ...(nuevas.length > 1 ? { nuevas } : {}),
    ...(g.regresadas && g.regresadas.length > 1 ? { regresadas: g.regresadas } : {}),
    diferencia: r2(lineas.reduce((t, l) => t + l.garantia!.diferencia, 0))
  };
  return base;
}

/** Línea de la venta: la pieza nueva sale del inventario y se cobra solo la diferencia. */
export function lineaDeGarantia(
  p: Producto,
  varianteId: string,
  folio: string,
  numero: 1 | 2,
  regresada: PiezaGarantia,
  valorOriginal: number,
  cliente: ClienteVenta
): LineaCarrito {
  const nueva = piezaGarantia(p, varianteId, cliente);
  const v = p.variantes.find(x => x.id === varianteId)!;
  return {
    clave: `garantia-${folio}`,
    productoId: p.id,
    varianteId,
    descripcion: [p.nombre, p.colorOro, nueva.variante].filter(Boolean).join(' · '),
    nombre: p.nombre,
    categoria: p.categoria,
    colorOro: p.colorOro,
    variante: nueva.variante,
    codigo: p.codigo,
    material: p.material,
    cantidad: 1,
    precioEtiqueta: p.precioEtiqueta,
    descuentoMayoreo: 0,
    esServicio: false,
    disponible: v.stock,
    garantia: {
      folio,
      numero,
      regresada: { productoId: regresada.productoId, varianteId: regresada.varianteId, codigo: regresada.codigo, nombre: regresada.nombre, variante: regresada.variante, precioEtiqueta: regresada.precioEtiqueta, valor: regresada.valor },
      valorOriginal,
      valorNueva: nueva.valor,
      diferencia: diferenciaGarantia(nueva.valor, valorOriginal)
    }
  };
}

/** Cómo queda el documento de la garantía después de cobrar este cambio. */
export function garantiaDespues(existente: Garantia | null, l: LineaCarrito, cliente: ClienteVenta, folioVenta: string, por: string, ahora: string): Garantia {
  const g = l.garantia!;
  const cambio: CambioGarantia = {
    numero: g.numero,
    fecha: ahora,
    folioVenta,
    regresada: g.regresada,
    nueva: { productoId: l.productoId, varianteId: l.varianteId, codigo: l.codigo, nombre: l.nombre, variante: l.variante, precioEtiqueta: l.precioEtiqueta, valor: g.valorNueva },
    diferencia: g.diferencia,
    por
  };
  const cambios = [...(existente?.cambios ?? []), cambio];
  return {
    folio: g.folio,
    cliente: existente?.cliente ?? cliente,
    valorOriginal: g.valorOriginal,
    cambios,
    estado: cambios.length >= 2 ? 'terminada' : 'abierta'
  };
}

/**
 * La garantía (primer cambio) con los precios del cliente actual: si se
 * capturó con "Público general" y después se eligió a la e/l, se le aplica
 * su descuento de mayoreo a la pieza que regresa y a la nueva (y al revés).
 * Una pieza regresada que ya no está en el catálogo usa 60%.
 */
export function garantiaParaCliente(l: LineaCarrito, cliente: ClienteVenta, productos: Pick<Producto, 'id' | 'precioEtiqueta' | 'descuento'>[]): LineaCarrito {
  const g = l.garantia;
  if (!g || g.numero !== 1) return l;
  const descuentoDe = (productoId: string | null | undefined, porOmision: number) => productos.find(p => p.id === productoId)?.descuento ?? porOmision;
  const valorRegresada = valorPara({ precioEtiqueta: g.regresada.precioEtiqueta, descuento: descuentoDe(g.regresada.productoId, 60) }, cliente);
  const valorNueva = valorPara({ precioEtiqueta: l.precioEtiqueta, descuento: descuentoDe(l.productoId, 0) }, cliente);
  return {
    ...l,
    garantia: {
      ...g,
      regresada: { ...g.regresada, valor: valorRegresada },
      valorOriginal: valorRegresada,
      valorNueva,
      diferencia: diferenciaGarantia(valorNueva, valorRegresada)
    }
  };
}

