// Plan MW con los datos del árbol de equipo (la verdad para rangos,
// comisiones y boletos): quién está cerca de subir de rango, quién subió en
// el mes, el bono por rango de la primera vez que se logra y el vínculo de
// cada persona del árbol con su cuenta de la página.
import {
  buscarPersonaEnArbol,
  comisionesDelMes,
  fijarPaseRango,
  lideres,
  mesAnterior,
  mesSiguiente,
  RANGO_POR_KEY,
  ORDEN_RANGO,
  RANGOS,
  rangoDelMes,
  rangoHistorico,
  type InfoRango,
  type Miembro,
  type Rango,
  type RangoKey
} from './modelo';

export interface Requisito { nombre: string; lleva: number; meta: number; ok: boolean; dinero: boolean; /** Desglose por periodo (texto chico). */ detalle?: string }

export interface ProximoRango {
  lider: Miembro;
  actual: Rango;
  siguiente: Rango;
  requisitos: Requisito[];
  /** Promedio de lo cumplido de cada requisito (0–100). */
  progresoPct: number;
  /** Ya cumple todo para el siguiente rango. */
  listo: boolean;
  info: InfoRango;
}

const ascendente = RANGOS.slice().reverse(); // plata, oro, diamante, corona

/** El rango que sigue al que logra en el mes (null si ya es Corona). */
export function rangoSiguiente(k: RangoKey): Rango | null {
  return ascendente.find(r => ORDEN_RANGO[r.key] > ORDEN_RANGO[k]) ?? null;
}

export function requisitosPara(info: InfoRango, r: Rango): Requisito[] {
  const e = info.evaluaciones.find(x => x.rango.key === r.key)!;
  if (info.mensual) {
    // Plan 2027: todo se mide en el mes completo (sin P1/P2).
    return [
      { nombre: 'Producción válida del equipo (mes)', lleva: info.validaMes, meta: r.produccion, ok: e.okProduccion, dinero: true },
      { nombre: 'Activas (al mes)', lleva: info.activas, meta: r.activas, ok: e.okActivas, dinero: false },
      { nombre: 'Calificadas (al mes)', lleva: info.calificadas, meta: r.calificadas, ok: e.okCalificadas, dinero: false },
      { nombre: 'Compra de la líder (mes)', lleva: e.valorCompra, meta: e.rango.compraLider, ok: e.okCompra, dinero: true }
    ];
  }
  return [
    { nombre: 'Producción válida del equipo', lleva: info.validaMes, meta: r.produccion, ok: e.okProduccion, dinero: true },
    { nombre: 'Activas (al mes)', lleva: info.activas, meta: r.activas, ok: e.okActivas, dinero: false, detalle: `≥500 sumando el mes · compraron en P1: ${info.activasP1} · en P2: ${info.activasP2}` },
    { nombre: 'Calificadas (cada periodo)', lleva: info.calificadas, meta: r.calificadas, ok: e.okCalificadas, dinero: false, detalle: `P1: ${info.calificadasP1} · P2: ${info.calificadasP2}` },
    { nombre: e.soloUnPeriodo ? 'Compra de la líder (una quincena)' : 'Compra de la líder (cada quincena)', lleva: e.valorCompra, meta: r.compraLider, ok: e.okCompra, dinero: true }
  ];
}

/** Cada líder con su rango del mes y lo que le falta para el siguiente, de la más cercana a la más lejana. */
export function proximosRangos(miembros: Miembro[], mk: string): ProximoRango[] {
  const lista: ProximoRango[] = [];
  for (const lider of lideres(miembros)) {
    const info = rangoDelMes(miembros, lider.id, mk);
    const siguiente = rangoSiguiente(info.rango.key);
    if (!siguiente) continue;
    const requisitos = requisitosPara(info, siguiente);
    const progresoPct = Math.round((requisitos.reduce((s, q) => s + Math.min(1, q.meta ? q.lleva / q.meta : 1), 0) / requisitos.length) * 100);
    lista.push({ lider, actual: info.rango, siguiente, requisitos, progresoPct, listo: requisitos.every(q => q.ok), info });
  }
  return lista.sort((a, b) => b.progresoPct - a.progresoPct || a.lider.fullName.localeCompare(b.lider.fullName));
}

export interface Logro { lider: Miembro; antes: Rango; ahora: Rango; primeraVez: boolean }

/** Líderes que en el mes lograron un rango mayor al del mes anterior (y si es la primera vez que lo logran). */
export function logrosDelMes(miembros: Miembro[], mk: string): Logro[] {
  const anterior = mesAnterior(mk);
  const out: Logro[] = [];
  for (const lider of lideres(miembros)) {
    const ahora = rangoDelMes(miembros, lider.id, mk).rango;
    const antes = rangoDelMes(miembros, lider.id, anterior).rango;
    if (ORDEN_RANGO[ahora.key] <= ORDEN_RANGO[antes.key]) continue;
    const mejorAntes = rangoHistorico(miembros, lider.id, anterior);
    out.push({ lider, antes, ahora, primeraVez: ORDEN_RANGO[ahora.key] > ORDEN_RANGO[mejorAntes.key] });
  }
  return out.sort((a, b) => ORDEN_RANGO[b.ahora.key] - ORDEN_RANGO[a.ahora.key] || a.lider.fullName.localeCompare(b.lider.fullName));
}

/** El rango que la líder logró por PRIMERA VEZ en ese mes (para el bono por rango), o null. */
export function ascensoPrimeraVez(miembros: Miembro[], liderId: string, mk: string): Rango | null {
  const ahora = rangoDelMes(miembros, liderId, mk).rango;
  if (ahora.key === 'sinRango') return null;
  const mejorAntes = rangoHistorico(miembros, liderId, mesAnterior(mk));
  return ORDEN_RANGO[ahora.key] > ORDEN_RANGO[mejorAntes.key] ? ahora : null;
}

export interface AscensoPorConfirmar<P> { persona: P; lider: Miembro; registrado: string; nuevo: string; motivo: string }

const A_PAGINA: Record<RangoKey, string> = { sinRango: 'sin_rango', plata: 'plata', oro: 'oro', diamante: 'diamante', corona: 'corona' };
const ORDEN_PAGINA = ['sin_rango', 'plata', 'oro', 'diamante', 'corona'];

/**
 * Líderes cuyo rango registrado en la página es menor al que ya lograron en el
 * árbol (en alguno de `meses`) o al que la página dejó pendiente: son las que
 * la página avisa con "cumple los requisitos para subir… confirma su ascenso".
 */
export function ascensosPorConfirmar<P extends PersonaParaVinculo & { tipo?: string; rangoActualKey?: string; ascensoPendiente?: { rangoKey: string } | null }>(
  miembros: Miembro[], personas: P[], meses: string[]
): AscensoPorConfirmar<P>[] {
  const out: AscensoPorConfirmar<P>[] = [];
  for (const [miembroId, persona] of personasPorMiembro(miembros, personas)) {
    if (persona.tipo !== 'lider' || persona.estado === 'inactiva' || persona.estado === 'baja') continue;
    const lider = miembros.find(m => m.id === miembroId)!;
    const registrado = persona.rangoActualKey || 'sin_rango';
    let nuevo = registrado;
    let motivo = '';
    for (const mk of meses) {
      const k = A_PAGINA[rangoDelMes(miembros, miembroId, mk).rango.key];
      if (ORDEN_PAGINA.indexOf(k) > ORDEN_PAGINA.indexOf(nuevo)) { nuevo = k; motivo = `Lo logró en el árbol (${mk})`; }
    }
    const pend = persona.ascensoPendiente?.rangoKey;
    if (pend && ORDEN_PAGINA.indexOf(pend) > ORDEN_PAGINA.indexOf(nuevo)) { nuevo = pend; motivo = 'Detectado por la página'; }
    if (ORDEN_PAGINA.indexOf(nuevo) > ORDEN_PAGINA.indexOf(registrado)) out.push({ persona, lider, registrado, nuevo, motivo });
  }
  return out.sort((a, b) => a.lider.fullName.localeCompare(b.lider.fullName));
}

interface PersonaParaVinculo { id: string; usuario?: string; nombre?: string; apellidos?: string; estado?: string }

/** miembroId → persona de la página (por vínculo, membresía o nombre, como buscarPersonaEnArbol). */
export function personasPorMiembro<P extends PersonaParaVinculo>(miembros: Miembro[], personas: P[]): Map<string, P> {
  const mapa = new Map<string, P>();
  for (const p of personas) {
    const nombre = [p.nombre, p.apellidos].filter(Boolean).join(' ');
    const r = buscarPersonaEnArbol(miembros, { id: p.id, usuario: p.usuario, nombre });
    if (r && !mapa.has(r.miembro.id)) mapa.set(r.miembro.id, p);
  }
  return mapa;
}

// ---------- Pase de rango (Admin) ----------

export interface VistaPreviaPase {
  /** Lo que da el cálculo real (sin pase). */
  calculado: Rango;
  /** Lo que le faltó para el rango del pase (requisitos no cumplidos). */
  falto: Requisito[];
  conPase: Rango;
  /** Mes cuyas comisiones cambian (el siguiente). */
  mesComision: string;
  comisionAntes: number;
  comisionDespues: number;
  /** Rango cuyo bono de primera vez se paga con el pase (null = no aplica). */
  bono: Rango | null;
}

/** Rangos que se pueden dar de pase: solo mayores al calculado. */
export function rangosParaPase(miembros: Miembro[], liderId: string, mk: string): Rango[] {
  const calc = rangoDelMes(sinPase(miembros, liderId, mk), liderId, mk).rango;
  return ascendente.filter(r => ORDEN_RANGO[r.key] > ORDEN_RANGO[calc.key]);
}

/** Copia del árbol sin el pase de ese mes (para ver lo calculado de verdad). */
function sinPase(miembros: Miembro[], liderId: string, mk: string): Miembro[] {
  const l = miembros.find(m => m.id === liderId);
  if (!l?.pasesRango?.[mk]) return miembros;
  const copia = miembros.map(m => (m.id === liderId ? { ...m } : m));
  fijarPaseRango(copia, liderId, mk, null);
  return copia;
}

/** Qué cambia con el pase (antes de guardarlo): rango, comisión del mes siguiente y bono. */
export function vistaPreviaPase(miembros: Miembro[], liderId: string, mk: string, rango: RangoKey): VistaPreviaPase {
  const antes = sinPase(miembros, liderId, mk);
  const info = rangoDelMes(antes, liderId, mk);
  const despues = antes.map(m => (m.id === liderId ? { ...m } : m));
  fijarPaseRango(despues, liderId, mk, { rango, motivo: 'vista previa', por: '', en: '' });
  const mesComision = mesSiguiente(mk);
  const r = RANGO_POR_KEY[rango];
  return {
    calculado: info.rango,
    falto: ORDEN_RANGO[rango] > ORDEN_RANGO[info.rango.key] ? requisitosPara(info, info.evaluaciones.find(e => e.rango.key === rango)?.rango ?? r).filter(q => !q.ok) : [],
    conPase: rangoDelMes(despues, liderId, mk).rango,
    mesComision,
    comisionAntes: comisionesDelMes(antes, liderId, mesComision)?.total ?? 0,
    comisionDespues: comisionesDelMes(despues, liderId, mesComision)?.total ?? 0,
    bono: ascensoPrimeraVez(despues, liderId, mk)
  };
}
