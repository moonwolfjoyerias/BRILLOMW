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

export type TipoEspacio = 'charola' | 'caja' | 'compartimento' | 'zona' | 'vidrio' | 'busto';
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
  /** Grupo dentro del mueble (Esquina de la caja: Mueble junto a la caja, Mueble bajo la caja). */
  grupo?: string;
}

export type Lado = 'izq' | 'der';
export const NOMBRE_LADO: Record<Lado, string> = { izq: 'Lado izquierdo', der: 'Lado derecho' };

/** Lugar del mueble en el plano del local (como el diagrama de referencia). */
export type LugarMueble =
  | 'izq-1' | 'izq-2' | 'izq-3' | 'izq-4'
  | 'der-1' | 'der-2' | 'der-3' | 'der-4'
  | 'arriba-izq' | 'arriba-der' | 'centro' | 'caja' | 'bustos' | 'extra';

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
  /**
   * Piezas en cada espacio. En pantalla: lo combinado (usePlano). Leído en una
   * transacción con normalizarPlano: solo el conteo VIEJO del plano (vacío si ya
   * se repartió); lo de cada mueble vive en brilloPlanoConteo (ver conteo.ts).
   */
  conteo: Record<string, number>;
  /** El conteo viejo ya se pasó a brilloPlanoConteo (el plano solo guarda la distribución). */
  conteoRepartido?: boolean;
  /** Solo en pantalla: conteo viejo que todavía está en el plano (para "Pasar conteos a su lugar"). */
  conteoViejo?: Record<string, number>;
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

export const NOMBRE_TIPO: Record<TipoEspacio, string> = { charola: 'Charola', caja: 'Caja', compartimento: 'Compartimento', zona: 'Zona', vidrio: 'Vidrio del piso', busto: 'Busto' };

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

// ---------- Esquina de la caja y Repisa de bustos (dentro del local, junto a la entrada) ----------

export const ID_ESQUINA_CAJA = 'caja';
export const ID_REPISA_BUSTOS = 'bustos';
export const GRUPO_JUNTO = 'Mueble junto a la caja';
export const GRUPO_BAJO = 'Mueble bajo la caja';
export const GRUPOS_ESQUINA = [GRUPO_JUNTO, GRUPO_BAJO];
/** Tipos de espacio que se pueden poner en la Esquina de la caja. */
export const TIPOS_ESQUINA: TipoEspacio[] = ['compartimento', 'zona', 'caja'];
/** Tipos de espacio que se pueden poner en la Repisa de bustos. */
export const TIPOS_BUSTOS: TipoEspacio[] = ['busto', 'zona'];

/** 2 columnas × 4 repisas: Repisa 1 izq / Repisa 1 der … Repisa 4 der. */
function compartimentos2x4(prefijo: string, grupo: string): Espacio[] {
  const r: Espacio[] = [];
  for (let f = 0; f < 4; f++) for (const lado of ['izq', 'der'] as const) {
    r.push({ id: `${prefijo}${f + 1}${lado === 'izq' ? 'i' : 'd'}`, nombre: `Repisa ${f + 1} ${lado}`, tipo: 'compartimento', fila: f, grupo });
  }
  return r;
}

/** Esquina de la caja: Mueble junto a la caja (Superficie + 2×4) y Mueble bajo la caja (2×4). */
export function esquinaCaja(): Mueble {
  const id = ID_ESQUINA_CAJA;
  const superficie: Espacio = { id: `${id}-sup`, nombre: 'Superficie', tipo: 'zona', fila: FILA_ARRIBA, grupo: GRUPO_JUNTO };
  return { id, nombre: 'Esquina de la caja', tipo: 'mueble', lugar: 'caja', espacios: [superficie, ...compartimentos2x4(`${id}-j`, GRUPO_JUNTO), ...compartimentos2x4(`${id}-u`, GRUPO_BAJO)] };
}

/** Repisa de bustos (a lo largo de la entrada): Busto 1 a 7, de izquierda a derecha. */
export function repisaBustos(): Mueble {
  const id = ID_REPISA_BUSTOS;
  return { id, nombre: 'Repisa de bustos', tipo: 'mueble', lugar: 'bustos', espacios: [1, 2, 3, 4, 5, 6, 7].map(n => ({ id: `${id}-b${n}`, nombre: `Busto ${n}`, tipo: 'busto', fila: FILA_ARRIBA })) };
}

/** true si el plano ya tiene la Esquina de la caja Y la Repisa de bustos. */
export const tieneEsquinaCaja = (p: Pick<Plano, 'muebles'>) => p.muebles.some(m => m.lugar === 'caja') && p.muebles.some(m => m.lugar === 'bustos');

/** Grupo con el que la primera versión guardaba los bustos dentro de la Esquina de la caja. */
const GRUPO_BUSTOS_ANTES = 'Repisa de bustos';

/**
 * Agrega a un plano ya guardado la Esquina de la caja y la Repisa de bustos que falten
 * (cada una una sola vez; no toca lo demás ni el conteo). Pura.
 * Si la Esquina guardada aún trae los bustos adentro (primera versión), esos espacios pasan
 * tal cual (mismo id, mismas piezas) a la Repisa de bustos.
 */
export function agregarEsquinaCaja(p: Plano): Plano | string {
  const esquina = p.muebles.find(m => m.lugar === 'caja');
  const viejos = esquina?.espacios.filter(e => e.grupo === GRUPO_BUSTOS_ANTES) ?? [];
  if (esquina && viejos.length && !p.muebles.some(m => m.lugar === 'bustos')) {
    if (p.muebles.some(m => m.id === ID_REPISA_BUSTOS)) return 'Ya hay otro mueble con el id de Repisa de bustos.';
    const repisa: Mueble = { ...repisaBustos(), espacios: viejos.map(({ grupo: _g, ...e }) => e) };
    const muebles = p.muebles.map(m => (m.id === esquina.id ? { ...m, espacios: m.espacios.filter(e => e.grupo !== GRUPO_BUSTOS_ANTES) } : m));
    return { ...p, muebles: [...muebles, repisa] };
  }
  const faltan = [esquinaCaja(), repisaBustos()].filter(n => !p.muebles.some(m => m.lugar === n.lugar));
  if (!faltan.length) return 'La Esquina de la caja y la Repisa de bustos ya están en el plano.';
  const choca = faltan.find(n => p.muebles.some(m => m.id === n.id));
  if (choca) return `Ya hay otro mueble con el id de ${choca.nombre}.`;
  return { ...p, muebles: [...p.muebles, ...faltan] };
}

/** Cómo se nombra un espacio en "¿Dónde está?": "Repisa de bustos › Busto 3", "Esquina de la caja › Mueble bajo la caja › Repisa 2 izq". */
/** Lo que moverPiezas agrega a la bitácora cuando se ubican más piezas que la existencia. */
export const textoUbicadasDeMas = (n: number) => ` (${n} ubicadas de más: pasan de la existencia)`;

export const rutaEspacio = (m: Pick<Mueble, 'nombre'>, e: Pick<Espacio, 'nombre' | 'grupo'>) => `${m.nombre} › ${e.grupo ? `${e.grupo} › ` : ''}${e.nombre}`;

/** Grupos de un mueble en orden (los espacios sin grupo, al final). */
export function gruposDe(m: Mueble): { grupo: string; espacios: Espacio[] }[] {
  const orden: string[] = [];
  m.espacios.forEach(e => { const g = e.grupo ?? ''; if (!orden.includes(g)) orden.push(g); });
  return orden.map(grupo => ({ grupo, espacios: m.espacios.filter(e => (e.grupo ?? '') === grupo) }));
}

/**
 * El local como el diagrama: 10 vitrinas alrededor y el Mueble Morado al centro.
 * La Esquina de la caja y la Repisa de bustos se agregan con el botón de Admin (agregarEsquinaCaja),
 * igual en un plano nuevo que en uno ya guardado.
 */
export function planoInicial(): Plano {
  // Vitrinas 1–4 a la izquierda de abajo hacia arriba, 5–6 arriba y 7–10 a la derecha de arriba hacia abajo.
  const lugares: LugarMueble[] = ['izq-4', 'izq-3', 'izq-2', 'izq-1', 'arriba-izq', 'arriba-der', 'der-1', 'der-2', 'der-3', 'der-4'];
  const vitrinas: Mueble[] = lugares.map((lugar, i) => ({ id: `v${i + 1}`, nombre: `Vitrina ${i + 1}`, tipo: 'vitrina', lugar, espacios: interiorVitrina(`v${i + 1}`) }));
  const morado: Mueble = { id: 'morado', nombre: 'Mueble Morado', tipo: 'mueble', lugar: 'centro', espacios: interiorMuebleMorado('morado') };
  return { muebles: [...vitrinas, morado], conteo: {} };
}

/** Copia sin valores undefined (claves de objetos y elementos de listas, a cualquier profundidad). Firestore los rechaza. */
export function sinIndefinidos<T>(v: T): T {
  if (Array.isArray(v)) return v.filter(x => x !== undefined).map(x => sinIndefinidos(x)) as unknown as T;
  if (v && typeof v === 'object' && Object.getPrototypeOf(v) === Object.prototype) {
    return Object.fromEntries(Object.entries(v as Record<string, unknown>).filter(([, x]) => x !== undefined).map(([k, x]) => [k, sinIndefinidos(x)])) as T;
  }
  return v;
}

/**
 * El plano listo para guardar: sin valores undefined (red de seguridad) y sin lo
 * que solo vive en pantalla (conteoViejo). Se usa en todo lo que escribe el plano.
 */
export function limpiarPlano<T extends Record<string, unknown>>(p: T): T {
  const { conteoViejo: _v, ...resto } = p as T & { conteoViejo?: unknown };
  return sinIndefinidos(resto) as T;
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
      id: String(e.id), nombre: String(e.nombre ?? ''), tipo: (['charola', 'caja', 'compartimento', 'zona', 'vidrio', 'busto'].includes(String(e.tipo)) ? e.tipo : 'charola') as TipoEspacio,
      ...(e.etiqueta ? { etiqueta: String(e.etiqueta) } : {}), fila: Number(e.fila) || 0,
      ...(e.lado === 'izq' || e.lado === 'der' ? { lado: e.lado as Lado } : {}),
      ...(e.grupo ? { grupo: String(e.grupo) } : {})
    }))
  }));
  const repartido = c.conteoRepartido === true;
  const conteo = (!repartido && c.conteo && typeof c.conteo === 'object' ? c.conteo : {}) as Record<string, number>;
  return { muebles: muebles.map(conVidrios), conteo, ...(repartido ? { conteoRepartido: true } : {}), actualizadoEn: c.actualizadoEn as string | undefined, actualizadoPor: c.actualizadoPor as string | undefined };
}

// ---------- Lugares fuera del local (Oficina, Bodega…) ----------

export const esFueraDelLocal = (m: Pick<Mueble, 'lugar' | 'fueraDelLocal'>) => m.lugar === 'extra' && m.fueraDelLocal === true;
/** Esquina de la caja o Repisa de bustos (muebles del local que Admin edita como lugar). */
export const esEsquinaCaja = (m: Pick<Mueble, 'lugar'>) => m.lugar === 'caja' || m.lugar === 'bustos';
/** Muebles que Admin edita con el editor de espacios (renombrar, agregar, quitar solo vacíos). */
export const seEditaComoLugar = (m: Pick<Mueble, 'lugar' | 'fueraDelLocal'>) => esFueraDelLocal(m) || esEsquinaCaja(m);
export const tiposPermitidos = (m: Pick<Mueble, 'lugar' | 'fueraDelLocal'>): TipoEspacio[] => (m.lugar === 'caja' ? TIPOS_ESQUINA : m.lugar === 'bustos' ? TIPOS_BUSTOS : TIPOS_FUERA);
/** Tipos de espacio para un lugar fuera del local. */
export const TIPOS_FUERA: TipoEspacio[] = ['caja', 'zona', 'compartimento'];
export interface EspacioFuera { id?: string; nombre: string; tipo: TipoEspacio; /** Solo en la Esquina de la caja. */ grupo?: string }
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
  const actualM = d.id ? p.muebles.find(m => m.id === d.id) : undefined;
  const permitidos = actualM ? tiposPermitidos(actualM) : TIPOS_FUERA;
  if (espacios.some(e => !permitidos.includes(e.tipo))) {
    const nombres = permitidos.map(t => NOMBRE_TIPO[t].toLowerCase());
    return `El tipo de espacio debe ser ${nombres.slice(0, -1).join(', ')} o ${nombres[nombres.length - 1]}.`;
  }
  // Sin repetir dentro del mismo grupo (en la Esquina, "Repisa 1 izq" está en los dos muebles).
  const nombres = espacios.map(e => `${e.grupo ?? ''}|${e.nombre.toLowerCase()}`);
  const repetido = nombres.find((n, i) => nombres.indexOf(n) !== i);
  if (repetido) return `Hay dos espacios que se llaman ${espacios[nombres.indexOf(repetido)].nombre}.`;
  const actual = d.id ? p.muebles.find(m => m.id === d.id) : undefined;
  if (d.id && (!actual || !seEditaComoLugar(actual))) return 'Ese lugar ya no existe.';
  if (actual) {
    const quedan = new Set(espacios.filter(e => e.id).map(e => e.id));
    const conCosas = actual.espacios.filter(e => !quedan.has(e.id) && ((p.conteo[e.id] ?? 0) > 0 || conPiezas.has(e.id)));
    if (conCosas.length) return `No se puede quitar ${conCosas.map(e => e.nombre).join(', ')}: tiene piezas. Muévelas a otro lugar primero.`;
  }
  const esquina = !!actual && esEsquinaCaja(actual);
  const lista: Espacio[] = [];
  espacios.forEach(e => {
    const previo = e.id ? actual?.espacios.find(x => x.id === e.id) : undefined;
    if (previo) { lista.push({ ...previo, nombre: e.nombre, tipo: e.tipo, ...(esquina && e.grupo ? { grupo: e.grupo } : {}) }); return; }
    if (!esquina) { lista.push({ id: nuevoIdEspacio(), nombre: e.nombre, tipo: e.tipo, fila: 0 }); return; }
    // Esquina de la caja (con grupo) o Repisa de bustos: bustos y zonas arriba; compartimentos de 2 en 2 por repisa.
    const grupo = actual!.lugar !== 'caja' ? undefined : e.grupo && GRUPOS_ESQUINA.includes(e.grupo) ? e.grupo : GRUPO_JUNTO;
    let fila = FILA_ARRIBA;
    if (e.tipo === 'compartimento' || e.tipo === 'caja') {
      const filas = lista.filter(x => x.grupo === grupo && x.fila !== FILA_ARRIBA).map(x => x.fila);
      const ultima = filas.length ? Math.max(...filas) : -1;
      fila = ultima >= 0 && lista.filter(x => x.grupo === grupo && x.fila === ultima).length < 2 ? ultima : ultima + 1;
    }
    lista.push({ id: nuevoIdEspacio(), nombre: e.nombre, tipo: e.tipo, fila, ...(grupo ? { grupo } : {}) });
  });
  if (actual) return { ...p, muebles: p.muebles.map(m => (m.id === actual.id ? { ...m, nombre, espacios: lista } : m)) };
  const mueble: Mueble = { id: nuevoIdLugar(), nombre, tipo: 'mueble', lugar: 'extra', fueraDelLocal: true, espacios: lista };
  return { ...p, muebles: [...p.muebles, mueble] };
}

/** Quita un lugar fuera del local completo (solo si todos sus espacios están vacíos). Pura. */
export function quitarLugarFuera(p: Plano, id: string, conPiezas: Set<string> = new Set()): Plano | string {
  const m = p.muebles.find(x => x.id === id);
  if (!m || !esFueraDelLocal(m)) return 'Ese lugar ya no existe.'; // la Esquina de la caja no se quita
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

// ---------- Mueble Morado viejo (sin lados): separar izquierdo y derecho ----------
// Los planos creados antes de los dos lados tienen "Parte de arriba" y espacios
// SIN `lado`: los dos lados del dibujo abrían el mismo interior.

/** ¿Es un mueble de dos lados (Mueble Morado) que todavía no tiene lados? */
export const puedeSepararLados = (m: Mueble) =>
  m.tipo === 'mueble' && m.lugar === 'centro' && !m.fueraDelLocal && !conLados(m) && m.espacios.some(e => e.fila !== FILA_ARRIBA && e.tipo !== 'zona');

/** "Espacio 3", "Compartimento 3", "Izquierda 3" o vacío: nombre genérico que se puede cambiar. */
const NOMBRE_GENERICO = /^\s*(espacio|compartimento|izquierda|derecha)?\s*\d*\s*$/i;

/** Los espacios que se separan (todo menos la parte de arriba), en orden: repisa y posición. */
const espaciosDeLado = (m: Mueble) => m.espacios.filter(e => e.fila !== FILA_ARRIBA && e.tipo !== 'zona');

/** Cómo quedaría (vista previa): arriba compartida, izquierda con lo de siempre, derecha nueva vacía. */
export function resumenSepararLados(p: Plano, m: Mueble): { arriba: number; izquierda: number; piezasIzquierda: number; derecha: number } {
  const lado = espaciosDeLado(m);
  return {
    arriba: m.espacios.length - lado.length,
    izquierda: lado.length,
    piezasIzquierda: lado.reduce((s, e) => s + (p.conteo[e.id] ?? 0), 0),
    derecha: lado.length
  };
}

/**
 * Separa el Mueble Morado viejo en dos lados. Pura.
 * - La parte de arriba (zona) se queda igual, sin lado (compartida).
 * - Los espacios que ya existen (mismos ids y piezas) pasan al lado izquierdo;
 *   los de nombre genérico se llaman "Izquierda N" y los de nombre propio se respetan.
 * - Se crean los mismos en el lado derecho (mismo tipo y fila), ids nuevos, "Derecha N", vacíos.
 * No toca el conteo ni las ubicaciones: los ids de la izquierda no cambian.
 */
export function separarLados(p: Plano, muebleId: string, nuevo: (prefijo: string) => string = nuevoId): Plano | string {
  const m = p.muebles.find(x => x.id === muebleId);
  if (!m) return 'Ese mueble ya no existe.';
  if (conLados(m)) return `${m.nombre} ya tiene lado izquierdo y derecho.`;
  if (!puedeSepararLados(m)) return `${m.nombre} no se puede separar en dos lados.`;
  const lado = espaciosDeLado(m);
  const n = new Map(lado.map((e, i) => [e.id, i + 1]));
  const izq = (e: Espacio): Espacio => ({ ...e, lado: 'izq', nombre: NOMBRE_GENERICO.test(e.nombre) ? `Izquierda ${n.get(e.id)}` : e.nombre });
  const usados = new Set(p.muebles.flatMap(x => x.espacios.map(e => e.id)));
  const der: Espacio[] = lado.map(e => {
    let id = nuevo(`${m.id}-der`);
    while (usados.has(id)) id = nuevo(`${m.id}-der`);
    usados.add(id);
    return { id, nombre: `Derecha ${n.get(e.id)}`, tipo: e.tipo, fila: e.fila, lado: 'der' };
  });
  const espacios = [...m.espacios.map(e => (n.has(e.id) ? izq(e) : e)), ...der];
  return { ...p, muebles: p.muebles.map(x => (x.id === m.id ? { ...m, espacios } : x)) };
}

/**
 * Para contar (Revisión del inventario): repisas con su nombre. Con lados:
 * Arriba (compartida), luego Izquierda · Piso N y Derecha · Piso N, igual que Vitrinas.
 */
export function filasParaContar(m: Mueble): { clave: string; nombre: string; espacios: Espacio[] }[] {
  const nombre = (fila: number, piso: number) => (fila === FILA_ARRIBA ? 'Arriba' : fila === FILA_ABAJO ? 'Abajo' : `Piso ${piso}`);
  const conNombres = (filas: { fila: number; espacios: Espacio[] }[], pre: string, clave: string) => {
    let piso = 0;
    return filas.map(f => {
      if (f.fila !== FILA_ARRIBA && f.fila !== FILA_ABAJO) piso++;
      return { clave: `${clave}${f.fila}`, nombre: `${pre}${nombre(f.fila, piso)}`, espacios: f.espacios };
    });
  };
  if (!conLados(m)) return conNombres(filasDe(m), '', '');
  const sinLado = filasDe({ ...m, espacios: m.espacios.filter(e => !e.lado) });
  return [
    ...conNombres(sinLado.filter(f => f.fila === FILA_ARRIBA), '', ''),
    ...conNombres(filasDe(m, 'izq'), 'Izquierda · ', 'izq'),
    ...conNombres(filasDe(m, 'der'), 'Derecha · ', 'der'),
    ...conNombres(sinLado.filter(f => f.fila !== FILA_ARRIBA), '', 'otro')
  ];
}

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
