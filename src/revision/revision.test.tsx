// Revisión de inventario, Parte 1 (contar): escanear suma, − y + corrigen,
// se guarda en Firestore al momento (reabrir conserva todo), compensación por
// ventas, una sola revisión abierta y la ubicación en el plano al terminar.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import * as F from '../pagina/firestoreFalsa';

vi.mock('../datos/firestore', async () => ({ ...(await import('../pagina/firestoreFalsa')), onSnapshot: () => () => {} }));
vi.mock('../firebase', () => ({ app: {}, db: {}, auth: {} }));
vi.mock('../piloto', () => ({ PILOTO: false }));

const { iniciarRevision, registrarConteo, terminarMueble, reabrirMueble, leerConteos } = await import('./acciones');
const { aplicarCambio, colorConteo, diferenciaDeConteo, espacioTodo, textoContinuar, piezasContadasEnMueble, COL_REVISIONES } = await import('./modelo');
const { planoInicial, reemplazarLugares, COL_PLANO, COL_UBICACION } = await import('../ubicaciones/modelo');
const { resolverCodigoConteo } = await import('../apartados/escanear');
import type { PerfilUsuario } from '../sesion/perfil';
import type { Producto } from '../pagina/producto';

const STAFF: PerfilUsuario = { uid: 's', usuario: 'staff', nombre: 'Karla Demo', rol: 'staff' };
const EMP: PerfilUsuario = { uid: 'e', usuario: 'emp', nombre: 'Ana Demo', rol: 'emprendedora' };
const plano = planoInicial();
const v1 = plano.muebles[0];
const ch1 = v1.espacios.find(e => e.nombre === 'Charola 1')!.id;
const ch2 = v1.espacios.find(e => e.nombre === 'Charola 2')!.id;
const pieza = { productoId: 'p1', varianteId: 'v6', codigo: 'AN-1', nombre: 'Anillo Demo', variante: 'Dorado · 6' };
const ponerStock = (n: number) => F.datos.set('productos/p1', { nombre: 'Anillo Demo', codigo: 'AN-1', variantes: [{ id: 'v6', color: 'Dorado', talla: '6', stock: n }, { id: 'v7', color: 'Dorado', talla: '7', stock: 1 }] });
let rev = '';

beforeEach(async () => {
  F.reiniciar();
  F.datos.set(`${COL_PLANO}/plano`, plano as never);
  ponerStock(3);
  const r = await iniciarRevision(null as never, plano, STAFF, 'tienda');
  rev = 'id' in r ? r.id : '';
});

describe('contar', () => {
  it('escanear suma 1; − y + corrigen; escribir la cantidad la fija', async () => {
    await registrarConteo(null as never, rev, pieza, ch1, { sumar: 1 }, v1.id, STAFF);
    await registrarConteo(null as never, rev, pieza, ch1, { sumar: 1 }, v1.id, STAFF);
    await registrarConteo(null as never, rev, pieza, ch1, { sumar: 1 }, v1.id, STAFF);
    await registrarConteo(null as never, rev, pieza, ch1, { sumar: -1 }, v1.id, STAFF);
    let [c] = await leerConteos(null as never, rev);
    expect(c.porEspacio[ch1]).toBe(2);
    await registrarConteo(null as never, rev, pieza, ch1, { fijar: 5 }, v1.id, STAFF);
    [c] = await leerConteos(null as never, rev);
    expect(c.total).toBe(5);
    expect(c.existenciaAlContar).toBe(3);
    expect(c.contadoPor).toBe('Karla Demo');
    expect((await registrarConteo(null as never, rev, pieza, ch1, { fijar: -1 }, v1.id, STAFF)).error).toMatch(/menos de 0/);
  });

  it('se guarda en Firestore al momento: "salir" y volver a abrir conserva todo', async () => {
    await registrarConteo(null as never, rev, pieza, ch1, { sumar: 1 }, v1.id, STAFF);
    await registrarConteo(null as never, rev, pieza, espacioTodo('v2'), { sumar: 2 }, 'v2', STAFF);
    // "Otro aparato": iniciar de nuevo regresa la MISMA revisión abierta (solo una a la vez).
    const otra = await iniciarRevision(null as never, plano, STAFF, 'tienda');
    expect(otra).toEqual({ id: rev });
    const [c] = await leerConteos(null as never, rev);
    expect(c.porEspacio).toEqual({ [ch1]: 1, [espacioTodo('v2')]: 2 });
    const r = F.datos.get(`${COL_REVISIONES}/${rev}`) as never as { muebles: Record<string, { estado: string }> };
    expect(r.muebles.v1.estado).toBe('contando');
    expect(r.muebles.v2.estado).toBe('contando');
    expect(r.muebles.v3.estado).toBe('pendiente');
    expect(textoContinuar(plano, r as never)).toMatch(/^Continuar revisión \(Vitrina 1 · 0 de 11 terminadas\)$/);
  });

  it('solo cuentan Staff, Encargado y Admin', async () => {
    F.reiniciar();
    expect(await iniciarRevision(null as never, plano, EMP, 'tienda')).toEqual({ error: expect.stringMatching(/no puede/) });
  });
});

describe('compensación por ventas', () => {
  it('contar 3 y luego se vende 1: sin diferencia falsa', async () => {
    await registrarConteo(null as never, rev, pieza, ch1, { fijar: 3 }, v1.id, STAFF);
    ponerStock(2); // venta en caja después de contar
    const [c] = await leerConteos(null as never, rev);
    expect(diferenciaDeConteo(c).diferencia).toBe(0);
  });
  it('misma pieza en dos vitrinas con una venta entre los conteos: cualquier total del rango cuadra', async () => {
    await registrarConteo(null as never, rev, pieza, ch1, { fijar: 2 }, v1.id, STAFF); // sistema 3
    ponerStock(2); // se vendió 1 entre un conteo y otro
    await registrarConteo(null as never, rev, pieza, espacioTodo('v2'), { fijar: 1 }, 'v2', STAFF); // sistema 2
    let [c] = await leerConteos(null as never, rev);
    // 3 contadas: pudo venderse una que no se había contado todavía (esperado 3) → cuadra.
    expect(diferenciaDeConteo(c)).toMatchObject({ diferencia: 0, esperadoMin: 2, esperadoMax: 3, compensada: true });
    await registrarConteo(null as never, rev, pieza, espacioTodo('v2'), { fijar: 3 }, 'v2', STAFF);
    [c] = await leerConteos(null as never, rev);
    expect(diferenciaDeConteo(c).diferencia).toBe(2); // 5 contadas: sobran 2 aun en el mejor caso
  });
  it('sin movimientos: la diferencia es contado − sistema', () => {
    const r = aplicarCambio(null, pieza, ch1, { fijar: 1 }, 3, '2026-12-18T10:00:00.000Z', 'x');
    expect(r.ok && diferenciaDeConteo(r.conteo).diferencia).toBe(-2);
    expect(colorConteo(1, 3)).toBe('falta');
    expect(colorConteo(3, 3)).toBe('ok');
    expect(colorConteo(4, 3)).toBe('sobra');
  });
});

describe('ubicación al terminar la vitrina', () => {
  it('lo contado queda en brilloUbicacionPiezas y en el conteo del mueble (sin tocar existencias); se puede reabrir', async () => {
    // Antes había otra pieza ubicada en la charola 2 que ya no se encontró ahí.
    F.datos.set(`${COL_UBICACION}/p9__v1`, { productoId: 'p9', varianteId: 'v1', lugares: { [ch2]: 1, 'v5-ch1': 2 }, espacios: [ch2, 'v5-ch1'] });
    await registrarConteo(null as never, rev, pieza, ch1, { fijar: 2 }, v1.id, STAFF);
    await registrarConteo(null as never, rev, pieza, espacioTodo(v1.id), { fijar: 1 }, v1.id, STAFF);
    expect(await terminarMueble(null as never, rev, v1, STAFF, 'tienda')).toBeNull();
    expect(F.datos.get(`${COL_UBICACION}/p1__v6`)).toMatchObject({ lugares: { [ch1]: 2 }, espacios: [ch1] });
    // La charola 2 no se contó en esta revisión: lo que estaba ubicado ahí se queda.
    expect((F.datos.get(`${COL_UBICACION}/p9__v1`) as { lugares: Record<string, number> }).lugares).toEqual({ [ch2]: 1, 'v5-ch1': 2 });
    // Las piezas por espacio van en el documento del mueble (brilloPlanoConteo/v1), no en el plano.
    const c = F.datos.get(`brilloPlanoConteo/${v1.id}`) as never as { conteo: Record<string, number> };
    expect(c.conteo[ch1]).toBe(2);
    expect(c.conteo[ch2]).toBeUndefined();
    expect((F.datos.get(`${COL_PLANO}/plano`) as never as { conteo?: Record<string, number> }).conteo?.[ch1]).toBeUndefined();
    expect((F.datos.get('productos/p1') as never as { variantes: { stock: number }[] }).variantes[0].stock).toBe(3);
    const r = F.datos.get(`${COL_REVISIONES}/${rev}`) as never as { muebles: Record<string, { estado: string }> };
    expect(r.muebles.v1.estado).toBe('terminada');
    expect(await reabrirMueble(null as never, rev, v1.id, STAFF)).toBeNull();
    expect((F.datos.get(`${COL_REVISIONES}/${rev}`) as never as { muebles: Record<string, { estado: string }> }).muebles.v1.estado).toBe('contando');
    const conteos = await leerConteos(null as never, rev);
    expect(piezasContadasEnMueble(v1, conteos)).toBe(3);
  });
  it('reemplazarLugares solo cambia los espacios contados', () => {
    expect(reemplazarLugares({ a: 1, b: 2 }, ['a', 'c'], { c: 4 })).toEqual({ b: 2, c: 4 });
  });
});

describe('lector', () => {
  const productos = [
    { id: 'p1', nombre: 'Anillo', codigo: 'AN-1', codigosExtra: [], variantes: [{ id: 'v6', color: '', talla: '6', stock: 0, fotoId: null }, { id: 'v7', color: '', talla: '7', stock: 1, fotoId: null, codigo: 'AN-1-7' }] },
    { id: 'p2', nombre: 'Collar', codigo: 'CO-1', codigosExtra: [], variantes: [{ id: 'u', color: '', talla: '', stock: 0, fotoId: null }] },
    { id: 's', nombre: 'Grabado', codigo: 'SRV', codigosExtra: [], servicio: true, variantes: [{ id: 'u', color: '', talla: '', stock: 0, fotoId: null }] }
  ] as unknown as Producto[];
  it('quita el prefijo AIM, cuenta aunque el sistema diga 0 y pide variante si el código es del producto', () => {
    expect(resolverCodigoConteo(productos, ']C1CO-1')).toMatchObject({ tipo: 'encontrado', varianteId: 'u' });
    expect(resolverCodigoConteo(productos, 'AN-1')).toMatchObject({ tipo: 'encontrado', varianteId: null });
    expect(resolverCodigoConteo(productos, 'AN-1-7')).toMatchObject({ tipo: 'encontrado', varianteId: 'v7' });
    expect(resolverCodigoConteo(productos, 'NOEXISTE').tipo).toBe('no_encontrado');
    expect(resolverCodigoConteo(productos, 'SRV').tipo).toBe('servicio');
  });
});

describe('pantalla', () => {
  it('sin revisión abierta el botón dice "Revisión de inventario"', async () => {
    const { BotonRevisionInventario } = await import('../vistas/RevisionInventario');
    // En el primer render todavía no se sabe si hay revisión (no pinta nada hasta saberlo).
    expect(renderToStaticMarkup(<BotonRevisionInventario perfil={STAFF} />)).toBe('');
  });
  it('a ciegas: Staff solo ve "Contadas", sin existencia del sistema ni colores; Admin ve todo como antes', async () => {
    const { FilaConteo } = await import('../vistas/RevisionInventario');
    const producto = { id: 'p1', nombre: 'Anillo Demo', codigo: 'AN-1', variantes: [{ id: 'v6', color: 'Dorado', talla: '6', stock: 3 }], galeria: [], fotosIds: [] } as never as Producto;
    const conteo = { clave: 'p1__v6', ...pieza, porEspacio: { [ch1]: 5 }, total: 5 } as never;
    const fila = (verSistema: boolean) => renderToStaticMarkup(<FilaConteo c={conteo} espacioId={ch1} producto={producto} bloqueado={false} onCambio={async () => {}} verSistema={verSistema} />);
    const staff = fila(false);
    expect(staff).toContain('Contadas');
    expect(staff).toContain('<strong>5</strong>');
    expect(staff).not.toMatch(/En sistema|cuadra|más de las que dice|Faltan piezas|color-(ok|falta|sobra)/);
    expect(staff).not.toContain('>3<');
    const admin = fila(true);
    expect(admin).toContain('En sistema');
    expect(admin).toContain('<strong>3</strong>');
    expect(admin).toContain('color-sobra');
    // Talla por revisar: a Staff no se le dice nada especial (solo la talla y "Contadas").
    const prov = { ...(conteo as object), varianteId: 'nueva__8', variante: '8', tallaNueva: { texto: '8', por: 'Karla Demo', en: '2026-12-27T10:00:00.000Z' } } as never;
    const filaProv = (verSistema: boolean) => renderToStaticMarkup(<FilaConteo c={prov} espacioId={ch1} producto={producto} bloqueado={false} onCambio={async () => {}} verSistema={verSistema} />);
    expect(filaProv(false)).not.toMatch(/por revisar|En sistema/);
    expect(filaProv(false)).toContain('· 8');
    expect(filaProv(true)).toContain('Talla por revisar');
    const { veSistemaEnRevision } = await import('./acciones');
    expect([STAFF, { ...STAFF, rol: 'encargado' }, { ...STAFF, rol: 'admin' }].map(p => veSistemaEnRevision(p as PerfilUsuario))).toEqual([false, false, true]);
  });
});
