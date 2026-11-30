// Puntos del árbol y compras de constancia a partir de las compras de BRILLO
// (comprasBrillo). Desde la quincena del 1 de diciembre de 2026 los puntos
// de cada quincena salen de aquí (antes se cargaban de un Excel en mi-equipo).
//
// Cuenta: lo pagado (con descuento) de piezas normales — sin souvenirs —
// de las compras confirmadas: ventas de caja (vt__), pedidos en línea
// confirmados (vt__) y piezas de apartado liquidadas y confirmadas (pz__).
// Una venta cancelada borra su compra, así que deja de contar sola.
// 1 punto = $1 (se redondea hacia abajo, igual que mi-equipo).

/** Primer mes (y quincena 1) en que los puntos salen de BRILLO. */
export const INICIO_PUNTOS_BRILLO = '2026-12';

export interface CompraParaPuntos {
  tipo?: string;
  personaId?: string;
  personaNombre?: string;
  estado?: string;
  fechaCuenta?: string | null;
  normal?: number;
  souvenir?: number;
  monto?: number;
}

export interface PuntosPersona { personaId: string; personaNombre: string; p1: number; p2: number; mes: number }

const ZONA = 'America/Mexico_City';

/** Día de la tienda (AAAA-MM-DD) de una fecha ISO. */
export function diaTienda(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString('en-CA', { timeZone: ZONA });
}

/** Mes y quincena (1 = del 1 al 15, 2 = del 16 al fin de mes) de una fecha ISO. */
export function quincenaDe(iso: string): { mk: string; periodo: 1 | 2 } | null {
  const dia = diaTienda(iso);
  if (!dia) return null;
  return { mk: dia.slice(0, 7), periodo: Number(dia.slice(8, 10)) <= 15 ? 1 : 2 };
}

/** Lo que cuenta de una compra (0 si no cuenta). */
export function montoQueCuenta(c: CompraParaPuntos): number {
  if (c.estado !== 'confirmada' || !c.fechaCuenta) return 0;
  if (c.tipo === 'venta') return Math.max(0, Number(c.normal) || 0);
  if (c.tipo === 'apartado') return Math.max(0, Number(c.monto) || 0);
  return 0;
}

export const cuentaConBrillo = (mk: string) => mk >= INICIO_PUNTOS_BRILLO;

/** Suma por persona de un mes: quincena 1, quincena 2 y el mes completo. */
export function puntosDelMesPorPersona(compras: CompraParaPuntos[], mk: string): Map<string, PuntosPersona> {
  const out = new Map<string, PuntosPersona>();
  for (const c of compras) {
    if (!c.personaId) continue;
    const monto = montoQueCuenta(c);
    if (!monto) continue;
    const q = quincenaDe(c.fechaCuenta!);
    if (!q || q.mk !== mk) continue;
    const p = out.get(c.personaId) ?? { personaId: c.personaId, personaNombre: c.personaNombre ?? '', p1: 0, p2: 0, mes: 0 };
    if (q.periodo === 1) p.p1 += monto; else p.p2 += monto;
    p.mes += monto;
    out.set(c.personaId, p);
  }
  for (const p of out.values()) {
    p.p1 = Math.round(p.p1 * 100) / 100;
    p.p2 = Math.round(p.p2 * 100) / 100;
    p.mes = Math.round(p.mes * 100) / 100;
  }
  return out;
}

/** Rango ISO amplio para pedir las compras de un mes (luego se filtra por el día de la tienda). */
export function rangoConsultaMes(mk: string): { desde: string; hasta: string } {
  const [a, m] = mk.split('-').map(Number);
  const sig = m === 12 ? `${a + 1}-01` : `${a}-${String(m + 1).padStart(2, '0')}`;
  return { desde: `${mk}-01T00:00:00.000Z`, hasta: `${sig}-01T12:00:00.000Z` };
}

/** ¿Ya empezó la quincena 2 de ese mes (para no poner 0 en una quincena que no ha llegado)? */
export function quincenaEmpezo(mk: string, periodo: 1 | 2, hoyIso = new Date().toISOString()): boolean {
  const hoy = diaTienda(hoyIso);
  return hoy >= `${mk}-${periodo === 1 ? '01' : '16'}`;
}
