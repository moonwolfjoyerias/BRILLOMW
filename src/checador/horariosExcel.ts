// Horarios desde el Excel semanal (hoja "Rol"): lo que se lee del archivo,
// sin escribir nada. Las filas "Dia", "Fecha" y "Colaborador" se buscan por
// su texto (arriba puede haber una fila de notas, p. ej. "POSADA"); cada
// día ocupa 2 columnas (Entrada, Salida) y la semana la marca la fecha del
// jueves. Cada persona trae horas de Excel (fracción del día) o "DESCANSO".
import type { ValorLeido } from '../exportar/leerXlsx';
import { fechaDeSerieExcel } from '../exportar/leerXlsx';
import { DIAS_SEMANA, DIA_VACIO, diaDeFecha, revisarHorarioDia, type DiaSemana, type HorarioDia, type HorarioSemana } from './modelo';

/** Sin acentos, minúsculas y sin espacios de más. */
export const normalizarTexto = (v: unknown) => String(v ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

const DIA_POR_NOMBRE: Record<string, DiaSemana> = { jueves: 'jue', viernes: 'vie', sabado: 'sab', domingo: 'dom', lunes: 'lun', martes: 'mar', miercoles: 'mie' };

export interface CeldaExcel {
  /** El día como se guardaría; null si no se entiende. */
  dia: HorarioDia | null;
  /** Lo que decía el Excel (para mostrarlo si no se entiende). */
  texto: string;
  error: string | null;
}

export interface FilaExcel { nombre: string; dias: Record<DiaSemana, CeldaExcel> }

export type RolLeido = { ok: true; inicio: string; filas: FilaExcel[] } | { ok: false; error: string };

/** La hoja "Rol" del libro (sin importar mayúsculas ni espacios). */
export function hojaRol<T extends { nombre: string }>(libro: T[]): T | null {
  return libro.find(h => normalizarTexto(h.nombre) === 'rol') ?? null;
}

/** Fecha de una celda: número de serie de Excel o texto dd/mm/aaaa o aaaa-mm-dd. */
export function fechaDeCelda(v: ValorLeido): string | null {
  if (typeof v === 'number' && v > 20000) return fechaDeSerieExcel(Math.floor(v));
  const t = String(v ?? '').trim();
  let m = /^(\d{4})-(\d{2})-(\d{2})/.exec(t);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = /^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})$/.exec(t);
  if (m) {
    const a = m[3].length === 2 ? `20${m[3]}` : m[3];
    return `${a}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  }
  return null;
}

/** Hora de una celda: fracción del día de Excel (o fecha con hora) o texto "12:00", "5:30 pm". */
export function horaDeCelda(v: ValorLeido): string | null {
  let min: number | null = null;
  if (typeof v === 'number' && v >= 0) min = Math.round((v % 1) * 1440) % 1440;
  else {
    const m = /^(\d{1,2})(?::(\d{2}))?(?::\d{2})?\s*([ap])?\.?\s*m?\.?$/i.exec(String(v ?? '').trim());
    if (m) {
      let h = Number(m[1]);
      const mm = Number(m[2] ?? 0);
      const ap = m[3]?.toLowerCase();
      if (ap === 'p' && h < 12) h += 12;
      if (ap === 'a' && h === 12) h = 0;
      if (h < 24 && mm < 60 && (m[2] !== undefined || ap)) min = h * 60 + mm;
    }
  }
  return min === null ? null : `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
}

const vacia = (v: ValorLeido) => v === null || v === undefined || String(v).trim() === '';
const esDescanso = (v: ValorLeido) => normalizarTexto(v).includes('descanso');
const textoCelda = (v: ValorLeido) => (typeof v === 'number' ? horaDeCelda(v) ?? String(v) : String(v ?? '').trim());

/** Un día (entrada y salida) tal como se guardaría, sin hora de comida. */
export function celdaDeDia(entrada: ValorLeido, salida: ValorLeido): CeldaExcel {
  const texto = [textoCelda(entrada), textoCelda(salida)].filter(Boolean).join(' – ');
  if (vacia(entrada) && vacia(salida)) return { dia: { ...DIA_VACIO }, texto: '', error: null };
  if (esDescanso(entrada) || esDescanso(salida)) {
    if ((esDescanso(entrada) || vacia(entrada)) && (esDescanso(salida) || vacia(salida))) return { dia: { ...DIA_VACIO, descanso: true }, texto, error: null };
    return { dia: null, texto, error: 'Dice descanso en una celda y una hora en la otra.' };
  }
  const e = horaDeCelda(entrada);
  const s = horaDeCelda(salida);
  if (!e || !s) return { dia: null, texto, error: !e && !vacia(entrada) ? 'No se entiende la hora de entrada.' : !s && !vacia(salida) ? 'No se entiende la hora de salida.' : 'Falta la hora de entrada o de salida.' };
  const dia: HorarioDia = { ...DIA_VACIO, entrada: e, salida: s };
  const err = revisarHorarioDia(dia);
  return err ? { dia: null, texto, error: err } : { dia, texto, error: null };
}

const filaCon = (filas: ValorLeido[][], texto: string) => {
  for (let i = 0; i < filas.length; i++) {
    const j = (filas[i] ?? []).findIndex(c => normalizarTexto(c) === texto);
    if (j >= 0) return { fila: i, col: j };
  }
  return null;
};

const fechaLarga = (f: string) => new Date(`${f}T12:00:00Z`).toLocaleDateString('es-MX', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

/** Lee la hoja "Rol". */
export function interpretarRol(filas: ValorLeido[][]): RolLeido {
  const fDia = filaCon(filas, 'dia');
  const fFecha = filaCon(filas, 'fecha');
  const fColab = filaCon(filas, 'colaborador');
  if (!fDia || !fFecha || !fColab) {
    const faltan = [!fDia && '"Dia"', !fFecha && '"Fecha"', !fColab && '"Colaborador"'].filter(Boolean).join(', ');
    return { ok: false, error: `No encontré la fila ${faltan} en la hoja "Rol". Revisa que sea el Excel de horarios de la semana.` };
  }
  // Columnas de cada día (la de Entrada; Salida es la siguiente).
  const columnas: { dia: DiaSemana; col: number }[] = [];
  (filas[fDia.fila] ?? []).forEach((c, col) => {
    const d = DIA_POR_NOMBRE[normalizarTexto(c)];
    if (d && !columnas.some(x => x.dia === d)) columnas.push({ dia: d, col });
  });
  if (columnas.length !== 7) return { ok: false, error: `La fila "Dia" debe traer los 7 días (jueves a miércoles); encontré ${columnas.length}.` };
  const primera = columnas.reduce((a, b) => (b.col < a.col ? b : a));
  const inicio = fechaDeCelda((filas[fFecha.fila] ?? [])[primera.col]);
  if (!inicio) return { ok: false, error: 'No se entiende la fecha del primer día en la fila "Fecha".' };
  if (diaDeFecha(inicio) !== 'jue') {
    return { ok: false, error: `La semana del Excel empieza el ${fechaLarga(inicio)}. Las semanas de horarios empiezan en jueves: revisa la fila "Fecha".` };
  }

  const out: FilaExcel[] = [];
  for (let i = fColab.fila + 1; i < filas.length; i++) {
    const f = filas[i] ?? [];
    const nombre = String(f[fColab.col] ?? '').trim();
    if (!nombre || nombre.startsWith('*')) break;
    const dias = Object.fromEntries(columnas.map(({ dia, col }) => [dia, celdaDeDia(f[col] ?? null, f[col + 1] ?? null)])) as Record<DiaSemana, CeldaExcel>;
    out.push({ nombre, dias });
  }
  if (!out.length) return { ok: false, error: 'No encontré personas debajo de la fila "Colaborador".' };
  return { ok: true, inicio, filas: out };
}

// ------------------------------------------------------------ personas

export interface PersonaHorario { uid: string; nombre: string }

export const primerNombre = (nombre: string) => normalizarTexto(nombre).split(' ')[0] ?? '';

/**
 * A quién corresponde un nombre del Excel: la elección recordada (si esa
 * persona sigue en Horarios) o la única con ese primer nombre. Si no hay o
 * hay varias, `uid` es null y `candidatas` son las que coinciden.
 */
export function emparejar(nombreExcel: string, personas: PersonaHorario[], recordados: Record<string, string>): { uid: string | null; candidatas: PersonaHorario[] } {
  const clave = normalizarTexto(nombreExcel);
  const rec = recordados[clave];
  const coinciden = personas.filter(p => primerNombre(p.nombre) === primerNombre(nombreExcel) || normalizarTexto(p.nombre) === clave);
  if (rec && personas.some(p => p.uid === rec)) return { uid: rec, candidatas: coinciden };
  return { uid: coinciden.length === 1 ? coinciden[0].uid : null, candidatas: coinciden };
}

/** ¿El día cambia contra lo guardado? (lo que no estaba guardado cuenta como vacío). */
export function cambiaDia(nuevo: HorarioDia | null, antes: HorarioDia | undefined): boolean {
  if (!nuevo) return false;
  const a = antes ?? DIA_VACIO;
  const norm = (d: HorarioDia) => (d.descanso ? 'descanso' : `${d.entrada}|${d.salidaComida}|${d.regresoComida}|${d.salida}`);
  return norm(nuevo) !== norm(a);
}

/** La semana completa que se guardaría para una fila del Excel (null si alguna celda no se entiende). */
export function semanaDeFila(fila: FilaExcel, persona: PersonaHorario, inicio: string): HorarioSemana | null {
  if (DIAS_SEMANA.some(k => !fila.dias[k].dia)) return null;
  return { personaUid: persona.uid, nombre: persona.nombre, inicio, dias: Object.fromEntries(DIAS_SEMANA.map(k => [k, fila.dias[k].dia!])) as Record<DiaSemana, HorarioDia> };
}

/** Texto corto de un día para la vista previa. */
export const textoCeldaPrevia = (c: CeldaExcel) => (c.error ? c.texto || '?' : c.dia?.descanso ? 'Descanso' : c.dia?.entrada ? `${c.dia.entrada}–${c.dia.salida}` : '—');

