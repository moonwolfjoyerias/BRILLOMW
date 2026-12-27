// Vitrinas → panel de un espacio → "Existencia" (solo Administración): fija la
// existencia de una variante desde donde se ven las piezas. Es un ajuste como
// cualquiera de Stock: moverStock (tipo 'ajuste', fijar), queda en el historial
// de Stock (brilloMovimientosStock) y en auditoria.
import type { Firestore } from '../datos/firestore';
import type { PerfilUsuario } from '../sesion/perfil';
import { moverStock, puedeMoverStock, type CambioStock } from './acciones';

export const MOTIVOS_VITRINA = ['Conteo físico', 'Se vendió sin registrar', 'Pieza dañada', 'Error de captura', 'Otro'] as const;
export type MotivoVitrina = (typeof MOTIVOS_VITRINA)[number];
export const MAX_EXISTENCIA = 9999;

/** ¿Ve el botón "Existencia"? Solo Administración (y con permiso de mover existencias). */
export const puedeAjustarEnVitrina = (p: Pick<PerfilUsuario, 'rol' | 'permisosBrillo'>) => p.rol === 'admin' && puedeMoverStock(p);

export interface DatosAjusteVitrina {
  productoId: string;
  varianteId: string;
  /** Lo escrito en "Nueva existencia". */
  nueva: string;
  motivo: MotivoVitrina | '';
  /** Texto de "Otro". */
  otro: string;
  /** Ruta del espacio ("Vitrina 1 › Charola 2"). */
  ruta: string;
}

/** Problema con lo capturado (null si se puede guardar). */
export function problemaAjusteVitrina(d: Pick<DatosAjusteVitrina, 'nueva' | 'motivo' | 'otro'>): string | null {
  const t = d.nueva.trim();
  const n = Number(t);
  if (!/^\d+$/.test(t) || !Number.isInteger(n) || n < 0 || n > MAX_EXISTENCIA) return `Escribe la nueva existencia (número entero de 0 a ${MAX_EXISTENCIA.toLocaleString('es-MX')}).`;
  if (!d.motivo) return 'Elige el motivo del ajuste.';
  if (d.motivo === 'Otro' && !d.otro.trim()) return 'Escribe el motivo del ajuste.';
  return null;
}

/** El cambio que se manda a moverStock. */
export function cambioDeVitrina(d: DatosAjusteVitrina): CambioStock {
  const desde = `Desde Vitrinas · ${d.ruta}`;
  return {
    productoId: d.productoId,
    varianteId: d.varianteId,
    tipo: 'ajuste',
    cambio: { fijar: Number(d.nueva.trim()) },
    motivo: d.motivo,
    nota: d.motivo === 'Otro' ? `${d.otro.trim()} · ${desde}` : desde
  };
}

/** Guarda el ajuste (null si salió bien). */
export async function guardarAjusteVitrina(db: Firestore, d: DatosAjusteVitrina, perfil: PerfilUsuario, equipo: string): Promise<string | null> {
  if (!puedeAjustarEnVitrina(perfil)) return 'Solo Administración ajusta la existencia desde Vitrinas.';
  const err = problemaAjusteVitrina(d);
  if (err) return err;
  return moverStock(db, cambioDeVitrina(d), perfil, equipo);
}
