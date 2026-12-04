import { describe, expect, it } from 'vitest';
import {
  cambiarCuenta,
  contarPersonas,
  cuentasParaElegir,
  filasPersonasArbol,
  filtrarPersonas,
  puntosDesdeDiciembre,
  resumenCambio,
  excluidasComoLider,
  guardadoCambioLider,
  resumenCambioLider,
  textosCambioLider,
  MENSAJE_CUENTA_OCUPADA,
  TEXTO_OJO_LIDER,
  type CuentaPagina
} from './personasArbol';
import { reasignarLider, type Miembro } from './modelo';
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

describe('cambiar líder (con su equipo)', () => {
  /** R → L → A, B; A → D → E; R → Z. */
  const grande = (): Miembro[] => [
    { id: 'R', fullName: 'Rosa Raíz', leaderId: null },
    { id: 'L', fullName: 'Lidia Líder', leaderId: 'R' },
    { id: 'A', fullName: 'Ana', leaderId: 'L' },
    { id: 'B', fullName: 'Bety', leaderId: 'L' },
    { id: 'D', fullName: 'Dora', leaderId: 'A' },
    { id: 'E', fullName: 'Eva', leaderId: 'D' },
    { id: 'Z', fullName: 'Zoe', leaderId: 'R' }
  ];

  it('la confirmación cuenta N (todo su equipo) y D (directas)', () => {
    const r = resumenCambioLider(grande(), 'L', 'Z');
    if (typeof r === 'string') throw new Error(r);
    expect([r.equipoTotal, r.equipoDirectas]).toEqual([4, 2]);
    expect(textosCambioLider(r)).toEqual({
      pasa: 'Lidia Líder pasará de Rosa Raíz a Zoe.',
      equipo: 'Su equipo (4 personas en total, 2 directas) se va con ella.'
    });
    expect(TEXTO_OJO_LIDER).toBe('Ojo: el árbol no guarda quién era líder en meses pasados. Los rangos y comisiones de meses anteriores también se volverán a calcular con la líder nueva.');
  });

  it('sin equipo no muestra la línea del equipo; a raíz y desde raíz', () => {
    const sola = resumenCambioLider(grande(), 'E', null);
    if (typeof sola === 'string') throw new Error(sola);
    expect(textosCambioLider(sola)).toEqual({ pasa: 'Eva pasará de Dora a ninguno (ahora es raíz).', equipo: null });
    const raiz = resumenCambioLider(grande(), 'R', 'X-no-existe');
    expect(raiz).toBe('Esa líder ya no está en el árbol.');
  });

  it('la lista de "Nueva líder" no incluye a la persona ni a su equipo', () => {
    const fuera = excluidasComoLider(grande(), 'L');
    expect([...fuera].sort()).toEqual(['A', 'B', 'D', 'E', 'L']);
    const posibles = grande().filter(m => !fuera.has(m.id)).map(m => m.id);
    expect(posibles).toEqual(['R', 'Z']);
  });

  it('elegir a alguien de su equipo da el error de reasignarLider y no cambia nada', () => {
    const l = grande();
    const antes = JSON.stringify(l);
    expect(resumenCambioLider(l, 'L', 'E')).toBe('No puedes elegir a alguien de su propio equipo como su nuevo líder (crearía un ciclo).');
    expect(JSON.stringify(l)).toBe(antes);
  });

  it('al guardar se usa reasignarLider y la tabla muestra a la líder nueva', () => {
    const l = grande();
    const r = resumenCambioLider(l, 'L', 'Z');
    if (typeof r === 'string') throw new Error(r);
    const g = guardadoCambioLider(r);
    expect(g.accion).toBe('cambiar_lider');
    expect(g.descripcion).toBe('Árbol: Lidia Líder ahora depende de Zoe');
    expect(g.cambiar(l)).toBeNull();
    const filas = filasPersonasArbol(l, new Map());
    expect(filas.find(f => f.miembro.id === 'L')!.lider?.fullName).toBe('Zoe');
    expect(filas.find(f => f.miembro.id === 'E')!.nivel).toBe(6); // su equipo se fue con ella
    expect(l.find(m => m.id === 'A')!.leaderId).toBe('L');
  });

  it('si en el árbol más reciente ya sería un ciclo, el guardado regresa el error', () => {
    const viejo = grande();
    const r = resumenCambioLider(viejo, 'L', 'Z');
    if (typeof r === 'string') throw new Error(r);
    const reciente = grande();
    expect(reasignarLider(reciente, 'Z', 'E')).toBeNull(); // alguien puso a Zoe debajo de Eva
    const antes = JSON.stringify(reciente);
    expect(guardadoCambioLider(r).cambiar(reciente)).toBe('No puedes elegir a alguien de su propio equipo como su nuevo líder (crearía un ciclo).');
    expect(JSON.stringify(reciente)).toBe(antes);
  });
});
