// Árbol igual a las cuentas (manda la cuenta; sin líder = líder por omisión).
// Funciones puras, datos inventados "claude_prueba".
import { describe, expect, it } from 'vitest';
import type { Miembro } from './modelo';
import { agregarCuentaAlArbol } from './modelo';
import { deshacerIgualar, diferenciasArbolCuentas, efectoIgualar, hojaDiferencias, igualarArbol, lideresParaElegir, planIgualar, ponerATodas, seguirCambiosDeCuenta, type CuentaParaIgualar, type Ediciones } from './igualarConCuentas';

const m = (id: string, leaderId: string | null, cuenta: string | null, extra: Partial<Miembro> = {}): Miembro =>
  ({ id, fullName: `${id} Demo`, leaderId, ...(cuenta ? { portalPersonaId: cuenta } : {}), pointsHistory: { '2026-12': { p1: 600, p2: 600 } }, ...extra });

/** OMI = líder por omisión (cuenta c-omi); LUZ = otra líder (c-luz). */
function arbol(): Miembro[] {
  return [
    m('OMI', null, 'c-omi'),
    m('LUZ', 'OMI', 'c-luz'),
    m('ANA', null, 'c-ana'),            // sin líder en el árbol; su cuenta dice LUZ
    m('BEA', 'LUZ', 'c-bea'),           // su cuenta dice OMI → líder distinta
    m('CAR', null, 'c-car'),            // cuenta sin líder → líder por omisión
    m('DIA', null, 'c-dia'),            // su líder (c-fuera) no está en el árbol
    m('EVA', 'OMI', 'c-eva'),           // ya coincide
    m('FER', null, 'c-fer'),            // cuenta de baja → no se toca
    m('GUS', null, null),               // sin cuenta → no se toca
    m('HUG', 'ANA', 'c-hug')            // equipo de ANA: se mueve con ella
  ];
}
const cuentas: CuentaParaIgualar[] = [
  { id: 'c-omi', liderId: null }, { id: 'c-luz', liderId: 'c-omi' }, { id: 'c-ana', liderId: 'c-luz' }, { id: 'c-bea', liderId: 'c-omi' },
  { id: 'c-car', liderId: null }, { id: 'c-dia', liderId: 'c-fuera', nombre: 'Fuera Demo' }, { id: 'c-eva', liderId: 'c-omi' },
  { id: 'c-fer', liderId: null, estado: 'baja' }, { id: 'c-hug', liderId: 'c-ana' }, { id: 'c-fuera', liderId: null, nombre: 'Fuera Demo' }
];
const dif = (l = arbol()) => diferenciasArbolCuentas(l, cuentas, 'c-omi');
const porId = (r: ReturnType<typeof dif>) => new Map(r.diferencias.map(d => [d.miembro.id, d]));

describe('diferencias entre el árbol y las cuentas', () => {
  it('sin líder en el árbol → la líder de la cuenta (con su equipo)', () => {
    const d = porId(dif()).get('ANA')!;
    expect([d.motivo, d.liderArbolHoy, d.liderQueDebe?.id, d.movible, d.nivel, d.equipo]).toEqual(['sin_lider_en_arbol', null, 'LUZ', true, 1, 1]);
  });
  it('cuenta sin líder → la líder por omisión', () => {
    expect(porId(dif()).get('CAR')).toMatchObject({ motivo: 'cuenta_sin_lider', liderQueDebe: { id: 'OMI' }, movible: true });
  });
  it('líder distinta → manda la cuenta', () => {
    expect(porId(dif()).get('BEA')).toMatchObject({ motivo: 'lider_distinta', liderArbolHoy: { id: 'LUZ' }, liderQueDebe: { id: 'OMI' } });
  });
  it('su líder no está en el árbol → no se mueve, solo se avisa', () => {
    expect(porId(dif()).get('DIA')).toMatchObject({ motivo: 'lider_no_esta_en_arbol', liderQueDebe: null, liderCuentaId: 'c-fuera', movible: false });
  });
  it('ciclo → no se mueve', () => {
    const l = arbol();
    // La cuenta de LUZ dice que su líder es HUG, que está debajo de ANA... ponemos a HUG debajo de LUZ.
    l.find(x => x.id === 'HUG')!.leaderId = 'LUZ';
    const c = cuentas.map(x => (x.id === 'c-luz' ? { ...x, liderId: 'c-hug' } : x.id === 'c-hug' ? { ...x, liderId: 'c-luz' } : x));
    const d = diferenciasArbolCuentas(l, c, 'c-omi').diferencias.find(x => x.miembro.id === 'LUZ')!;
    expect([d.motivo, d.movible]).toEqual(['ciclo', false]);
  });
  it('bajas, sin cuenta y las que ya coinciden no aparecen; la líder por omisión queda sin líder', () => {
    const r = dif();
    expect([...porId(r).keys()].sort()).toEqual(['ANA', 'BEA', 'CAR', 'DIA']);
    expect(r.sinCuenta.map(x => x.id)).toEqual(['GUS']);
    expect(r.deBaja.map(x => x.id)).toEqual(['FER']);
    const l = arbol(); l[0].leaderId = 'LUZ';
    expect(porId(dif(l)).get('OMI')).toMatchObject({ motivo: 'cuenta_sin_lider', liderQueDebe: null, movible: true });
  });
});

describe('igualar', () => {
  it('solo las marcadas, con reasignarLider; puntos, cuentas y demás intactos', () => {
    const l = arbol();
    const antes = JSON.stringify(l.map(x => [x.id, x.pointsHistory, x.portalPersonaId]));
    const r = igualarArbol(l, cuentas, 'c-omi', ['ANA', 'CAR', 'DIA']);
    expect(r.movidas.map(x => [x.id, x.antes, x.despues])).toEqual([['ANA', null, 'LUZ'], ['CAR', null, 'OMI']]);
    expect(r.saltadas).toEqual([{ nombre: 'DIA Demo', motivo: 'Su líder no está en el árbol' }]);
    expect(l.find(x => x.id === 'BEA')!.leaderId).toBe('LUZ'); // no marcada: igual
    expect(l.find(x => x.id === 'HUG')!.leaderId).toBe('ANA'); // su equipo se mueve con ella
    expect(JSON.stringify(l.map(x => [x.id, x.pointsHistory, x.portalPersonaId]))).toBe(antes);
    expect(dif(l).diferencias.map(d => d.miembro.id).sort()).toEqual(['BEA', 'DIA']);
  });
  it('deshacer regresa el árbol exacto', () => {
    const l = arbol();
    const original = JSON.stringify(l);
    const r = igualarArbol(l, cuentas, 'c-omi', ['ANA', 'BEA', 'CAR']);
    expect(deshacerIgualar(l, r.movidas)).toBe(3);
    expect(JSON.stringify(l)).toBe(original);
  });
  it('vista previa: la líder por omisión primero; Excel con la misma tabla', () => {
    const l = arbol();
    // Las dos líderes cobran como Plata ese mes y cumplen su compra mínima.
    for (const x of [l[0], l[1]]) { x.manualRank = { '2026-12': 'plata' }; x.pointsHistory = { '2026-12': { p1: 2000, p2: 2000 } }; }
    const e = efectoIgualar(l, cuentas, 'c-omi', ['ANA', 'BEA', 'CAR'], ['2026-12']);
    expect(e.length).toBeGreaterThan(0);
    expect(e[0].porOmision).toBe(true);
    const h = hojaDiferencias(dif().diferencias, id => (id === 'c-fuera' ? 'Fuera Demo (no está en el árbol)' : '—'));
    expect(h.columnas.map(c => c.titulo).slice(0, 6)).toEqual(['Persona', 'Código', 'Líder en el árbol hoy', 'Líder en su cuenta', 'Nivel', 'Equipo que se mueve con ella']);
    expect(h.filas.find(f => f[0] === 'DIA Demo')).toEqual(['DIA Demo', '', 'Sin líder', 'Fuera Demo (no está en el árbol)', 1, 0, 'Su líder no está en el árbol', 'No', '—', 'No']);
    expect(h.columnas.slice(-2).map(c => c.titulo)).toEqual(['Líder que va a quedar', 'Editada (sí/no)']);
    const ed = hojaDiferencias(planIgualar(arbol(), cuentas.map(c => (c.id === 'c-luz' ? { ...c, tipo: 'lider' } : c)), 'c-omi', new Map([['DIA', 'LUZ']])), () => '—');
    expect(ed.filas.find(f => f[0] === 'DIA Demo')!.slice(-2)).toEqual(['LUZ Demo', 'Sí']);
  });
});

describe('de aquí en adelante', () => {
  it('cambio de líder en la cuenta → el árbol la sigue; sin líder → líder por omisión', () => {
    const l = arbol();
    const r = seguirCambiosDeCuenta(l, [{ personaId: 'c-bea', liderId: 'c-ana' }, { personaId: 'c-eva', liderId: null }, { personaId: 'c-dia', liderId: 'c-fuera' }, { personaId: 'c-nadie', liderId: 'c-omi' }], 'c-omi');
    expect(l.find(x => x.id === 'BEA')!.leaderId).toBe('ANA');
    expect(r.movidas.map(x => x.id)).toEqual(['BEA']); // EVA ya estaba con OMI
    expect(r.saltadas).toEqual([{ nombre: 'DIA Demo', motivo: 'Su líder no está en el árbol' }]);
  });
  it('agregarCuentaAlArbol: si su líder no está, queda con la líder por omisión', () => {
    const l = arbol();
    const a = agregarCuentaAlArbol(l, { id: 'c-nueva', nombre: 'Nueva Demo', usuario: 'MW-DEMO-9', liderPersonaId: 'c-fuera', fecha: '2026-12-31' }, 'c-omi');
    expect(a.lider?.id).toBe('OMI');
    const b = agregarCuentaAlArbol(l, { id: 'c-otra', nombre: 'Otra Demo', usuario: 'MW-DEMO-8', liderPersonaId: 'c-luz', fecha: '2026-12-31' }, 'c-omi');
    expect(b.lider?.id).toBe('LUZ');
    // Sin líder por omisión: como antes, sin líder.
    expect(agregarCuentaAlArbol(l, { id: 'c-tres', nombre: 'Tres Demo', usuario: 'MW-DEMO-7', liderPersonaId: 'c-fuera', fecha: '2026-12-31' }).lider).toBeNull();
  });
});

describe('editar la líder que va a quedar', () => {
  const conTipo: CuentaParaIgualar[] = cuentas.map(c => (['c-omi', 'c-luz', 'c-ana'].includes(c.id) ? { ...c, tipo: 'lider' } : c));
  it('sin editar, todo igual que hoy', () => {
    const plan = planIgualar(arbol(), conTipo, 'c-omi');
    expect(plan.map(d => [d.miembro.id, d.liderElegido?.id ?? null, d.editada, d.cuentaCambia])).toEqual(
      dif().diferencias.map(d => [d.miembro.id, d.liderQueDebe?.id ?? null, false, null]));
    expect(lideresParaElegir(arbol(), conTipo, 'c-omi').map(m => m.id)).toEqual(['ANA', 'LUZ', 'OMI']);
  });
  it('editar la líder cambia la vista previa y la cuenta que cambia', () => {
    const l = arbol();
    for (const x of [l[0], l[1], l[2]]) { x.manualRank = { '2026-12': 'plata' }; x.pointsHistory = { '2026-12': { p1: 2000, p2: 2000 } }; }
    const ed: Ediciones = new Map([['BEA', 'ANA']]);
    const fila = planIgualar(l, conTipo, 'c-omi', ed).find(d => d.miembro.id === 'BEA')!;
    expect([fila.editada, fila.liderElegido?.id, fila.movible, fila.cuentaCambia]).toEqual([true, 'ANA', true, { personaId: 'c-bea', antes: 'c-omi', despues: 'c-ana' }]);
    const sin = efectoIgualar(l, conTipo, 'c-omi', ['BEA'], ['2026-12']);
    const con = efectoIgualar(l, conTipo, 'c-omi', ['BEA'], ['2026-12'], ed);
    expect(JSON.stringify(con)).not.toBe(JSON.stringify(sin));
    expect(con.some(e => e.lider.id === 'ANA')).toBe(true);
  });
  it('con ciclo no se puede marcar', () => {
    // ANA (con HUG en su equipo) no puede quedar bajo HUG.
    const ed: Ediciones = new Map([['ANA', 'HUG']]);
    const fila = planIgualar(arbol(), conTipo, 'c-omi', ed).find(d => d.miembro.id === 'ANA')!;
    expect([fila.movible, fila.motivo]).toEqual([false, 'ciclo']);
    expect(fila.problema).toBeTruthy();
  });
  it('"su líder no está en el árbol" se puede marcar si eliges una líder válida', () => {
    const fila = planIgualar(arbol(), conTipo, 'c-omi', new Map([['DIA', 'LUZ']])).find(d => d.miembro.id === 'DIA')!;
    expect([fila.movible, fila.problema, fila.cuentaCambia?.despues]).toEqual([true, null, 'c-luz']);
    const l = arbol();
    const r = igualarArbol(l, conTipo, 'c-omi', ['DIA'], new Map([['DIA', 'LUZ']]));
    expect(r.movidas.map(m => [m.id, m.despues])).toEqual([['DIA', 'LUZ']]);
  });
  it('"Poner a todas las marcadas"', () => {
    const ed = ponerATodas(new Map(), ['ANA', 'CAR'], 'LUZ');
    const plan = planIgualar(arbol(), conTipo, 'c-omi', ed);
    expect(plan.filter(d => d.editada).map(d => [d.miembro.id, d.liderElegido?.id])).toEqual([['ANA', 'LUZ'], ['CAR', 'LUZ']]);
  });
});
