// Pasa las compras de BRILLO al árbol de equipo (puntos de cada quincena)
// y al Plan de constancia (compra del mes). Ver compras/puntos.ts.
//
// - Después de cada compra de una e/l (caja, pedido en línea, apartado
//   liquidado o cancelación) se recalcula SOLO esa persona y ese mes.
// - Al abrir BRILLO (Admin/Encargado) y desde Plan MW → "Recalcular puntos"
//   se recalcula el mes completo: así se corrige cualquier compra que se
//   haya confirmado desde la página o sin conexión.
// Los puntos se escriben en el árbol por arbol/fuente.ts (Firebase de MW),
// así que la página y BRILLO ven lo mismo.
import { collection, doc, getDoc, getDocs, query, sistema, where, type Firestore } from '../datos/firestore';
import { COL_COMPRAS } from './modelo';
import { cuentaConBrillo, puntosDelMesPorPersona, quincenaDe, quincenaEmpezo, rangoConsultaMes, type CompraParaPuntos, type PuntosPersona } from './puntos';
import { buscarPersonaEnArbol, pisoPuntos, type Miembro } from '../arbol/modelo';
import { conexionesBrillo, esErrorLecturaArbol, modificarArbol, SIN_CAMBIOS, type Conexiones } from '../arbol/fuente';
import { COL_PLAN } from '../constancia/acciones';
import { normalizarPlan } from '../constancia/plan';

export interface ResultadoSincronizar {
  ok: boolean;
  mensaje: string;
  /** Personas con compras que no se encontraron en el árbol (no suman puntos). */
  sinArbol: string[];
  personas: number;
}

const nombreDe = (d: Record<string, unknown> | undefined) => [d?.nombre, d?.apellidos].filter(Boolean).join(' ').trim();

/** Mes (AAAA-MM) de la tienda de hoy. */
export const mesTiendaHoy = (ahora = new Date()) => quincenaDe(ahora.toISOString())!.mk;

/**
 * Recalcula los puntos y la constancia de un mes. Con `personaId`, solo de
 * esa persona (lee solo sus compras); sin él, de todas.
 */
export async function sincronizarPuntos(db: Firestore, mk: string, opciones: { personaId?: string; ahora?: Date; conexiones?: Conexiones } = {}): Promise<ResultadoSincronizar> {
  const sin: ResultadoSincronizar = { ok: true, mensaje: 'Ese mes usa los puntos que se cargaron antes de BRILLO (Excel).', sinArbol: [], personas: 0 };
  if (!cuentaConBrillo(mk)) return sin;
  const ahoraIso = (opciones.ahora ?? new Date()).toISOString();
  try {
    // 1) Compras del mes (o de la persona).
    const { desde, hasta } = rangoConsultaMes(mk);
    const q = opciones.personaId
      ? query(collection(db, COL_COMPRAS), where('personaId', '==', opciones.personaId))
      : query(collection(db, COL_COMPRAS), where('fechaCuenta', '>=', desde), where('fechaCuenta', '<', hasta));
    const compras = (await getDocs(q)).docs.map(d => d.data() as CompraParaPuntos);
    const mapa = puntosDelMesPorPersona(compras, mk);
    const ids = opciones.personaId ? [opciones.personaId] : [...mapa.keys()];

    // 2) Datos de cada persona para encontrarla en el árbol.
    const personas = new Map<string, { id: string; usuario: string; nombre: string }>();
    for (const id of ids) {
      const s = await getDoc(doc(db, 'personas', id));
      const d = s.exists() ? (s.data() as Record<string, unknown>) : undefined;
      personas.set(id, { id, usuario: String(d?.usuario ?? ''), nombre: nombreDe(d) || mapa.get(id)?.personaNombre || '' });
    }
    const vacio = (id: string): PuntosPersona => ({ personaId: id, personaNombre: personas.get(id)?.nombre ?? '', p1: 0, p2: 0, mes: 0 });
    const p2Empezo = quincenaEmpezo(mk, 2, ahoraIso);
    const valor = (p: PuntosPersona) => ({ p1: pisoPuntos(p.p1), p2: p2Empezo ? pisoPuntos(p.p2) : null });

    // 3) Árbol (una transacción sobre lo más reciente, en la fuente que toque).
    const sinArbol: string[] = [];
    await modificarArbol(lista => {
      if (!lista.length) return SIN_CAMBIOS;
      sinArbol.length = 0;
      let cambio = false;
      const tocados = new Set<string>();
      const poner = (m: Miembro, v: { p1: number | null; p2: number | null }) => {
        tocados.add(m.id);
        const antes = m.pointsHistory?.[mk];
        if (antes && antes.p1 === v.p1 && antes.p2 === v.p2) return;
        m.pointsHistory = { ...(m.pointsHistory ?? {}), [mk]: v };
        cambio = true;
      };
      for (const id of ids) {
        const per = personas.get(id)!;
        const encontrado = buscarPersonaEnArbol(lista, per);
        if (!encontrado) { if (mapa.get(id)?.mes) sinArbol.push(per.nombre || id); continue; }
        poner(encontrado.miembro, valor(mapa.get(id) ?? vacio(id)));
      }
      // Mes completo: quien tenía puntos ese mes y ya no tiene compras (p. ej. se canceló) vuelve a 0.
      if (!opciones.personaId) {
        for (const m of lista) {
          if (tocados.has(m.id) || !m.pointsHistory?.[mk]) continue;
          poner(m, { p1: 0, p2: p2Empezo ? 0 : null });
        }
      }
      return cambio ? null : SIN_CAMBIOS;
    }, { meta: m => { m.lastPointsUpdate = ahoraIso; } }, opciones.conexiones ?? conexionesBrillo());

    // 4) Plan de constancia: la compra del mes de quien tenga plan.
    const planes = opciones.personaId
      ? [await getDoc(doc(db, COL_PLAN, opciones.personaId))].filter(s => s.exists())
      : (await getDocs(collection(db, COL_PLAN))).docs;
    for (const s of planes) {
      const plan = normalizarPlan(s.id, s.data() as Record<string, unknown>);
      if (!plan || plan.inicio > mk) continue;
      const antes = plan.meses[mk];
      if (antes?.libre) continue;
      const monto = mapa.get(s.id)?.mes ?? 0;
      if (antes && antes.monto === monto && antes.origen === 'BRILLO') continue;
      if (!antes && monto === 0) continue;
      // Puntos calculados desde las compras: nunca piden identificarse (cuenta compartida).
      await sistema.updateDoc(doc(db, COL_PLAN, s.id), {
        [`meses.${mk}`]: { ...(antes ?? {}), monto, sinCompra: false, origen: 'BRILLO', cargadoEn: ahoraIso },
        actualizadoEn: ahoraIso
      });
    }
    const n = opciones.personaId ? 1 : mapa.size;
    return { ok: true, sinArbol, personas: n, mensaje: `Puntos de ${mk} al día (${n} persona${n === 1 ? '' : 's'} con compras).${sinArbol.length ? ` Sin encontrar en el árbol: ${sinArbol.join(', ')}.` : ''}` };
  } catch (e) {
    const m = (e as Error)?.message ?? '';
    return { ok: false, sinArbol: [], personas: 0, mensaje: esErrorLecturaArbol(e) ? `${m.replace(/\.?$/, '.')} No se guardaron los puntos.` : /permission/i.test(m) ? 'Tu cuenta no tiene permiso para actualizar los puntos.' : 'No se pudieron actualizar los puntos. Revisa la conexión.' };
  }
}

/** Lo que BRILLO tiene de compras de una persona en un mes (lo mismo que sincronizarPuntos pone en su plan). */
export async function compraDelMes(db: Firestore, personaId: string, mk: string): Promise<number> {
  if (!cuentaConBrillo(mk)) return 0;
  const compras = (await getDocs(query(collection(db, COL_COMPRAS), where('personaId', '==', personaId)))).docs.map(d => d.data() as CompraParaPuntos);
  return puntosDelMesPorPersona(compras, mk).get(personaId)?.mes ?? 0;
}

/**
 * Después de una compra de una e/l: actualiza sus puntos del mes en que
 * cuenta. No detiene nada si falla (el recálculo del mes lo corrige).
 */
export function alRegistrarCompra(db: Firestore, personaId: string | null | undefined, fechaCuenta?: string) {
  if (!personaId) return;
  const mk = quincenaDe(fechaCuenta ?? new Date().toISOString())?.mk;
  if (!mk || !cuentaConBrillo(mk)) return;
  // Recálculo automático después de una compra: no pide identificarse (cuenta compartida).
  void sincronizarPuntos(db, mk, { personaId }).catch(() => undefined);
}

const CLAVE_ULTIMA = 'brillo.puntosSincronizados';

/** Al abrir BRILLO: recalcula el mes actual (y el anterior los primeros días) como mucho cada hora. */
export async function sincronizarAlAbrir(db: Firestore, ahora = new Date()) {
  try {
    const ultima = Number(localStorage.getItem(CLAVE_ULTIMA) || 0);
    if (ahora.getTime() - ultima < 3600_000) return;
    localStorage.setItem(CLAVE_ULTIMA, String(ahora.getTime()));
  } catch { /* sin almacenamiento: se intenta igual */ }
  const mk = mesTiendaHoy(ahora);
  await sincronizarPuntos(db, mk, { ahora });
  const dia = Number(ahora.toLocaleDateString('en-CA', { timeZone: 'America/Mexico_City' }).slice(8, 10));
  if (dia <= 3) {
    const [a, m] = mk.split('-').map(Number);
    const anterior = m === 1 ? `${a - 1}-12` : `${a}-${String(m - 1).padStart(2, '0')}`;
    await sincronizarPuntos(db, anterior, { ahora });
  }
}
