// Vitrinas → "Agregar a {espacio}" como LISTA: cada escaneo agrega (o suma)
// un renglón; al final se guarda todo renglón por renglón. Solo cálculos y la
// copia en el aparato (localStorage), para probarlos. Guardar sigue usando
// moverPiezas (y moverStock si es entrada), igual que antes.

export interface RenglonLista {
  /** Identifica el renglón (no cambia aunque se elija la variante). */
  clave: string;
  productoId: string;
  /** '' = falta elegir la variante (el código era del producto y tiene varias). */
  varianteId: string;
  nombre: string;
  cantidad: number;
  /** Ya se registró la entrada al inventario (si falló lo demás, al reintentar no se repite). */
  entradaHecha?: boolean;
  /** "Otra talla o medida": la talla escrita (varianteId provisional "nueva__…"). */
  talla?: string;
  /** Código leído con esa talla (si venía en el código): se guarda en la variante al crearla. */
  codigo?: string;
}

let contador = 0;
export const nuevaClave = () => `r${Date.now().toString(36)}${(contador++).toString(36)}`;

/**
 * Agrega una pieza escaneada (o elegida por nombre). Mismo producto y variante:
 * suma 1 a su renglón. Sin variante: suma al renglón de ese producto que también
 * la tiene pendiente. El renglón tocado queda ARRIBA (se ve sin desplazar).
 */
export function agregarALista(lista: RenglonLista[], p: { productoId: string; varianteId: string; nombre: string; talla?: string; codigo?: string }, clave = nuevaClave()): { lista: RenglonLista[]; clave: string; sumado: boolean } {
  const i = lista.findIndex(r => r.productoId === p.productoId && r.varianteId === p.varianteId);
  if (i >= 0) {
    const r = { ...lista[i], cantidad: lista[i].cantidad + 1 };
    return { lista: [r, ...lista.filter((_, j) => j !== i)], clave: r.clave, sumado: true };
  }
  const r: RenglonLista = { clave, productoId: p.productoId, varianteId: p.varianteId, nombre: p.nombre, cantidad: 1, ...(p.talla ? { talla: p.talla } : {}), ...(p.talla && p.codigo ? { codigo: p.codigo } : {}) };
  return { lista: [r, ...lista], clave, sumado: false };
}

/** − y +: nunca menos de 1 (para quitarlo está "Quitar"). */
export const cambiarCantidad = (lista: RenglonLista[], clave: string, delta: number): RenglonLista[] =>
  lista.map(r => (r.clave === clave ? { ...r, cantidad: Math.max(1, r.cantidad + delta) } : r));

export const quitarRenglon = (lista: RenglonLista[], clave: string): RenglonLista[] => lista.filter(r => r.clave !== clave);

/** Elige la variante de un renglón. Si ya había un renglón con esa variante, se juntan (suma). */
export function elegirVarianteRenglon(lista: RenglonLista[], clave: string, varianteId: string, talla?: string): RenglonLista[] {
  const r = lista.find(x => x.clave === clave);
  if (!r) return lista;
  const otro = lista.find(x => x.clave !== clave && x.productoId === r.productoId && x.varianteId === varianteId && varianteId);
  if (otro) return lista.filter(x => x.clave !== clave).map(x => (x.clave === otro.clave ? { ...x, cantidad: x.cantidad + r.cantidad } : x));
  return lista.map(x => {
    if (x.clave !== clave) return x;
    const { talla: _t, ...sin } = x;
    return talla ? { ...sin, varianteId, talla } : { ...sin, varianteId };
  });
}

/** "Piezas: X · Productos: Y" */
export function totalesLista(lista: RenglonLista[]): { piezas: number; productos: number } {
  return { piezas: lista.reduce((s, r) => s + r.cantidad, 0), productos: new Set(lista.map(r => r.productoId)).size };
}
export const textoTotales = (t: { piezas: number; productos: number }) => `Piezas: ${t.piezas} · Productos: ${t.productos}`;

/**
 * Aviso del renglón si pide más de las que hay sin ubicar de esa variante
 * (sumando los demás renglones de la misma variante). No avisa si son piezas
 * nuevas que llegaron (entrada) ni mientras no se sabe cuántas hay.
 */
export function avisoSinUbicar(lista: RenglonLista[], clave: string, sinUbicar: number | null | undefined, entrada: boolean): string | null {
  const r = lista.find(x => x.clave === clave);
  if (!r || entrada || sinUbicar === null || sinUbicar === undefined || !r.varianteId) return null;
  const pedidas = lista.filter(x => x.productoId === r.productoId && x.varianteId === r.varianteId).reduce((s, x) => s + x.cantidad, 0);
  return pedidas > sinUbicar ? `Hay ${sinUbicar} sin ubicar` : null;
}

/** Problema que impide guardar la lista (null si se puede). */
export function problemaLista(lista: RenglonLista[]): string | null {
  if (!lista.length) return 'Escanea o busca al menos una pieza.';
  if (lista.some(r => !r.varianteId)) return 'Elige la variante de cada renglón marcado.';
  return null;
}

export interface ResultadoGuardar { guardados: RenglonLista[]; fallidos: { renglon: RenglonLista; error: string }[]; restantes: RenglonLista[] }

/**
 * Guarda renglón por renglón (uno a la vez, en orden). Lo que se guardó sale
 * de la lista; lo que falló se queda (con su error) para reintentar.
 * `guardarUno` devuelve null si se guardó, o el error; puede marcar
 * entradaHecha en el renglón (se conserva para el reintento).
 */
export async function guardarLista(lista: RenglonLista[], guardarUno: (r: RenglonLista) => Promise<{ error: string | null; entradaHecha?: boolean }>): Promise<ResultadoGuardar> {
  const guardados: RenglonLista[] = [];
  const fallidos: { renglon: RenglonLista; error: string }[] = [];
  for (const r of lista) {
    let res: { error: string | null; entradaHecha?: boolean };
    try { res = await guardarUno(r); } catch (e) { res = { error: e instanceof Error ? e.message : 'No se pudo guardar.' }; }
    if (res.error) fallidos.push({ renglon: { ...r, ...(res.entradaHecha ? { entradaHecha: true } : {}) }, error: res.error });
    else guardados.push(r);
  }
  return { guardados, fallidos, restantes: fallidos.map(f => f.renglon) };
}

// ------------------------------------------------------------ copia en el aparato

export const claveListaLocal = (espacioId: string) => `brillo.vitrinaLista.${espacioId}`;

type Almacen = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
const almacenPorOmision = (): Almacen | null => { try { return globalThis.localStorage ?? null; } catch { return null; } };

/** La lista que quedó en este aparato para ese espacio (vacía si no hay o está dañada). */
export function leerListaLocal(espacioId: string, almacen: Almacen | null = almacenPorOmision()): RenglonLista[] {
  try {
    const t = almacen?.getItem(claveListaLocal(espacioId));
    const d = t ? (JSON.parse(t) as unknown) : null;
    if (!Array.isArray(d)) return [];
    return d.filter((r): r is RenglonLista => !!r && typeof r === 'object' && typeof (r as RenglonLista).productoId === 'string' && Number((r as RenglonLista).cantidad) >= 1)
      .map(r => ({ clave: String(r.clave || nuevaClave()), productoId: r.productoId, varianteId: String(r.varianteId ?? ''), nombre: String(r.nombre ?? ''), cantidad: Math.floor(Number(r.cantidad)), ...(r.entradaHecha ? { entradaHecha: true } : {}) }));
  } catch { return []; }
}

/** Guarda la lista en el aparato (vacía = la borra). */
export function guardarListaLocal(espacioId: string, lista: RenglonLista[], almacen: Almacen | null = almacenPorOmision()) {
  try {
    if (!lista.length) almacen?.removeItem(claveListaLocal(espacioId));
    else almacen?.setItem(claveListaLocal(espacioId), JSON.stringify(lista));
  } catch { /* sin almacenamiento: la lista sigue en pantalla */ }
}
