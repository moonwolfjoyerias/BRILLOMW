// Árbol del Plan MW igual a las cuentas: la líder de cada persona en el
// árbol (Miembro.leaderId) debe ser la de su cuenta (personas/{id}.liderId).
// Manda la cuenta; si la cuenta no tiene líder, va la líder por omisión
// (brilloConfig/plan.liderPorOmision). Funciones puras: sin Firebase.
// Nunca se tocan personas.liderId, puntos ni compras.
import { comisionesDelMes, lideres, rangoDelMes, reasignarLider, subarbol, type Miembro, type Rango } from './modelo';
import type { Hoja } from '../exportar/xlsx';

export type MotivoDiferencia = 'sin_lider_en_arbol' | 'lider_distinta' | 'cuenta_sin_lider' | 'lider_no_esta_en_arbol' | 'ciclo';

export const TEXTO_MOTIVO: Record<MotivoDiferencia, string> = {
  sin_lider_en_arbol: 'Sin líder en el árbol',
  lider_distinta: 'Líder distinta',
  cuenta_sin_lider: 'Cuenta sin líder (va a la líder por omisión)',
  lider_no_esta_en_arbol: 'Su líder no está en el árbol',
  ciclo: 'Se haría un ciclo'
};

/** Lo mínimo de una cuenta de la página (personas/{id}). */
export interface CuentaParaIgualar { id: string; liderId?: string | null; estado?: string; nombre?: string; usuario?: string; tipo?: string }

export interface Diferencia {
  miembro: Miembro;
  /** Líder que tiene hoy en el árbol (null = nivel 1, sin líder). */
  liderArbolHoy: Miembro | null;
  /** Líder que debe tener (null si no se puede mover o si es la líder por omisión). */
  liderQueDebe: Miembro | null;
  /** personaId de la líder de su cuenta (o de la líder por omisión). */
  liderCuentaId: string | null;
  motivo: MotivoDiferencia;
  /** ¿Se puede mover? (no, si su líder no está en el árbol o se haría un ciclo). */
  movible: boolean;
  /** Nivel en el árbol hoy (1 = sin líder). */
  nivel: number;
  /** Personas de su equipo que se mueven con ella (sin contarla). */
  equipo: number;
}

export interface ResultadoDiferencias {
  diferencias: Diferencia[];
  /** Miembros sin cuenta ligada (no se tocan). */
  sinCuenta: Miembro[];
  /** Miembros cuya cuenta está de baja (no se tocan). */
  deBaja: Miembro[];
}

const esBaja = (c: CuentaParaIgualar) => c.estado === 'baja';

/** Nivel de cada persona (1 = sin líder). */
function niveles(miembros: Miembro[]): Map<string, number> {
  const porId = new Map(miembros.map(m => [m.id, m]));
  const out = new Map<string, number>();
  const nivel = (m: Miembro): number => {
    const ya = out.get(m.id);
    if (ya) return ya;
    let n = 1;
    const vistos = new Set([m.id]);
    for (let x = m.leaderId ? porId.get(m.leaderId) : undefined; x && !vistos.has(x.id); x = x.leaderId ? porId.get(x.leaderId) : undefined) { vistos.add(x.id); n++; }
    out.set(m.id, n);
    return n;
  };
  miembros.forEach(nivel);
  return out;
}

/**
 * Qué líder debe tener cada persona del árbol según su cuenta, y dónde no
 * coincide hoy. Las diferencias "movibles" se pueden igualar con igualarArbol.
 */
export function diferenciasArbolCuentas(miembros: Miembro[], personas: CuentaParaIgualar[], liderPorOmisionId: string | null): ResultadoDiferencias {
  const cuentas = new Map(personas.map(p => [p.id, p]));
  const porCuenta = new Map<string, Miembro>();
  for (const m of miembros) if (m.portalPersonaId && !porCuenta.has(String(m.portalPersonaId))) porCuenta.set(String(m.portalPersonaId), m);
  const porId = new Map(miembros.map(m => [m.id, m]));
  const nivel = niveles(miembros);
  const out: ResultadoDiferencias = { diferencias: [], sinCuenta: [], deBaja: [] };
  for (const m of miembros) {
    const cuenta = m.portalPersonaId ? cuentas.get(String(m.portalPersonaId)) : undefined;
    if (!cuenta) { out.sinCuenta.push(m); continue; }
    if (esBaja(cuenta)) { out.deBaja.push(m); continue; }
    const hoy = m.leaderId ? porId.get(m.leaderId) ?? null : null;
    const base = { miembro: m, liderArbolHoy: hoy, nivel: nivel.get(m.id) ?? 1, get equipo() { return subarbol(miembros, m.id).size - 1; } };
    // La líder por omisión misma queda sin líder (si su cuenta no tiene otra).
    if (cuenta.id === liderPorOmisionId && !cuenta.liderId) {
      if (hoy) out.diferencias.push({ ...base, liderQueDebe: null, liderCuentaId: null, motivo: 'cuenta_sin_lider', movible: true });
      continue;
    }
    const liderCuentaId = cuenta.liderId || liderPorOmisionId || null;
    if (!liderCuentaId) continue; // sin líder en la cuenta y sin líder por omisión: no hay a dónde moverla
    const debe = porCuenta.get(liderCuentaId) ?? null;
    if (debe && hoy && debe.id === hoy.id) continue; // ya coincide
    if (!debe) {
      out.diferencias.push({ ...base, liderQueDebe: null, liderCuentaId, motivo: 'lider_no_esta_en_arbol', movible: false });
      continue;
    }
    const motivo: MotivoDiferencia = !cuenta.liderId ? 'cuenta_sin_lider' : hoy ? 'lider_distinta' : 'sin_lider_en_arbol';
    // ¿Se haría un ciclo? (la nueva líder está en su propio equipo)
    const ciclo = debe.id === m.id || subarbol(miembros, m.id).has(debe.id);
    out.diferencias.push({ ...base, liderQueDebe: debe, liderCuentaId, motivo: ciclo ? 'ciclo' : motivo, movible: !ciclo });
  }
  return out;
}

export interface ResultadoIgualar {
  movidas: { id: string; nombre: string; antes: string | null; despues: string | null }[];
  saltadas: { nombre: string; motivo: string }[];
}

/**
 * Iguala en la lista (la del árbol MÁS RECIENTE, dentro de la transacción) a
 * las personas marcadas, con reasignarLider. Recalcula la diferencia de cada
 * una con esa lista: si ya coincide, ya no es movible o haría un ciclo, se salta.
 */
export function igualarArbol(lista: Miembro[], personas: CuentaParaIgualar[], liderPorOmisionId: string | null, ids: string[], ediciones?: Ediciones): ResultadoIgualar {
  const r: ResultadoIgualar = { movidas: [], saltadas: [] };
  const difs = new Map(diferenciasArbolCuentas(lista, personas, liderPorOmisionId).diferencias.map(d => [d.miembro.id, d]));
  for (const id of ids) {
    const d = difs.get(id);
    const m = lista.find(x => x.id === id);
    const editada = !!ediciones?.has(id);
    if (!m) { r.saltadas.push({ nombre: id, motivo: 'ya no está en el árbol' }); continue; }
    if (!d && !editada) { r.saltadas.push({ nombre: m.fullName, motivo: 'ya coincide con su cuenta' }); continue; }
    if (d && !editada && !d.movible) { r.saltadas.push({ nombre: m.fullName, motivo: TEXTO_MOTIVO[d.motivo] }); continue; }
    // Editada: va con la líder que eligió Admin (reasignarLider revisa que exista y que no haya ciclo).
    const destino = editada ? ediciones!.get(id) ?? null : d!.liderQueDebe?.id ?? null;
    const antes = m.leaderId ?? null;
    if (antes === destino) { if (!editada) r.saltadas.push({ nombre: m.fullName, motivo: 'ya coincide con su cuenta' }); continue; }
    // reasignarLider vuelve a revisar el ciclo con la lista ya cambiada por las anteriores.
    const err = reasignarLider(lista, id, destino);
    if (err) { r.saltadas.push({ nombre: m.fullName, motivo: err }); continue; }
    r.movidas.push({ id, nombre: m.fullName, antes, despues: m.leaderId ?? null });
  }
  return r;
}

/** Regresa la líder que tenía cada persona movida (para "Deshacer"). */
export function deshacerIgualar(lista: Miembro[], movidas: { id: string; antes: string | null }[]): number {
  let n = 0;
  for (const mv of movidas) {
    const m = lista.find(x => x.id === mv.id);
    if (!m) continue;
    if (mv.antes && !lista.some(x => x.id === mv.antes)) continue;
    m.leaderId = mv.antes;
    n++;
  }
  return n;
}

/**
 * Para el día a día (Emprendedoras): la cuenta cambió de líder → la persona
 * del árbol pasa a la líder de su cuenta (o a la líder por omisión si quedó
 * sin líder). Regresa qué se movió y qué no se pudo (su líder no está en el
 * árbol o haría un ciclo). No toca a quien no está en el árbol.
 */
export function seguirCambiosDeCuenta(lista: Miembro[], cambios: { personaId: string; liderId: string | null }[], liderPorOmisionId: string | null): ResultadoIgualar {
  const r: ResultadoIgualar = { movidas: [], saltadas: [] };
  for (const c of cambios) {
    const m = lista.find(x => String(x.portalPersonaId ?? '') === c.personaId);
    if (!m) continue;
    const destinoCuenta = c.liderId || (c.personaId === liderPorOmisionId ? null : liderPorOmisionId);
    const destino = destinoCuenta ? lista.find(x => String(x.portalPersonaId ?? '') === destinoCuenta) ?? null : null;
    if (destinoCuenta && !destino) { r.saltadas.push({ nombre: m.fullName, motivo: TEXTO_MOTIVO.lider_no_esta_en_arbol }); continue; }
    const nuevo = destino?.id ?? null;
    if ((m.leaderId ?? null) === nuevo) continue;
    const antes = m.leaderId ?? null;
    const err = reasignarLider(lista, m.id, nuevo);
    if (err) { r.saltadas.push({ nombre: m.fullName, motivo: err }); continue; }
    r.movidas.push({ id: m.id, nombre: m.fullName, antes, despues: nuevo });
  }
  return r;
}


export interface EfectoLider {
  lider: Miembro;
  mk: string;
  rangoAntes: Rango;
  rangoDespues: Rango;
  comisionAntes: number;
  comisionDespues: number;
  /** Es la líder por omisión (va primero). */
  porOmision: boolean;
}

/**
 * Vista previa: con los mismos cálculos del Plan MW sobre una COPIA del árbol
 * ya igualada, qué líderes cambian de rango o de comisión en esos meses.
 */
export function efectoIgualar(miembros: Miembro[], personas: CuentaParaIgualar[], liderPorOmisionId: string | null, ids: string[], meses: string[], ediciones?: Ediciones): EfectoLider[] {
  if (!ids.length) return [];
  const copia = miembros.map(m => ({ ...m }));
  igualarArbol(copia, personas, liderPorOmisionId, ids, ediciones);
  const candidatas = new Map<string, Miembro>();
  [...lideres(miembros), ...lideres(copia)].forEach(l => candidatas.set(l.id, miembros.find(m => m.id === l.id) ?? l));
  const out: EfectoLider[] = [];
  for (const l of candidatas.values()) {
    for (const mk of meses) {
      const rangoAntes = rangoDelMes(miembros, l.id, mk).rango;
      const rangoDespues = rangoDelMes(copia, l.id, mk).rango;
      const comisionAntes = comisionesDelMes(miembros, l.id, mk)?.total ?? 0;
      const comisionDespues = comisionesDelMes(copia, l.id, mk)?.total ?? 0;
      if (rangoAntes.key === rangoDespues.key && Math.round(comisionAntes * 100) === Math.round(comisionDespues * 100)) continue;
      out.push({ lider: l, mk, rangoAntes, rangoDespues, comisionAntes, comisionDespues, porOmision: !!liderPorOmisionId && l.portalPersonaId === liderPorOmisionId });
    }
  }
  return out.sort((a, b) => Number(b.porOmision) - Number(a.porOmision) || a.lider.fullName.localeCompare(b.lider.fullName, 'es') || b.mk.localeCompare(a.mk));
}

/** La tabla de diferencias para Excel (las mismas columnas que la ventana). */
export function hojaDiferencias(difs: (Diferencia | FilaPlan)[], nombreCuenta: (personaId: string | null) => string): Hoja {
  return {
    nombre: 'Diferencias',
    columnas: [
      { titulo: 'Persona', ancho: 30 }, { titulo: 'Código', ancho: 14, texto: true }, { titulo: 'Líder en el árbol hoy', ancho: 30 },
      { titulo: 'Líder en su cuenta', ancho: 30 }, { titulo: 'Nivel', ancho: 8 }, { titulo: 'Equipo que se mueve con ella', ancho: 16 },
      { titulo: 'Motivo', ancho: 36 }, { titulo: '¿Se puede mover?', ancho: 14 },
      { titulo: 'Líder que va a quedar', ancho: 30 }, { titulo: 'Editada (sí/no)', ancho: 14 }
    ],
    filas: difs.map(d => [
      d.miembro.fullName, d.miembro.clientCode ?? '', d.liderArbolHoy?.fullName ?? 'Sin líder',
      d.liderQueDebe?.fullName ?? nombreCuenta(d.liderCuentaId), d.nivel, d.equipo, TEXTO_MOTIVO[d.motivo], d.movible ? 'Sí' : 'No',
      ('liderElegido' in d ? d.liderElegido : d.liderQueDebe)?.fullName ?? (d.movible ? 'Sin líder' : '—'),
      'editada' in d && d.editada ? 'Sí' : 'No'
    ])
  };
}


// ---------- Editar la líder en la ventana ----------

/** Líder elegida a mano por Admin para cada persona del árbol (miembroId → miembroId de la líder). */
export type Ediciones = Map<string, string | null>;

export interface FilaPlan extends Diferencia {
  /** La líder que va a quedar (en el árbol y en la cuenta). */
  liderElegido: Miembro | null;
  editada: boolean;
  /** Si la cuenta también cambia de líder (solo en las editadas): personas/{id}.liderId antes → después. */
  cuentaCambia: { personaId: string; antes: string | null; despues: string | null } | null;
  /** Por qué no se puede igualar así (ciclo, líder sin cuenta…), o null. */
  problema: string | null;
}

const nombreLider = (m: Miembro) => `${m.fullName}${m.clientCode ? ` · ${m.clientCode}` : ''}`;

/** Líderes que se pueden elegir: tipo líder, en el árbol, con su cuenta activa (y la líder por omisión). */
export function lideresParaElegir(miembros: Miembro[], personas: CuentaParaIgualar[], liderPorOmisionId: string | null): Miembro[] {
  const cuentas = new Map(personas.map(p => [p.id, p]));
  return miembros
    .filter(m => {
      const c = m.portalPersonaId ? cuentas.get(String(m.portalPersonaId)) : undefined;
      return !!c && !esBaja(c) && (c.tipo === 'lider' || c.id === liderPorOmisionId);
    })
    .sort((a, b) => a.fullName.localeCompare(b.fullName, 'es'));
}

export const textoLiderElegible = nombreLider;

/** ¿Poner `liderCuentaId` como líder de la cuenta `personaId` haría un ciclo en las cuentas? */
function cicloEnCuentas(personas: CuentaParaIgualar[], personaId: string, liderCuentaId: string): boolean {
  const porId = new Map(personas.map(p => [p.id, p]));
  const vistos = new Set<string>();
  for (let x: string | null | undefined = liderCuentaId; x && !vistos.has(x); x = porId.get(x)?.liderId) {
    if (x === personaId) return true;
    vistos.add(x);
  }
  return false;
}

/**
 * Las diferencias con la líder que va a quedar en cada renglón: la de la
 * cuenta (o la líder por omisión), o la que eligió Admin. Las editadas se
 * revisan con reasignarLider sobre una copia (ciclo en el árbol) y contra
 * las cuentas (ciclo en las cuentas, líder con cuenta).
 */
export function planIgualar(miembros: Miembro[], personas: CuentaParaIgualar[], liderPorOmisionId: string | null, ediciones: Ediciones = new Map()): FilaPlan[] {
  const cuentas = new Map(personas.map(p => [p.id, p]));
  return diferenciasArbolCuentas(miembros, personas, liderPorOmisionId).diferencias.map((d): FilaPlan => {
    if (!ediciones.has(d.miembro.id)) return { ...d, liderElegido: d.liderQueDebe, editada: false, cuentaCambia: null, problema: d.movible ? null : TEXTO_MOTIVO[d.motivo] };
    const destinoId = ediciones.get(d.miembro.id) ?? null;
    const elegido = destinoId ? miembros.find(m => m.id === destinoId) ?? null : null;
    const cuentaId = String(d.miembro.portalPersonaId ?? '');
    const cuenta = cuentas.get(cuentaId);
    let problema: string | null = null;
    const liderCuenta = elegido?.portalPersonaId ? String(elegido.portalPersonaId) : null;
    if (!elegido) problema = 'Elige a la líder que va a quedar.';
    else if (!liderCuenta) problema = 'Esa líder no tiene cuenta: elige otra.';
    else {
      const copia = miembros.map(m => ({ ...m }));
      problema = reasignarLider(copia, d.miembro.id, elegido.id);
      if (!problema && cicloEnCuentas(personas, cuentaId, liderCuenta)) problema = 'No puede pasar a la rama de alguien que está dentro de su propio equipo.';
    }
    const antes = cuenta?.liderId || null;
    const cuentaCambia = !problema && liderCuenta !== antes ? { personaId: cuentaId, antes, despues: liderCuenta } : null;
    return { ...d, liderElegido: elegido, editada: true, cuentaCambia, problema, movible: !problema, motivo: problema && /ciclo|rama|propio|propia/i.test(problema) ? 'ciclo' : d.motivo };
  });
}

/** "Poner a todas las marcadas con [líder]": la misma líder para todas. */
export function ponerATodas(ediciones: Ediciones, ids: string[], liderId: string): Ediciones {
  const x = new Map(ediciones);
  ids.forEach(id => x.set(id, liderId));
  return x;
}
