// Conteo de efectivo por denominación (al abrir y al cerrar la caja).
export const BILLETES = [1000, 500, 200, 100, 50, 20] as const;
export const MONEDAS = [10, 5, 2, 1, 0.5] as const;
export const DENOMINACIONES: number[] = [...BILLETES, ...MONEDAS];

/** Cuántas piezas de cada denominación ("500": 3). */
export type Conteo = Record<string, number>;

export const totalConteo = (c: Conteo) =>
  Math.round(DENOMINACIONES.reduce((s, d) => s + d * (Number(c[String(d)]) || 0), 0) * 100) / 100;

/** Solo las denominaciones con piezas (para guardar). */
export function limpiarConteo(c: Conteo): Conteo {
  const out: Conteo = {};
  for (const d of DENOMINACIONES) {
    const n = Math.max(0, Math.floor(Number(c[String(d)]) || 0));
    if (n > 0) out[String(d)] = n;
  }
  return out;
}

export const hayConteo = (c: Conteo | null | undefined) => !!c && Object.values(c).some(n => Number(n) > 0);

/** "3 × $500, 2 × $100…" */
export function textoConteo(c: Conteo): string {
  return DENOMINACIONES.filter(d => Number(c[String(d)]) > 0)
    .map(d => `${c[String(d)]} × $${d < 1 ? '0.50' : d.toLocaleString('es-MX')}`)
    .join(', ');
}
