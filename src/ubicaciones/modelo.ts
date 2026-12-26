// Inventario visual: dónde está físicamente cada pieza.
//
// - El PLANO (un documento: brilloPlanoTienda/plano) guarda los muebles del
//   local (vitrinas y el Mueble Morado), sus espacios (charolas, cajas,
//   compartimentos y zonas, con nombre y etiqueta libres) y cuántas piezas
//   hay en cada espacio (para pintar lleno/vacío sin leer más).
// - La UBICACIÓN de las piezas (brilloUbicacionPiezas/{productoId}__{varianteId})
//   reparte la existencia real de una variante entre espacios:
//   { lugares: { espacioId: cantidad } }. No hay otra base de artículos: el
//   producto, su foto y su existencia salen del inventario de siempre.
//   Lo que no está en ningún espacio es "sin ubicar".

export type TipoEspacio = 'charola' | 'caja' | 'compartimento' | 'zona' | 'vidrio';
/** Fila del espacio: -1 = parte de arriba, 0.. = repisas, 99 = cajas de abajo. */
export const FILA_ARRIBA = -1;
export const FILA_ABAJO = 99;

export interface Espacio {
  id: string;
  nombre: string;
  tipo: TipoEspacio;
  /** Etiqueta libre (Exhibidor, Bolsas de regalo, Anillos…). */
  etiqueta?: string;
  fila: number;
  /** Lado del mueble (Mueble Morado: izquierdo y derecho; la parte de arriba es de los dos). */
  lado?: Lado;
}

export type Lado = 'izq' | 'der';
export const NOMBRE_LADO: Record<Lado, string> = { izq: 'Lado izquierdo', der: 'Lado derecho' };

/** Lugar del mueble en el plano del local (como el diagrama de referencia). */
export type LugarMueble =
  | 'izq-1' | 'izq-2' | 'izq-3' | 'izq-4'
  | 'der-1' | 'der-2' | 'der-3' | 'der-4'
  | 'arriba-izq' | 'arriba-der' | 'centro' | 'extra';

export interface Mueble {
  id: string;
  nombre: string;
  tipo: 'vitrina' | 'mueble';
  lugar: LugarMueble;
  espacios: Espacio[];
  /**
   * Lugar fuera del local (Oficina, Bodega…): lugar 'extra' y no va en el
   * dibujo de la tienda. Es parte de la MISMA existencia, solo otro lugar.
   */
  fueraDelLocal?: true;
}

export interface Plano {
  muebles: Mueble[];
  /** Piezas en cada espacio (se mantiene al colocar, mover y retirar). */
  conteo: Record<string, number>;
  actualizadoEn?: string;
  actualizadoPor?: string;
}

export interface UbicacionPieza {
  productoId: string;
  varianteId: string;
  /** espacioId → piezas. */
  lugares: Record<string, number>;
  /** Los espacios con piezas (para buscar qué hay en un espacio). */
  espacios: string[];
  actualizadoEn?: string;
}

export const COL_PLANO = 'brilloPlanoTienda';
export const DOC_PLANO = 'plano';
export const COL_UBICACION = 'brilloUbicacionPiezas';
export const idUbicacion = (productoId: string, varianteId: string) => `${productoId}__${varianteId}`;

export const nuevoId = (prefijo: string) => `${prefijo}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;

export const NOMBRE_TIPO: Record<TipoEspacio, string> = { charola: 'Charola', caja: 'Caja', compartimento: 'Compartimento', zona: 'Zona', vidrio: 'Vidrio del piso' };

/** Etiquetas sugeridas (se puede escribir cualquier otra). */
export const ETIQUETAS_SUGERIDAS = ['Anillos', 'Aretes', 'Cadenas', 'Dijes', 'Pulseras', 'Exhibidor', 'Bolsas de regalo', 'Cajas de regalo', 'Apartados', 'Garantías', 'Otro'];

/** El vidrio de un piso de la vitrina: también es un lugar para poner joyería (tenga o no charolas). */
export const idVidrio = (muebleId: string, fila: number) => `${muebleId}-vd-f${fila}`;
const vidrioDe = (muebleId: string, fila: number, n: number): Espacio => ({ id: idVidrio(muebleId, fila), nombre: `Vidrio piso ${n}`, tipo: 'vidrio', fila });

/** Interior de una vitrina como el diagrama: 4 pisos de vidrio con 3 charolas cada uno y 4 cajas abajo. */
export function interiorVitrina(prefijo: string): Espacio[] {
  const charolas: Espacio[] = [];
  for (let f = 0; f < 4; f++) for (let c = 0; c < 3; c++) charolas.push({ id: `${prefijo}-ch${f * 3 + c + 1}`, nombre: `Charola ${f * 3 + c + 1}`, tipo: 'charola', fila: f });
  const vidrios = [0, 1, 2, 3].map(f => vidrioDe(prefijo, f, f + 1));
  charolas.unshift(encimaDe(prefijo));
  const cajas: Espacio[] = [1, 2, 3, 4].map(n => ({ id: `${prefijo}-cj${n}`, nombre: `Caja ${n}`, tipo: 'caja', fila: FILA_ABAJO }));
  return [...charolas, ...vidrios, ...cajas];
}

/** Encima del cristal de arriba de la vitrina: un espacio (no charola) para otra actualización. */
export const idEncima = (muebleId: string) => `${muebleId}-encima`;
const encimaDe = (muebleId: string): Espacio => ({ id: idEncima(muebleId), nombre: 'Encima de la vitrina', tipo: 'zona', fila: FILA_ARRIBA });

/**
 * Cada piso de una vitrina tiene su vidrio y la vitrina su espacio "Encima"
 * (los planos guardados antes no los traían).
 */
export function conVidrios(m0: Mueble): Mueble {
  if (m0.tipo !== 'vitrina') return m0;
  const m = m0.espacios.some(e => e.fila === FILA_ARRIBA) ? m0 : { ...m0, espacios: [encimaDe(m0.id), ...m0.espacios] };
  const pisos = [...new Set(m.espacios.filter(e => e.fila !== FILA_ARRIBA && e.fila !== FILA_ABAJO).map(e => e.fila))].sort((a, b) => a - b);
  const faltan = pisos.filter(f => !m.espacios.some(e => e.tipo === 'vidrio' && e.fila === f));
  if (!faltan.length) return m;
  return { ...m, espacios: [...m.espacios, ...faltan.map(f => vidrioDe(m.id, f, pisos.indexOf(f) + 1))] };
}

/** Mueble Morado: parte de arriba (de los dos lados) y, en cada lado, 3 repisas de 3; sin cajas abajo. */
export function interiorMuebleMorado(prefijo: string): Espacio[] {
  const arriba: Espacio = { id: `${prefijo}-arriba`, nombre: 'Parte de arriba', tipo: 'zona', fila: FILA_ARRIBA };
  const comp: Espacio[] = [];
  for (const lado of ['izq', 'der'] as const) {
    const base = lado === 'izq' ? 'Izquierda' : 'Derecha';
    for (let f = 0; f < 3; f++) for (let c = 0; c < 3; c++) {
      const n = f * 3 + c + 1;
      comp.push({ id: `${prefijo}-${lado}${n}`, nombre: `${base} ${n}`, tipo: 'compartimento', fila: f, lado });
    }
  }
  return [arriba, ...comp];
}

/** El local como el diagrama: 10 vitrinas alrededor y el Mueble Morado al centro. */
export function planoInicial(): Plano {
  // Vitrinas 1–4 a la izquierda de abajo hacia arriba, 5–6 arriba y 7–10 a la derecha de arriba hacia abajo.
  const lugares: LugarMueble[] = ['izq-4', 'izq-3', 'izq-2', 'izq-1', 'arriba-izq', 'arriba-der', 'der-1', 'der-2', 'der-3', 'der-4'];
  const vitrinas: Mueble[] = lugares.map((lugar, i) => ({ id: `v${i + 1}`, nombre: `Vitrina ${i + 1}`, tipo: 'vitrina', lugar, espacios: interiorVitrina(`v${i + 1}`) }));
  const morado: Mueble = { id: 'morado', nombre: 'Mueble Morado', tipo: 'mueble', lugar: 'centro', espacios: interiorMuebleMorado('morado') };
  return { muebles: [...vitrinas, morado], conteo: {} };
}

/** Plano leído de Firestore (tolerante a datos incompletos). */
export function normalizarPlano(crudo: unknown): Plano | null {
  if (!crudo || typeof crudo !== 'object') return null;
  const c = crudo as Record<string, unknown>;
  if (!Array.isArray(c.muebles)) return null;
  const muebles = (c.muebles as Record<string, unknown>[]).map(m => ({
    id: String(m.id), nombre: String(m.nombre ?? ''), tipo: m.tipo === 'mueble' ? 'mueble' as const : 'vitrina' as const,
    lugar: (String(m.lugar ?? 'extra') as LugarMueble),
    ...(m.fueraDelLocal === true ? { fueraDelLocal: true as const } : {}),
    espacios: (Array.isArray(m.espacios) ? (m.espacios as Record<string, unknown>[]) : []).map(e => ({
      id: String(e.id), nombre: String(e.nombre ?? ''), tipo: (['charola', 'caja', 'compartimento', 'zona', 'vidrio'].includes(String(e.tipo)) ? e.tipo : 'charola') as TipoEspacio,
      ...(e.etiqueta ? { etiqueta: String(e.etiqueta) } : {}), fila: Number(e.fila) || 0,
      ...(e.lado === 'izq' || e.lado === 'der' ? { lado: e.lado as Lado } : {})
    }))
  }));
  const conteo = (c.conteo && typeof c.conteo === 'object' ? c.conteo : {}) as Record<string, number>;
  return { muebles: muebles.map(conVidrios), conteo, actualizadoEn: c.actualizadoEn as string | undefined, actualizadoPor: c.actualizadoPor as string | undefined };
}

// ---------- Lugares fuera del local (Oficina, Bodega…) ----------

export const esFueraDelLocal = (m: Pick<Mueble, 'lugar' | 'fueraDelLocal'>) => m.lugar === 'extra' && m.fueraDelLocal === true;
/** Tipos de espacio para un lugar fuera del local. */
export const TIPOS_FUERA: TipoEspacio[] = ['caja', 'zona', 'compartimento'];
export interface EspacioFuera { id?: string; nombre: string; tipo: TipoEspacio }
export interface DatosLugarFuera { id?: string; nombre: string; espacios: EspacioFuera[] }

/**
 * Crea o cambia un lugar fuera del local (nombre y espacios). Pura. Un espacio
 * que se quita debe estar vacío: `conPiezas` son los espacios que tienen
 * piezas según las ubicaciones (además del conteo del plano).
 */
export function aplicarLugarFuera(p: Plano, d: DatosLugarFuera, conPiezas: Set<string> = new Set(), nuevoIdEspacio: () => string = () => nuevoId('e'), nuevoIdLugar: () => string = () => nuevoId('fuera')): Plano | string {
  const nombre = d.nombre.trim();
  if (!nombre) return 'Escribe el nombre del lugar (ej. Oficina).';
  if (p.muebles.some(m => m.id !== d.id && m.nombre.trim().toLowerCase() === nombre.toLowerCase())) return `Ya hay un lugar o mueble que se llama ${nombre}.`;
  const espacios = d.espacios.map(e => ({ ...e, nombre: e.nombre.trim() }));
  if (!espacios.length) return 'Agrega al menos un espacio (ej. Caja 1).';
  if (espacios.some(e => !e.nombre)) return 'Cada espacio necesita un nombre.';
  if (espacios.some(e => !TIPOS_FUERA.includes(e.tipo))) return 'El tipo de espacio debe ser caja, zona o compartimento.';
  const nombres = espacios.map(e => e.nombre.toLowerCase());
  const repetido = nombres.find((n, i) => nombres.indexOf(n) !== i);
  if (repetido) return `Hay dos espacios que se llaman ${espacios[nombres.indexOf(repetido)].nombre}.`;
  const actual = d.id ? p.muebles.find(m => m.id === d.id) : undefined;
  if (d.id && (!actual || !esFueraDelLocal(actual))) return 'Ese lugar ya no existe.';
  if (actual) {
    const quedan = new Set(espacios.filter(e => e.id).map(e => e.id));
    const conCosas = actual.espacios.filter(e => !quedan.has(e.id) && ((p.conteo[e.id] ?? 0) > 0 || conPiezas.has(e.id)));
    if (conCosas.length) return `No se puede quitar ${conCosas.map(e => e.nombre).join(', ')}: tiene piezas. Muévelas a otro lugar primero.`;
  }
  const lista: Espacio[] = espacios.map(e => {
    const previo = e.id ? actual?.espacios.find(x => x.id === e.id) : undefined;
    return previo ? { ...previo, nombre: e.nombre, tipo: e.tipo } : { id: nuevoIdEspacio(), nombre: e.nombre, tipo: e.tipo, fila: 0 };
  });
  if (actual) return { ...p, muebles: p.muebles.map(m => (m.id === actual.id ? { ...m, nombre, espacios: lista } : m)) };
  const mueble: Mueble = { id: nuevoIdLugar(), nombre, tipo: 'mueble', lugar: 'extra', fueraDelLocal: true, espacios: lista };
  return { ...p, muebles: [...p.muebles, mueble] };
}

/** Quita un lugar fuera del local completo (solo si todos sus espacios están vacíos). Pura. */
export function quitarLugarFuera(p: Plano, id: string, conPiezas: Set<string> = new Set()): Plano | string {
  const m = p.muebles.find(x => x.id === id);
  if (!m || !esFueraDelLocal(m)) return 'Ese lugar ya no existe.';
  const conCosas = m.espacios.filter(e => (p.conteo[e.id] ?? 0) > 0 || conPiezas.has(e.id));
  if (conCosas.length) return `No se puede quitar ${m.nombre}: ${conCosas.map(e => e.nombre).join(', ')} tiene piezas. Muévelas a otro lugar primero.`;
  return { ...p, muebles: p.muebles.filter(x => x.id !== id) };
}

/** Repisas del mueble en orden: arriba, filas, abajo (de un lado, si se pide). */
export function filasDe(m: Mueble, lado?: Lado): { fila: number; espacios: Espacio[] }[] {
  const es = lado ? m.espacios.filter(e => e.lado === lado) : m.espacios;
  const filas = [...new Set(es.map(e => e.fila))].sort((a, b) => a - b);
  return filas.map(fila => ({ fila, espacios: es.filter(e => e.fila === fila) }));
}

/** ¿El mueble está dividido en lado izquierdo y derecho? */
export const conLados = (m: Mueble) => m.espacios.some(e => e.lado);

export const piezasEnMueble = (p: Plano, m: Mueble) => m.espacios.reduce((s, e) => s + (p.conteo[e.id] ?? 0), 0);

export function buscarEspacio(p: Plano, espacioId: string): { mueble: Mueble; espacio: Espacio } | null {
  for (const m of p.muebles) {
    const e = m.espacios.find(x => x.id === espacioId);
    if (e) return { mueble: m, espacio: e };
  }
  return null;
}

/** Nombre para el siguiente espacio de ese tipo en el mueble ("Charola 13", "Izquierda 10"). */
export function siguienteNombre(m: Mueble, tipo: TipoEspacio, lado?: Lado): string {
  const base = lado && tipo !== 'zona' ? (lado === 'izq' ? 'Izquierda' : 'Derecha') : NOMBRE_TIPO[tipo];
  const usados = m.espacios.filter(e => (lado && tipo !== 'zona' ? e.lado === lado : e.tipo === tipo)).map(e => Number(e.nombre.replace(base, '').trim())).filter(n => Number.isFinite(n));
  return `${base} ${Math.max(0, ...usados) + 1}`;
}

export const totalUbicado = (u: Pick<UbicacionPieza, 'lugares'> | null | undefined) =>
  Object.values(u?.lugares ?? {}).reduce((s, n) => s + (Number(n) || 0), 0);

/**
 * Cambia las piezas de una variante en un espacio (+ coloca, − retira) sin
 * pasar la existencia real. Pura: devuelve el nuevo reparto o el error.
 */
export function cambiarLugar(
  u: Pick<UbicacionPieza, 'lugares'> | null, espacioId: string, delta: number, existencia: number
): { ok: true; lugares: Record<string, number> } | { ok: false; error: string } {
  const lugares = { ...(u?.lugares ?? {}) };
  const actual = Number(lugares[espacioId]) || 0;
  const nuevo = actual + delta;
  if (!Number.isInteger(delta) || delta === 0) return { ok: false, error: 'Escribe cuántas piezas (1 o más).' };
  if (nuevo < 0) return { ok: false, error: `Aquí solo hay ${actual}.` };
  if (delta > 0) {
    const ubicadas = totalUbicado(u);
    const libres = existencia - ubicadas;
    if (delta > libres) return { ok: false, error: libres > 0 ? `Solo quedan ${libres} sin ubicar de ${existencia} en existencia.` : `Todas las piezas en existencia (${existencia}) ya están ubicadas. Muévelas desde donde están.` };
  }
  if (nuevo === 0) delete lugares[espacioId];
  else lugares[espacioId] = nuevo;
  return { ok: true, lugares };
}

/**
 * Revisión de inventario: lo contado en unos espacios REEMPLAZA lo que había
 * en esos mismos espacios (lo de otros espacios no se toca). Pura. No toca la
 * existencia: es solo dónde está físicamente la pieza.
 */
export function reemplazarLugares(lugares: Record<string, number> | undefined, espacioIds: string[], nuevos: Record<string, number>): Record<string, number> {
  const fuera = new Set(espacioIds);
  const r: Record<string, number> = {};
  Object.entries(lugares ?? {}).forEach(([e, n]) => { if (!fuera.has(e) && (Number(n) || 0) > 0) r[e] = Number(n); });
  Object.entries(nuevos).forEach(([e, n]) => { if (fuera.has(e) && n > 0) r[e] = n; });
  return r;
}
