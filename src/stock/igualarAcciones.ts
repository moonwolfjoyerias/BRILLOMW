// "Igualar existencia a lo contado": leer datos, aplicar, continuar y deshacer.
// Solo Administración.
//
// REGLA DE ORO: aquí solo se escribe en productos (variantes[].stock y
// disponible, más su copia del catálogo), brilloMovimientosStock (tipo
// 'ajuste_conteo'), brilloCortesInventario (la foto), brilloUbicadasDeMas
// (estado 'cerrada_por_conteo') y auditoria. Nunca en brilloUbicacionPiezas,
// el plano, el conteo del plano, ventas, cortes de caja, comprasBrillo ni
// comisiones.
import { collection, doc, getDoc, getDocs, query, runTransaction, where, writeBatch, type Firestore } from '../datos/firestore';
import { conOrigen, nuevoRegistroActividad } from '../pagina/actividad';
import { escribirEnResumen, partesResumenTx } from '../pagina/resumenCatalogo';
import { esTallaNueva } from '../pagina/tallaNueva';
import type { PerfilUsuario } from '../sesion/perfil';
import { COL_DE_MAS, normalizarDeMas, type UbicadaDeMas } from '../ubicaciones/deMas';
import { COL_UBICACION, type UbicacionPieza } from '../ubicaciones/modelo';
import { anotarMovimiento } from './acciones';
import {
  COL_CORTES, SUB_PARTES, TIPO_CONTEO, idCorte, idParte, partesDe, stockAlAplicar, stockAlDeshacer, textoCorte,
  type EstadoCorte, type FilaCorte, type FilaIgualar, type Totales
} from './igualar';
import { COL_MOVIMIENTOS_STOCK, type MovimientoStock } from './modelo';

export interface Corte {
  id: string;
  corteMs: number;
  corte: string;
  estado: EstadoCorte;
  partes: number;
  totales: Totales;
  espaciosApartados: string[];
  por: string;
  authUid: string;
  creadoEn: string;
  aplicadoEn?: string;
  deMasCerradas?: string[];
  deshechoPor?: string;
  deshechoEn?: string;
}

const soloAdmin = (p: PerfilUsuario) => (p.rol === 'admin' ? null : 'Solo Administración iguala la existencia.');

/** Lecturas para la vista previa (no guarda nada). */
export async function leerUbicaciones(db: Firestore): Promise<UbicacionPieza[]> {
  return (await getDocs(collection(db, COL_UBICACION))).docs.map(d => d.data() as UbicacionPieza);
}
export async function leerMovimientosDesde(db: Firestore, corteMs: number): Promise<MovimientoStock[]> {
  const s = await getDocs(query(collection(db, COL_MOVIMIENTOS_STOCK), where('fecha', '>=', new Date(corteMs).toISOString())));
  return s.docs.map(d => d.data() as MovimientoStock);
}
export async function leerDeMasPendientes(db: Firestore): Promise<UbicadaDeMas[]> {
  return (await getDocs(query(collection(db, COL_DE_MAS), where('estado', '==', 'pendiente')))).docs.map(d => normalizarDeMas(d.id, d.data()));
}
export async function leerCortes(db: Firestore): Promise<Corte[]> {
  return (await getDocs(collection(db, COL_CORTES))).docs.map(d => d.data() as Corte).sort((a, b) => b.creadoEn.localeCompare(a.creadoEn));
}
export async function leerFilasCorte(db: Firestore, c: Pick<Corte, 'id' | 'partes'>): Promise<FilaCorte[][]> {
  const out: FilaCorte[][] = [];
  for (let n = 0; n < c.partes; n++) {
    const s = await getDoc(doc(db, COL_CORTES, c.id, SUB_PARTES, idParte(n)));
    out.push(s.exists() ? ((s.data().filas ?? []) as FilaCorte[]) : []);
  }
  return out;
}

/**
 * a) Foto completa del corte (antes de cambiar nada). Si ya hay un corte con esa
 * hora sin deshacer, no se crea otro (no se aplica dos veces): se regresa ese.
 */
export async function crearCorte(db: Firestore, d: { corteMs: number; filas: FilaIgualar[]; totales: Totales; espaciosApartados: string[] }, perfil: PerfilUsuario, ahora = new Date()): Promise<{ corte: Corte } | { error: string }> {
  const e = soloAdmin(perfil);
  if (e) return { error: e };
  let id = idCorte(d.corteMs);
  const previo = await getDoc(doc(db, COL_CORTES, id));
  if (previo.exists()) {
    const c = previo.data() as Corte;
    if (c.estado === 'aplicado') return { error: `El corte de ${textoCorte(d.corteMs)} ya se aplicó. Si hay que repetirlo, primero deshazlo.` };
    if (c.estado !== 'deshecho') return { corte: c };
    id = `${id}-${ahora.getTime()}`;
  }
  const partes = partesDe(d.filas);
  const corte: Corte = {
    id, corteMs: d.corteMs, corte: new Date(d.corteMs).toISOString(), estado: 'aplicando', partes: partes.length, totales: d.totales,
    espaciosApartados: d.espaciosApartados, por: perfil.nombre, authUid: perfil.uid, creadoEn: ahora.toISOString()
  };
  // Primero las partes y al final la cabecera: sin cabecera no hay corte a medias.
  try {
    for (let i = 0; i < partes.length; i += 400) {
      const b = writeBatch(db);
      partes.slice(i, i + 400).forEach((filas, j) => b.set(doc(db, COL_CORTES, id, SUB_PARTES, idParte(i + j)), { filas }));
      await b.commit();
    }
  } catch (err) {
    return { error: /permission/i.test(String((err as Error)?.message)) ? 'No hay permiso para guardar la foto del corte (falta publicar la regla de brilloCortesInventario). No se cambió nada.' : 'No se pudo guardar la foto del corte. No se cambió nada; inténtalo de nuevo.' };
  }
  try {
    await runTransaction(db, async tx => {
      const s = await tx.get(doc(db, COL_CORTES, id));
      if (s.exists()) throw new Error('Otra persona ya está aplicando este corte.');
      tx.set(doc(db, COL_CORTES, id), corte);
    });
  } catch (err) {
    return { error: (err as Error).message || 'No se pudo guardar la foto del corte.' };
  }
  return { corte };
}

type Ubic = { parte: number; i: number };

/** Agrupa por producto las filas que faltan (aplicar) o que se pueden regresar (deshacer). */
function porProducto(partes: FilaCorte[][], cual: (f: FilaCorte) => boolean): Map<string, Ubic[]> {
  const m = new Map<string, Ubic[]>();
  partes.forEach((fs, parte) => fs.forEach((f, i) => { if (cual(f)) m.set(f.productoId, [...(m.get(f.productoId) ?? []), { parte, i }]); }));
  return m;
}

/**
 * b) Producto por producto, en transacción: relee el stock, aplica el delta de la
 * vista previa, recalcula disponible, anota el movimiento y marca cada variante
 * aplicada en la foto (si se corta el internet, Continuar no aplica dos veces).
 * d) Cierra las "ubicadas de más" pendientes de productos que existen.
 * e) Registro en auditoría.
 */
export async function aplicarCorte(db: Firestore, corteId: string, perfil: PerfilUsuario, equipo: string, onAvance?: (hechos: number, total: number) => void): Promise<{ error: string | null; aplicadas: number; fallidas: string[] }> {
  return procesar(db, corteId, perfil, equipo, 'aplicar', onAvance);
}

/** Deshacer: regresa cada variante con el delta inverso (respeta ventas posteriores). */
export async function deshacerCorte(db: Firestore, corteId: string, perfil: PerfilUsuario, equipo: string, onAvance?: (hechos: number, total: number) => void): Promise<{ error: string | null; aplicadas: number; fallidas: string[] }> {
  return procesar(db, corteId, perfil, equipo, 'deshacer', onAvance);
}

async function procesar(db: Firestore, corteId: string, perfil: PerfilUsuario, equipo: string, modo: 'aplicar' | 'deshacer', onAvance?: (h: number, t: number) => void) {
  const e = soloAdmin(perfil);
  if (e) return { error: e, aplicadas: 0, fallidas: [] };
  const sc = await getDoc(doc(db, COL_CORTES, corteId));
  if (!sc.exists()) return { error: 'Ese corte no existe.', aplicadas: 0, fallidas: [] };
  const corte = sc.data() as Corte;
  if (modo === 'aplicar' && corte.estado !== 'aplicando') return { error: corte.estado === 'aplicado' ? 'Ese corte ya se aplicó.' : 'Ese corte ya se deshizo.', aplicadas: 0, fallidas: [] };
  if (modo === 'deshacer' && corte.estado === 'deshecho') return { error: 'Ese corte ya se deshizo.', aplicadas: 0, fallidas: [] };
  if (modo === 'deshacer' && corte.estado !== 'deshaciendo') {
    await runTransaction(db, async tx => { tx.update(doc(db, COL_CORTES, corteId), { estado: 'deshaciendo' }); });
  }
  const fecha = textoCorte(corte.corteMs);
  const partes = await leerFilasCorte(db, corte);
  const grupos = porProducto(partes, modo === 'aplicar' ? f => !f.aplicada : f => f.aplicada && !f.deshecha && f.despuesReal !== undefined && f.despuesReal !== f.antesReal);
  const total = grupos.size;
  let hechos = 0, aplicadas = 0;
  const fallidas: string[] = [];
  onAvance?.(0, total);
  for (const [productoId, ubic] of grupos) {
    try {
      aplicadas += await runTransaction(db, async tx => {
        const refP = doc(db, 'productos', productoId);
        const refsParte = [...new Set(ubic.map(u => u.parte))].map(n => ({ n, ref: doc(db, COL_CORTES, corteId, SUB_PARTES, idParte(n)) }));
        const sp = await tx.get(refP);
        const filasParte = new Map<number, FilaCorte[]>();
        for (const r of refsParte) { const s = await tx.get(r.ref); filasParte.set(r.n, ((s.data()?.filas ?? []) as FilaCorte[]).map(f => ({ ...f }))); }
        const partesResumen = await partesResumenTx(tx, db);
        const ahora = new Date();
        let cambiadas = 0;
        const datos = sp.exists() ? sp.data() : null;
        const variantes = (Array.isArray(datos?.variantes) ? datos!.variantes : []).map(v => ({ ...(v as Record<string, unknown>) }));
        for (const u of ubic) {
          const f = filasParte.get(u.parte)![u.i];
          if (modo === 'aplicar' ? f.aplicada : f.deshecha) continue; // otra persona ya la hizo
          const v = variantes.find(x => x.id === f.varianteId);
          if (!datos || !v) { if (modo === 'aplicar') { f.aplicada = true; f.antesReal = 0; f.despuesReal = 0; } else f.deshecha = true; continue; }
          const actual = Math.floor(Number(v.stock) || 0);
          const nuevo = modo === 'aplicar' ? stockAlAplicar(actual, f.delta) : stockAlDeshacer(actual, f);
          if (modo === 'aplicar') { f.aplicada = true; f.antesReal = actual; f.despuesReal = nuevo; } else f.deshecha = true;
          if (nuevo === actual) continue;
          v.stock = nuevo;
          cambiadas++;
          anotarMovimiento(tx, db, {
            productoId, varianteId: f.varianteId, producto: datos, tipo: TIPO_CONTEO, cantidad: nuevo - actual, antes: actual, despues: nuevo,
            motivo: modo === 'aplicar' ? `Conteo físico ${fecha}` : `Deshacer conteo físico ${fecha}`, referencia: corteId, por: perfil.nombre
          }, ahora);
        }
        if (cambiadas && datos) {
          const cambio = {
            variantes,
            disponible: variantes.some(x => (Number(x.stock) || 0) > 0)
          };
          tx.update(refP, cambio);
          escribirEnResumen(tx, db, partesResumen, productoId, { ...datos, ...cambio });
        }
        for (const r of refsParte) tx.update(r.ref, { filas: filasParte.get(r.n)! });
        return cambiadas;
      });
    } catch {
      fallidas.push(productoId);
    }
    onAvance?.(++hechos, total);
  }
  if (fallidas.length) return { error: `${fallidas.length} producto(s) no se pudieron ${modo === 'aplicar' ? 'aplicar' : 'regresar'}. Revisa la conexión y toca Continuar: lo ya hecho no se repite.`, aplicadas, fallidas };
  // d) Ubicadas de más pendientes: al aplicar se cierran; al deshacer, vuelven a pendientes.
  const ahora = new Date().toISOString();
  let deMas: string[] = corte.deMasCerradas ?? [];
  if (modo === 'aplicar') {
    const pendientes = (await leerDeMasPendientes(db)).filter(d => d.productoId && d.tipo !== 'sin_alta' && !d.tallaNueva && !esTallaNueva(d.varianteId));
    // Al continuar un corte, se suman a las que ya se habían cerrado (para poder deshacer todas).
    deMas = [...new Set([...deMas, ...pendientes.map(d => d.id)])];
    for (let i = 0; i < pendientes.length; i += 400) {
      const b = writeBatch(db);
      pendientes.slice(i, i + 400).forEach(d => b.update(doc(db, COL_DE_MAS, d.id), { estado: 'cerrada_por_conteo', resueltaPor: perfil.nombre, resueltaEn: ahora, motivo: `Cerrada por conteo físico ${fecha} (la existencia no cambió por esto)` }));
      await b.commit();
    }
  } else {
    for (let i = 0; i < deMas.length; i += 400) {
      const b = writeBatch(db);
      for (const id of deMas.slice(i, i + 400)) {
        const s = await getDoc(doc(db, COL_DE_MAS, id));
        if (s.exists() && s.data().estado === 'cerrada_por_conteo') b.update(doc(db, COL_DE_MAS, id), { estado: 'pendiente', resueltaPor: null, resueltaEn: null, motivo: null });
      }
      await b.commit();
    }
  }
  // e) Estado del corte y auditoría (con authUid).
  const t = corte.totales;
  await runTransaction(db, async tx => {
    tx.update(doc(db, COL_CORTES, corteId), modo === 'aplicar'
      ? { estado: 'aplicado', aplicadoEn: ahora, deMasCerradas: deMas }
      : { estado: 'deshecho', deshechoPor: perfil.nombre, deshechoEn: ahora });
    const texto = modo === 'aplicar'
      ? `Existencia igualada a lo contado (corte ${fecha}): suben ${t.suben.variantes} variante(s) (+${t.suben.piezas} pzas), bajan ${t.bajan.variantes} (−${t.bajan.piezas} pzas), iguales ${t.iguales}. ${deMas.length} ubicada(s) de más cerradas por conteo. Corte ${corteId}.`
      : `Se deshizo la igualación de existencia del corte ${fecha} (${corteId}).`;
    const reg = nuevoRegistroActividad(perfil, 'stock', modo === 'aplicar' ? 'igualar_existencia' : 'deshacer_igualar_existencia', conOrigen(texto, equipo), equipo);
    tx.set(doc(db, 'auditoria', reg.id), reg);
  });
  return { error: null, aplicadas, fallidas };
}
