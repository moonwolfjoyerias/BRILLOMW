import { describe, expect, it } from 'vitest';
import {
  cambiarCuenta,
  contarPersonas,
  cuentasParaElegir,
  filasPersonasArbol,
  filtrarPersonas,
  puntosDesdeDiciembre,
  resumenCambio,
  MENSAJE_CUENTA_OCUPADA,
  type CuentaPagina
} from './personasArbol';
import type { Miembro } from './modelo';
import type { CompraParaPuntos } from '../compras/puntos';

const cuenta = (id: string, nombre: string, usuario: string, activa = true): CuentaPagina => ({ id, nombre, usuario, activa });
const CUENTAS = new Map([
  cuenta('pL', 'Lidia Líder', 'MW0001'),
  cuenta('pA', 'Ana López García', 'MW0002'),
  cuenta('pB', 'Bety Ruiz', 'MW0003'),
  cuenta('pC', 'Carla Díaz', 'MW0004'),
  cuenta('pX', 'Xóchitl Baja', 'MW0099', false)
].map(c => [c.id, c]));

/** L (líder) → A, B, C; A → D. A tiene nombre distinto al de su cuenta; C y D sin cuenta. */
function arbol(): Miembro[] {
  return [
    { id: 'L', fullName: 'LIDIA LIDER', leaderId: null, clientCode: 'MW0001', portalPersonaId: 'pL' },
    { id: 'A', fullName: 'ANA LOPEZ', leaderId: 'L', clientCode: 'MW0002', portalPersonaId: 'pA' },
    { id: 'B', fullName: 'Bety Ruiz', leaderId: 'L', clientCode: 'MW0003', portalPersonaId: 'pB' },
    { id: 'C', fullName: 'Carmen Soto', leaderId: 'L', clientCode: 'MW0005' },
    { id: 'D', fullName: 'Dora Pérez', leaderId: 'A', portalPersonaId: 'p-borrada' }
  ];
}

const compra = (personaId: string, fechaCuenta: string, normal: number): CompraParaPuntos => ({ tipo: 'venta', personaId, estado: 'confirmada', fechaCuenta, normal });

describe('una cuenta solo con una persona del árbol', () => {
  it('una cuenta ya vinculada no se puede vincular a otra persona (y no cambia nada)', () => {
    const l = arbol();
    const antes = JSON.stringify(l);
    expect(cambiarCuenta(l, 'C', 'pA')).toBe(MENSAJE_CUENTA_OCUPADA('ANA LOPEZ'));
    expect(MENSAJE_CUENTA_OCUPADA('ANA LOPEZ')).toBe('Esa cuenta ya está vinculada con ANA LOPEZ. Primero quítale el vínculo.');
    expect(JSON.stringify(l)).toBe(antes);
  });

  it('una cuenta libre sí: la persona deja su cuenta anterior y nadie más queda con la nueva', () => {
    const l = arbol();
    expect(cambiarCuenta(l, 'B', 'pC')).toBeNull();
    expect(l.find(m => m.id === 'B')!.portalPersonaId).toBe('pC');
    expect(l.filter(m => m.portalPersonaId === 'pC')).toHaveLength(1);
    expect(l.some(m => m.portalPersonaId === 'pB')).toBe(false);
    expect(l).toHaveLength(5); // nunca borra personas
  });

  it('quitar vínculo deja a la persona como "Sin cuenta"', () => {
    const l = arbol();
    expect(cambiarCuenta(l, 'B', '')).toBeNull();
    const fila = filasPersonasArbol(l, CUENTAS).find(f => f.miembro.id === 'B')!;
    expect(fila.cuenta).toBeNull();
    expect(filtrarPersonas(filasPersonasArbol(l, CUENTAS), 'sin-cuenta').map(f => f.miembro.id)).toContain('B');
    expect(l).toHaveLength(5);
  });

  it('quitar vínculo a quien no tiene cuenta da error', () => {
    expect(cambiarCuenta(arbol(), 'C', '')).toBe('Esa persona no tiene cuenta vinculada.');
  });
});

describe('puntos que se moverán (diciembre 2026 en adelante)', () => {
  it('cuenta con compras de 1,000 en diciembre → 1,000 (noviembre no cuenta)', () => {
    const compras = [
      compra('pC', '2026-12-03T18:00:00.000Z', 600),
      compra('pC', '2026-12-20T18:00:00.000Z', 400),
      compra('pC', '2026-11-20T18:00:00.000Z', 5000),
      compra('pB', '2026-12-05T18:00:00.000Z', 777)
    ];
    expect(puntosDesdeDiciembre(compras, 'pC')).toEqual({ porMes: [{ mk: '2026-12', puntos: 1000 }], total: 1000 });
  });

  it('resumen al cambiar: la anterior sale y la nueva llega, sin escribir nada', () => {
    const l = arbol();
    l.find(m => m.id === 'B')!.fullName = 'Beatriz R.'; // así B no se encuentra por nombre
    l.find(m => m.id === 'B')!.clientCode = 'OTRO';     // ni por membresía
    const antes = JSON.stringify(l);
    const compras = [compra('pC', '2026-12-03T18:00:00.000Z', 1000), compra('pB', '2026-12-04T18:00:00.000Z', 250)];
    const r = resumenCambio(l, 'B', 'pC', CUENTAS, compras);
    expect(r).toMatchObject({ puntosAnterior: 250, puntosNueva: 1000, anteriorSigueAqui: false });
    expect(typeof r !== 'string' && [r.anterior?.id, r.nueva?.id]).toEqual(['pB', 'pC']);
    expect(JSON.stringify(l)).toBe(antes);
  });

  it('si la cuenta anterior se le sigue encontrando por membresía, sus puntos no se mueven', () => {
    const r = resumenCambio(arbol(), 'B', '', CUENTAS, [compra('pB', '2026-12-04T18:00:00.000Z', 250)]);
    expect(r).toMatchObject({ anteriorSigueAqui: true, puntosAnterior: 0, nueva: null });
  });

  it('el resumen respeta la regla de una sola persona por cuenta', () => {
    expect(resumenCambio(arbol(), 'C', 'pB', CUENTAS, [])).toBe(MENSAJE_CUENTA_OCUPADA('Bety Ruiz'));
  });
});

describe('filas, contadores y filtros', () => {
  const filas = filasPersonasArbol(arbol(), CUENTAS);

  it('líder, nivel y cuenta de cada persona', () => {
    const d = filas.find(f => f.miembro.id === 'D')!;
    expect(d.lider?.id).toBe('A');
    expect(d.nivel).toBe(3);
    expect(d.cuenta).toBeNull();
    expect(d.cuentaPerdida).toBe(true);
    expect(filas.find(f => f.miembro.id === 'L')!.nivel).toBe(1);
  });

  it('contadores', () => {
    // A: "ANA LOPEZ" vs "Ana López García" → nombre distinto. L: "LIDIA LIDER" = "Lidia Líder" (igual al normalizar).
    expect(contarPersonas(filas)).toEqual({ total: 5, vinculadas: 3, sinCuenta: 2, nombreDistinto: 1 });
  });

  it('filtros', () => {
    const ids = (f: Parameters<typeof filtrarPersonas>[1], q = '') => filtrarPersonas(filas, f, q).map(x => x.miembro.id).sort();
    expect(ids('todas')).toEqual(['A', 'B', 'C', 'D', 'L']);
    expect(ids('sin-cuenta')).toEqual(['C', 'D']);
    expect(ids('vinculadas')).toEqual(['A', 'B', 'L']);
    expect(ids('nombre-distinto')).toEqual(['A']);
  });

  it('buscador por nombre (del árbol o de la cuenta), código o usuario', () => {
    const ids = (q: string, f: Parameters<typeof filtrarPersonas>[1] = 'todas') => filtrarPersonas(filas, f, q).map(x => x.miembro.id).sort();
    expect(ids('garcía')).toEqual(['A']);
    expect(ids('mw0005')).toEqual(['C']);
    expect(ids('MW0003')).toEqual(['B']);
    expect(ids('carmen', 'vinculadas')).toEqual([]);
  });

  it('cuentas para elegir: solo activas y las de nombre parecido primero', () => {
    const c = arbol().find(m => m.id === 'A')!;
    const lista = cuentasParaElegir(c, [...CUENTAS.values()]);
    expect(lista[0]).toMatchObject({ cuenta: { id: 'pA' }, sugerida: true });
    expect(lista.some(x => x.cuenta.id === 'pX')).toBe(false);
    expect(cuentasParaElegir(c, [...CUENTAS.values()], 'MW0004').map(x => x.cuenta.id)).toEqual(['pC']);
  });
});
