// Resumen por persona para el portal (resumenEquipo/{personaId}).
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// Firestore en memoria: cuenta los documentos escritos y los lotes.
const falsa = vi.hoisted(() => {
  const docs = new Map<string, Record<string, unknown>>();
  const lotes: number[] = [];
  /** Lo que regresa deleteField(): con merge, quita la llave (como Firestore). */
  const BORRAR = { borrar: true };
  const juntar = (antes: Record<string, unknown> | undefined, d: Record<string, unknown>) => {
    const r = { ...(antes ?? {}) };
    for (const [k, v] of Object.entries(d)) { if (v === BORRAR) delete r[k]; else r[k] = v; }
    return r;
  };
  /** El último oyente de onSnapshot (para simular cambios en personas/). */
  const oyente: { col?: string; f?: (s: { docs: { id: string; data: () => unknown }[] }) => void; cortado: boolean } = { cortado: false };
  return { docs, lotes, fallaLote: false, fallaLoteNumero: -1, BORRAR, juntar, oyente };
});
vi.mock('../datos/firestore', () => {
  const m = {
  doc: (_bd: unknown, col: string, id: string) => ({ path: `${col}/${id}` }),
  collection: (_bd: unknown, col: string) => ({ col }),
  deleteField: () => falsa.BORRAR,
  onSnapshot: (q: { col: string }, f: never) => { falsa.oyente.col = q.col; falsa.oyente.f = f; falsa.oyente.cortado = false; return () => { falsa.oyente.cortado = true; }; },
  getDoc: async (ref: { path: string }) => {
    const d = falsa.docs.get(ref.path);
    return { exists: () => d !== undefined, data: () => d };
  },
  getDocs: async (q: { col: string }) => ({
    docs: [...falsa.docs.entries()].filter(([k]) => k.startsWith(`${q.col}/`)).map(([k, v]) => ({ id: k.slice(q.col.length + 1), data: () => v }))
  }),
  setDoc: async (ref: { path: string }, d: Record<string, unknown>, op?: { merge?: boolean }) => {
    falsa.docs.set(ref.path, op?.merge ? falsa.juntar(falsa.docs.get(ref.path), d) : d);
  },
  writeBatch: () => {
    const ops: [string, Record<string, unknown>, boolean][] = [];
    return {
      set: (ref: { path: string }, d: Record<string, unknown>, op?: { merge?: boolean }) => { ops.push([ref.path, d, !!op?.merge]); },
      commit: async () => {
        if (falsa.fallaLote || falsa.lotes.length === falsa.fallaLoteNumero) throw new Error('unavailable');
        // Cuenta solo los resúmenes del lote (no el documento de hashes).
        falsa.lotes.push(ops.filter(([p]) => p.startsWith('resumenEquipo/')).length);
        ops.forEach(([p, d, merge]) => falsa.docs.set(p, merge ? falsa.juntar(falsa.docs.get(p), d) : d));
      }
    };
  }
  };
  // Las escrituras automáticas (sistema) van al mismo Firestore de mentira.
  return { ...m, sistema: { setDoc: m.setDoc, writeBatch: m.writeBatch } };
});

import {
  actualizarResumenes,
  armarResumenes,
  cancelarResumenesProgramados,
  escucharCuentasParaResumenes,
  huellaCuentas,
  cuentaResumenDe,
  fijarRegistroResumenes,
  registroParaCorrer,
  COL_RESUMEN,
  COL_RESUMEN_META,
  escribirResumenes,
  hashResumen,
  HASH_VACIO,
  programarResumenes,
  recortarSiEsGrande,
  bytesDe,
  MAX_BYTES,
  SIN_CUENTA,
  type CuentaResumen,
  type ResumenEquipo
} from './resumenEquipo';
import { comisionesDelMes, rangoDelMes, type Miembro } from './modelo';

const HOY = new Date(2026, 11, 4, 12);
const NOV = '2026-11';
const DIC = '2026-12';
const db = {} as never;

const pts = (p1: number, p2: number | null = p1) => ({ [NOV]: { p1, p2 }, [DIC]: { p1: Math.round(p1 / 2), p2: null } });

/**
 * Lía (líder, cuenta c-lia) con 6 directas de 2,000/2,000 en noviembre (logra
 * Plata en noviembre) y cada directa con una nieta. Una directa (d6) y una
 * nieta (d1n) no tienen cuenta. Lía cuelga de Rosa (cuenta c-rosa).
 */
function arbol(): Miembro[] {
  const l: Miembro[] = [
    { id: 'R', fullName: 'Rosa árbol', leaderId: null, portalPersonaId: 'c-rosa', pointsHistory: pts(600) },
    { id: 'L', fullName: 'Lia árbol', leaderId: 'R', portalPersonaId: 'c-lia', pointsHistory: pts(1500), viewPassword: 'secreta' }
  ];
  for (let i = 1; i <= 6; i++) {
    l.push({ id: `d${i}`, fullName: `Directa ${i}`, leaderId: 'L', portalPersonaId: i === 6 ? null : `c-d${i}`, pointsHistory: pts(2000), viewPassword: `pw${i}` });
    l.push({ id: `d${i}n`, fullName: `Nieta ${i}`, leaderId: `d${i}`, portalPersonaId: i === 1 ? null : `c-n${i}`, pointsHistory: pts(100, 50) });
  }
  l.push({ id: 'E', fullName: 'Emma árbol', leaderId: 'L', portalPersonaId: 'c-emma', pointsHistory: { [NOV]: { p1: 800, p2: 300 } } });
  // Sin cuenta: no lleva resumen.
  l.push({ id: 'X', fullName: 'Sin cuenta', leaderId: null, pointsHistory: pts(500) });
  return l;
}

function cuentas(): Map<string, CuentaResumen> {
  const m = new Map<string, CuentaResumen>();
  const poner = (id: string, nombre: string, telefono?: string) => m.set(id, { id, nombre, ...(telefono ? { telefono } : {}) });
  poner('c-rosa', 'Rosa Cuenta', '5550000000');
  poner('c-lia', 'Lía Cuenta', '5551111111');
  for (let i = 1; i <= 5; i++) poner(`c-d${i}`, `Directa Cuenta ${i}`, `55522222${i}0`);
  for (let i = 2; i <= 6; i++) poner(`c-n${i}`, `Nieta Cuenta ${i}`, `55533333${i}0`);
  poner('c-emma', 'Emma Cuenta', '5554444444');
  return m;
}

const de = (rs: ResumenEquipo[], id: string) => rs.find(r => r.personaId === id)!;

afterEach(() => {
  falsa.docs.clear();
  falsa.lotes.length = 0;
  falsa.fallaLote = false;
  falsa.fallaLoteNumero = -1;
  cancelarResumenesProgramados();
  fijarRegistroResumenes(undefined);
  vi.useRealTimers();
});

describe('armarResumenes', () => {
  it('uno por cada miembro con cuenta que existe (ni sin cuenta ni cuentas borradas)', () => {
    const c = cuentas();
    c.delete('c-n6');                                   // cuenta que ya no existe
    const rs = armarResumenes(arbol(), c, HOY);
    expect(rs.map(r => r.personaId).sort()).toEqual(['c-d1', 'c-d2', 'c-d3', 'c-d4', 'c-d5', 'c-emma', 'c-lia', 'c-n2', 'c-n3', 'c-n4', 'c-n5', 'c-rosa']);
  });

  it('emprendedora sin equipo: solo sus datos y miLider (con el nombre de la CUENTA de su líder)', () => {
    const emma = de(armarResumenes(arbol(), cuentas(), HOY), 'c-emma');
    expect(emma).toMatchObject({ personaId: 'c-emma', nombre: 'Emma Cuenta', version: 2, actualizado: HOY.toISOString(), miLider: { nombre: 'Lía Cuenta' } });
    expect(Object.keys(emma.miLider!)).toEqual(['nombre']);
    expect(emma.equipo).toBeUndefined();
    expect(emma.meses.map(m => m.mes)).toEqual([DIC, NOV]);
    expect(emma.meses[1]).toEqual({ mes: NOV, p1: 800, p2: 300, rango: { key: 'sinRango', nombre: 'Sin rango', manual: false } });
  });

  it('raíz: miLider null', () => {
    expect(de(armarResumenes(arbol(), cuentas(), HOY), 'c-rosa').miLider).toBeNull();
  });

  it('líder con 2 niveles: nombres de cuenta ("Sin cuenta" si no tiene), línea, su líder, y teléfono SOLO en línea 1', () => {
    const lia = de(armarResumenes(arbol(), cuentas(), HOY), 'c-lia');
    expect(lia.miLider).toEqual({ nombre: 'Rosa Cuenta' });
    const eq = lia.equipo!;
    expect(eq).toHaveLength(13);
    expect(eq.filter(x => x.linea === 1)).toHaveLength(7);
    expect(eq.filter(x => x.linea === 2)).toHaveLength(6);
    expect(eq.find(x => x.nombre === 'Directa Cuenta 1')).toMatchObject({ linea: 1, lider: 'Lía Cuenta', telefono: '5552222210' });
    // Directa sin cuenta: sale como "Sin cuenta" y sin teléfono.
    const sinCuenta = eq.filter(x => x.nombre === SIN_CUENTA);
    expect(sinCuenta.map(x => x.linea).sort()).toEqual([1, 2]);
    sinCuenta.forEach(x => expect(x.telefono).toBeUndefined());
    // Nietas (línea 2): nunca teléfono; su líder con el nombre de cuenta o "Sin cuenta".
    for (const x of eq.filter(y => y.linea === 2)) expect(x.telefono).toBeUndefined();
    expect(eq.find(x => x.nombre === 'Nieta Cuenta 6')!.lider).toBe(SIN_CUENTA);
    expect(eq.find(x => x.nombre === 'Nieta Cuenta 2')!.lider).toBe('Directa Cuenta 2');
    // Por mes: p1, p2, activa y calificada.
    expect(eq.find(x => x.nombre === 'Directa Cuenta 1')!.meses.find(m => m.mes === NOV)).toEqual({ mes: NOV, p1: 2000, p2: 2000, activa: true, calificada: { p1: true, p2: true } });
    expect(eq.find(x => x.nombre === 'Nieta Cuenta 2')!.meses.find(m => m.mes === NOV)).toEqual({ mes: NOV, p1: 100, p2: 50, activa: false, calificada: { p1: false, p2: false } });
  });

  it('el rango y la comisión de cada mes son EXACTAMENTE los de Plan MW (rangoDelMes / comisionesDelMes)', () => {
    const l = arbol();
    const lia = de(armarResumenes(l, cuentas(), HOY), 'c-lia');
    for (const mk of [NOV, DIC]) {
      const mes = lia.meses.find(m => m.mes === mk)!;
      const info = rangoDelMes(l, 'L', mk);
      const c = comisionesDelMes(l, 'L', mk)!;
      expect(mes.rango).toEqual({ key: c.rangoInfo.rango.key, nombre: c.rangoInfo.rango.label, manual: false });
      expect(mes.rangoLogrado).toEqual({ key: info.rango.key, nombre: info.rango.label });
      expect(mes).toMatchObject({ activas: info.activas, calificadas: info.calificadas, produccion: { p1: info.produccionP1, p2: info.produccionP2, total: info.produccion }, compraLider: { p1: info.compraP1, p2: info.compraP2 } });
      expect(mes.comision!.neta).toBeCloseTo(c.total, 2);
      expect(mes.comision!.p1.porLinea.map(x => x.linea)).toEqual(c.periodo1.resumenLineas.map(x => x.linea));
    }
    // Noviembre: logra Plata; diciembre se paga con Plata (logrado el mes anterior).
    expect(lia.meses.find(m => m.mes === NOV)!.rangoLogrado!.key).toBe('plata');
    const dic = lia.meses.find(m => m.mes === DIC)!;
    expect(dic.rango).toEqual({ key: 'plata', nombre: 'Plata', manual: false });
    // Comisión por línea: bruta, IVA y neta, y el total.
    const l1 = dic.comision!.p1.porLinea.find(x => x.linea === '1')!;
    expect(l1.bruta).toBeCloseTo(l1.iva + l1.neta, 2);
    expect(dic.comision!.bruta).toBeCloseTo(dic.comision!.iva + dic.comision!.neta, 2);
  });

  it('con rango manual en el mes: sale ese rango (manual: true), igual que en Plan MW', () => {
    const l = arbol();
    l.find(m => m.id === 'L')!.manualRank = { [DIC]: 'oro' };
    const dic = de(armarResumenes(l, cuentas(), HOY), 'c-lia').meses.find(m => m.mes === DIC)!;
    expect(dic.rango).toEqual({ key: 'oro', nombre: 'Oro', manual: true });
    expect(dic.comision!.neta).toBeCloseTo(comisionesDelMes(l, 'L', DIC)!.total, 2);
  });

  it('rango manual en un mes sin puntos en el árbol: ese mes también sale, con el rango y la comisión de Plan MW (Codex P2)', () => {
    const l = arbol();
    const OCT = '2026-10';
    l.find(m => m.id === 'L')!.manualRank = { [OCT]: 'plata' };
    const r = de(armarResumenes(l, cuentas(), HOY), 'c-lia');
    expect(r.meses.map(m => m.mes)).toEqual([DIC, NOV, OCT]);
    const oct = r.meses.find(m => m.mes === OCT)!;
    expect(oct.rango).toEqual({ key: 'plata', nombre: 'Plata', manual: true });
    expect(oct.rango.key).toBe(comisionesDelMes(l, 'L', OCT)!.rangoInfo.rango.key);
    expect(oct.comision?.neta ?? 0).toBeCloseTo(comisionesDelMes(l, 'L', OCT)?.total ?? 0, 2);
    // Un rango manual en un mes futuro no se cuela.
    l.find(m => m.id === 'L')!.manualRank = { '2027-02': 'oro' };
    expect(de(armarResumenes(l, cuentas(), HOY), 'c-lia').meses.map(m => m.mes)).toEqual([DIC, NOV]);
  });

  it('nunca lleva viewPassword, correo ni otros datos de la cuenta', () => {
    const c = cuentas();
    // Aunque la cuenta trajera más campos, solo se usan nombre y teléfono.
    c.set('c-lia', { ...c.get('c-lia')!, correo: 'lia@x.com', viewPassword: 'x' } as CuentaResumen);
    const texto = JSON.stringify(armarResumenes(arbol(), c, HOY));
    expect(texto).not.toMatch(/viewPassword|secreta|pw1|correo|lia@x\.com|password/i);
  });

  it('máximo los últimos 6 meses con puntos, sin meses futuros', () => {
    const l = arbol();
    const meses = ['2026-03', '2026-04', '2026-05', '2026-06', '2026-07', '2026-08', '2026-09', '2027-01'];
    l[0].pointsHistory = { ...l[0].pointsHistory, ...Object.fromEntries(meses.map(mk => [mk, { p1: 10, p2: 10 }])) };
    expect(de(armarResumenes(l, cuentas(), HOY), 'c-rosa').meses.map(m => m.mes)).toEqual(['2026-12', '2026-11', '2026-09', '2026-08', '2026-07', '2026-06']);
  });
});

describe('arbol (versión 2): su pedazo del árbol para el portal', () => {
  /** Lía con datos que NUNCA deben salir en el resumen. */
  function arbolConPrivados(): Miembro[] {
    return arbol().map(m => ({
      ...m,
      clientCode: `CC-${m.id}`,
      ticketNumber: `T-${m.id}`,
      joinedAt: '2025-01-01',
      telefono: '5559999999',
      phone: '5558888888',
      correo: `${m.id}@correo.com`,
      email: `${m.id}@email.com`,
      viewPassword: `pw-${m.id}`
    }));
  }

  it('trae solo a ella y su subárbol (ni su línea de arriba ni otras ramas)', () => {
    const lia = de(armarResumenes(arbol(), cuentas(), HOY), 'c-lia');
    const ids = lia.arbol.map(p => p.id);
    expect(ids[0]).toBe('L');
    expect([...ids].sort()).toEqual(['E', 'L', ...[1, 2, 3, 4, 5, 6].flatMap(i => [`d${i}`, `d${i}n`])].sort());
    expect(ids).not.toContain('R');                      // su líder
    expect(ids).not.toContain('X');                      // otra rama

    // Una directa: solo ella y su nieta.
    expect(de(armarResumenes(arbol(), cuentas(), HOY), 'c-d2').arbol.map(p => p.id)).toEqual(['d2', 'd2n']);
  });

  it('su leaderId es null (es la raíz); los demás conservan su líder', () => {
    const lia = de(armarResumenes(arbol(), cuentas(), HOY), 'c-lia');
    expect(lia.arbol[0]).toMatchObject({ id: 'L', leaderId: null });
    expect(lia.arbol.filter(p => p.leaderId === null)).toHaveLength(1);
    expect(lia.arbol.find(p => p.id === 'd3n')!.leaderId).toBe('d3');
    expect(lia.arbol.find(p => p.id === 'd3')!.leaderId).toBe('L');
  });

  it('nombre de la cuenta (o "Sin cuenta"), portalPersonaId solo con cuenta, puntos {p1, p2} hasta el mes actual, manualRank solo si tiene', () => {
    const l = arbol();
    const d1 = l.find(m => m.id === 'd1')!;
    d1.manualRank = { [NOV]: 'oro' };
    d1.pointsHistory = { ...d1.pointsHistory, [NOV]: { p1: 2000, p2: 2000, extra: 'x' } as never, '2027-01': { p1: 9, p2: 9 } };
    const lia = de(armarResumenes(l, cuentas(), HOY), 'c-lia');
    const p = (id: string) => lia.arbol.find(x => x.id === id)!;

    expect(p('d1')).toEqual({
      id: 'd1', leaderId: 'L', fullName: 'Directa Cuenta 1', portalPersonaId: 'c-d1',
      pointsHistory: { [NOV]: { p1: 2000, p2: 2000 }, [DIC]: { p1: 1000, p2: null } },
      manualRank: { [NOV]: 'oro' }
    });
    expect(p('d6')).toEqual({ id: 'd6', leaderId: 'L', fullName: SIN_CUENTA, pointsHistory: pts(2000) });
    expect(p('d1n').fullName).toBe(SIN_CUENTA);
    expect(p('d1n')).not.toHaveProperty('portalPersonaId');
    expect(p('L')).not.toHaveProperty('manualRank');
    expect(p('L').fullName).toBe('Lía Cuenta');
  });

  it('no trae teléfono, correo, viewPassword, clientCode, ticketNumber ni joinedAt', () => {
    const rs = armarResumenes(arbolConPrivados(), cuentas(), HOY);
    for (const r of rs) {
      for (const p of r.arbol) expect(Object.keys(p).sort()).toEqual(expect.arrayContaining(['fullName', 'id', 'leaderId', 'pointsHistory']));
      for (const p of r.arbol) for (const k of Object.keys(p)) expect(['id', 'leaderId', 'fullName', 'portalPersonaId', 'pointsHistory', 'manualRank']).toContain(k);
      const texto = JSON.stringify(r.arbol);
      for (const prohibido of ['telefono', 'phone', 'correo', 'email', 'viewPassword', 'pw-', 'clientCode', 'CC-', 'ticketNumber', 'joinedAt', '555']) expect(texto).not.toContain(prohibido);
    }
  });

  it('una persona sin equipo trae arbol con 1 elemento (ella misma)', () => {
    const emma = de(armarResumenes(arbol(), cuentas(), HOY), 'c-emma');
    expect(emma.equipo).toBeUndefined();
    expect(emma.arbol).toEqual([{ id: 'E', leaderId: null, fullName: 'Emma Cuenta', portalPersonaId: 'c-emma', pointsHistory: { [NOV]: { p1: 800, p2: 300 } } }]);
  });

  it('versión 2 y el resumen vacío trae arbol: []', async () => {
    expect(armarResumenes(arbol(), cuentas(), HOY).every(r => r.version === 2)).toBe(true);
    falsa.docs.set(`${COL_RESUMEN_META}/hashes`, { 'c-se-fue': 'abc' });
    await escribirResumenes(db, [], { ahora: 'AHORA' });
    expect(falsa.docs.get(`${COL_RESUMEN}/c-se-fue`)).toMatchObject({ version: 2, arbol: [], sinDatos: true });
  });

  /** Raíz + n personas, cada una con 36 meses de puntos (2024-01 … 2026-12). */
  function arbolGrande(n: number, conEquipo: boolean): ResumenEquipo {
    const meses36 = Array.from({ length: 36 }, (_, i) => `${2024 + Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}`);
    const ph = Object.fromEntries(meses36.map(mk => [mk, { p1: 1234, p2: 1234 }]));
    const mesesEquipo = Array.from({ length: 6 }, (_, i) => ({ mes: `2026-${String(12 - i).padStart(2, '0')}`, p1: 1, p2: 1, activa: false, calificada: { p1: false, p2: false } }));
    return {
      personaId: 'c-grande', nombre: 'Líder Grande', version: 2, actualizado: HOY.toISOString(), miLider: null, meses: [],
      arbol: [
        { id: 'G', leaderId: null, fullName: 'Líder Grande', portalPersonaId: 'c-grande', pointsHistory: ph, manualRank: { '2024-03': 'plata', [NOV]: 'oro' } },
        ...Array.from({ length: n }, (_, i) => ({ id: `g${i}`, leaderId: 'G', fullName: SIN_CUENTA, pointsHistory: ph }))
      ],
      ...(conEquipo ? { equipo: Array.from({ length: n }, (_, i) => ({ nombre: `Integrante con nombre largo ${i}`, linea: 1, lider: 'Líder Grande', meses: mesesEquipo })) } : {})
    };
  }

  it('recorte: si pasa de 800 KB, primero el arbol queda con los últimos 6 meses (manualRank completo) y el equipo no se toca', () => {
    const grande = arbolGrande(600, true);
    expect(bytesDe(grande)).toBeGreaterThan(MAX_BYTES);
    const { resumen, recortado } = recortarSiEsGrande(grande);
    expect(recortado).toBe(true);
    expect(bytesDe(resumen)).toBeLessThanOrEqual(MAX_BYTES);
    expect(resumen.arbolRecortado).toEqual({ meses: 6 });
    for (const p of resumen.arbol) expect(Object.keys(p.pointsHistory)).toEqual(['2026-07', '2026-08', '2026-09', '2026-10', NOV, DIC]);
    expect(resumen.arbol[0].manualRank).toEqual({ '2024-03': 'plata', [NOV]: 'oro' });
    expect(resumen.equipoRecortado).toBeUndefined();
    expect(resumen.equipo![0].meses).toHaveLength(6);
    // No cambia el original.
    expect(Object.keys(grande.arbol[1].pointsHistory)).toHaveLength(36);
  });

  it('recorte: si con 6 meses en el arbol aún no cabe, después el equipo queda con 3 meses', () => {
    const { resumen, recortado } = recortarSiEsGrande(arbolGrande(1000, true));
    expect(bytesDe(resumen)).toBeLessThanOrEqual(MAX_BYTES);
    expect(recortado).toBe(true);
    expect(resumen.arbolRecortado).toEqual({ meses: 6 });
    expect(Object.keys(resumen.arbol[5].pointsHistory)).toHaveLength(6);
    expect(resumen.equipoRecortado).toEqual({ meses: 3 });
    expect(resumen.equipo![0].meses).toHaveLength(3);
  });

  it('recorte: si cabe, no se toca nada', () => {
    const chica = arbolGrande(10, true);
    expect(recortarSiEsGrande(chica)).toEqual({ resumen: chica, recortado: false });
  });
});

describe('escribir solo lo que cambió', () => {
  it('la primera vez escribe todos; después, solo los que cambian de hash', async () => {
    const l = arbol();
    const r1 = await escribirResumenes(db, armarResumenes(l, cuentas(), HOY));
    expect(r1).toMatchObject({ total: 13, escritos: 13 });
    expect(falsa.docs.get('resumenEquipo/c-lia')).toMatchObject({ nombre: 'Lía Cuenta' });
    expect(Object.keys(falsa.docs.get('resumenEquipoMeta/hashes')!)).toHaveLength(13);

    // Otro día, nada cambió: no se escribe nada (aunque "actualizado" sea otro).
    const r2 = await escribirResumenes(db, armarResumenes(l, cuentas(), new Date(2026, 11, 5)));
    expect(r2.escritos).toBe(0);

    // Emma compra: cambia su resumen, el de su líder Lía y el de Rosa (Emma también es de su equipo).
    l.find(m => m.id === 'E')!.pointsHistory![DIC] = { p1: 900, p2: null };
    const r3 = await escribirResumenes(db, armarResumenes(l, cuentas(), HOY));
    expect(r3.escritos).toBe(3);                         // Emma, Lía y Rosa
    expect(falsa.docs.get('resumenEquipo/c-emma')!.meses).toContainEqual(expect.objectContaining({ mes: DIC, p1: 900 }));

    // "Recalcular resúmenes": reescribe todos sin mirar el hash.
    expect((await escribirResumenes(db, armarResumenes(l, cuentas(), HOY), { forzar: true })).escritos).toBe(13);
  });

  it('lotes de máximo 400', async () => {
    const muchos: ResumenEquipo[] = Array.from({ length: 950 }, (_, i) => ({ personaId: `p${i}`, nombre: `P${i}`, version: 2, actualizado: 'x', miLider: null, meses: [], arbol: [] }));
    await escribirResumenes(db, muchos);
    expect(falsa.lotes).toEqual([400, 400, 150]);
  });

  it('si falla un lote, sus hashes no se guardan (la siguiente vez se vuelve a intentar)', async () => {
    falsa.fallaLote = true;
    await expect(escribirResumenes(db, armarResumenes(arbol(), cuentas(), HOY))).rejects.toThrow();
    expect(falsa.docs.has('resumenEquipoMeta/hashes')).toBe(false);
  });

  it('cada lote lleva sus hashes: si falla el 2.º, el 1.º queda completo y al reintentar solo va lo que faltó (Codex P2)', async () => {
    const muchos: ResumenEquipo[] = Array.from({ length: 950 }, (_, i) => ({ personaId: `p${i}`, nombre: `P${i}`, version: 2, actualizado: 'x', miLider: null, meses: [], arbol: [] }));
    falsa.fallaLoteNumero = 1;
    await expect(escribirResumenes(db, muchos)).rejects.toThrow();
    const hashes = falsa.docs.get('resumenEquipoMeta/hashes')!;
    expect(Object.keys(hashes)).toHaveLength(400);           // exactamente los del lote que sí se guardó
    expect(falsa.docs.has('resumenEquipo/p0')).toBe(true);
    expect(falsa.docs.has('resumenEquipo/p400')).toBe(false);
    falsa.fallaLoteNumero = -1;
    falsa.lotes.length = 0;
    expect((await escribirResumenes(db, muchos)).escritos).toBe(550);
    expect(falsa.lotes).toEqual([400, 150]);
  });

  it('quien ya no tiene cuenta (o salió del árbol) deja de tener datos: su resumen se vacía una vez (Codex P1)', async () => {
    const l = arbol();
    await escribirResumenes(db, armarResumenes(l, cuentas(), HOY));
    expect((falsa.docs.get('resumenEquipo/c-lia') as unknown as ResumenEquipo).equipo).toBeDefined();
    // Se le quita la cuenta a Lía y Emma sale del árbol.
    l.find(m => m.id === 'L')!.portalPersonaId = null;
    const sinEmma = l.filter(m => m.id !== 'E');
    const r = await escribirResumenes(db, armarResumenes(sinEmma, cuentas(), HOY), { ahora: 'AHORA' });
    expect(r.vaciados).toBe(2);
    for (const id of ['c-lia', 'c-emma']) {
      expect(falsa.docs.get(`resumenEquipo/${id}`)).toEqual({ personaId: id, nombre: '', version: 2, actualizado: 'AHORA', miLider: null, meses: [], arbol: [], sinDatos: true });
      expect(falsa.docs.get('resumenEquipoMeta/hashes')).not.toHaveProperty(id);   // su llave sale del mapa (Codex P2)
    }
    // La siguiente vez ya no se vuelven a escribir.
    expect((await escribirResumenes(db, armarResumenes(sinEmma, cuentas(), HOY))).vaciados).toBe(0);
    // Si vuelve a tener cuenta, vuelve a tener su resumen.
    l.find(m => m.id === 'L')!.portalPersonaId = 'c-lia';
    await escribirResumenes(db, armarResumenes(l, cuentas(), HOY));
    expect((falsa.docs.get('resumenEquipo/c-lia') as unknown as ResumenEquipo).nombre).toBe('Lía Cuenta');
  });

  it('el mapa de hashes no crece sin límite: entran y salen personas y solo quedan las vigentes (Codex P2)', async () => {
    const base = armarResumenes(arbol(), cuentas(), HOY);
    const visita = (n: number): ResumenEquipo => ({ ...base[0], personaId: `visita-${n}`, nombre: `Visita ${n}` });
    for (let ronda = 0; ronda < 30; ronda++) await escribirResumenes(db, [...base, visita(ronda)]);
    const mapa = falsa.docs.get('resumenEquipoMeta/hashes')!;
    expect(Object.keys(mapa).sort()).toEqual([...base.map(r => r.personaId), 'visita-29'].sort());
    // Las que se fueron sí quedaron vacías (una sola vez).
    expect(falsa.docs.get('resumenEquipo/visita-3')).toMatchObject({ sinDatos: true, meses: [] });
  });

  it('marcas viejas HASH_VACIO en el mapa: se quitan sin volver a escribir el resumen', async () => {
    await escribirResumenes(db, armarResumenes(arbol(), cuentas(), HOY));
    falsa.docs.set('resumenEquipoMeta/hashes', { ...falsa.docs.get('resumenEquipoMeta/hashes')!, 'c-ida': HASH_VACIO });
    falsa.lotes.length = 0;
    const r = await escribirResumenes(db, armarResumenes(arbol(), cuentas(), HOY));
    expect(r).toMatchObject({ escritos: 0, vaciados: 0 });
    expect(falsa.lotes).toEqual([0]);                          // un lote solo con el mapa
    expect(falsa.docs.get('resumenEquipoMeta/hashes')).not.toHaveProperty('c-ida');
    expect(falsa.docs.has('resumenEquipo/c-ida')).toBe(false);
  });

  it('"Recalcular resúmenes" también vacía los que existan sin estar en los hashes', async () => {
    falsa.docs.set('resumenEquipo/c-vieja', { personaId: 'c-vieja', nombre: 'Vieja', equipo: [{ nombre: 'X' }] });
    const r = await escribirResumenes(db, armarResumenes(arbol(), cuentas(), HOY), { forzar: true });
    expect(r).toMatchObject({ escritos: 13, vaciados: 1 });
    expect(falsa.docs.get('resumenEquipo/c-vieja')).toMatchObject({ sinDatos: true, meses: [] });
    expect(falsa.docs.get('resumenEquipo/c-vieja')!.equipo).toBeUndefined();
    // La siguiente vez no lo vuelve a vaciar (ya está vacío).
    expect((await escribirResumenes(db, armarResumenes(arbol(), cuentas(), HOY), { forzar: true })).vaciados).toBe(0);
  });

  it('el hash no depende de "actualizado"', () => {
    const [a] = armarResumenes(arbol(), cuentas(), HOY);
    expect(hashResumen(a)).toBe(hashResumen({ ...a, actualizado: 'otro' }));
    expect(hashResumen(a)).not.toBe(hashResumen({ ...a, nombre: 'Otra' }));
  });

  it('si pasaría de 800 KB: el equipo queda con los últimos 3 meses y se anota en Actividad', async () => {
    const meses = Array.from({ length: 6 }, (_, i) => ({ mes: `2026-0${i + 1}`, p1: 1, p2: 1, activa: false, calificada: { p1: false, p2: false } }));
    const grande: ResumenEquipo = {
      personaId: 'c-grande', nombre: 'Líder Grande', version: 2, actualizado: 'x', miLider: null, meses: [], arbol: [],
      equipo: Array.from({ length: 4000 }, (_, i) => ({ nombre: `Integrante con nombre largo ${i}`, linea: 2, lider: 'Alguien', meses }))
    };
    const { resumen, recortado } = recortarSiEsGrande(grande);
    expect(recortado).toBe(true);
    expect(resumen.equipo![0].meses).toHaveLength(3);
    expect(resumen.equipoRecortado).toEqual({ meses: 3 });

    // Con el árbol: se anota en Actividad.
    falsa.docs.set('personas/c-grande', { nombre: 'Líder', apellidos: 'Grande' });
    const l: Miembro[] = [{ id: 'G', fullName: 'G', leaderId: null, portalPersonaId: 'c-grande', pointsHistory: { [NOV]: { p1: 1, p2: 1 } } }];
    for (let i = 0; i < 4000; i++) l.push({ id: `g${i}`, fullName: `g${i}`, leaderId: 'G', pointsHistory: Object.fromEntries(['2026-07', '2026-08', '2026-09', '2026-10', NOV, DIC].map(mk => [mk, { p1: 1, p2: 1 }])) });
    const registrar = vi.fn(async () => undefined);
    const r = await actualizarResumenes(db, l, { hoy: HOY, registrar });
    expect(r.recortados).toEqual(['Líder Grande']);
    expect(registrar).toHaveBeenCalledWith('resumen_equipo_recortado', expect.stringContaining('Líder Grande'));
    expect((falsa.docs.get('resumenEquipo/c-grande') as unknown as ResumenEquipo).equipo![0].meses).toHaveLength(3);
  });

  it('lee de personas/ solo nombre y teléfono', async () => {
    falsa.docs.set('personas/c-lia', { nombre: 'Lía', apellidos: 'Cuenta', telefono: ' 5551111111 ', correo: 'lia@x.com', usuario: 'lia' });
    const l: Miembro[] = [
      { id: 'L', fullName: 'Lia', leaderId: null, portalPersonaId: 'c-lia', pointsHistory: { [NOV]: { p1: 1, p2: 1 } } },
      { id: 'D', fullName: 'D', leaderId: 'L', portalPersonaId: 'c-d', pointsHistory: { [NOV]: { p1: 1, p2: 1 } } }
    ];
    falsa.docs.set('personas/c-d', { nombre: 'Dani', telefono: '5552222222', correo: 'd@x.com' });
    await actualizarResumenes(db, l, { hoy: HOY });
    const lia = falsa.docs.get('resumenEquipo/c-lia') as unknown as ResumenEquipo;
    expect(lia.nombre).toBe('Lía Cuenta');
    expect(lia.equipo![0]).toMatchObject({ nombre: 'Dani', telefono: '5552222222' });
    expect(JSON.stringify(lia)).not.toContain('@');
  });
});

describe('cuando Admin cambia las reglas del plan (Codex P1)', () => {
  it('con la regla nueva, el resumen cambia de hash y se reescribe', async () => {
    const l = arbol();
    await escribirResumenes(db, armarResumenes(l, cuentas(), HOY));
    const { usarConfiguracionPlan } = await import('./modelo');
    // Comisión de línea 1 sin rango: de 10% a 12% (noviembre se paga "Sin rango").
    usarConfiguracionPlan((tipo, parametro, d) => (tipo === 'comision' && parametro === 'nivel1_sin_rango' ? 12 : d));
    try {
      const r = await escribirResumenes(db, armarResumenes(l, cuentas(), HOY));
      expect(r.escritos).toBeGreaterThan(0);
      const nov = (falsa.docs.get('resumenEquipo/c-lia') as unknown as ResumenEquipo).meses.find(m => m.mes === NOV)!;
      expect(nov.comision!.p1.porLinea.find(x => x.linea === '1')!.tasa).toBe(12);
    } finally {
      usarConfiguracionPlan((_t, _p, d) => d);
    }
  });
});

describe('en segundo plano', () => {
  it('varios guardados seguidos: espera 5 s y hace uno solo, con el último árbol', async () => {
    vi.useFakeTimers();
    const trabajo = vi.fn(async () => undefined);
    programarResumenes(db, JSON.stringify([{ id: 'a', fullName: 'Uno', leaderId: null }]), trabajo);
    vi.advanceTimersByTime(3000);
    programarResumenes(db, JSON.stringify([{ id: 'a', fullName: 'Dos', leaderId: null }]), trabajo);
    programarResumenes(db, JSON.stringify([{ id: 'a', fullName: 'Tres', leaderId: null }]), trabajo);
    vi.advanceTimersByTime(4999);
    expect(trabajo).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(trabajo).toHaveBeenCalledTimes(1);
    expect((trabajo.mock.calls[0] as unknown[])[1]).toEqual([expect.objectContaining({ fullName: 'Tres' })]);
  });

  it('cada base tiene su propia espera: un guardado en otra base no pisa lo pendiente (Codex P1)', async () => {
    vi.useFakeTimers();
    const baseA = { nombre: 'A' } as never;
    const baseB = { nombre: 'B' } as never;
    const trabajo = vi.fn(async () => undefined);
    programarResumenes(baseA, JSON.stringify([{ id: 'a', fullName: 'Árbol A', leaderId: null }]), trabajo);
    vi.advanceTimersByTime(2000);
    programarResumenes(baseB, JSON.stringify([{ id: 'b', fullName: 'Árbol B', leaderId: null }]), trabajo);
    await vi.advanceTimersByTimeAsync(3000);           // A cumple sus 5 s
    expect(trabajo).toHaveBeenCalledTimes(1);
    expect(trabajo.mock.calls[0] as unknown[]).toEqual([baseA, [expect.objectContaining({ fullName: 'Árbol A' })], undefined]);
    await vi.advanceTimersByTimeAsync(2000);           // B cumple los suyos
    expect(trabajo).toHaveBeenCalledTimes(2);
    expect(trabajo.mock.calls[1] as unknown[]).toEqual([baseB, [expect.objectContaining({ fullName: 'Árbol B' })], undefined]);
  });

  it('la sesión cambia antes de que corra: anota quien tiene la sesión al correr (Codex P1)', async () => {
    vi.useFakeTimers();
    const ana = vi.fn(async () => undefined);
    const bety = vi.fn(async () => undefined);
    const trabajo = vi.fn(async () => undefined);
    fijarRegistroResumenes(ana);
    programarResumenes(db, '[]', trabajo);
    fijarRegistroResumenes(undefined);                   // React limpia el efecto…
    fijarRegistroResumenes(bety);                        // …y entra la cuenta nueva
    await vi.advanceTimersByTimeAsync(5000);
    expect((trabajo.mock.calls[0] as unknown[])[2]).toBe(bety);
  });

  it('se cierra la sesión antes de que corra: no se queda sin quién anote (usa quien lo programó) (Codex P1)', async () => {
    vi.useFakeTimers();
    const ana = vi.fn(async () => undefined);
    const trabajo = vi.fn(async () => undefined);
    fijarRegistroResumenes(ana);
    programarResumenes(db, '[]', trabajo);
    fijarRegistroResumenes(undefined);                   // cerró sesión
    programarResumenes(db, '[]', trabajo);               // otro guardado sin sesión: no borra a quien ya estaba
    await vi.advanceTimersByTimeAsync(5000);
    expect(trabajo).toHaveBeenCalledTimes(1);
    expect((trabajo.mock.calls[0] as unknown[])[2]).toBe(ana);
    expect(registroParaCorrer(undefined)).toBeUndefined();
  });

  /** Un árbol cuyo resumen de la líder pasa de 800 KB (se recorta). */
  const arbolGrande = (): Miembro[] => {
    falsa.docs.set('personas/c-grande', { nombre: 'Líder', apellidos: 'Grande' });
    const l: Miembro[] = [{ id: 'G', fullName: 'G', leaderId: null, portalPersonaId: 'c-grande', pointsHistory: { [NOV]: { p1: 1, p2: 1 } } }];
    for (let i = 0; i < 4000; i++) l.push({ id: `g${i}`, fullName: `g${i}`, leaderId: 'G', pointsHistory: Object.fromEntries(['2026-07', '2026-08', '2026-09', '2026-10', NOV, DIC].map(mk => [mk, { p1: 1, p2: 1 }])) });
    return l;
  };

  it('el trabajo real anota el recorte con el registro de quien lo programó', async () => {
    const l = arbolGrande();
    vi.useFakeTimers({ now: HOY });
    const ana = vi.fn(async () => undefined);
    fijarRegistroResumenes(ana);
    programarResumenes(db, JSON.stringify(l));
    fijarRegistroResumenes(undefined);
    await vi.advanceTimersByTimeAsync(5000);
    await vi.waitFor(() => expect(ana).toHaveBeenCalledWith('resumen_equipo_recortado', expect.stringContaining('Líder Grande')), { timeout: 15000 });
  }, 20000);

  it('sin nadie que registre, el recorte se avisa con el texto (no se pierde en silencio)', async () => {
    const l = arbolGrande();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    await actualizarResumenes(db, l, { hoy: HOY, forzar: true });
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/No se pudo anotar en Actividad \(sin sesión\):.*Líder Grande/));
    warn.mockRestore();
  }, 20000);

  it('si el trabajo falla: solo console.warn (no lanza)', async () => {
    vi.useFakeTimers();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    programarResumenes(db, '[]', async () => { throw new Error('sin permiso'); });
    await vi.advanceTimersByTimeAsync(5000);
    expect(warn).toHaveBeenCalledWith('No se pudieron actualizar los resúmenes de equipo', expect.any(Error));
    warn.mockRestore();
  });
});

describe('reglas de Firestore para los resúmenes (Codex P1)', () => {
  const reglas = readFileSync(join(__dirname, '../../reglas/resumenEquipo.rules'), 'utf8');
  /** Cuerpo del bloque `match /col/{x} { ... }`. */
  const bloque = (col: string) => reglas.replace(/\r\n/g, '\n').match(new RegExp(String.raw`match /${col}/\{\w+\} \{([\s\S]*?)\n    \}`))?.[1] ?? null;

  it('hay regla para cada colección que escribe BRILLO', () => {
    expect(bloque(COL_RESUMEN)).not.toBeNull();
    expect(bloque(COL_RESUMEN_META)).not.toBeNull();
  });

  it('resumenEquipo: el personal interno escribe; cada persona lee solo el suyo; nadie borra', () => {
    const b = bloque(COL_RESUMEN)!;
    expect(b).toMatch(/allow create, update: if esInterno\(\);/);
    expect(b).toMatch(/allow read: if esInterno\(\) \|\| \(estaAutenticado\(\) && miPerfil\(\)\.personaId == personaId\);/);
    expect(b).toMatch(/allow delete: if false;/);
  });

  it('resumenEquipoMeta: solo personal interno; nadie borra', () => {
    const b = bloque(COL_RESUMEN_META)!;
    expect(b).toMatch(/allow read, create, update: if esInterno\(\);/);
    expect(b).toMatch(/allow delete: if false;/);
    expect(b).not.toMatch(/personaId|estaAutenticado/);
  });
});

describe('cuando cambian las cuentas de personas/ (Codex P1)', () => {
  const snap = (cuentas: Record<string, Record<string, unknown>>) => ({ docs: Object.entries(cuentas).map(([id, d]) => ({ id, data: () => d })) });
  const BASE = { 'c-ana': { nombre: 'Ana', apellidos: 'López', telefono: '551', saldo: 10 }, 'c-bety': { nombre: 'Bety', telefono: '552' } };

  it('la huella solo cambia con lo que usa el resumen: cuentas, nombre y teléfono', () => {
    const h = huellaCuentas(snap(BASE).docs);
    expect(huellaCuentas(snap({ 'c-bety': BASE['c-bety'], 'c-ana': BASE['c-ana'] }).docs)).toBe(h);                // mismo orden lógico
    expect(huellaCuentas(snap({ ...BASE, 'c-ana': { ...BASE['c-ana'], saldo: 99, foto: 'x' } }).docs)).toBe(h);    // otros campos: igual
    expect(huellaCuentas(snap({ ...BASE, 'c-ana': { ...BASE['c-ana'], telefono: '559' } }).docs)).not.toBe(h);     // teléfono
    expect(huellaCuentas(snap({ ...BASE, 'c-ana': { ...BASE['c-ana'], apellidos: 'Ruiz' } }).docs)).not.toBe(h);   // nombre
    expect(huellaCuentas(snap({ ...BASE, 'c-nueva': { nombre: 'Nueva' } }).docs)).not.toBe(h);                     // cuenta nueva
    expect(huellaCuentas(snap({ 'c-ana': BASE['c-ana'] }).docs)).not.toBe(h);                                      // cuenta borrada
  });

  it('al abrir NO refresca (solo guarda la huella); después solo si cambia una cuenta (nueva, borrada, nombre o teléfono)', () => {
    const alCambiar = vi.fn();
    const dejar = escucharCuentasParaResumenes(db, alCambiar);
    expect(falsa.oyente.col).toBe('personas');
    falsa.oyente.f!(snap(BASE));
    expect(alCambiar).toHaveBeenCalledTimes(0);                                       // al abrir: solo la huella
    falsa.oyente.f!(snap({ ...BASE, 'c-ana': { ...BASE['c-ana'], saldo: 50 } }));
    expect(alCambiar).toHaveBeenCalledTimes(0);                                       // saldo: nada
    falsa.oyente.f!(snap({ ...BASE, 'c-nueva': { nombre: 'Cuenta', apellidos: 'Nueva' } }));
    expect(alCambiar).toHaveBeenCalledTimes(1);                                       // cuenta nueva vinculada
    falsa.oyente.f!(snap({ 'c-nueva': { nombre: 'Cuenta', apellidos: 'Nueva' }, 'c-bety': BASE['c-bety'] }));
    expect(alCambiar).toHaveBeenCalledTimes(2);                                       // se borró c-ana
    dejar();
    expect(falsa.oyente.cortado).toBe(true);
  });

  it('si alCambiar falla, solo console.warn (no rompe el oyente)', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    escucharCuentasParaResumenes(db, () => { throw new Error('x'); });
    falsa.oyente.f!(snap(BASE));                                                       // al abrir: solo la huella
    expect(() => falsa.oyente.f!(snap({ ...BASE, 'c-nueva': { nombre: 'Cuenta', apellidos: 'Nueva' } }))).not.toThrow();
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it('con la cuenta nueva, el resumen de esa persona aparece al refrescar (y solo se escribe lo que cambió)', async () => {
    const l = arbol();
    const c = cuentas();
    c.delete('c-emma');
    await escribirResumenes(db, armarResumenes(l, c, HOY));
    expect(falsa.docs.has('resumenEquipo/c-emma')).toBe(false);
    c.set('c-emma', { id: 'c-emma', nombre: 'Emma Nueva' });
    falsa.lotes.length = 0;
    const r = await escribirResumenes(db, armarResumenes(l, c, HOY));
    expect(falsa.docs.get('resumenEquipo/c-emma')).toMatchObject({ nombre: 'Emma Nueva' });
    // Emma, y Lía y Rosa (en su equipo sale el nombre de la cuenta de Emma); nadie más.
    expect(r.escritos).toBe(3);
  });
});

describe('cuentas dadas de baja en el resumen', () => {
  it('se marcan en el árbol y salen de la lista del equipo, sin cambiar ningún número', () => {
    const conBaja = cuentas();
    conBaja.set('c-d2', { ...conBaja.get('c-d2')!, baja: true });
    const antes = de(armarResumenes(arbol(), cuentas(), HOY), 'c-lia');
    const despues = de(armarResumenes(arbol(), conBaja, HOY), 'c-lia');
    expect(despues.meses).toEqual(antes.meses);
    expect(despues.arbol.map(p => p.id)).toEqual(antes.arbol.map(p => p.id));
    expect(despues.arbol.find(p => p.id === 'd2')!.baja).toBe(true);
    expect(despues.arbol.find(p => p.id === 'd2')!.pointsHistory).toEqual(antes.arbol.find(p => p.id === 'd2')!.pointsHistory);
    expect(despues.arbol.filter(p => p.baja).map(p => p.id)).toEqual(['d2']);
    expect(despues.equipo!.map(x => x.nombre)).not.toContain('Directa Cuenta 2');
    expect(despues.equipo!.length).toBe(antes.equipo!.length - 1);
  });

  it('cuentaResumenDe la marca y la huella cambia al darla de baja', () => {
    expect(cuentaResumenDe('c-x', { nombre: 'Ana', apellidos: 'Demo', estado: 'baja' }).baja).toBe(true);
    expect(cuentaResumenDe('c-x', { nombre: 'Ana', estado: 'activa' }).baja).toBeUndefined();
    const docs = (estado: string) => [{ id: 'c-x', data: () => ({ nombre: 'Ana', estado }) }];
    expect(huellaCuentas(docs('baja'))).not.toBe(huellaCuentas(docs('activa')));
    expect(huellaCuentas(docs('inactiva'))).toBe(huellaCuentas(docs('activa')));
  });
});
