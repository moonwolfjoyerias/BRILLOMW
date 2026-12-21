// Checador: lecturas y escrituras en Firestore y Storage.
//
// - checadas/{id}: un documento por movimiento. Solo se CREAN; nunca se
//   editan ni se borran. Anular un movimiento y quitar una foto vieja agregan
//   campos nuevos (solo Administración y Encargado). Las leen solo ellos.
// - checadorDia/{fecha}: lo checado de hoy por persona, SIN foto ni
//   ubicación. Lo lee cualquier sesión de la tienda para el aviso "no ha checado".
// - horariosPersonal/{personaUid__lunes}: horario semanal (Admin y Encargado).
// - checadorConfig/general: ubicación de la tienda, radio, tolerancia y aviso (Admin).
// - checadorPrivacidad/{personaUid}: ya leyó el aviso de privacidad.
// - Fotos: Storage checador/{fecha}/{id}.jpg (las ven solo Admin y Encargado).
// La hora de cada checada es la del servidor (serverTimestamp), nunca la del aparato.
import { useEffect, useState } from 'react';
import { deleteObject, getDownloadURL, ref as refArchivo, uploadBytes } from 'firebase/storage';
import {
  collection, doc, getDoc, getDocs, onSnapshot, query, runTransaction, serverTimestamp, setDoc, sistema, updateDoc, where, writeBatch,
  Timestamp, type Firestore
} from '../datos/firestore';
import { conIdentidad } from '../datos/identidad';
import { storage } from '../firebase';
import { conOrigen, nuevoRegistroActividad } from '../pagina/actividad';
import { equipoActual } from '../plataforma';
import type { PerfilUsuario } from '../sesion/perfil';
import { esFotoEnVivo, type FotoEnVivo } from './camara';
import {
  CONFIG_CHECADOR_INICIAL, DIA_VACIO, DIAS_FOTO, DIAS_SEMANA, NOMBRE_DIA, NOMBRE_MOVIMIENTO, ORDEN_MOVIMIENTOS, aMinutos, dispositivoCorto,
  estaLejos, fechaTienda, idHorario, marcasDeChecada, revisarMotivo, sumarDias,
  type AvisoChecador, type Checada, type ConfigChecador, type DiaSemana, type HorarioDia, type HorarioSemana, type MarcaChecada,
  type ResumenPersonaHoy, type TipoMovimiento, type Ubicacion
} from './modelo';
import type { PersonaChecador } from './verificar';

export const COL_CHECADAS = 'checadas';
export const COL_CHECADOR_DIA = 'checadorDia';
export const COL_HORARIOS = 'horariosPersonal';
export const COL_CHECADOR_CONFIG = 'checadorConfig';
export const COL_CHECADOR_PRIVACIDAD = 'checadorPrivacidad';
export const rutaFotoChecada = (fecha: string, id: string) => `checador/${fecha}/${id}.jpg`;

type Doc = Record<string, unknown>;
const texto = (v: unknown) => (typeof v === 'string' ? v : '');
const ms = (v: unknown): number | null =>
  v instanceof Timestamp ? v.toMillis() : v && typeof (v as { toMillis?: unknown }).toMillis === 'function' ? (v as Timestamp).toMillis() : typeof v === 'string' && !Number.isNaN(Date.parse(v)) ? Date.parse(v) : null;

export function leerChecada(id: string, d: Doc): Checada {
  const u = d.ubicacion as Doc | null | undefined;
  const ag = d.agregadoPor as Doc | null | undefined;
  const an = d.anulada as Doc | null | undefined;
  return {
    id,
    personaUid: texto(d.personaUid),
    nombre: texto(d.nombre),
    tipo: (ORDEN_MOVIMIENTOS as string[]).includes(texto(d.tipo)) ? (d.tipo as TipoMovimiento) : 'entrada',
    fechaLocal: texto(d.fechaLocal),
    horaMs: ms(d.hora),
    ubicacion: u && typeof u.lat === 'number' && typeof u.lng === 'number' ? { lat: u.lat, lng: u.lng, precision: Number(u.precision) || 0 } : null,
    lejosDeTienda: d.lejosDeTienda === true,
    fotoRuta: texto(d.fotoRuta) || null,
    fotoBorrada: d.fotoBorrada === true,
    cuentaEnSesion: texto(d.cuentaEnSesion),
    dispositivo: texto(d.dispositivo),
    marcas: Array.isArray(d.marcas) ? (d.marcas as MarcaChecada[]) : [],
    agregadoPor: ag ? { uid: texto(ag.uid), nombre: texto(ag.nombre) } : null,
    motivo: texto(d.motivo),
    anulada: an ? { uid: texto(an.uid), nombre: texto(an.nombre), motivo: texto(an.motivo), en: texto(an.en) } : null
  };
}

function leerDia(d: Doc | undefined): HorarioDia {
  if (!d) return { ...DIA_VACIO };
  return { descanso: d.descanso === true, entrada: texto(d.entrada), salidaComida: texto(d.salidaComida), regresoComida: texto(d.regresoComida), salida: texto(d.salida) };
}
export function leerHorario(d: Doc): HorarioSemana {
  const dias = (d.dias ?? {}) as Record<string, Doc>;
  return {
    personaUid: texto(d.personaUid),
    nombre: texto(d.nombre),
    // Los primeros horarios se guardaron con "lunes": se leen igual.
    inicio: texto(d.inicio) || texto(d.lunes),
    dias: Object.fromEntries(DIAS_SEMANA.map(k => [k, leerDia(dias[k])])) as Record<DiaSemana, HorarioDia>
  };
}
export function leerConfig(d: Doc | undefined): ConfigChecador {
  if (!d) return { ...CONFIG_CHECADOR_INICIAL };
  const t = d.tienda as Doc | null | undefined;
  const n = (v: unknown, def: number) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : def);
  return {
    tienda: t && typeof t.lat === 'number' && typeof t.lng === 'number' ? { lat: t.lat, lng: t.lng } : null,
    radioMetros: n(d.radioMetros, CONFIG_CHECADOR_INICIAL.radioMetros),
    toleranciaMin: n(d.toleranciaMin, CONFIG_CHECADOR_INICIAL.toleranciaMin),
    avisoMin: n(d.avisoMin, CONFIG_CHECADOR_INICIAL.avisoMin)
  };
}
export function leerResumenDia(d: Doc | undefined): Record<string, ResumenPersonaHoy> {
  const p = (d?.personas ?? {}) as Record<string, Doc>;
  return Object.fromEntries(Object.entries(p).map(([uid, x]) => [uid, {
    nombre: texto(x.nombre),
    tipos: Array.isArray(x.tipos) ? (x.tipos as TipoMovimiento[]).filter(t => (ORDEN_MOVIMIENTOS as string[]).includes(t)) : []
  }]));
}

async function bitacora(db: Firestore, perfil: PerfilUsuario, accion: string, descripcion: string) {
  const equipo = equipoActual();
  const reg = nuevoRegistroActividad(perfil, 'checador', accion, conOrigen(descripcion, equipo), equipo);
  await setDoc(doc(db, 'auditoria', reg.id), reg);
}

// ------------------------------------------------------------ hooks de lectura

function useDoc<T>(db: Firestore, ruta: [string, string] | null, leer: (d: Doc | undefined) => T): T | null {
  const [v, setV] = useState<T | null>(null);
  const clave = ruta ? ruta.join('/') : '';
  useEffect(() => {
    if (!ruta) return;
    return onSnapshot(doc(db, ruta[0], ruta[1]), s => setV(leer(s.exists() ? (s.data() as Doc) : undefined)), () => setV(leer(undefined)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [db, clave]);
  return v;
}

export const useConfigChecador = (db: Firestore) => useDoc(db, [COL_CHECADOR_CONFIG, 'general'], leerConfig);
export const useResumenDia = (db: Firestore, fecha: string) => useDoc(db, [COL_CHECADOR_DIA, fecha], leerResumenDia);

/** Horarios de una semana (todas las personas). */
export function useHorariosSemana(db: Firestore, inicio: string): HorarioSemana[] | null {
  const [v, setV] = useState<HorarioSemana[] | null>(null);
  useEffect(() => {
    setV(null);
    return onSnapshot(query(collection(db, COL_HORARIOS), where('inicio', '==', inicio)), s => setV(s.docs.map(d => leerHorario(d.data() as Doc))), () => setV([]));
  }, [db, inicio]);
  return v;
}

/** Checadas de un rango de días (solo Administración y Encargado pueden leerlas). */
export function useChecadas(db: Firestore, desde: string, hasta: string): Checada[] | 'error' | null {
  const [v, setV] = useState<Checada[] | 'error' | null>(null);
  useEffect(() => {
    setV(null);
    return onSnapshot(
      query(collection(db, COL_CHECADAS), where('fechaLocal', '>=', desde), where('fechaLocal', '<=', hasta)),
      s => setV(s.docs.map(d => leerChecada(d.id, d.data() as Doc))),
      () => setV('error')
    );
  }, [db, desde, hasta]);
  return v;
}

const urls = new Map<string, Promise<string>>();
export function urlFoto(ruta: string): Promise<string> {
  if (!urls.has(ruta)) urls.set(ruta, getDownloadURL(refArchivo(storage, ruta)).catch(e => { urls.delete(ruta); throw e; }));
  return urls.get(ruta)!;
}

// ------------------------------------------------------------ checar

/** Lo último que checó esa persona hoy (del resumen del día, que cualquier sesión puede leer). */
export async function ultimoDeHoy(db: Firestore, personaUid: string, fecha = fechaTienda()): Promise<TipoMovimiento | null> {
  const s = await getDoc(doc(db, COL_CHECADOR_DIA, fecha));
  const tipos = leerResumenDia(s.exists() ? (s.data() as Doc) : undefined)[personaUid]?.tipos ?? [];
  return tipos[tipos.length - 1] ?? null;
}

export async function yaAceptoPrivacidad(db: Firestore, personaUid: string): Promise<boolean> {
  const s = await getDoc(doc(db, COL_CHECADOR_PRIVACIDAD, personaUid)).catch(() => null);
  return !!s?.exists();
}
export async function aceptarPrivacidad(db: Firestore, persona: PersonaChecador): Promise<void> {
  await conIdentidad(persona, () => setDoc(doc(db, COL_CHECADOR_PRIVACIDAD, persona.uid), { personaUid: persona.uid, nombre: persona.nombre, aceptadoEn: serverTimestamp() }));
}

export interface DatosChecada {
  persona: PersonaChecador;
  tipo: TipoMovimiento;
  foto: FotoEnVivo;
  ubicacion: Ubicacion | null;
  fueraDeOrden: boolean;
  config: ConfigChecador;
  sesion: PerfilUsuario;
}

/**
 * Guarda una checada: la foto en Storage y el movimiento en Firestore, con la
 * hora del servidor. Regresa la hora con la que quedó (ms).
 */
export async function registrarChecada(db: Firestore, d: DatosChecada): Promise<{ id: string; horaMs: number | null }> {
  if (!esFotoEnVivo(d.foto)) throw new Error('La foto tiene que tomarse con la cámara en este momento.');
  const fecha = fechaTienda();
  const ref = doc(collection(db, COL_CHECADAS));
  const fotoRuta = rutaFotoChecada(fecha, ref.id);
  await uploadBytes(refArchivo(storage, fotoRuta), d.foto.blob, { contentType: d.foto.blob.type || 'image/jpeg' });
  const lejos = estaLejos(d.ubicacion, d.config);
  const datos = {
    personaUid: d.persona.uid,
    nombre: d.persona.nombre,
    usuario: d.persona.usuario,
    tipo: d.tipo,
    fechaLocal: fecha,
    hora: serverTimestamp(),
    ubicacion: d.ubicacion,
    lejosDeTienda: lejos,
    fotoRuta,
    cuentaEnSesion: d.sesion.usuario,
    dispositivo: dispositivoCorto(typeof navigator !== 'undefined' ? navigator.userAgent : ''),
    marcas: marcasDeChecada({ fueraDeOrden: d.fueraDeOrden, ubicacion: d.ubicacion, lejos })
  };
  // Con la cuenta compartida de Staff, ya se sabe quién checa: no se vuelve a preguntar.
  await conIdentidad(d.persona, () => runTransaction(db, async tx => {
    const diaRef = doc(db, COL_CHECADOR_DIA, fecha);
    const s = await tx.get(diaRef);
    const resumen = leerResumenDia(s.exists() ? (s.data() as Doc) : undefined);
    const tipos = [...(resumen[d.persona.uid]?.tipos ?? []), d.tipo];
    tx.set(ref, datos);
    tx.set(diaRef, { fecha, personas: { [d.persona.uid]: { nombre: d.persona.nombre, tipos } } }, { merge: true });
  }));
  const s = await getDoc(ref).catch(() => null);
  return { id: ref.id, horaMs: s?.exists() ? ms(s.data().hora) : null };
}

// ------------------------------------------------------------ correcciones (Administración y Encargado)

/** "2026-12-10" + "9:58" → la fecha real (la tienda está en UTC−6 todo el año). */
export function fechaDeHoraTienda(fecha: string, hhmm: string): Date {
  const m = aMinutos(hhmm) ?? 0;
  return new Date(`${fecha}T${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}:00-06:00`);
}

async function actualizarResumen(db: Firestore, fecha: string, personaUid: string, nombre: string, cambiar: (tipos: TipoMovimiento[]) => TipoMovimiento[]) {
  await runTransaction(db, async tx => {
    const diaRef = doc(db, COL_CHECADOR_DIA, fecha);
    const s = await tx.get(diaRef);
    const tipos = cambiar(leerResumenDia(s.exists() ? (s.data() as Doc) : undefined)[personaUid]?.tipos ?? []);
    tx.set(diaRef, { fecha, personas: { [personaUid]: { nombre, tipos } } }, { merge: true });
  });
}

/** Movimiento olvidado: lo agrega Administración o Encargado, con motivo obligatorio. */
export async function agregarMovimiento(
  db: Firestore,
  { personaUid, nombre, fecha, hora, tipo, motivo }: { personaUid: string; nombre: string; fecha: string; hora: string; tipo: TipoMovimiento; motivo: string },
  perfil: PerfilUsuario
): Promise<string | null> {
  const err = revisarMotivo(motivo);
  if (err) return err;
  if (aMinutos(hora) === null) return 'Escribe la hora (por ejemplo, 9:58).';
  if (fecha > fechaTienda()) return 'No se puede agregar un movimiento en el futuro.';
  try {
    const ref = doc(collection(db, COL_CHECADAS));
    await setDoc(ref, {
      personaUid, nombre, tipo, fechaLocal: fecha,
      hora: Timestamp.fromDate(fechaDeHoraTienda(fecha, hora)),
      ubicacion: null, lejosDeTienda: false, fotoRuta: null,
      cuentaEnSesion: perfil.usuario,
      dispositivo: dispositivoCorto(typeof navigator !== 'undefined' ? navigator.userAgent : ''),
      marcas: marcasDeChecada({ fueraDeOrden: false, ubicacion: null, lejos: false, agregado: true }),
      agregadoPor: { uid: perfil.uid, nombre: perfil.nombre },
      motivo: motivo.trim(),
      agregadoEn: serverTimestamp()
    });
    if (fecha === fechaTienda()) {
      await actualizarResumen(db, fecha, personaUid, nombre, tipos => [...tipos, tipo].sort((a, b) => ORDEN_MOVIMIENTOS.indexOf(a) - ORDEN_MOVIMIENTOS.indexOf(b)));
    }
    await bitacora(db, perfil, 'agregar_checada', `Checada agregada a mano: ${NOMBRE_MOVIMIENTO[tipo]} de ${nombre} el ${fecha} a las ${hora}. Motivo: ${motivo.trim()}`).catch(() => undefined);
    return null;
  } catch {
    return 'No se pudo guardar. Revisa tu conexión.';
  }
}

/** Nunca se borra un movimiento: se anula con motivo. */
export async function anularChecada(db: Firestore, c: Checada, motivo: string, perfil: PerfilUsuario): Promise<string | null> {
  const err = revisarMotivo(motivo);
  if (err) return err;
  if (c.anulada) return 'Ese movimiento ya estaba anulado.';
  try {
    await updateDoc(doc(db, COL_CHECADAS, c.id), { anulada: { uid: perfil.uid, nombre: perfil.nombre, motivo: motivo.trim(), en: new Date().toISOString() } });
    if (c.fechaLocal === fechaTienda()) {
      await actualizarResumen(db, c.fechaLocal, c.personaUid, c.nombre, tipos => {
        const i = tipos.lastIndexOf(c.tipo);
        return i < 0 ? tipos : [...tipos.slice(0, i), ...tipos.slice(i + 1)];
      });
    }
    await bitacora(db, perfil, 'anular_checada', `Checada anulada: ${NOMBRE_MOVIMIENTO[c.tipo]} de ${c.nombre} del ${c.fechaLocal}. Motivo: ${motivo.trim()}`).catch(() => undefined);
    return null;
  } catch {
    return 'No se pudo anular. Revisa tu conexión.';
  }
}

/** Borra las fotos que ya cumplieron 7 días (la checada se queda). Regresa cuántas borró. */
export async function borrarFotosViejas(db: Firestore, perfil: PerfilUsuario, hoy = fechaTienda()): Promise<{ borradas: number; error: string | null }> {
  const limite = sumarDias(hoy, -DIAS_FOTO);
  let borradas = 0;
  try {
    const s = await getDocs(query(collection(db, COL_CHECADAS), where('fechaLocal', '<', limite)));
    const viejas = s.docs.map(d => leerChecada(d.id, d.data() as Doc)).filter(c => c.fotoRuta && !c.fotoBorrada).slice(0, 300);
    for (const c of viejas) {
      await deleteObject(refArchivo(storage, c.fotoRuta!)).catch((e: { code?: string }) => { if (e?.code !== 'storage/object-not-found') throw e; });
      await updateDoc(doc(db, COL_CHECADAS, c.id), { fotoBorrada: true, fotoBorradaEn: new Date().toISOString(), fotoBorradaPor: perfil.nombre });
      borradas += 1;
    }
    if (borradas) await bitacora(db, perfil, 'borrar_fotos_checador', `Se borraron ${borradas} fotos del checador de antes del ${limite} (las checadas se conservan).`).catch(() => undefined);
    return { borradas, error: null };
  } catch {
    return { borradas, error: borradas ? `Se borraron ${borradas} fotos; las demás no se pudieron borrar. Inténtalo de nuevo.` : 'No se pudieron borrar las fotos. Revisa tu conexión.' };
  }
}

// ------------------------------------------------------------ horarios y configuración

export async function guardarHorario(db: Firestore, h: HorarioSemana, perfil: PerfilUsuario, antes: HorarioSemana | null): Promise<string | null> {
  try {
    await setDoc(doc(db, COL_HORARIOS, idHorario(h.personaUid, h.inicio)), { ...h, actualizadoEn: new Date().toISOString(), actualizadoPor: perfil.nombre });
    const cambios = DIAS_SEMANA.filter(k => JSON.stringify(h.dias[k]) !== JSON.stringify(antes?.dias[k] ?? DIA_VACIO))
      .map(k => `${NOMBRE_DIA[k]}: ${h.dias[k].descanso ? 'descanso' : [h.dias[k].entrada, h.dias[k].salidaComida && `${h.dias[k].salidaComida}–${h.dias[k].regresoComida}`, h.dias[k].salida].filter(Boolean).join(' / ') || 'sin horario'}`);
    if (cambios.length) await bitacora(db, perfil, 'editar_horario', `Horario de ${h.nombre}, semana del ${h.inicio}: ${cambios.join('; ')}`).catch(() => undefined);
    return null;
  } catch {
    return 'No se pudo guardar el horario. Revisa tu conexión.';
  }
}

/** Copia a esta semana el horario de la semana anterior (solo de quien todavía no tiene). */
export async function copiarSemanaAnterior(db: Firestore, inicio: string, personas: { uid: string; nombre: string }[], actuales: HorarioSemana[], perfil: PerfilUsuario): Promise<{ copiadas: number; error: string | null }> {
  try {
    const anterior = sumarDias(inicio, -7);
    const s = await getDocs(query(collection(db, COL_HORARIOS), where('inicio', '==', anterior)));
    const previos = new Map(s.docs.map(d => { const h = leerHorario(d.data() as Doc); return [h.personaUid, h]; }));
    const ya = new Set(actuales.map(h => h.personaUid));
    let copiadas = 0;
    for (const p of personas) {
      const prev = previos.get(p.uid);
      if (!prev || ya.has(p.uid)) continue;
      await setDoc(doc(db, COL_HORARIOS, idHorario(p.uid, inicio)), { personaUid: p.uid, nombre: p.nombre, inicio, dias: prev.dias, actualizadoEn: new Date().toISOString(), actualizadoPor: perfil.nombre });
      copiadas += 1;
    }
    if (copiadas) await bitacora(db, perfil, 'copiar_horarios', `Se copiaron ${copiadas} horarios de la semana del ${anterior} a la del ${inicio}.`).catch(() => undefined);
    return { copiadas, error: null };
  } catch {
    return { copiadas: 0, error: 'No se pudo copiar. Revisa tu conexión.' };
  }
}

// ------------------------------------------------------------ horarios desde Excel

/**
 * A quién se le asignó antes cada nombre del Excel (lo último guardado). Se
 * guarda en el mismo horario (`nombreExcel`), así sirve en cualquier aparato.
 */
export async function nombresExcelRecordados(db: Firestore, nombres: string[]): Promise<Record<string, string>> {
  const unicos = [...new Set(nombres.filter(Boolean))].slice(0, 30);
  if (!unicos.length) return {};
  try {
    const s = await getDocs(query(collection(db, COL_HORARIOS), where('nombreExcel', 'in', unicos)));
    const ultimo = new Map<string, { uid: string; inicio: string }>();
    s.docs.forEach(d => {
      const x = d.data() as Doc;
      const n = String(x.nombreExcel ?? '');
      const inicio = String(x.inicio ?? '');
      if (!n || !x.personaUid) return;
      if (!ultimo.has(n) || ultimo.get(n)!.inicio < inicio) ultimo.set(n, { uid: String(x.personaUid), inicio });
    });
    return Object.fromEntries([...ultimo].map(([n, v]) => [n, v.uid]));
  } catch {
    return {};
  }
}

/**
 * Guarda la semana completa de cada persona (mismo formato que la captura a
 * mano) en un solo lote, y deja un registro en la bitácora.
 */
export async function guardarHorariosExcel(
  db: Firestore,
  semanas: { semana: HorarioSemana; nombreExcel: string }[],
  inicio: string,
  perfil: PerfilUsuario
): Promise<string | null> {
  if (!semanas.length) return 'No hay horarios para guardar.';
  try {
    const ahora = new Date().toISOString();
    const lote = writeBatch(db);
    semanas.forEach(({ semana, nombreExcel }) => lote.set(doc(db, COL_HORARIOS, idHorario(semana.personaUid, semana.inicio)), { ...semana, nombreExcel, actualizadoEn: ahora, actualizadoPor: perfil.nombre }));
    await lote.commit();
    await bitacora(db, perfil, 'horarios_excel', `Horarios de la semana del ${inicio} cargados desde Excel (${semanas.length} persona${semanas.length === 1 ? '' : 's'}: ${semanas.map(x => x.semana.nombre).join(', ')}).`).catch(() => undefined);
    return null;
  } catch (e) {
    return (e as { code?: string })?.code === 'permission-denied' ? 'Solo Administración y Encargado pueden guardar horarios.' : 'No se pudieron guardar los horarios. No se cambió nada; revisa tu conexión.';
  }
}

export async function guardarConfigChecador(db: Firestore, c: ConfigChecador, perfil: PerfilUsuario): Promise<string | null> {
  try {
    await setDoc(doc(db, COL_CHECADOR_CONFIG, 'general'), { ...c, actualizadoEn: new Date().toISOString(), actualizadoPor: perfil.nombre });
    await bitacora(db, perfil, 'config_checador', `Checador: ${c.tienda ? `tienda en ${c.tienda.lat.toFixed(5)}, ${c.tienda.lng.toFixed(5)} (radio ${c.radioMetros} m)` : 'sin ubicación de la tienda'}, tolerancia ${c.toleranciaMin} min, aviso a los ${c.avisoMin} min.`).catch(() => undefined);
    return null;
  } catch {
    return 'No se pudo guardar. Revisa tu conexión.';
  }
}

// ------------------------------------------------------------ avisos a la campana

/** Aviso en la campana de Encargado y Administración, una sola vez (id fijo por persona, día y tipo). */
export async function avisarCampana(db: Firestore, a: AvisoChecador): Promise<void> {
  await sistema.runTransaction(db, async tx => {
    const r = doc(db, 'notificaciones', a.id);
    if ((await tx.get(r)).exists()) return;
    tx.set(r, { id: a.id, texto: a.texto, link: 'brillo:checador', leida: false, paraId: null, tipo: 'checador', origen: 'checador', productoId: null, rolDestino: 'encargado', creadaEn: new Date().toISOString() });
  });
}
