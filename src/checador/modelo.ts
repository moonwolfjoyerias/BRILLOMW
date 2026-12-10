// Checador: cálculos puros (sin Firebase), para probarlos.
//
// Movimientos del día: entrada → salida a comer → regreso de comida → salida.
// Las horas siempre son las de la tienda (America/Mexico_City). Ningún turno
// cruza la medianoche. Retardos y faltas comparan contra el horario semanal;
// nada de esto toca la nómina ni los pagos.

export type TipoMovimiento = 'entrada' | 'salida_comida' | 'regreso_comida' | 'salida';
export const ORDEN_MOVIMIENTOS: TipoMovimiento[] = ['entrada', 'salida_comida', 'regreso_comida', 'salida'];
export const NOMBRE_MOVIMIENTO: Record<TipoMovimiento, string> = {
  entrada: 'Entrada',
  salida_comida: 'Salida a comer',
  regreso_comida: 'Regreso de comida',
  salida: 'Salida'
};

export type MarcaChecada = 'fuera_de_orden' | 'sin_ubicacion' | 'lejos' | 'agregado';
export const NOMBRE_MARCA: Record<MarcaChecada, string> = {
  fuera_de_orden: 'Fuera de orden',
  sin_ubicacion: 'Sin ubicación',
  lejos: 'Lejos de la tienda',
  agregado: 'Agregado a mano'
};

export interface Ubicacion { lat: number; lng: number; precision: number }

export interface Checada {
  id: string;
  personaUid: string;
  nombre: string;
  tipo: TipoMovimiento;
  fechaLocal: string;
  /** Hora del servidor en milisegundos (null mientras llega). */
  horaMs: number | null;
  ubicacion: Ubicacion | null;
  lejosDeTienda: boolean;
  fotoRuta: string | null;
  fotoBorrada: boolean;
  cuentaEnSesion: string;
  dispositivo: string;
  marcas: MarcaChecada[];
  agregadoPor: { uid: string; nombre: string } | null;
  motivo: string;
  anulada: { uid: string; nombre: string; motivo: string; en: string } | null;
}

export interface ConfigChecador {
  tienda: { lat: number; lng: number } | null;
  radioMetros: number;
  toleranciaMin: number;
  avisoMin: number;
}
export const CONFIG_CHECADOR_INICIAL: ConfigChecador = { tienda: null, radioMetros: 150, toleranciaMin: 10, avisoMin: 10 };
/** La salida no checada se avisa 30 minutos después de la hora de salida. */
export const AVISO_SALIDA_MIN = 30;
/** Las fotos se pueden borrar cuando cumplen 7 días (la checada se queda). */
export const DIAS_FOTO = 7;

// ------------------------------------------------------------ fechas y horas de la tienda

export const ZONA_TIENDA = 'America/Mexico_City';

/** YYYY-MM-DD en la tienda. */
export function fechaTienda(d: Date = new Date()): string {
  return d.toLocaleDateString('en-CA', { timeZone: ZONA_TIENDA });
}

/** Minutos desde la medianoche, en la tienda (9:58 → 598). */
export function minutosTienda(d: Date): number {
  const partes = new Intl.DateTimeFormat('en-GB', { timeZone: ZONA_TIENDA, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(d);
  const h = Number(partes.find(p => p.type === 'hour')?.value ?? 0);
  const m = Number(partes.find(p => p.type === 'minute')?.value ?? 0);
  return h * 60 + m;
}

/** "HH:MM" → minutos; null si no es una hora válida. */
export function aMinutos(hhmm: string | undefined | null): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm ?? '').trim());
  if (!m) return null;
  const h = Number(m[1]);
  const mi = Number(m[2]);
  return h < 24 && mi < 60 ? h * 60 + mi : null;
}

/** 598 → "9:58". */
export const textoHora = (min: number) => `${Math.floor(min / 60)}:${String(min % 60).padStart(2, '0')}`;

/** 125 → "2 h 05 min"; 40 → "40 min". */
export function textoDuracion(min: number): string {
  const m = Math.max(0, Math.round(min));
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')} min`;
}

const utc = (fecha: string) => new Date(`${fecha}T12:00:00Z`);
export function sumarDias(fecha: string, n: number): string {
  const d = utc(fecha);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
/** El jueves con que empieza la semana de esa fecha (los horarios van de jueves a miércoles). */
export function inicioSemana(fecha: string): string {
  const dia = utc(fecha).getUTCDay(); // 0 domingo … 4 jueves … 6 sábado
  return sumarDias(fecha, -((dia + 3) % 7));
}

// ------------------------------------------------------------ horarios

export type DiaSemana = 'lun' | 'mar' | 'mie' | 'jue' | 'vie' | 'sab' | 'dom';
/** En el orden de la semana de horarios: de jueves a miércoles. */
export const DIAS_SEMANA: DiaSemana[] = ['jue', 'vie', 'sab', 'dom', 'lun', 'mar', 'mie'];
export const NOMBRE_DIA: Record<DiaSemana, string> = { lun: 'Lunes', mar: 'Martes', mie: 'Miércoles', jue: 'Jueves', vie: 'Viernes', sab: 'Sábado', dom: 'Domingo' };

export interface HorarioDia {
  descanso: boolean;
  entrada: string;
  salidaComida: string;
  regresoComida: string;
  salida: string;
}
export const DIA_VACIO: HorarioDia = { descanso: false, entrada: '', salidaComida: '', regresoComida: '', salida: '' };

export interface HorarioSemana {
  personaUid: string;
  nombre: string;
  /** El jueves con que empieza la semana (YYYY-MM-DD). */
  inicio: string;
  dias: Record<DiaSemana, HorarioDia>;
}

export const idHorario = (personaUid: string, inicio: string) => `${personaUid}__${inicio}`;
const POR_DIA_UTC: DiaSemana[] = ['dom', 'lun', 'mar', 'mie', 'jue', 'vie', 'sab'];
export const diaDeFecha = (fecha: string): DiaSemana => POR_DIA_UTC[utc(fecha).getUTCDay()];

/** El horario de un día (null si no hay horario capturado o el día está vacío). */
export function horarioDelDia(semana: HorarioSemana | null | undefined, fecha: string): HorarioDia | null {
  if (!semana) return null;
  const d = semana.dias[diaDeFecha(fecha)];
  if (!d) return null;
  if (d.descanso) return d;
  return aMinutos(d.entrada) === null ? null : d;
}

/** ¿El horario del día tiene sentido? (error para mostrar, o null). */
export function revisarHorarioDia(d: HorarioDia): string | null {
  if (d.descanso) return null;
  const vals = [d.entrada, d.salidaComida, d.regresoComida, d.salida];
  if (vals.every(v => !v)) return null; // sin horario ese día
  const e = aMinutos(d.entrada);
  const s = aMinutos(d.salida);
  if (e === null || s === null) return 'Falta la hora de entrada o de salida.';
  if (s <= e) return 'La salida debe ser después de la entrada (los turnos no cruzan la medianoche).';
  const sc = aMinutos(d.salidaComida);
  const rc = aMinutos(d.regresoComida);
  if ((sc === null) !== (rc === null)) return 'Pon la salida a comer y el regreso, o ninguno.';
  if (sc !== null && rc !== null && !(e < sc && sc < rc && rc < s)) return 'La comida debe quedar entre la entrada y la salida.';
  return null;
}

// ------------------------------------------------------------ siguiente movimiento y orden

const vigentes = (cs: Checada[]) => cs.filter(c => !c.anulada);
const porHora = (a: Checada, b: Checada) => (a.horaMs ?? Infinity) - (b.horaMs ?? Infinity);

/** Lo checado por esa persona ese día, sin anuladas, en orden. */
export function movimientosDelDia(checadas: Checada[], personaUid: string, fecha: string): Checada[] {
  return vigentes(checadas).filter(c => c.personaUid === personaUid && c.fechaLocal === fecha).sort(porHora);
}

/** Lo que BRILLO propone según lo último del día (null: ya checó su salida). */
export function siguienteMovimiento(ultimo: TipoMovimiento | null): TipoMovimiento | null {
  if (!ultimo) return 'entrada';
  const i = ORDEN_MOVIMIENTOS.indexOf(ultimo);
  return i === ORDEN_MOVIMIENTOS.length - 1 ? null : ORDEN_MOVIMIENTOS[i + 1];
}

export type RevisionMovimiento =
  | { ok: true; fueraDeOrden: false }
  | { ok: true; fueraDeOrden: true; aviso: string }
  | { ok: false; error: string };

/** ¿Se puede checar este movimiento después de lo último del día? */
export function revisarMovimiento(ultimo: TipoMovimiento | null, tipo: TipoMovimiento): RevisionMovimiento {
  if (ultimo === tipo) return { ok: false, error: tipo === 'entrada' ? 'Ya checaste tu entrada.' : `Ya checaste "${NOMBRE_MOVIMIENTO[tipo]}".` };
  if (tipo !== 'entrada' && (!ultimo || ultimo === 'salida')) return { ok: false, error: 'Primero checa tu entrada.' };
  if (tipo === siguienteMovimiento(ultimo)) return { ok: true, fueraDeOrden: false };
  const despues = ultimo ? `después de "${NOMBRE_MOVIMIENTO[ultimo]}"` : 'como primer movimiento del día';
  return { ok: true, fueraDeOrden: true, aviso: `"${NOMBRE_MOVIMIENTO[tipo]}" ${despues} no es el orden normal. ¿Seguro? Quedará marcado.` };
}

// ------------------------------------------------------------ ubicación

/** Distancia en metros entre dos puntos (fórmula del haversine). */
export function distanciaMetros(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const R = 6371000;
  const rad = (g: number) => (g * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** ¿Checó lejos de la tienda? Sin tienda configurada o sin ubicación, no se marca "lejos". */
export function estaLejos(ubicacion: Ubicacion | null, config: Pick<ConfigChecador, 'tienda' | 'radioMetros'>): boolean {
  if (!ubicacion || !config.tienda) return false;
  return distanciaMetros(ubicacion, config.tienda) > config.radioMetros;
}

export function marcasDeChecada({ fueraDeOrden, ubicacion, lejos, agregado }: { fueraDeOrden: boolean; ubicacion: Ubicacion | null; lejos: boolean; agregado?: boolean }): MarcaChecada[] {
  return [
    ...(fueraDeOrden ? ['fuera_de_orden' as const] : []),
    ...(!ubicacion && !agregado ? ['sin_ubicacion' as const] : []),
    ...(lejos ? ['lejos' as const] : []),
    ...(agregado ? ['agregado' as const] : [])
  ];
}

// ------------------------------------------------------------ evaluación del día

export interface EvaluacionDia {
  fecha: string;
  personaUid: string;
  nombre: string;
  horario: HorarioDia | null;
  sinHorario: boolean;
  descanso: boolean;
  movimientos: Checada[];
  /** Minutos de la tienda de cada movimiento (el primero de cada tipo). */
  horas: Partial<Record<TipoMovimiento, number>>;
  retardoMin: number;
  falta: boolean;
  /** Hoy: ya pasó su hora de entrada (más la tolerancia) y no ha checado. */
  sinEntradaAun: boolean;
  comidaExtraMin: number;
  salidaNoChecada: boolean;
  trabajadoMin: number;
}

/**
 * Horario contra lo checado. `ahoraMin`: minutos de la tienda si el día es
 * hoy (el día sigue), o null si el día ya terminó.
 */
export function evaluarDia(
  { fecha, personaUid, nombre, horario, movimientos }: { fecha: string; personaUid: string; nombre: string; horario: HorarioDia | null; movimientos: Checada[] },
  { toleranciaMin, ahoraMin }: { toleranciaMin: number; ahoraMin: number | null }
): EvaluacionDia {
  const movs = vigentes(movimientos).filter(m => m.horaMs !== null).sort(porHora);
  const horas: Partial<Record<TipoMovimiento, number>> = {};
  for (const m of movs) if (horas[m.tipo] === undefined) horas[m.tipo] = minutosTienda(new Date(m.horaMs!));

  // Horas trabajadas: tramos cerrados, sin contar la comida.
  let trabajadoMin = 0;
  let abierto: number | null = null;
  for (const m of movs) {
    const t = minutosTienda(new Date(m.horaMs!));
    if (m.tipo === 'entrada' || m.tipo === 'regreso_comida') abierto = t;
    else if (abierto !== null) { trabajadoMin += Math.max(0, t - abierto); abierto = null; }
  }

  const base = { fecha, personaUid, nombre, horario, movimientos: movs, horas, trabajadoMin };
  const nada = { retardoMin: 0, falta: false, sinEntradaAun: false, comidaExtraMin: 0, salidaNoChecada: false };
  if (!horario) return { ...base, sinHorario: true, descanso: false, ...nada };
  if (horario.descanso) return { ...base, sinHorario: false, descanso: true, ...nada };

  const entradaProg = aMinutos(horario.entrada)!;
  const salidaProg = aMinutos(horario.salida);
  const terminado = (limite: number | null) => ahoraMin === null || (limite !== null && ahoraMin > limite);

  const entro = horas.entrada !== undefined;
  const falta = !entro && terminado(salidaProg);
  const sinEntradaAun = !entro && !falta && ahoraMin !== null && ahoraMin > entradaProg + toleranciaMin;
  const retardo = entro ? horas.entrada! - entradaProg : 0;
  const retardoMin = retardo > toleranciaMin ? retardo : 0;

  let comidaExtraMin = 0;
  const sc = aMinutos(horario.salidaComida);
  const rc = aMinutos(horario.regresoComida);
  if (sc !== null && rc !== null && horas.salida_comida !== undefined && horas.regreso_comida !== undefined) {
    const extra = (horas.regreso_comida - horas.salida_comida) - (rc - sc);
    if (extra > toleranciaMin) comidaExtraMin = extra;
  }

  const salidaNoChecada = entro && horas.salida === undefined && terminado(salidaProg === null ? null : salidaProg + AVISO_SALIDA_MIN);
  return { ...base, sinHorario: false, descanso: false, retardoMin, falta, sinEntradaAun, comidaExtraMin, salidaNoChecada };
}

// ------------------------------------------------------------ avisos "no ha checado"

/** Lo que se sabe de hoy de cada persona (sin foto ni ubicación): lo lee cualquier sesión. */
export interface ResumenPersonaHoy { nombre: string; tipos: TipoMovimiento[] }

export interface AvisoChecador { id: string; personaUid: string; nombre: string; tipo: 'entrada' | 'regreso_comida' | 'salida'; texto: string }

const primerNombre = (n: string) => n.trim().split(/\s+/)[0] || n;

/** Quién debía checar y no lo ha hecho. El aviso se quita en cuanto la persona checa. */
export function avisosPendientes(
  horarios: HorarioSemana[],
  resumen: Record<string, ResumenPersonaHoy>,
  fecha: string,
  ahoraMin: number,
  config: Pick<ConfigChecador, 'avisoMin'>
): AvisoChecador[] {
  const r: AvisoChecador[] = [];
  for (const h of horarios) {
    const d = horarioDelDia(h, fecha);
    if (!d || d.descanso) continue;
    const tipos = resumen[h.personaUid]?.tipos ?? [];
    const nombre = primerNombre(resumen[h.personaUid]?.nombre || h.nombre);
    const ultimo = tipos[tipos.length - 1];
    const e = aMinutos(d.entrada);
    const rc = aMinutos(d.regresoComida);
    const s = aMinutos(d.salida);
    const id = (tipo: string) => `checador-${fecha}-${h.personaUid}-${tipo}`;
    if (!tipos.includes('entrada')) {
      if (e !== null && ahoraMin >= e + config.avisoMin && (s === null || ahoraMin < s)) {
        r.push({ id: id('entrada'), personaUid: h.personaUid, nombre, tipo: 'entrada', texto: `${nombre} entraba a las ${textoHora(e)} y no ha checado.` });
      }
      continue;
    }
    if (ultimo === 'salida_comida' && rc !== null && ahoraMin >= rc + config.avisoMin) {
      r.push({ id: id('regreso'), personaUid: h.personaUid, nombre, tipo: 'regreso_comida', texto: `${nombre} salió a comer, debía regresar a las ${textoHora(rc)} y no ha checado su regreso.` });
    } else if (!tipos.includes('salida') && s !== null && ahoraMin >= s + AVISO_SALIDA_MIN) {
      r.push({ id: id('salida'), personaUid: h.personaUid, nombre, tipo: 'salida', texto: `${nombre} salía a las ${textoHora(s)} y no ha checado su salida.` });
    }
  }
  return r;
}

// ------------------------------------------------------------ correcciones

/** Agregar o anular un movimiento siempre lleva motivo. */
export function revisarMotivo(motivo: string): string | null {
  return motivo.trim().length >= 5 ? null : 'Escribe el motivo (al menos 5 letras).';
}

// ------------------------------------------------------------ exportar

const celda = (v: string | number) => {
  const s = String(v);
  return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export function csvEvaluaciones(evs: EvaluacionDia[]): string {
  const h = (m: number | undefined) => (m === undefined ? '' : textoHora(m));
  const filas = [
    ['Fecha', 'Persona', 'Horario entrada', 'Horario salida', 'Entrada', 'Salida a comer', 'Regreso de comida', 'Salida', 'Retardo (min)', 'Falta', 'Comida extra (min)', 'Salida no checada', 'Horas trabajadas', 'Notas'],
    ...evs.map(e => [
      e.fecha, e.nombre,
      e.horario?.descanso ? 'Descanso' : e.horario?.entrada ?? '', e.horario?.descanso ? '' : e.horario?.salida ?? '',
      h(e.horas.entrada), h(e.horas.salida_comida), h(e.horas.regreso_comida), h(e.horas.salida),
      e.retardoMin, e.falta ? 'Sí' : '', e.comidaExtraMin, e.salidaNoChecada ? 'Sí' : '',
      (e.trabajadoMin / 60).toFixed(2),
      [e.sinHorario ? 'Sin horario' : '', ...[...new Set(e.movimientos.flatMap(m => m.marcas))].map(m => NOMBRE_MARCA[m])].filter(Boolean).join(' · ')
    ])
  ];
  return '﻿' + filas.map(f => f.map(celda).join(',')).join('\r\n');
}

/** "Mozilla/5.0 (iPad; CPU OS 17_2 …)" → "iPad · Safari". */
export function dispositivoCorto(ua: string): string {
  const equipo = /iPad/.test(ua) ? 'iPad' : /iPhone/.test(ua) ? 'iPhone' : /Android/.test(ua) ? (/Mobile/.test(ua) ? 'Android (celular)' : 'Android (tablet)') : /Windows/.test(ua) ? 'Windows' : /Mac OS/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : 'Otro';
  const nav = /Edg\//.test(ua) ? 'Edge' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : '';
  return [equipo, nav].filter(Boolean).join(' · ');
}
