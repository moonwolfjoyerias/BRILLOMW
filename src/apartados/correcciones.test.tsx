// Correcciones de Administración en apartados: crédito y compras que no
// cuentan. Staff y Encargado no ven los botones. Firestore de mentira.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import * as F from '../pagina/firestoreFalsa';

vi.mock('../datos/firestore', async () => ({ ...(await import('../pagina/firestoreFalsa')), onSnapshot: () => () => {} }));
vi.mock('../firebase', () => ({ app: {}, db: {}, auth: {} }));
vi.mock('../piloto', () => ({ PILOTO: false }));

const { corregirCredito, marcarNoCuenta, planMWAntesDespues, textoCambioCredito, textoCambioPlan, volverAContar } = await import('./correcciones');
const { CreditosApartados } = await import('../vistas/CorreccionesApartados');
const { botonCorreccion } = await import('../vistas/HistorialComprasPersona');
const { COL_COMPRAS } = await import('../compras/modelo');
const { puntosDelMesPorPersona } = await import('../compras/puntos');
import type { DocCompra } from '../compras/modelo';
import type { PerfilUsuario } from '../sesion/perfil';

const ADMIN: PerfilUsuario = { uid: 'a', usuario: 'admin', nombre: 'Celia', rol: 'admin' };
const ENCARGADO: PerfilUsuario = { uid: 'e', usuario: 'enc', nombre: 'Mariana', rol: 'encargado' };
const STAFF: PerfilUsuario = { uid: 's', usuario: 'staff', nombre: 'Karla', rol: 'staff' };

const pieza = (piezaId: string, monto: number, fecha: string): DocCompra => ({
  tipo: 'apartado', ventanaId: 'V1', piezaId, personaId: 'p-rosa', personaNombre: 'Rosa', producto: `Anillo ${piezaId}`, monto,
  estado: 'confirmada', fechaCuenta: fecha, fechaLiquidacion: fecha, origen: 'brillo', por: 'x', porRol: 'admin', en: fecha
});
const ID_A = 'pz__V1__a';
const ID_B = 'pz__V1__b';
const mesRosa = () => puntosDelMesPorPersona([...F.datos].filter(([k]) => k.startsWith(`${COL_COMPRAS}/`)).map(([, d]) => d as never), '2026-12').get('p-rosa')?.mes ?? 0;

beforeEach(() => {
  F.reiniciar();
  F.datos.set(`${COL_COMPRAS}/${ID_A}`, pieza('a', 928.4, '2026-12-05T18:00:00.000Z') as never);
  F.datos.set(`${COL_COMPRAS}/${ID_B}`, pieza('b', 928.4, '2026-12-08T18:00:00.000Z') as never);
  F.datos.set('apartadosMeta/creditos', { 'p-rosa': 186.8, 'p-ana': 50 });
});

describe('crédito de apartados', () => {
  it('Admin lo corrige con motivo; queda en la bitácora con antes y después', async () => {
    expect(await corregirCredito(null as never, { id: 'p-rosa', nombre: 'Rosa' }, 0, '', ADMIN, 'tienda')).toMatch(/motivo/);
    expect(F.datos.get('apartadosMeta/creditos')!['p-rosa']).toBe(186.8);
    expect(await corregirCredito(null as never, { id: 'p-rosa', nombre: 'Rosa' }, 0, 'Ya se usó', ADMIN, 'tienda')).toBeNull();
    expect(F.datos.get('apartadosMeta/creditos')).toEqual({ 'p-ana': 50 });
    const reg = [...F.datos.entries()].find(([k, v]) => k.startsWith('auditoria/') && v.accion === 'corregir_credito_apartado')?.[1];
    expect(String(reg?.descripcion)).toMatch(/\$186\.80 → \$0\.00.*Ya se usó/);
    expect(textoCambioCredito(186.8, 0)).toBe('Crédito: $186.80 → $0.00');
  });
  it('Staff y Encargado no pueden corregirlo', async () => {
    expect(await corregirCredito(null as never, { id: 'p-rosa', nombre: 'Rosa' }, 0, 'x', ENCARGADO, 'tienda')).toMatch(/Solo Administración/);
    expect(await corregirCredito(null as never, { id: 'p-rosa', nombre: 'Rosa' }, 0, 'x', STAFF, 'tienda')).toMatch(/Solo Administración/);
    expect(F.datos.get('apartadosMeta/creditos')!['p-rosa']).toBe(186.8);
  });
});

describe('compras que no cuentan', () => {
  it('"No cuenta" deja de sumar en Plan MW y "Volver a contar" la regresa con su fecha', async () => {
    expect(mesRosa()).toBe(1856.8);
    const docs = () => new Map([...F.datos].filter(([k]) => k.startsWith(`${COL_COMPRAS}/`)).map(([k, d]) => [k.split("/")[1], d as unknown as DocCompra]));
    const previa = planMWAntesDespues(docs(), ID_B, false)!;
    expect(textoCambioPlan(previa)).toBe('Plan MW: $1,856.80 → $928.40');

    expect(await marcarNoCuenta(null as never, ID_B, '', ADMIN, 'tienda')).toMatch(/por qué/);
    expect(await marcarNoCuenta(null as never, ID_B, 'Se capturó dos veces', ADMIN, 'tienda')).toBeNull();
    expect(F.datos.get(`${COL_COMPRAS}/${ID_B}`)).toMatchObject({ estado: 'rechazada', fechaCuenta: null, noCuenta: { motivo: 'Se capturó dos veces', fechaCuentaAntes: '2026-12-08T18:00:00.000Z' } });
    expect(mesRosa()).toBe(928.4);
    expect(planMWAntesDespues(docs(), ID_B, true)).toMatchObject({ mk: '2026-12', antes: 928.4, despues: 1856.8 });

    expect(await volverAContar(null as never, ID_B, ADMIN, 'tienda')).toBeNull();
    const d = F.datos.get(`${COL_COMPRAS}/${ID_B}`)!;
    expect(d).toMatchObject({ estado: 'confirmada', fechaCuenta: '2026-12-08T18:00:00.000Z' });
    expect(d.noCuenta).toBeUndefined();
    expect(mesRosa()).toBe(1856.8);
    const acciones = [...F.datos.entries()].filter(([k]) => k.startsWith('auditoria/')).map(([, v]) => v.accion);
    expect(acciones).toEqual(expect.arrayContaining(['compra_no_cuenta', 'compra_vuelve_a_contar']));
  });
  it('Encargado no la regresa desde la revisión de Compras', async () => {
    const { confirmarCompras } = await import('../compras/acciones');
    await marcarNoCuenta(null as never, ID_B, 'Duplicada', ADMIN, 'tienda');
    const p = { ventana: { id: 'V1', usuarioId: 'p-rosa', usuarioNombre: 'Rosa' }, pieza: { id: 'b', producto: 'Anillo b', total: 928.4 }, fechaLiquidacion: '2026-12-08T18:00:00.000Z', estado: 'rechazada', doc: null } as never;
    expect(await confirmarCompras(null as never, [p], ENCARGADO, 'tienda')).toMatch(/solo Administración/);
    expect(F.datos.get(`${COL_COMPRAS}/${ID_B}`)!.estado).toBe('rechazada');
  });
  it('Encargado no puede; las compras de caja no se tocan aquí', async () => {
    expect(await marcarNoCuenta(null as never, ID_A, 'x', ENCARGADO, 'tienda')).toMatch(/Solo Administración/);
    F.datos.set(`${COL_COMPRAS}/vt__T1`, { tipo: 'venta', folio: 'T1', personaId: 'p-rosa', normal: 500, estado: 'confirmada', fechaCuenta: '2026-12-02T18:00:00.000Z' });
    expect(await marcarNoCuenta(null as never, 'vt__T1', 'x', ADMIN, 'tienda')).toMatch(/apartado liquidado/);
    expect(F.datos.get(`${COL_COMPRAS}/vt__T1`)!.estado).toBe('confirmada');
  });
});

describe('quién ve los botones', () => {
  it('Crédito: solo Administración ve la lista con "Corregir crédito"', () => {
    const ver = (p: PerfilUsuario) => renderToStaticMarkup(<CreditosApartados creditos={{ 'p-rosa': 186.8 }} ventanas={[]} perfil={p} onAviso={() => {}} />);
    expect(ver(ADMIN)).toContain('Corregir crédito');
    expect(ver(ENCARGADO)).toBe('');
    expect(ver(STAFF)).toBe('');
  });
  it('Historial: "No cuenta" y "Volver a contar" solo para Administración', () => {
    const cuenta = { estado: 'confirmada' as const };
    const quitada = { estado: 'rechazada' as const, noCuenta: 'Se capturó dos veces' };
    expect(botonCorreccion(ADMIN, false, true, cuenta)).toBe('no_cuenta');
    expect(botonCorreccion(ADMIN, false, true, quitada)).toBe('volver');
    expect(botonCorreccion(ADMIN, false, true, { estado: 'rechazada' })).toBeNull(); // rechazada al confirmar: se revisa en Compras
    expect(botonCorreccion(ADMIN, true, true, cuenta)).toBeNull();
    for (const p of [STAFF, ENCARGADO]) {
      expect(botonCorreccion(p, false, true, cuenta)).toBeNull();
      expect(botonCorreccion(p, false, true, quitada)).toBeNull();
    }
  });
});
