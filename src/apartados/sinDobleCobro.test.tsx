// Apartados sin doble cobro: excedente con saldo a favor (sí se descuenta),
// "Aplicar excedente" con reparto y piezas que se pueden quitar, caja que no
// cobra piezas de un apartado de la misma persona y aviso al liquidar en $0.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ReactNode } from 'react';
import * as F from '../pagina/firestoreFalsa';

vi.mock('../datos/firestore', async () => ({ ...(await import('../pagina/firestoreFalsa')), onSnapshot: () => () => {}, serverTimestamp: () => 'HORA' }));
vi.mock('../firebase', () => ({ app: {}, db: {}, auth: {} }));
vi.mock('../piloto', () => ({ PILOTO: false }));
vi.mock('../vistas/Modal', () => ({
  MarcoModal: ({ titulo, children }: { titulo: string; children: ReactNode }) => <div className="modal"><h2>{titulo}</h2>{children}</div>,
  AccionesModal: ({ children }: { children: ReactNode }) => <div className="acciones">{children}</div>,
  useEnvio: () => ({ enviando: false, error: null, setError: () => {}, enviar: async () => {} })
}));

const M = await import('./modelo');
const { ejecutarAccion, COL_VENTANAS } = await import('./acciones');
const { piezasEnApartado, bloqueadas } = await import('./enCaja');
const { COL_SALDOS } = await import('../venta/cambios');
const { CamposPago, NOTA_PAGO_LOCAL_EXCEDENTE } = await import('../vistas/Apartados');
const { PiezasEnApartado } = await import('../vistas/Vender');
import type { DatosPieza, Resultado, Ventana } from './modelo';
import type { PerfilUsuario } from '../sesion/perfil';

const ADMIN: PerfilUsuario = { uid: 'a', usuario: 'admin', nombre: 'Celia', rol: 'admin' };
const STAFF: PerfilUsuario = { uid: 's', usuario: 'staff', nombre: 'Karla', rol: 'staff' };
const T0 = new Date('2026-12-01T15:00:00Z');
const ok = (r: Resultado) => { if (!r.ok) throw new Error(r.error); return r.ventana; };
const pieza = (n: number, total: number): DatosPieza => ({ productoId: `p${n}`, varianteId: 'v1', producto: `Anillo ${n}`, variante: '6', colorOro: 'Dorado', material: 'oro-laminado', total });

/** Ventana activa de Rosa con 3 piezas ($100, $200, $300) y depósito de $50 por transferencia. */
function activa(): Ventana {
  let v = ok(M.abrirVentana({ usuarioId: 'p-rosa', usuarioNombre: 'Rosa', telefono: '', categoria: 'normal' }, pieza(1, 100), 0, 'V', T0));
  v = ok(M.agregarPieza(v, pieza(2, 200), 'V', T0));
  v = ok(M.agregarPieza(v, pieza(3, 300), 'V', T0));
  return ok(M.confirmarDeposito(v, { monto: 50, metodo: 'transferencia', referencia: 'R1' }, 'V', T0));
}

beforeEach(() => F.reiniciar());

describe('1. Agregar excedente con saldo a favor', () => {
  it('sí descuenta del saldo y queda marcado como saldo a favor al aplicarlo', async () => {
    const v = activa();
    F.datos.set(`${COL_VENTANAS}/${v.id}`, structuredClone(v) as never);
    F.datos.set(`${COL_SALDOS}/p-rosa`, { personaId: 'p-rosa', saldo: 500 });
    const r = await ejecutarAccion(null as never, {
      ventanaId: v.id,
      usarSaldo: { personaId: 'p-rosa', nombre: 'Rosa', monto: 300 },
      accion: a => M.agregarExcedente(a!, { monto: 300, metodo: 'saldo_favor', referencia: null }, 'Karla')
    }, STAFF, 'tienda');
    expect(r.ok).toBe(true);
    expect(F.datos.get(`${COL_SALDOS}/p-rosa`)!.saldo).toBe(200);
    const guardada = F.datos.get(`${COL_VENTANAS}/${v.id}`) as unknown as Ventana;
    expect(guardada).toMatchObject({ depositoExcedente: 300, excedenteConSaldo: 300 });
    const aplicada = ok(M.aplicarExcedente(guardada, 'Karla', T0));
    expect(aplicada.apartados[0].pagos.at(-1)).toMatchObject({ monto: 100, metodo: 'saldo_favor', tipo: 'excedente_aplicado' });
    expect(aplicada.excedenteConSaldo).toBe(0);
  });
  it('la caja ofrece "Saldo a favor" y "Pago en local" avisa que es solo dinero de hoy', () => {
    const html = renderToStaticMarkup(<CamposPago metodo="local" setMetodo={() => {}} referencia="" setReferencia={() => {}} saldo={500} />);
    expect(html).toContain('Saldo a favor');
    expect(NOTA_PAGO_LOCAL_EXCEDENTE).toBe('Solo dinero que entró hoy a la caja. Si es su saldo a favor, elige Saldo a favor.');
  });
});

describe('2. Aplicar excedente: reparto y piezas que se quitan', () => {
  const conExcedente = () => ok(M.agregarExcedente(activa(), { monto: 250, metodo: 'transferencia', referencia: 'R2' }, 'V', T0));
  it('muestra a qué piezas va cuánto', () => {
    const plan = M.planExcedente(conExcedente());
    expect(plan.asignaciones.map(a => [a.pieza.producto, a.monto])).toEqual([['Anillo 1', 100], ['Anillo 2', 150]]);
    expect(plan).toMatchObject({ aplicado: 250, restante: 0 });
  });
  it('quitando una pieza, va a las demás y la quitada no recibe nada', () => {
    const v = conExcedente();
    const plan = M.planExcedente(v, [v.apartados[0].id]);
    expect(plan.asignaciones.map(a => [a.pieza.producto, a.monto])).toEqual([['Anillo 2', 200], ['Anillo 3', 50]]);
    const r = ok(M.aplicarExcedente(v, 'V', T0, [v.apartados[0].id]));
    expect(r.apartados.map(p => p.saldo)).toEqual([100, 0, 250]);
    expect(r.depositoExcedente).toBe(0);
  });
  it('si se quitan todas, no aplica nada', () => {
    const v = conExcedente();
    expect(M.aplicarExcedente(v, 'V', T0, v.apartados.map(p => p.id)).ok).toBe(false);
  });
});

describe('3. Caja: piezas que están en un apartado', () => {
  const linea = (n: number) => ({ clave: `p${n}|v1`, productoId: `p${n}`, varianteId: 'v1' });
  it('de la misma persona: se bloquea; de otra clienta o público: solo aviso', () => {
    const v = activa();
    const misma = piezasEnApartado([linea(2)], 'p-rosa', [v], []);
    expect(misma).toHaveLength(1);
    expect(bloqueadas(misma)).toHaveLength(1);
    expect(misma[0]).toMatchObject({ dueña: 'Rosa', mismaPersona: true });
    const otra = piezasEnApartado([linea(2)], 'p-ana', [v], []);
    expect(otra[0].mismaPersona).toBe(false);
    expect(bloqueadas(otra)).toHaveLength(0);
    expect(bloqueadas(piezasEnApartado([linea(2)], null, [v], []))).toHaveLength(0);
  });
  it('liquidada: se bloquea mientras su pedido no se entrega', () => {
    const base = activa();
    const v = ok(M.liquidar(base, [base.apartados[1].id], { metodo: 'local', referencia: null }, null, 'V', T0));
    const p2 = v.apartados[1];
    const pedido = (estado: string) => ({ origen: 'apartado' as const, ventanaId: v.id, estado: estado as never, piezas: [{ id: p2.id }] as never });
    expect(bloqueadas(piezasEnApartado([linea(2)], 'p-rosa', [v], [pedido('en_bolsita')]))).toHaveLength(1);
    expect(bloqueadas(piezasEnApartado([linea(2)], 'p-rosa', [v], [pedido('entregado')]))).toHaveLength(0);
  });
  it('solo Administración puede cobrarla de todos modos (con motivo)', () => {
    const ps = piezasEnApartado([linea(2)], 'p-rosa', [activa()], []);
    const comoAdmin = renderToStaticMarkup(<PiezasEnApartado piezas={ps} perfil={ADMIN} onCerrar={() => {}} onSeguir={async () => null} />);
    const comoStaff = renderToStaticMarkup(<PiezasEnApartado piezas={ps} perfil={STAFF} onCerrar={() => {}} onSeguir={async () => null} />);
    expect(comoStaff).toContain('está en el apartado de Rosa. Cóbrala desde Apartados.');
    expect(comoStaff).not.toContain('Cobrar de todos modos');
    expect(comoAdmin).toContain('Cobrar de todos modos');
    expect(comoAdmin).toContain('motivo');
  });
});

describe('4. Liquidar en $0 con saldo a favor', () => {
  it('avisa si las piezas elegidas ya están en $0 y el dinero vino de su saldo', () => {
    let v = ok(M.agregarExcedente(activa(), { monto: 600, metodo: 'saldo_favor', referencia: null }, 'V', T0));
    v = ok(M.aplicarExcedente(v, 'V', T0));
    expect(M.avisoLiquidarEnCero(v, v.apartados.map(p => p.id))).toMatch(/cobro doble/);
  });
  it('no avisa si todavía hay algo por cobrar o el dinero no vino de su saldo', () => {
    const v = activa();
    expect(M.avisoLiquidarEnCero(v, v.apartados.map(p => p.id))).toBeNull();
    let w = ok(M.agregarExcedente(activa(), { monto: 600, metodo: 'transferencia', referencia: 'R9' }, 'V', T0));
    w = ok(M.aplicarExcedente(w, 'V', T0));
    expect(M.avisoLiquidarEnCero(w, w.apartados.map(p => p.id))).toBeNull();
  });
});
