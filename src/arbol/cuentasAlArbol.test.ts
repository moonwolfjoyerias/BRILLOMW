// Toda cuenta nueva queda directo en el árbol, debajo de su líder y ligada a
// su cuenta, sin vincularla a mano.
import { describe, expect, it } from 'vitest';
import { agregarVarias, cuentasNuevasSinArbol, DESDE_AUTOMATICO, textoVarias } from './cuentasAlArbol';
import type { Miembro } from './modelo';

const arbol = (): Miembro[] => [
  { id: 'm-giovani', fullName: 'Giovani Sandoval', leaderId: null, clientCode: 'MW0100', portalPersonaId: 'p-giovani' },
  { id: 'm-ana', fullName: 'Ana Ruiz', leaderId: 'm-giovani', clientCode: 'MW0101', portalPersonaId: null }
];
const persona = (id: string, nombre: string, extra: Partial<{ usuario: string; liderId: string | null; fechaAlta: string; estado: string }> = {}) =>
  ({ id, nombre, usuario: '', liderId: null, fechaAlta: '2026-12-11T10:00:00.000Z', estado: 'activa', ...extra });

describe('cuentas nuevas al árbol', () => {
  it('una líder nueva y su equipo, en el mismo guardado: el equipo queda debajo de ella', () => {
    const l = arbol();
    const r = agregarVarias(l, [
      { id: 'p-gloria', nombre: 'Gloria Sandoval', usuario: 'MW0420', liderPersonaId: 'p-giovani' },
      { id: 'p-luz', nombre: 'Luz Mar', usuario: 'MW0421', liderPersonaId: 'p-gloria' }
    ], '2026-12-11T10:00:00.000Z');
    expect(r.agregadas.map(a => [a.cuenta.nombre, a.lider?.fullName])).toEqual([['Gloria Sandoval', 'Giovani Sandoval'], ['Luz Mar', 'Gloria Sandoval']]);
    const gloria = l.find(m => m.portalPersonaId === 'p-gloria')!;
    expect(l.find(m => m.portalPersonaId === 'p-luz')!.leaderId).toBe(gloria.id);
    expect(textoVarias(r)).toContain('Gloria Sandoval (MW0420) debajo de Giovani Sandoval');
  });

  it('si ya está ligada no se toca; si estaba registrada a mano, solo se liga', () => {
    const l = arbol();
    const r = agregarVarias(l, [
      { id: 'p-giovani', nombre: 'Giovani Sandoval', usuario: 'MW0100', liderPersonaId: null },
      { id: 'p-ana', nombre: 'Ana Ruiz', usuario: 'MW0101', liderPersonaId: 'p-giovani' }
    ], '2026-12-11T10:00:00.000Z');
    expect(r.agregadas).toEqual([]);
    expect(r.ligadas.map(c => c.id)).toEqual(['p-ana']);
    expect(l).toHaveLength(2);
    expect(l.find(m => m.id === 'm-ana')!.portalPersonaId).toBe('p-ana');
  });

  it('se ponen solas las cuentas dadas de alta desde el inicio del cambio que no están ligadas; las de antes y las de baja, no', () => {
    const r = cuentasNuevasSinArbol(arbol(), [
      persona('p-giovani', 'Giovani Sandoval', { usuario: 'MW0100' }),
      persona('p-vieja', 'Cuenta Vieja', { fechaAlta: '2026-11-20T10:00:00.000Z' }),
      persona('p-baja', 'Dada de Baja', { estado: 'baja' }),
      persona('p-luz', 'Luz Mar', { liderId: 'p-gloria', fechaAlta: '2026-12-12T09:00:00.000Z' }),
      persona('p-gloria', 'Gloria Sandoval', { liderId: 'p-giovani', fechaAlta: `${DESDE_AUTOMATICO}T18:00:00.000Z` })
    ]);
    // De la más vieja a la más nueva (la líder antes que su equipo).
    expect(r.map(c => c.id)).toEqual(['p-gloria', 'p-luz']);
    expect(r[0].liderPersonaId).toBe('p-giovani');
  });
});
