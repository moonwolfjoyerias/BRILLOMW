// Guarda las acciones de Apartados en Firestore, sobre las MISMAS
// colecciones que la página. Cada acción es UNA transacción: lee la
// versión actual de la ventana en el servidor, aplica la regla de
// ./modelo y guarda junto la ventana, el crédito, las existencias, la
// Actividad y los avisos. Si algo cambió o falla, no se guarda nada.
import { avisarCompra } from '../compras/avisoCompra';
import { COL_SALDOS, COL_SALDO_MOVIMIENTOS } from '../venta/cambios';
import { escribirEnResumen, partesResumenTx } from '../pagina/resumenCatalogo';
import { FirebaseError } from 'firebase/app';
import {
  collection,
  deleteField,
  doc,
  getDoc,
  onSnapshot,
  query,
  where,
  runTransaction,
  serverTimestamp,
  type DocumentReference,
  type Firestore,
  sistema
} from '../datos/firestore';
import { useEffect, useMemo, useState } from 'react';
import { anotarMovimiento } from '../stock/acciones';
import type { PerfilUsuario } from '../sesion/perfil';
import { conOrigen, nuevoRegistroActividad } from '../pagina/actividad';
import { normalizarReferencia } from '../venta/carrito';
import { nuevoAviso } from '../pagina/avisos';
import { COL_PEDIDOS_PAGADOS, pagadoDesdeApartado, type PedidoPagado } from '../pedidos/pagados';
import { VENTANA_ABIERTA, idsVentanasSinEntregar } from './enCaja';
import { normalizarVentana, piezasActivas, type Aviso, type Resultado, type Ventana } from './modelo';
import { COL_COMPRAS, docPieza, idCompraPieza, piezasRecienLiquidadas } from '../compras/modelo';

export const COL_VENTANAS = 'ventanasApartado';
export const DOC_CREDITOS = ['apartadosMeta', 'creditos'] as const;
const COL_REFERENCIAS = 'brilloReferenciasPago';

// ------------------------------------------------------------ lectura en vivo

export type EstadoApartados =
  | { estado: 'cargando' }
  | { estado: 'error'; mensaje: string }
  | { estado: 'listo'; ventanas: Ventana[]; creditos: Record<string, number> };

/**
 * Caja: solo lo que piezasEnApartado necesita, sin bajar toda la colección
 * (la mayoría de las ventanas están cerradas):
 *  - las ventanas abiertas (estado en VENTANA_ABIERTA), en vivo;
 *  - las ventanas de pedidos de apartado sin entregar que no vinieron ahí
 *    (sus piezas liquidadas siguen "en apartado"), leídas una vez, y otra vez
 *    solo si cambia esa lista de ventanas.
 */
export function useApartadosParaCaja(db: Firestore, pedidos: Pick<PedidoPagado, 'origen' | 'ventanaId' | 'estado'>[] | null): Ventana[] {
  const [abiertas, setAbiertas] = useState<Ventana[]>([]);
  const [extra, setExtra] = useState<Ventana[]>([]);
  useEffect(
    () => onSnapshot(
      query(collection(db, COL_VENTANAS), where('estado', 'in', VENTANA_ABIERTA)),
      s => setAbiertas(s.docs.map(d => normalizarVentana(d.id, d.data()))),
      () => setAbiertas([])
    ),
    [db]
  );
  const ids = useMemo(() => idsVentanasSinEntregar(pedidos ?? [], new Set(abiertas.map(v => v.id))).join('|'), [pedidos, abiertas]);
  useEffect(() => {
    if (!ids) { setExtra([]); return; }
    let vigente = true;
    void Promise.all(ids.split('|').map(id =>
      getDoc(doc(db, COL_VENTANAS, id)).then(s => (s.exists() ? normalizarVentana(id, s.data()) : null)).catch(() => null)
    )).then(l => { if (vigente) setExtra(l.filter((v): v is Ventana => !!v)); });
    return () => { vigente = false; };
  }, [db, ids]);
  return useMemo(() => [...abiertas, ...extra.filter(v => !abiertas.some(a => a.id === v.id))], [abiertas, extra]);
}

export function useApartados(db: Firestore): EstadoApartados {
  const [ventanas, setVentanas] = useState<Ventana[] | null>(null);
  const [creditos, setCreditos] = useState<Record<string, number> | null>(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    const quitarV = onSnapshot(
      collection(db, COL_VENTANAS),
      s => setVentanas(s.docs.map(d => normalizarVentana(d.id, d.data()))),
      () => setError(true)
    );
    const quitarC = onSnapshot(
      doc(db, ...DOC_CREDITOS),
      s => setCreditos(s.exists() ? (s.data() as Record<string, number>) : {}),
      () => setError(true)
    );
    return () => {
      quitarV();
      quitarC();
    };
  }, [db]);
  if (error) return { estado: 'error', mensaje: 'No se pudieron cargar los apartados. Revisa la conexión.' };
  if (!ventanas || !creditos) return { estado: 'cargando' };
  return { estado: 'listo', ventanas, creditos };
}

// ------------------------------------------------------------ transacción

interface Opciones {
  /** Ventana a modificar; null = ventana nueva (la crea la acción). */
  ventanaId: string | null;
  /** Producto/variante cuya existencia se descuenta (apartar una o varias piezas; repetida = 2 piezas). */
  descontar?: { productoId: string; varianteId: string } | { productoId: string; varianteId: string }[];
  /** Mensaje si no hay existencia de lo que se descuenta (por omisión, el de apartar). */
  sinExistencia?: string;
  /** Pagar con el saldo a favor de la e/l: se descuenta en la misma transacción. */
  usarSaldo?: { personaId: string; nombre: string; monto: number };
  /** Referencia de pago a registrar como usada (transferencias). */
  referencia?: { metodo: string; referencia: string; monto: number };
  /** Regla a aplicar sobre la versión ACTUAL del servidor. */
  accion: (actual: Ventana | null, creditoDe: (usuarioId: string) => number) => Resultado;
}

class ErrorAccion extends Error {}

function cambiarExistencia(variantes: Record<string, unknown>[], varianteId: string, delta: number) {
  return variantes.map(v => (v.id === varianteId ? { ...v, stock: Math.max(0, (Number(v.stock) || 0) + delta) } : v));
}

export async function ejecutarAccion(
  db: Firestore,
  op: Opciones,
  perfil: PerfilUsuario,
  equipo: string
): Promise<{ ok: true; ventana: Ventana } | { ok: false; error: string }> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return { ok: false, error: 'Sin conexión a internet. Para guardar apartados se necesita conexión.' };
  }
  const refCreditos = doc(db, ...DOC_CREDITOS);
  const aDescontar = !op.descontar ? [] : Array.isArray(op.descontar) ? op.descontar : [op.descontar];
  try {
    const ventana = await runTransaction(db, async tx => {
      // 1) Lecturas (todas antes de escribir).
      const refVentana = op.ventanaId ? doc(db, COL_VENTANAS, op.ventanaId) : null;
      const snapV = refVentana ? await tx.get(refVentana) : null;
      if (refVentana && !snapV?.exists()) throw new ErrorAccion('Ese apartado ya no existe.');
      const actual = snapV?.exists() ? normalizarVentana(snapV.id, snapV.data()) : null;
      const snapC = await tx.get(refCreditos);
      const creditos = (snapC.exists() ? snapC.data() : {}) as Record<string, number>;
      // Productos que podrían cambiar de existencia: el que se aparta y las piezas activas.
      const idsProductos = new Set<string>();
      aDescontar.forEach(d => d.productoId && idsProductos.add(d.productoId));
      actual && piezasActivas(actual).forEach(p => p.productoId && idsProductos.add(p.productoId));
      const productos = new Map<string, { ref: DocumentReference; datos: Record<string, unknown>; variantes: Record<string, unknown>[]; nombre: string; codigo: string } | null>();
      for (const id of idsProductos) {
        const ref = doc(db, 'productos', id);
        const s = await tx.get(ref);
        productos.set(id, s.exists() ? { ref, datos: s.data(), variantes: Array.isArray(s.data().variantes) ? s.data().variantes : [], nombre: String(s.data().nombre ?? ''), codigo: String(s.data().codigo ?? '') } : null);
      }
      const partesResumen = idsProductos.size ? await partesResumenTx(tx, db) : null;
      // Mismo id que las ventas de BRILLO: una transferencia ya usada en caja
      // tampoco se puede usar en un apartado (y al revés).
      const refReferencia = op.referencia ? doc(db, COL_REFERENCIAS, `${op.referencia.metodo}_${normalizarReferencia(op.referencia.referencia)}`) : null;
      if (refReferencia) {
        const s = await tx.get(refReferencia);
        if (s.exists()) throw new ErrorAccion(`Ese número de referencia ya existe (folio ${String(s.data().folio ?? s.data().documento ?? '?')}).`);
      }

      const refSaldo = op.usarSaldo ? doc(db, COL_SALDOS, op.usarSaldo.personaId) : null;
      const saldoActual = refSaldo ? Number((await tx.get(refSaldo)).data()?.saldo ?? 0) || 0 : 0;
      if (op.usarSaldo && op.usarSaldo.monto > saldoActual + 0.001) {
        throw new ErrorAccion(`Su saldo a favor es de $${saldoActual}: no alcanza para $${op.usarSaldo.monto}.`);
      }

      // 2) Regla de negocio sobre la versión actual.
      const r = op.accion(actual, u => Number(creditos[u] || 0));
      if (!r.ok) throw new ErrorAccion(r.error);
      const { ventana: nueva, efectos } = r;

      // 3) Existencias: descontar (apartar) y restaurar (cancelar).
      const cambios = new Map<string, Record<string, unknown>[]>();
      const variantesDe = (id: string) => cambios.get(id) ?? productos.get(id)?.variantes ?? null;
      // Una por pieza: dos de la misma variante descuentan 2 (y deben alcanzar las 2).
      for (const d of aDescontar) {
        const vs = variantesDe(d.productoId);
        const nombre = productos.get(d.productoId)?.nombre;
        if (!vs) throw new ErrorAccion('Ese producto ya no existe en el catálogo.');
        const v = vs.find(x => x.id === d.varianteId);
        if (!v) throw new ErrorAccion('Esa variante ya no existe en el catálogo.');
        if (!(Number(v.stock) > 0)) {
          throw new ErrorAccion(op.sinExistencia ?? (aDescontar.length > 1 && nombre
            ? `Ya no alcanza la existencia de ${nombre} (alguien más la apartó o vendió, o pusiste más piezas de las que hay). No se guardó nada.`
            : 'Ya no hay existencia de esa variante (alguien más la apartó o vendió).'));
        }
        cambios.set(d.productoId, cambiarExistencia(vs, d.varianteId, -1));
      }
      for (const p of efectos.restaurarStock ?? []) {
        const vs = variantesDe(p.productoId);
        if (!vs) continue; // producto eliminado: no hay a dónde regresarla (igual que la página)
        cambios.set(p.productoId, cambiarExistencia(vs, p.varianteId, +1));
      }

      // 4) Escrituras.
      const ahora = new Date();
      if (op.usarSaldo && refSaldo) {
        const monto = Math.round(op.usarSaldo.monto * 100) / 100;
        // Ya se atendió lo que pidió desde la página.
        (nueva as Ventana & { solicitudSaldo?: unknown }).solicitudSaldo = null;
        const idMov = `apartado__${nueva.id}__${ahora.getTime()}`;
        const quedan = Math.max(0, Math.round((saldoActual - monto) * 100) / 100);
        const esDeposito = actual?.estado === 'pendiente_deposito';
        if (esDeposito) (nueva as Ventana & { depositoConSaldo?: number }).depositoConSaldo = monto;
        tx.set(refSaldo, { personaId: op.usarSaldo.personaId, personaNombre: op.usarSaldo.nombre, saldo: quedan, actualizadoEn: ahora.toISOString(), ultimoMovimiento: idMov }, { merge: true });
        tx.set(doc(db, COL_SALDO_MOVIMIENTOS, idMov), {
          personaId: op.usarSaldo.personaId, tipo: 'uso', monto, referencia: nueva.id, nota: esDeposito ? 'Depósito de tu pedido' : 'Pago de tu pedido', fecha: ahora.toISOString(), por: perfil.nombre
        });
        // A ella se le dice que se pagó con su saldo y cuánto le queda.
        efectos.avisos = (efectos.avisos ?? []).map(a => (a.paraId === op.usarSaldo!.personaId
          ? { ...a, texto: `${a.texto} Se pagó con tu saldo a favor ($${monto}); te quedan $${quedan}.` }
          : a));
      }
      tx.set(doc(db, COL_VENTANAS, nueva.id), nueva);
      // Lo que se liquida en BRILLO cuenta como compra al momento (lo de la
      // página espera a que Encargado o Administración lo confirme).
      piezasRecienLiquidadas(actual, nueva).forEach(p =>
        tx.set(doc(db, COL_COMPRAS, idCompraPieza(nueva.id, p.pieza.id)), docPieza(p, 'confirmada', 'brillo', { nombre: perfil.nombre, rol: perfil.rol }, ahora))
      );
      if (efectos.credito) {
        const { usuarioId, monto } = efectos.credito;
        tx.set(refCreditos, { [usuarioId]: monto > 0 ? monto : deleteField() }, { merge: true });
      }
      cambios.forEach((variantes, id) => {
        const p = productos.get(id)!;
        const cambio = { variantes, disponible: variantes.some(v => (Number(v.stock) || 0) > 0) };
        tx.update(p.ref, cambio);
        escribirEnResumen(tx, db, partesResumen, id, { ...p.datos, ...cambio });
      });
      // Historial de Stock.
      aDescontar.forEach((d, i) => {
        const p = productos.get(d.productoId)!;
        anotarMovimiento(tx, db, { productoId: d.productoId, varianteId: d.varianteId, producto: { nombre: p.nombre, codigo: p.codigo, variantes: p.variantes }, tipo: 'apartado', cantidad: -1, referencia: nueva.id, nota: nueva.usuarioNombre, por: perfil.nombre }, i ? new Date(ahora.getTime() + i) : ahora);
      });
      for (const r of efectos.restaurarStock ?? []) {
        const p = productos.get(r.productoId);
        if (p) anotarMovimiento(tx, db, { ...r, producto: { nombre: p.nombre, codigo: p.codigo, variantes: p.variantes }, tipo: 'cancelacion_apartado', cantidad: 1, referencia: nueva.id, nota: nueva.usuarioNombre, por: perfil.nombre }, ahora);
      }
      if (efectos.pagadas?.length) {
        const pagado = pagadoDesdeApartado(nueva, efectos.pagadas, { nombre: perfil.nombre, rol: perfil.rol }, ahora);
        tx.set(doc(db, COL_PEDIDOS_PAGADOS, pagado.id), pagado);
      }
      const registro = nuevoRegistroActividad(perfil, 'apartados', efectos.actividad.accion, conOrigen(efectos.actividad.descripcion, equipo), equipo, ahora);
      tx.set(doc(db, 'auditoria', registro.id), registro);
      (efectos.avisos ?? []).forEach((a, i) => {
        const n = nuevoAviso(a, ahora, i);
        tx.set(doc(db, 'notificaciones', n.id), n);
      });
      if (refReferencia && op.referencia) {
        tx.set(refReferencia, { ...op.referencia, documento: `${COL_VENTANAS}/${nueva.id}`, folio: nueva.id, fecha: serverTimestamp() });
      }
      return nueva;
    });
    const v = ventana as Ventana;
    if (v.apartados.some(x => x.estado === 'liquidada')) avisarCompra(v.usuarioId);
    return { ok: true, ventana };
  } catch (e) {
    if (e instanceof ErrorAccion) return { ok: false, error: e.message };
    if (e instanceof FirebaseError && e.code === 'permission-denied') {
      return { ok: false, error: 'Firebase rechazó el guardado. Tu cuenta no tiene permiso para esta acción.' };
    }
    if (e instanceof FirebaseError && (e.code === 'unavailable' || e.code === 'failed-precondition')) {
      return { ok: false, error: 'Sin conexión a internet. Para guardar apartados se necesita conexión.' };
    }
    return { ok: false, error: 'No se pudo guardar. No se cambió nada; inténtalo de nuevo.' };
  }
}

/**
 * Guarda una ventana sin Actividad ni otros efectos (marcar como revisado
 * el cambio de la clienta, o las banderas de avisos de vencimiento).
 */
export async function guardarSinActividad(
  db: Firestore,
  ventanaId: string,
  cambiar: (actual: Ventana) => { ventana: Ventana; avisos?: Aviso[] } | null
): Promise<void> {
  // Mantenimiento automático (avisos de vencimiento, "revisado"): no lo hace
  // nadie, así que con la cuenta compartida de Staff no pide identificarse.
  await sistema.runTransaction(db, async tx => {
    const ref = doc(db, COL_VENTANAS, ventanaId);
    const s = await tx.get(ref);
    if (!s.exists()) return;
    const r = cambiar(normalizarVentana(s.id, s.data()));
    if (!r) return;
    tx.set(ref, r.ventana);
    const ahora = new Date();
    (r.avisos ?? []).forEach((a, i) => {
      const n = nuevoAviso(a, ahora, i);
      tx.set(doc(db, 'notificaciones', n.id), n);
    });
  });
}
