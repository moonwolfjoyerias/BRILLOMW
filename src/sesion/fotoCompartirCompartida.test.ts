// Compartir → agregar foto con la cuenta compartida de Staff: pide quién lo
// hace (como cualquier otra acción que guarda), queda a su nombre y, si
// cancela, no se guarda nada. Usa la puerta real (datos/firestore.ts) sobre
// un Firestore de mentira: nada sale a Firebase.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const docs = new Map<string, Record<string, unknown>>();
vi.mock('../piloto', () => ({ PILOTO: false }));
vi.mock('../firebase', () => ({ app: {}, db: {}, auth: {} }));
vi.mock('firebase/firestore', async importOriginal => {
  const original = await importOriginal<Record<string, unknown>>();
  const ref = (path: string) => ({ path, id: path.split('/').pop() });
  const snap = (r: { path: string }) => ({ exists: () => docs.has(r.path), data: () => structuredClone(docs.get(r.path)) });
  const poner = (r: { path: string }, d: Record<string, unknown>) => { docs.set(r.path, structuredClone(d)); };
  return {
    ...original,
    doc: (_db: unknown, c: string, id: string) => ref(`${c}/${id}`),
    getDoc: async (r: { path: string }) => snap(r),
    setDoc: async (r: { path: string }, d: Record<string, unknown>) => poner(r, d),
    writeBatch: () => {
      const ops: (() => void)[] = [];
      const b = { set: (r: { path: string }, d: Record<string, unknown>) => { ops.push(() => poner(r, d)); return b; }, delete: (r: { path: string }) => { ops.push(() => docs.delete(r.path)); return b; }, commit: async () => ops.forEach(f => f()) };
      return b;
    },
    runTransaction: async (_db: unknown, fn: (tx: unknown) => Promise<unknown>) => {
      const ops: (() => void)[] = [];
      const tx = {
        get: async (r: { path: string }) => snap(r),
        // mergeFields del resumen: aquí basta con guardar el documento.
        set: (r: { path: string }, d: Record<string, unknown>) => { ops.push(() => poner(r, d)); return tx; },
        delete: (r: { path: string }) => { ops.push(() => docs.delete(r.path)); return tx; }
      };
      const res = await fn(tx);
      ops.forEach(f => f());
      return res;
    },
    deleteField: () => 'BORRAR'
  };
});

const I = await import('../datos/identidad');
const { correrEnvio } = await import('../vistas/Modal');
const { agregarFotoAlCompartir } = await import('../pagina/guardarProducto');
const { normalizarProducto } = await import('../pagina/producto');
import type { PerfilUsuario } from './perfil';

const TIENDA: PerfilUsuario = { uid: 'uid-tienda', usuario: 'tienda', nombre: 'Aria', rol: 'staff', cuentaId: 'int-tienda' };
const LUPE = { uid: 'uid-lupe', usuario: 'lupe', nombre: 'Guadalupe Ríos' };
const PIEZA = { nombre: 'Anillo solo tienda', codigo: 'A-1', precioEtiqueta: 300, descuento: 60, material: 'plata', categoria: 'Anillos', mostrarEnCatalogo: false, fotosIds: [], variantes: [{ id: 'v1', color: '', talla: '', stock: 1, fotoId: null }] };

function compartida(respuesta: typeof LUPE | null) {
  const pedir = vi.fn(async () => respuesta);
  I.fijarSesionCompartida({ uid: TIENDA.uid, usuario: TIENDA.usuario, nombre: TIENDA.nombre });
  I.fijarPedirIdentidad(pedir);
  return pedir;
}
const guardar = () => correrEnvio(null, async () => {
  const r = await agregarFotoAlCompartir({} as never, normalizarProducto('p1', PIEZA), 'data:image/jpeg;base64,X', TIENDA, 'Tablet');
  return r.ok ? null : r.error;
});

beforeEach(() => { docs.clear(); I.reiniciarIdentidad(); docs.set('productos/p1', structuredClone(PIEZA)); });
afterEach(() => I.reiniciarIdentidad());

describe('agregar foto al compartir con la cuenta compartida', () => {
  it('pide quién lo hace una vez y lo guarda a su nombre', async () => {
    const pedir = compartida(LUPE);
    expect(await guardar()).toBeNull();
    expect(pedir).toHaveBeenCalledTimes(1);
    expect(docs.get('productos/p1')).toMatchObject({ mostrarEnCatalogo: false, ultimaAccion: { empleado: 'Guadalupe Ríos' } });
    const reg = [...docs.entries()].find(([k]) => k.startsWith('auditoria/'))![1];
    expect(reg).toMatchObject({ usuarioNombre: 'Guadalupe Ríos', cuentaCompartida: 'tienda' });
    expect(String(reg.descripcion)).toMatch(/^Foto agregada al compartir: Anillo solo tienda/);
  });

  it('si cancela "¿Quién hace esto?", no guarda nada ni muestra error', async () => {
    compartida(null);
    expect(await guardar()).toBeNull();
    expect(docs.get('productos/p1')).toEqual(PIEZA);
    expect([...docs.keys()]).toEqual(['productos/p1']);
  });
});
