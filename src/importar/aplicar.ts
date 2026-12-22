// Escribe la carga masiva de inventario en lotes: productos nuevos y
// actualizados, su movimiento de existencia, el resumen del catálogo de la
// página (una escritura por parte en cada lote) y un registro en Actividad.
import { collection, doc, getDocs, setDoc, writeBatch, type Firestore } from '../datos/firestore';
import { COL_RESUMEN, parteResumen, partesResumen, productoLigero } from '../pagina/resumenCatalogo';
import { escribirEnCatalogoPublico } from '../pagina/catalogoPublico';
import { conOrigen, nuevoRegistroActividad } from '../pagina/actividad';
import { COL_MOVIMIENTOS_STOCK, idMovimiento, nuevoMovimiento } from '../stock/modelo';
import type { PerfilUsuario } from '../sesion/perfil';
import { etiquetaVariante as etiquetaVariantePagina, type Producto } from '../pagina/producto';
import { cambiosProducto, productoNuevo, type AccionAnillo, type FilaAronium } from './aronium';
import { datosDeCodigo } from '../pagina/codigoProducto';
import { cambiosDocumento, documentoNuevo, etiquetaVariante, type AccionMachote } from './machote';

/** Lo que se va a escribir, ya con las dudas de "parecidos" resueltas. */
export interface Decision {
  fila: FilaAronium;
  /** null = producto nuevo. */
  producto: Producto | null;
}

/** Un anillo con sus tallas (ver armarAnillo), con el precio ya elegido. */
export interface DecisionAnillo {
  anillo: AccionAnillo;
  precio: number;
}

export type DecisionCarga = Decision | DecisionAnillo;

/** Como lo muestran tickets y movimientos (etiquetaVariante de la página). */
const etiquetaMov = (v: { color: string; talla: string }) => { const e = etiquetaVariantePagina(v); return e === 'Única' ? '' : e; };

/** La escritura de un anillo: nuevo (una variante por talla) o actualizado talla por talla. */
function escrituraAnillo(
  { anillo: a, precio }: DecisionAnillo, id: string, actual: Record<string, unknown> | null, fecha: string, por: string, origen: string
): { doc: Record<string, unknown>; movs: Record<string, unknown>[] } {
  const minimo = a.filas.find(f => f.stockMinimo !== null)?.stockMinimo ?? null;
  const fila: FilaAronium = { ...a.filas[0], nombre: a.nombre, codigo: a.base, precio, stockMinimo: minimo, cantidad: a.variantes.reduce((s, v) => s + v.stock, 0) };
  const variantes = a.variantes.map(v => ({ ...v }));
  const disponible = variantes.some(v => v.stock > 0);
  const mov = (v: (typeof variantes)[number], antes: number, nueva: boolean) => nuevoMovimiento({
    productoId: id, varianteId: v.id, producto: a.producto?.nombre ?? a.nombre, variante: etiquetaMov(v), codigo: v.codigo ?? a.base,
    tipo: nueva ? 'entrada' : 'ajuste', cantidad: v.stock - antes, antes, despues: v.stock, ...(nueva ? {} : { motivo: 'Conteo físico' }),
    nota: 'Carga masiva de inventario', por, fecha
  }) as unknown as Record<string, unknown>;
  if (!a.producto) {
    const d = productoNuevo(id, variantes[0]?.id ?? '', fila, fecha, por, origen);
    if (!d.categoria) d.categoria = datosDeCodigo(a.base).categoria ?? '';
    return { doc: { ...d, variantes, disponible }, movs: variantes.filter(v => v.stock > 0).map(v => mov(v, 0, true)) };
  }
  const antes = new Map(a.producto.variantes.map(v => [v.id, v.stock]));
  const cambio: Record<string, unknown> = { ...cambiosProducto(actual ?? {}, fila, fecha, por, origen), variantes, disponible };
  // Solo se recuerda el código de Aronium si el producto no tiene la base como código.
  if (String(actual?.codigo ?? a.producto.codigo).trim().toUpperCase() === a.base) delete cambio.codigoAronium;
  const movs = variantes.filter(v => (antes.get(v.id) ?? 0) !== v.stock).map(v => mov(v, antes.get(v.id) ?? 0, !antes.has(v.id)));
  return { doc: cambio, movs };
}

/** Productos por lote (cada uno = 1–2 escrituras, +1 con catálogo público; el límite es 500). */
const POR_LOTE = 200;
const POR_LOTE_CON_PUBLICO = 140;
/** Una parte del resumen no debe pasar de ~1 MB (límite de Firestore). */
const MAX_BYTES_PARTE = 950000;

export interface Avance { hechos: number; total: number }
export interface Fallido { codigo: string; nombre: string; motivo: string }

/** Por qué no se pudo escribir (el código de Firebase en palabras). */
export function motivoError(e: unknown): { motivo: string; detener: boolean } {
  const code = String((e as { code?: string })?.code ?? '');
  if (code.includes('permission-denied')) return { motivo: 'sin permiso (revisa que tu cuenta tenga el módulo Catálogo)', detener: false };
  if (code.includes('not-found')) return { motivo: 'ese producto ya no existe (se borró); vuelve a abrir la carga para darlo de alta como nuevo', detener: false };
  if (code.includes('unavailable') || code.includes('deadline-exceeded') || (typeof navigator !== 'undefined' && navigator.onLine === false)) return { motivo: 'sin conexión', detener: true };
  if (code.includes('resource-exhausted')) return { motivo: 'Firebase pidió esperar (demasiadas escrituras seguidas)', detener: true };
  if (code.includes('invalid-argument')) return { motivo: `un dato no es válido (${String((e as Error)?.message ?? '').slice(0, 120)})`, detener: false };
  return { motivo: `${code || 'error'}: ${String((e as Error)?.message ?? e).slice(0, 120)}`, detener: false };
}

export async function aplicarImportacion(
  db: Firestore,
  decisiones: DecisionCarga[],
  perfil: PerfilUsuario,
  equipo: string,
  alAvanzar: (a: Avance) => void = () => {}
): Promise<{ ok: true; nuevos: number; actualizados: number; fallidos: Fallido[] } | { ok: false; error: string; hechos: number }> {
  const ahora = new Date();
  const fecha = ahora.toISOString();
  const origen = `BRILLO (${equipo}) · carga masiva`;
  const { partes, publico, resumen, bytesParte } = await leerResumen(db);

  // Ids nuevos con el formato de la página ('prod-' + milisegundos), sin repetirse.
  let reloj = ahora.getTime();
  const nuevoId = () => `prod-${reloj++}`;

  // Arma todas las escrituras antes de empezar, para revisar el tamaño del resumen.
  const escrituras: Escritura[] = decisiones.map(d0 => {
    if ('anillo' in d0) {
      const p = d0.anillo.producto;
      const id = p ? p.id : nuevoId();
      const actual = p ? resumen.get(p.id) ?? (p as unknown as Record<string, unknown>) : null;
      const e = escrituraAnillo(d0, id, actual, fecha, perfil.nombre, origen);
      return { id, nuevo: !p, doc: e.doc, resumen: productoLigero(p ? { ...actual, ...e.doc, id } : e.doc), movs: e.movs };
    }
    const { fila, producto } = d0;
    if (!producto) {
      const id = nuevoId();
      const d = productoNuevo(id, `v-${reloj}-${Math.random().toString(36).slice(2, 6)}`, fila, fecha, perfil.nombre, origen);
      const v = (d.variantes as Record<string, unknown>[])[0];
      const mov = fila.cantidad > 0 && !d.servicio
        ? nuevoMovimiento({ productoId: id, varianteId: String(v.id), producto: fila.nombre, variante: '', codigo: fila.codigo, tipo: 'entrada', cantidad: fila.cantidad, antes: 0, despues: fila.cantidad, nota: 'Carga masiva de inventario', por: perfil.nombre, fecha }) as unknown as Record<string, unknown>
        : null;
      return { id, nuevo: true, doc: d, resumen: productoLigero(d), movs: mov ? [mov] : [] };
    }
    const actual = resumen.get(producto.id) ?? (producto as unknown as Record<string, unknown>);
    const cambio = cambiosProducto(actual, fila, fecha, perfil.nombre, origen);
    const antes = producto.variantes.length === 1 ? producto.variantes[0].stock : null;
    const mov = cambio.variantes && antes !== null && antes !== fila.cantidad
      ? nuevoMovimiento({ productoId: producto.id, varianteId: producto.variantes[0].id, producto: producto.nombre, variante: '', codigo: producto.codigo, tipo: 'ajuste', cantidad: fila.cantidad - antes, antes, despues: fila.cantidad, motivo: 'Conteo físico', nota: 'Carga masiva de inventario', por: perfil.nombre, fecha }) as unknown as Record<string, unknown>
      : null;
    return { id: producto.id, nuevo: false, doc: cambio, resumen: productoLigero({ ...actual, ...cambio, id: producto.id }), movs: mov ? [mov] : [] };
  });
  return escribirCarga(db, escrituras, { partes, publico, resumen, bytesParte, ahora, fecha, perfil, equipo, alAvanzar, accion: 'importar_aronium' });
}

type Escritura = { id: string; nuevo: boolean; doc: Record<string, unknown>; resumen: Record<string, unknown>; movs: Record<string, unknown>[] };
type ResultadoCarga = { ok: true; nuevos: number; actualizados: number; fallidos: Fallido[] } | { ok: false; error: string; hechos: number };

/** El resumen del catálogo (pocas lecturas), para escribir cada producto completo. */
async function leerResumen(db: Firestore) {
  const todas = await partesResumen(db);
  const partes = todas?.resumen ?? null;
  const publico = todas?.publico ?? null;
  const resumen = new Map<string, Record<string, unknown>>();
  const bytesParte = new Map<string, number>();
  if (partes) {
    const s = await getDocs(collection(db, COL_RESUMEN));
    s.docs.forEach(d => {
      const productos = (d.data().productos ?? {}) as Record<string, Record<string, unknown>>;
      Object.entries(productos).forEach(([id, p]) => resumen.set(id, p));
      bytesParte.set(d.id, JSON.stringify(d.data()).length);
    });
  }
  return { partes, publico, resumen, bytesParte };
}

/** Escribe en lotes los productos (con sus movimientos y su parte del resumen) y deja el registro en Actividad. */
async function escribirCarga(
  db: Firestore,
  escrituras: Escritura[],
  ctx: {
    partes: number | null; publico: number | null; resumen: Map<string, Record<string, unknown>>; bytesParte: Map<string, number>;
    ahora: Date; fecha: string; perfil: PerfilUsuario; equipo: string; alAvanzar: (a: Avance) => void; accion: string;
  }
): Promise<ResultadoCarga> {
  const { partes, publico, resumen, bytesParte, ahora, perfil, equipo, alAvanzar } = ctx;

  if (partes) {
    const crece = new Map(bytesParte);
    for (const e of escrituras) {
      const p = parteResumen(e.id, partes);
      const previo = resumen.get(e.id);
      crece.set(p, (crece.get(p) ?? 0) + JSON.stringify(e.resumen).length - (previo ? JSON.stringify(previo).length : 0));
    }
    const mayor = Math.max(0, ...crece.values());
    if (mayor > MAX_BYTES_PARTE) {
      return { ok: false, hechos: 0, error: `El resumen del catálogo quedaría demasiado grande (${Math.round(mayor / 1000)} KB en una parte). Pide a soporte que aumente las partes del resumen antes de importar.` };
    }
  }

  // Un lote con sus productos, movimientos y su parte del resumen.
  const escribir = async (grupo: Escritura[], base: number) => {
    const lote = writeBatch(db);
    const porParte = new Map<string, Record<string, unknown>>();
    grupo.forEach((e, j) => {
      const ref = doc(db, 'productos', e.id);
      if (e.nuevo) lote.set(ref, e.doc);
      else lote.update(ref, e.doc);
      e.movs.forEach((m, k) => lote.set(doc(db, COL_MOVIMIENTOS_STOCK, idMovimiento(ahora, `${e.id}_${base + j}${k ? `_${k}` : ''}`)), m));
      if (partes && /^[A-Za-z0-9_-]+$/.test(e.id)) {
        const p = parteResumen(e.id, partes);
        porParte.set(p, { ...(porParte.get(p) ?? {}), [e.id]: e.resumen });
      }
      // Catálogo público (si existe): la pieza tal como quedó.
      if (publico && /^[A-Za-z0-9_-]+$/.test(e.id)) escribirEnCatalogoPublico(lote, db, publico, e.id, e.resumen);
    });
    porParte.forEach((productos, p) => {
      lote.set(doc(db, COL_RESUMEN, p), { productos }, { mergeFields: Object.keys(productos).map(id => `productos.${id}`) });
    });
    await lote.commit();
  };

  let hechos = 0;
  const fallidos: Fallido[] = [];
  const okEscrituras: Escritura[] = [];
  const nombreDe = (e: Escritura) => ({ codigo: String(e.doc.codigo ?? e.resumen.codigo ?? ''), nombre: String(e.doc.nombre ?? e.resumen.nombre ?? e.id) });
  const porLote = publico ? POR_LOTE_CON_PUBLICO : POR_LOTE;
  for (let i = 0; i < escrituras.length; i += porLote) {
    const grupo = escrituras.slice(i, i + porLote);
    try {
      await escribir(grupo, i);
      okEscrituras.push(...grupo);
    } catch (e) {
      const m = motivoError(e);
      if (m.detener) {
        return { ok: false, hechos, error: `Se detuvo la importación después de ${hechos} de ${escrituras.length} productos: ${m.motivo}. Vuelve a subir el mismo archivo: lo ya importado se reconoce y no se duplica.` };
      }
      // Algo de ese lote falló: se reintenta uno por uno para saltar solo lo que falla.
      for (let j = 0; j < grupo.length; j++) {
        try {
          await escribir([grupo[j]], i + j);
          okEscrituras.push(grupo[j]);
        } catch (e2) {
          const m2 = motivoError(e2);
          if (m2.detener) return { ok: false, hechos: hechos + j, error: `Se detuvo la importación después de ${hechos + j} de ${escrituras.length} productos: ${m2.motivo}. Vuelve a subir el mismo archivo: lo ya importado se reconoce y no se duplica.` };
          fallidos.push({ ...nombreDe(grupo[j]), motivo: m2.motivo });
        }
      }
      // Si TODO falló por permiso, no tiene caso seguir.
      if (!okEscrituras.length && fallidos.length === grupo.length && fallidos.every(f => f.motivo.startsWith('sin permiso'))) {
        return { ok: false, hechos: 0, error: 'Firebase no dejó guardar: tu cuenta no tiene permiso para el Catálogo. Pide a Administración que te dé el módulo Catálogo (Usuarios y seguridad) o importa con una cuenta de Administración.' };
      }
    }
    hechos += grupo.length;
    alAvanzar({ hechos, total: escrituras.length });
  }

  const nuevos = okEscrituras.filter(e => e.nuevo).length;
  const actualizados = okEscrituras.length - nuevos;
  // generadoEn NO se mueve aquí: lo que el resumen no tenga (por ejemplo,
  // productos dados de alta desde el portal) solo se ve por la consulta de
  // "lo nuevo desde generadoEn". Solo la revisión completa del índice
  // (pagina/revisarIndice.ts) lo mueve, y solo si terminó sin errores.
  const reg = nuevoRegistroActividad(perfil, 'stock', ctx.accion, conOrigen(`Carga masiva de inventario${ctx.accion === 'importar_machote' ? ' (machote con variantes)' : ''}: ${nuevos} productos nuevos, ${actualizados} actualizados`, equipo), equipo, ahora);
  await setDoc(doc(db, 'auditoria', reg.id), reg).catch(() => {});
  return { ok: true, nuevos, actualizados, fallidos };
}

/** Carga masiva con el machote de variantes (ver importar/machote.ts). */
export async function aplicarMachote(
  db: Firestore,
  acciones: AccionMachote[],
  perfil: PerfilUsuario,
  equipo: string,
  alAvanzar: (a: Avance) => void = () => {}
): Promise<ResultadoCarga> {
  const ahora = new Date();
  const fecha = ahora.toISOString();
  const origen = `BRILLO (${equipo}) · carga masiva`;
  const { partes, publico, resumen, bytesParte } = await leerResumen(db);
  let reloj = ahora.getTime();
  const nuevoId = () => `prod-${reloj++}`;
  const mov = (productoId: string, nombre: string, codigo: string, v: { id: string; color: string; talla: string }, antes: number, despues: number, nuevo: boolean) =>
    nuevoMovimiento({
      productoId, varianteId: v.id, producto: nombre, variante: etiquetaVariante(v) === 'única' ? '' : etiquetaVariante(v), codigo,
      tipo: nuevo ? 'entrada' : 'ajuste', cantidad: despues - antes, antes, despues, ...(nuevo ? {} : { motivo: 'Conteo físico' }),
      nota: 'Carga masiva de inventario (machote)', por: perfil.nombre, fecha
    }) as unknown as Record<string, unknown>;

  const escrituras: Escritura[] = [];
  for (const a of acciones) {
    if (a.tipo === 'igual') continue;
    if (a.tipo === 'nuevo') {
      const id = nuevoId();
      const d = documentoNuevo(id, a, fecha, perfil.nombre, origen);
      const movs = a.variantes.filter(v => v.stock > 0).map(v => mov(id, a.p.nombre, a.p.codigo, v, 0, v.stock, true));
      escrituras.push({ id, nuevo: true, doc: d, resumen: productoLigero(d), movs });
      continue;
    }
    const actual = resumen.get(a.producto.id) ?? (a.producto as unknown as Record<string, unknown>);
    const cambio = cambiosDocumento(a, fecha, perfil.nombre, origen);
    const antes = new Map(a.producto.variantes.map(v => [v.id, v.stock]));
    const movs = a.variantes
      .filter(v => (antes.get(v.id) ?? 0) !== v.stock)
      .map(v => mov(a.producto.id, a.producto.nombre, a.producto.codigo, v, antes.get(v.id) ?? 0, v.stock, !antes.has(v.id)));
    escrituras.push({ id: a.producto.id, nuevo: false, doc: cambio, resumen: productoLigero({ ...actual, ...cambio, id: a.producto.id }), movs });
  }
  return escribirCarga(db, escrituras, { partes, publico, resumen, bytesParte, ahora, fecha, perfil, equipo, alAvanzar, accion: 'importar_machote' });
}
