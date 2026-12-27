// Piezas por espacio, FUERA del documento del plano.
//
// Antes, brilloPlanoTienda/plano guardaba la distribución y también `conteo`
// (piezas por espacio): cada movimiento reescribía ese único documento y, con
// muchos aparatos, las transacciones chocaban ("Editar distribución" fallaba).
//
// Ahora: brilloPlanoConteo/{muebleId} = { conteo: { espacioId: n } }. Cada acción
// solo toca el/los muebles que cambian; el plano queda solo para la distribución.
//
// Migración sin perder piezas: mientras el plano todavía traiga su `conteo`
// viejo (sin `conteoRepartido`), los documentos por mueble guardan la DIFERENCIA
// sobre ese conteo viejo, y lo que se ve es viejo + diferencia. "Pasar conteos a
// su lugar" (Admin) suma el viejo a cada mueble y marca el plano como repartido;
// desde ahí los documentos por mueble son el total.
import { buscarEspacio, type Plano } from './modelo';

export const COL_CONTEO = 'brilloPlanoConteo';

export type Conteo = Record<string, number>;
/** muebleId → conteo de ese mueble (lo guardado en brilloPlanoConteo). */
export type ConteoPorMueble = Record<string, Conteo>;

const num = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0);

export function normalizarConteo(crudo: unknown): Conteo {
  const c = crudo && typeof crudo === 'object' ? (crudo as Record<string, unknown>).conteo : null;
  if (!c || typeof c !== 'object') return {};
  return Object.fromEntries(Object.entries(c as Record<string, unknown>).map(([k, v]) => [k, num(v)]).filter(([, v]) => v !== 0));
}

/** Lo que se ve en cada espacio: conteo viejo del plano (si no se ha repartido) + lo de cada mueble. Nunca menos de 0. */
export function combinarConteo(viejo: Conteo, porMueble: ConteoPorMueble): Conteo {
  const total: Conteo = { ...viejo };
  for (const c of Object.values(porMueble)) for (const [e, n] of Object.entries(c)) total[e] = (total[e] ?? 0) + n;
  for (const e of Object.keys(total)) { total[e] = Math.max(0, total[e]); if (!total[e]) delete total[e]; }
  return total;
}

/** El mueble de un espacio (null si el espacio ya no está en el plano). */
export const muebleDeEspacio = (p: Plano, espacioId: string) => buscarEspacio(p, espacioId)?.mueble.id ?? null;

/**
 * Cambios de conteo dentro de una transacción: se leen solo los documentos de
 * los muebles que cambian y se escriben de vuelta. Pura (sin Firestore):
 * `viejo` = conteo viejo del plano (vacío si ya se repartió); `docs` = lo leído.
 */
export class CambiosConteo {
  private tocados = new Set<string>();
  constructor(private plano: Plano, private viejo: Conteo, private docs: Map<string, Conteo>) {}

  private doc(espacioId: string): { mueble: string; c: Conteo } {
    const mueble = muebleDeEspacio(this.plano, espacioId);
    if (!mueble) throw new Error(`El espacio ${espacioId} ya no está en el plano.`);
    if (!this.docs.has(mueble)) throw new Error(`Falta leer el conteo de ${mueble}.`);
    this.tocados.add(mueble);
    return { mueble, c: this.docs.get(mueble)! };
  }
  /** Lo que se ve hoy en el espacio. */
  actual(espacioId: string): number {
    const m = muebleDeEspacio(this.plano, espacioId);
    return Math.max(0, (this.viejo[espacioId] ?? 0) + (m ? this.docs.get(m)?.[espacioId] ?? 0 : 0));
  }
  /** Fija lo que se ve en el espacio (nunca menos de 0). */
  fijar(espacioId: string, n: number) {
    const { c } = this.doc(espacioId);
    const d = Math.max(0, n) - (this.viejo[espacioId] ?? 0);
    if (d) c[espacioId] = d; else delete c[espacioId];
  }
  sumar(espacioId: string, n: number) {
    this.fijar(espacioId, this.actual(espacioId) + n);
  }
  /** Muebles que cambiaron, con su conteo nuevo (lo que se escribe). */
  escrituras(): { muebleId: string; conteo: Conteo }[] {
    return [...this.tocados].map(muebleId => ({ muebleId, conteo: { ...this.docs.get(muebleId)! } }));
  }
}

/** Muebles de esos espacios (los que hay que leer en la transacción). */
export const mueblesDe = (p: Plano, espacioIds: (string | null | undefined)[]) =>
  [...new Set(espacioIds.flatMap(e => { const m = e ? muebleDeEspacio(p, e) : null; return m ? [m] : []; }))];

/**
 * "Pasar conteos a su lugar": el conteo viejo del plano se suma al de cada
 * mueble. Devuelve lo que se escribe y los totales para la vista previa
 * (antes = después; las piezas en espacios que ya no existen se dicen aparte).
 */
export function repartirConteo(p: Plano, viejo: Conteo, porMueble: ConteoPorMueble): {
  escrituras: { muebleId: string; conteo: Conteo }[];
  antes: number; despues: number; huerfanas: { espacioId: string; n: number }[];
  porMueble: { muebleId: string; nombre: string; antes: number; despues: number }[];
} {
  const visto = combinarConteo(viejo, porMueble);
  const escrituras = p.muebles.map(m => {
    const conteo: Conteo = {};
    for (const e of m.espacios) { const n = visto[e.id] ?? 0; if (n) conteo[e.id] = n; }
    return { muebleId: m.id, conteo };
  });
  const enPlano = new Set(p.muebles.flatMap(m => m.espacios.map(e => e.id)));
  const huerfanas = Object.entries(visto).filter(([e]) => !enPlano.has(e)).map(([espacioId, n]) => ({ espacioId, n }));
  const suma = (c: Conteo) => Object.values(c).reduce((s, n) => s + n, 0);
  const antes = Object.entries(visto).filter(([e]) => enPlano.has(e)).reduce((s, [, n]) => s + n, 0);
  return {
    escrituras: escrituras.filter(x => Object.keys(x.conteo).length || porMueble[x.muebleId]),
    antes,
    despues: escrituras.reduce((s, x) => s + suma(x.conteo), 0),
    huerfanas,
    porMueble: p.muebles.map((m, i) => ({ muebleId: m.id, nombre: m.nombre, antes: m.espacios.reduce((s, e) => s + (visto[e.id] ?? 0), 0), despues: suma(escrituras[i].conteo) }))
  };
}
