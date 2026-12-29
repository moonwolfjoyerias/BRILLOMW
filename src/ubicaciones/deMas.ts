// "Ubicadas de más": piezas que se pusieron en un espacio (Vitrinas → Agregar a…)
// cuando ya no quedaban sin ubicar según la existencia del sistema. Se guardan
// igual (no se bloquea a quien ubica) y quedan anotadas para que Administración
// decida: "Sumar a la existencia" (entrada de stock) o "Descartar" (quitarlas de
// esa ubicación). La existencia NUNCA cambia sola.

import type { TallaNueva } from '../pagina/tallaNueva';

export const COL_DE_MAS = 'brilloUbicadasDeMas';
export const MOTIVO_ENCONTRADAS = 'Encontradas al ubicar';

/** sumada = entró a la existencia (o se creó la talla); pasada = la talla por revisar pasó a una que ya existe. */
/** cerrada_por_conteo = se cerró al igualar la existencia a lo contado (no cambia la existencia). */
export type EstadoDeMas = 'pendiente' | 'sumada' | 'descartada' | 'pasada' | 'cerrada_por_conteo';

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
  /** Talla por revisar (varianteId provisional "nueva__…"): todavía no está ubicada en ninguna variante. */
  tallaNueva?: TallaNueva;
  /** Variante final al resolver una talla por revisar. */
  varianteFinal?: string;
  /** Código sin alta (no es de ningún producto): productoId/varianteId vacíos hasta que Administración lo resuelva. */
  tipo?: 'sin_alta';
  codigo?: string;
  /** Producto al que se dio de alta o ligó el código sin alta. */
  productoFinal?: string;
  /** Renglón que salió de pasar una talla por revisar a una que ya existe: quién la resolvió. */
  resolvioTalla?: string;
  /** Al pasar a una talla existente: cuántas se ubicaron y el renglón de "ubicadas de más" que salió (para Deshacer). */
  pasadas?: number;
  excesoId?: string;
  /** Deshecho por Administración (la talla volvió a la lista). */
  deshecha?: { por: string; en: string };
}

/** Cuántas de `cantidad` pasan de lo que queda sin ubicar (existencia − ya ubicadas). Pura. */
export function excesoAlUbicar(existencia: number, ubicadas: number, cantidad: number): number {
  const libres = Math.max(0, existencia - ubicadas);
  return Math.max(0, cantidad - libres);
}

/** Documento leído de Firestore (tolerante). */
export function normalizarDeMas(id: string, x: Record<string, unknown>): UbicadaDeMas {
  const estado = x.estado === 'sumada' || x.estado === 'descartada' || x.estado === 'pasada' || x.estado === 'cerrada_por_conteo' ? x.estado : 'pendiente';
  const t = x.tallaNueva as Record<string, unknown> | undefined;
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
    ...(x.motivo ? { motivo: String(x.motivo) } : {}),
    ...(t && t.texto ? { tallaNueva: { texto: String(t.texto), por: String(t.por ?? ''), en: String(t.en ?? '') } } : {}),
    ...(x.varianteFinal ? { varianteFinal: String(x.varianteFinal) } : {}),
    ...(x.tipo === 'sin_alta' ? { tipo: 'sin_alta' as const } : {}),
    ...(x.codigo ? { codigo: String(x.codigo) } : {}),
    ...(x.productoFinal ? { productoFinal: String(x.productoFinal) } : {}),
    ...(x.resolvioTalla ? { resolvioTalla: String(x.resolvioTalla) } : {}),
    ...(Number(x.pasadas) > 0 ? { pasadas: Math.floor(Number(x.pasadas)) } : {}),
    ...(x.excesoId ? { excesoId: String(x.excesoId) } : {})
  };
}

/** Un renglón por producto + talla + espacio: escanear la misma talla otra vez en el mismo lugar suma ahí. */
export const idDeMasTalla = (productoId: string, varianteProvisional: string, espacioId: string) => `talla__${productoId}__${varianteProvisional}__${espacioId}`;

/** Código sin alta escaneado en un espacio: escanearlo otra vez ahí suma al mismo renglón. */
export const idDeMasSinAlta = (claveCodigo: string, espacioId: string) => `sinalta__${claveCodigo}__${espacioId}`;
