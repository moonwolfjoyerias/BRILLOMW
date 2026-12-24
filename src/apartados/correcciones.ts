// Correcciones de Administración en apartados (solo rol admin):
//  - Crédito de apartados (apartadosMeta/creditos): fijar el monto correcto.
//  - Compras de apartado liquidado que no deben contar para Plan MW: pasan a
//    'rechazada' (el estado que ya existe) y se pueden volver a contar con su
//    fecha original. Las compras de caja (tickets) no se tocan aquí.
// Todo en una transacción, con registro en la bitácora (antes, después,
// motivo y quién). No cambia saldos a favor, tickets, existencias ni
// comisiones ya pagadas.
import { deleteField, doc, runTransaction, type Firestore } from '../datos/firestore';
import type { PerfilUsuario } from '../sesion/perfil';
import { conOrigen, nuevoRegistroActividad } from '../pagina/actividad';
import { avisarCompra } from '../compras/avisoCompra';
import { COL_COMPRAS, type CompraPieza, type DocCompra, type FechaCuentaManual } from '../compras/modelo';
import { puntosDelMesPorPersona, quincenaDe } from '../compras/puntos';
import { DOC_CREDITOS } from './acciones';
import { esCompraReventa, textoHistorialReventa } from '../concesiones/reventa';

/** Las compras que se corrigen con "No cuenta": apartados liquidados y compras por concesión (ab__). */
const esCorregible = (d: DocCompra | null | undefined): boolean => !!d && (d.tipo === 'apartado' || esCompraReventa(d));
/** Qué es y cuánto (para Actividad). */
const queCompra = (d: DocCompra) => (esCompraReventa(d) ? { nombre: textoHistorialReventa(d), monto: d.normal } : { nombre: (d as CompraPieza).producto, monto: (d as CompraPieza).monto });

export const puedeCorregirApartados = (perfil: Pick<PerfilUsuario, 'rol'>) => perfil.rol === 'admin';

const r2 = (n: number) => Math.round(n * 100) / 100;
export const pesos = (n: number) => `$${r2(n).toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

class ErrorCorreccion extends Error {}

async function ejecutar(fn: () => Promise<void>): Promise<string | null> {
  try {
    await fn();
    return null;
  } catch (e) {
    return e instanceof ErrorCorreccion ? e.message : 'No se pudo guardar. No se cambió nada; inténtalo de nuevo.';
  }
}

// ------------------------------------------------------------ crédito

export function revisarCredito(perfil: Pick<PerfilUsuario, 'rol'>, antes: number, nuevo: number, motivo: string): string | null {
  if (!puedeCorregirApartados(perfil)) return 'Solo Administración puede corregir créditos.';
  if (!Number.isFinite(nuevo) || nuevo < 0) return 'El crédito no puede ser negativo.';
  if (!motivo.trim()) return 'Escribe el motivo de la corrección.';
  if (r2(nuevo) === r2(antes)) return 'El crédito nuevo es igual al de ahora: no hay nada que corregir.';
  return null;
}

/** "Crédito: $186.80 → $0.00" */
export const textoCambioCredito = (antes: number, despues: number) => `Crédito: ${pesos(antes)} → ${pesos(despues)}`;

export function corregirCredito(
  db: Firestore, persona: { id: string; nombre: string }, nuevo: number, motivo: string, perfil: PerfilUsuario, equipo: string
): Promise<string | null> {
  return ejecutar(async () => {
    const err0 = revisarCredito(perfil, -1, nuevo, motivo);
    if (err0) throw new ErrorCorreccion(err0);
    await runTransaction(db, async tx => {
      const ref = doc(db, ...DOC_CREDITOS);
      const s = await tx.get(ref);
      const antes = Number((s.exists() ? s.data()[persona.id] : 0) || 0);
      const err = revisarCredito(perfil, antes, nuevo, motivo);
      if (err) throw new ErrorCorreccion(err);
      const despues = r2(nuevo);
      tx.set(ref, { [persona.id]: despues > 0 ? despues : deleteField() }, { merge: true });
      const ahora = new Date();
      const r = nuevoRegistroActividad(perfil, 'apartados', 'corregir_credito_apartado',
        conOrigen(`Crédito de apartados de ${persona.nombre} corregido: ${pesos(antes)} → ${pesos(despues)}. Motivo: ${motivo.trim()}`, equipo), equipo, ahora);
      tx.set(doc(db, 'auditoria', r.id), r);
    });
  });
}

// ------------------------------------------------------------ compras que no cuentan

/** Marca que deja "No cuenta": con qué fecha contaba, para volver a contarla igual. */
export interface NoCuenta { motivo: string; por: string; porRol: string; en: string; fechaCuentaAntes: string | null }
export type CompraPiezaCorregible = CompraPieza & { noCuenta?: NoCuenta; fechaCuentaManual?: FechaCuentaManual };

/** Mes de Plan MW en que cuenta (o contaba) la compra. */
export function mesDeCompra(d: CompraPiezaCorregible): string | null {
  const f = d.estado === 'confirmada' ? d.fechaCuenta : d.noCuenta?.fechaCuentaAntes;
  return f ? quincenaDe(f)?.mk ?? null : null;
}

/**
 * Lo que cuenta para Plan MW en ese mes, antes y después del cambio, con la
 * misma suma oficial (puntosDelMesPorPersona). `docs`: todas las compras.
 */
export function planMWAntesDespues(docs: Iterable<[string, DocCompra]>, compraId: string, cuenta: boolean): { mk: string; antes: number; despues: number } | null {
  const lista = [...docs];
  const actual = lista.find(([id]) => id === compraId)?.[1] as CompraPiezaCorregible | undefined;
  if (!actual || !esCorregible(actual as DocCompra)) return null;
  const mk = mesDeCompra(actual);
  if (!mk) return null;
  const cambiada: DocCompra = cuenta
    ? { ...actual, estado: 'confirmada', fechaCuenta: actual.fechaCuentaManual?.fecha || (actual.noCuenta?.fechaCuentaAntes ?? actual.fechaCuenta) }
    : { ...actual, estado: 'rechazada', fechaCuenta: null };
  const mes = (l: DocCompra[]) => puntosDelMesPorPersona(l, mk).get(actual.personaId)?.mes ?? 0;
  return {
    mk,
    antes: mes(lista.map(([, d]) => d)),
    despues: mes(lista.map(([id, d]) => (id === compraId ? cambiada : d)))
  };
}

/** "Plan MW: $1,856.80 → $928.40" */
export const textoCambioPlan = (c: { antes: number; despues: number }) => `Plan MW: ${pesos(c.antes)} → ${pesos(c.despues)}`;

type Aviso = { personaId: string; fecha: string | null };

export async function marcarNoCuenta(db: Firestore, compraId: string, motivo: string, perfil: PerfilUsuario, equipo: string): Promise<string | null> {
  const aviso: { a: Aviso | null } = { a: null };
  const err = await ejecutar(async () => {
    if (!puedeCorregirApartados(perfil)) throw new ErrorCorreccion('Solo Administración puede marcar que una compra no cuenta.');
    if (!motivo.trim()) throw new ErrorCorreccion('Escribe por qué esta compra no debe contar.');
    await runTransaction(db, async tx => {
      const ref = doc(db, COL_COMPRAS, compraId);
      const s = await tx.get(ref);
      const d = s.exists() ? (s.data() as DocCompra) : null;
      if (!d || !esCorregible(d)) throw new ErrorCorreccion('Solo las compras de apartado liquidado o por concesión se corrigen aquí.');
      if (d.estado !== 'confirmada') throw new ErrorCorreccion('Esa compra ya no cuenta.');
      const en = new Date();
      const marca: NoCuenta = { motivo: motivo.trim(), por: perfil.nombre, porRol: perfil.rol, en: en.toISOString(), fechaCuentaAntes: d.fechaCuenta };
      tx.update(ref, { estado: 'rechazada', fechaCuenta: null, motivo: marca.motivo, noCuenta: marca });
      const r = nuevoRegistroActividad(perfil, 'apartados', 'compra_no_cuenta',
        conOrigen(`Compra que NO cuenta para Plan MW: ${queCompra(d).nombre} de ${d.personaNombre} (${pesos(queCompra(d).monto)}). Motivo: ${marca.motivo}`, equipo), equipo, en);
      tx.set(doc(db, 'auditoria', r.id), r);
      aviso.a = { personaId: d.personaId, fecha: d.fechaCuenta };
    });
  });
  if (!err && aviso.a) avisarCompra(aviso.a.personaId, aviso.a.fecha);
  return err;
}

export async function volverAContar(db: Firestore, compraId: string, perfil: PerfilUsuario, equipo: string): Promise<string | null> {
  const aviso: { a: Aviso | null } = { a: null };
  const err = await ejecutar(async () => {
    if (!puedeCorregirApartados(perfil)) throw new ErrorCorreccion('Solo Administración puede volver a contar una compra.');
    await runTransaction(db, async tx => {
      const ref = doc(db, COL_COMPRAS, compraId);
      const s = await tx.get(ref);
      const d = s.exists() ? (s.data() as CompraPiezaCorregible) : null;
      if (!d || !esCorregible(d as DocCompra) || d.estado !== 'rechazada' || !d.noCuenta) throw new ErrorCorreccion('Esa compra no está marcada como "No cuenta".');
      const en = new Date();
      // Si Administración le había puesto fecha manual para Plan MW, vuelve a contar en esa.
      const fechaVuelve = d.fechaCuentaManual?.fecha || d.noCuenta.fechaCuentaAntes;
      tx.update(ref, { estado: 'confirmada', fechaCuenta: fechaVuelve, motivo: deleteField(), noCuenta: deleteField() });
      const r = nuevoRegistroActividad(perfil, 'apartados', 'compra_vuelve_a_contar',
        conOrigen(`Compra vuelve a contar para Plan MW: ${queCompra(d as DocCompra).nombre} de ${d.personaNombre} (${pesos(queCompra(d as DocCompra).monto)}). Se había quitado por: ${d.noCuenta.motivo}`, equipo), equipo, en);
      tx.set(doc(db, 'auditoria', r.id), r);
      aviso.a = { personaId: d.personaId, fecha: fechaVuelve };
    });
  });
  if (!err && aviso.a) avisarCompra(aviso.a.personaId, aviso.a.fecha);
  return err;
}

// ------------------------------------------------------------ toda una ventana

/** Cambio de Plan MW por mes al marcar (o volver a contar) varias compras a la vez. */
export function planMWVariasAntesDespues(docs: Iterable<[string, DocCompra]>, compraIds: string[], cuenta: boolean): { mk: string; antes: number; despues: number }[] {
  const lista = [...docs];
  const ids = new Set(compraIds);
  const cambiadas = new Map<string, DocCompra>();
  const meses = new Set<string>();
  let personaId = '';
  for (const [id, d] of lista) {
    if (!ids.has(id) || d.tipo !== 'apartado') continue;
    const c = d as CompraPiezaCorregible;
    if (cuenta ? !(c.estado === 'rechazada' && c.noCuenta) : c.estado !== 'confirmada') continue;
    const mk = mesDeCompra(c);
    if (mk) meses.add(mk);
    personaId = c.personaId;
    cambiadas.set(id, cuenta
      ? { ...c, estado: 'confirmada', fechaCuenta: c.fechaCuentaManual?.fecha || (c.noCuenta?.fechaCuentaAntes ?? c.fechaCuenta) }
      : { ...c, estado: 'rechazada', fechaCuenta: null });
  }
  const antes = lista.map(([, d]) => d);
  const despues = lista.map(([id, d]) => cambiadas.get(id) ?? d);
  const mes = (l: DocCompra[], mk: string) => puntosDelMesPorPersona(l, mk).get(personaId)?.mes ?? 0;
  return [...meses].sort().map(mk => ({ mk, antes: mes(antes, mk), despues: mes(despues, mk) }));
}

/** "Plan MW de diciembre 2026 baja $1,200.00" */
export const textoCambioPlanMes = (c: { mk: string; antes: number; despues: number }, etiqueta: (mk: string) => string) => {
  const dif = r2(c.despues - c.antes);
  return dif === 0 ? `Plan MW de ${etiqueta(c.mk)}: no cambia` : `Plan MW de ${etiqueta(c.mk)} ${dif < 0 ? 'baja' : 'sube'} ${pesos(Math.abs(dif))}`;
};

/**
 * "No cuenta (toda la ventana)": marca todas las piezas que hoy cuentan, igual
 * que una por una (estado 'rechazada' + noCuenta), en UNA transacción y con un
 * registro en la bitácora con la lista de piezas.
 */
export async function marcarVentanaNoCuenta(db: Firestore, ventanaId: string, compraIds: string[], motivo: string, perfil: PerfilUsuario, equipo: string): Promise<string | null> {
  const avisos: Aviso[] = [];
  const err = await ejecutar(async () => {
    if (!puedeCorregirApartados(perfil)) throw new ErrorCorreccion('Solo Administración puede marcar que una compra no cuenta.');
    if (!motivo.trim()) throw new ErrorCorreccion('Escribe por qué estas compras no deben contar.');
    await runTransaction(db, async tx => {
      avisos.length = 0;
      const snaps = await Promise.all(compraIds.map(id => tx.get(doc(db, COL_COMPRAS, id))));
      const a = snaps.filter(s => s.exists() && (s.data() as DocCompra).tipo === 'apartado' && (s.data() as DocCompra).estado === 'confirmada');
      if (!a.length) throw new ErrorCorreccion('Ninguna pieza de esta ventana cuenta ahora.');
      const en = new Date();
      const lineas: string[] = [];
      let persona = '';
      for (const s of a) {
        const d = s.data() as CompraPiezaCorregible;
        const marca: NoCuenta = { motivo: motivo.trim(), por: perfil.nombre, porRol: perfil.rol, en: en.toISOString(), fechaCuentaAntes: d.fechaCuenta };
        tx.update(s.ref, { estado: 'rechazada', fechaCuenta: null, motivo: marca.motivo, noCuenta: marca });
        lineas.push(`${d.producto} (${pesos(d.monto)})`);
        persona = d.personaNombre;
        avisos.push({ personaId: d.personaId, fecha: d.fechaCuenta });
      }
      const r = nuevoRegistroActividad(perfil, 'apartados', 'ventana_no_cuenta',
        conOrigen(`Ventana ${ventanaId} de ${persona} NO cuenta para Plan MW (${a.length} pieza${a.length === 1 ? '' : 's'}): ${lineas.join(', ')}. Motivo: ${motivo.trim()}`, equipo), equipo, en);
      tx.set(doc(db, 'auditoria', r.id), r);
    });
  });
  if (!err) avisos.forEach(x => avisarCompra(x.personaId, x.fecha));
  return err;
}

/** "Volver a contar (toda la ventana)": las piezas marcadas "No cuenta" vuelven a contar en su fecha original. */
export async function volverAContarVentana(db: Firestore, ventanaId: string, compraIds: string[], perfil: PerfilUsuario, equipo: string): Promise<string | null> {
  const avisos: Aviso[] = [];
  const err = await ejecutar(async () => {
    if (!puedeCorregirApartados(perfil)) throw new ErrorCorreccion('Solo Administración puede volver a contar una compra.');
    await runTransaction(db, async tx => {
      avisos.length = 0;
      const snaps = await Promise.all(compraIds.map(id => tx.get(doc(db, COL_COMPRAS, id))));
      const a = snaps.filter(s => { const d = s.exists() ? (s.data() as CompraPiezaCorregible) : null; return !!d && d.tipo === 'apartado' && d.estado === 'rechazada' && !!d.noCuenta; });
      if (!a.length) throw new ErrorCorreccion('Ninguna pieza de esta ventana está marcada como "No cuenta".');
      const en = new Date();
      const lineas: string[] = [];
      let persona = '';
      for (const s of a) {
        const d = s.data() as CompraPiezaCorregible;
        const fechaVuelve = d.fechaCuentaManual?.fecha || d.noCuenta!.fechaCuentaAntes;
        tx.update(s.ref, { estado: 'confirmada', fechaCuenta: fechaVuelve, motivo: deleteField(), noCuenta: deleteField() });
        lineas.push(`${d.producto} (${pesos(d.monto)}; se había quitado por: ${d.noCuenta!.motivo})`);
        persona = d.personaNombre;
        avisos.push({ personaId: d.personaId, fecha: fechaVuelve });
      }
      const r = nuevoRegistroActividad(perfil, 'apartados', 'ventana_vuelve_a_contar',
        conOrigen(`Ventana ${ventanaId} de ${persona} vuelve a contar para Plan MW (${a.length} pieza${a.length === 1 ? '' : 's'}): ${lineas.join(', ')}`, equipo), equipo, en);
      tx.set(doc(db, 'auditoria', r.id), r);
    });
  });
  if (!err) avisos.forEach(x => avisarCompra(x.personaId, x.fecha));
  return err;
}
