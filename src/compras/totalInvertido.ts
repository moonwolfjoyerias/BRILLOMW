// Total invertido con MW por persona (solo consulta): todo lo que pagó, de
// Aronium (antes de BRILLO) y de BRILLO (tickets y apartados liquidados
// confirmados). Incluye souvenirs y lo pagado con saldo a favor: NO es lo
// que cuenta para Plan MW.
//
// Sin doble conteo: una quincena importada de Aronium se cuenta solo con
// Aronium, aunque haya compras de BRILLO en esas fechas (la misma regla que
// LibroCompras.subPeriodo en planmw/modelo.ts).
import { useMemo } from 'react';
import type { Firestore } from '../datos/firestore';
import type { Ventana } from '../apartados/modelo';
import type { Aronium } from '../planmw/modelo';
import { mesLabel } from '../planmw/modelo';
import { useAronium } from '../comisiones/acciones';
import { useComprasBrillo } from './acciones';
import { ComprasBrillo } from './modelo';

export interface TotalInvertido {
  total: number;
  /** Antes de BRILLO (Aronium). */
  aronium: number;
  /** Tickets de BRILLO (tienda y en línea), no cancelados. */
  tienda: number;
  /** Apartados liquidados y confirmados (sin rechazados ni "No cuenta"). */
  apartados: number;
  /** Lo de BRILLO que no se sumó porque esa quincena ya viene de Aronium. */
  cubiertoPorAronium: number;
}

export const TOTAL_VACIO: TotalInvertido = { total: 0, aronium: 0, tienda: 0, apartados: 0, cubiertoPorAronium: 0 };

/** Quincena de una fecha ISO (AAAA-MM-p1|p2), igual que LibroCompras. */
export const quincenaDeFecha = (fecha: string) => `${fecha.slice(0, 7)}-${Number(fecha.slice(8, 10)) <= 15 ? 'p1' : 'p2'}`;

const r2 = (n: number) => Math.round(n * 100) / 100;

/** Totales de todas las personas con una sola pasada por los datos que ya se cargaron. */
export function totalesInvertidos(ventanas: Ventana[], compras: ComprasBrillo, aronium: Aronium): Map<string, TotalInvertido> {
  const out = new Map<string, TotalInvertido>();
  const de = (id: string) => { let t = out.get(id); if (!t) { t = { ...TOTAL_VACIO }; out.set(id, t); } return t; };
  // Aronium: solo las quincenas importadas.
  aronium.importadas.forEach(clave => {
    Object.entries(aronium.montos[clave] ?? {}).forEach(([id, monto]) => { const n = Number(monto) || 0; if (n) de(id).aronium += n; });
  });
  const brillo = (id: string, fecha: string | null | undefined, monto: number, campo: 'tienda' | 'apartados') => {
    if (!monto || !fecha) return;
    if (aronium.importadas.has(quincenaDeFecha(fecha))) { de(id).cubiertoPorAronium += monto; return; }
    de(id)[campo] += monto;
  };
  // Tickets de BRILLO: solo los vigentes (los cancelados no están confirmados).
  compras.docs.forEach(d => {
    if (d.tipo !== 'venta' || d.estado !== 'confirmada') return;
    brillo(d.personaId, d.fechaCuenta, (Number(d.normal) || 0) + (Number(d.souvenir) || 0), 'tienda');
  });
  // Apartados liquidados: solo los confirmados (sin rechazados ni "No cuenta").
  ventanas.forEach(v => v.apartados.forEach(p => {
    if (p.estado !== 'liquidada' || p.compraLimpiada) return;
    const c = compras.pieza(v.id, p.id) as (ReturnType<ComprasBrillo['pieza']> & { noCuenta?: unknown }) | null;
    if (!c || c.estado !== 'confirmada' || c.noCuenta) return;
    brillo(v.usuarioId, c.fechaCuenta, Number(p.total) || 0, 'apartados');
  }));
  out.forEach(t => {
    t.aronium = r2(t.aronium); t.tienda = r2(t.tienda); t.apartados = r2(t.apartados); t.cubiertoPorAronium = r2(t.cubiertoPorAronium);
    t.total = r2(t.aronium + t.tienda + t.apartados);
  });
  return out;
}

/** "1ª quincena de julio 2026" de la primera quincena importada de Aronium, o null. */
export function primeraQuincenaAronium(aronium: Aronium): string | null {
  const primera = [...aronium.importadas].sort()[0];
  if (!primera) return null;
  const [a, m, sub] = primera.split('-');
  return `${sub === 'p1' ? '1ª' : '2ª'} quincena de ${mesLabel(`${a}-${m}`).toLowerCase()}`;
}

/** Totales de todas las personas (null mientras carga). Usa lecturas que ya hace la pantalla (compras de BRILLO y Aronium). */
export function useTotalesInvertidos(db: Firestore, ventanas: Ventana[] | null): { totales: Map<string, TotalInvertido>; desde: string | null } | null {
  const libro = useComprasBrillo(db);
  const aronium = useAronium(db);
  return useMemo(() => {
    if (!ventanas || !aronium || !(libro instanceof ComprasBrillo)) return null;
    return { totales: totalesInvertidos(ventanas, libro, aronium), desde: primeraQuincenaAronium(aronium) };
  }, [ventanas, libro, aronium]);
}
