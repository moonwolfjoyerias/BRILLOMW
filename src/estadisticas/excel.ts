// Estadísticas → "Descargar Excel" (solo Administración). Puro.
// No recalcula nada: cada sección de la pantalla entrega lo que YA calculó con
// las funciones de modelo.ts (con los filtros puestos) y aquí solo se acomoda
// en hojas, tablas y gráficas nativas de Excel.
import type { Celda, GraficaHoja, Hoja } from '../exportar/xlsx';

export type TipoGrafica = GraficaHoja['tipo'];

export interface TablaExcel {
  /** Mismo título que en pantalla (también el de la gráfica). */
  titulo: string;
  nota?: string;
  columnas: { titulo: string; dinero?: boolean }[];
  filas: (string | number)[][];
  /** Gráfica de la tabla: categorías en la columna 0 y una serie por cada índice de `series`. */
  grafica?: { tipo: TipoGrafica; series: number[]; top?: number };
  /** Texto si no hay filas (igual que el aviso de la pantalla). */
  vacio?: string;
}

export interface Indicador { etiqueta: string; valor: string | number; dinero?: boolean; nota?: string }

export interface SeccionExcel { indicadores: Indicador[]; tablas: TablaExcel[]; notas?: string[] }

/** Lo que entrega una parte de una sección: lista, con error o todavía cargando (null). */
export type EstadoSeccion = SeccionExcel | 'error' | null;

/** Hojas en orden (después de "Resumen"). */
export const HOJAS = ['Ventas', 'Productos', 'Emprendedoras', 'Equipos', 'Comisiones', 'Inscripciones', 'Constancia', 'Nómina y staff', 'Uso de la plataforma'] as const;
export type NombreHoja = typeof HOJAS[number];

export const SIN_LEER = 'No se pudo leer esta sección';
export const TOP_GRAFICA = 15;

export interface MetaExcel {
  desde: string;
  hasta: string;
  periodo: string;
  filtros: string[];
  descargadoEn: Date;
  por: string;
}

export const nombreArchivoEstadisticas = (m: Pick<MetaExcel, 'desde' | 'hasta'>) => `Estadisticas MW ${m.desde} a ${m.hasta}.xlsx`;
export const horaMexico = (d: Date) => d.toLocaleString('es-MX', { timeZone: 'America/Mexico_City', dateStyle: 'long', timeStyle: 'short' });

// ------------------------------------------------------------ ayudas para las secciones

/** BarrasTiempo → tabla por día/mes (+ Total si hay varias series) con gráfica de columnas. */
export function tablaTiempo<T extends { etiqueta: string }>(titulo: string, datos: T[], series: { clave: keyof T & string; nombre: string }[], o: { dinero?: boolean; periodo?: string; apilada?: boolean; nota?: string } = {}): TablaExcel {
  const conTotal = series.length > 1;
  return {
    titulo, nota: o.nota,
    columnas: [{ titulo: o.periodo ?? 'Periodo' }, ...series.map(s => ({ titulo: s.nombre, dinero: o.dinero })), ...(conTotal ? [{ titulo: 'Total', dinero: o.dinero }] : [])],
    filas: datos.map(d => {
      const vals = series.map(s => Number(d[s.clave]) || 0);
      return [d.etiqueta, ...vals, ...(conTotal ? [vals.reduce((a, b) => a + b, 0)] : [])];
    }),
    // Igual que la pantalla: varias series se ven una encima de otra.
    grafica: { tipo: (o.apilada ?? true) && conTotal ? 'columnasApiladas' : 'columnas', series: series.map((_, i) => i + 1) }
  };
}

/** BarrasH → tabla (todas las filas) con gráfica de barras horizontales (las primeras 15). */
export function tablaBarras(titulo: string, filas: { etiqueta: string; valor: number; detalle?: string }[], o: { valor: string; dinero?: boolean; detalle?: string; nota?: string; vacio?: string; extra?: { titulo: string; dinero?: boolean; valores: (string | number)[] }; top?: number }): TablaExcel {
  return {
    titulo, nota: o.nota, vacio: o.vacio,
    columnas: [{ titulo: 'Nombre' }, { titulo: o.valor, dinero: o.dinero }, ...(o.extra ? [{ titulo: o.extra.titulo, dinero: o.extra.dinero }] : []), ...(o.detalle ? [{ titulo: o.detalle }] : [])],
    filas: filas.map((f, i) => [f.etiqueta, f.valor, ...(o.extra ? [o.extra.valores[i] ?? ''] : []), ...(o.detalle ? [f.detalle ?? ''] : [])]),
    grafica: { tipo: 'barras', series: [1], top: o.top ?? TOP_GRAFICA }
  };
}

/** Lista sin gráfica (Agotados, etc.). */
export const tablaLista = (titulo: string, columnas: { titulo: string; dinero?: boolean }[], filas: (string | number)[][], vacio?: string): TablaExcel => ({ titulo, columnas, filas, vacio });

/** Junta las partes de una hoja (p. ej. Nómina + Actividades del staff). */
export function juntar(partes: EstadoSeccion[]): EstadoSeccion {
  const listas = partes.filter((p): p is SeccionExcel => !!p && p !== 'error');
  if (!listas.length) return partes.includes('error') ? 'error' : null;
  return {
    indicadores: listas.flatMap(p => p.indicadores),
    tablas: listas.flatMap(p => p.tablas),
    notas: [...listas.flatMap(p => p.notas ?? []), ...(partes.some(p => p === 'error' || p === null) ? [`Una parte de esta sección: ${SIN_LEER.toLowerCase()}.`] : [])]
  };
}

// ------------------------------------------------------------ libro

const ANCHO_TABLA = [36, 22, 18, 18, 24];
const COLS_GRAFICA = 8;

const celdaDe = (v: string | number, dinero?: boolean): Celda => (dinero && typeof v === 'number' ? { dinero: v } : v);

/** Una hoja de sección: título, notas, indicadores y cada tabla con su gráfica a la derecha. */
export function hojaSeccion(nombre: string, s: EstadoSeccion): Hoja {
  const filas: Celda[][] = [[{ titulo: nombre }]];
  const graficas: GraficaHoja[] = [];
  if (!s || s === 'error') {
    filas.push([SIN_LEER]);
    return { nombre, columnas: ANCHO_TABLA.map(a => ({ titulo: '', ancho: a })), filas, sinEncabezado: true };
  }
  (s.notas ?? []).forEach(n => filas.push([n]));
  if (s.indicadores.length) {
    filas.push([]);
    filas.push([{ titulo: 'Indicador' }, { titulo: 'Valor' }, { titulo: 'Nota' }]);
    s.indicadores.forEach(i => filas.push([i.etiqueta, celdaDe(i.valor, i.dinero), i.nota ?? '']));
  }
  let anchoMax = 3;
  for (const t of s.tablas) {
    filas.push([]);
    const filaTitulo = filas.length + 1;
    filas.push([{ titulo: t.titulo }, ...(t.nota ? [t.nota] : [])]);
    const filaEnc = filas.length + 1;
    filas.push(t.columnas.map(c => ({ titulo: c.titulo })));
    anchoMax = Math.max(anchoMax, t.columnas.length);
    if (!t.filas.length) { filas.push([t.vacio ?? 'Sin datos en el periodo.']); continue; }
    t.filas.forEach(f => filas.push(f.map((v, i) => celdaDe(v, t.columnas[i]?.dinero))));
    const ultima = filaEnc + t.filas.length;
    if (t.grafica) {
      const hasta = Math.min(ultima, filaEnc + (t.grafica.top ?? t.filas.length));
      const alto = Math.max(16, t.grafica.tipo === 'barras' ? (hasta - filaEnc) * 1.6 + 6 : 16);
      graficas.push({
        tipo: t.grafica.tipo,
        titulo: t.titulo,
        categorias: { columna: 0, desde: filaEnc + 1, hasta },
        series: t.grafica.series.map(c => ({ nombre: { columna: c, fila: filaEnc }, valores: { columna: c, desde: filaEnc + 1, hasta } })),
        dinero: t.grafica.series.some(c => t.columnas[c]?.dinero),
        posicion: { columna: 0, fila: filaTitulo, columnas: COLS_GRAFICA, filas: Math.round(alto) }
      });
      // Deja espacio para que la gráfica no tape la siguiente tabla.
      const libres = filaTitulo + Math.round(alto) - (filas.length + 1);
      for (let k = 0; k < libres; k++) filas.push([]);
    }
  }
  // Las gráficas van a la derecha de la tabla más ancha.
  graficas.forEach(g => { g.posicion.columna = anchoMax + 1; });
  return { nombre, columnas: ANCHO_TABLA.concat(Array(Math.max(0, anchoMax - ANCHO_TABLA.length)).fill(16)).map(a => ({ titulo: '', ancho: a })), filas, sinEncabezado: true, graficas };
}

/** Hoja "Resumen": periodo, filtros, fecha y hora (México), quién, e indicadores de cada sección. */
export function hojaResumen(m: MetaExcel, secciones: [string, EstadoSeccion][]): Hoja {
  const filas: Celda[][] = [
    [{ titulo: 'Estadísticas MW' }],
    ['Periodo', `${m.periodo} (${m.desde} a ${m.hasta})`],
    ['Filtros', m.filtros.length ? m.filtros.join(' · ') : 'Sin filtros'],
    ['Descargado', `${horaMexico(m.descargadoEn)} (hora de México)`],
    ['Descargó', m.por]
  ];
  for (const [nombre, s] of secciones) {
    filas.push([]);
    filas.push([{ titulo: nombre }]);
    if (!s || s === 'error') { filas.push([SIN_LEER]); continue; }
    if (!s.indicadores.length) filas.push(['Sin indicadores (ver su hoja).']);
    s.indicadores.forEach(i => filas.push([i.etiqueta, celdaDe(i.valor, i.dinero), i.nota ?? '']));
  }
  return { nombre: 'Resumen', columnas: [{ titulo: '', ancho: 36 }, { titulo: '', ancho: 30 }, { titulo: '', ancho: 44 }], filas, sinEncabezado: true };
}

export function libroEstadisticas(m: MetaExcel, secciones: Map<string, EstadoSeccion>): Hoja[] {
  const lista = HOJAS.map(h => [h, secciones.get(h) ?? null] as [string, EstadoSeccion]);
  return [hojaResumen(m, lista), ...lista.map(([n, s]) => hojaSeccion(n, s))];
}
