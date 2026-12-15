// BRILLO sin trabarse: el cálculo de los resúmenes (en el worker o en la
// pantalla) da EXACTAMENTE lo mismo de siempre; el primer snapshot de
// personas/ no recalcula; una sola vuelta a la vez; al abrir solo si el árbol
// es más nuevo. Firestore de mentira: nada sale a Firebase.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const falsa = vi.hoisted(() => ({
  docs: new Map<string, Record<string, unknown>>(),
  oyente: null as null | ((s: unknown) => void),
  lecturasPersonas: 0
}));
vi.mock('../datos/firestore', () => {
  const doc = (_db: unknown, col: string, id: string) => ({ path: `${col}/${id}` });
  const snap = (path: string) => ({ exists: () => falsa.docs.has(path), data: () => structuredClone(falsa.docs.get(path)) });
  const batch = () => {
    const ops: (() => void)[] = [];
    const b = {
      set: (r: { path: string }, d: Record<string, unknown>, o?: { merge?: boolean }) => {
        ops.push(() => {
          if (!o?.merge) { falsa.docs.set(r.path, d); return; }
          const actual = { ...(falsa.docs.get(r.path) ?? {}) };
          for (const [k, v] of Object.entries(d)) { if (v === 'BORRAR') delete actual[k]; else actual[k] = v; }
          falsa.docs.set(r.path, actual);
        });
        return b;
      },
      commit: async () => ops.forEach(f => f())
    };
    return b;
  };
  return {
    doc,
    collection: (_db: unknown, col: string) => ({ col }),
    getDoc: async (r: { path: string }) => snap(r.path),
    getDocs: async (q: { col: string }) => {
      if (q.col === 'personas') falsa.lecturasPersonas++;
      const docs = [...falsa.docs.keys()].filter(k => k.startsWith(q.col + '/')).map(k => ({ id: k.split('/')[1], data: () => structuredClone(falsa.docs.get(k)) }));
      return { docs };
    },
    onSnapshot: (_q: unknown, f: (s: unknown) => void) => { falsa.oyente = f; return () => undefined; },
    setDoc: async () => undefined,
    deleteField: () => 'BORRAR',
    sistema: { writeBatch: batch, setDoc: async () => undefined }
  };
});
vi.mock('../firebase', () => ({ db: {} }));
vi.mock('../piloto', () => ({ PILOTO: false }));

const R = await import('./resumenEquipo');
const { calcularResumenes } = await import('./resumenEquipoCalculo');
const { usarConfiguracionPlan } = await import('./modelo');
import type { CuentaResumen } from './resumenEquipoCalculo';
import type { Miembro } from './modelo';

const db = {} as never;
const HOY = new Date(2026, 11, 15, 12);

/** Árbol de prueba: raíz, dos líneas y varios niveles, con puntos en varios meses y un rango manual. */
function arbol(): Miembro[] {
  const meses = ['2026-07', '2026-08', '2026-09', '2026-10', '2026-11', '2026-12'];
  const pts = (n: number) => Object.fromEntries(meses.map((mk, i) => [mk, { p1: 500 + n * 37 + i * 11, p2: 300 + n * 13 + i * 7 }]));
  const l: Miembro[] = [{ id: 'R', fullName: 'Raíz', leaderId: null, portalPersonaId: 'c-r', pointsHistory: pts(1) }];
  for (let i = 0; i < 3; i++) l.push({ id: `A${i}`, fullName: `Líder ${i}`, leaderId: 'R', portalPersonaId: `c-a${i}`, pointsHistory: pts(i + 2), ...(i === 0 ? { manualRank: { '2026-11': 'oro' } } : {}) } as Miembro);
  for (let i = 0; i < 12; i++) l.push({ id: `B${i}`, fullName: `Emprendedora ${i}`, leaderId: `A${i % 3}`, ...(i % 4 ? { portalPersonaId: `c-b${i}` } : {}), pointsHistory: pts(i + 5) });
  for (let i = 0; i < 8; i++) l.push({ id: `C${i}`, fullName: `Nivel 3 ${i}`, leaderId: `B${i}`, portalPersonaId: `c-c${i}`, pointsHistory: pts(i + 20) });
  return l;
}
function cuentas(l = arbol()): CuentaResumen[] {
  return l.filter(m => m.portalPersonaId).map(m => ({ id: m.portalPersonaId!, nombre: `Cuenta ${m.fullName}`, telefono: '444 000 0000' }));
}

beforeEach(() => { falsa.docs.clear(); falsa.oyente = null; falsa.lecturasPersonas = 0; R.cancelarResumenesProgramados(); R.invalidarCuentasResumen(); });
afterEach(() => { vi.useRealTimers(); usarConfiguracionPlan((_t, _p, d) => d); });

describe('(a) el cálculo del worker es idéntico al de siempre', () => {
  it('resumen por resumen y hash por hash (armarResumenes + recortarSiEsGrande + hashResumen)', () => {
    const l = arbol();
    const c = cuentas(l);
    const antes = R.armarResumenes(l, new Map(c.map(x => [x.id, x])), HOY).map(o => { const { resumen, recortado } = R.recortarSiEsGrande(o); return { resumen, recortado, hash: R.hashResumen(resumen) }; });
    const ahora = calcularResumenes(l, c, HOY);
    expect(ahora).toHaveLength(antes.length);
    ahora.forEach((x, i) => {
      expect(x.resumen).toEqual(antes[i].resumen);
      expect(x.hash).toBe(antes[i].hash);
      expect(x.recortado).toBe(antes[i].recortado);
      expect(x.personaId).toBe(antes[i].resumen.personaId);
    });
  });

  it('el archivo del worker calcula lo mismo, con la Configuración de la pantalla (rangos y % de comisión)', async () => {
    const versiones = [{ tipo: 'plan', parametro: 'activa_min_mes', valor: 999999, vigenteDesde: '2020-01-01' }] as never[];
    const l = arbol();
    const c = cuentas(l);
    const deSiempre = calcularResumenes(l, c, HOY).map(f => f.hash);
    // Lo que calcularía la pantalla con esa Configuración:
    usarConfiguracionPlan((t, p, d) => (t === 'plan' && p === 'activa_min_mes' ? 999999 : d));
    const esperado = calcularResumenes(l, c, HOY);
    usarConfiguracionPlan((_t, _p, d) => d);
    // El worker (con su `self` de mentira):
    const enviados: unknown[] = [];
    const yo = { onmessage: null as null | ((e: { data: unknown }) => void), postMessage: (m: unknown) => enviados.push(m) };
    vi.stubGlobal('self', yo);
    await import('./resumenEquipo.worker');
    yo.onmessage!({ data: { id: 7, miembros: l, cuentas: c, fecha: HOY.toISOString(), versiones } });
    vi.unstubAllGlobals();
    const r = enviados[0] as { id: number; ok: boolean; filas: typeof esperado };
    expect(r).toMatchObject({ id: 7, ok: true });
    expect(r.filas.map(f => f.hash)).toEqual(esperado.map(f => f.hash));
    expect(r.filas).toEqual(esperado);
    // y con la regla nueva el hash sí cambió respecto a la regla de siempre
    expect(r.filas.map(f => f.hash)).not.toEqual(deSiempre);
  });

  it('escribir lo calculado deja exactamente lo mismo que escribirResumenes', async () => {
    const l = arbol();
    const c = cuentas(l);
    await R.escribirResumenes(db, R.armarResumenes(l, new Map(c.map(x => [x.id, x])), HOY), { ahora: 'A' });
    const viaVieja = new Map(falsa.docs);
    falsa.docs.clear();
    await R.escribirCalculados(db, calcularResumenes(l, c, HOY), { ahora: 'A' });
    expect(new Map(falsa.docs)).toEqual(viaVieja);
  });
});

describe('(b) personas/: el primer snapshot no recalcula', () => {
  const snap = (o: Record<string, Record<string, unknown>>) => ({ docs: Object.entries(o).map(([id, d]) => ({ id, data: () => d })) });
  it('al abrir solo guarda la huella; un cambio de nombre sí recalcula (y olvida las cuentas en memoria)', async () => {
    falsa.docs.set('personas/c1', { nombre: 'Ana' });
    await R.leerCuentasConMemoria(db);
    expect(falsa.lecturasPersonas).toBe(1);
    const alCambiar = vi.fn();
    R.escucharCuentasParaResumenes(db, alCambiar);
    falsa.oyente!(snap({ c1: { nombre: 'Ana' } }));
    expect(alCambiar).not.toHaveBeenCalled();
    await R.leerCuentasConMemoria(db);
    expect(falsa.lecturasPersonas).toBe(1);                 // sigue en memoria
    falsa.oyente!(snap({ c1: { nombre: 'Ana María' } }));
    expect(alCambiar).toHaveBeenCalledTimes(1);
    await R.leerCuentasConMemoria(db);
    expect(falsa.lecturasPersonas).toBe(2);                 // se volvió a leer
  });
  it('las cuentas en memoria duran 10 minutos', async () => {
    falsa.docs.set('personas/c1', { nombre: 'Ana' });
    await R.leerCuentasConMemoria(db, 0);
    await R.leerCuentasConMemoria(db, R.MEMORIA_CUENTAS_MS - 1);
    expect(falsa.lecturasPersonas).toBe(1);
    await R.leerCuentasConMemoria(db, R.MEMORIA_CUENTAS_MS);
    expect(falsa.lecturasPersonas).toBe(2);
  });
});

describe('(c) una sola vuelta a la vez', () => {
  it('dos programaciones seguidas = una sola vuelta (con el árbol más nuevo)', async () => {
    vi.useFakeTimers();
    const trabajo = vi.fn(async () => undefined);
    R.programarResumenes(db, JSON.stringify([{ id: 'a', fullName: 'Uno', leaderId: null }]), trabajo, R.ESPERA_MS);
    await vi.advanceTimersByTimeAsync(30_000);
    R.programarResumenes(db, JSON.stringify([{ id: 'a', fullName: 'Dos', leaderId: null }]), trabajo, R.ESPERA_MS);
    await vi.advanceTimersByTimeAsync(R.ESPERA_MS - 1);
    expect(trabajo).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(trabajo).toHaveBeenCalledTimes(1);
    expect((trabajo.mock.calls[0] as unknown[])[1]).toEqual([expect.objectContaining({ fullName: 'Dos' })]);
  });

  it('una que llega a media vuelta = una vuelta más al terminar (nunca dos en paralelo)', async () => {
    vi.useFakeTimers();
    let terminar: () => void = () => undefined;
    let enCurso = 0;
    let maximo = 0;
    const trabajo = vi.fn(async () => {
      enCurso++; maximo = Math.max(maximo, enCurso);
      await new Promise<void>(r => { terminar = r; });
      enCurso--;
    });
    R.programarResumenes(db, JSON.stringify([{ id: 'a', fullName: 'Uno', leaderId: null }]), trabajo, 1000);
    await vi.advanceTimersByTimeAsync(1000);
    expect(trabajo).toHaveBeenCalledTimes(1);                // corre la primera
    R.programarResumenes(db, JSON.stringify([{ id: 'a', fullName: 'Dos', leaderId: null }]), trabajo, 1000);
    R.programarResumenes(db, JSON.stringify([{ id: 'a', fullName: 'Tres', leaderId: null }]), trabajo, 1000);
    await vi.advanceTimersByTimeAsync(1000);
    expect(trabajo).toHaveBeenCalledTimes(1);                // espera: ya hay una corriendo
    terminar();
    await vi.advanceTimersByTimeAsync(0);
    expect(trabajo).toHaveBeenCalledTimes(2);                // una vuelta más, con el árbol más nuevo
    expect((trabajo.mock.calls[1] as unknown[])[1]).toEqual([expect.objectContaining({ fullName: 'Tres' })]);
    terminar();
    await vi.advanceTimersByTimeAsync(0);
    expect(trabajo).toHaveBeenCalledTimes(2);
    expect(maximo).toBe(1);
  });
});

describe('(d) al abrir: solo si el árbol es más nuevo que el último cálculo', () => {
  const leer = (updatedAt: unknown) => async () => ({ texto: JSON.stringify([{ id: 'a', fullName: 'Uno', leaderId: null }]), updatedAt });
  it('si _arbolUpdatedAt es igual, no recalcula', async () => {
    falsa.docs.set('resumenEquipoMeta/hashes', { [R.LLAVE_ARBOL_UPDATED]: '1765800000000', 'c-1': 'h' });
    const trabajo = vi.fn(async () => undefined);
    expect(await R.revisarResumenesAlAbrir(db, trabajo, leer({ toMillis: () => 1765800000000 }))).toBe(false);
    expect(trabajo).not.toHaveBeenCalled();
  });
  it('si el árbol es más nuevo, recalcula una vez', async () => {
    falsa.docs.set('resumenEquipoMeta/hashes', { [R.LLAVE_ARBOL_UPDATED]: '1765800000000' });
    const trabajo = vi.fn(async () => undefined);
    expect(await R.revisarResumenesAlAbrir(db, trabajo, leer({ toMillis: () => 1765800099999 }))).toBe(true);
    await vi.waitFor(() => expect(trabajo).toHaveBeenCalledTimes(1));
  });
  it('se guarda _arbolUpdatedAt y nunca se toma como una persona (no se vacía ni se quita)', async () => {
    const l = arbol();
    const c = cuentas(l);
    await R.escribirCalculados(db, calcularResumenes(l, c, HOY), { ahora: 'A', arbolUpdatedAt: '111' });
    expect(falsa.docs.get('resumenEquipoMeta/hashes')![R.LLAVE_ARBOL_UPDATED]).toBe('111');
    expect(falsa.docs.has(`resumenEquipo/${R.LLAVE_ARBOL_UPDATED}`)).toBe(false);
    const r = await R.escribirCalculados(db, calcularResumenes(l, c, HOY), { ahora: 'A', arbolUpdatedAt: '222' });
    expect(r.vaciados).toBe(0);
    expect(r.escritos).toBe(0);
    expect(falsa.docs.get('resumenEquipoMeta/hashes')![R.LLAVE_ARBOL_UPDATED]).toBe('222');
    expect(falsa.docs.has(`resumenEquipo/${R.LLAVE_ARBOL_UPDATED}`)).toBe(false);
  });
});
