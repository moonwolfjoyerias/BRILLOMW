// Emprendedoras y Líderes: "Sin compras desde…" (lo contrario de "Activas
// desde…") y el Excel de la lista filtrada tal como se ve. Funciones puras.
import type { Hoja, Celda } from '../exportar/xlsx';
import { fechaCortaMexico, type ResumenCompraDesde } from './activasDesde';
import { CATEGORIAS_PERSONA, nombreCompletoPersona, rangoLabel, type PersonaAdmin } from './modelo';

/** Quienes NO tienen compras que cuentan desde la fecha (las que no aparecen en el resumen de "Activas desde"). */
export const sinComprasDesde = <P extends { id: string }>(lista: P[], resumenDesde: Map<string, ResumenCompraDesde>): P[] =>
  lista.filter(p => !resumenDesde.has(p.id));

/** Última compra confirmada de cada persona (cualquier fecha), de los documentos de comprasBrillo. */
export function ultimaCompraPorPersona(docs: Iterable<{ personaId?: string; estado?: string; fechaCuenta?: string | null }>): Map<string, string> {
  const out = new Map<string, string>();
  for (const d of docs) {
    if (!d.personaId || d.estado !== 'confirmada' || !d.fechaCuenta) continue;
    if (d.fechaCuenta > (out.get(d.personaId) ?? '')) out.set(d.personaId, d.fechaCuenta);
  }
  return out;
}

export const textoUltimaCompra = (fecha: string | undefined) => (fecha ? `Última compra: ${fechaCortaMexico(fecha)}` : 'Nunca ha comprado');

export interface DatosExcelPersonas {
  lista: PersonaAdmin[];
  personas: PersonaAdmin[];
  rangos: Map<string, string>;
  totales: Map<string, number> | null;
  saldos: Record<string, number>;
  ultimaCompra: Map<string, string>;
  /** "Activas desde" o "Sin compras desde" activo: agrega "Compras desde {fecha}". */
  desde: { fecha: string; resumen: Map<string, ResumenCompraDesde> } | null;
  /** Texto de los filtros usados (encabezado y nombre del archivo). */
  filtros: string[];
  hoy: string;
}

const TIPO: Record<string, string> = { lider: 'Líder', emprendedora: 'Emprendedora' };
const ESTADO: Record<string, string> = { activa: 'Activa', inactiva: 'Inactiva', baja: 'Dada de baja' };

/** La hoja con exactamente la lista filtrada y ordenada que se ve. */
export function hojaPersonas(d: DatosExcelPersonas): Hoja {
  const titulos = ['Código MW', 'Nombre', 'Tipo', 'Estado', 'Categoría', 'Líder', 'Rango', 'Teléfono', 'Fecha de alta', 'Última compra', 'Total invertido', 'Saldo a favor',
    ...(d.desde ? [`Compras desde ${fechaCortaMexico(d.desde.fecha)}`] : [])];
  const anchos = [14, 30, 14, 12, 14, 28, 12, 14, 14, 16, 16, 14, 18];
  const filas: Celda[][] = [
    [{ titulo: 'Emprendedoras y Líderes' }],
    [{ valor: `Filtros: ${d.filtros.length ? d.filtros.join(' · ') : 'ninguno'}`, estilo: 'etiquetaChica' }],
    [{ valor: `${d.lista.length} persona${d.lista.length === 1 ? '' : 's'} · descargado el ${fechaCortaMexico(d.hoy)}`, estilo: 'etiquetaChica' }],
    [],
    titulos.map(t => ({ valor: t, estilo: 'encabezado' as const })),
    ...d.lista.map(p => {
      const lider = p.liderId ? d.personas.find(x => x.id === p.liderId) : undefined;
      const u = d.ultimaCompra.get(p.id);
      const fila: Celda[] = [
        p.usuario || '', nombreCompletoPersona(p), TIPO[p.tipo] ?? p.tipo, ESTADO[p.estado] ?? p.estado, CATEGORIAS_PERSONA[p.categoria] ?? p.categoria ?? '',
        lider ? nombreCompletoPersona(lider) : 'Sin líder', p.tipo === 'lider' ? rangoLabel(d.rangos.get(p.id) ?? 'sin_rango') : '',
        p.telefono || '', p.fechaAlta ? fechaCortaMexico(p.fechaAlta) : '', u ? fechaCortaMexico(u) : 'Nunca ha comprado',
        { dinero: d.totales?.get(p.id) ?? 0 }, { dinero: d.saldos[p.id] ?? 0 }
      ];
      if (d.desde) fila.push(d.desde.resumen.get(p.id)?.compras ?? 0);
      return fila;
    })
  ];
  return { nombre: 'Emprendedoras y lideres', sinEncabezado: true, columnas: titulos.map((t, i) => ({ titulo: t, ancho: anchos[i] ?? 14, texto: i === 0 || i === 7 })), filas, impresion: { horizontal: true, unaPaginaDeAncho: true, repetirFilas: [5, 5] } };
}

/** "Emprendedoras y lideres - {filtros} - {fecha}.xlsx" (sin caracteres que no aceptan los archivos). */
export function nombreArchivoPersonas(filtros: string[], hoy: string): string {
  const f = (filtros.length ? filtros.join(', ') : 'todas').replace(/[\\/:*?"<>|]+/g, '-').slice(0, 120);
  return `Emprendedoras y lideres - ${f} - ${hoy}.xlsx`;
}
