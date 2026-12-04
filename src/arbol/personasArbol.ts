// Plan MW → Árbol → "Personas del árbol": una fila por persona del árbol con
// su cuenta de la página (portalPersonaId). Aquí solo la lógica pura: filas,
// contadores, filtros, el cambio de cuenta y cuántos puntos se mueven.
// Nunca borra personas ni junta registros.
import { buscarPersonaEnArbol, normalizarNombre, pisoPuntos, sugerirMiembro, vincularPersona, type Miembro } from './modelo';
import { INICIO_PUNTOS_BRILLO, puntosDelMesPorPersona, quincenaDe, type CompraParaPuntos } from '../compras/puntos';

/** Lo que se necesita de una cuenta de la página (personas/{id}). */
export interface CuentaPagina { id: string; nombre: string; usuario: string; activa: boolean }

export interface FilaPersona {
  miembro: Miembro;
  lider: Miembro | null;
  /** 1 = sin líder en el árbol; 2 = su equipo directo; etc. */
  nivel: number;
  /** La cuenta vinculada, si existe en la página. */
  cuenta: CuentaPagina | null;
  /** Tiene portalPersonaId, pero esa cuenta ya no existe en la página. */
  cuentaPerdida: boolean;
  /** La cuenta y el árbol tienen nombres distintos (normalizarNombre). */
  nombreDistinto: boolean;
}

export type FiltroPersonas = 'todas' | 'sin-cuenta' | 'nombre-distinto' | 'vinculadas';

export interface ContadoresPersonas { total: number; vinculadas: number; sinCuenta: number; nombreDistinto: number }

export const MENSAJE_CUENTA_OCUPADA = (nombre: string) => `Esa cuenta ya está vinculada con ${nombre}. Primero quítale el vínculo.`;

/** Nivel de cada persona (1 = sin líder), a prueba de ciclos. */
function niveles(miembros: Miembro[]): Map<string, number> {
  const porId = new Map(miembros.map(m => [m.id, m]));
  const out = new Map<string, number>();
  const nivelDe = (m: Miembro): number => {
    const ya = out.get(m.id);
    if (ya !== undefined) return ya;
    const vistos = new Set<string>();
    let n = 1;
    let x = m;
    while (x.leaderId && porId.has(x.leaderId) && !vistos.has(x.id)) {
      vistos.add(x.id);
      x = porId.get(x.leaderId)!;
      n++;
    }
    out.set(m.id, n);
    return n;
  };
  miembros.forEach(nivelDe);
  return out;
}

/** Una fila por persona del árbol, ordenadas por nombre. */
export function filasPersonasArbol(miembros: Miembro[], cuentas: Map<string, CuentaPagina>): FilaPersona[] {
  const porId = new Map(miembros.map(m => [m.id, m]));
  const nivel = niveles(miembros);
  return miembros
    .map(m => {
      const id = String(m.portalPersonaId ?? '').trim();
      const cuenta = id ? cuentas.get(id) ?? null : null;
      return {
        miembro: m,
        lider: m.leaderId ? porId.get(m.leaderId) ?? null : null,
        nivel: nivel.get(m.id) ?? 1,
        cuenta,
        cuentaPerdida: !!id && !cuenta,
        nombreDistinto: !!cuenta && normalizarNombre(cuenta.nombre) !== normalizarNombre(m.fullName)
      };
    })
    .sort((a, b) => normalizarNombre(a.miembro.fullName).localeCompare(normalizarNombre(b.miembro.fullName)));
}

export function contarPersonas(filas: FilaPersona[]): ContadoresPersonas {
  return {
    total: filas.length,
    vinculadas: filas.filter(f => f.cuenta).length,
    sinCuenta: filas.filter(f => !f.cuenta).length,
    nombreDistinto: filas.filter(f => f.nombreDistinto).length
  };
}

/** Filtro y buscador (nombre en el árbol o en la cuenta, código o usuario). */
export function filtrarPersonas(filas: FilaPersona[], filtro: FiltroPersonas, busca = ''): FilaPersona[] {
  const q = normalizarNombre(busca);
  const qCodigo = busca.trim().toUpperCase();
  return filas.filter(f => {
    if (filtro === 'sin-cuenta' && f.cuenta) return false;
    if (filtro === 'vinculadas' && !f.cuenta) return false;
    if (filtro === 'nombre-distinto' && !f.nombreDistinto) return false;
    if (!q && !qCodigo) return true;
    const texto = normalizarNombre(`${f.miembro.fullName} ${f.cuenta?.nombre ?? ''}`);
    const codigos = [f.miembro.clientCode, f.cuenta?.usuario].map(x => String(x ?? '').toUpperCase());
    return (!!q && texto.includes(q)) || (!!qCodigo && codigos.some(c => c.includes(qCodigo)));
  });
}

/**
 * Cuentas activas para "Cambiar cuenta", con las parecidas a la persona del
 * árbol primero (nombre idéntico o parecido con el criterio de sugerirMiembro).
 */
export function cuentasParaElegir(miembro: Miembro, cuentas: CuentaPagina[], busca = ''): { cuenta: CuentaPagina; sugerida: boolean }[] {
  const n = normalizarNombre(miembro.fullName);
  const q = normalizarNombre(busca);
  const qU = busca.trim().toUpperCase();
  return cuentas
    .filter(c => c.activa)
    .filter(c => (!q && !qU) || (!!q && normalizarNombre(c.nombre).includes(q)) || (!!qU && c.usuario.toUpperCase().includes(qU)))
    .map(c => ({ cuenta: c, sugerida: normalizarNombre(c.nombre) === n || sugerirMiembro([miembro], c.nombre) === miembro }))
    .sort((a, b) => Number(b.sugerida) - Number(a.sugerida) || normalizarNombre(a.cuenta.nombre).localeCompare(normalizarNombre(b.cuenta.nombre)));
}

/** ¿Con quién (otra persona del árbol) está ya vinculada esa cuenta? */
export function vinculadaCon(miembros: Miembro[], cuentaId: string, excepto?: string): Miembro | null {
  return miembros.find(m => m.id !== excepto && m.portalPersonaId === cuentaId) ?? null;
}

/**
 * Cambia (o quita, con cuentaNueva vacía) la cuenta de una persona del árbol.
 * Una cuenta solo puede estar con UNA persona: si ya está con otra, no hace
 * nada y regresa el error. Usa vincularPersona.
 */
export function cambiarCuenta(miembros: Miembro[], miembroId: string, cuentaNueva: string): string | null {
  const m = miembros.find(x => x.id === miembroId);
  if (!m) return 'Esa persona ya no está en el árbol.';
  if (cuentaNueva) {
    const otra = vinculadaCon(miembros, cuentaNueva, miembroId);
    if (otra) return MENSAJE_CUENTA_OCUPADA(otra.fullName);
    return vincularPersona(miembros, cuentaNueva, miembroId);
  }
  if (!m.portalPersonaId) return 'Esa persona no tiene cuenta vinculada.';
  return vincularPersona(miembros, m.portalPersonaId, '');
}

/** Meses (AAAA-MM) desde diciembre 2026 que tienen compras. */
function mesesConCompras(compras: CompraParaPuntos[]): string[] {
  const s = new Set<string>();
  for (const c of compras) {
    const mk = c.fechaCuenta ? quincenaDe(c.fechaCuenta)?.mk : undefined;
    if (mk && mk >= INICIO_PUNTOS_BRILLO) s.add(mk);
  }
  return [...s].sort();
}

/**
 * Puntos de una cuenta de diciembre 2026 en adelante, como quedarían en el
 * árbol (quincena 1 + quincena 2, con el mismo redondeo). No escribe nada.
 */
export function puntosDesdeDiciembre(compras: CompraParaPuntos[], cuentaId: string): { porMes: { mk: string; puntos: number }[]; total: number } {
  const porMes = mesesConCompras(compras.filter(c => c.personaId === cuentaId)).map(mk => {
    const p = puntosDelMesPorPersona(compras, mk).get(cuentaId);
    return { mk, puntos: p ? (pisoPuntos(p.p1) ?? 0) + (pisoPuntos(p.p2) ?? 0) : 0 };
  });
  return { porMes, total: porMes.reduce((s, x) => s + x.puntos, 0) };
}

export interface ResumenCambio {
  anterior: CuentaPagina | null;
  nueva: CuentaPagina | null;
  /** Puntos de la cuenta anterior que dejan de contar para esta persona. */
  puntosAnterior: number;
  /** Puntos de la cuenta nueva que pasan a esta persona. */
  puntosNueva: number;
  /**
   * La cuenta anterior se le seguiría encontrando a esta misma persona por
   * membresía o por nombre idéntico: sus puntos NO se mueven.
   */
  anteriorSigueAqui: boolean;
}

/** Lo que pasará al cambiar la cuenta, simulado sobre una copia (no escribe nada). */
export function resumenCambio(
  miembros: Miembro[],
  miembroId: string,
  cuentaNueva: string,
  cuentas: Map<string, CuentaPagina>,
  compras: CompraParaPuntos[]
): ResumenCambio | string {
  const m = miembros.find(x => x.id === miembroId);
  if (!m) return 'Esa persona ya no está en el árbol.';
  const copia = miembros.map(x => ({ ...x }));
  const err = cambiarCuenta(copia, miembroId, cuentaNueva);
  if (err) return err;
  const idAnterior = String(m.portalPersonaId ?? '');
  const anterior = idAnterior ? cuentas.get(idAnterior) ?? { id: idAnterior, nombre: '(cuenta que ya no existe)', usuario: '', activa: false } : null;
  const nueva = cuentaNueva ? cuentas.get(cuentaNueva) ?? null : null;
  const destino = anterior ? buscarPersonaEnArbol(copia, { id: anterior.id, usuario: anterior.usuario, nombre: anterior.nombre }) : null;
  const anteriorSigueAqui = !!destino && destino.miembro.id === miembroId;
  return {
    anterior,
    nueva,
    puntosAnterior: anterior && !anteriorSigueAqui && anterior.id !== cuentaNueva ? puntosDesdeDiciembre(compras, anterior.id).total : 0,
    puntosNueva: nueva && nueva.id !== idAnterior ? puntosDesdeDiciembre(compras, nueva.id).total : 0,
    anteriorSigueAqui
  };
}
