// Fecha en que un ticket cuenta para Plan MW (puntos, rango, comisiones,
// constancia, rifa), cambiada a mano por Administración para que cuente en
// otro periodo. La fecha real del ticket NO cambia: corte, reportes, ticket
// impreso e Historial siguen con la suya. Ver fechaCuentaDe en modelo.ts.
import { deleteField, doc, runTransaction, type Firestore } from '../datos/firestore';
import { buscarPersonaEnArbol, type Miembro } from '../arbol/modelo';
import { conOrigen, nuevoRegistroActividad } from '../pagina/actividad';
import type { PerfilUsuario } from '../sesion/perfil';
import { COLECCION_VENTAS, type VentaRegistrada } from '../venta/registrarVenta';
import { COL_COMPRAS, idCompraVenta, type CompraVenta, type FechaCuentaManual } from './modelo';
import { cuentaConBrillo, diaTienda, quincenaDe } from './puntos';

export const MAX_MOTIVO_FECHA = 200;
/** Niveles de líderes arriba que cobran comisión por una persona. */
const NIVELES = 5;

const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

/** "diciembre 2026" */
export function nombreMes(mk: string): string {
  const [a, m] = mk.split('-').map(Number);
  return `${MESES[m - 1] ?? mk} ${a}`;
}

/** Mediodía (San Luis Potosí, UTC−6) del día AAAA-MM-DD, en ISO. */
export const mediodiaTienda = (dia: string) => `${dia}T18:00:00.000Z`;

/** "periodo 1 de diciembre 2026" */
export function textoPeriodo(iso: string): string {
  const q = quincenaDe(iso);
  return q ? `periodo ${q.periodo} de ${nombreMes(q.mk)}` : '';
}

/** "Pasará del periodo 1 de diciembre 2026 al periodo 2 de diciembre 2026." (o "Se queda en …") */
export function textoMovimiento(antes: string, despues: string): string {
  const a = textoPeriodo(antes);
  const d = textoPeriodo(despues);
  return a === d ? `Se queda en el ${a}.` : `Pasará del ${a} al ${d}.`;
}

/** Meses (sin repetir) de las dos fechas. */
export const mesesDe = (...fechas: string[]) => [...new Set(fechas.map(f => quincenaDe(f)?.mk).filter((x): x is string => !!x))];

/** La persona en el árbol y su línea de líderes hacia arriba (los que cobran comisión por ella). */
export function lineaQueCobra(miembros: Miembro[], persona: { id?: string; usuario?: string; nombre?: string }): Miembro[] {
  const yo = buscarPersonaEnArbol(miembros, persona)?.miembro;
  if (!yo) return [];
  const porId = new Map(miembros.map(m => [m.id, m]));
  const out = [yo];
  let actual = yo;
  for (let i = 0; i < NIVELES && actual.leaderId; i++) {
    const lider = porId.get(actual.leaderId);
    if (!lider || out.includes(lider)) break;
    out.push(lider);
    actual = lider;
  }
  return out;
}

/** Por mes, a quién de esa línea ya se le marcó la comisión como pagada. */
export function pagadosEnMeses(miembros: Miembro[], persona: { id?: string; usuario?: string; nombre?: string }, meses: string[]): { mk: string; nombres: string[] }[] {
  const linea = lineaQueCobra(miembros, persona);
  return meses
    .map(mk => ({ mk, nombres: linea.filter(m => m.commissionPaid?.[mk]).map(m => m.fullName) }))
    .filter(x => x.nombres.length);
}

export const textoAvisoPagado = (p: { mk: string; nombres: string[] }) =>
  `⚠️ El periodo de ${nombreMes(p.mk)} ya está marcado como pagado para ${p.nombres.join(', ')}. La comisión cambiará y habrá diferencia con lo que ya se pagó.`;

export const textoMesSinRecalculo = (mk: string) =>
  `Ese mes no se recalcula solo; se guardará la fecha pero los puntos de ${nombreMes(mk)} no cambian.`;

export interface CambioFechaPlan {
  /** Día elegido (AAAA-MM-DD); null = quitar la fecha manual y volver a la del ticket. */
  dia: string | null;
  motivo: string;
  /** Texto de periodos pagados que vio Administración (va a la bitácora). */
  pagados?: string;
}

export interface ResultadoFechaPlan {
  error: string | null;
  /** Avisos que no detienen (el recálculo de puntos falló, etc.). */
  avisos: string[];
  fechaAntes?: string;
  fechaDespues?: string;
}

type Recalcular = (db: Firestore, mk: string, o: { personaId: string }) => Promise<{ ok: boolean; mensaje: string }>;

class ErrorFecha extends Error {}

/**
 * Cambia (o quita) la fecha en que el ticket cuenta para Plan MW. Solo
 * Administración. Guarda en transacción la compra y la bitácora; después
 * recalcula los puntos de la persona en el mes de origen y el de destino
 * (si son desde diciembre 2026).
 */
export async function cambiarFechaPlanMW(db: Firestore, folio: string, c: CambioFechaPlan, perfil: PerfilUsuario, equipo: string, recalcular?: Recalcular): Promise<ResultadoFechaPlan> {
  if (perfil.rol !== 'admin') return { error: 'Solo Administración cambia la fecha para Plan MW.', avisos: [] };
  const motivo = c.motivo.trim();
  if (!motivo) return { error: 'Escribe el motivo del cambio.', avisos: [] };
  if (motivo.length > MAX_MOTIVO_FECHA) return { error: `El motivo puede tener hasta ${MAX_MOTIVO_FECHA} letras.`, avisos: [] };
  if (c.dia !== null && !/^\d{4}-\d{2}-\d{2}$/.test(c.dia)) return { error: 'Elige la fecha.', avisos: [] };
  let r: { personaId: string; antes: string; despues: string } | null = null;
  try {
    r = await runTransaction(db, async tx => {
      const ref = doc(db, COL_COMPRAS, idCompraVenta(folio));
      const s = await tx.get(ref);
      const compra = s.exists() ? (s.data() as CompraVenta) : null;
      if (!compra || compra.tipo !== 'venta' || compra.estado !== 'confirmada') throw new ErrorFecha('Este ticket no tiene una compra de emprendedora o líder que cuente para Plan MW.');
      const vs = await tx.get(doc(db, COLECCION_VENTAS, folio));
      const venta = vs.exists() ? (vs.data() as VentaRegistrada) : null;
      if (!venta || venta.estado !== 'completada') throw new ErrorFecha('El ticket está cancelado o ya no existe.');
      const antes = compra.fechaCuenta;
      const en = new Date();
      let despues: string;
      if (c.dia === null) {
        if (!compra.fechaCuentaManual) throw new ErrorFecha('Este ticket ya cuenta en su fecha original.');
        despues = venta.fechaLocal;
        tx.update(ref, { fechaCuenta: despues, fechaCuentaManual: deleteField() });
      } else {
        despues = mediodiaTienda(c.dia);
        if (diaTienda(despues) === diaTienda(antes)) throw new ErrorFecha('Ese ticket ya cuenta en ese día.');
        const manual: FechaCuentaManual = { fecha: despues, motivo, por: perfil.nombre, porRol: perfil.rol, en: en.toISOString(), fechaAntes: antes };
        tx.update(ref, { fechaCuenta: despues, fechaCuentaManual: manual });
      }
      const que = c.dia === null ? 'quitó la fecha manual para Plan MW' : 'cambió la fecha para Plan MW';
      const desc = `Ticket ${folio} de ${compra.personaNombre}: ${que} del ${diaTienda(antes)} (${textoPeriodo(antes)}) al ${diaTienda(despues)} (${textoPeriodo(despues)}). Motivo: ${motivo}.`
        + (c.pagados ? ` Había periodo pagado: ${c.pagados}` : ' Sin periodo pagado.');
      const reg = nuevoRegistroActividad(perfil, 'caja', 'fecha_plan_mw_ticket', conOrigen(desc, equipo), equipo, en);
      tx.set(doc(db, 'auditoria', reg.id), reg);
      return { personaId: compra.personaId, antes, despues };
    });
  } catch (e) {
    if (e instanceof ErrorFecha) return { error: e.message, avisos: [] };
    return { error: 'No se pudo guardar. No se cambió nada; revisa la conexión.', avisos: [] };
  }
  const avisos: string[] = [];
  const rec = recalcular ?? (await import('./sincronizar')).sincronizarPuntos;
  for (const mk of mesesDe(r.antes, r.despues)) {
    if (!cuentaConBrillo(mk)) continue;
    const res = await rec(db, mk, { personaId: r.personaId }).catch(() => ({ ok: false, mensaje: '' }));
    if (!res.ok) avisos.push(`La fecha se guardó, pero no se pudieron recalcular los puntos de ${nombreMes(mk)}${res.mensaje ? `: ${res.mensaje}` : ''}. Usa Plan MW → "Recalcular puntos".`);
  }
  return { error: null, avisos, fechaAntes: r.antes, fechaDespues: r.despues };
}
