// "Ubicadas de más": piezas que se pusieron en un espacio (Vitrinas → Agregar a…)
// cuando ya no quedaban sin ubicar según la existencia del sistema. Se guardan
// igual (no se bloquea a quien ubica) y quedan anotadas para que Administración
// decida: "Sumar a la existencia" (entrada de stock) o "Descartar" (quitarlas de
// esa ubicación). La existencia NUNCA cambia sola.

export const COL_DE_MAS = 'brilloUbicadasDeMas';
export const MOTIVO_ENCONTRADAS = 'Encontradas al ubicar';

export type EstadoDeMas = 'pendiente' | 'sumada' | 'descartada';

export interface UbicadaDeMas {
  id: string;
  productoId: string;
  varianteId: string;
  nombre: string;
  /** Cuántas pasaron de la existencia en esa ubicación. */
  cantidad: number;
  espacioId: string;
  /** Ruta legible del espacio al momento ("Vitrina 1 › Charola 2"). */
  lugar: string;
  por: string;
  en: string;
  estado: EstadoDeMas;
  resueltaPor?: string;
  resueltaEn?: string;
  motivo?: string;
}

/** Cuántas de `cantidad` pasan de lo que queda sin ubicar (existencia − ya ubicadas). Pura. */
export function excesoAlUbicar(existencia: number, ubicadas: number, cantidad: number): number {
  const libres = Math.max(0, existencia - ubicadas);
  return Math.max(0, cantidad - libres);
}

/** Documento leído de Firestore (tolerante). */
export function normalizarDeMas(id: string, x: Record<string, unknown>): UbicadaDeMas {
  const estado = x.estado === 'sumada' || x.estado === 'descartada' ? x.estado : 'pendiente';
  return {
    id,
    productoId: String(x.productoId ?? ''),
    varianteId: String(x.varianteId ?? ''),
    nombre: String(x.nombre ?? ''),
    cantidad: Math.max(0, Math.floor(Number(x.cantidad) || 0)),
    espacioId: String(x.espacioId ?? ''),
    lugar: String(x.lugar ?? ''),
    por: String(x.por ?? ''),
    en: String(x.en ?? ''),
    estado,
    ...(x.resueltaPor ? { resueltaPor: String(x.resueltaPor) } : {}),
    ...(x.resueltaEn ? { resueltaEn: String(x.resueltaEn) } : {}),
    ...(x.motivo ? { motivo: String(x.motivo) } : {})
  };
}
