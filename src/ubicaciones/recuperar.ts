// Recuperar las ubicaciones de un mueble desde la bitácora (`auditoria`, módulo
// 'inventario'). Cada moverPiezas deja:
//   "{n} × {producto}: {origen} → {destino}[ (… ubicadas de más …)] · desde BRILLO ({equipo})"
// con origen/destino = "sin ubicar" o "{Mueble} › [{Grupo} › ]{Espacio}".
// Se suma lo que entró a cada espacio del mueble y se resta lo que salió, en
// orden de tiempo. El registro solo trae el NOMBRE del producto (no id ni
// variante): se relaciona con el catálogo y, si hay duda, Administración elige.
// Solo cuenta lo que se movió dentro de las fechas elegidas.
import { rutaEspacio, type Mueble, type Plano } from './modelo';

export interface RegistroBitacora { id: string; descripcion: string; modulo: string; accion?: string; fecha?: unknown; fechaMs?: unknown }
export interface Movimiento { ms: number; id: string; cantidad: number; nombre: string; de: string | null; a: string | null }

/** Milisegundos del registro: AUD-{ms}-… en el id, si no fechaMs o fecha (texto o Timestamp). */
export function msDeRegistro(r: RegistroBitacora): number {
  const m = /^AUD-(\d{12,14})/.exec(r.id);
  if (m) return Number(m[1]);
  const n = Number(r.fechaMs);
  if (Number.isFinite(n) && n > 0) return n;
  if (typeof r.fecha === 'string') { const t = Date.parse(r.fecha); if (Number.isFinite(t)) return t; }
  const o = r.fecha as { toMillis?: () => number; seconds?: number } | null;
  if (o && typeof o.toMillis === 'function') return o.toMillis();
  if (o && typeof o.seconds === 'number') return o.seconds * 1000;
  return 0;
}

const quitarOrigen = (d: string) => d.replace(/ · desde BRILLO \([^)]*\)\s*$/, '');
const lugar = (t: string) => (t.trim() === 'sin ubicar' ? null : t.trim());

/** "3 × Anillo Luna: sin ubicar → Vitrina 4 › Charola 2" → movimiento (null si no es de ese tipo). */
export function parsearMovimiento(r: RegistroBitacora): Movimiento | null {
  const d = quitarOrigen(r.descripcion).replace(/ \(\d+ ubicadas de más[^)]*\)$/, '');
  const ms = msDeRegistro(r);
  const desc = /^Ubicadas de más: (\d+) × (.+) se quitaron de (.+?) \(la existencia no cambia\)/.exec(d);
  if (desc) return { ms, id: r.id, cantidad: Number(desc[1]), nombre: desc[2].trim(), de: desc[3].trim(), a: null };
  const flecha = d.lastIndexOf(' → ');
  if (flecha < 0) return null;
  const izq = /^(\d+) × (.+): (.+)$/.exec(d.slice(0, flecha));
  if (!izq) return null;
  return { ms, id: r.id, cantidad: Number(izq[1]), nombre: izq[2].trim(), de: lugar(izq[3]), a: lugar(d.slice(flecha + 3)) };
}

/** Registros que cambian ubicaciones pero no dicen qué piezas (se avisan). */
export function sinDetalle(r: RegistroBitacora): boolean {
  return /pieza\(s\).*pasaron a|contado \(|ubicaciones de .* regresadas|Deshacer:/.test(r.descripcion) || r.accion === 'ubicar_por_revision' || r.accion === 'reasignar_ubicacion';
}

export interface ResultadoRecuperar {
  /** espacioId → nombre de producto → piezas. */
  porEspacio: Map<string, Map<string, number>>;
  /** Rutas de espacios de este mueble que salen en la bitácora pero ya no existen. */
  espaciosQueNoExisten: { ruta: string; piezas: number }[];
  /** Registros que movieron piezas sin decir cuáles (quitar espacio, Terminar de una revisión…). */
  avisos: { id: string; ms: number; descripcion: string }[];
  movimientos: number;
}

/** Arma lo que debería haber en cada espacio del mueble (pura). */
export function reconstruir(registros: RegistroBitacora[], plano: Plano, mueble: Mueble): ResultadoRecuperar {
  const rutaA = new Map(mueble.espacios.map(e => [rutaEspacio(mueble, e), e.id]));
  const prefijo = `${mueble.nombre} › `;
  const porEspacio = new Map<string, Map<string, number>>();
  const fantasmas = new Map<string, number>();
  const avisos: ResultadoRecuperar['avisos'] = [];
  let movimientos = 0;
  const suma = (ruta: string | null, nombre: string, n: number) => {
    if (!ruta) return;
    const id = rutaA.get(ruta);
    if (!id) { if (ruta.startsWith(prefijo)) fantasmas.set(ruta, Math.max(0, (fantasmas.get(ruta) ?? 0) + n)); return; }
    const m = porEspacio.get(id) ?? new Map<string, number>();
    m.set(nombre, Math.max(0, (m.get(nombre) ?? 0) + n));
    porEspacio.set(id, m);
  };
  const enMueble = (t: string) => t.includes(mueble.nombre);
  const orden = [...registros].filter(r => r.modulo === 'inventario').sort((a, b) => msDeRegistro(a) - msDeRegistro(b) || a.id.localeCompare(b.id));
  for (const r of orden) {
    const m = parsearMovimiento(r);
    if (m) {
      if (!(m.de?.startsWith(prefijo) || m.a?.startsWith(prefijo))) continue;
      movimientos++;
      suma(m.de, m.nombre, -m.cantidad);
      suma(m.a, m.nombre, m.cantidad);
    } else if (sinDetalle(r) && enMueble(r.descripcion)) {
      avisos.push({ id: r.id, ms: msDeRegistro(r), descripcion: quitarOrigen(r.descripcion) });
    }
  }
  for (const [id, m] of porEspacio) { for (const [k, n] of m) if (!n) m.delete(k); if (!m.size) porEspacio.delete(id); }
  void plano;
  return { porEspacio, espaciosQueNoExisten: [...fantasmas].filter(([, n]) => n > 0).map(([ruta, piezas]) => ({ ruta, piezas })), avisos, movimientos };
}

const normal = (t: string) => t.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim();

/** Productos del catálogo con ese nombre (sin acentos ni mayúsculas). */
export function productosConNombre<P extends { id: string; nombre: string }>(nombre: string, productos: P[]): P[] {
  const n = normal(nombre);
  return productos.filter(p => normal(p.nombre) === n);
}

export interface RenglonRecuperar {
  clave: string;
  espacioId: string;
  nombre: string;
  cantidad: number;
  /** Elegido o único; '' = falta elegir. */
  productoId: string;
  varianteId: string;
  /** Cuántos productos del catálogo tienen ese nombre (0 = no existe; >1 = elegir). */
  candidatos: string[];
}

/** Renglones para la vista previa: producto/variante ya puestos cuando no hay duda. */
export function renglonesDe<P extends { id: string; nombre: string; variantes: { id: string }[] }>(r: ResultadoRecuperar, productos: P[]): RenglonRecuperar[] {
  const lista: RenglonRecuperar[] = [];
  for (const [espacioId, m] of r.porEspacio) for (const [nombre, cantidad] of m) {
    const c = productosConNombre(nombre, productos);
    const p = c.length === 1 ? c[0] : null;
    lista.push({ clave: `${espacioId}|${nombre}`, espacioId, nombre, cantidad, productoId: p?.id ?? '', varianteId: p && p.variantes.length === 1 ? p.variantes[0].id : '', candidatos: c.map(x => x.id) });
  }
  return lista;
}

/** Avisos de la vista previa: sin producto, producto o variante por elegir, más piezas que la existencia. */
export function avisosRenglones<P extends { id: string; nombre: string; variantes: { id: string; stock?: number }[] }>(rs: RenglonRecuperar[], productos: P[]): string[] {
  const out: string[] = [];
  for (const r of rs) {
    if (!r.candidatos.length) out.push(`"${r.nombre}" no está en el catálogo: no se puede ubicar.`);
    else if (!r.productoId) out.push(`Hay ${r.candidatos.length} productos llamados "${r.nombre}": elige cuál.`);
    else if (!r.varianteId) out.push(`"${r.nombre}" tiene varias variantes (la bitácora no dice cuál): elige la variante.`);
  }
  const porVar = new Map<string, number>();
  rs.filter(r => r.productoId && r.varianteId).forEach(r => porVar.set(`${r.productoId}__${r.varianteId}`, (porVar.get(`${r.productoId}__${r.varianteId}`) ?? 0) + r.cantidad));
  for (const [k, n] of porVar) {
    const [pid, vid] = k.split('__');
    const p = productos.find(x => x.id === pid);
    const stock = Number(p?.variantes.find(v => v.id === vid)?.stock ?? 0);
    if (n > stock) out.push(`${p?.nombre ?? pid}: se recuperarían ${n} y la existencia es ${stock} (lo que pase irá a "ubicadas de más").`);
  }
  return out;
}

export const listoParaAplicar = (r: RenglonRecuperar) => !!r.productoId && !!r.varianteId && r.cantidad > 0;
