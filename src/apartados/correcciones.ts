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
  if (!actual || actual.tipo !== 'apartado') return null;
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
      if (!d || d.tipo !== 'apartado') throw new ErrorCorreccion('Solo las compras de apartado liquidado se corrigen aquí.');
      if (d.estado !== 'confirmada') throw new ErrorCorreccion('Esa compra ya no cuenta.');
      const en = new Date();
      const marca: NoCuenta = { motivo: motivo.trim(), por: perfil.nombre, porRol: perfil.rol, en: en.toISOString(), fechaCuentaAntes: d.fechaCuenta };
      tx.update(ref, { estado: 'rechazada', fechaCuenta: null, motivo: marca.motivo, noCuenta: marca });
      const r = nuevoRegistroActividad(perfil, 'apartados', 'compra_no_cuenta',
        conOrigen(`Compra que NO cuenta para Plan MW: ${d.producto} de ${d.personaNombre} (${pesos(d.monto)}). Motivo: ${marca.motivo}`, equipo), equipo, en);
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
      if (!d || d.tipo !== 'apartado' || d.estado !== 'rechazada' || !d.noCuenta) throw new ErrorCorreccion('Esa compra no está marcada como "No cuenta".');
      const en = new Date();
      // Si Administración le había puesto fecha manual para Plan MW, vuelve a contar en esa.
      const fechaVuelve = d.fechaCuentaManual?.fecha || d.noCuenta.fechaCuentaAntes;
      tx.update(ref, { estado: 'confirmada', fechaCuenta: fechaVuelve, motivo: deleteField(), noCuenta: deleteField() });
      const r = nuevoRegistroActividad(perfil, 'apartados', 'compra_vuelve_a_contar',
        conOrigen(`Compra vuelve a contar para Plan MW: ${d.producto} de ${d.personaNombre} (${pesos(d.monto)}). Se había quitado por: ${d.noCuenta.motivo}`, equipo), equipo, en);
      tx.set(doc(db, 'auditoria', r.id), r);
      aviso.a = { personaId: d.personaId, fecha: fechaVuelve };
    });
  });
  if (!err && aviso.a) avisarCompra(aviso.a.personaId, aviso.a.fecha);
  return err;
}
