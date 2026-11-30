// Documento "Ventas" por quincena para subir al repositorio de mi-equipo,
// con el mismo formato que exportaba Aronium (AL-DIA):
//   nombre completo | APLAZO | EFECTIVO | TERMINAL | TRANSFERENCIA | puntos
// - Una fila por e/l: "NOMBRE COMPLETO (código)". El código es el de Aronium
//   (000123) y, si no tiene, su membresía MW.
// - Arriba: CAMBIO FISICO (000002) y CLIENTE GENERAL (000001), como Aronium.
// - Las columnas de pago son lo cobrado (caja y pedidos en línea) en esa
//   quincena. "puntos" es lo que cuenta en BRILLO (lo mismo que se escribe en
//   el árbol): lo pagado sin souvenirs, incluidos apartados liquidados.
import { collection, doc, getDoc, getDocs, query, where, type Firestore } from '../datos/firestore';
import { COL_COMPRAS } from '../compras/modelo';
import { puntosDelMesPorPersona, rangoConsultaMes, type CompraParaPuntos } from '../compras/puntos';
import { COLECCION_VENTAS, type VentaRegistrada } from '../venta/registrarVenta';
import type { Hoja } from '../exportar/xlsx';

export type ColumnaPago = 'APLAZO' | 'EFECTIVO' | 'TERMINAL' | 'TRANSFERENCIA';
export const COLUMNAS_PAGO: ColumnaPago[] = ['APLAZO', 'EFECTIVO', 'TERMINAL', 'TRANSFERENCIA'];

/** A qué columna va un método de pago (los demás no se incluyen, como en Aronium). */
export function columnaDePago(metodo: string): ColumnaPago | null {
  const m = metodo.toLowerCase();
  if (m === 'efectivo') return 'EFECTIVO';
  if (m === 'tarjeta' || m === 'terminal') return 'TERMINAL';
  if (m === 'transferencia') return 'TRANSFERENCIA';
  if (m.includes('aplazo')) return 'APLAZO';
  return null;
}

export interface FilaVentasMiEquipo { nombre: string; APLAZO: number; EFECTIVO: number; TERMINAL: number; TRANSFERENCIA: number; puntos: number }

export interface PersonaDoc { nombre: string; codigo: string }

const r2 = (n: number) => Math.round(n * 100) / 100;
const vacia = (nombre: string): FilaVentasMiEquipo => ({ nombre, APLAZO: 0, EFECTIVO: 0, TERMINAL: 0, TRANSFERENCIA: 0, puntos: 0 });
const etiqueta = (nombre: string, codigo: string) => `${nombre.trim().toUpperCase()}${codigo ? ` (${codigo})` : ''}`;

/** Arma las filas (pura, para probarla). */
export function filasVentasMiEquipo(
  ventas: Pick<VentaRegistrada, 'estado' | 'cliente' | 'pagos'>[],
  puntosPorPersona: Map<string, number>,
  personas: Map<string, PersonaDoc>
): FilaVentasMiEquipo[] {
  const cambio = vacia('CAMBIO FISICO (000002)');
  const general = vacia('CLIENTE GENERAL (000001)');
  const porClave = new Map<string, FilaVentasMiEquipo>();
  const filaDe = (clave: string, nombre: string) => {
    let f = porClave.get(clave);
    if (!f) { f = vacia(nombre); porClave.set(clave, f); }
    return f;
  };
  for (const v of ventas) {
    if (v.estado !== 'completada') continue;
    const pid = v.cliente.tipo !== 'publico' ? v.cliente.personaId : null;
    let fila: FilaVentasMiEquipo;
    if (pid) {
      const p = personas.get(pid);
      fila = filaDe(pid, etiqueta(p?.nombre || v.cliente.nombre, p?.codigo || v.cliente.membresia || ''));
    } else if (v.cliente.sinAlta) {
      fila = filaDe(`sa:${v.cliente.nombre.trim().toLowerCase()}`, etiqueta(v.cliente.nombre, 'SIN ALTA'));
    } else fila = general;
    for (const p of v.pagos) {
      if (p.metodo === 'cambio_fisico') { cambio.puntos = r2(cambio.puntos + p.monto); continue; }
      const col = columnaDePago(p.metodo);
      if (col) fila[col] = r2(fila[col] + p.monto);
    }
  }
  // Puntos de las e/l: lo que cuenta en BRILLO (también quien solo liquidó apartados).
  for (const [pid, pts] of puntosPorPersona) {
    const p = personas.get(pid);
    filaDe(pid, etiqueta(p?.nombre || pid, p?.codigo || '')).puntos = r2(pts);
  }
  // Sin cuenta (público general y sin alta): puntos = lo cobrado, como Aronium.
  for (const [clave, f] of porClave) if (clave.startsWith('sa:')) f.puntos = r2(COLUMNAS_PAGO.reduce((s, c) => s + f[c], 0));
  general.puntos = r2(COLUMNAS_PAGO.reduce((s, c) => s + general[c], 0));
  const resto = [...porClave.values()]
    .filter(f => f.puntos || COLUMNAS_PAGO.some(c => f[c]))
    .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
  return [cambio, general, ...resto];
}

export function hojaVentasMiEquipo(filas: FilaVentasMiEquipo[]): Hoja {
  return {
    nombre: 'Ventas',
    columnas: [
      { titulo: 'nombre completo', ancho: 42 },
      ...COLUMNAS_PAGO.map(c => ({ titulo: c, ancho: 14 })),
      { titulo: 'puntos', ancho: 14 }
    ],
    filas: filas.map(f => [f.nombre, f.APLAZO, f.EFECTIVO, f.TERMINAL, f.TRANSFERENCIA, f.puntos])
  };
}

/** Lee lo de la quincena (mk + periodo) y arma el documento. */
export async function documentoVentasMiEquipo(db: Firestore, mk: string, periodo: 1 | 2): Promise<{ hoja: Hoja; nombreArchivo: string; filas: number }> {
  const ultimo = new Date(Number(mk.slice(0, 4)), Number(mk.slice(5, 7)), 0).getDate();
  const desde = `${mk}-${periodo === 1 ? '01' : '16'}`;
  const hasta = `${mk}-${periodo === 1 ? '15' : String(ultimo).padStart(2, '0')}`;
  const ventas = (await getDocs(query(collection(db, COLECCION_VENTAS), where('fechaDia', '>=', desde), where('fechaDia', '<=', hasta)))).docs.map(d => d.data() as VentaRegistrada);
  const { desde: d0, hasta: d1 } = rangoConsultaMes(mk);
  const compras = (await getDocs(query(collection(db, COL_COMPRAS), where('fechaCuenta', '>=', d0), where('fechaCuenta', '<', d1)))).docs.map(d => d.data() as CompraParaPuntos);
  const mapa = puntosDelMesPorPersona(compras, mk);
  const puntos = new Map<string, number>();
  for (const [pid, p] of mapa) { const v = periodo === 1 ? p.p1 : p.p2; if (v) puntos.set(pid, v); }
  const ids = new Set<string>([...puntos.keys(), ...ventas.map(v => (v.cliente.tipo !== 'publico' ? v.cliente.personaId : null)).filter((x): x is string => !!x)]);
  const personas = new Map<string, PersonaDoc>();
  for (const id of ids) {
    const s = await getDoc(doc(db, 'personas', id));
    const d = s.exists() ? (s.data() as Record<string, unknown>) : {};
    const aronium = Array.isArray(d.aroniumClienteIds) ? String(d.aroniumClienteIds[0] ?? '') : '';
    personas.set(id, { nombre: [d.nombre, d.apellidos].filter(Boolean).join(' '), codigo: aronium || String(d.usuario ?? '') });
  }
  const filas = filasVentasMiEquipo(ventas, puntos, personas);
  return { hoja: hojaVentasMiEquipo(filas), nombreArchivo: `Ventas-${mk}-P${periodo}`, filas: filas.length };
}
