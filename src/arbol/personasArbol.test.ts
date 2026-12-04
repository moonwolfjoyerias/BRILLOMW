import { describe, expect, it } from 'vitest';
import {
  cambiarCuenta,
  contarPersonas,
  cuentasParaElegir,
  filasPersonasArbol,
  filtrarPersonas,
  puntosDesdeDiciembre,
  resumenCambio,
  cuentasParaLider,
  excluidasComoLider,
  guardadoCambioLider,
  resumenCambioLider,
  revisarAntesDeGuardarLider,
  textosCambioLider,
  MENSAJE_EQUIPO_CAMBIO,
  MENSAJE_LIDER_CAMBIO,
  MENSAJE_VINCULO_CAMBIO,
  TEXTO_CUENTA_FUERA,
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

describe('cambiar líder (con su equipo), buscando por cuenta de la página', () => {
  /** R → L → A, B; A → D → E; R → Z. Cada una con su cuenta, salvo B. Hay una cuenta (pF) que no está en el árbol. */
  const grande = (): Miembro[] => [
    { id: 'R', fullName: 'Rosa Raíz', leaderId: null, clientCode: 'MW0001', portalPersonaId: 'pR' },
    { id: 'L', fullName: 'Lidia Líder', leaderId: 'R', clientCode: 'MW0002', portalPersonaId: 'pL' },
    { id: 'A', fullName: 'Ana', leaderId: 'L', clientCode: 'MW0003', portalPersonaId: 'pA' },
    { id: 'B', fullName: 'Bety', leaderId: 'L', clientCode: 'MW0004' },
    { id: 'D', fullName: 'Dora', leaderId: 'A', clientCode: 'MW0005', portalPersonaId: 'pD' },
    { id: 'E', fullName: 'Eva', leaderId: 'D', clientCode: 'MW0006', portalPersonaId: 'pE' },
    { id: 'Z', fullName: 'ZOE H', leaderId: 'R', clientCode: '000777', portalPersonaId: 'pZ' }
  ];
  const CTAS = new Map([
    cuenta('pR', 'Rosa Raíz', 'MW0001'),
    cuenta('pL', 'Lidia Líder', 'MW0002'),
    cuenta('pA', 'Ana', 'MW0003'),
    cuenta('pD', 'Dora', 'MW0005'),
    cuenta('pE', 'Eva', 'MW0006'),
    cuenta('pZ', 'Zoe Herrera', 'MW0007'),
    cuenta('pF', 'Fabiola Fuera', 'MW0099'),
    cuenta('pX', 'Xóchitl Baja', 'MW0098', false)
  ].map(c => [c.id, c]));
  const resumen = (l: Miembro[], id: string, cuentaId: string | null) => {
    const r = resumenCambioLider(l, id, cuentaId, CTAS);
    if (typeof r === 'string') throw new Error(r);
    return r;
  };

  it('la confirmación cuenta N (todo su equipo) y D (directas) y usa el nombre de la cuenta', () => {
    const r = resumen(grande(), 'L', 'pZ');
    expect([r.equipoTotal, r.equipoDirectas]).toEqual([4, 2]);
    expect(r.nueva?.id).toBe('Z'); // por dentro, el miembro del árbol vinculado a la cuenta
    expect(textosCambioLider(r)).toEqual({
      pasa: 'Lidia Líder pasará de Rosa Raíz a Zoe Herrera (en el árbol: ZOE H).',
      equipo: 'Su equipo (4 personas en total, 2 directas) se va con ella.'
    });
    expect(TEXTO_OJO_LIDER).toBe('Ojo: el árbol no guarda quién era líder en meses pasados. Los rangos y comisiones de meses anteriores también se volverán a calcular con la líder nueva.');
  });

  it('mismo nombre en cuenta y árbol: sin "(en el árbol: …)"; sin equipo no sale la línea; dejar sin líder', () => {
    expect(textosCambioLider(resumen(grande(), 'B', 'pR')).pasa).toBe('Bety pasará de Lidia Líder a Rosa Raíz.');
    expect(textosCambioLider(resumen(grande(), 'E', null))).toEqual({ pasa: 'Eva pasará de Dora a ninguno (ahora es raíz).', equipo: null });
  });

  it('buscar por nombre de la cuenta, usuario o código', () => {
    const ids = (q: string) => cuentasParaLider(grande(), 'B', [...CTAS.values()], q).map(o => o.cuenta.id);
    expect(ids('herrera')).toEqual(['pZ']);      // nombre de la cuenta (en el árbol es "ZOE H")
    expect(ids('mw0007')).toEqual(['pZ']);       // usuario
    expect(ids('000777')).toEqual(['pZ']);       // código en el árbol
    expect(ids('xóchitl')).toEqual([]);          // de baja: no sale
    const z = cuentasParaLider(grande(), 'B', [...CTAS.values()], 'zoe')[0];
    expect(z).toMatchObject({ miembro: { id: 'Z' }, nombreDistinto: true, esActual: false });
  });

  it('una cuenta sin vincular sale pero no se puede elegir', () => {
    const f = cuentasParaLider(grande(), 'L', [...CTAS.values()], 'fabiola');
    expect(f).toHaveLength(1);
    expect(f[0].miembro).toBeNull();
    expect(resumenCambioLider(grande(), 'L', 'pF', CTAS)).toBe(TEXTO_CUENTA_FUERA);
    expect(TEXTO_CUENTA_FUERA).toBe('Esta cuenta no está en el árbol. Vincúlala primero con Cambiar cuenta.');
  });

  it('no salen la cuenta de la persona ni las de su equipo; elegir una a la fuerza da el error de ciclo', () => {
    const l = grande();
    const fuera = excluidasComoLider(l, 'L');
    expect([...fuera].sort()).toEqual(['A', 'B', 'D', 'E', 'L']);
    const ids = cuentasParaLider(l, 'L', [...CTAS.values()]).map(o => o.cuenta.id);
    expect(ids.sort()).toEqual(['pF', 'pR', 'pZ']);
    const antes = JSON.stringify(l);
    expect(resumenCambioLider(l, 'L', 'pE', CTAS)).toBe('No puedes elegir a alguien de su propio equipo como su nuevo líder (crearía un ciclo).');
    expect(JSON.stringify(l)).toBe(antes);
  });

  it('al guardar se usa reasignarLider con el id del miembro y la tabla muestra a la líder nueva', () => {
    const l = grande();
    const g = guardadoCambioLider(resumen(l, 'L', 'pZ'));
    expect(g.accion).toBe('cambiar_lider');
    expect(g.descripcion).toBe('Árbol: Lidia Líder ahora depende de Zoe Herrera (en el árbol: ZOE H)');
    expect(g.cambiar(l)).toBeNull();
    expect(l.find(m => m.id === 'L')!.leaderId).toBe('Z');
    const filas = filasPersonasArbol(l, CTAS);
    expect(filas.find(f => f.miembro.id === 'L')!.lider?.fullName).toBe('ZOE H');
    expect(filas.find(f => f.miembro.id === 'E')!.nivel).toBe(6); // su equipo se fue con ella
  });

  it('si el vínculo de la cuenta cambió antes de guardar, no se guarda nada', () => {
    const r = resumen(grande(), 'L', 'pZ');
    // Con las cuentas y el árbol que se ven ahora: alguien le pasó la cuenta pZ a Rosa.
    const ahora = grande().map(m => (m.id === 'Z' ? { ...m, portalPersonaId: undefined } : m.id === 'R' ? { ...m, portalPersonaId: 'pZ' } : m));
    expect(revisarAntesDeGuardarLider(r, ahora, CTAS)).toBe(MENSAJE_VINCULO_CAMBIO('Zoe Herrera'));
    expect(revisarAntesDeGuardarLider(r, grande(), CTAS)).toBeNull();
    // La cuenta se dio de baja.
    const baja = new Map(CTAS); baja.set('pZ', { ...CTAS.get('pZ')!, activa: false });
    expect(revisarAntesDeGuardarLider(r, grande(), baja)).toBe(MENSAJE_VINCULO_CAMBIO('Zoe Herrera'));
    // Dentro de la transacción, sobre el árbol más reciente.
    const antes = JSON.stringify(ahora);
    expect(guardadoCambioLider(r).cambiar(ahora)).toBe(MENSAJE_VINCULO_CAMBIO('Zoe Herrera'));
    expect(JSON.stringify(ahora)).toBe(antes);
  });

  it('si la cuenta cambió de persona entre la lista y "Continuar", no se acepta a la otra persona', () => {
    // En la lista, pZ estaba con Zoe (Z). Antes de "Continuar" se la pasaron a Rosa.
    const ahora = grande().map(m => (m.id === 'Z' ? { ...m, portalPersonaId: undefined } : m.id === 'R' ? { ...m, portalPersonaId: 'pZ' } : m));
    expect(resumenCambioLider(ahora, 'B', 'pZ', CTAS, 'Z')).toBe(MENSAJE_VINCULO_CAMBIO('Zoe Herrera'));
    // Sin la persona esperada sí la resolvería con Rosa: por eso la vista la manda siempre.
    expect(resumen(ahora, 'B', 'pZ').nueva?.id).toBe('R');
    // Si se la quitaron a todas, también es "cambió" (no "no está en el árbol").
    const sinNadie = grande().map(m => (m.id === 'Z' ? { ...m, portalPersonaId: undefined } : m));
    expect(resumenCambioLider(sinNadie, 'B', 'pZ', CTAS, 'Z')).toBe(MENSAJE_VINCULO_CAMBIO('Zoe Herrera'));
    // Sin cambios, pasa igual que antes.
    expect(resumenCambioLider(grande(), 'B', 'pZ', CTAS, 'Z')).toMatchObject({ nueva: { id: 'Z' } });
  });

  it('al guardar, todo se revisa otra vez contra el árbol de la transacción; si algo cambió no toca nada', () => {
    const r = resumen(grande(), 'L', 'pZ');
    const probar = (reciente: Miembro[], esperado: string) => {
      const antes = JSON.stringify(reciente);
      expect(guardadoCambioLider(r).cambiar(reciente)).toBe(esperado);
      expect(JSON.stringify(reciente)).toBe(antes);
    };
    // Otra persona ya le cambió la líder a Lidia: no se pisa ese cambio.
    probar(grande().map(m => (m.id === 'L' ? { ...m, leaderId: 'Z' } : m)), MENSAJE_LIDER_CAMBIO('Lidia Líder'));
    // Lidia ya no está.
    probar(grande().filter(m => m.id !== 'L'), 'Esa persona ya no existe en el árbol.');
    // La nueva líder ya no está.
    probar(grande().filter(m => m.id !== 'Z'), 'Esa líder ya no está en el árbol.');
    // La cuenta ya está con otra persona.
    probar(grande().map(m => (m.id === 'Z' ? { ...m, portalPersonaId: undefined } : m.id === 'R' ? { ...m, portalPersonaId: 'pZ' } : m)), MENSAJE_VINCULO_CAMBIO('Zoe Herrera'));
    // Su equipo cambió (se registró alguien debajo de Bety): los números de la confirmación ya no son ciertos.
    probar([...grande(), { id: 'N', fullName: 'Nueva', leaderId: 'B' }], MENSAJE_EQUIPO_CAMBIO('Lidia Líder'));
    // Lo mismo antes de guardar, con lo que se ve en pantalla.
    expect(revisarAntesDeGuardarLider(r, grande().map(m => (m.id === 'L' ? { ...m, leaderId: 'Z' } : m)), CTAS)).toBe(MENSAJE_LIDER_CAMBIO('Lidia Líder'));
    // Sin cambios, pasa.
    expect(guardadoCambioLider(r).cambiar(grande())).toBeNull();
  });

  it('si en el árbol más reciente ya sería un ciclo, el guardado regresa el error', () => {
    const r = resumen(grande(), 'L', 'pZ');
    const reciente = grande();
    expect(reasignarLider(reciente, 'Z', 'E')).toBeNull(); // alguien puso a Zoe debajo de Eva
    const antes = JSON.stringify(reciente);
    expect(guardadoCambioLider(r).cambiar(reciente)).toBe('No puedes elegir a alguien de su propio equipo como su nuevo líder (crearía un ciclo).');
    expect(JSON.stringify(reciente)).toBe(antes);
  });
});
