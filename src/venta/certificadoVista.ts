// Qué se muestra de un certificado de garantía ya usado (brilloGarantias).
// Sin React ni Firebase: el portal copia esta lógica tal cual para
// "Mis certificados de garantía" (Mis compras). Solo lectura: no cambia
// cómo se registran los cambios ni los montos.

/** Pieza tal como se guarda en brilloGarantias (ver venta/garantias.ts). */
export interface PiezaCertificado {
  codigo?: string;
  nombre: string;
  variante?: string;
  valor: number;
}

export interface CambioCertificado {
  numero: 1 | 2;
  fecha: string;
  folioVenta: string;
  regresada: PiezaCertificado;
  regresadas?: PiezaCertificado[];
  nueva: PiezaCertificado;
  nuevas?: PiezaCertificado[];
  diferencia: number;
  por?: string;
}

export interface CertificadoGuardado {
  folio: string;
  cliente: { nombre: string };
  valorOriginal: number;
  cambios: CambioCertificado[];
  estado: 'abierta' | 'terminada';
}

export interface PiezaVista { nombre: string; detalle: string; valor: number }

export interface CambioVista {
  titulo: string;
  fecha: string;
  folioVenta: string;
  regreso: PiezaVista[];
  sellevo: PiezaVista[];
  diferencia: number;
  /** Quién atendió; solo en BRILLO (el portal no muestra nombres del personal). */
  atendio: string | null;
}

export interface CertificadoVista {
  titulo: string;
  folio: string;
  terminado: boolean;
  /** "Le queda 1 cambio" o "Ya usó sus 2 cambios". */
  estado: string;
  cliente: string;
  valorCubre: number;
  cambios: CambioVista[];
  ultimoCambio: string | null;
  pie: string;
}

export const PIE_CERTIFICADO = 'La pieza que regresa por garantía se queda en tienda. Después del 2o cambio la garantía termina.';

const r2 = (n: number) => Math.round((Number(n) || 0) * 100) / 100;

function pieza(p: PiezaCertificado): PiezaVista {
  return { nombre: p.nombre, detalle: [p.variante, p.codigo].filter(Boolean).join(' · '), valor: r2(p.valor) };
}

/** ¿Ya usó los dos cambios? (por estado o por número de cambios). */
export const certificadoTerminado = (g: Pick<CertificadoGuardado, 'estado' | 'cambios'>) => g.estado === 'terminada' || g.cambios.length >= 2;

/** Texto del estado del certificado. */
export function estadoCertificado(g: Pick<CertificadoGuardado, 'estado' | 'cambios'>): string {
  return certificadoTerminado(g) ? 'Ya usó sus 2 cambios' : 'Le queda 1 cambio';
}

/**
 * Todo lo que muestra la ventana del certificado. `conPersonal`: true en
 * BRILLO ("Atendió {nombre}"); false en el portal.
 */
export function vistaCertificado(g: CertificadoGuardado, conPersonal = true): CertificadoVista {
  const cambios = [...g.cambios].sort((a, b) => a.numero - b.numero || a.fecha.localeCompare(b.fecha));
  return {
    titulo: `Certificado ${g.folio}`,
    folio: g.folio,
    terminado: certificadoTerminado(g),
    estado: estadoCertificado(g),
    cliente: g.cliente?.nombre ?? '',
    valorCubre: r2(g.valorOriginal),
    cambios: cambios.map(c => ({
      titulo: c.numero === 1 ? '1er cambio' : '2o cambio',
      fecha: c.fecha,
      folioVenta: c.folioVenta,
      regreso: (c.regresadas?.length ? c.regresadas : [c.regresada]).map(pieza),
      sellevo: (c.nuevas?.length ? c.nuevas : [c.nueva]).map(pieza),
      diferencia: r2(c.diferencia),
      atendio: conPersonal && c.por ? c.por : null
    })),
    ultimoCambio: cambios.length ? cambios[cambios.length - 1].fecha : null,
    pie: PIE_CERTIFICADO
  };
}
