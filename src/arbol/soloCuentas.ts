// El árbol solo con personas que tienen cuenta de la página (personas/).
// La "cuenta" de un miembro es la misma que usa "Personas del árbol":
// portalPersonaId que apunta a una cuenta que existe.
//  - Vista "Árbol completo": las personas sin cuenta no se muestran y su
//    equipo cuelga de su líder con cuenta más cercana (solo en la vista).
//  - "Borrar personas sin cuenta": la lista, las casillas, el respaldo y el
//    borrado (con eliminarPersona de modelo.ts) en un solo guardado.
// No cambia modelo.ts ni puntos.ts; nunca borra cuentas de la página.
import { eliminarPersona, normalizarNombre, puntosPeriodo, sugerirMiembro, type Miembro } from './modelo';
import { sinContrasenas } from './fuente';
import type { CuentaPagina } from './personasArbol';

/** ¿Tiene una cuenta de la página que existe? */
export function cuentaDe(m: Miembro, cuentas: Map<string, CuentaPagina>): CuentaPagina | null {
  const id = String(m.portalPersonaId ?? '').trim();
  return id ? cuentas.get(id) ?? null : null;
}

// ------------------------------------------------------------ Vista

export interface NodoVista {
  miembro: Miembro;
  cuenta: CuentaPagina;
  /** Líder con cuenta más cercana (null = raíz en la vista). */
  padre: string | null;
}

export interface ArbolVisible {
  nodos: NodoVista[];
  porId: Map<string, NodoVista>;
  /** Las personas sin cuenta (no se muestran). */
  ocultas: Miembro[];
  /**
   * Para la vista: copias de los miembros con cuenta, con el NOMBRE y el
   * usuario de la cuenta y el líder visible más cercano. Los puntos son los
   * mismos. Nunca se guardan.
   */
  miembrosVista: Miembro[];
}

/** Las personas con cuenta y, para cada una, su líder con cuenta más cercana (a prueba de ciclos). */
export function arbolVisible(miembros: Miembro[], cuentas: Map<string, CuentaPagina>): ArbolVisible {
  const porIdTodos = new Map(miembros.map(m => [m.id, m]));
  const conCuenta = new Map<string, CuentaPagina>();
  const ocultas: Miembro[] = [];
  for (const m of miembros) {
    const c = cuentaDe(m, cuentas);
    if (c) conCuenta.set(m.id, c);
    else ocultas.push(m);
  }
  const padreVisible = (m: Miembro): string | null => {
    const vistos = new Set([m.id]);
    let id = m.leaderId ?? null;
    while (id && porIdTodos.has(id) && !vistos.has(id)) {
      if (conCuenta.has(id)) return id;
      vistos.add(id);
      id = porIdTodos.get(id)!.leaderId ?? null;
    }
    return null;
  };
  const nodos: NodoVista[] = miembros
    .filter(m => conCuenta.has(m.id))
    .map(m => ({ miembro: m, cuenta: conCuenta.get(m.id)!, padre: padreVisible(m) }));
  const miembrosVista = nodos.map(n => ({
    ...n.miembro,
    fullName: n.cuenta.nombre || n.miembro.fullName,
    clientCode: n.cuenta.usuario || n.miembro.clientCode,
    leaderId: n.padre
  }));
  return { nodos, porId: new Map(nodos.map(n => [n.miembro.id, n])), ocultas, miembrosVista };
}

/** Textos en los que se busca a una persona en la vista: nombre de la cuenta, usuario y membresía. */
export function textosBusquedaVista(n: NodoVista | undefined): string[] {
  if (!n) return [];
  return [n.cuenta.nombre, n.cuenta.usuario, n.miembro.clientCode].map(x => String(x ?? '')).filter(Boolean);
}

/** ¿Coincide la búsqueda (nombre de la cuenta, usuario o membresía)? */
export function coincideVista(n: NodoVista | undefined, busca: string): boolean {
  const q = normalizarNombre(busca);
  const qU = busca.trim().toUpperCase();
  if (!n || (!q && !qU)) return false;
  return (!!q && normalizarNombre(n.cuenta.nombre).includes(q)) || (!!qU && [n.cuenta.usuario, n.miembro.clientCode].some(x => String(x ?? '').toUpperCase().includes(qU)));
}

export const TEXTO_OCULTAS = (n: number) => `${n.toLocaleString('es-MX')} ${n === 1 ? 'persona del árbol no tiene cuenta y no se muestra' : 'personas del árbol no tienen cuenta y no se muestran'}.`;

// ------------------------------------------------------------ Borrar personas sin cuenta

/** Meses que se muestran en la lista (agosto a diciembre 2026). */
export const MESES_SIN_CUENTA = ['2026-08', '2026-09', '2026-10', '2026-11', '2026-12'];

export const TEXTO_TIENE_PUNTOS = 'Tiene puntos: si la borras se pierden';
export const TEXTO_POSIBLE_REPETIDA = (nombre: string, codigo: string) => `Posible repetida de ${nombre}${codigo ? ` (${codigo})` : ''}. Revisa antes de borrar.`;
export const TEXTO_CONFIRMAR_BORRAR =
  'Se borrarán del árbol. Sus directas pasan a su líder. Sus puntos se pierden y pueden cambiar rangos y comisiones, también de meses pasados. Esto no se puede deshacer fácil.';

export interface FilaSinCuenta {
  miembro: Miembro;
  lider: Miembro | null;
  directas: number;
  /** P1 + P2 de cada mes de MESES_SIN_CUENTA. */
  porMes: { mk: string; puntos: number }[];
  total: number;
  tienePuntos: boolean;
  /** Alguien CON cuenta que se parece (mismo nombre o muy parecido). */
  posibleRepetida: { miembro: Miembro; cuenta: CuentaPagina } | null;
}

/**
 * Busca a alguien con cuenta que se parezca: mismo nombre (normalizado) o
 * parecido con sugerirMiembro, contra el nombre en el árbol y el de la cuenta.
 */
function parecidaConCuenta(m: Miembro, conCuenta: NodoVista[]): FilaSinCuenta['posibleRepetida'] {
  const n = normalizarNombre(m.fullName);
  if (!n) return null;
  const igual = conCuenta.find(x => normalizarNombre(x.miembro.fullName) === n || normalizarNombre(x.cuenta.nombre) === n);
  if (igual) return { miembro: igual.miembro, cuenta: igual.cuenta };
  const porArbol = sugerirMiembro(conCuenta.map(x => x.miembro), m.fullName);
  if (porArbol) return { miembro: porArbol, cuenta: conCuenta.find(x => x.miembro.id === porArbol.id)!.cuenta };
  // Mismo criterio, contra el nombre de la cuenta (copias: nada se cambia).
  const comoCuenta = conCuenta.map(x => ({ ...x.miembro, fullName: x.cuenta.nombre }));
  const porCuenta = sugerirMiembro(comoCuenta, m.fullName);
  if (porCuenta) { const x = conCuenta.find(y => y.miembro.id === porCuenta.id)!; return { miembro: x.miembro, cuenta: x.cuenta }; }
  return null;
}

/** Una fila por persona sin cuenta, ordenadas por nombre. */
export function filasSinCuenta(miembros: Miembro[], cuentas: Map<string, CuentaPagina>): FilaSinCuenta[] {
  const porId = new Map(miembros.map(m => [m.id, m]));
  const { nodos, ocultas } = arbolVisible(miembros, cuentas);
  return ocultas
    .map(m => {
      const porMes = MESES_SIN_CUENTA.map(mk => { const p = puntosPeriodo(m, mk); return { mk, puntos: (p.p1 || 0) + (p.p2 || 0) }; });
      const total = porMes.reduce((s, x) => s + x.puntos, 0);
      return {
        miembro: m,
        lider: m.leaderId ? porId.get(m.leaderId) ?? null : null,
        directas: miembros.filter(x => x.leaderId === m.id && x.id !== m.id).length,
        porMes,
        total,
        tienePuntos: porMes.some(x => x.puntos !== 0),
        posibleRepetida: parecidaConCuenta(m, nodos)
      };
    })
    .sort((a, b) => normalizarNombre(a.miembro.fullName).localeCompare(normalizarNombre(b.miembro.fullName)));
}

/** Las que no tienen puntos ni posible repetida (para "Marcar las que no tienen puntos ni posible repetida"). */
export function idsSeguras(filas: FilaSinCuenta[]): Set<string> {
  return new Set(filas.filter(f => !f.tienePuntos && !f.posibleRepetida).map(f => f.miembro.id));
}

/** Nombre del respaldo, con la fecha y hora local: respaldo-arbol-AAAA-MM-DD-HHMM.json */
export function nombreRespaldo(ahora = new Date()): string {
  const d = (n: number) => String(n).padStart(2, '0');
  return `respaldo-arbol-${ahora.getFullYear()}-${d(ahora.getMonth() + 1)}-${d(ahora.getDate())}-${d(ahora.getHours())}${d(ahora.getMinutes())}.json`;
}

/** El árbol completo tal como está (sin contraseñas de vista, como en la Firebase de MW). */
export function contenidoRespaldo(miembros: Miembro[]): string {
  return JSON.stringify(sinContrasenas(miembros), null, 2);
}

/** Baja un archivo en el navegador. Lanza un error si no se puede. */
export function descargarArchivo(nombre: string, texto: string, tipo = 'application/json'): void {
  const url = URL.createObjectURL(new Blob([texto], { type: tipo }));
  try {
    const a = document.createElement('a');
    a.href = url;
    a.download = nombre;
    document.body.appendChild(a);
    a.click();
    a.remove();
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}

export interface ResultadoBorrado {
  borradas: Miembro[];
  /** Las que se saltaron al guardar (ya tienen cuenta o ya no existen). */
  saltadas: { nombre: string; motivo: string }[];
}

const codigoDe = (m: Miembro) => (m.clientCode ? ` (${m.clientCode})` : '');

/**
 * Lo que se le pasa a cambiarArbol: corre sobre el árbol MÁS RECIENTE. Borra
 * con eliminarPersona a cada persona marcada; se salta a quien ya tenga
 * cuenta o ya no exista. Si eliminarPersona da error, regresa el error y no
 * se guarda nada. "resultado" se llena en cada intento (la transacción puede
 * repetirse).
 */
export function borradoSinCuenta(ids: string[], nombres: Map<string, string>, cuentas: Map<string, CuentaPagina>) {
  const resultado: ResultadoBorrado = { borradas: [], saltadas: [] };
  const cambiar = (l: Miembro[]): string | null => {
    resultado.borradas = [];
    resultado.saltadas = [];
    for (const id of ids) {
      const m = l.find(x => x.id === id);
      if (!m) { resultado.saltadas.push({ nombre: nombres.get(id) ?? id, motivo: 'ya no existe en el árbol' }); continue; }
      if (cuentaDe(m, cuentas)) { resultado.saltadas.push({ nombre: m.fullName, motivo: 'ya tiene cuenta' }); continue; }
      const copia = { ...m };
      const err = eliminarPersona(l, id);
      if (err) return err;
      resultado.borradas.push(copia);
    }
    if (!resultado.borradas.length) return `No se borró a nadie: ${resultado.saltadas.map(s => `${s.nombre} (${s.motivo})`).join(', ')}.`;
    return null;
  };
  const descripcion = () =>
    `Árbol: se borraron ${resultado.borradas.length} persona(s) sin cuenta: ${resultado.borradas.map(m => `${m.fullName}${codigoDe(m)}`).join(', ')}`;
  return { cambiar, descripcion, resultado };
}

export type GuardarBorrado = (cambiar: (l: Miembro[]) => string | null, tipo: 'arbol', accion: 'borrar_sin_cuenta', descripcion: () => string) => Promise<string | null>;

/**
 * Todo el borrado: PRIMERO baja el respaldo (si falla, no borra nada) y
 * luego, en un solo guardado, borra a las marcadas sobre el árbol más
 * reciente.
 */
export async function borrarConRespaldo(o: {
  miembros: Miembro[];
  ids: string[];
  cuentas: Map<string, CuentaPagina>;
  guardar: GuardarBorrado;
  descargar?: (nombre: string, texto: string) => void;
  ahora?: Date;
}): Promise<{ ok: false; error: string } | { ok: true; archivo: string; resultado: ResultadoBorrado; mensaje: string }> {
  if (!o.ids.length) return { ok: false, error: 'Marca al menos a una persona.' };
  const archivo = nombreRespaldo(o.ahora);
  try {
    (o.descargar ?? descargarArchivo)(archivo, contenidoRespaldo(o.miembros));
  } catch {
    return { ok: false, error: 'No se pudo descargar el respaldo del árbol. No se borró nada.' };
  }
  const nombres = new Map(o.miembros.map(m => [m.id, m.fullName]));
  const b = borradoSinCuenta(o.ids, nombres, o.cuentas);
  const err = await o.guardar(b.cambiar, 'arbol', 'borrar_sin_cuenta', b.descripcion);
  if (err) return { ok: false, error: `${err} Se bajó el respaldo ${archivo}, pero no se borró nada.` };
  const n = b.resultado.borradas.length;
  let mensaje = `${n === 1 ? 'Se borró 1 persona' : `Se borraron ${n} personas`}. Respaldo guardado como ${archivo}.`;
  if (b.resultado.saltadas.length) mensaje += ` No se borraron (se saltaron): ${b.resultado.saltadas.map(s => `${s.nombre} (${s.motivo})`).join(', ')}.`;
  return { ok: true, archivo, resultado: b.resultado, mensaje };
}
