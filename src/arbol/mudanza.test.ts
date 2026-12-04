// Mudanza del árbol sin contar nada doble: reglas sin publicar, mudanza
// doble, puntos que se escriben (no se suman) y mi-equipo que ya no cuenta
// después de mudar. Firestore se reemplaza por una base en memoria.
import { describe, expect, it, vi } from 'vitest';

const falsa = vi.hoisted(() => {
  type Bd = { nombre: string; docs: Map<string, Record<string, unknown>>; sinPermiso?: boolean; escrituras: number };
  type Ref = { bd: Bd; path: string };
  const nueva = (nombre: string): Bd => ({ nombre, docs: new Map(), escrituras: 0 });
  const snap = (path: string, d: Record<string, unknown> | undefined) => ({ id: path.split('/').pop(), exists: () => d !== undefined, data: () => d as Record<string, unknown> });
  const leer = async (ref: Ref) => {
    if (ref.bd.sinPermiso && ref.path.startsWith('brilloArbol/')) throw Object.assign(new Error('Missing or insufficient permissions.'), { code: 'permission-denied' });
    return snap(ref.path, ref.bd.docs.get(ref.path));
  };
  const poner = (ref: Ref, d: Record<string, unknown>, op?: { merge?: boolean }) => {
    if (ref.bd.sinPermiso && ref.path.startsWith('brilloArbol/')) throw Object.assign(new Error('Missing or insufficient permissions.'), { code: 'permission-denied' });
    ref.bd.escrituras++;
    ref.bd.docs.set(ref.path, op?.merge ? { ...(ref.bd.docs.get(ref.path) ?? {}), ...d } : d);
  };
  return { nueva, leer, snap, poner };
});

vi.mock('../firebase', () => ({ db: falsa.nueva('mw-real'), dbEquipo: falsa.nueva('equipo-real') }));
vi.mock('../datos/firestore', () => {
  type Bd = ReturnType<typeof falsa.nueva>;
  type Filtro = { campo: string; op: string; v: unknown };
  const cumple = (d: Record<string, unknown>, f: Filtro) => {
    const x = d[f.campo] as string;
    return f.op === '==' ? x === f.v : f.op === '>=' ? x >= (f.v as string) : f.op === '<' ? x < (f.v as string) : false;
  };
  const docsDe = (q: { bd: Bd; col: string; filtros?: Filtro[] }) => ({
    docs: [...q.bd.docs].filter(([p, d]) => p.startsWith(`${q.col}/`) && (q.filtros ?? []).every(f => cumple(d, f))).map(([p, d]) => falsa.snap(p, d))
  });
  return {
    doc: (bd: unknown, col: string, id: string) => ({ bd, path: `${col}/${id}` }),
    collection: (bd: unknown, col: string) => ({ bd, col }),
    where: (campo: string, op: string, v: unknown) => ({ campo, op, v }),
    query: (c: { bd: Bd; col: string }, ...filtros: Filtro[]) => ({ ...c, filtros }),
    getDocs: async (q: { bd: Bd; col: string; filtros?: Filtro[] }) => docsDe(q),
    getDoc: (ref: never) => falsa.leer(ref),
    onSnapshot: () => () => undefined,
    serverTimestamp: () => 'AHORA',
    setDoc: async (ref: never, d: Record<string, unknown>, op?: { merge?: boolean }) => falsa.poner(ref, d, op),
    updateDoc: async (ref: never, d: Record<string, unknown>) => falsa.poner(ref, d, { merge: true }),
    runTransaction: async (_bd: unknown, fn: (tx: unknown) => Promise<unknown>) => {
      const pendientes: [never, Record<string, unknown>, { merge?: boolean } | undefined][] = [];
      const r = await fn({ get: (ref: never) => falsa.leer(ref), set: (ref: never, d: Record<string, unknown>, op?: { merge?: boolean }) => { pendientes.push([ref, d, op]); } });
      pendientes.forEach(([ref, d, op]) => falsa.poner(ref, d, op));
      return r;
    }
  };
});

import { leerArbol, MARCA_MUDADO, mudarArbol, REGLAS_SIN_PUBLICAR, revisarMudanza, YA_MUDADO, type Conexiones } from './fuente';
import { leerMiembros, puntosDelMes, type Miembro } from './modelo';
import { sincronizarPuntos } from '../compras/sincronizar';
import type { Firestore } from '../datos/firestore';

function conexiones() {
  const c = { mw: falsa.nueva('mw'), equipo: falsa.nueva('equipo') };
  return { c, con: c as unknown as Conexiones, db: c.mw as unknown as Firestore };
}
type Bases = ReturnType<typeof conexiones>['c'];
const META = { lastTreeUpdate: '2026-11-30T10:00:00.000Z', lastPointsUpdate: '2026-12-01T10:00:00.000Z' };
const enEquipo = (c: Bases, miembros: Miembro[]) => {
  c.equipo.docs.set('arbolEquipo/team-tree-v2', { value: JSON.stringify(miembros), updatedAt: 'x' });
  c.equipo.docs.set('arbolEquipo/team-tree-meta', { value: JSON.stringify(META), updatedAt: 'x' });
};
const arbolMW = (c: Bases) => leerMiembros(c.mw.docs.get('brilloArbol/arbol')?.value);
const copiaDocs = (c: Bases) => JSON.stringify({ mw: [...c.mw.docs], equipo: [...c.equipo.docs] });

/** Árbol de mi-equipo con diciembre ya cargado (p1 = 1000) para Ana. */
function arbol(): Miembro[] {
  return [
    { id: 'L', fullName: 'Lidia Líder', leaderId: null, clientCode: 'MW0001', portalPersonaId: 'perL' },
    { id: 'A', fullName: 'Ana López', leaderId: 'L', clientCode: 'MW0002', portalPersonaId: 'perA', viewPassword: 'ana', pointsHistory: { '2026-11': { p1: 700, p2: 800 }, '2026-12': { p1: 1000, p2: null } } }
  ];
}

/** Compras de BRILLO de Ana en la quincena 1 de diciembre: 600 + 400 = 1000. */
function comprasAna(c: Bases) {
  c.mw.docs.set('personas/perA', { nombre: 'Ana', apellidos: 'López', usuario: 'MW0002' });
  c.mw.docs.set('comprasBrillo/vt__1', { tipo: 'venta', personaId: 'perA', estado: 'confirmada', fechaCuenta: '2026-12-03T18:00:00.000Z', normal: 600 });
  c.mw.docs.set('comprasBrillo/vt__2', { tipo: 'venta', personaId: 'perA', estado: 'confirmada', fechaCuenta: '2026-12-09T18:00:00.000Z', normal: 400 });
}
const AHORA = new Date('2026-12-10T18:00:00.000Z');

describe('reglas de brilloArbol sin publicar', () => {
  it('"Mudar árbol" no se deja usar y no escribe nada (ni la marca en mi-equipo)', async () => {
    const { c, con } = conexiones();
    enEquipo(c, arbol());
    c.mw.sinPermiso = true;
    expect((await revisarMudanza(con)).bloqueo).toBe(REGLAS_SIN_PUBLICAR);
    const antes = copiaDocs(c);
    expect(await mudarArbol(con)).toEqual({ ok: false, mensaje: REGLAS_SIN_PUBLICAR });
    expect(copiaDocs(c)).toBe(antes);
    expect(c.equipo.docs.get('arbolEquipo/team-tree-meta')![MARCA_MUDADO]).toBeUndefined();
  });

  it('con las reglas publicadas sí se puede mudar', async () => {
    const { c, con } = conexiones();
    enEquipo(c, arbol());
    expect((await revisarMudanza(con)).bloqueo).toBeNull();
    expect((await mudarArbol(con)).ok).toBe(true);
  });
});

describe('mudanza doble', () => {
  it('si brilloArbol/arbol ya existe, mudarArbol no escribe nada y regresa "El árbol ya se mudó"', async () => {
    const { c, con } = conexiones();
    enEquipo(c, arbol());
    c.mw.docs.set('brilloArbol/arbol', { value: JSON.stringify([{ id: 'X', fullName: 'Ya mudado', leaderId: null }]) });
    const antes = copiaDocs(c);
    const escrituras = c.mw.escrituras + c.equipo.escrituras;
    expect(await mudarArbol(con)).toEqual({ ok: false, mensaje: YA_MUDADO });
    expect(copiaDocs(c)).toBe(antes);
    expect(c.mw.escrituras + c.equipo.escrituras).toBe(escrituras);
  });
});

describe('puntos: sincronizarPuntos escribe el total de la quincena (no suma)', () => {
  it('árbol mudado con p1 = 1000 de mi-equipo + compras de BRILLO por 1000 → p1 = 1000, no 2000', async () => {
    const { c, con, db } = conexiones();
    enEquipo(c, arbol());
    expect((await mudarArbol(con)).ok).toBe(true);
    expect(puntosDelMes(arbolMW(c).find(m => m.id === 'A'), '2026-12')).toEqual({ p1: 1000, p2: null });
    comprasAna(c);
    const r = await sincronizarPuntos(db, '2026-12', { ahora: AHORA, conexiones: con });
    expect(r.ok).toBe(true);
    const ana = arbolMW(c).find(m => m.id === 'A')!;
    expect(puntosDelMes(ana, '2026-12')).toEqual({ p1: 1000, p2: null });
    expect(puntosDelMes(ana, '2026-11')).toEqual({ p1: 700, p2: 800 }); // noviembre no se toca
  });

  it('correr sincronizarPuntos dos veces seguidas deja el mismo número (y la segunda no reescribe el árbol)', async () => {
    const { c, con, db } = conexiones();
    enEquipo(c, arbol());
    await mudarArbol(con);
    comprasAna(c);
    await sincronizarPuntos(db, '2026-12', { ahora: AHORA, conexiones: con });
    const primera = c.mw.docs.get('brilloArbol/arbol')!.value;
    await sincronizarPuntos(db, '2026-12', { ahora: AHORA, conexiones: con });
    expect(c.mw.docs.get('brilloArbol/arbol')!.value).toBe(primera);
    expect(puntosDelMes(arbolMW(c).find(m => m.id === 'A'), '2026-12')).toEqual({ p1: 1000, p2: null });
  });

  it('con compras distintas a lo de mi-equipo, queda lo de BRILLO (se reemplaza, no se suma)', async () => {
    const { c, con, db } = conexiones();
    enEquipo(c, arbol());
    await mudarArbol(con);
    comprasAna(c);
    c.mw.docs.delete('comprasBrillo/vt__2');
    await sincronizarPuntos(db, '2026-12', { ahora: AHORA, conexiones: con });
    expect(puntosDelMes(arbolMW(c).find(m => m.id === 'A'), '2026-12')).toEqual({ p1: 600, p2: null });
  });

  it('puntos viejos en pointsMonthKey/pointsP1: después de sincronizar cuenta 1000, no 2000', async () => {
    const { c, con, db } = conexiones();
    const l = arbol();
    delete l[1].pointsHistory;
    Object.assign(l[1], { pointsMonthKey: '2026-12', pointsP1: 1000, pointsP2: null });
    enEquipo(c, l);
    await mudarArbol(con);
    comprasAna(c);
    await sincronizarPuntos(db, '2026-12', { ahora: AHORA, conexiones: con });
    expect(puntosDelMes(arbolMW(c).find(m => m.id === 'A'), '2026-12')).toEqual({ p1: 1000, p2: null });
  });
});

describe('ediciones en la página de mi-equipo después de mudar no cuentan', () => {
  it('árbol mudado + mi-equipo con un dato distinto → BRILLO usa el de la Firebase de MW', async () => {
    const { c, con, db } = conexiones();
    enEquipo(c, arbol());
    await mudarArbol(con);
    // Alguien edita directo en la página de mi-equipo: cambia el nombre, los
    // puntos y le pasa el vínculo de Ana a la líder.
    const editada = arbol();
    editada[0].fullName = 'Lidia CAMBIADA EN MI-EQUIPO';
    editada[0].portalPersonaId = 'perA';
    editada[1].portalPersonaId = null;
    editada[1].pointsHistory = { '2026-12': { p1: 9999, p2: null } };
    c.equipo.docs.set('arbolEquipo/team-tree-v2', { value: JSON.stringify(editada), updatedAt: 'y' });

    const leido = await leerArbol(con);
    expect(leido.origen).toBe('mw');
    expect(leido.miembros.find(m => m.id === 'L')!.fullName).toBe('Lidia Líder');
    expect(puntosDelMes(leido.miembros.find(m => m.id === 'A'), '2026-12')).toEqual({ p1: 1000, p2: null });

    // Los puntos se calculan sobre el árbol de MW (Ana sigue vinculada allí).
    comprasAna(c);
    c.mw.docs.delete('comprasBrillo/vt__2');
    await sincronizarPuntos(db, '2026-12', { ahora: AHORA, conexiones: con });
    const mw = arbolMW(c);
    expect(puntosDelMes(mw.find(m => m.id === 'A'), '2026-12')).toEqual({ p1: 600, p2: null });
    expect(puntosDelMes(mw.find(m => m.id === 'L'), '2026-12')).toBeNull();
    expect(mw.find(m => m.id === 'L')!.fullName).toBe('Lidia Líder');
    // Y la copia espejo pisa lo editado en mi-equipo con lo de MW.
    const equipo = leerMiembros(c.equipo.docs.get('arbolEquipo/team-tree-v2')!.value);
    expect(equipo.find(m => m.id === 'L')!.fullName).toBe('Lidia Líder');
    expect(equipo.find(m => m.id === 'A')!.viewPassword).toBe('ana');
  });
});
