// "Armar respaldo": lee de Firestore todas las colecciones de la lista, por
// páginas, y regresa el objeto Respaldo (sin cifrar ni guardar). Guardar el
// archivo va aparte (respaldo/guardar.ts), para que el programa de escritorio
// pueda usar esta misma función cada noche y guardar en su propia carpeta.
//
// Solo lee. Lo único que escribe es el registro en auditoria (registrarRespaldo).
import {
  collection, doc, documentId, getCountFromServer, getDoc, getDocs, limit, orderBy, query, setDoc, startAfter,
  type DocumentSnapshot, type Firestore, type Query, type QuerySnapshot
} from '../datos/firestore';
import { conOrigen, nuevoRegistroActividad } from '../pagina/actividad';
import type { PerfilUsuario } from '../sesion/perfil';
import { coleccionesDelRespaldo, type ColeccionRespaldo } from './colecciones';
import { aPlano, VERSION_FORMATO, type DocRespaldo, type Respaldo } from './formato';

export const TAMANO_PAGINA = 300;

export interface Avance {
  /** Colección que se está leyendo (1 de N). */
  indice: number;
  total: number;
  etiqueta: string;
  leidos: number;
  /** Cuántos hay en esa colección (si se pudo contar). */
  deTotal: number | null;
}

export interface OpcionesArmar {
  incluirFotos: boolean;
  perfil: Pick<PerfilUsuario, 'usuario' | 'nombre' | 'rol'>;
  versionBrillo: string;
  proyecto: string;
  alAvanzar?: (a: Avance) => void;
  /** Para cancelar a medio camino. */
  señal?: AbortSignal;
  ahora?: () => Date;
}

const pausa = () => new Promise<void>(r => setTimeout(r, 0));
const mensaje = (e: unknown) => {
  const code = String((e as { code?: string })?.code ?? '');
  if (/permission/i.test(code)) return 'Sin permiso para leer esta colección.';
  return (e as Error)?.message || 'No se pudo leer.';
};

async function leerPorPaginas(db: Firestore, ruta: string, alLeer: (n: number) => void, señal?: AbortSignal): Promise<DocumentSnapshot[]> {
  const docs: DocumentSnapshot[] = [];
  let ultimo: DocumentSnapshot | null = null;
  for (;;) {
    if (señal?.aborted) throw new DOMException('Cancelado', 'AbortError');
    const base = collection(db, ruta);
    const q: Query = ultimo
      ? query(base, orderBy(documentId()), startAfter(ultimo), limit(TAMANO_PAGINA))
      : query(base, orderBy(documentId()), limit(TAMANO_PAGINA));
    const s: QuerySnapshot = await getDocs(q);
    docs.push(...s.docs);
    alLeer(docs.length);
    await pausa(); // deja respirar a la pantalla entre páginas
    if (s.docs.length < TAMANO_PAGINA) return docs;
    ultimo = s.docs[s.docs.length - 1];
  }
}

async function contar(db: Firestore, ruta: string): Promise<number | null> {
  try {
    return (await getCountFromServer(collection(db, ruta))).data().count;
  } catch {
    return null;
  }
}

async function leerColeccion(db: Firestore, c: ColeccionRespaldo, avisar: (leidos: number, deTotal: number | null) => void, señal?: AbortSignal) {
  const salida: Record<string, DocRespaldo[]> = {};
  if (c.soloDocs) {
    const docs: DocRespaldo[] = [];
    for (const id of c.soloDocs) {
      const s = await getDoc(doc(db, c.nombre, id));
      if (s.exists()) docs.push({ id: s.id, datos: aPlano(s.data()) });
      avisar(docs.length, c.soloDocs.length);
    }
    salida[c.nombre] = docs;
    return salida;
  }
  const deTotal = await contar(db, c.nombre);
  avisar(0, deTotal);
  const snaps = await leerPorPaginas(db, c.nombre, n => avisar(n, deTotal), señal);
  salida[c.nombre] = snaps.map(s => ({ id: s.id, datos: aPlano(s.data()) }));
  for (const sub of c.sub ?? []) {
    const clave = `${c.nombre}/*/${sub}`;
    const docs: DocRespaldo[] = [];
    for (const padre of snaps) {
      const hijos = await leerPorPaginas(db, `${c.nombre}/${padre.id}/${sub}`, () => undefined, señal);
      docs.push(...hijos.map(h => ({ id: `${padre.id}/${h.id}`, datos: aPlano(h.data()) })));
    }
    salida[clave] = docs;
  }
  return salida;
}

/** Lee todo y arma el respaldo (sin cifrar). Una colección que falla se anota en meta.errores y se sigue con las demás. */
export async function armarRespaldo(db: Firestore, o: OpcionesArmar): Promise<Respaldo> {
  const lista = coleccionesDelRespaldo(o.incluirFotos);
  const colecciones: Respaldo['colecciones'] = {};
  const errores: Record<string, string> = {};
  for (const [i, c] of lista.entries()) {
    const avisar = (leidos: number, deTotal: number | null) =>
      o.alAvanzar?.({ indice: i + 1, total: lista.length, etiqueta: c.etiqueta, leidos, deTotal });
    try {
      Object.assign(colecciones, await leerColeccion(db, c, avisar, o.señal));
    } catch (e) {
      if ((e as Error)?.name === 'AbortError') throw e;
      errores[c.nombre] = mensaje(e);
    }
  }
  const conteos = Object.fromEntries(Object.entries(colecciones).map(([n, d]) => [n, d.length]));
  return {
    meta: {
      formato: VERSION_FORMATO,
      fecha: (o.ahora?.() ?? new Date()).toISOString(),
      proyecto: o.proyecto,
      versionBrillo: o.versionBrillo,
      hechoPor: { usuario: o.perfil.usuario, nombre: o.perfil.nombre, rol: o.perfil.rol },
      incluyeFotos: o.incluirFotos,
      conteos,
      errores
    },
    colecciones
  };
}

/** Deja en auditoria quién bajó un respaldo y cuándo (nunca la contraseña). */
export async function registrarRespaldo(db: Firestore, perfil: PerfilUsuario, equipo: string, r: Respaldo): Promise<void> {
  const total = Object.values(r.meta.conteos).reduce((t, n) => t + n, 0);
  const texto = `Descargó un respaldo cifrado (${total.toLocaleString('es-MX')} documentos, ${Object.keys(r.meta.conteos).length} colecciones${r.meta.incluyeFotos ? ', con fotos' : ', sin fotos'})`;
  const reg = nuevoRegistroActividad(perfil, 'respaldo', 'descargar_respaldo', conOrigen(texto, equipo), equipo);
  await setDoc(doc(db, 'auditoria', reg.id), reg);
}
