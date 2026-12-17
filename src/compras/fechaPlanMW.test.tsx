// Fecha para Plan MW cambiada a mano en un ticket: la regla fechaCuentaDe,
// que editar el ticket o "saldo cuenta" no la pierdan, que los puntos se
// muevan de periodo o de mes, el aviso de periodo pagado y que solo Admin
// vea el botón. Firestore de mentira.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import * as F from '../pagina/firestoreFalsa';

vi.mock('../datos/firestore', async () => ({ ...(await import('../pagina/firestoreFalsa')), onSnapshot: () => () => {} }));
vi.mock('../firebase', () => ({ app: {}, db: {}, auth: {} }));
vi.mock('../piloto', () => ({ PILOTO: false }));

const { fechaCuentaDe, conservarFechaManual, COL_COMPRAS, idCompraVenta, compraDeVenta } = await import('./modelo');
const { cambiarFechaPlanMW, pagadosEnMeses, textoAvisoPagado, textoMovimiento, mediodiaTienda } = await import('./fechaPlanMW');
const { puntosDelMesPorPersona } = await import('./puntos');
const { recalcularCompraTicket } = await import('../venta/saldoCuenta');
const { editarVenta } = await import('../venta/editarVenta');
const { lineasVendidas, COLECCION_VENTAS } = await import('../venta/registrarVenta');
const { calcularTotales } = await import('../venta/carrito');
const { FechaPlanMWTicket } = await import('../vistas/FechaPlanMWTicket');
import type { CompraVenta } from './modelo';
import type { ClienteVenta, LineaCarrito } from '../venta/carrito';
import type { VentaRegistrada } from '../venta/registrarVenta';
import type { PerfilUsuario } from '../sesion/perfil';
import type { Miembro } from '../arbol/modelo';

const ADMIN: PerfilUsuario = { uid: 'a', usuario: 'admin', nombre: 'Celia', rol: 'admin' };
const ENCARGADO: PerfilUsuario = { uid: 'e', usuario: 'enc', nombre: 'Mariana', rol: 'encargado' };
const FOLIO = '26-200-000100';
const FECHA_TICKET = '2026-12-10T18:00:00.000Z'; // periodo 1 de diciembre

const cliente: ClienteVenta = { tipo: 'emprendedora', personaId: 'p-ana', nombre: 'Ana Demo', membresia: null };
const carrito: LineaCarrito[] = [{
  clave: 'servicio-rep', productoId: null, varianteId: null, descripcion: 'Reparación', nombre: 'Reparación', categoria: '', colorOro: '', variante: '',
  codigo: '', material: 'oro', cantidad: 1, precioEtiqueta: 500, descuentoMayoreo: 0, esServicio: true, tipoServicio: 'reparacion', disponible: null
}];

function venta(): VentaRegistrada {
  const totales = calcularTotales(carrito, cliente);
  return {
    id: FOLIO, folio: FOLIO, orden: 1, caja: 'caja1' as never, turnoId: 't1', fechaDia: '2026-12-10', fechaLocal: FECHA_TICKET,
    cliente, lineas: lineasVendidas(carrito, cliente), totales, pagos: [{ metodo: 'efectivo', monto: totales.total, referencia: null }],
    recibido: totales.total, cambio: 0, cobradoPor: { uid: 'a', nombre: 'Celia', rol: 'admin' }, equipo: 'tienda', estado: 'completada', origen: 'pos'
  };
}
const compraDe = (v: VentaRegistrada): CompraVenta => ({
  tipo: 'venta', folio: FOLIO, personaId: 'p-ana', personaNombre: 'Ana Demo', ...compraDeVenta(v)!,
  estado: 'confirmada', fechaCuenta: v.fechaLocal, origen: 'brillo', por: 'Celia', porRol: 'admin', en: v.fechaLocal
});
const compra = () => F.datos.get(`${COL_COMPRAS}/${idCompraVenta(FOLIO)}`) as unknown as CompraVenta;
const todas = () => [...F.datos].filter(([k]) => k.startsWith(`${COL_COMPRAS}/`)).map(([, d]) => d as never);
const recalculados: string[] = [];
const recalcular = async (_db: unknown, mk: string) => { recalculados.push(mk); return { ok: true, mensaje: '' }; };

beforeEach(() => {
  F.reiniciar();
  recalculados.length = 0;
  const v = venta();
  F.datos.set(`${COLECCION_VENTAS}/${FOLIO}`, v as never);
  F.datos.set(`${COL_COMPRAS}/${idCompraVenta(FOLIO)}`, compraDe(v) as never);
  // Otra compra de Ana en el periodo 1 que no se mueve.
  F.datos.set(`${COL_COMPRAS}/vt__otra`, { ...compraDe(v), folio: 'otra', normal: 300, fechaCuenta: '2026-12-03T18:00:00.000Z' } as never);
});

describe('fechaCuentaDe', () => {
  const manual = { fecha: '2026-12-20T18:00:00.000Z', motivo: 'x', por: 'Celia', porRol: 'admin', en: 'y', fechaAntes: FECHA_TICKET };
  it('sin fecha manual: la del ticket', () => {
    expect(fechaCuentaDe(null, FECHA_TICKET)).toBe(FECHA_TICKET);
    expect(fechaCuentaDe({}, FECHA_TICKET)).toBe(FECHA_TICKET);
  });
  it('con fecha manual: la manual', () => {
    expect(fechaCuentaDe({ fechaCuentaManual: manual }, FECHA_TICKET)).toBe(manual.fecha);
    expect(conservarFechaManual({ fechaCuenta: FECHA_TICKET }, { fechaCuentaManual: manual })).toEqual({ fechaCuenta: manual.fecha, fechaCuentaManual: manual });
  });
});

describe('cambiar la fecha para Plan MW', () => {
  it('del periodo 1 al 2: los puntos se mueven y el total del mes no cambia', async () => {
    const antes = puntosDelMesPorPersona(todas(), '2026-12').get('p-ana')!;
    expect(antes.p2).toBe(0);
    const r = await cambiarFechaPlanMW(null as never, FOLIO, { dia: '2026-12-16', motivo: 'Pagó el 16' }, ADMIN, 'tienda', recalcular);
    expect(r.error).toBeNull();
    const despues = puntosDelMesPorPersona(todas(), '2026-12').get('p-ana')!;
    expect(despues.mes).toBe(antes.mes);
    expect(despues.p1).toBe(300);
    expect(despues.p2).toBe(antes.mes - 300);
    expect(compra().fechaCuentaManual).toMatchObject({ fecha: mediodiaTienda('2026-12-16'), motivo: 'Pagó el 16', por: 'Celia', fechaAntes: FECHA_TICKET });
    expect(recalculados).toEqual(['2026-12']);
    // La fecha real del ticket no cambia.
    expect((F.datos.get(`${COLECCION_VENTAS}/${FOLIO}`) as unknown as VentaRegistrada).fechaLocal).toBe(FECHA_TICKET);
    const reg = [...F.datos.values()].find(d => d.accion === 'fecha_plan_mw_ticket');
    expect(String(reg?.descripcion)).toMatch(/Ticket 26-200-000100 de Ana Demo.*2026-12-10 \(periodo 1 de diciembre 2026\) al 2026-12-16 \(periodo 2 de diciembre 2026\).*Pagó el 16/);
  });
  it('a otro mes: baja en uno y sube en el otro; los dos se recalculan', async () => {
    const dic = puntosDelMesPorPersona(todas(), '2026-12').get('p-ana')!.mes;
    await cambiarFechaPlanMW(null as never, FOLIO, { dia: '2027-01-05', motivo: 'Cuenta en enero', pagados: 'diciembre 2026: Líder Demo' }, ADMIN, 'tienda', recalcular);
    expect(puntosDelMesPorPersona(todas(), '2026-12').get('p-ana')!.mes).toBe(300);
    expect(puntosDelMesPorPersona(todas(), '2027-01').get('p-ana')!.mes).toBe(dic - 300);
    expect(recalculados).toEqual(['2026-12', '2027-01']);
    const reg = [...F.datos.values()].find(d => d.accion === 'fecha_plan_mw_ticket');
    expect(String(reg?.descripcion)).toMatch(/Había periodo pagado: diciembre 2026: Líder Demo/);
  });
  it('un mes antes de diciembre 2026 no se recalcula', async () => {
    await cambiarFechaPlanMW(null as never, FOLIO, { dia: '2026-11-28', motivo: 'Noviembre' }, ADMIN, 'tienda', recalcular);
    expect(recalculados).toEqual(['2026-12']);
  });
  it('quitar la fecha manual regresa a la del ticket', async () => {
    await cambiarFechaPlanMW(null as never, FOLIO, { dia: '2026-12-20', motivo: 'x' }, ADMIN, 'tienda', recalcular);
    expect((await cambiarFechaPlanMW(null as never, FOLIO, { dia: null, motivo: '' }, ADMIN, 'tienda', recalcular)).error).toMatch(/motivo/);
    const r = await cambiarFechaPlanMW(null as never, FOLIO, { dia: null, motivo: 'Me equivoqué' }, ADMIN, 'tienda', recalcular);
    expect(r.error).toBeNull();
    expect(compra().fechaCuenta).toBe(FECHA_TICKET);
    expect(compra().fechaCuentaManual).toBeUndefined();
  });
  it('solo Administración, con motivo de hasta 200', async () => {
    expect((await cambiarFechaPlanMW(null as never, FOLIO, { dia: '2026-12-20', motivo: 'x' }, ENCARGADO, 'tienda', recalcular)).error).toMatch(/Solo Administración/);
    expect((await cambiarFechaPlanMW(null as never, FOLIO, { dia: '2026-12-20', motivo: ' ' }, ADMIN, 'tienda', recalcular)).error).toMatch(/motivo/);
    expect((await cambiarFechaPlanMW(null as never, FOLIO, { dia: '2026-12-20', motivo: 'x'.repeat(201) }, ADMIN, 'tienda', recalcular)).error).toMatch(/200/);
    expect(compra().fechaCuenta).toBe(FECHA_TICKET);
  });
  it('texto en vivo del cambio de periodo', () => {
    expect(textoMovimiento(FECHA_TICKET, mediodiaTienda('2026-12-16'))).toBe('Pasará del periodo 1 de diciembre 2026 al periodo 2 de diciembre 2026.');
  });
});

describe('no se pierde la fecha manual', () => {
  beforeEach(async () => {
    await cambiarFechaPlanMW(null as never, FOLIO, { dia: '2026-12-20', motivo: 'Periodo 2' }, ADMIN, 'tienda', recalcular);
  });
  it('al editar el ticket', async () => {
    const r = await editarVenta(null as never, FOLIO, { cliente, carrito, pagos: venta().pagos, comentarios: 'Nota nueva', motivo: 'Comentario' }, ADMIN, 'tienda');
    expect(r.ok).toBe(true);
    expect(compra().fechaCuenta).toBe(mediodiaTienda('2026-12-20'));
    expect(compra().fechaCuentaManual?.motivo).toBe('Periodo 2');
  });
  it('al cambiar "saldo cuenta" en ese ticket', async () => {
    expect(await recalcularCompraTicket(null as never, FOLIO, ADMIN, 'tienda', false)).toBeNull();
    expect(compra().fechaCuenta).toBe(mediodiaTienda('2026-12-20'));
    expect(compra().fechaCuentaManual?.fechaAntes).toBe(FECHA_TICKET);
  });
});

describe('aviso de periodo pagado', () => {
  const arbol: Miembro[] = [
    { id: 'm-top', fullName: 'Directora Demo', leaderId: null },
    { id: 'm-lider', fullName: 'Líder Demo', leaderId: 'm-top', commissionPaid: { '2026-12': true } },
    { id: 'm-ana', fullName: 'Ana Demo', leaderId: 'm-lider', portalPersonaId: 'p-ana' },
    { id: 'm-otra', fullName: 'Otra Demo', leaderId: 'm-top', commissionPaid: { '2026-12': true } }
  ];
  it('aparece si su líder ya tiene pagado el mes (no por personas de otra línea)', () => {
    const p = pagadosEnMeses(arbol, { id: 'p-ana' }, ['2026-12', '2027-01']);
    expect(p).toEqual([{ mk: '2026-12', nombres: ['Líder Demo'] }]);
    expect(textoAvisoPagado(p[0])).toBe('⚠️ El periodo de diciembre 2026 ya está marcado como pagado para Líder Demo. La comisión cambiará y habrá diferencia con lo que ya se pagó.');
  });
  it('aparece si la persona misma lo tiene pagado; no aparece si nadie', () => {
    const conElla = arbol.map(m => (m.id === 'm-ana' ? { ...m, commissionPaid: { '2027-01': true } } : m.id === 'm-lider' ? { ...m, commissionPaid: {} } : m));
    expect(pagadosEnMeses(conElla, { id: 'p-ana' }, ['2026-12', '2027-01'])).toEqual([{ mk: '2027-01', nombres: ['Ana Demo'] }]);
    expect(pagadosEnMeses(conElla, { id: 'p-ana' }, ['2026-12'])).toEqual([]);
  });
});

describe('solo Admin ve el botón', () => {
  it('Admin ve el renglón y el botón; Encargado no', () => {
    const c = compraDe(venta());
    const admin = renderToStaticMarkup(<FechaPlanMWTicket venta={venta()} perfil={ADMIN} compraInicial={c} />);
    expect(admin).toMatch(/Cuenta para Plan MW el: .*periodo 1 de diciembre 2026/);
    expect(admin).toMatch(/Cambiar fecha para Plan MW/);
    expect(renderToStaticMarkup(<FechaPlanMWTicket venta={venta()} perfil={ENCARGADO} compraInicial={c} />)).toBe('');
  });
  it('con fecha manual se ve la etiqueta "Fecha Plan MW cambiada" (Encargado la ve sin botón)', () => {
    const c = { ...compraDe(venta()), fechaCuenta: mediodiaTienda('2026-12-20'), fechaCuentaManual: { fecha: mediodiaTienda('2026-12-20'), motivo: 'Periodo 2', por: 'Celia', porRol: 'admin', en: 'x', fechaAntes: FECHA_TICKET } };
    const html = renderToStaticMarkup(<FechaPlanMWTicket venta={venta()} perfil={ENCARGADO} compraInicial={c} />);
    expect(html).toMatch(/Fecha Plan MW cambiada/);
    expect(html).not.toMatch(/Cambiar fecha para Plan MW/);
  });
});
