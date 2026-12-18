// Revisión de inventario, Parte 2: faltantes y diferencias con datos de
// prueba, historial ordenado con lo sospechoso, ajustes solo de Admin con
// movimiento (antes/después y referencia a la revisión) y cerrar.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as F from '../pagina/firestoreFalsa';

vi.mock('../datos/firestore', async () => ({ ...(await import('../pagina/firestoreFalsa')), onSnapshot: () => () => {} }));
vi.mock('../firebase', () => ({ app: {}, db: {}, auth: {} }));
vi.mock('../piloto', () => ({ PILOTO: false }));
vi.mock('../pagina/resumenCatalogo', () => ({ partesResumenTx: async () => null, escribirEnResumen: () => undefined }));

const { iniciarRevision, registrarConteo, registrarFuera, decidirDiferencia, cerrarRevision, leerConteos, leerRevisionesAnteriores } = await import('./acciones');
const { armarReporte, historialVariante, reservasDe, hojasExcel } = await import('./reporte');
const { COL_REVISIONES, DOC_ACTUAL } = await import('./modelo');
const { planoInicial, COL_PLANO } = await import('../ubicaciones/modelo');
const { COL_MOVIMIENTOS_STOCK } = await import('../stock/modelo');
import type { PerfilUsuario } from '../sesion/perfil';
import type { Producto } from '../pagina/producto';
import type { MovimientoStock } from '../stock/modelo';

const ADMIN: PerfilUsuario = { uid: 'a', usuario: 'admin', nombre: 'Celia', rol: 'admin' };
const ENC: PerfilUsuario = { uid: 'e', usuario: 'enc', nombre: 'Mariana', rol: 'encargado' };
const plano = planoInicial();
const ch1 = plano.muebles[0].espacios.find(e => e.nombre === 'Charola 1')!.id;
const prod = (id: string, nombre: string, precio: number, variantes: [string, number][]) =>
  ({ id, nombre, codigo: id.toUpperCase(), codigosExtra: [], precioEtiqueta: precio, variantes: variantes.map(([v, stock]) => ({ id: v, color: '', talla: v, stock, fotoId: null })) }) as unknown as Producto;
const productos = [prod('a', 'Anillo', 500, [['6', 3]]), prod('b', 'Collar', 800, [['u', 2]]), prod('c', 'Arete', 300, [['u', 1]]), prod('d', 'Dije', 200, [['u', 0]])];
const datosPieza = (p: Producto, v: string) => ({ productoId: p.id, varianteId: v, codigo: p.codigo, nombre: p.nombre, variante: v });
let rev = '';

beforeEach(async () => {
  F.reiniciar();
  F.datos.set(`${COL_PLANO}/plano`, plano as never);
  for (const p of productos) F.datos.set(`productos/${p.id}`, { nombre: p.nombre, codigo: p.codigo, variantes: p.variantes.map(v => ({ id: v.id, talla: v.talla, color: '', stock: v.stock })) });
  const r = await iniciarRevision(null as never, plano, ADMIN, 'tienda');
  rev = 'id' in r ? r.id : '';
  // Anillo: 3 en sistema, se cuentan 2 (falta 1). Collar: 2, se cuentan 2. Dije: 0, se cuenta 1 (sobra 1). Arete: no se encuentra.
  await registrarConteo(null as never, rev, datosPieza(productos[0], '6'), ch1, { fijar: 2 }, 'v1', ADMIN);
  await registrarConteo(null as never, rev, datosPieza(productos[1], 'u'), ch1, { fijar: 2 }, 'v1', ADMIN);
  await registrarConteo(null as never, rev, datosPieza(productos[3], 'u'), ch1, { fijar: 1 }, 'v1', ADMIN);
});

describe('reporte', () => {
  it('faltantes, diferencias y resumen correctos', async () => {
    const r = armarReporte(productos, await leerConteos(null as never, rev));
    expect(r.noEncontradas.map(f => f.nombre)).toEqual(['Arete']);
    expect(r.diferencias.map(f => [f.nombre, f.diferencia])).toEqual([['Anillo', -1], ['Dije', 1]]);
    expect(r.resumen).toEqual({ piezasContadas: 5, piezasSistema: 6, faltantes: 2, sobrantes: 1, valorDiferencia: -500 + 200 - 300 });
    const hojas = hojasExcel(r, new Map());
    expect(hojas.map(h => h.nombre)).toEqual(['No se encontraron', 'Diferencias']);
    expect(hojas[1].filas[0].slice(0, 6)).toEqual(['Anillo', 'A', '6', 2, 3, -1]);
  });
  it('"¿Dónde está? / ¿Cuántas hay?" pasa la pieza a Diferencias', async () => {
    expect(await registrarFuera(null as never, rev, datosPieza(productos[2], 'u'), 'Bodega', 0, ADMIN)).toBeNull();
    const r = armarReporte(productos, await leerConteos(null as never, rev));
    expect(r.noEncontradas).toEqual([]);
    expect(r.diferencias.find(f => f.nombre === 'Arete')).toMatchObject({ contado: 0, diferencia: -1, lugarFuera: 'Bodega', fueraCantidad: 0 });
  });
  it('marca las que están en apartados activos o pedidos sin entregar', async () => {
    const reservas = reservasDe(
      [{ estado: 'activa', apartados: [{ productoId: 'c', varianteId: 'u', estado: 'activa' }] }],
      [{ estado: 'confirmado', piezas: [{ productoId: 'c', varianteId: 'u' }] }, { estado: 'entregado', piezas: [{ productoId: 'c', varianteId: 'u' }] }]
    );
    const r = armarReporte(productos, await leerConteos(null as never, rev), reservas);
    expect(r.noEncontradas[0]).toMatchObject({ enApartados: 1, enPedidos: 1 });
  });
});

describe('historial', () => {
  const m = (fecha: string, tipo: MovimientoStock['tipo'], extra: Partial<MovimientoStock> = {}): MovimientoStock =>
    ({ productoId: 'a', varianteId: '6', producto: 'Anillo', variante: '6', codigo: 'A', tipo, cantidad: -1, antes: 3, despues: 2, por: 'Karla', fecha, ...extra });
  it('ordenado del más reciente al más viejo, con lo sospechoso marcado', () => {
    const ev = historialVariante({
      varianteId: '6',
      movimientos: [
        m('2026-12-01T10:00:00.000Z', 'entrada', { cantidad: 3, antes: 0, despues: 3, nota: 'Carga masiva de inventario' }),
        m('2026-12-10T10:00:00.000Z', 'venta', { referencia: '26-200-1' }),
        m('2026-12-12T10:00:00.000Z', 'venta'),
        m('2026-12-14T10:00:00.000Z', 'venta', { referencia: '26-200-2' }),
        m('2026-09-01T10:00:00.000Z', 'venta', { referencia: 'viejo' }),
        m('2026-12-11T10:00:00.000Z', 'venta', { varianteId: 'otra' })
      ],
      ventas: new Map([['26-200-1', { estado: 'cancelada', editada: false }], ['26-200-2', { estado: 'completada', editada: false }]]),
      piezasApartado: [{ fecha: '2026-12-13T10:00:00.000Z', estado: 'liquidada', persona: 'Ana Demo', ventanaId: 'V1' }],
      piezasPedido: [],
      ahora: new Date('2026-12-18T10:00:00.000Z')
    });
    expect(ev.map(e => e.fecha.slice(0, 10))).toEqual(['2026-12-14', '2026-12-13', '2026-12-12', '2026-12-10', '2026-12-01']);
    expect(ev.map(e => e.sospecha ?? '')).toEqual(['Apartado liquidado y vendido en caja', '', 'Movimiento sin folio', 'Venta editada o cancelada', 'Carga masiva cambió existencia']);
  });
});

describe('ajustes', () => {
  it('solo Admin, con motivo; deja movimiento con antes/después y la referencia a la revisión', async () => {
    const fila = { productoId: 'a', varianteId: '6', nombre: 'Anillo', variante: '6', diferencia: -1 };
    expect(await decidirDiferencia(null as never, rev, fila, 'ajustada', 'Conteo', ENC, 'tienda')).toMatch(/Solo Administración/);
    expect(await decidirDiferencia(null as never, rev, fila, 'ajustada', ' ', ADMIN, 'tienda')).toMatch(/motivo/);
    // Mientras tanto se vendió 1: la existencia baja de 3 a 2 y el ajuste parte de la actual (2 − 1 = 1).
    F.datos.set('productos/a', { nombre: 'Anillo', codigo: 'A', variantes: [{ id: '6', talla: '6', color: '', stock: 2 }] });
    expect(await decidirDiferencia(null as never, rev, fila, 'ajustada', 'Se perdió en exhibición', ADMIN, 'tienda')).toBeNull();
    expect((F.datos.get('productos/a') as never as { variantes: { stock: number }[] }).variantes[0].stock).toBe(1);
    const mov = [...F.datos].find(([k]) => k.startsWith(`${COL_MOVIMIENTOS_STOCK}/`))![1];
    expect(mov).toMatchObject({ tipo: 'ajuste', cantidad: -1, antes: 2, despues: 1, referencia: rev, motivo: 'Conteo físico', nota: 'Se perdió en exhibición', por: 'Celia' });
    expect(F.datos.get(`${COL_REVISIONES}/${rev}/ajustes/a__6`)).toMatchObject({ decision: 'ajustada', antes: 2, despues: 1 });
    expect([...F.datos.values()].some(d => d.accion === 'ajuste_por_revision')).toBe(true);
    expect(await decidirDiferencia(null as never, rev, fila, 'ajustada', 'otra vez', ADMIN, 'tienda')).toMatch(/ya se resolvió/);
  });
  it('"Dejar como está" no toca la existencia', async () => {
    expect(await decidirDiferencia(null as never, rev, { productoId: 'd', varianteId: 'u', nombre: 'Dije', variante: '', diferencia: 1 }, 'sin_cambio', 'Es de exhibición', ADMIN, 'tienda')).toBeNull();
    expect((F.datos.get('productos/d') as never as { variantes: { stock: number }[] }).variantes[0].stock).toBe(0);
    expect([...F.datos.keys()].some(k => k.startsWith(`${COL_MOVIMIENTOS_STOCK}/`))).toBe(false);
  });
  it('cerrar: solo Admin; queda en "Revisiones anteriores" y ya no se puede ajustar', async () => {
    expect(await cerrarRevision(null as never, rev, 'cerrada', ENC, 'tienda')).toMatch(/Solo Administración/);
    expect(await cerrarRevision(null as never, rev, 'cerrada', ADMIN, 'tienda')).toBeNull();
    expect(F.datos.get(`${COL_REVISIONES}/${DOC_ACTUAL}`)).toMatchObject({ abierta: null });
    expect((await leerRevisionesAnteriores(null as never)).map(r => [r.id, r.estado, r.cerradaPor])).toEqual([[rev, 'cerrada', 'Celia']]);
    expect(await decidirDiferencia(null as never, rev, { productoId: 'a', varianteId: '6', nombre: 'Anillo', variante: '6', diferencia: -1 }, 'ajustada', 'x', ADMIN, 'tienda')).toMatch(/cerrada/);
  });
});
