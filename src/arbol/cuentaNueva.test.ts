// Una cuenta nueva de la página entra al árbol del Plan MW: debajo de su
// líder, ligada a su cuenta; si ya estaba registrada a mano, solo se liga.
import { describe, expect, it } from 'vitest';
import { agregarCuentaAlArbol, type Miembro } from './modelo';
import { cuentasFueraDelArbol, type CuentaPagina } from './personasArbol';

const arbol = (): Miembro[] => [
  { id: 'm-celia', fullName: 'Celia Torres', leaderId: null, clientCode: 'MW0001', portalPersonaId: 'p-celia' },
  { id: 'm-rosa', fullName: 'Rosa Pérez', leaderId: 'm-celia', clientCode: 'MW0002', portalPersonaId: 'p-rosa' },
  { id: 'm-ines', fullName: 'Inés Gómez', leaderId: 'm-rosa', clientCode: 'MW0003', portalPersonaId: null }
];
const HOY = '2026-12-10T18:00:00.000Z';

describe('agregar una cuenta al árbol', () => {
  it('queda debajo de la persona del árbol ligada a su líder, y ligada a su cuenta', () => {
    const l = arbol();
    const r = agregarCuentaAlArbol(l, { id: 'p-bety', nombre: 'Bety Ruiz', usuario: 'mw0420', liderPersonaId: 'p-rosa', fecha: HOY });
    expect(r.nuevo).toBe(true);
    expect(r.lider?.id).toBe('m-rosa');
    expect(r.miembro).toMatchObject({ fullName: 'Bety Ruiz', leaderId: 'm-rosa', portalPersonaId: 'p-bety', clientCode: 'MW0420', joinedAt: '2026-12-10', ticketNumber: '' });
    expect(l).toHaveLength(4);
  });

  it('si su líder no está en el árbol (o no tiene), queda sin líder', () => {
    const l = arbol();
    expect(agregarCuentaAlArbol(l, { id: 'p-x', nombre: 'Xóchitl Luna', usuario: 'MW0500', liderPersonaId: 'p-nadie', fecha: HOY }).miembro.leaderId).toBeNull();
    expect(agregarCuentaAlArbol(l, { id: 'p-y', nombre: 'Yola Díaz', usuario: 'MW0501', liderPersonaId: null, fecha: HOY }).miembro.leaderId).toBeNull();
  });

  it('si ya estaba registrada a mano (membresía o nombre), no la repite: solo la liga', () => {
    const l = arbol();
    const r = agregarCuentaAlArbol(l, { id: 'p-ines', nombre: 'Inés Gómez', usuario: 'MW0003', liderPersonaId: 'p-rosa', fecha: HOY });
    expect(r.nuevo).toBe(false);
    expect(l).toHaveLength(3);
    expect(l.find(m => m.id === 'm-ines')?.portalPersonaId).toBe('p-ines');
  });
});

describe('cuentas que no están en el árbol', () => {
  it('solo las activas sin lugar en el árbol (ni ligadas, ni por membresía o nombre)', () => {
    const cuentas = new Map<string, CuentaPagina>([
      ['p-rosa', { id: 'p-rosa', nombre: 'Rosa Pérez', usuario: 'MW0002', activa: true }],
      ['p-ines', { id: 'p-ines', nombre: 'Inés Gómez', usuario: 'MW0003', activa: true }],
      ['p-bety', { id: 'p-bety', nombre: 'Bety Ruiz', usuario: 'MW0420', activa: true, liderId: 'p-rosa' }],
      ['p-baja', { id: 'p-baja', nombre: 'Cuenta de Baja', usuario: 'MW0999', activa: false }]
    ]);
    expect(cuentasFueraDelArbol(arbol(), cuentas).map(c => c.id)).toEqual(['p-bety']);
  });
});
