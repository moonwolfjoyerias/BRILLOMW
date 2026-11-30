// Borrar la cuenta de una emprendedora o líder (solo Administración).
//
// - Si tiene OTRA cuenta (p. ej. perdió su contraseña y se le creó una
//   nueva), primero se pasa todo a esa cuenta: compras (Plan MW), tickets,
//   saldo a favor y sus movimientos, plan de constancia, apartados, pedidos,
//   ventas, cambios físicos, su equipo y su lugar en el árbol de mi-equipo.
// - Si no, su equipo pasa a la líder que se elija.
// - Después ya no puede entrar a la página (se borra su perfil de acceso
//   users/{uid}) y la persona queda dada de baja: sus ventas, tickets y
//   comisiones pasadas se conservan para cortes y reportes.
import { collection, deleteDoc, doc, getDoc, getDocs, query, runTransaction, serverTimestamp, setDoc, where, writeBatch, type Firestore } from '../datos/firestore';
import type { PerfilUsuario } from '../sesion/perfil';
import { nuevoRegistroActividad, conOrigen } from '../pagina/actividad';
import { COL_COMPRAS } from '../compras/modelo';
import { COL_TICKETS_PERSONA } from '../venta/historial';
import { COL_CAMBIOS, COL_SALDOS, COL_SALDO_MOVIMIENTOS } from '../venta/cambios';
import { COL_PLAN } from '../constancia/acciones';
import { COL_VENTANAS } from '../apartados/acciones';
import { COL_PEDIDOS_PAGADOS } from '../pedidos/pagados';
import { COLECCION_VENTAS } from '../venta/registrarVenta';
import { COL_ARBOL, DOC_ARBOL } from '../arbol/acciones';
import { leerMiembros } from '../arbol/modelo';
import { nombreCompletoPersona, type PersonaAdmin } from './modelo';

export interface OpcionesBorrar {
  /** Cuenta a la que se pasan sus datos (o null si no tiene otra). */
  fusionarCon: PersonaAdmin | null;
  /** Sin fusión: líder a la que pasa su equipo (null = sin líder asignada). */
  liderEquipo: string | null;
}

export interface ResultadoBorrar { ok: boolean; mensaje: string }

const r2 = (n: number) => Math.round(n * 100) / 100;

/** Escribe en lotes de 400 (Firestore permite 500 por lote). */
async function enLotes(db: Firestore, ops: ((b: ReturnType<typeof writeBatch>) => void)[]) {
  for (let i = 0; i < ops.length; i += 400) {
    const b = writeBatch(db);
    ops.slice(i, i + 400).forEach(f => f(b));
    await b.commit();
  }
}

export async function borrarCuenta(
  db: Firestore, dbEquipo: Firestore, p: PersonaAdmin, todas: PersonaAdmin[], opciones: OpcionesBorrar, perfil: PerfilUsuario, equipo: string
): Promise<ResultadoBorrar> {
  if (perfil.rol !== 'admin') return { ok: false, mensaje: 'Solo Administración puede borrar cuentas.' };
  const destino = opciones.fusionarCon;
  if (destino && destino.id === p.id) return { ok: false, mensaje: 'Elige una cuenta distinta para pasar los datos.' };
  const nombre = nombreCompletoPersona(p);
  const ahora = new Date().toISOString();
  const pasos: string[] = [];
  try {
    const ops: ((b: ReturnType<typeof writeBatch>) => void)[] = [];
    if (destino) {
      const nuevoId = destino.id;
      const nuevoNombre = nombreCompletoPersona(destino);
      const mover = async (col: string, campo: string, extra: Record<string, unknown> = {}) => {
        const docs = (await getDocs(query(collection(db, col), where(campo, '==', p.id)))).docs;
        docs.forEach(d => ops.push(b => b.update(d.ref, { [campo]: nuevoId, ...extra })));
        return docs.length;
      };
      const n1 = await mover(COL_COMPRAS, 'personaId', { personaNombre: nuevoNombre });
      const n2 = await mover(COL_SALDO_MOVIMIENTOS, 'personaId');
      const n3 = await mover(COL_VENTANAS, 'usuarioId', { usuarioNombre: nuevoNombre });
      const n4 = await mover(COL_PEDIDOS_PAGADOS, 'personaId', { personaNombre: nuevoNombre });
      const n5 = await mover(COLECCION_VENTAS, 'cliente.personaId', { 'cliente.nombre': nuevoNombre, 'cliente.membresia': destino.usuario || null });
      const n6 = await mover(COL_CAMBIOS, 'personaId');
      pasos.push(`${n1} compras`, `${n5} ventas`, `${n3} apartados`, `${n4} pedidos`);
      void n2; void n6;
      // Índice de tickets por mes: se juntan con los de la cuenta nueva.
      const idx = (await getDocs(query(collection(db, COL_TICKETS_PERSONA), where('personaId', '==', p.id)))).docs;
      for (const d of idx) {
        const mes = String(d.data().mes ?? d.id.split('__')[1] ?? '');
        const refNuevo = doc(db, COL_TICKETS_PERSONA, `${nuevoId}__${mes}`);
        const s = await getDoc(refNuevo);
        const previos = s.exists() ? ((s.data().tickets as unknown[]) ?? []) : [];
        const tickets = [...previos, ...(((d.data().tickets as unknown[]) ?? []))];
        ops.push(b => b.set(refNuevo, { personaId: nuevoId, mes, tickets }));
        ops.push(b => b.delete(d.ref));
      }
      // Saldo a favor: se suma.
      const sv = await getDoc(doc(db, COL_SALDOS, p.id));
      const saldoViejo = Number(sv.exists() ? sv.data().saldo : 0) || 0;
      if (saldoViejo) {
        const sn = await getDoc(doc(db, COL_SALDOS, nuevoId));
        const saldoNuevo = Number(sn.exists() ? sn.data().saldo : 0) || 0;
        ops.push(b => b.set(doc(db, COL_SALDOS, nuevoId), { personaId: nuevoId, personaNombre: nuevoNombre, saldo: r2(saldoNuevo + saldoViejo), actualizadoEn: ahora }, { merge: true }));
        ops.push(b => b.set(doc(db, COL_SALDOS, p.id), { saldo: 0, actualizadoEn: ahora, fusionadoCon: nuevoId }, { merge: true }));
        pasos.push(`saldo $${saldoViejo.toFixed(2)}`);
      }
      // Plan de constancia: si la nueva no tiene, se le pasa el de la anterior.
      const pv = await getDoc(doc(db, COL_PLAN, p.id));
      if (pv.exists()) {
        const pn = await getDoc(doc(db, COL_PLAN, nuevoId));
        if (!pn.exists()) { ops.push(b => b.set(doc(db, COL_PLAN, nuevoId), { ...pv.data(), personaNombre: nuevoNombre })); pasos.push('plan de constancia'); }
      }
      // Su equipo pasa a la cuenta nueva (que queda como líder si la anterior lo era).
      todas.filter(x => x.liderId === p.id && x.id !== nuevoId).forEach(x => ops.push(b => b.update(doc(db, 'personas', x.id), { liderId: nuevoId })));
      todas.filter(x => x.invitadaPor === p.id && x.id !== nuevoId).forEach(x => ops.push(b => b.update(doc(db, 'personas', x.id), { invitadaPor: nuevoId })));
      const viejoRaw = (p.crudo ?? {}) as Record<string, unknown>;
      const nuevoRaw = (destino.crudo ?? {}) as Record<string, unknown>;
      const aronium = [...new Set([...((nuevoRaw.aroniumClienteIds as string[]) ?? []), ...((viejoRaw.aroniumClienteIds as string[]) ?? [])])];
      ops.push(b => b.update(doc(db, 'personas', nuevoId), {
        ...(aronium.length ? { aroniumClienteIds: aronium } : {}),
        ...(p.tipo === 'lider' ? { tipo: 'lider' } : {}),
        ...(!destino.liderId && p.liderId && p.liderId !== nuevoId ? { liderId: p.liderId } : {}),
        cuentasFusionadas: [...(((nuevoRaw.cuentasFusionadas as string[]) ?? [])), p.id]
      }));
    } else {
      todas.filter(x => x.liderId === p.id).forEach(x => ops.push(b => b.update(doc(db, 'personas', x.id), { liderId: opciones.liderEquipo })));
    }
    // La cuenta se da de baja y pierde el acceso.
    ops.push(b => b.update(doc(db, 'personas', p.id), {
      estado: 'baja', firebaseUid: null,
      cuentaBorrada: { en: ahora, por: perfil.nombre, ...(destino ? { fusionadaCon: destino.id } : {}) }
    }));
    await enLotes(db, ops);
    // Perfil(es) de acceso: por su uid y, por si acaso, cualquiera ligado a esta persona.
    const uids = new Set<string>(p.firebaseUid ? [p.firebaseUid] : []);
    (await getDocs(query(collection(db, 'users'), where('personaId', '==', p.id)))).docs.forEach(d => uids.add(d.id));
    for (const u of uids) await deleteDoc(doc(db, 'users', u));

    // Árbol de mi-equipo: su lugar pasa a la cuenta nueva.
    if (destino) {
      await runTransaction(dbEquipo, async tx => {
        const ref = doc(dbEquipo, COL_ARBOL, DOC_ARBOL);
        const s = await tx.get(ref);
        if (!s.exists()) return;
        const lista = leerMiembros(s.data().value);
        const suyo = lista.find(m => m.portalPersonaId === p.id);
        const yaTiene = lista.some(m => m.portalPersonaId === destino.id);
        if (!suyo || yaTiene) return;
        suyo.portalPersonaId = destino.id;
        tx.set(ref, { value: JSON.stringify(lista), updatedAt: serverTimestamp() });
      }).catch(() => pasos.push('(el árbol no se pudo actualizar: vincúlala en Plan MW)'));
    }
    const texto = destino
      ? `Cuenta de ${nombre} borrada; sus datos pasaron a ${nombreCompletoPersona(destino)} (${pasos.join(', ')}).`
      : `Cuenta de ${nombre} borrada (dada de baja, sin acceso).`;
    const reg = nuevoRegistroActividad(perfil, 'emprendedoras', 'borrar_cuenta', conOrigen(texto, equipo), equipo, new Date());
    await setDoc(doc(db, 'auditoria', reg.id), reg);
    return { ok: true, mensaje: texto };
  } catch (e) {
    const m = (e as Error)?.message ?? '';
    return { ok: false, mensaje: /permission/i.test(m) ? 'Tu cuenta no tiene permiso para borrar cuentas.' : `No se pudo completar (${m.slice(0, 80)}). Lo que ya se pasó queda pasado; vuelve a intentarlo.` };
  }
}
