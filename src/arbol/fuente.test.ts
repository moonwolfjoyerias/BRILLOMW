// Fuente del árbol: interruptor mi-equipo / Firebase de MW, contraseñas,
// espejo a mi-equipo y la mudanza. Firestore se reemplaza por una base en
// memoria (dos "proyectos": mw y equipo).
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
  return { nueva, leer, snap, poner };
});

vi.mock('../firebase', () => ({ db: falsa.nueva('mw-real'), dbEquipo: falsa.nueva('equipo-real') }));
vi.mock('../datos/firestore', () => ({
  doc: (bd: unknown, col: string, id: string) => ({ bd, path: `${col}/${id}` }),
  getDoc: (ref: never) => falsa.leer(ref),
  onSnapshot: () => () => undefined,
  serverTimestamp: () => 'AHORA',
  setDoc: async (ref: never, d: Record<string, unknown>, op?: { merge?: boolean }) => {
    if ((ref as { bd: { fallaEscribir?: boolean } }).bd.fallaEscribir) throw Object.assign(new Error('unavailable'), { code: 'unavailable' });
    falsa.poner(ref, d, op);
  },
  runTransaction: async (bd: { fallaEscribir?: boolean }, fn: (tx: unknown) => Promise<unknown>) => {
    const pendientes: [never, Record<string, unknown>, { merge?: boolean } | undefined][] = [];
    const r = await fn({ get: (ref: never) => falsa.leer(ref), set: (ref: never, d: Record<string, unknown>, op?: { merge?: boolean }) => { pendientes.push([ref, d, op]); } });
    if (bd.fallaEscribir && pendientes.length) throw Object.assign(new Error('unavailable'), { code: 'unavailable' });
    pendientes.forEach(([ref, d, op]) => falsa.poner(ref, d, op));
    return r;
  }
}));

import {
  compararArboles,
  conContrasenasDe,
  estadoVisible,
  leerArbol,
  modificarArbol,
  mudarArbol,
  origenActual,
  revisarMudanza,
  sinContrasenas,
  AVISO_ESPEJO,
  MARCA_MUDADO,
  SIN_PERMISO_MW,
  YA_MUDADO,
  type Conexiones
} from './fuente';
import { cambiarArbol } from './acciones';
import { borradoSinCuenta } from './soloCuentas';
import { guardadoCambioLider, resumenCambioLider, MENSAJE_VINCULO_CAMBIO } from './personasArbol';
import { comisionesDelMes, fijarPagado, fijarRangoManual, leerMiembros, lideres, rangoDelMes, type Miembro } from './modelo';
import type { PerfilUsuario } from '../sesion/perfil';

const PERFIL = { uid: 'u', usuario: 'admin', nombre: 'Admin', rol: 'admin' } as PerfilUsuario;
const MESES = ['2026-08', '2026-09', '2026-10', '2026-11', '2026-12'];

function conexiones() {
  const c = { mw: falsa.nueva('mw'), equipo: falsa.nueva('equipo') };
  return { c, con: c as unknown as Conexiones };
}
type Bases = ReturnType<typeof conexiones>['c'];

const lista = (bd: Bases['mw'], path: string) => leerMiembros(bd.docs.get(path)?.value);
const enEquipo = (c: Bases, miembros: Miembro[], meta = { lastTreeUpdate: '2026-11-30T10:00:00.000Z', lastPointsUpdate: '2026-12-01T10:00:00.000Z' }) => {
  c.equipo.docs.set('arbolEquipo/team-tree-v2', { value: JSON.stringify(miembros), updatedAt: 'x' });
  c.equipo.docs.set('arbolEquipo/team-tree-meta', { value: JSON.stringify(meta), updatedAt: 'x' });
};

/** Árbol de ejemplo: dos líderes con equipo, puntos de agosto a diciembre, rangos manuales, pagos y contraseñas. */
function arbolEjemplo(): Miembro[] {
  const pts = (base: number) => Object.fromEntries(MESES.map((mk, i) => [mk, { p1: base + i * 150, p2: i === 4 ? null : base + i * 100 }]));
  const l: Miembro[] = [
    { id: 'A', fullName: 'Ana Líder', leaderId: null, clientCode: 'MW0001', joinedAt: '2025-01-10', pointsHistory: pts(2200), viewPassword: 'ana123', manualRank: { '2026-10': 'oro' }, commissionPaid: { '2026-09': true }, commissionTracking: { '2026-09': 'SPEI-1' } },
    { id: 'B', fullName: 'Bety Líder', leaderId: 'A', clientCode: 'MW0002', pointsHistory: pts(1800), viewPassword: 'bety' }
  ];
  for (let i = 1; i <= 7; i++) {
    l.push({ id: `a${i}`, fullName: `Directa A${i}`, leaderId: 'A', pointsHistory: pts(900 + i * 120), ...(i === 3 ? { viewPassword: 'x3' } : {}) });
    l.push({ id: `a${i}n`, fullName: `Nieta A${i}`, leaderId: `a${i}`, pointsHistory: pts(400 + i * 60) });
  }
  for (let i = 1; i <= 5; i++) l.push({ id: `b${i}`, fullName: `Directa B${i}`, leaderId: 'B', pointsHistory: pts(700 + i * 200), portalPersonaId: `p${i}` });
  return l;
}

describe('quitar contraseñas', () => {
  it('la copia no tiene viewPassword; todo lo demás queda igual', () => {
    const m: Miembro = { id: 'x', fullName: 'Equis', leaderId: 'L', clientCode: 'MW9', pointsHistory: { '2026-11': { p1: 600, p2: 0 } }, viewPassword: 'secreta', password: 'otra' };
    const [copia] = sinContrasenas([m]);
    expect(copia).not.toHaveProperty('viewPassword');
    expect(copia).not.toHaveProperty('password');
    expect(copia).toEqual({ id: 'x', fullName: 'Equis', leaderId: 'L', clientCode: 'MW9', pointsHistory: { '2026-11': { p1: 600, p2: 0 } } });
    expect(m.viewPassword).toBe('secreta'); // no toca la original
  });

  it('compararArboles ignora contraseñas y detecta diferencias', () => {
    const a = arbolEjemplo();
    expect(compararArboles(a, sinContrasenas(a))).toBeNull();
    const b = sinContrasenas(a);
    b[3] = { ...b[3], fullName: 'Otra' };
    expect(compararArboles(a, b)).toMatch(/no coinciden/);
    expect(compararArboles(a, b.slice(1))).toMatch(/número de personas/);
  });
});

describe('interruptor', () => {
  it('sin brilloArbol/arbol la fuente es mi-equipo (y ahí se guarda)', async () => {
    const { c, con } = conexiones();
    enEquipo(c, arbolEjemplo());
    expect(await origenActual(con)).toBe('mi-equipo');
    const r = await modificarArbol(l => { l[0].fullName = 'Ana Cambiada'; return null; }, {}, con);
    expect(r).toEqual({ escrito: true, origen: 'mi-equipo', aviso: null });
    expect(lista(c.equipo, 'arbolEquipo/team-tree-v2')[0].fullName).toBe('Ana Cambiada');
    expect(lista(c.equipo, 'arbolEquipo/team-tree-v2')[0].viewPassword).toBe('ana123');
    expect(c.mw.docs.size).toBe(0);
  });

  it('con brilloArbol/arbol la fuente es la Firebase de MW', async () => {
    const { c, con } = conexiones();
    enEquipo(c, arbolEjemplo());
    c.mw.docs.set('brilloArbol/arbol', { value: JSON.stringify(sinContrasenas(arbolEjemplo())) });
    expect(await origenActual(con)).toBe('mw');
    const r = await modificarArbol(l => { l[0].fullName = 'Ana en MW'; return null; }, {}, con);
    expect(r.origen).toBe('mw');
    expect(lista(c.mw, 'brilloArbol/arbol')[0].fullName).toBe('Ana en MW');
    expect((await leerArbol(con)).origen).toBe('mw');
  });

  it('si la cuenta aún no puede leer brilloArbol (reglas sin publicar), sigue en mi-equipo', async () => {
    const { c, con } = conexiones();
    enEquipo(c, arbolEjemplo());
    c.mw.sinPermiso = true;
    expect(await origenActual(con)).toBe('mi-equipo');
    expect((await modificarArbol(() => null, {}, con)).origen).toBe('mi-equipo');
  });

  it('en la Firebase de MW nunca se guarda una contraseña, aunque el cambio la ponga', async () => {
    const { c, con } = conexiones();
    c.mw.docs.set('brilloArbol/arbol', { value: JSON.stringify(sinContrasenas(arbolEjemplo())) });
    await modificarArbol(l => { l[0].viewPassword = 'nueva'; return null; }, {}, con);
    expect(c.mw.docs.get('brilloArbol/arbol')!.value).not.toMatch(/viewPassword|nueva/);
  });
});

describe('cuenta sin permiso para la Firebase de MW (Codex P1)', () => {
  it('después de mudar NO guarda en mi-equipo (el espejo lo borraría): da error claro', async () => {
    const { c, con } = conexiones();
    enEquipo(c, arbolEjemplo());
    expect((await mudarArbol(con)).ok).toBe(true);
    expect(c.equipo.docs.get('arbolEquipo/team-tree-meta')![MARCA_MUDADO]).toBe(true);
    const antes = c.equipo.docs.get('arbolEquipo/team-tree-v2');
    c.mw.sinPermiso = true;
    await expect(modificarArbol(l => { l[0].fullName = 'Se perdería'; return null; }, {}, con)).rejects.toThrow(SIN_PERMISO_MW);
    expect(c.equipo.docs.get('arbolEquipo/team-tree-v2')).toBe(antes);
    const r = await cambiarArbol(c.mw as never, l => { l[0].fullName = 'x'; }, 'arbol', PERFIL, 'Caja 1', { accion: 'a', descripcion: 'x' }, { conexiones: con });
    expect(r).toEqual({ ok: false, error: SIN_PERMISO_MW });
  });

  it('la contraseña (solo mi-equipo) sí se guarda aunque no pueda leer MW', async () => {
    const { c, con } = conexiones();
    enEquipo(c, arbolEjemplo());
    expect((await mudarArbol(con)).ok).toBe(true);
    c.mw.sinPermiso = true;
    const r = await modificarArbol(l => { l.find(m => m.id === 'b1')!.viewPassword = 'k'; return null; }, { destino: 'mi-equipo' }, con);
    expect(r.origen).toBe('mi-equipo');
  });

  it('el espejo y los guardados conservan la marca de mudado', async () => {
    const { c, con } = conexiones();
    enEquipo(c, arbolEjemplo());
    await mudarArbol(con);
    await modificarArbol(l => { l[0].fullName = 'Ana 2'; return null; }, { meta: m => { m.lastTreeUpdate = '2026-12-04T00:00:00.000Z'; } }, con);
    const meta = c.equipo.docs.get('arbolEquipo/team-tree-meta')!;
    expect(meta[MARCA_MUDADO]).toBe(true);
    expect(JSON.parse(String(meta.value)).lastTreeUpdate).toBe('2026-12-04T00:00:00.000Z');
  });

  it('si no se puede poner la marca, no se muda nada', async () => {
    const { c, con } = conexiones();
    enEquipo(c, arbolEjemplo());
    c.equipo.fallaEscribir = true;
    expect((await mudarArbol(con)).ok).toBe(false);
    expect(c.mw.docs.size).toBe(0);
  });
});

describe('al cambiar de fuente no se muestra la lista anterior (Codex P1)', () => {
  const META = { lastTreeUpdate: 'x', lastPointsUpdate: 'y' };
  const deEquipo = { origen: 'mi-equipo' as const, miembros: arbolEjemplo() };
  it('recién mudado, mientras llega la lista de MW: cargando (no la de mi-equipo)', () => {
    expect(estadoVisible('mw', deEquipo, { origen: 'mi-equipo', meta: META }, null)).toEqual({ estado: 'cargando' });
  });
  it('MW dañado: error, aunque haya lista vieja de mi-equipo', () => {
    expect(estadoVisible('mw', deEquipo, null, { origen: 'mw', mensaje: 'dañado' })).toEqual({ estado: 'error', mensaje: 'dañado' });
  });
  it('con la lista de MW: listo, y la meta de mi-equipo no se usa', () => {
    const r = estadoVisible('mw', { origen: 'mw', miembros: [] }, { origen: 'mi-equipo', meta: META }, null);
    expect(r).toEqual({ estado: 'listo', origen: 'mw', miembros: [], meta: { lastTreeUpdate: null, lastPointsUpdate: null } });
  });
  it('un error de la otra fuente no tapa la lista actual', () => {
    expect(estadoVisible('mi-equipo', deEquipo, null, { origen: 'mw', mensaje: 'x' })).toMatchObject({ estado: 'listo', origen: 'mi-equipo' });
  });
});

describe('árbol de MW dañado o vacío (Codex P1)', () => {
  it.each([['texto vacío', ''], ['otro tipo', 42], ['JSON dañado', '{no es json'], ['sin value', undefined]])('con %s no se guarda nada', async (_n, valor) => {
    const { c, con } = conexiones();
    enEquipo(c, arbolEjemplo());
    c.mw.docs.set('brilloArbol/arbol', valor === undefined ? {} : { value: valor });
    await expect(modificarArbol(l => { l.push({ id: 'nueva', fullName: 'N', leaderId: null }); return null; }, {}, con)).rejects.toThrow(/no se pudo leer/);
    expect(c.mw.docs.get('brilloArbol/arbol')).toEqual(valor === undefined ? {} : { value: valor });
    expect(lista(c.equipo, 'arbolEquipo/team-tree-v2')).toHaveLength(arbolEjemplo().length);
  });
});

describe('espejo a mi-equipo', () => {
  it('copia lo guardado en MW conservando el viewPassword que ya estaba en mi-equipo', async () => {
    const { c, con } = conexiones();
    enEquipo(c, arbolEjemplo());
    c.mw.docs.set('brilloArbol/arbol', { value: JSON.stringify(sinContrasenas(arbolEjemplo())) });
    const r = await modificarArbol(l => { l.find(m => m.id === 'B')!.fullName = 'Bety Nueva'; return null; }, { meta: m => { m.lastTreeUpdate = '2026-12-03T00:00:00.000Z'; } }, con);
    expect(r.aviso).toBeNull();
    const espejo = lista(c.equipo, 'arbolEquipo/team-tree-v2');
    expect(espejo.find(m => m.id === 'B')).toMatchObject({ fullName: 'Bety Nueva', viewPassword: 'bety' });
    expect(espejo.find(m => m.id === 'A')!.viewPassword).toBe('ana123');
    expect(espejo.find(m => m.id === 'a3')!.viewPassword).toBe('x3');
    expect(compararArboles(espejo, lista(c.mw, 'brilloArbol/arbol'))).toBeNull();
    expect(c.equipo.docs.get('arbolEquipo/team-tree-meta')!.value).toBe(c.mw.docs.get('brilloArbol/meta')!.value);
  });

  it('si el espejo falla, cambiarArbol regresa éxito con aviso y lo guardado en MW se queda', async () => {
    const { c, con } = conexiones();
    enEquipo(c, arbolEjemplo());
    c.mw.docs.set('brilloArbol/arbol', { value: JSON.stringify(sinContrasenas(arbolEjemplo())) });
    c.equipo.fallaEscribir = true;
    const r = await cambiarArbol(c.mw as never, l => fijarPagado(l, 'A', '2026-11', true), 'pagos', PERFIL, 'Caja 1', { accion: 'pagar', descripcion: 'x' }, { conexiones: con });
    expect(r).toEqual({ ok: true, aviso: AVISO_ESPEJO });
    expect(AVISO_ESPEJO).toBe('Se guardó, pero no se pudo copiar a mi-equipo.');
    expect(lista(c.mw, 'brilloArbol/arbol').find(m => m.id === 'A')!.commissionPaid).toEqual({ '2026-09': true, '2026-11': true });
    expect(lista(c.equipo, 'arbolEquipo/team-tree-v2').find(m => m.id === 'A')!.commissionPaid).toEqual({ '2026-09': true });
  });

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
    enEquipo(c, reciente);
    c.mw.docs.set('brilloArbol/arbol', { value: JSON.stringify(reciente) });
    const antes = new Map([...c.mw.docs, ...c.equipo.docs].map(([k, v]) => [k, JSON.stringify(v)]));
    const g = guardadoCambioLider(r);
    const res = await cambiarArbol(c.mw as never, g.cambiar, 'arbol', PERFIL, 'Caja 1', { accion: g.accion, descripcion: g.descripcion }, { conexiones: con });
    const igual = JSON.stringify([...new Map([...c.mw.docs, ...c.equipo.docs].map(([k, v]) => [k, JSON.stringify(v)]))]) === JSON.stringify([...antes]);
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
    enEquipo(c, arbol);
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
    enEquipo(c, arbol);
    c.mw.docs.set('brilloArbol/arbol', { value: JSON.stringify(arbol) });
    const antes = JSON.stringify([...c.mw.docs, ...c.equipo.docs]);
    // Sara ya tiene cuenta en el árbol más reciente: nadie se puede borrar → error.
    const cuentas = new Map(['pR', 'pS'].map(id => [id, { id, nombre: id, usuario: id, activa: true }]));
    const b = borradoSinCuenta(['S'], new Map(), cuentas);
    const r = await cambiarArbol(c.mw as never, b.cambiar, 'arbol', PERFIL, 'Caja 1', { accion: 'borrar_sin_cuenta', descripcion: b.descripcion }, { conexiones: con });
    expect(r).toEqual({ ok: false, error: 'No se borró a nadie: Sara (ya tiene cuenta).' });
    expect(JSON.stringify([...c.mw.docs, ...c.equipo.docs])).toBe(antes);
  });

  it('la contraseña (soloMiEquipo) se guarda solo en mi-equipo', async () => {
    const { c, con } = conexiones();
    enEquipo(c, arbolEjemplo());
    c.mw.docs.set('brilloArbol/arbol', { value: JSON.stringify(sinContrasenas(arbolEjemplo())) });
    const antesMW = c.mw.docs.get('brilloArbol/arbol');
    const r = await cambiarArbol(c.mw as never, l => { l.find(m => m.id === 'b2')!.viewPassword = 'nuevaB2'; }, 'pagos', PERFIL, 'Caja 1', { accion: 'contrasena_vista', descripcion: 'x' }, { soloMiEquipo: true, conexiones: con });
    expect(r.ok).toBe(true);
    expect(lista(c.equipo, 'arbolEquipo/team-tree-v2').find(m => m.id === 'b2')!.viewPassword).toBe('nuevaB2');
    expect(c.mw.docs.get('brilloArbol/arbol')).toBe(antesMW);
  });
});

describe('mudar el árbol', () => {
  it('copia sin contraseñas, verifica y no se puede repetir', async () => {
    const { c, con } = conexiones();
    const ejemplo = arbolEjemplo();
    enEquipo(c, ejemplo);
    const rev = await revisarMudanza(con);
    expect(rev).toMatchObject({ origen: 'mi-equipo', personas: ejemplo.length, conContrasena: 3, bloqueo: null });
    const r = await mudarArbol(con);
    expect(r).toEqual({ ok: true, personas: ejemplo.length, mensaje: `Árbol mudado y verificado: ${ejemplo.length} personas` });
    expect(c.mw.docs.get('brilloArbol/arbol')!.value).not.toMatch(/viewPassword/);
    expect(c.mw.docs.get('brilloArbol/meta')!.value).toBe(c.equipo.docs.get('arbolEquipo/team-tree-meta')!.value);
    // mi-equipo no se toca (conserva sus contraseñas).
    expect(lista(c.equipo, 'arbolEquipo/team-tree-v2').filter(m => m.viewPassword)).toHaveLength(3);
    expect(await mudarArbol(con)).toEqual({ ok: false, mensaje: YA_MUDADO });
  });

  it('no muda si pesa más de 700 KB', async () => {
    const { c, con } = conexiones();
    enEquipo(c, Array.from({ length: 4000 }, (_, i) => ({ id: `p${i}`, fullName: 'X'.repeat(200), leaderId: null })));
    const r = await mudarArbol(con);
    expect(r.ok).toBe(false);
    expect(r.mensaje).toMatch(/más de 700 KB/);
    expect(c.mw.docs.size).toBe(0);
  });
});

describe('mismos números de una fuente o de la otra', () => {
  it('rango y comisión de cada líder, agosto a diciembre de 2026', async () => {
    const { c, con } = conexiones();
    const ejemplo = arbolEjemplo();
    fijarRangoManual(ejemplo, 'B', '2026-12', 'plata');
    enEquipo(c, ejemplo);
    const calcular = (miembros: Miembro[]) => lideres(miembros).map(l => MESES.map(mk => ({
      lider: l.id,
      mk,
      rango: rangoDelMes(miembros, l.id, mk),
      comision: comisionesDelMes(miembros, l.id, mk)
    })));

    const deMiEquipo = await leerArbol(con);
    expect(deMiEquipo.origen).toBe('mi-equipo');
    expect((await mudarArbol(con)).ok).toBe(true);
    const deMW = await leerArbol(con);
    expect(deMW.origen).toBe('mw');
    expect(deMW.meta).toEqual(deMiEquipo.meta);

    const a = calcular(deMiEquipo.miembros);
    const b = calcular(deMW.miembros);
    expect(a.flat().length).toBe(lideres(deMiEquipo.miembros).length * MESES.length);
    expect(a.flat().some(x => (x.comision?.total ?? 0) > 0)).toBe(true);
    // Mismos rangos y comisiones (los objetos de la líder solo difieren en la contraseña).
    const sinClave = (x: unknown) => JSON.parse(JSON.stringify(x, (k, v) => (k === 'viewPassword' ? undefined : v)));
    expect(sinClave(a)).toEqual(sinClave(b));
    for (let i = 0; i < a.length; i++) for (let j = 0; j < MESES.length; j++) {
      expect(b[i][j].rango.rango.key).toBe(a[i][j].rango.rango.key);
      expect(b[i][j].comision?.total).toBe(a[i][j].comision?.total);
    }
  });
});

describe('una sola puerta al árbol', () => {
  it('solo arbol/fuente.ts usa dbEquipo o los documentos del árbol', () => {
    const SRC = join(__dirname, '..');
    const archivos = (dir: string): string[] => readdirSync(dir).flatMap(n => {
      const p = join(dir, n);
      return statSync(p).isDirectory() ? archivos(p) : /\.tsx?$/.test(n) && !/\.test\.tsx?$/.test(n) ? [p] : [];
    });
    const usan = archivos(SRC)
      .map(p => relative(SRC, p).replace(/\\/g, '/'))
      .filter(p => p !== 'arbol/fuente.ts' && p !== 'firebase.ts')
      .filter(p => /\bdbEquipo\b|['"]arbolEquipo['"]|team-tree-v2['"]|['"]brilloArbol['"]/.test(readFileSync(join(SRC, p), 'utf8')));
    expect(usan).toEqual([]);
  });

  it('conContrasenasDe solo pone las contraseñas que ya estaban', () => {
    const r = conContrasenasDe([{ id: 'a', fullName: 'A', leaderId: null }, { id: 'z', fullName: 'Z', leaderId: null, viewPassword: 'no' }], [{ id: 'a', fullName: 'A', leaderId: null, viewPassword: 'si' }]);
    expect(r).toEqual([{ id: 'a', fullName: 'A', leaderId: null, viewPassword: 'si' }, { id: 'z', fullName: 'Z', leaderId: null }]);
  });
});
