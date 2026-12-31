// Plan MW → Árbol → "Personas del árbol": una fila por persona del árbol con
// su cuenta de la página (portalPersonaId). Aquí solo la lógica pura: filas,
// contadores, filtros, el cambio de cuenta y cuántos puntos se mueven.
// Nunca borra personas ni junta registros.
import { buscarPersonaEnArbol, normalizarNombre, pisoPuntos, reasignarLider, subarbol, sugerirMiembro, vincularPersona, type Miembro } from './modelo';
import { INICIO_PUNTOS_BRILLO, puntosDelMesPorPersona, quincenaDe, type CompraParaPuntos } from '../compras/puntos';

/** Lo que se necesita de una cuenta de la página (personas/{id}). */
export interface CuentaPagina { id: string; nombre: string; usuario: string; activa: boolean; /** Su líder en la página (personas/{id}). */ liderId?: string | null; /** emprendedora o lider. */ tipo?: string }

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

// ---------------------------------------------------------------------------
// Cambiar líder (con todo su equipo), igual que "Cambiar de líder" en Editar
// árbol: solo usa reasignarLider y subarbol de modelo.ts. La nueva líder se
// busca por su CUENTA de la página; por dentro es la persona del árbol
// vinculada a esa cuenta (portalPersonaId === id de la cuenta).

export const LIDER_ACTUAL_NINGUNO = 'ninguno (es raíz del árbol)';
export const LIDER_NUEVA_NINGUNO = 'ninguno (ahora es raíz)';
export const TEXTO_OJO_LIDER =
  'Ojo: el árbol no guarda quién era líder en meses pasados. Los rangos y comisiones de meses anteriores también se volverán a calcular con la líder nueva.';
export const TEXTO_CUENTA_FUERA = 'Esta cuenta no está en el árbol. Vincúlala primero con Cambiar cuenta.';
export const MENSAJE_LIDER_CAMBIO = (persona: string) =>
  `La líder de ${persona} cambió mientras tanto (alguien más la movió). No se guardó nada; vuelve a abrir "Cambiar líder".`;
export const MENSAJE_EQUIPO_CAMBIO = (persona: string) =>
  `El equipo de ${persona} cambió mientras tanto. No se guardó nada; vuelve a abrir "Cambiar líder" para ver los números nuevos.`;
export const MENSAJE_VINCULO_CAMBIO = (cuenta: string) =>
  `El vínculo de la cuenta ${cuenta} cambió mientras tanto: ya no está con la misma persona del árbol. No se guardó nada; vuelve a elegir a la nueva líder.`;

/** Quiénes NO pueden ser su nueva líder: ella misma y todo su equipo. */
export function excluidasComoLider(miembros: Miembro[], id: string): Set<string> {
  return subarbol(miembros, id);
}

/** La persona del árbol vinculada a esa cuenta (portalPersonaId), si hay. */
export function miembroDeCuenta(miembros: Miembro[], cuentaId: string): Miembro | null {
  return cuentaId ? miembros.find(m => m.portalPersonaId === cuentaId) ?? null : null;
}

export interface OpcionLider {
  cuenta: CuentaPagina;
  /** La persona del árbol con esa cuenta; null = la cuenta no está en el árbol (no se puede elegir). */
  miembro: Miembro | null;
  /** El nombre en el árbol es distinto al de la cuenta. */
  nombreDistinto: boolean;
  /** Ya es su líder actual. */
  esActual: boolean;
}

/**
 * Cuentas activas para "Nueva líder", buscadas por nombre de la cuenta, usuario
 * o código (de la persona del árbol). No salen la cuenta de la persona ni las
 * de su equipo. Las que no están en el árbol salen, pero no se pueden elegir.
 */
export function cuentasParaLider(miembros: Miembro[], personaId: string, cuentas: CuentaPagina[], busca = ''): OpcionLider[] {
  const fuera = excluidasComoLider(miembros, personaId);
  const lider = miembros.find(m => m.id === personaId)?.leaderId ?? null;
  const q = normalizarNombre(busca);
  const qU = busca.trim().toUpperCase();
  return cuentas
    .filter(c => c.activa)
    .map(c => {
      const miembro = miembroDeCuenta(miembros, c.id);
      return { cuenta: c, miembro, nombreDistinto: !!miembro && normalizarNombre(miembro.fullName) !== normalizarNombre(c.nombre), esActual: !!miembro && miembro.id === lider };
    })
    .filter(o => !(o.miembro && fuera.has(o.miembro.id)))
    .filter(o => {
      if (!q && !qU) return true;
      const codigos = [o.cuenta.usuario, o.miembro?.clientCode].map(x => String(x ?? '').toUpperCase());
      return (!!q && normalizarNombre(o.cuenta.nombre).includes(q)) || (!!qU && codigos.some(x => x.includes(qU)));
    })
    .sort((a, b) => Number(!!b.miembro) - Number(!!a.miembro) || normalizarNombre(a.cuenta.nombre).localeCompare(normalizarNombre(b.cuenta.nombre)));
}

export interface ResumenLider {
  persona: Miembro;
  actual: Miembro | null;
  /** La persona del árbol que será su líder (null = queda como raíz). */
  nueva: Miembro | null;
  /** La cuenta elegida para la nueva líder (null = queda como raíz). */
  cuentaNueva: CuentaPagina | null;
  /** Personas debajo de ella, en todos los niveles (sin contarla). */
  equipoTotal: number;
  /** Sus directas. */
  equipoDirectas: number;
}

/**
 * Lo que pasará al cambiarle la líder a la persona de la CUENTA elegida
 * (cuentaId vacío = dejar sin líder). Simulado con reasignarLider sobre una
 * copia: no escribe nada.
 *
 * miembroEsperado: la persona del árbol que tenía esa cuenta cuando se eligió
 * en la lista. Si ahora la cuenta está con otra persona (o con nadie), no se
 * cambia en silencio a otra líder: regresa el error.
 */
export function resumenCambioLider(
  miembros: Miembro[],
  id: string,
  cuentaId: string | null,
  cuentas: Map<string, CuentaPagina>,
  miembroEsperado?: string
): ResumenLider | string {
  const persona = miembros.find(m => m.id === id);
  if (!persona) return 'Esa persona ya no existe en el árbol.';
  let cuentaNueva: CuentaPagina | null = null;
  let nueva: Miembro | null = null;
  if (cuentaId) {
    cuentaNueva = cuentas.get(cuentaId) ?? null;
    if (!cuentaNueva || !cuentaNueva.activa) return 'Esa cuenta ya no está activa en la página.';
    nueva = miembroDeCuenta(miembros, cuentaId);
    if (miembroEsperado !== undefined && nueva?.id !== miembroEsperado) return MENSAJE_VINCULO_CAMBIO(cuentaNueva.nombre);
    if (!nueva) return TEXTO_CUENTA_FUERA;
  }
  if ((persona.leaderId ?? null) === (nueva?.id ?? null)) return 'Esa ya es su líder: no hay nada que cambiar.';
  const err = reasignarLider(miembros.map(m => ({ ...m })), id, nueva?.id ?? null);
  if (err) return err;
  return {
    persona,
    actual: persona.leaderId ? miembros.find(m => m.id === persona.leaderId) ?? null : null,
    nueva,
    cuentaNueva,
    equipoTotal: subarbol(miembros, id).size - 1,
    equipoDirectas: miembros.filter(m => m.leaderId === id && m.id !== id).length
  };
}

/** Cómo se nombra a la nueva líder: el nombre de la cuenta y, si es otro, el del árbol. */
function nombreNueva(r: ResumenLider): string {
  if (!r.nueva) return LIDER_NUEVA_NINGUNO;
  if (!r.cuentaNueva) return r.nueva.fullName;
  return normalizarNombre(r.cuentaNueva.nombre) === normalizarNombre(r.nueva.fullName)
    ? r.cuentaNueva.nombre
    : `${r.cuentaNueva.nombre} (en el árbol: ${r.nueva.fullName})`;
}

/** Los textos de la confirmación. */
export function textosCambioLider(r: ResumenLider): { pasa: string; equipo: string | null } {
  return {
    pasa: `${r.persona.fullName} pasará de ${r.actual?.fullName ?? LIDER_ACTUAL_NINGUNO} a ${nombreNueva(r)}.`,
    equipo: r.equipoTotal ? `Su equipo (${r.equipoTotal.toLocaleString('es-MX')} personas en total, ${r.equipoDirectas.toLocaleString('es-MX')} directas) se va con ella.` : null
  };
}

/**
 * Justo antes de guardar, con las cuentas más recientes: la cuenta elegida
 * sigue activa y vinculada a la misma persona del árbol.
 */
export function revisarAntesDeGuardarLider(r: ResumenLider, miembros: Miembro[], cuentas: Map<string, CuentaPagina>): string | null {
  if (r.cuentaNueva && r.nueva) {
    const c = cuentas.get(r.cuentaNueva.id);
    if (!c || !c.activa) return MENSAJE_VINCULO_CAMBIO(r.cuentaNueva.nombre);
  }
  return revisarCambioLiderEn(miembros, r);
}

/**
 * Vuelve a revisar TODO el cambio contra un árbol (el de la transacción al
 * guardar): que la persona siga ahí, con la misma líder y el mismo equipo
 * que se mostraron en la confirmación, que la cuenta siga con la misma
 * persona y que la nueva líder no esté en su equipo. No escribe nada.
 */
export function revisarCambioLiderEn(l: Miembro[], r: ResumenLider): string | null {
  const p = l.find(m => m.id === r.persona.id);
  if (!p) return 'Esa persona ya no existe en el árbol.';
  if ((p.leaderId ?? null) !== (r.actual?.id ?? null)) return MENSAJE_LIDER_CAMBIO(r.persona.fullName);
  const destino = r.nueva?.id ?? null;
  if (destino) {
    if (!l.some(m => m.id === destino)) return 'Esa líder ya no está en el árbol.';
    if (r.cuentaNueva && miembroDeCuenta(l, r.cuentaNueva.id)?.id !== destino) return MENSAJE_VINCULO_CAMBIO(r.cuentaNueva.nombre);
  }
  const equipo = subarbol(l, r.persona.id);
  if (destino && equipo.has(destino)) return 'No puedes elegir a alguien de su propio equipo como su nuevo líder (crearía un ciclo).';
  const directas = l.filter(m => m.leaderId === r.persona.id && m.id !== r.persona.id).length;
  if (equipo.size - 1 !== r.equipoTotal || directas !== r.equipoDirectas) return MENSAJE_EQUIPO_CAMBIO(r.persona.fullName);
  return null;
}

/**
 * Lo que se le pasa a cambiarArbol: corre sobre el árbol MÁS RECIENTE (dentro
 * de la transacción). Ahí revisa todo otra vez con revisarCambioLiderEn (la
 * persona, su líder, su equipo, la cuenta y el ciclo) y reasignarLider revisa
 * lo suyo; si algo falla regresa el error y no se guarda nada.
 * reasignarLider recibe el id del miembro.
 */
export function guardadoCambioLider(r: ResumenLider): { cambiar: (l: Miembro[]) => string | null; accion: 'cambiar_lider'; descripcion: string } {
  const destino = r.nueva?.id ?? null;
  return {
    cambiar: l => {
      const err = revisarCambioLiderEn(l, r);
      if (err) return err;
      return reasignarLider(l, r.persona.id, destino);
    },
    accion: 'cambiar_lider',
    descripcion: `Árbol: ${r.persona.fullName} ahora depende de ${nombreNueva(r)}`
  };
}

/** Cuentas activas de la página que no están en el árbol (ni ligadas, ni por membresía o nombre). */
export function cuentasFueraDelArbol(miembros: Miembro[], cuentas: Map<string, CuentaPagina>): CuentaPagina[] {
  return [...cuentas.values()]
    .filter(c => c.activa && !buscarPersonaEnArbol(miembros, { id: c.id, usuario: c.usuario, nombre: c.nombre }))
    .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
}
