// "¿Quién hace esto?" en la puerta a Firestore (ver sesion/actor.ts).
//
// Con la cuenta compartida de Staff en sesión, ninguna escritura sale sin una
// persona identificada:
//  - conIdentidad(actor, fn): la acción ya identificada (la usa useEnvio y las
//    pantallas); todo lo que escriba fn va a nombre de `actor`.
//  - Cualquier otra escritura de la sesión Staff pide identificarse en ese
//    momento (red de seguridad), y esa identificación sirve solo para ella.
//  - Las escrituras automáticas que nadie "hace" (marcar avisos como leídos,
//    recalcular puntos o resúmenes, vencimientos) usan `sistema` de
//    datos/firestore.ts: no pasan por aquí y no piden nada.
// Con Admin o Encargado no hay sesión compartida registrada: no cambia nada.
import { conActor, type Actor } from '../sesion/actor';

let sesion: Actor | null = null;
let pedir: (() => Promise<Actor | null>) | null = null;
let actorActivo: Actor | null = null;
let acciones = 0;

/** Principal la registra solo para la cuenta compartida (Staff); null al salir. */
export function fijarSesionCompartida(s: Actor | null) { sesion = s; }
/** El modal "¿Quién hace esto?" se registra aquí. */
export function fijarPedirIdentidad(f: (() => Promise<Actor | null>) | null) { pedir = f; }

export const haySesionCompartida = () => sesion !== null;

/**
 * Cada vez que alguien toca la pantalla o el teclado empieza una acción nueva.
 * Las escrituras que siguen a una identificación, sin otro toque de por medio,
 * son de la misma acción (por ejemplo, guardar el producto y su movimiento).
 */
let gesto = 0;
let ultimo: { actor: Actor; gesto: number } | null = null;
let pendienteFuera: { gesto: number; promesa: Promise<Actor | null> } | null = null;
export function nuevoGesto() { gesto++; ultimo = null; }

/**
 * Una acción (un clic en "Guardar"): la primera escritura pide quién la hace
 * y todas las demás escrituras de la misma acción van a su nombre. Si la
 * acción no escribe nada, no se pregunta nada. Al terminar, se olvida.
 */
let accion: { actor: Actor | null; pidiendo: Promise<Actor | null> | null; cancelada: boolean } | null = null;
let ultimaCancelada = false;
/** ¿La última acción se canceló en "¿Quién hace esto?"? (para no mostrar un error) */
export const accionCancelada = () => ultimaCancelada;
let profundidad = 0;
export async function enAccion<T>(fn: () => Promise<T>): Promise<T> {
  if (!sesion) return fn();
  if (profundidad++ === 0) { accion = { actor: null, pidiendo: null, cancelada: false }; ultimaCancelada = false; }
  try { return await fn(); } finally { if (--profundidad === 0) { ultimaCancelada = !!accion?.cancelada; accion = null; } }
}

/** Corre una acción ya identificada: lo que escriba queda a nombre de `actor`. */
export async function conIdentidad<T>(actor: Actor, fn: () => Promise<T>): Promise<T> {
  acciones++;
  actorActivo = actor;
  try { return await fn(); } finally { if (--acciones === 0) actorActivo = null; }
}

export class SinIdentificar extends Error {
  constructor() { super('No se guardó: hay que decir quién hace esto (usuario y contraseña de Staff).'); }
}

/**
 * Antes de escribir: la persona a cuyo nombre va (null = no se cambia nada).
 * Si es la cuenta compartida y no hay acción identificada, se pide ahora.
 */
export async function quienEscribe(): Promise<Actor | null> {
  if (!sesion) return null;
  if (actorActivo) return actorActivo;
  if (accion) {
    if (accion.actor) return accion.actor;
    // Varias escrituras a la vez en la misma acción: una sola pregunta.
    const actual = accion;
    actual.pidiendo ??= pedir ? pedir() : Promise.resolve(null);
    const a = await actual.pidiendo;
    if (!a) { actual.pidiendo = null; actual.cancelada = true; throw new SinIdentificar(); }
    actual.actor = a;
    return a;
  }
  if (ultimo && ultimo.gesto === gesto) return ultimo.actor;
  // Varias escrituras a la vez (mismo toque): una sola pregunta para todas.
  if (!pendienteFuera || pendienteFuera.gesto !== gesto) {
    const g = gesto;
    pendienteFuera = { gesto: g, promesa: (pedir ? pedir() : Promise.resolve(null)).finally(() => { if (pendienteFuera?.gesto === g) pendienteFuera = null; }) };
  }
  const g = pendienteFuera.gesto;
  const a = await pendienteFuera.promesa;
  if (!a) throw new SinIdentificar();
  ultimo = { actor: a, gesto: g };
  return a;
}

/**
 * Con quién se escribiría AHORA sin preguntar: null si no hace falta nadie
 * (no hay cuenta compartida), el actor si ya se sabe, o undefined si
 * habría que preguntar.
 */
export function actorSinPreguntar(): Actor | null | undefined {
  if (!sesion) return null;
  if (actorActivo) return actorActivo;
  if (accion) return accion.actor ?? undefined;
  if (ultimo && ultimo.gesto === gesto) return ultimo.actor;
  return undefined;
}

/** La cuenta compartida en sesión (para la bitácora de lo que se borra). */
export const sesionCompartida = () => sesion;

/** Los datos con el actor en lugar de la cuenta compartida (y la nota en la bitácora). */
export function datosDe<T>(ruta: string, datos: T, actor: Actor | null): T {
  if (!actor || !sesion) return datos;
  return conActor(datos, sesion, actor, ruta.startsWith('auditoria/'));
}

/** Solo para pruebas. */
export function reiniciarIdentidad() { sesion = null; pedir = null; actorActivo = null; acciones = 0; accion = null; profundidad = 0; gesto = 0; ultimo = null; pendienteFuera = null; }
