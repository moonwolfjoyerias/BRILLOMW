// Cuentas de "Mayoreo sin alta": cálculos puros (sin Firebase), para probarlos.
//
// En Caja, "Mayoreo sin alta" vende a mayoreo a alguien sin cuenta: el ticket
// guarda cliente = clienteSinAlta(nombre, telefono), sin personaId. Aquí:
//  - agruparSinAlta: las ventas por persona (mismo teléfono = misma persona,
//    igual que relacionSinAlta de documentos/reportes.ts), con su cuenta si
//    ese teléfono ya tiene una, y lo que hay que revisar a mano.
//  - ventaLigada: cómo queda cada venta al ligarla a una cuenta y su compra
//    del Plan MW (mismo formato que editarVenta), con su FECHA ORIGINAL.
//    Antes de INICIO_PUNTOS_BRILLO (noviembre) se liga pero no cuenta: esos
//    meses salen del Excel de antes de BRILLO.
//  - simularPlan: rango y comisión antes y después, de ella y de su línea
//    hacia arriba, con la calculadora oficial (arbol/modelo.ts).
import type { VentaRegistrada } from '../venta/registrarVenta';
import type { ClienteVenta } from '../venta/carrito';
import { compraDeVenta, type CompraVenta } from '../compras/modelo';
import { INICIO_PUNTOS_BRILLO, montoQueCuenta, quincenaDe } from '../compras/puntos';
import { agregarCuentaAlArbol, comisionesDelMes, mesSiguiente, ponerPuntos, puntosDelMes, rangoDelMes, type Miembro } from '../arbol/modelo';

const r2 = (n: number) => Math.round(n * 100) / 100;
/** Teléfono para comparar: solo dígitos, los últimos 10 (sin +52 ni espacios). */
export const telefonoComparable = (t: string | null | undefined) => {
  const d = String(t ?? '').replace(/\D/g, '');
  return d.length > 10 ? d.slice(-10) : d;
};
const nombreComparable = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

/** ¿Es una venta "Mayoreo sin alta" que todavía no está ligada a nadie? */
export const esSinAltaSinLigar = (v: Pick<VentaRegistrada, 'estado' | 'cliente'>) =>
  v.estado === 'completada' && !!v.cliente.sinAlta && !v.cliente.personaId;

export interface PersonaConCuenta { id: string; nombre: string; usuario: string; telefono: string; tipo: 'emprendedora' | 'lider'; estado: string }

export interface GrupoSinAlta {
  /** Teléfono (solo dígitos) o, sin teléfono, el nombre. */
  clave: string;
  nombre: string;
  telefono: string;
  nombres: string[];
  ventas: VentaRegistrada[];
  compras: number;
  piezas: number;
  total: number;
  ultima: string;
  folios: string[];
  /** Ese teléfono ya es de una cuenta: no se crea otra (se pueden ligar sus compras a esa). */
  cuenta: PersonaConCuenta | null;
  /** Por qué hay que revisarla a mano (no se incluye por defecto). */
  revisar: string | null;
}

/** Ventas "Mayoreo sin alta" sin ligar, por persona (mismo teléfono = misma persona). */
export function agruparSinAlta(ventas: VentaRegistrada[], personas: PersonaConCuenta[]): GrupoSinAlta[] {
  const porTelefono = new Map<string, PersonaConCuenta>();
  for (const p of personas) {
    const t = telefonoComparable(p.telefono);
    if (t && p.estado !== 'baja' && !porTelefono.has(t)) porTelefono.set(t, p);
  }
  const m = new Map<string, GrupoSinAlta>();
  for (const v of ventas) {
    if (!esSinAltaSinLigar(v)) continue;
    const tel = telefonoComparable(v.cliente.sinAlta!.telefono);
    const clave = tel || `nombre:${nombreComparable(v.cliente.nombre)}`;
    const g = m.get(clave) ?? { clave, nombre: v.cliente.nombre.trim(), telefono: tel, nombres: [], ventas: [], compras: 0, piezas: 0, total: 0, ultima: '', folios: [], cuenta: tel ? porTelefono.get(tel) ?? null : null, revisar: null };
    g.ventas.push(v);
    g.compras++;
    g.piezas += Number(v.totales.piezas) || 0;
    g.total = r2(g.total + v.totales.total);
    g.folios.push(v.folio);
    if (!g.nombres.some(x => nombreComparable(x) === nombreComparable(v.cliente.nombre))) g.nombres.push(v.cliente.nombre.trim());
    if (v.fechaDia >= g.ultima) { g.ultima = v.fechaDia; g.nombre = v.cliente.nombre.trim(); }
    m.set(clave, g);
  }
  for (const g of m.values()) {
    g.ventas.sort((a, b) => a.fechaLocal.localeCompare(b.fechaLocal));
    if (!g.telefono) g.revisar = 'Sin teléfono: no se puede saber si es la misma persona.';
    else if (g.nombres.length > 1) g.revisar = `El mismo teléfono tiene nombres distintos: ${g.nombres.join(', ')}.`;
    else if (!g.cuenta && g.telefono.length !== 10) g.revisar = 'El teléfono no tiene 10 dígitos.';
  }
  return [...m.values()].sort((a, b) => b.ultima.localeCompare(a.ultima) || b.total - a.total);
}

// ------------------------------------------------------------ ligar una venta

export interface CuentaDestino { id: string; nombre: string; usuario: string; tipo: 'emprendedora' | 'lider' }

/**
 * La venta ligada a la cuenta: personaId, tipo y membresía; `sinAlta` se
 * conserva como registro histórico. Su compra del Plan MW es la misma que
 * escribe editarVenta, con fechaCuenta = la fecha ORIGINAL de la venta.
 * `compra` es null si no cuenta (antes de diciembre, o nada cuenta por la
 * forma de pago, garantía, grabado, envío o "no comisionable").
 */
export function ventaLigada(v: VentaRegistrada, cuenta: CuentaDestino, quien: { nombre: string; rol: string }, ahoraIso: string): { cliente: ClienteVenta; compra: CompraVenta | null; mes: string; cuentaEnPlan: boolean } {
  const cliente: ClienteVenta = { ...v.cliente, tipo: cuenta.tipo, personaId: cuenta.id, membresia: cuenta.usuario || v.cliente.membresia || null };
  const mes = quincenaDe(v.fechaLocal)?.mk ?? v.fechaDia.slice(0, 7);
  const cuentaEnPlan = mes >= INICIO_PUNTOS_BRILLO;
  const c = cuentaEnPlan ? compraDeVenta({ ...v, cliente }) : null;
  const compra: CompraVenta | null = c
    ? { tipo: 'venta', folio: v.folio, personaId: cuenta.id, personaNombre: cuenta.nombre, ...c, estado: 'confirmada', fechaCuenta: v.fechaLocal, origen: 'brillo', por: quien.nombre, porRol: quien.rol, en: ahoraIso } as CompraVenta
    : null;
  return { cliente, compra, mes, cuentaEnPlan };
}

export interface MesLigado { mk: string; compras: number; total: number; cuenta: number; cuentaEnPlan: boolean; p1: number; p2: number }

/** Lo que se liga por mes: tickets, total y lo que cuenta para el Plan MW (por quincena). */
export function resumenPorMes(ventas: VentaRegistrada[], cuenta: CuentaDestino, quien: { nombre: string; rol: string }, ahoraIso: string): MesLigado[] {
  const m = new Map<string, MesLigado>();
  for (const v of ventas) {
    if (!esSinAltaSinLigar(v)) continue;
    const l = ventaLigada(v, cuenta, quien, ahoraIso);
    const f = m.get(l.mes) ?? { mk: l.mes, compras: 0, total: 0, cuenta: 0, cuentaEnPlan: l.cuentaEnPlan, p1: 0, p2: 0 };
    f.compras++;
    f.total = r2(f.total + v.totales.total);
    if (l.compra) {
      const monto = montoQueCuenta(l.compra);
      f.cuenta = r2(f.cuenta + monto);
      if (quincenaDe(l.compra.fechaCuenta!)?.periodo === 1) f.p1 = r2(f.p1 + monto); else f.p2 = r2(f.p2 + monto);
    }
    m.set(l.mes, f);
  }
  return [...m.values()].sort((a, b) => a.mk.localeCompare(b.mk));
}

// ------------------------------------------------------------ simulación del Plan MW

export interface FilaPlan { miembroId: string; nombre: string; esElla: boolean; rangoAntes: string; rangoDespues: string; comisionAntes: number; comisionDespues: number; pagado: boolean }
export interface MesPlan { mk: string; personas: FilaPlan[] }

/** Dónde queda en el árbol: una persona que ya está, o una nueva debajo de una líder del árbol. */
export type DestinoArbol = { miembroId: string } | { liderMiembroId: string; personaId: string; nombre: string; usuario: string };

/**
 * Rango y comisión ANTES y DESPUÉS de sumar sus compras, de ella y de su línea
 * hacia arriba, en cada mes que cambia y el siguiente (la comisión de un mes
 * usa el rango del mes anterior). Solo se calcula: no se guarda nada.
 * `despues` es el árbol simulado, para encadenar a la siguiente persona.
 */
export function simularPlan(miembros: Miembro[], destino: DestinoArbol, meses: MesLigado[], hasta: string): { meses: MesPlan[]; despues: Miembro[] } {
  const antes = structuredClone(miembros);
  const despues = structuredClone(miembros);
  let ellaId: string;
  if ('miembroId' in destino) ellaId = destino.miembroId;
  else {
    const lider = despues.find(m => m.id === destino.liderMiembroId);
    if (!lider) return { meses: [], despues: miembros };
    const a = agregarCuentaAlArbol(despues, { id: destino.personaId, nombre: destino.nombre, usuario: destino.usuario, liderPersonaId: lider.portalPersonaId ?? null, fecha: new Date().toISOString() });
    // Igual que al crearla: nueva, directamente debajo de la líder elegida (agregarCuentaAlArbol).
    ellaId = a.miembro.id;
  }
  const ella = despues.find(m => m.id === ellaId);
  if (!ella) return { meses: [], despues: miembros };
  for (const f of meses) {
    if (!f.cuentaEnPlan || (!f.p1 && !f.p2)) continue;
    const actual = puntosDelMes(ella, f.mk);
    ponerPuntos(ella, f.mk, (actual?.p1 ?? 0) + f.p1, (actual?.p2 ?? 0) + f.p2);
  }
  // Ella y su línea hacia arriba.
  const linea: string[] = [];
  for (let x: Miembro | undefined = ella; x && !linea.includes(x.id); x = x.leaderId ? despues.find(m => m.id === x!.leaderId) : undefined) linea.push(x.id);
  const mks = new Set<string>();
  for (const f of meses) {
    if (!f.cuentaEnPlan || (!f.p1 && !f.p2)) continue;
    mks.add(f.mk);
    const sig = mesSiguiente(f.mk);
    if (sig <= hasta) mks.add(sig);
  }
  const rango = (l: Miembro[], id: string, mk: string) => (l.some(m => m.id === id) ? rangoDelMes(l, id, mk).rango.label : '—');
  const comision = (l: Miembro[], id: string, mk: string) => r2(comisionesDelMes(l, id, mk)?.total ?? 0);
  const resultado = [...mks].sort().map(mk => ({
    mk,
    personas: linea.map(id => {
      const m = despues.find(x => x.id === id)!;
      return {
        miembroId: id,
        nombre: m.fullName,
        esElla: id === ellaId,
        rangoAntes: rango(antes, id, mk),
        rangoDespues: rango(despues, id, mk),
        comisionAntes: comision(antes, id, mk),
        comisionDespues: comision(despues, id, mk),
        pagado: !!m.commissionPaid?.[mk]
      };
    })
  }));
  return { meses: resultado, despues };
}
