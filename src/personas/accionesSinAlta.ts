// Cuentas de "Mayoreo sin alta" (solo Administración): leer sus ventas, crear
// la cuenta (el mismo alta que Cuentas y seguridad, que ya la pone en el
// árbol directamente debajo de su líder) y ligar sus ventas a la cuenta.
// Lo puro está en personas/sinAlta.ts.
import { useEffect, useState } from 'react';
import { collection, doc, onSnapshot, query, runTransaction, setDoc, where, type Firestore } from '../datos/firestore';
import { COLECCION_VENTAS, type VentaRegistrada } from '../venta/registrarVenta';
import { COL_TICKETS_PERSONA, idIndicePersona, resumenTicket, type ResumenTicket } from '../venta/historial';
import { COL_COMPRAS, idCompraVenta } from '../compras/modelo';
import { sincronizarPuntos } from '../compras/sincronizar';
import { cuentaConBrillo } from '../compras/puntos';
import { crearCuentaEL } from '../cuentas/acciones';
import type { CrearAcceso } from '../sesion/crearAcceso';
import type { PerfilUsuario } from '../sesion/perfil';
import type { PersonaAdmin } from './modelo';
import { conOrigen, nuevoRegistroActividad } from '../pagina/actividad';
import { esSinAltaSinLigar, telefonoComparable, ventaLigada, type CuentaDestino } from './sinAlta';

/** Todas las ventas "Mayoreo sin alta" que todavía no están ligadas a una cuenta. */
export function useVentasSinAlta(db: Firestore, activo: boolean): VentaRegistrada[] | 'error' | null {
  const [v, setV] = useState<VentaRegistrada[] | 'error' | null>(null);
  useEffect(() => {
    if (!activo) return;
    return onSnapshot(
      query(collection(db, COLECCION_VENTAS), where('cliente.sinAlta.telefono', '>=', '')),
      s => setV(s.docs.map(d => d.data() as VentaRegistrada).filter(esSinAltaSinLigar)),
      () => setV('error')
    );
  }, [db, activo]);
  return v;
}

export interface ResultadoLigar { ligadas: string[]; sinCambios: string[]; errores: string[]; meses: string[] }

/**
 * Liga las ventas (por folio) a la cuenta, una transacción por venta: pone
 * personaId y tipo (conserva sinAlta), escribe su compra del Plan MW con la
 * fecha original (si cuenta) y la agrega a su historial de tickets. Si una
 * venta ya tiene personaId (o se canceló), no se toca. Al final deja un
 * registro en Actividad y actualiza los puntos de los meses que cambian.
 */
export async function ligarVentas(
  db: Firestore,
  folios: string[],
  cuenta: CuentaDestino,
  perfil: PerfilUsuario,
  equipo: string,
  detener: () => boolean = () => false
): Promise<ResultadoLigar> {
  const r: ResultadoLigar = { ligadas: [], sinCambios: [], errores: [], meses: [] };
  const ahora = new Date().toISOString();
  for (const folio of folios) {
    if (detener()) break;
    try {
      const hecho = await runTransaction(db, async tx => {
        const ref = doc(db, COLECCION_VENTAS, folio);
        const s = await tx.get(ref);
        if (!s.exists()) return null;
        const v = s.data() as VentaRegistrada;
        if (!esSinAltaSinLigar(v)) return null; // ya tiene cuenta, o se canceló: no se toca
        const refIndice = doc(db, COL_TICKETS_PERSONA, idIndicePersona(cuenta.id, v.fechaDia));
        const si = await tx.get(refIndice);
        const l = ventaLigada(v, cuenta, perfil, ahora);
        tx.update(ref, { cliente: l.cliente });
        if (l.compra) tx.set(doc(db, COL_COMPRAS, idCompraVenta(folio)), l.compra);
        const tickets = si.exists() ? ((si.data().tickets as ResumenTicket[]) ?? []) : [];
        if (!tickets.some(t => t.folio === folio)) tx.set(refIndice, { personaId: cuenta.id, mes: v.fechaDia.slice(0, 7), tickets: [...tickets, resumenTicket(v)] });
        return { mes: l.mes, cuenta: !!l.compra };
      });
      if (!hecho) r.sinCambios.push(folio);
      else {
        r.ligadas.push(folio);
        if (hecho.cuenta && !r.meses.includes(hecho.mes)) r.meses.push(hecho.mes);
      }
    } catch (e) {
      r.errores.push(`${folio}: ${(e as Error)?.message || 'no se pudo ligar'}`);
    }
  }
  if (r.ligadas.length) {
    try {
      const reg = nuevoRegistroActividad(perfil, 'cuentas', 'ligar_ventas_sin_alta',
        conOrigen(`${r.ligadas.length} venta${r.ligadas.length === 1 ? '' : 's'} de Mayoreo sin alta ligada${r.ligadas.length === 1 ? '' : 's'} a ${cuenta.nombre} (${cuenta.usuario || 'sin usuario'}): ${r.ligadas.join(', ')}. Cuentan para el Plan MW en su fecha original${r.meses.length ? ` (${r.meses.join(', ')})` : ''}.`, equipo), equipo);
      await setDoc(doc(db, 'auditoria', reg.id), reg);
    } catch {
      // Las ventas ya quedaron ligadas; el registro no es indispensable.
    }
    // Puntos del Plan MW de los meses que cambian (diciembre en adelante).
    for (const mk of r.meses.filter(cuentaConBrillo).sort()) {
      const s = await sincronizarPuntos(db, mk);
      if (!s.ok) r.errores.push(`Puntos de ${mk}: ${s.mensaje} Usa "Recalcular puntos" en Plan MW.`);
    }
  }
  return r;
}

export interface CuentaSinAltaCreada { nombre: string; telefono: string; usuario: string; password: string; lider: string; ligadas: number; arbol?: string }

/** Nombre y apellidos a partir del nombre completo del ticket. */
export function partirNombre(completo: string): { nombre: string; apellidos: string } {
  const partes = completo.trim().split(/\s+/);
  return { nombre: partes[0] || completo.trim(), apellidos: partes.slice(1).join(' ') };
}

/**
 * Crea la cuenta (Emprendedora, categoría normal, vive en SLP, sin correo:
 * el correo se pide la primera vez que entra al portal) con la líder elegida,
 * y liga sus ventas. Sin líder no se crea.
 */
export async function crearCuentaSinAlta(
  db: Firestore,
  crearAcceso: CrearAcceso,
  datos: { nombre: string; telefono: string; liderId: string; folios: string[] },
  personas: PersonaAdmin[],
  perfil: PerfilUsuario,
  equipo: string
): Promise<{ ok: true; cuenta: CuentaSinAltaCreada; ligar: ResultadoLigar } | { ok: false; error: string }> {
  if (!datos.liderId) return { ok: false, error: 'Elige a su líder: sin líder no se crea la cuenta.' };
  const lider = personas.find(p => p.id === datos.liderId);
  if (!lider || lider.tipo !== 'lider' || lider.estado === 'baja') return { ok: false, error: 'La líder elegida no es una cuenta activa de Líder.' };
  const tel = telefonoComparable(datos.telefono);
  const yaTiene = tel ? personas.find(p => p.estado !== 'baja' && telefonoComparable(p.telefono) === tel) : undefined;
  if (yaTiene) return { ok: false, error: `Ese teléfono ya es de ${[yaTiene.nombre, yaTiene.apellidos].filter(Boolean).join(' ')}: no se crea otra cuenta. Liga sus compras a esa cuenta.` };
  const { nombre, apellidos } = partirNombre(datos.nombre);
  const r = await crearCuentaEL(db, crearAcceso, { nombre, apellidos, telefono: datos.telefono, correo: '', tipo: 'emprendedora', categoria: 'normal', viveEnSLP: true, liderId: datos.liderId, password: '' }, personas, perfil, equipo);
  if (!r.ok) return r;
  if (!r.personaId) return { ok: false, error: 'Se creó la cuenta, pero no se pudo leer su id para ligar sus compras. Lígalas con "Ligar sus compras a esa cuenta".' };
  const ligar = await ligarVentas(db, datos.folios, { id: r.personaId, nombre: r.nombre, usuario: r.usuario, tipo: 'emprendedora' }, perfil, equipo);
  const liderNombre = [lider.nombre, lider.apellidos].filter(Boolean).join(' ');
  return { ok: true, cuenta: { nombre: r.nombre, telefono: datos.telefono, usuario: r.usuario, password: r.password, lider: liderNombre, ligadas: ligar.ligadas.length, ...(r.arbol ? { arbol: r.arbol } : {}) }, ligar };
}
