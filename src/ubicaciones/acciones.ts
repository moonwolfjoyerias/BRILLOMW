// Lectura y escritura del inventario visual (ver modelo.ts). Todo en
// transacciones: el conteo por espacio (brilloPlanoConteo/{mueble}, ver
// conteo.ts) y la ubicación de la pieza se actualizan juntos, y la existencia se
// lee del producto real. El plano (distribución) solo se LEE al mover piezas:
// solo "Editar distribución" lo escribe, así que ya no choca con los demás.
import { useEffect, useMemo, useState } from 'react';
import { FirebaseError } from 'firebase/app';
import { collection, doc, documentId, getDoc, getDocs, limit, onSnapshot, orderBy, query, runTransaction, where, type Firestore, type Transaction } from '../datos/firestore';
import type { RegistroBitacora } from './recuperar';
import { COL_RESPALDOS_VACIADO, armarRespaldoVaciado, planDeshacer, type RespaldoVaciado } from './respaldoVaciado';
import { COL_CONTEO, CambiosConteo, combinarConteo, mueblesDe, normalizarConteo, repartirConteo, type ConteoPorMueble } from './conteo';
import type { PerfilUsuario } from '../sesion/perfil';
import { conOrigen, nuevoRegistroActividad } from '../pagina/actividad';
import {
  COL_PLANO, COL_UBICACION, DOC_PLANO, aplicarLugarFuera, limpiarPlano, sinIndefinidos, separarLados, buscarEspacio, cambiarLugar, idUbicacion, normalizarPlano, planoInicial, quitarLugarFuera, reemplazarLugares,
  type DatosLugarFuera, type Plano, type UbicacionPieza, rutaEspacio, textoUbicadasDeMas, totalUbicado } from './modelo';
import { COL_DE_MAS, MOTIVO_ENCONTRADAS, excesoAlUbicar, idDeMasSinAlta, idDeMasTalla, normalizarDeMas, type UbicadaDeMas } from './deMas';
import { claveCodigo, codigoSinAlta, ligarCodigo, varianteParaCodigo } from '../pagina/codigoSinAlta';
import { MOTIVO_TALLA_ENCONTRADA, destinoTalla, esTallaNueva, variantesConTallaNueva } from '../pagina/tallaNueva';
import { leerCodigoTalla, mismaTalla } from '../pagina/codigoTalla';
import { nuevoIdVariante } from '../pagina/edicion';
import { etiquetaVariante, normalizarProducto } from '../pagina/producto';
import { escribirEnResumen, partesResumenTx } from '../pagina/resumenCatalogo';
import { anotarMovimiento, moverStock } from '../stock/acciones';

class ErrorUbicacion extends Error {}
const ref = (db: Firestore) => doc(db, COL_PLANO, DOC_PLANO);

export const MENSAJE_DATO_INVALIDO = 'Hay un dato inválido en el plano; avísale a Administración.';
export const MENSAJE_CHOQUE = 'Mucha gente está guardando al mismo tiempo. Espera unos segundos y vuelve a intentar.';
/** ¿La transacción falló porque otro aparato guardó lo mismo al mismo tiempo? */
export const esChoque = (e: unknown) => e instanceof FirebaseError && (e.code === 'aborted' || e.code === 'failed-precondition');

export function mensaje(e: unknown): string {
  if (e instanceof ErrorUbicacion) return e.message;
  if (e instanceof FirebaseError && e.code === 'permission-denied') return 'Firebase rechazó el cambio: tu cuenta no tiene permiso.';
  if (esChoque(e)) return MENSAJE_CHOQUE;
  if (e instanceof FirebaseError && e.code === 'invalid-argument') {
    // Para diagnosticar: el error completo (qué campo rechazó Firestore).
    console.error('Inventario visual: Firestore rechazó un dato del plano', e);
    return MENSAJE_DATO_INVALIDO;
  }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return 'Sin conexión a internet. Para guardar se necesita conexión.';
  return 'No se pudo guardar. Inténtalo de nuevo.';
}

const refConteo = (db: Firestore, muebleId: string) => doc(db, COL_CONTEO, muebleId);

/**
 * En una transacción: lee el conteo de los muebles de esos espacios (solo esos).
 * `plano` es el leído en la misma transacción (su conteo = el viejo, si queda).
 */
export async function leerConteoTx(tx: Transaction, db: Firestore, plano: Plano, espacioIds: (string | null | undefined)[]): Promise<CambiosConteo> {
  const ms = mueblesDe(plano, espacioIds);
  const snaps = await Promise.all(ms.map(m => tx.get(refConteo(db, m))));
  return new CambiosConteo(plano, plano.conteo, new Map(ms.map((m, i) => [m, normalizarConteo(snaps[i].exists() ? snaps[i].data() : null)])));
}
/** Escribe solo los muebles que cambiaron. */
export function escribirConteoTx(tx: Transaction, db: Firestore, c: CambiosConteo, en = new Date().toISOString()) {
  for (const w of c.escrituras()) tx.set(refConteo(db, w.muebleId), sinIndefinidos({ conteo: w.conteo, actualizadoEn: en }));
}

/** El plano en vivo (distribución + piezas por espacio). La primera vez se crea con el local como el diagrama. */
export function usePlano(db: Firestore): Plano | null | 'error' {
  const [base, setPlano] = useState<Plano | null | 'error'>(null);
  const [porMueble, setPorMueble] = useState<ConteoPorMueble | null>(null);
  useEffect(() => onSnapshot(collection(db, COL_CONTEO),
    s => setPorMueble(Object.fromEntries(s.docs.map(d => [d.id, normalizarConteo(d.data())]))),
    () => setPorMueble({})), [db]);
  useEffect(() => onSnapshot(ref(db), s => {
    const p = s.exists() ? normalizarPlano(s.data()) : null;
    if (p) setPlano(p);
    else {
      // No existe: se crea una sola vez (si dos equipos llegan a la vez, la transacción decide).
      void runTransaction(db, async tx => {
        const actual = await tx.get(ref(db));
        if (!actual.exists()) tx.set(ref(db), limpiarPlano({ ...planoInicial(), actualizadoEn: new Date().toISOString(), actualizadoPor: 'BRILLO' }));
      }).catch(() => setPlano('error'));
    }
  }, () => setPlano('error')), [db]);
  return useMemo(() => {
    if (!base || base === 'error' || !porMueble) return base === 'error' ? 'error' : null;
    const viejo = base.conteo;
    return { ...base, conteo: combinarConteo(viejo, porMueble), ...(Object.keys(viejo).length ? { conteoViejo: viejo } : {}) };
  }, [base, porMueble]);
}

/** Espacios (de la lista) que tienen piezas según las ubicaciones. */
async function espaciosConPiezas(db: Firestore, espacioIds: string[]): Promise<Set<string>> {
  const con = new Set<string>();
  const dentro = new Set(espacioIds);
  for (let i = 0; i < espacioIds.length; i += 30) {
    const s = await getDocs(query(collection(db, COL_UBICACION), where('espacios', 'array-contains-any', espacioIds.slice(i, i + 30))));
    s.docs.forEach(d => Object.entries((d.data() as UbicacionPieza).lugares ?? {}).forEach(([e, n]) => { if (dentro.has(e) && Number(n) > 0) con.add(e); }));
  }
  return con;
}

/**
 * Lugar fuera del local (Oficina, Bodega…): crear o cambiar nombre y espacios.
 * Solo Administración. Un espacio solo se quita si no tiene piezas.
 */
export async function guardarLugarFuera(db: Firestore, d: DatosLugarFuera, perfil: PerfilUsuario, equipo: string, plano: Plano): Promise<string | null> {
  if (perfil.rol !== 'admin') return 'Solo Administración agrega o cambia lugares fuera del local.';
  const antes = d.id ? plano.muebles.find(m => m.id === d.id) : undefined;
  const quitados = antes ? antes.espacios.filter(e => !d.espacios.some(x => x.id === e.id)).map(e => e.id) : [];
  try {
    const conPiezas = quitados.length ? await espaciosConPiezas(db, quitados) : new Set<string>();
    const desc = antes ? `${(antes.lugar === 'caja' || antes.lugar === 'bustos') ? 'espacios de' : 'lugar fuera del local'} ${antes.nombre}${antes.nombre !== d.nombre.trim() ? ` → ${d.nombre.trim()}` : ''}: ${d.espacios.map(e => e.nombre.trim()).join(', ')}` : `lugar fuera del local nuevo: ${d.nombre.trim()} (${d.espacios.map(e => e.nombre.trim()).join(', ')})`;
    return await editarPlano(db, p => aplicarLugarFuera(p, d, conPiezas), perfil, equipo, desc);
  } catch (e) {
    return mensaje(e);
  }
}

/** Quita un lugar fuera del local (solo Admin y solo si está vacío). */
export async function borrarLugarFuera(db: Firestore, id: string, perfil: PerfilUsuario, equipo: string, plano: Plano): Promise<string | null> {
  if (perfil.rol !== 'admin') return 'Solo Administración quita lugares fuera del local.';
  const m = plano.muebles.find(x => x.id === id);
  if (!m) return 'Ese lugar ya no existe.';
  try {
    const conPiezas = await espaciosConPiezas(db, m.espacios.map(e => e.id));
    return await editarPlano(db, p => quitarLugarFuera(p, id, conPiezas), perfil, equipo, `se quitó el lugar fuera del local ${m.nombre}`);
  } catch (e) {
    return mensaje(e);
  }
}

/** Piezas ubicadas en un espacio, en vivo. */
export function usePiezasDeEspacio(db: Firestore, espacioId: string | null): UbicacionPieza[] | null {
  const [lista, setLista] = useState<UbicacionPieza[] | null>(null);
  useEffect(() => {
    if (!espacioId) { setLista(null); return; }
    setLista(null);
    return onSnapshot(query(collection(db, COL_UBICACION), where('espacios', 'array-contains', espacioId)),
      s => setLista(s.docs.map(d => d.data() as UbicacionPieza)), () => setLista([]));
  }, [db, espacioId]);
  return lista;
}

/** Dónde está una pieza (todas sus variantes). */
export async function ubicacionesDeProducto(db: Firestore, productoId: string): Promise<UbicacionPieza[]> {
  const s = await getDocs(query(collection(db, COL_UBICACION), where('productoId', '==', productoId)));
  return s.docs.map(d => d.data() as UbicacionPieza);
}

/** Cambia el plano (nombres, espacios, muebles) con una función pura. */
export async function editarPlano(db: Firestore, cambio: (p: Plano) => Plano | string, perfil: PerfilUsuario, equipo: string, descripcion: string): Promise<string | null> {
  try {
    // Las piezas por espacio (para "¿tiene piezas?") se leen antes, fuera de la
    // transacción: así editar la distribución no choca con quien mueve piezas.
    const porMueble = Object.fromEntries((await getDocs(collection(db, COL_CONTEO))).docs.map(d => [d.id, normalizarConteo(d.data())]));
    await runTransaction(db, async tx => {
      const s = await tx.get(ref(db));
      const actual = s.exists() ? normalizarPlano(s.data()) : planoInicial();
      if (!actual) throw new ErrorUbicacion('El plano no se pudo leer.');
      const viejo = actual.conteo;
      const nuevo = cambio({ ...actual, conteo: combinarConteo(viejo, porMueble) });
      if (typeof nuevo === 'string') throw new ErrorUbicacion(nuevo);
      const ahora = new Date();
      // Solo la distribución: el conteo viejo (si queda) se guarda tal cual.
      const { conteoViejo: _v, ...dist } = nuevo;
      tx.set(ref(db), limpiarPlano({ ...dist, conteo: viejo, actualizadoEn: ahora.toISOString(), actualizadoPor: perfil.nombre }));
      const reg = nuevoRegistroActividad(perfil, 'inventario', 'editar_plano', conOrigen(`Inventario visual: ${descripcion}`, equipo), equipo, ahora);
      tx.set(doc(db, 'auditoria', reg.id), reg);
    });
    return null;
  } catch (e) {
    return mensaje(e);
  }
}

/** El plano una vez (fuera de pantalla): distribución + piezas por espacio combinadas, como usePlano. */
export async function leerPlanoCompleto(db: Firestore): Promise<Plano | null> {
  const [s, c] = [await getDoc(ref(db)), await getDocs(collection(db, COL_CONTEO))];
  const plano = s.exists() ? normalizarPlano(s.data()) : null;
  if (!plano) return null;
  const viejo = plano.conteo;
  return { ...plano, conteo: combinarConteo(viejo, Object.fromEntries(c.docs.map(d => [d.id, normalizarConteo(d.data())]))), ...(Object.keys(viejo).length ? { conteoViejo: viejo } : {}) };
}

/** Vista previa de "Pasar conteos a su lugar" (solo lectura). */
export async function vistaPreviaReparto(db: Firestore): Promise<ReturnType<typeof repartirConteo> | string> {
  try {
    const [s, c] = [await getDoc(ref(db)), await getDocs(collection(db, COL_CONTEO))];
    const plano = s.exists() ? normalizarPlano(s.data()) : null;
    if (!plano) return 'El plano no se pudo leer.';
    return repartirConteo(plano, plano.conteo, Object.fromEntries(c.docs.map(d => [d.id, normalizarConteo(d.data())])));
  } catch (e) {
    return mensaje(e);
  }
}

/**
 * "Pasar conteos a su lugar" (solo Administración): el conteo viejo del plano
 * pasa a brilloPlanoConteo/{mueble} (sumado a lo que ya había), y el plano queda
 * solo con la distribución. Si los totales no salen iguales, no se guarda nada.
 * El conteo viejo se guarda aparte en el plano (conteoAntesDeRepartir) como respaldo.
 */
export async function repartirConteoPlano(db: Firestore, perfil: PerfilUsuario, equipo: string): Promise<string | null> {
  if (perfil.rol !== 'admin') return 'Solo Administración pasa los conteos a su lugar.';
  try {
    await runTransaction(db, async tx => {
      const s = await tx.get(ref(db));
      const plano = s.exists() ? normalizarPlano(s.data()) : null;
      if (!plano) throw new ErrorUbicacion('El plano no se pudo leer.');
      if (plano.conteoRepartido) throw new ErrorUbicacion('Los conteos ya están en su lugar.');
      const snaps = await Promise.all(plano.muebles.map(m => tx.get(refConteo(db, m.id))));
      const porMueble: ConteoPorMueble = {};
      plano.muebles.forEach((m, i) => { if (snaps[i].exists()) porMueble[m.id] = normalizarConteo(snaps[i].data()); });
      const r = repartirConteo(plano, plano.conteo, porMueble);
      if (r.antes !== r.despues) throw new ErrorUbicacion(`Los totales no cuadran (${r.antes} antes, ${r.despues} después): no se guardó nada.`);
      const ahora = new Date().toISOString();
      for (const w of r.escrituras) tx.set(refConteo(db, w.muebleId), { conteo: w.conteo, actualizadoEn: ahora });
      tx.set(ref(db), limpiarPlano({ ...s.data(), conteo: {}, conteoRepartido: true, conteoAntesDeRepartir: plano.conteo, conteoRepartidoEn: ahora, conteoRepartidoPor: perfil.nombre }));
      const reg = nuevoRegistroActividad(perfil, 'inventario', 'repartir_conteo_plano', conOrigen(`Inventario visual: los conteos por espacio pasaron a cada mueble (${r.despues} piezas, ${r.escrituras.length} muebles${r.huerfanas.length ? `; ${r.huerfanas.reduce((x, h) => x + h.n, 0)} en espacios que ya no existen se quedan solo en el respaldo` : ''})`, equipo), equipo);
      tx.set(doc(db, 'auditoria', reg.id), reg);
    });
    return null;
  } catch (e) {
    return mensaje(e);
  }
}

/**
 * Mueble Morado viejo (sin lados): separa lado izquierdo y derecho. Solo Administración.
 * La izquierda conserva los ids (y sus piezas); no toca existencias ni brilloUbicacionPiezas.
 */
export async function separarLadosMueble(db: Firestore, muebleId: string, perfil: PerfilUsuario, equipo: string, descripcion: string): Promise<string | null> {
  if (perfil.rol !== 'admin') return 'Solo Administración puede separar los lados del mueble.';
  return editarPlano(db, p => separarLados(p, muebleId), perfil, equipo, descripcion);
}

/**
 * Coloca (+), retira (−) o mueve piezas de una variante entre espacios.
 * `de`/`a` = espacio o null ("sin ubicar"). Al colocar desde "sin ubicar" más
 * piezas de las que quedan según la existencia, se guardan igual y lo que pasa
 * se anota como "ubicadas de más" (brilloUbicadasDeMas) para que Administración
 * decida. La existencia no cambia.
 */
export async function moverPiezas(
  db: Firestore,
  d: { productoId: string; varianteId: string; de: string | null; a: string | null; cantidad: number; nombre: string },
  perfil: PerfilUsuario, equipo: string
): Promise<string | null> {
  if (!Number.isInteger(d.cantidad) || d.cantidad < 1) return 'Escribe cuántas piezas (1 o más).';
  if (d.de === d.a) return 'Elige un lugar distinto.';
  try {
    await runTransaction(db, async tx => {
      const refU = doc(db, COL_UBICACION, idUbicacion(d.productoId, d.varianteId));
      const [su, sp, sprod] = [await tx.get(refU), await tx.get(ref(db)), await tx.get(doc(db, 'productos', d.productoId))];
      const plano = sp.exists() ? normalizarPlano(sp.data()) : null;
      if (!plano) throw new ErrorUbicacion('El plano no se pudo leer.');
      if (!sprod.exists()) throw new ErrorUbicacion('Ese artículo ya no existe en el inventario.');
      const variante = ((sprod.data().variantes as Record<string, unknown>[]) ?? []).find(v => v.id === d.varianteId);
      if (!variante) throw new ErrorUbicacion('Esa variante ya no existe.');
      const existencia = Math.max(0, Number(variante.stock) || 0);
      let u: UbicacionPieza = su.exists() ? (su.data() as UbicacionPieza) : { productoId: d.productoId, varianteId: d.varianteId, lugares: {}, espacios: [] };
      if (d.de && !buscarEspacio(plano, d.de)) throw new ErrorUbicacion('El lugar de origen ya no existe.');
      if (d.a && !buscarEspacio(plano, d.a)) throw new ErrorUbicacion('Ese lugar ya no existe.');
      // Solo los muebles de origen y destino (no el plano).
      const conteo = await leerConteoTx(tx, db, plano, [d.de, d.a]);
      if (d.de) {
        const r = cambiarLugar(u, d.de, -d.cantidad, existencia);
        if (!r.ok) throw new ErrorUbicacion(r.error);
        u = { ...u, lugares: r.lugares };
        conteo.sumar(d.de, -d.cantidad);
      }
      // Solo al colocar desde "sin ubicar" puede pasar de la existencia (mover no cambia el total).
      const exceso = d.a && !d.de ? excesoAlUbicar(existencia, totalUbicado(u), d.cantidad) : 0;
      if (d.a) {
        // Mover (de → a) no cambia el total: nunca se bloquea por la existencia.
        const r = cambiarLugar(u, d.a, d.cantidad, d.de || exceso > 0 ? totalUbicado(u) + d.cantidad : existencia);
        if (!r.ok) throw new ErrorUbicacion(r.error);
        u = { ...u, lugares: r.lugares };
        conteo.sumar(d.a, d.cantidad);
      }
      const ahora = new Date();
      tx.set(refU, { ...u, espacios: Object.keys(u.lugares), actualizadoEn: ahora.toISOString() });
      escribirConteoTx(tx, db, conteo, ahora.toISOString());
      const nombreDe = (id: string | null) => {
        if (!id) return 'sin ubicar';
        const x = buscarEspacio(plano, id)!;
        return rutaEspacio(x.mueble, x.espacio);
      };
      if (exceso > 0 && d.a) {
        const deMas: Omit<UbicadaDeMas, 'id'> = { productoId: d.productoId, varianteId: d.varianteId, nombre: d.nombre, cantidad: exceso, espacioId: d.a, lugar: nombreDe(d.a), por: perfil.nombre, en: ahora.toISOString(), estado: 'pendiente' };
        tx.set(doc(collection(db, COL_DE_MAS)), deMas);
      }
      const reg = nuevoRegistroActividad(perfil, 'inventario', 'ubicar_piezas', conOrigen(`${d.cantidad} × ${d.nombre}: ${nombreDe(d.de)} → ${nombreDe(d.a)}${exceso > 0 ? textoUbicadasDeMas(exceso) : ''}`, equipo), equipo, ahora);
      tx.set(doc(db, 'auditoria', reg.id), reg);
    });
    return null;
  } catch (e) {
    return mensaje(e);
  }
}

/**
 * Antes de borrar espacios: pasa TODAS sus piezas a `destino` (otro espacio
 * o null = sin ubicar). Nunca borra artículos del inventario.
 */
export async function vaciarEspacios(db: Firestore, espacioIds: string[], destino: string | null, perfil: PerfilUsuario, equipo: string, motivo = 'antes de quitar un espacio'): Promise<string | null> {
  // Quitar muebles o espacios es de Administración (antes Staff podía y las piezas quedaban sin ubicar).
  if (perfil.rol !== 'admin') return 'Solo Administración quita muebles o espacios.';
  try {
    const docs = new Map<string, UbicacionPieza>();
    for (const id of espacioIds) {
      const s = await getDocs(query(collection(db, COL_UBICACION), where('espacios', 'array-contains', id)));
      s.docs.forEach(d => docs.set(d.id, d.data() as UbicacionPieza));
    }
    if (!docs.size) return null;
    await runTransaction(db, async tx => {
      const sp = await tx.get(ref(db));
      const plano = sp.exists() ? normalizarPlano(sp.data()) : null;
      if (!plano) throw new ErrorUbicacion('El plano no se pudo leer.');
      if (destino && !buscarEspacio(plano, destino)) throw new ErrorUbicacion('Ese lugar ya no existe.');
      const actuales = new Map<string, UbicacionPieza>();
      for (const id of docs.keys()) {
        const s = await tx.get(doc(db, COL_UBICACION, id));
        if (s.exists()) actuales.set(id, s.data() as UbicacionPieza);
      }
      const conteo = await leerConteoTx(tx, db, plano, [...espacioIds.filter(e => buscarEspacio(plano, e)), destino]);
      const tiene = (e: string) => !!buscarEspacio(plano, e);
      const ahora = new Date().toISOString();
      // Respaldo para "Deshacer": cómo estaba cada pieza en esos espacios (brilloUbicacionRespaldos).
      const respaldo = armarRespaldoVaciado(plano, espacioIds, [...actuales.values()], destino, perfil, ahora, motivo);
      if (respaldo.total) tx.set(doc(collection(db, COL_RESPALDOS_VACIADO)), respaldo);
      let movidas = 0;
      actuales.forEach((u, id) => {
        const lugares = { ...u.lugares };
        for (const e of espacioIds) {
          const n = Number(lugares[e]) || 0;
          if (!n) continue;
          delete lugares[e];
          if (tiene(e)) conteo.fijar(e, 0);
          if (destino) { lugares[destino] = (Number(lugares[destino]) || 0) + n; conteo.sumar(destino, n); }
          movidas += n;
        }
        tx.set(doc(db, COL_UBICACION, id), { ...u, lugares, espacios: Object.keys(lugares), actualizadoEn: new Date().toISOString() });
      });
      escribirConteoTx(tx, db, conteo);
      const dest = destino ? buscarEspacio(plano, destino) : null;
      const reg = nuevoRegistroActividad(perfil, 'inventario', 'reasignar_ubicacion', conOrigen(`${movidas} pieza(s) de ${respaldo.espacios.map(e => e.ruta).join(', ')} pasaron a ${dest ? rutaEspacio(dest.mueble, dest.espacio) : 'sin ubicar'} ${motivo} (con respaldo para deshacer)`, equipo), equipo);
      tx.set(doc(db, 'auditoria', reg.id), reg);
    });
    return null;
  } catch (e) {
    return mensaje(e);
  }
}

/** Respaldos de "quitar mueble/espacio" de los últimos `dias` días (solo Administración los usa). */
export function useRespaldosVaciado(db: Firestore, activo: boolean, dias = 7): RespaldoVaciado[] | null {
  const [lista, setLista] = useState<RespaldoVaciado[] | null>(null);
  useEffect(() => {
    if (!activo) return;
    const desde = new Date(Date.now() - dias * 86400000).toISOString();
    return onSnapshot(query(collection(db, COL_RESPALDOS_VACIADO), where('en', '>=', desde)),
      s => setLista(s.docs.map(d => ({ ...(d.data() as RespaldoVaciado), id: d.id })).sort((a, b) => b.en.localeCompare(a.en))),
      () => setLista([]));
  }, [db, activo, dias]);
  return lista;
}

/**
 * "Deshacer" (solo Administración): regresa las piezas de un respaldo a sus
 * espacios. `cambio` dice a dónde va cada espacio que ya no existe. Lo que se
 * había pasado a otro lugar se quita de ahí (hasta lo que haya). Queda en auditoría.
 */
export async function deshacerVaciado(db: Firestore, id: string, cambio: Record<string, string>, perfil: PerfilUsuario, equipo: string): Promise<string | null> {
  if (perfil.rol !== 'admin') return 'Solo Administración deshace.';
  try {
    await runTransaction(db, async tx => {
      const refR = doc(db, COL_RESPALDOS_VACIADO, id);
      const [sr, sp] = [await tx.get(refR), await tx.get(ref(db))];
      if (!sr.exists()) throw new ErrorUbicacion('Ese respaldo ya no existe.');
      const r = sr.data() as RespaldoVaciado;
      if (r.deshechoEn) throw new ErrorUbicacion('Eso ya se deshizo.');
      const plano = sp.exists() ? normalizarPlano(sp.data()) : null;
      if (!plano) throw new ErrorUbicacion('El plano no se pudo leer.');
      const plan = planDeshacer(plano, r, cambio);
      if (typeof plan === 'string') throw new ErrorUbicacion(plan);
      const refs = r.piezas.map(x => doc(db, COL_UBICACION, idUbicacion(x.productoId, x.varianteId)));
      const snaps = await Promise.all(refs.map(x => tx.get(x)));
      const conteo = await leerConteoTx(tx, db, plano, [...Object.values(plan.destinoDe), r.destino && buscarEspacio(plano, r.destino) ? r.destino : null]);
      const ahora = new Date().toISOString();
      r.piezas.forEach((x, i) => {
        const u: UbicacionPieza = snaps[i].exists() ? (snaps[i].data() as UbicacionPieza) : { productoId: x.productoId, varianteId: x.varianteId, lugares: {}, espacios: [] };
        const lugares = { ...(u.lugares ?? {}) };
        for (const [e, n] of Object.entries(x.lugares)) {
          const a = plan.destinoDe[e];
          lugares[a] = (Number(lugares[a]) || 0) + n;
          conteo.sumar(a, n);
          // Lo que se había pasado al destino se quita de ahí (si sigue ahí).
          if (r.destino && buscarEspacio(plano, r.destino) && r.destino !== a) {
            const quitar = Math.min(n, Number(lugares[r.destino]) || 0);
            if (quitar) { lugares[r.destino] -= quitar; if (!lugares[r.destino]) delete lugares[r.destino]; conteo.sumar(r.destino, -quitar); }
          }
        }
        tx.set(refs[i], { ...u, productoId: x.productoId, varianteId: x.varianteId, lugares, espacios: Object.keys(lugares), actualizadoEn: ahora });
      });
      escribirConteoTx(tx, db, conteo, ahora);
      tx.update(refR, { deshechoEn: ahora, deshechoPor: perfil.nombre, destinoDeshacer: plan.destinoDe });
      const otros = Object.entries(plan.destinoDe).filter(([e, a]) => e !== a).length;
      const reg = nuevoRegistroActividad(perfil, 'inventario', 'deshacer_quitar_espacio', conOrigen(`Deshacer: ${r.total} pieza(s) regresaron a ${r.espacios.map(e => e.ruta).join(', ')}${otros ? ` (${otros} espacio(s) ya no existían: a otro lugar elegido)` : ''}. Lo había quitado ${r.por}.`, equipo), equipo);
      tx.set(doc(db, 'auditoria', reg.id), reg);
    });
    return null;
  } catch (e) {
    return mensaje(e);
  }
}

/**
 * Lee la bitácora de inventario entre dos momentos por RANGO DE ID (los ids son
 * AUD-{ms}-…), en partes. No usa orderBy('fecha'): hay registros con tipos de
 * fecha mezclados. Solo lectura.
 */
export async function leerBitacoraInventario(db: Firestore, desdeMs: number, hastaMs: number, parte = 500): Promise<RegistroBitacora[]> {
  const out: RegistroBitacora[] = [];
  let desde = `AUD-${desdeMs}`;
  const hasta = `AUD-${hastaMs + 1}`;
  for (let vuelta = 0; vuelta < 200; vuelta++) {
    const s = await getDocs(query(collection(db, 'auditoria'), where(documentId(), '>', desde), where(documentId(), '<', hasta), orderBy(documentId()), limit(parte)));
    s.docs.forEach(d => { const x = d.data(); if (x.modulo === 'inventario') out.push({ id: d.id, descripcion: String(x.descripcion ?? ''), modulo: String(x.modulo), accion: String(x.accion ?? ''), fecha: x.fecha, fechaMs: x.fechaMs }); });
    if (s.docs.length < parte) break;
    desde = s.docs[s.docs.length - 1].id;
  }
  return out;
}

/**
 * Aplica la recuperación (solo Administración): cada renglón se coloca desde
 * "sin ubicar" en su espacio con moverPiezas (lo que pase de la existencia queda
 * en "ubicadas de más"). No cambia existencias. Queda en auditoría.
 */
export async function aplicarRecuperacion(db: Firestore, mueble: { id: string; nombre: string }, renglones: { espacioId: string; productoId: string; varianteId: string; cantidad: number; nombre: string }[], perfil: PerfilUsuario, equipo: string, rango: string): Promise<{ hechos: number; errores: string[] }> {
  if (perfil.rol !== 'admin') return { hechos: 0, errores: ['Solo Administración recupera ubicaciones.'] };
  let hechos = 0;
  const errores: string[] = [];
  for (const r of renglones) {
    const err = await moverPiezas(db, { productoId: r.productoId, varianteId: r.varianteId, de: null, a: r.espacioId, cantidad: r.cantidad, nombre: r.nombre }, perfil, equipo);
    if (err) errores.push(`${r.nombre}: ${err}`); else hechos += r.cantidad;
  }
  try {
    await runTransaction(db, async tx => {
      const reg = nuevoRegistroActividad(perfil, 'inventario', 'recuperar_ubicaciones', conOrigen(`Recuperación de ubicaciones de ${mueble.nombre} desde la bitácora (${rango}): ${hechos} pieza(s) en ${new Set(renglones.map(x => x.espacioId)).size} espacio(s)${errores.length ? `; ${errores.length} renglón(es) no se pudieron` : ''}`, equipo), equipo);
      tx.set(doc(db, 'auditoria', reg.id), reg);
    });
  } catch (e) { errores.push(mensaje(e)); }
  return { hechos, errores };
}

/** Productos ubicados en cada espacio de un mueble, en vivo (para enseñar sus fotos). */
export function usePiezasDeMueble(db: Firestore, espacioIds: string[]): Map<string, string[]> {
  const clave = espacioIds.join('|');
  const [mapa, setMapa] = useState<Map<string, string[]>>(new Map());
  useEffect(() => {
    const ids = clave ? clave.split('|') : [];
    const dentro = new Set(ids);
    const trozos: string[][] = [];
    for (let i = 0; i < ids.length; i += 30) trozos.push(ids.slice(i, i + 30));
    const partes = new Map<number, UbicacionPieza[]>();
    const armar = () => {
      const m = new Map<string, string[]>();
      partes.forEach(lista => lista.forEach(u => Object.entries(u.lugares ?? {}).forEach(([e, n]) => {
        if (!dentro.has(e) || !(Number(n) > 0)) return;
        const ya = m.get(e) ?? [];
        if (!ya.includes(u.productoId)) m.set(e, [...ya, u.productoId]);
      })));
      setMapa(m);
    };
    const fin = trozos.map((t, i) => onSnapshot(query(collection(db, COL_UBICACION), where('espacios', 'array-contains-any', t)),
      s => { partes.set(i, s.docs.map(d => d.data() as UbicacionPieza)); armar(); }, () => {}));
    return () => fin.forEach(f => f());
  }, [db, clave]);
  return mapa;
}

/**
 * Revisión de inventario: guarda lo contado en los espacios de un mueble como
 * la ubicación de cada pieza (reemplaza lo que había en ESOS espacios y
 * actualiza plano.conteo). Las piezas que estaban ubicadas ahí y ya no se
 * contaron quedan "sin ubicar". No toca existencias.
 */
export async function guardarConteoEnEspacios(
  db: Firestore, espacioIds: string[],
  piezas: { productoId: string; varianteId: string; porEspacio: Record<string, number> }[],
  perfil: PerfilUsuario, equipo: string, descripcion: string
): Promise<string | null> {
  if (!espacioIds.length) return null;
  try {
    // Quién estaba ubicado en esos espacios (antes de la transacción: las transacciones no consultan).
    const antes = new Set<string>();
    for (let i = 0; i < espacioIds.length; i += 30) {
      const s = await getDocs(query(collection(db, COL_UBICACION), where('espacios', 'array-contains-any', espacioIds.slice(i, i + 30))));
      s.docs.forEach(d => antes.add(d.id));
    }
    const nuevos = new Map(piezas.map(p => [idUbicacion(p.productoId, p.varianteId), p]));
    const ids = [...new Set([...antes, ...nuevos.keys()])];
    // En partes, para no pasar el límite de escrituras de una transacción.
    for (let i = 0; i < Math.max(1, ids.length); i += 200) {
      const parte = ids.slice(i, i + 200);
      const ultima = i + 200 >= ids.length;
      await runTransaction(db, async tx => {
        const sp = await tx.get(ref(db));
        const plano = sp.exists() ? normalizarPlano(sp.data()) : null;
        if (!plano) throw new ErrorUbicacion('El plano no se pudo leer.');
        const docs = await Promise.all(parte.map(id => tx.get(doc(db, COL_UBICACION, id))));
        const conteo = ultima ? await leerConteoTx(tx, db, plano, espacioIds.filter(e => buscarEspacio(plano, e))) : null;
        const ahora = new Date();
        parte.forEach((id, k) => {
          const actual = docs[k].exists() ? (docs[k].data() as UbicacionPieza) : null;
          const nueva = nuevos.get(id);
          const [productoId, varianteId] = id.split('__');
          const lugares = reemplazarLugares(actual?.lugares, espacioIds, nueva?.porEspacio ?? {});
          tx.set(doc(db, COL_UBICACION, id), { productoId: actual?.productoId ?? nueva?.productoId ?? productoId, varianteId: actual?.varianteId ?? nueva?.varianteId ?? varianteId, lugares, espacios: Object.keys(lugares), actualizadoEn: ahora.toISOString() });
        });
        if (ultima && conteo) {
          espacioIds.filter(e => buscarEspacio(plano, e)).forEach(e => conteo.fijar(e, piezas.reduce((s, p) => s + (p.porEspacio[e] ?? 0), 0)));
          escribirConteoTx(tx, db, conteo, ahora.toISOString());
          const reg = nuevoRegistroActividad(perfil, 'inventario', 'ubicar_por_revision', conOrigen(`Inventario visual: ${descripcion}`, equipo), equipo, ahora);
          tx.set(doc(db, 'auditoria', reg.id), reg);
        }
      });
    }
    return null;
  } catch (e) {
    return mensaje(e);
  }
}

// ---------- Ubicadas de más (solo Administración decide) ----------

/** Tallas por revisar que se pasaron a una talla existente en los últimos 30 días (para "Deshacer"). */
export function useTallasPasadas(db: Firestore, activo: boolean): UbicadaDeMas[] {
  const [lista, setLista] = useState<UbicadaDeMas[]>([]);
  useEffect(() => {
    if (!activo) return;
    const desde = new Date(Date.now() - 30 * 86400000).toISOString();
    return onSnapshot(query(collection(db, COL_DE_MAS), where('estado', '==', 'pasada')),
      s => setLista(s.docs.map(d => normalizarDeMas(d.id, d.data())).filter(d => d.tallaNueva && (d.resueltaEn ?? '') >= desde).sort((a, b) => (b.resueltaEn ?? '').localeCompare(a.resueltaEn ?? ''))),
      () => setLista([]));
  }, [db, activo]);
  return lista;
}

/** Ubicadas de más sin decidir (en vivo). `undefined` = cargando; solo se escucha si `activo`. */
export function useUbicadasDeMas(db: Firestore, activo: boolean): UbicadaDeMas[] | undefined {
  const [lista, setLista] = useState<UbicadaDeMas[] | undefined>(undefined);
  useEffect(() => {
    if (!activo) return;
    return onSnapshot(query(collection(db, COL_DE_MAS), where('estado', '==', 'pendiente')),
      s => setLista(s.docs.map(d => normalizarDeMas(d.id, d.data())).sort((a, b) => a.en.localeCompare(b.en))),
      () => setLista([]));
  }, [db, activo]);
  return lista;
}

/**
 * "Sumar a la existencia": entrada de stock por la cantidad de más, con el
 * movimiento "Encontradas al ubicar" y el motivo. Las piezas se quedan donde
 * están. Primero se aparta el renglón (para no sumar dos veces) y, si la
 * entrada falla, vuelve a quedar pendiente.
 */
export async function sumarDeMas(db: Firestore, id: string, motivo: string, perfil: PerfilUsuario, equipo: string): Promise<string | null> {
  if (perfil.rol !== 'admin') return 'Solo Administración suma a la existencia.';
  if (!motivo.trim()) return 'Escribe el motivo.';
  const refD = doc(db, COL_DE_MAS, id);
  let d: UbicadaDeMas;
  try {
    d = await runTransaction(db, async tx => {
      const s = await tx.get(refD);
      if (!s.exists()) throw new ErrorUbicacion('Ese renglón ya no existe.');
      const x = normalizarDeMas(id, s.data());
      if (x.estado !== 'pendiente') throw new ErrorUbicacion('Ese renglón ya se resolvió.');
      tx.update(refD, { estado: 'sumada', resueltaPor: perfil.nombre, resueltaEn: new Date().toISOString(), motivo: motivo.trim() });
      return x;
    });
  } catch (e) {
    return mensaje(e);
  }
  const err = await moverStock(db, { productoId: d.productoId, varianteId: d.varianteId, tipo: 'entrada', cambio: { sumar: d.cantidad }, motivo: MOTIVO_ENCONTRADAS, nota: `${motivo.trim()} · ${d.lugar}` }, perfil, equipo);
  if (err) {
    await runTransaction(db, async tx => { tx.update(refD, { estado: 'pendiente', resueltaPor: null, resueltaEn: null, motivo: null }); }).catch(() => undefined);
    return err;
  }
  try {
    await runTransaction(db, async tx => {
      const reg = nuevoRegistroActividad(perfil, 'inventario', 'sumar_ubicadas_de_mas', conOrigen(`Ubicadas de más: ${d.cantidad} × ${d.nombre} en ${d.lugar} se sumaron a la existencia (${MOTIVO_ENCONTRADAS}). Motivo: ${motivo.trim()}. Las ubicó ${d.por}.`, equipo), equipo);
      tx.set(doc(db, 'auditoria', reg.id), reg);
    });
  } catch { /* la entrada de stock ya quedó en auditoría */ }
  return null;
}

/** "Descartar": quita esas piezas de la ubicación (no toca la existencia), con motivo. Todo en una transacción. */
export async function descartarDeMas(db: Firestore, id: string, motivo: string, perfil: PerfilUsuario, equipo: string): Promise<string | null> {
  if (perfil.rol !== 'admin') return 'Solo Administración descarta ubicadas de más.';
  if (!motivo.trim()) return 'Escribe el motivo.';
  try {
    await runTransaction(db, async tx => {
      const refD = doc(db, COL_DE_MAS, id);
      const s = await tx.get(refD);
      if (!s.exists()) throw new ErrorUbicacion('Ese renglón ya no existe.');
      const d = normalizarDeMas(id, s.data());
      if (d.estado !== 'pendiente') throw new ErrorUbicacion('Ese renglón ya se resolvió.');
      const refU = doc(db, COL_UBICACION, idUbicacion(d.productoId, d.varianteId));
      const [su, sp] = [await tx.get(refU), await tx.get(ref(db))];
      const plano = sp.exists() ? normalizarPlano(sp.data()) : null;
      if (!plano) throw new ErrorUbicacion('El plano no se pudo leer.');
      const u: UbicacionPieza = su.exists() ? (su.data() as UbicacionPieza) : { productoId: d.productoId, varianteId: d.varianteId, lugares: {}, espacios: [] };
      const r = cambiarLugar(u, d.espacioId, -d.cantidad, 0);
      if (!r.ok) throw new ErrorUbicacion(`${r.error} Ya se movieron de ${d.lugar}: retíralas desde donde estén.`);
      const conteo = await leerConteoTx(tx, db, plano, [buscarEspacio(plano, d.espacioId) ? d.espacioId : null]);
      const ahora = new Date();
      tx.set(refU, { ...u, lugares: r.lugares, espacios: Object.keys(r.lugares), actualizadoEn: ahora.toISOString() });
      if (buscarEspacio(plano, d.espacioId)) conteo.sumar(d.espacioId, -d.cantidad);
      escribirConteoTx(tx, db, conteo, ahora.toISOString());
      tx.update(refD, { estado: 'descartada', resueltaPor: perfil.nombre, resueltaEn: ahora.toISOString(), motivo: motivo.trim() });
      const reg = nuevoRegistroActividad(perfil, 'inventario', 'descartar_ubicadas_de_mas', conOrigen(`Ubicadas de más: ${d.cantidad} × ${d.nombre} se quitaron de ${d.lugar} (la existencia no cambia). Motivo: ${motivo.trim()}. Las ubicó ${d.por}.`, equipo), equipo, ahora);
      tx.set(doc(db, 'auditoria', reg.id), reg);
    });
    return null;
  } catch (e) {
    return mensaje(e);
  }
}

// ---------- Tallas por revisar en Vitrinas (Parte 3) ----------

/**
 * "Otra talla o medida" (o un código con una talla que el producto no tiene) en
 * Vitrinas → Agregar: no hay variante todavía, así que NO se ubica; queda como
 * renglón "talla por revisar" en Ubicadas de más (la misma talla en el mismo
 * espacio suma al mismo renglón). Si la talla ya existe, se ubica normal.
 */
export async function ubicarTallaNueva(
  db: Firestore, d: { productoId: string; talla: string; cantidad: number; espacioId: string; nombre: string; codigo?: string },
  perfil: PerfilUsuario, equipo: string
): Promise<string | null> {
  if (!Number.isInteger(d.cantidad) || d.cantidad < 1) return 'Escribe cuántas piezas (1 o más).';
  try {
    const sp0 = await getDoc(doc(db, 'productos', d.productoId));
    if (!sp0.exists()) return 'Ese artículo ya no existe en el inventario.';
    const dest = destinoTalla(normalizarProducto(d.productoId, sp0.data()), d.talla);
    if (!dest) return 'Escribe la talla o medida.';
    if (!dest.nueva) return moverPiezas(db, { productoId: d.productoId, varianteId: dest.varianteId, de: null, a: d.espacioId, cantidad: d.cantidad, nombre: d.nombre }, perfil, equipo);
    await runTransaction(db, async tx => {
      const refD = doc(db, COL_DE_MAS, idDeMasTalla(d.productoId, dest.varianteId, d.espacioId));
      const [sd, sp] = [await tx.get(refD), await tx.get(ref(db))];
      const plano = sp.exists() ? normalizarPlano(sp.data()) : null;
      const x = plano ? buscarEspacio(plano, d.espacioId) : null;
      if (!x) throw new ErrorUbicacion('Ese lugar ya no existe.');
      const ahora = new Date();
      const previo = sd.exists() ? normalizarDeMas(sd.id, sd.data()) : null;
      const sigue = previo?.estado === 'pendiente';
      const renglon: Omit<UbicadaDeMas, 'id'> = {
        productoId: d.productoId, varianteId: dest.varianteId, nombre: d.nombre, cantidad: (sigue ? previo!.cantidad : 0) + d.cantidad,
        espacioId: d.espacioId, lugar: rutaEspacio(x.mueble, x.espacio), por: sigue ? previo!.por : perfil.nombre, en: sigue ? previo!.en : ahora.toISOString(), estado: 'pendiente',
        tallaNueva: sigue && previo!.tallaNueva ? previo!.tallaNueva : { texto: dest.talla, por: perfil.nombre, en: ahora.toISOString() },
        ...(d.codigo ? { codigo: d.codigo } : {})
      } as Omit<UbicadaDeMas, 'id'>;
      tx.set(refD, renglon);
      const reg = nuevoRegistroActividad(perfil, 'inventario', 'ubicar_talla_nueva', conOrigen(`${d.cantidad} × ${d.nombre} talla ${dest.talla} en ${renglon.lugar}: talla por revisar (el producto no la tiene)`, equipo), equipo, ahora);
      tx.set(doc(db, 'auditoria', reg.id), reg);
    });
    return null;
  } catch (e) {
    return mensaje(e);
  }
}

export type ResolverTallaVitrina = { tipo: 'crear' } | { tipo: 'existente'; varianteId: string } | { tipo: 'descartar'; motivo: string };

/**
 * Administración resuelve una talla por revisar de Vitrinas (una transacción):
 * - crear: variante nueva con su talla y existencia = las piezas (movimiento
 *   "Talla encontrada en revisión") y quedan ubicadas en ese espacio.
 * - existente: quedan ubicadas en esa variante (lo que pase de su existencia
 *   queda como "ubicadas de más" normal).
 * - descartar: con motivo (nunca se ubicaron).
 */
export async function resolverTallaVitrina(db: Firestore, id: string, accion: ResolverTallaVitrina, perfil: PerfilUsuario, equipo: string): Promise<string | null> {
  if (perfil.rol !== 'admin') return 'Solo Administración resuelve tallas por revisar.';
  if (accion.tipo === 'descartar' && !accion.motivo.trim()) return 'Escribe el motivo.';
  try {
    await runTransaction(db, async tx => {
      const refD = doc(db, COL_DE_MAS, id);
      const sd = await tx.get(refD);
      if (!sd.exists()) throw new ErrorUbicacion('Ese renglón ya no existe.');
      const d = normalizarDeMas(id, sd.data());
      if (d.estado !== 'pendiente' || !d.tallaNueva || !esTallaNueva(d.varianteId)) throw new ErrorUbicacion('Ese renglón ya se resolvió.');
      const talla = d.tallaNueva.texto;
      const ahora = new Date();
      const en = ahora.toISOString();
      if (accion.tipo === 'descartar') {
        tx.update(refD, { estado: 'descartada', resueltaPor: perfil.nombre, resueltaEn: en, motivo: accion.motivo.trim() });
        const reg = nuevoRegistroActividad(perfil, 'inventario', 'descartar_talla_vitrina', conOrigen(`Talla por revisar ${talla} de ${d.nombre} (${d.cantidad} pza en ${d.lugar}) descartada. Motivo: ${accion.motivo.trim()}. La ubicó ${d.por}.`, equipo), equipo, ahora);
        tx.set(doc(db, 'auditoria', reg.id), reg);
        return;
      }
      const varianteId = accion.tipo === 'crear' ? nuevoIdVariante() : accion.varianteId;
      const refProd = doc(db, 'productos', d.productoId);
      const refU = doc(db, COL_UBICACION, idUbicacion(d.productoId, varianteId));
      const [sp, su, spl] = [await tx.get(refProd), await tx.get(refU), await tx.get(ref(db))];
      const partes = accion.tipo === 'crear' ? await partesResumenTx(tx, db) : null;
      if (!sp.exists()) throw new ErrorUbicacion('Ese artículo ya no existe en el inventario.');
      const plano = spl.exists() ? normalizarPlano(spl.data()) : null;
      if (!plano) throw new ErrorUbicacion('El plano no se pudo leer.');
      if (!buscarEspacio(plano, d.espacioId)) throw new ErrorUbicacion(`${d.lugar} ya no existe: no se puede ubicar ahí.`);
      const datos = sp.data() as Record<string, unknown>;
      const producto = normalizarProducto(d.productoId, datos);
      const u: UbicacionPieza = su.exists() ? (su.data() as UbicacionPieza) : { productoId: d.productoId, varianteId, lugares: {}, espacios: [] };
      const conteo = await leerConteoTx(tx, db, plano, [d.espacioId]);
      // ---- solo escrituras a partir de aquí
      let etiqueta: string;
      let exceso = 0;
      if (accion.tipo === 'crear') {
        const codigoDoc = String((sd.data() as Record<string, unknown>).codigo ?? '');
        const ct = leerCodigoTalla(codigoDoc);
        const variantes = variantesConTallaNueva(producto, Array.isArray(datos.variantes) ? (datos.variantes as Record<string, unknown>[]) : [], talla, d.cantidad, varianteId, ct && mismaTalla(ct.talla, talla) ? ct.codigo : '');
        if ('error' in variantes) throw new ErrorUbicacion(variantes.error);
        const cambio = { variantes, disponible: true, ultimaAccion: { tipo: 'Existencia modificada', empleado: perfil.nombre, fecha: en, origen: `BRILLO (${equipo}) · talla encontrada al ubicar` } };
        tx.update(refProd, cambio);
        escribirEnResumen(tx, db, partes!, d.productoId, { ...datos, ...cambio });
        anotarMovimiento(tx, db, { productoId: d.productoId, varianteId, producto: { ...datos, ...cambio }, tipo: 'entrada', cantidad: d.cantidad, antes: 0, despues: d.cantidad, motivo: MOTIVO_TALLA_ENCONTRADA, nota: `Ubicadas en ${d.lugar}`, por: perfil.nombre }, ahora);
        etiqueta = etiquetaVariante({ color: '', talla });
      } else {
        const v = producto.variantes.find(x => x.id === varianteId);
        if (!v) throw new ErrorUbicacion('Elige una talla que exista en el producto.');
        etiqueta = etiquetaVariante(v);
        exceso = excesoAlUbicar(Math.max(0, Number(v.stock) || 0), totalUbicado(u), d.cantidad);
      }
      const lugares = { ...u.lugares, [d.espacioId]: (Number(u.lugares?.[d.espacioId]) || 0) + d.cantidad };
      tx.set(refU, { ...u, productoId: d.productoId, varianteId, lugares, espacios: Object.keys(lugares), actualizadoEn: en });
      conteo.sumar(d.espacioId, d.cantidad);
      escribirConteoTx(tx, db, conteo, en);
      let excesoId = '';
      if (exceso > 0) {
        const deMas: Omit<UbicadaDeMas, 'id'> = { productoId: d.productoId, varianteId, nombre: d.nombre, cantidad: exceso, espacioId: d.espacioId, lugar: d.lugar, por: d.por, en, estado: 'pendiente', resolvioTalla: perfil.nombre };
        const refE = doc(collection(db, COL_DE_MAS));
        excesoId = refE.id;
        tx.set(refE, deMas);
      }
      tx.update(refD, { estado: accion.tipo === 'crear' ? 'sumada' : 'pasada', resueltaPor: perfil.nombre, resueltaEn: en, varianteFinal: varianteId, ...(accion.tipo === 'existente' ? { pasadas: d.cantidad, excesoId } : {}) });
      const texto = accion.tipo === 'crear'
        ? `Talla ${talla} creada en ${d.nombre} con existencia ${d.cantidad} (${MOTIVO_TALLA_ENCONTRADA}); quedan ubicadas en ${d.lugar}. Las ubicó ${d.por}.`
        : `Talla por revisar ${talla} de ${d.nombre} (${d.cantidad} pza) pasó a la talla ${etiqueta} en ${d.lugar}${exceso ? ` (${exceso} ubicadas de más)` : ''}. Las ubicó ${d.por}.`;
      const reg = nuevoRegistroActividad(perfil, 'inventario', accion.tipo === 'crear' ? 'crear_talla_vitrina' : 'pasar_talla_vitrina', conOrigen(texto, equipo), equipo, ahora);
      tx.set(doc(db, 'auditoria', reg.id), reg);
    });
    return null;
  } catch (e) {
    return mensaje(e);
  }
}

/**
 * "Deshacer" (solo Administración) una talla por revisar que se pasó a una talla
 * que ya existe: la talla vuelve a la lista y se quitan las piezas que se
 * ubicaron. No se deshace si las "ubicadas de más" que salieron ya se sumaron
 * a la existencia (o ya se resolvieron), ni si las piezas ya se movieron de ahí.
 * Una talla creada ("Crear talla") ya cambió la existencia: no se deshace aquí.
 */
export async function deshacerTallaVitrina(db: Firestore, id: string, perfil: PerfilUsuario, equipo: string): Promise<string | null> {
  if (perfil.rol !== 'admin') return 'Solo Administración deshace.';
  try {
    await runTransaction(db, async tx => {
      const refD = doc(db, COL_DE_MAS, id);
      const sd = await tx.get(refD);
      if (!sd.exists()) throw new ErrorUbicacion('Ese renglón ya no existe.');
      const d = normalizarDeMas(id, sd.data());
      if (d.estado === 'sumada') throw new ErrorUbicacion('Esa talla ya se creó y se sumó a la existencia: no se puede deshacer aquí.');
      if (d.estado !== 'pasada' || !d.varianteFinal || !d.tallaNueva) throw new ErrorUbicacion('Ese renglón no se pasó a otra talla.');
      const cantidad = d.pasadas ?? d.cantidad;
      const refE = d.excesoId ? doc(db, COL_DE_MAS, d.excesoId) : null;
      const refU = doc(db, COL_UBICACION, idUbicacion(d.productoId, d.varianteFinal));
      const [se, su, spl] = [refE ? await tx.get(refE) : null, await tx.get(refU), await tx.get(ref(db))];
      if (se?.exists()) {
        const e = normalizarDeMas(se.id, se.data());
        if (e.estado === 'sumada') throw new ErrorUbicacion('Las piezas de más ya se sumaron a la existencia: no se puede deshacer.');
        if (e.estado !== 'pendiente') throw new ErrorUbicacion('Las piezas de más ya se resolvieron: no se puede deshacer.');
      }
      const u = su.exists() ? (su.data() as UbicacionPieza) : null;
      const hay = Number(u?.lugares?.[d.espacioId]) || 0;
      if (!u || hay < cantidad) throw new ErrorUbicacion(`Las piezas ya no están en ${d.lugar} (se movieron o se retiraron): no se puede deshacer.`);
      const plano = spl.exists() ? normalizarPlano(spl.data()) : null;
      if (!plano) throw new ErrorUbicacion('El plano no se pudo leer.');
      const conteo = await leerConteoTx(tx, db, plano, [d.espacioId]);
      // ---- solo escrituras
      const ahora = new Date();
      const en = ahora.toISOString();
      const lugares = { ...u.lugares };
      if (hay - cantidad > 0) lugares[d.espacioId] = hay - cantidad; else delete lugares[d.espacioId];
      tx.set(refU, { ...u, lugares, espacios: Object.keys(lugares), actualizadoEn: en });
      conteo.sumar(d.espacioId, -cantidad);
      escribirConteoTx(tx, db, conteo, en);
      if (refE && se?.exists()) tx.update(refE, { estado: 'descartada', resueltaPor: perfil.nombre, resueltaEn: en, motivo: 'Se deshizo el paso de talla (las piezas volvieron a talla por revisar)' });
      tx.update(refD, { estado: 'pendiente', resueltaPor: null, resueltaEn: null, varianteFinal: null, pasadas: null, excesoId: null, deshecha: { por: perfil.nombre, en } });
      const reg = nuevoRegistroActividad(perfil, 'inventario', 'deshacer_talla_vitrina', conOrigen(`Se deshizo: ${cantidad} × ${d.nombre} talla ${d.tallaNueva.texto} volvió a talla por revisar (se quitaron de ${d.lugar}). La existencia no cambia.`, equipo), equipo, ahora);
      tx.set(doc(db, 'auditoria', reg.id), reg);
    });
    return null;
  } catch (e) {
    return mensaje(e);
  }
}

// ---------- Códigos sin alta en Vitrinas (Parte 4) ----------

/** Código que no es de ningún producto escaneado en "Agregar a {espacio}": se guarda (o suma 1) en Ubicadas de más. No se ubica. */
export async function registrarSinAltaVitrina(db: Firestore, codigo: string, espacioId: string, perfil: PerfilUsuario, equipo: string): Promise<string | null> {
  const c = codigoSinAlta(codigo);
  if (!c) return 'Falta el código.';
  try {
    await runTransaction(db, async tx => {
      const refD = doc(db, COL_DE_MAS, idDeMasSinAlta(claveCodigo(c), espacioId));
      const [sd, sp] = [await tx.get(refD), await tx.get(ref(db))];
      const plano = sp.exists() ? normalizarPlano(sp.data()) : null;
      const x = plano ? buscarEspacio(plano, espacioId) : null;
      if (!x) throw new ErrorUbicacion('Ese lugar ya no existe.');
      const ahora = new Date();
      const previo = sd.exists() ? normalizarDeMas(sd.id, sd.data()) : null;
      const sigue = previo?.estado === 'pendiente';
      const renglon: Omit<UbicadaDeMas, 'id'> = {
        tipo: 'sin_alta', codigo: c, productoId: '', varianteId: '', nombre: '', cantidad: (sigue ? previo!.cantidad : 0) + 1,
        espacioId, lugar: rutaEspacio(x.mueble, x.espacio), por: sigue ? previo!.por : perfil.nombre, en: sigue ? previo!.en : ahora.toISOString(), estado: 'pendiente'
      };
      tx.set(refD, renglon);
      if (!sigue) {
        const reg = nuevoRegistroActividad(perfil, 'inventario', 'codigo_sin_alta', conOrigen(`Código sin registrar ${c} escaneado en ${renglon.lugar} (Vitrinas)`, equipo), equipo, ahora);
        tx.set(doc(db, 'auditoria', reg.id), reg);
      }
    });
    return null;
  } catch (e) {
    return mensaje(e);
  }
}

export type ResolverSinAltaVitrina =
  | { tipo: 'alta'; productoId: string }
  | { tipo: 'ligar'; productoId: string; varianteId?: string; donde: 'extra' | 'variante' }
  | { tipo: 'descartar'; motivo: string };

/**
 * Administración resuelve un código sin alta de Vitrinas (una transacción).
 * Al dar de alta o ligar, las piezas quedan ubicadas en ese espacio con ese
 * producto; lo que pase de su existencia queda como "ubicadas de más" normal.
 */
export async function resolverSinAltaVitrina(db: Firestore, id: string, accion: ResolverSinAltaVitrina, perfil: PerfilUsuario, equipo: string): Promise<string | null> {
  if (perfil.rol !== 'admin') return 'Solo Administración resuelve códigos sin alta.';
  if (accion.tipo === 'descartar' && !accion.motivo.trim()) return 'Escribe el motivo.';
  try {
    await runTransaction(db, async tx => {
      const refD = doc(db, COL_DE_MAS, id);
      const sd = await tx.get(refD);
      if (!sd.exists()) throw new ErrorUbicacion('Ese renglón ya no existe.');
      const d = normalizarDeMas(id, sd.data());
      if (d.estado !== 'pendiente' || d.tipo !== 'sin_alta' || !d.codigo) throw new ErrorUbicacion('Ese renglón ya se resolvió.');
      const ahora = new Date();
      const en = ahora.toISOString();
      if (accion.tipo === 'descartar') {
        tx.update(refD, { estado: 'descartada', resueltaPor: perfil.nombre, resueltaEn: en, motivo: accion.motivo.trim() });
        const reg = nuevoRegistroActividad(perfil, 'inventario', 'descartar_codigo_sin_alta', conOrigen(`Código sin alta ${d.codigo} (${d.cantidad} escaneo(s) en ${d.lugar}) descartado. Motivo: ${accion.motivo.trim()}. Lo escaneó ${d.por}.`, equipo), equipo, ahora);
        tx.set(doc(db, 'auditoria', reg.id), reg);
        return;
      }
      const refProd = doc(db, 'productos', accion.productoId);
      const [sp, spl] = [await tx.get(refProd), await tx.get(ref(db))];
      if (!sp.exists()) throw new ErrorUbicacion('Ese producto ya no existe.');
      const plano = spl.exists() ? normalizarPlano(spl.data()) : null;
      if (!plano) throw new ErrorUbicacion('El plano no se pudo leer.');
      if (!buscarEspacio(plano, d.espacioId)) throw new ErrorUbicacion(`${d.lugar} ya no existe: no se puede ubicar ahí.`);
      const datos = sp.data() as Record<string, unknown>;
      const producto = normalizarProducto(accion.productoId, datos);
      const cambioCodigo = accion.tipo === 'ligar' ? ligarCodigo(producto, datos, d.codigo, accion.donde, accion.varianteId) : null;
      if (cambioCodigo && 'error' in cambioCodigo) throw new ErrorUbicacion(cambioCodigo.error);
      const varianteId = varianteParaCodigo(producto, d.codigo, accion.tipo === 'ligar' ? accion.varianteId : undefined);
      if (!varianteId) throw new ErrorUbicacion('Ese producto no tiene variantes.');
      const v = producto.variantes.find(x => x.id === varianteId)!;
      const refU = doc(db, COL_UBICACION, idUbicacion(accion.productoId, varianteId));
      const su = await tx.get(refU);
      const partes = cambioCodigo ? await partesResumenTx(tx, db) : null;
      const u: UbicacionPieza = su.exists() ? (su.data() as UbicacionPieza) : { productoId: accion.productoId, varianteId, lugares: {}, espacios: [] };
      const conteo = await leerConteoTx(tx, db, plano, [d.espacioId]);
      // ---- solo escrituras a partir de aquí
      if (cambioCodigo) {
        const nuevo = { ...cambioCodigo, ultimaAccion: { tipo: 'Editado', empleado: perfil.nombre, fecha: en, origen: `BRILLO (${equipo}) · código ligado en Vitrinas` } };
        tx.update(refProd, nuevo);
        escribirEnResumen(tx, db, partes!, accion.productoId, { ...datos, ...nuevo });
      }
      const exceso = excesoAlUbicar(Math.max(0, Number(v.stock) || 0), totalUbicado(u), d.cantidad);
      const lugares = { ...u.lugares, [d.espacioId]: (Number(u.lugares?.[d.espacioId]) || 0) + d.cantidad };
      tx.set(refU, { ...u, productoId: accion.productoId, varianteId, lugares, espacios: Object.keys(lugares), actualizadoEn: en });
      conteo.sumar(d.espacioId, d.cantidad);
      escribirConteoTx(tx, db, conteo, en);
      if (exceso > 0) {
        const deMas: Omit<UbicadaDeMas, 'id'> = { productoId: accion.productoId, varianteId, nombre: producto.nombre, cantidad: exceso, espacioId: d.espacioId, lugar: d.lugar, por: d.por, en, estado: 'pendiente' };
        tx.set(doc(collection(db, COL_DE_MAS)), deMas);
      }
      tx.update(refD, { estado: 'sumada', resueltaPor: perfil.nombre, resueltaEn: en, productoFinal: accion.productoId, varianteFinal: varianteId, nombre: producto.nombre });
      const texto = `Código sin alta ${d.codigo} ${accion.tipo === 'alta' ? 'dado de alta como' : 'ligado a'} ${producto.nombre} (${etiquetaVariante(v)}${cambioCodigo ? `, ${accion.tipo === 'ligar' && accion.donde === 'variante' ? 'como código de la variante' : 'en códigos extra'}` : ''}); ${d.cantidad} pieza(s) quedan ubicadas en ${d.lugar}${exceso ? ` (${exceso} ubicadas de más)` : ''}. Lo escaneó ${d.por}.`;
      const reg = nuevoRegistroActividad(perfil, 'inventario', accion.tipo === 'alta' ? 'alta_codigo_sin_alta' : 'ligar_codigo_sin_alta', conOrigen(texto, equipo), equipo, ahora);
      tx.set(doc(db, 'auditoria', reg.id), reg);
    });
    return null;
  } catch (e) {
    return mensaje(e);
  }
}
