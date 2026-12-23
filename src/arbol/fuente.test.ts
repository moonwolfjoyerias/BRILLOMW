// Fuente del árbol: SOLO la Firebase de MW (brilloArbol/arbol y meta). Nunca
// se lee ni se escribe mi-equipo; sin brilloArbol/arbol no se guarda nada.
// Firestore se reemplaza por una base en memoria.
import { describe, expect, it, vi } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const falsa = vi.hoisted(() => {
  type Bd = { nombre: string; docs: Map<string, Record<string, unknown>>; fallaEscribir?: boolean; sinPermiso?: boolean };
  type Ref = { bd: Bd; path: string };
  const nueva = (nombre: string): Bd => ({ nombre, docs: new Map() });
  const snap = (d: Record<string, unknown> | undefined) => ({ exists: () => d !== undefined, data: () => d as Record<string, unknown> });
  const leer = async (ref: Ref) => {
    if (ref.bd.sinPermiso && ref.path.startsWith('brilloArbol/')) throw Object.assign(new Error('Missing or insufficient permissions.'), { code: 'permission-denied' });
    return snap(ref.bd.docs.get(ref.path));
  };
  /** set con { merge: true } junta los campos, como Firestore. */
  const poner = (ref: Ref, d: Record<string, unknown>, op?: { merge?: boolean }) => {
    ref.bd.docs.set(ref.path, op?.merge ? { ...(ref.bd.docs.get(ref.path) ?? {}), ...d } : d);
  };
  /** Todas las bases que se tocaron (para revisar que no haya otra además de la de MW). */
  const tocadas = new Set<string>();
  return { nueva, leer, snap, poner, tocadas };
});

// Resúmenes de equipo: se reemplaza el programador para ver cuándo se llama y que un error no rompa el guardado.
const resumenes = vi.hoisted(() => ({ llamadas: [] as unknown[][], falla: false }));
vi.mock('./resumenEquipo', () => ({
  TIPOS_CONFIG_RESUMEN: ['plan', 'rango', 'comision'],
  programarResumenes: (...a: unknown[]) => {
    resumenes.llamadas.push(a);
    if (resumenes.falla) throw new Error('resúmenes rotos');
  }
}));
vi.mock('../firebase', () => ({ db: falsa.nueva('mw-real') }));
vi.mock('../datos/firestore', () => ({
  doc: (bd: { nombre: string }, col: string, id: string) => { falsa.tocadas.add(bd.nombre); return { bd, path: `${col}/${id}` }; },
  getDoc: (ref: never) => falsa.leer(ref),
  onSnapshot: () => () => undefined,
  serverTimestamp: () => 'AHORA',
  setDoc: async (ref: never, d: Record<string, unknown>, op?: { merge?: boolean }) => {
    if ((ref as { bd: { fallaEscribir?: boolean } }).bd.fallaEscribir) throw Object.assign(new Error('unavailable'), { code: 'unavailable' });
    falsa.poner(ref, d, op);
  },
  runTransaction: async (bd: { nombre: string; fallaEscribir?: boolean }, fn: (tx: unknown) => Promise<unknown>) => {
    falsa.tocadas.add(bd.nombre);
    const pendientes: [never, Record<string, unknown>, { merge?: boolean } | undefined][] = [];
    const r = await fn({ get: (ref: never) => falsa.leer(ref), set: (ref: never, d: Record<string, unknown>, op?: { merge?: boolean }) => { pendientes.push([ref, d, op]); } });
    if (bd.fallaEscribir && pendientes.length) throw Object.assign(new Error('unavailable'), { code: 'unavailable' });
    pendientes.forEach(([ref, d, op]) => falsa.poner(ref, d, op));
    return r;
  }
}));

import { conexionesBrillo, errorLecturaArbol, leerArbol, mensajeErrorArbol, modificarArbol, sinContrasenas, SIN_ARBOL_MW, SIN_CAMBIOS, SIN_PERMISO_ARBOL_MW, type Conexiones } from './fuente';
import { cambiarArbol, SIN_PERMISO_GUARDAR_ARBOL } from './acciones';
import { refrescarResumenes, refrescarResumenesPorConfig } from './fuente';
import { db as dbPortal } from '../firebase';
import { borradoSinCuenta } from './soloCuentas';
import { guardadoCambioLider, resumenCambioLider, MENSAJE_VINCULO_CAMBIO } from './personasArbol';
import { fijarPagado, leerMiembros, type Miembro } from './modelo';
import type { PerfilUsuario } from '../sesion/perfil';

const PERFIL = { uid: 'u', usuario: 'admin', nombre: 'Admin', rol: 'admin' } as PerfilUsuario;
const META = { lastTreeUpdate: '2026-11-30T10:00:00.000Z', lastPointsUpdate: '2026-12-01T10:00:00.000Z' };

function conexiones() {
  const c = { mw: falsa.nueva('mw') };
  return { c, con: c as unknown as Conexiones };
}
type Bases = ReturnType<typeof conexiones>['c'];

const lista = (bd: Bases['mw'], path: string) => leerMiembros(bd.docs.get(path)?.value);
const enMW = (c: Bases, miembros: Miembro[], meta = META) => {
  c.mw.docs.set('brilloArbol/arbol', { value: JSON.stringify(miembros), updatedAt: 'x' });
  c.mw.docs.set('brilloArbol/meta', { value: JSON.stringify(meta), updatedAt: 'x' });
};

const arbolEjemplo = (): Miembro[] => [
  { id: 'A', fullName: 'Ana Líder', leaderId: null, clientCode: 'MW0001', pointsHistory: { '2026-11': { p1: 2200, p2: 2000 } }, commissionPaid: { '2026-09': true } },
  { id: 'B', fullName: 'Bety', leaderId: 'A', clientCode: 'MW0002', pointsHistory: { '2026-11': { p1: 1800, p2: 900 } } }
];

/** Archivos de src/ que no son pruebas, con su ruta relativa. */
const SRC = join(__dirname, '..');
const archivos = (dir: string): string[] => readdirSync(dir).flatMap(n => {
  const p = join(dir, n);
  return statSync(p).isDirectory() ? archivos(p) : /\.(tsx?|css)$/.test(n) && !/\.test\.tsx?$/.test(n) ? [p] : [];
});
const codigo = () => archivos(SRC).map(p => ({ ruta: relative(SRC, p).replace(/\\/g, '/'), texto: readFileSync(p, 'utf8') }));
/** Líneas de código (sin comentarios). */
const lineasDeCodigo = (texto: string) => texto.split('\n').filter(l => !/^\s*(\/\/|\*|\/\*)/.test(l));

describe('quitar contraseñas', () => {
  it('la copia no tiene viewPassword; todo lo demás queda igual', () => {
    const m: Miembro = { id: 'x', fullName: 'Equis', leaderId: 'L', clientCode: 'MW9', pointsHistory: { '2026-11': { p1: 600, p2: 0 } }, viewPassword: 'secreta', password: 'otra' };
    const [copia] = sinContrasenas([m]);
    expect(copia).toEqual({ id: 'x', fullName: 'Equis', leaderId: 'L', clientCode: 'MW9', pointsHistory: { '2026-11': { p1: 600, p2: 0 } } });
    expect(m.viewPassword).toBe('secreta'); // no toca la original
  });

  it('en la Firebase de MW nunca se guarda una contraseña, aunque el cambio la ponga o ya estuviera', async () => {
    const { c, con } = conexiones();
    enMW(c, [{ ...arbolEjemplo()[0], viewPassword: 'vieja' }, arbolEjemplo()[1]]);
    await modificarArbol(l => { l[1].viewPassword = 'nueva'; return null; }, {}, con);
    expect(c.mw.docs.get('brilloArbol/arbol')!.value).not.toMatch(/viewPassword|nueva|vieja/);
  });
});

describe('leer y guardar en la Firebase de MW', () => {
  it('lee la lista y la meta de brilloArbol', async () => {
    const { c, con } = conexiones();
    enMW(c, arbolEjemplo());
    const r = await leerArbol(con);
    expect(r.miembros.map(m => m.id)).toEqual(['A', 'B']);
    expect(r.meta).toEqual(META);
  });

  it('guarda el cambio y la meta en brilloArbol', async () => {
    const { c, con } = conexiones();
    enMW(c, arbolEjemplo());
    const r = await modificarArbol(l => { l[0].fullName = 'Ana en MW'; return null; }, { meta: m => { m.lastTreeUpdate = '2026-12-04T00:00:00.000Z'; } }, con);
    expect(r).toEqual({ escrito: true });
    expect(lista(c.mw, 'brilloArbol/arbol')[0].fullName).toBe('Ana en MW');
    expect(JSON.parse(String(c.mw.docs.get('brilloArbol/meta')!.value))).toEqual({ ...META, lastTreeUpdate: '2026-12-04T00:00:00.000Z' });
  });

  it('si brilloArbol/meta todavía no existe, se crea con la fecha del cambio (Codex P1)', async () => {
    const { c, con } = conexiones();
    c.mw.docs.set('brilloArbol/arbol', { value: JSON.stringify(arbolEjemplo()) });
    expect(c.mw.docs.has('brilloArbol/meta')).toBe(false);
    await modificarArbol(l => { l[0].fullName = 'Ana'; return null; }, { meta: m => { m.lastTreeUpdate = '2026-12-04T10:00:00.000Z'; } }, con);
    expect(JSON.parse(String(c.mw.docs.get('brilloArbol/meta')!.value))).toEqual({ lastTreeUpdate: '2026-12-04T10:00:00.000Z', lastPointsUpdate: null });
    // Y por cambiarArbol (puntos): también queda lastPointsUpdate.
    c.mw.docs.delete('brilloArbol/meta');
    expect(await cambiarArbol(c.mw as never, l => { l[1].fullName = 'Bety 2'; }, 'puntos', PERFIL, 'Caja 1', { accion: 'puntos', descripcion: 'x' }, { conexiones: con })).toEqual({ ok: true });
    expect(JSON.parse(String(c.mw.docs.get('brilloArbol/meta')!.value)).lastPointsUpdate).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });

  it('SIN_CAMBIOS no escribe', async () => {
    const { c, con } = conexiones();
    enMW(c, arbolEjemplo());
    const antes = c.mw.docs.get('brilloArbol/arbol');
    expect(await modificarArbol(() => SIN_CAMBIOS, {}, con)).toEqual({ escrito: false });
    expect(c.mw.docs.get('brilloArbol/arbol')).toBe(antes);
  });

  it('cambiarArbol: pagar una comisión queda en MW y en Actividad', async () => {
    const { c, con } = conexiones();
    enMW(c, arbolEjemplo());
    const r = await cambiarArbol(c.mw as never, l => fijarPagado(l, 'A', '2026-11', true), 'pagos', PERFIL, 'Caja 1', { accion: 'pagar', descripcion: 'x' }, { conexiones: con });
    expect(r).toEqual({ ok: true });
    expect(lista(c.mw, 'brilloArbol/arbol').find(m => m.id === 'A')!.commissionPaid).toEqual({ '2026-09': true, '2026-11': true });
  });
});

describe('sin brilloArbol/arbol no se guarda nada', () => {
  it('si no existe: error "No se pudo leer el árbol de MW" y no se crea', async () => {
    const { c, con } = conexiones();
    await expect(modificarArbol(l => { l.push({ id: 'nueva', fullName: 'N', leaderId: null }); return null; }, { meta: m => { m.lastTreeUpdate = 'x'; } }, con)).rejects.toThrow(SIN_ARBOL_MW);
    expect(SIN_ARBOL_MW).toBe('No se pudo leer el árbol de MW');
    expect(c.mw.docs.size).toBe(0);
    await expect(leerArbol(con)).rejects.toThrow(SIN_ARBOL_MW);
  });

  it('cambiarArbol enseña el error y no deja registro en Actividad', async () => {
    const { c, con } = conexiones();
    const r = await cambiarArbol(c.mw as never, l => { l[0].fullName = 'x'; }, 'arbol', PERFIL, 'Caja 1', { accion: 'a', descripcion: 'x' }, { conexiones: con });
    expect(r).toEqual({ ok: false, error: SIN_ARBOL_MW });
    expect(c.mw.docs.size).toBe(0);
  });

  it('sin permiso para leer: dice que es de permisos (no "no existe"), conserva el código y no guarda nada (Codex P1)', async () => {
    const { c, con } = conexiones();
    enMW(c, arbolEjemplo());
    c.mw.sinPermiso = true;
    const antes = JSON.stringify([...c.mw.docs]);
    const err = await modificarArbol(l => { l[0].fullName = 'x'; return null; }, {}, con).catch(e => e);
    expect(err.message).toBe(SIN_PERMISO_ARBOL_MW);
    expect(err.message).toMatch(/^No se pudo leer el árbol de MW: tu cuenta no tiene permiso/);
    expect(err.code).toBe('permission-denied');
    expect(err.cause).toBeInstanceOf(Error);
    await expect(leerArbol(con)).rejects.toMatchObject({ message: SIN_PERMISO_ARBOL_MW, code: 'permission-denied' });
    expect(JSON.stringify([...c.mw.docs])).toBe(antes);
    // La pantalla también enseña el motivo de permisos, no "Revisa la conexión".
    expect(await cambiarArbol(c.mw as never, l => { l[0].fullName = 'x'; }, 'arbol', PERFIL, 'Caja 1', { accion: 'a', descripcion: 'x' }, { conexiones: con })).toEqual({ ok: false, error: SIN_PERMISO_ARBOL_MW });
  });

  it('un error de red al leer sigue siendo SIN_ARBOL_MW (con la causa), no de permisos', () => {
    const red = Object.assign(new Error('Failed to get document because the client is offline.'), { code: 'unavailable' });
    const e = errorLecturaArbol(red);
    expect(e.message).toBe(SIN_ARBOL_MW);
    expect(e.code).toBe('unavailable');
    expect(e.cause).toBe(red);
    expect(mensajeErrorArbol(red)).toBe(`${SIN_ARBOL_MW}. Revisa la conexión.`);
    expect(mensajeErrorArbol(Object.assign(new Error('Missing or insufficient permissions.'), { code: 'permission-denied' }))).toBe(SIN_PERMISO_ARBOL_MW);
  });

  it('se puede leer pero no escribir: "no tiene permiso para guardar", no "revisa la conexión"', async () => {
    const { c, con } = conexiones();
    enMW(c, arbolEjemplo());
    const antes = JSON.stringify([...c.mw.docs]);
    const original = c.mw.docs.set.bind(c.mw.docs);
    c.mw.docs.set = (k: string, v: Record<string, unknown>) => { if (k.startsWith('brilloArbol/')) throw Object.assign(new Error('Missing or insufficient permissions.'), { code: 'permission-denied' }); return original(k, v); };
    expect(await cambiarArbol(c.mw as never, l => { l[0].fullName = 'x'; }, 'arbol', PERFIL, 'Caja 1', { accion: 'a', descripcion: 'x' }, { conexiones: con })).toEqual({ ok: false, error: SIN_PERMISO_GUARDAR_ARBOL });
    c.mw.docs.set = original;
    expect(JSON.stringify([...c.mw.docs])).toBe(antes);
  });

  it.each([['texto vacío', ''], ['otro tipo', 42], ['JSON dañado', '{no es json'], ['sin value', undefined]])('con %s no se guarda nada', async (_n, valor) => {
    const { c, con } = conexiones();
    c.mw.docs.set('brilloArbol/arbol', valor === undefined ? {} : { value: valor });
    await expect(modificarArbol(l => { l.push({ id: 'nueva', fullName: 'N', leaderId: null }); return null; }, {}, con)).rejects.toThrow(SIN_ARBOL_MW);
    expect(c.mw.docs.get('brilloArbol/arbol')).toEqual(valor === undefined ? {} : { value: valor });
    expect(c.mw.docs.size).toBe(1);
  });

  it('un árbol vacío ([]) sí se puede leer y guardar', async () => {
    const { c, con } = conexiones();
    c.mw.docs.set('brilloArbol/arbol', { value: '[]' });
    await modificarArbol(l => { l.push({ id: 'n', fullName: 'N', leaderId: null }); return null; }, {}, con);
    expect(lista(c.mw, 'brilloArbol/arbol').map(m => m.id)).toEqual(['n']);
  });
});

describe('cambios del árbol desde las pantallas', () => {
  const arbolLider = (): Miembro[] => [
    { id: 'R', fullName: 'Rosa', leaderId: null, portalPersonaId: 'pR' },
    { id: 'L', fullName: 'Lidia', leaderId: 'R', portalPersonaId: 'pL' },
    { id: 'A', fullName: 'Ana', leaderId: 'L', portalPersonaId: 'pA' },
    { id: 'Z', fullName: 'ZOE H', leaderId: 'R', portalPersonaId: 'pZ' }
  ];
  const ctasLider = new Map(['pR:Rosa', 'pL:Lidia', 'pA:Ana', 'pZ:Zoe Herrera'].map(x => {
    const [id, nombre] = x.split(':');
    return [id, { id, nombre, usuario: id.toUpperCase(), activa: true }];
  }));
  const guardarLider = async (c: Bases, con: Conexiones, reciente: Miembro[]) => {
    const r = resumenCambioLider(arbolLider(), 'L', 'pZ', ctasLider);
    if (typeof r === 'string') throw new Error(r);
    c.mw.docs.set('brilloArbol/arbol', { value: JSON.stringify(reciente) });
    const antes = new Map([...c.mw.docs].map(([k, v]) => [k, JSON.stringify(v)]));
    const g = guardadoCambioLider(r);
    const res = await cambiarArbol(c.mw as never, g.cambiar, 'arbol', PERFIL, 'Caja 1', { accion: g.accion, descripcion: g.descripcion }, { conexiones: con });
    const igual = JSON.stringify([...new Map([...c.mw.docs].map(([k, v]) => [k, JSON.stringify(v)]))]) === JSON.stringify([...antes]);
    return { res, igual };
  };

  it('cambiar líder: si reasignarLider da error en el árbol más reciente, no se guarda nada (ni Actividad)', async () => {
    const { c, con } = conexiones();
    // Mientras tanto alguien movió a Zoe debajo de Ana: ahora sería un ciclo.
    const { res, igual } = await guardarLider(c, con, arbolLider().map(m => (m.id === 'Z' ? { ...m, leaderId: 'A' } : m)));
    expect(res).toEqual({ ok: false, error: 'No puedes elegir a alguien de su propio equipo como su nuevo líder (crearía un ciclo).' });
    expect(igual).toBe(true);
    expect([...c.mw.docs.keys()].some(k => k.startsWith('auditoria/'))).toBe(false);
  });

  it('cambiar líder: si la cuenta elegida ya no está con la misma persona en el árbol más reciente, no se guarda nada', async () => {
    const { c, con } = conexiones();
    // Mientras tanto le quitaron la cuenta pZ a Zoe y se la pusieron a Rosa.
    const { res, igual } = await guardarLider(c, con, arbolLider().map(m => (m.id === 'Z' ? { ...m, portalPersonaId: undefined } : m.id === 'R' ? { ...m, portalPersonaId: 'pZ' } : m)));
    expect(res).toEqual({ ok: false, error: MENSAJE_VINCULO_CAMBIO('Zoe Herrera') });
    expect(igual).toBe(true);
    expect([...c.mw.docs.keys()].some(k => k.startsWith('auditoria/'))).toBe(false);
  });

  it('cambiar líder sin error: se guarda con reasignarLider (id del miembro) y queda en Actividad', async () => {
    const { c, con } = conexiones();
    const { res } = await guardarLider(c, con, arbolLider());
    expect(res).toMatchObject({ ok: true });
    const l = lista(c.mw, 'brilloArbol/arbol');
    expect(l.find(m => m.id === 'L')!.leaderId).toBe('Z');
    expect(l.find(m => m.id === 'A')!.leaderId).toBe('L');
    const act = [...c.mw.docs.entries()].find(([k]) => k.startsWith('auditoria/'))?.[1];
    expect(act).toMatchObject({ accion: 'cambiar_lider' });
    expect(String(act?.descripcion)).toContain('Árbol: Lidia ahora depende de Zoe Herrera (en el árbol: ZOE H)');
  });

  it('borrar sin cuenta: un solo guardado; Actividad con los nombres y códigos borrados', async () => {
    const { c, con } = conexiones();
    const arbol: Miembro[] = [
      { id: 'R', fullName: 'Rosa', leaderId: null, clientCode: 'MW1', portalPersonaId: 'pR' },
      { id: 'S', fullName: 'Sara', leaderId: 'R', clientCode: '010' },
      { id: 'A', fullName: 'Ana', leaderId: 'S', clientCode: 'MW3', portalPersonaId: 'pA' }
    ];
    c.mw.docs.set('brilloArbol/arbol', { value: JSON.stringify(arbol) });
    const cuentas = new Map(['pR', 'pA'].map(id => [id, { id, nombre: id, usuario: id, activa: true }]));
    const b = borradoSinCuenta(['S'], new Map(), cuentas);
    expect(await cambiarArbol(c.mw as never, b.cambiar, 'arbol', PERFIL, 'Caja 1', { accion: 'borrar_sin_cuenta', descripcion: b.descripcion }, { conexiones: con })).toMatchObject({ ok: true });
    const l = lista(c.mw, 'brilloArbol/arbol');
    expect(l.map(m => m.id)).toEqual(['R', 'A']);
    expect(l.find(m => m.id === 'A')!.leaderId).toBe('R');
    const act = [...c.mw.docs.entries()].filter(([k]) => k.startsWith('auditoria/')).map(([, v]) => v);
    expect(act).toHaveLength(1);
    expect(act[0]).toMatchObject({ accion: 'borrar_sin_cuenta' });
    expect(String(act[0].descripcion)).toContain('Árbol: se borraron 1 persona(s) sin cuenta: Sara (010)');
  });

  it('borrar sin cuenta: si hay error no se guarda nada (ni Actividad)', async () => {
    const { c, con } = conexiones();
    const arbol: Miembro[] = [
      { id: 'R', fullName: 'Rosa', leaderId: null, portalPersonaId: 'pR' },
      { id: 'S', fullName: 'Sara', leaderId: 'R', portalPersonaId: 'pS' }
    ];
    c.mw.docs.set('brilloArbol/arbol', { value: JSON.stringify(arbol) });
    const antes = JSON.stringify([...c.mw.docs]);
    // Sara ya tiene cuenta en el árbol más reciente: nadie se puede borrar → error.
    const cuentas = new Map(['pR', 'pS'].map(id => [id, { id, nombre: id, usuario: id, activa: true }]));
    const b = borradoSinCuenta(['S'], new Map(), cuentas);
    const r = await cambiarArbol(c.mw as never, b.cambiar, 'arbol', PERFIL, 'Caja 1', { accion: 'borrar_sin_cuenta', descripcion: b.descripcion }, { conexiones: con });
    expect(r).toEqual({ ok: false, error: 'No se borró a nadie: Sara (ya tiene cuenta).' });
    expect(JSON.stringify([...c.mw.docs])).toBe(antes);
  });
});

describe('BRILLO nunca usa mi-equipo', () => {
  it('fuente.ts solo toca la Firebase de MW (ni lee ni escribe otra base)', async () => {
    falsa.tocadas.clear();
    const { c, con } = conexiones();
    enMW(c, arbolEjemplo());
    await leerArbol(con);
    await modificarArbol(l => { l[0].fullName = 'Z'; return null; }, { meta: () => undefined }, con);
    await modificarArbol(() => null, {}, conexionesBrillo()).catch(() => undefined);
    expect([...falsa.tocadas].sort()).toEqual(['mw', 'mw-real']);
    expect(Object.keys(conexionesBrillo())).toEqual(['mw']);
  });

  it('fuente.ts no menciona mi-equipo, gala ni team-tree en su código', () => {
    const texto = readFileSync(join(SRC, 'arbol/fuente.ts'), 'utf8');
    expect(lineasDeCodigo(texto).filter(l => /mi-?equipo|gala|team-tree|arbolEquipo|dbEquipo|appEquipo/i.test(l))).toEqual([]);
  });

  it('ningún archivo de src/ se conecta a mi-equipo (gala-mw-2026, arbolEquipo, team-tree, dbEquipo)', () => {
    const usan = codigo().filter(f => lineasDeCodigo(f.texto).some(l => /gala-mw-2026|\bdbEquipo\b|\bappEquipo\b|['"]arbolEquipo['"]|team-tree/.test(l))).map(f => f.ruta);
    expect(usan).toEqual([]);
  });

  // El respaldo (Configuración → Respaldo) solo copia estas colecciones tal
  // cual al archivo; no las usa para ningún cálculo.
  const SOLO_RESPALDO = 'respaldo/colecciones.ts';

  it('solo arbol/fuente.ts usa los documentos del árbol (brilloArbol)', () => {
    const usan = codigo().filter(f => f.ruta !== 'arbol/fuente.ts' && f.ruta !== SOLO_RESPALDO && /['"]brilloArbol['"]/.test(f.texto)).map(f => f.ruta);
    expect(usan).toEqual([]);
  });

  it('el historial congelado de mi-equipo no se usa para ningún cálculo', () => {
    const usan = codigo().filter(f => !f.ruta.endsWith('.css') && f.ruta !== SOLO_RESPALDO && lineasDeCodigo(f.texto).some(l => /historialMiEquipo|historial-mi-equipo/i.test(l))).map(f => f.ruta);
    expect(usan).toEqual([]);
  });
});

describe('resúmenes de equipo después de guardar', () => {
  /** Conexiones como las de la app: mw es `db` (la base real, donde están personas/ y el portal). */
  function conexionesApp() {
    const mw = dbPortal as unknown as Bases['mw'];
    mw.docs.clear();
    mw.sinPermiso = false;
    const c = { mw };
    return { c, con: c as unknown as Conexiones };
  }

  it('se programan después de guardar con éxito, en `db`, con lo que se guardó', async () => {
    const { c, con } = conexionesApp();
    enMW(c, arbolEjemplo());
    resumenes.llamadas.length = 0;
    await modificarArbol(l => { l[0].fullName = 'Ana en MW'; return null; }, {}, con);
    expect(resumenes.llamadas).toHaveLength(1);
    expect(resumenes.llamadas[0][0]).toBe(dbPortal);      // la misma base que usa "Recalcular resúmenes"
    expect(resumenes.llamadas[0][1]).toBe(c.mw.docs.get('brilloArbol/arbol')!.value);
    await modificarArbol(() => SIN_CAMBIOS, {}, con);
    expect(resumenes.llamadas).toHaveLength(1);           // sin cambios: nada
    await modificarArbol(() => 'error del cambio', {}, con).catch(() => undefined);
    expect(resumenes.llamadas).toHaveLength(1);           // el cambio falló: nada
  });

  it('sin brilloArbol/arbol no se guarda y no se programan resúmenes', async () => {
    const { con } = conexionesApp();
    resumenes.llamadas.length = 0;
    await expect(modificarArbol(() => null, {}, con)).rejects.toThrow(SIN_ARBOL_MW);
    expect(resumenes.llamadas).toHaveLength(0);
  });

  it('con otra base (pruebas) no se programan resúmenes', async () => {
    const { c, con } = conexiones();
    enMW(c, arbolEjemplo());
    resumenes.llamadas.length = 0;
    expect(await modificarArbol(l => { l[0].fullName = 'Otra base'; return null; }, {}, con)).toEqual({ escrito: true });
    expect(resumenes.llamadas).toHaveLength(0);
  });

  it('si los resúmenes fallan, el guardado del árbol (y la venta) sigue bien; solo console.warn', async () => {
    const { c, con } = conexionesApp();
    enMW(c, arbolEjemplo());
    resumenes.falla = true;
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      expect(await modificarArbol(l => { l[0].fullName = 'Ana guardada'; return null; }, {}, con)).toEqual({ escrito: true });
      expect(lista(c.mw, 'brilloArbol/arbol')[0].fullName).toBe('Ana guardada');
      expect(await cambiarArbol(c.mw as never, l => { l[1].fullName = 'Bety'; }, 'puntos', PERFIL, 'Caja 1', { accion: 'puntos', descripcion: 'x' }, { conexiones: con })).toEqual({ ok: true });
      expect(warn).toHaveBeenCalled();
    } finally {
      resumenes.falla = false;
      warn.mockRestore();
    }
  });

  it('Admin cambia una regla de rango, plan o comisión: se programan con el árbol guardado', async () => {
    const { c, con } = conexionesApp();
    resumenes.llamadas.length = 0;
    await refrescarResumenesPorConfig('rango', con);
    expect(resumenes.llamadas).toHaveLength(0);           // no hay árbol
    enMW(c, arbolEjemplo());
    for (const tipo of ['rango', 'plan', 'comision']) await refrescarResumenesPorConfig(tipo, con);
    expect(resumenes.llamadas).toHaveLength(3);
    expect(resumenes.llamadas[0]).toEqual([dbPortal, c.mw.docs.get('brilloArbol/arbol')!.value]);
    await refrescarResumenesPorConfig('constancia', con);  // no cambia rangos ni comisiones
    expect(resumenes.llamadas).toHaveLength(3);
    const otra = conexiones();                             // otra base: nada
    enMW(otra.c, arbolEjemplo());
    await refrescarResumenesPorConfig('rango', otra.con);
    expect(resumenes.llamadas).toHaveLength(3);
  });

  it('refrescarResumenes (cuentas de personas/ cambiaron): programa con el árbol guardado; sin árbol u otra base, nada', async () => {
    const { c, con } = conexionesApp();
    resumenes.llamadas.length = 0;
    await refrescarResumenes(con);
    expect(resumenes.llamadas).toHaveLength(0);
    enMW(c, arbolEjemplo());
    await refrescarResumenes(con);
    expect(resumenes.llamadas).toEqual([[dbPortal, c.mw.docs.get('brilloArbol/arbol')!.value]]);
    const otra = conexiones();
    enMW(otra.c, arbolEjemplo());
    await refrescarResumenes(otra.con);
    expect(resumenes.llamadas).toHaveLength(1);
  });
});
