// Respaldo de "Quitar mueble" / "Quitar este espacio" (vaciarEspacios) para poder
// deshacerlo: cómo estaba cada pieza en esos espacios, quién, cuándo y a dónde
// pasaron. brilloUbicacionRespaldos/{id} (regla general brillo[A-Z]* del portal).
import { buscarEspacio, rutaEspacio, type Plano, type UbicacionPieza } from './modelo';

export const COL_RESPALDOS_VACIADO = 'brilloUbicacionRespaldos';

export interface RespaldoVaciado {
  id?: string;
  por: string;
  uid: string;
  en: string;
  motivo: string;
  muebleId: string | null;
  espacios: { id: string; nombre: string; ruta: string; muebleId: string | null }[];
  /** A dónde pasaron (null = sin ubicar). */
  destino: string | null;
  destinoRuta: string;
  piezas: { productoId: string; varianteId: string; lugares: Record<string, number> }[];
  total: number;
  deshechoEn?: string;
  deshechoPor?: string;
}

/** Arma el respaldo (pura). Solo los espacios que se quitan, con lo que había en cada uno. */
export function armarRespaldoVaciado(
  p: Plano, espacioIds: string[], actuales: Pick<UbicacionPieza, 'productoId' | 'varianteId' | 'lugares'>[],
  destino: string | null, perfil: { nombre: string; uid: string }, en: string, motivo: string
): RespaldoVaciado {
  const dentro = new Set(espacioIds);
  const espacios = espacioIds.map(id => {
    const b = buscarEspacio(p, id);
    return { id, nombre: b?.espacio.nombre ?? id, ruta: b ? rutaEspacio(b.mueble, b.espacio) : id, muebleId: b?.mueble.id ?? null };
  });
  const piezas = actuales.flatMap(u => {
    const lugares = Object.fromEntries(Object.entries(u.lugares ?? {}).filter(([e, n]) => dentro.has(e) && (Number(n) || 0) > 0).map(([e, n]) => [e, Number(n)]));
    return Object.keys(lugares).length ? [{ productoId: u.productoId, varianteId: u.varianteId, lugares }] : [];
  });
  const muebles = [...new Set(espacios.map(e => e.muebleId))];
  const d = destino ? buscarEspacio(p, destino) : null;
  return {
    por: perfil.nombre, uid: perfil.uid, en, motivo,
    muebleId: muebles.length === 1 ? muebles[0] : null,
    espacios, destino, destinoRuta: d ? rutaEspacio(d.mueble, d.espacio) : 'sin ubicar',
    piezas, total: piezas.reduce((s, x) => s + Object.values(x.lugares).reduce((a, b) => a + b, 0), 0)
  };
}

/** Espacios del respaldo que ya no existen en el plano (hay que elegir otro). */
export const espaciosFaltantes = (p: Plano, r: Pick<RespaldoVaciado, 'espacios'>) => r.espacios.filter(e => !buscarEspacio(p, e.id));

/** A dónde regresa cada espacio: el mismo si existe; si no, el elegido en `cambio`. */
export function planDeshacer(p: Plano, r: Pick<RespaldoVaciado, 'espacios'>, cambio: Record<string, string>): { destinoDe: Record<string, string> } | string {
  const destinoDe: Record<string, string> = {};
  for (const e of r.espacios) {
    if (buscarEspacio(p, e.id)) { destinoDe[e.id] = e.id; continue; }
    const otro = cambio[e.id];
    if (!otro) return `${e.ruta} ya no existe: elige a dónde regresan sus piezas.`;
    if (!buscarEspacio(p, otro)) return `El lugar elegido para ${e.ruta} ya no existe.`;
    destinoDe[e.id] = otro;
  }
  return { destinoDe };
}

/** Quitar con piezas: el destino es obligatorio; "sin ubicar" solo escribiendo QUITAR. */
export const PALABRA_QUITAR = 'QUITAR';
export function problemaQuitar(piezas: number, destino: string, confirmacion: string): string | null {
  if (piezas <= 0 || destino) return null;
  return confirmacion.trim().toUpperCase() === PALABRA_QUITAR ? null : `Elige a dónde pasan las ${piezas} piezas, o escribe ${PALABRA_QUITAR} para dejarlas sin ubicar.`;
}
