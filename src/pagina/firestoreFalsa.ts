// Firestore falsa en memoria, solo para pruebas (vi.mock('../datos/firestore', () => firestoreFalsa)).
// Entiende doc/collection/query/where, getDoc/getDocs, setDoc (merge y
// mergeFields con rutas "a.b"), lotes, transacciones y deleteField.
type Datos = Record<string, unknown>;
const BORRAR = { __borrar: true };

export const datos = new Map<string, Datos>();
export const control = { commits: 0, fallarEnCommit: 0, escrituras: [] as string[] };
export function reiniciar() { datos.clear(); control.commits = 0; control.fallarEnCommit = 0; control.escrituras = []; }

type Ref = { path: string; id: string; col: string };
// Subcolecciones: doc(db, 'a', 'x', 'b', 'y') = a/x/b/y; collection(db, 'a', 'x', 'b') = a/x/b.
export const doc = (_db: unknown, ...partes: string[]): Ref => ({ path: partes.join('/'), id: partes[partes.length - 1], col: partes.slice(0, -1).join('/') });
export const collection = (_db: unknown, ...partes: string[]) => ({ col: partes.join('/') });
export const where = (f: string, op: string, v: unknown) => ({ f, op, v });
export const query = (c: { col: string }, ...w: { f: string; op: string; v: unknown }[]) => ({ col: c.col, w });
export const deleteField = () => BORRAR;

const leer = (o: Datos, ruta: string) => ruta.split('.').reduce<unknown>((x, k) => (x as Datos | undefined)?.[k], o);
function poner(o: Datos, ruta: string, v: unknown) {
  const ks = ruta.split('.');
  let x = o;
  ks.slice(0, -1).forEach(k => { x[k] = { ...((x[k] as Datos) ?? {}) }; x = x[k] as Datos; });
  if (v === BORRAR) delete x[ks[ks.length - 1]]; else x[ks[ks.length - 1]] = v;
}
const limpio = (o: unknown): unknown => (o && typeof o === 'object' && !Array.isArray(o) ? Object.fromEntries(Object.entries(o as Datos).filter(([, v]) => v !== BORRAR).map(([k, v]) => [k, limpio(v)])) : o);

function escribir(r: Ref, d: Datos, opc?: { merge?: boolean; mergeFields?: string[] }) {
  control.escrituras.push(r.path);
  const actual = structuredClone(datos.get(r.path) ?? {});
  if (opc?.mergeFields) { opc.mergeFields.forEach(c => poner(actual, c, leer(d, c))); datos.set(r.path, actual); }
  else if (opc?.merge) { Object.entries(d).forEach(([k, v]) => poner(actual, k, v)); datos.set(r.path, actual); }
  else datos.set(r.path, limpio(structuredClone(d)) as Datos);
}
const snap = (r: Ref) => ({ id: r.id, exists: () => datos.has(r.path), data: () => structuredClone(datos.get(r.path)) as Datos });

export const getDoc = async (r: Ref) => snap(r);
export async function getDocs(q: { col: string; w?: { f: string; op: string; v: unknown }[] }) {
  const nivel = q.col.split('/').length + 1;
  const docs = [...datos.keys()].filter(p => p.startsWith(q.col + '/') && p.split('/').length === nivel)
    .map(p => snap({ path: p, id: p.split('/').pop()!, col: q.col }))
    .filter(s => (q.w ?? []).every(w => {
      const v = leer(s.data(), w.f);
      if (w.op === 'array-contains') return Array.isArray(v) && v.includes(w.v);
      if (w.op === 'array-contains-any') return Array.isArray(v) && (w.v as unknown[]).some(x => v.includes(x));
      if (w.op === '>=') return (v as string | number) >= (w.v as string | number);
      if (w.op === '>') return (v as string | number) > (w.v as string | number);
      if (w.op === '<=') return (v as string | number) <= (w.v as string | number);
      if (w.op === '<') return (v as string | number) < (w.v as string | number);
      return w.op === '==' && v === w.v;
    }));
  return { docs, size: docs.length, empty: !docs.length };
}
export const setDoc = async (r: Ref, d: Datos, opc?: { merge?: boolean; mergeFields?: string[] }) => escribir(r, d, opc);

function pendientes() {
  const ops: (() => void)[] = [];
  const w = {
    set: (r: Ref, d: Datos, opc?: { merge?: boolean; mergeFields?: string[] }) => { ops.push(() => escribir(r, d, opc)); return w; },
    update: (r: Ref, d: Datos) => { ops.push(() => escribir(r, d, { merge: true })); return w; },
    delete: (r: Ref) => { ops.push(() => { control.escrituras.push(r.path); datos.delete(r.path); }); return w; }
  };
  return { w, ops };
}
export function writeBatch() {
  const { w, ops } = pendientes();
  return { ...w, commit: async () => {
    control.commits++;
    if (control.fallarEnCommit && control.commits === control.fallarEnCommit) throw Object.assign(new Error('falla de prueba'), { code: 'unavailable' });
    ops.forEach(f => f());
  } };
}
export async function runTransaction<T>(_db: unknown, fn: (tx: unknown) => Promise<T>): Promise<T> {
  const { w, ops } = pendientes();
  const r = await fn({ ...w, get: async (ref: Ref) => snap(ref) });
  ops.forEach(f => f());
  return r;
}
