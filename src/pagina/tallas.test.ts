// Juntar tallas y agregar talla contra la Firestore falsa (nunca la real).
import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as F from './firestoreFalsa';

vi.mock('../datos/firestore', async () => ({ ...(await import('./firestoreFalsa')), onSnapshot: () => () => {} }));
vi.mock('../firebase', () => ({ app: {}, db: {}, auth: {} }));

const { juntarTallas, agregarTalla } = await import('./tallas');
const { gruposTallas } = await import('./juntarTallas');
const { normalizarProducto } = await import('./producto');
import type { PerfilUsuario } from '../sesion/perfil';

const admin = { uid: 'u1', nombre: 'Admin Demo', rol: 'admin' } as PerfilUsuario;
const staff = { uid: 'u2', nombre: 'Staff Demo', rol: 'staff' } as PerfilUsuario;
const db = {} as never;
const leer = (id: string) => normalizarProducto(id, F.datos.get(`productos/${id}`) as Record<string, unknown>);

beforeEach(() => {
  F.reiniciar();
  F.datos.set('productos/prod-1000000000001', { nombre: 'AN PROMESA #6', codigo: 'ANIX001325333#6XP', precioEtiqueta: 299, variantes: [{ id: 'v-legado', stock: 2 }], fotosIds: [] });
  F.datos.set('productos/prod-1000000000002', { nombre: 'AN PROMESA #7', codigo: 'ANIX001325333#7XP', precioEtiqueta: 299, variantes: [{ id: 'v-legado', stock: 1 }], fotosIds: ['f1'] });
  F.datos.set('productos/prod-1000000000003', { nombre: 'AN PROMESA #8', codigo: 'ANIX001325333#8XP', precioEtiqueta: 299, variantes: [{ id: 'v-legado', stock: 4 }], fotosIds: [] });
});

const grupo = () => gruposTallas(['prod-1000000000001', 'prod-1000000000002', 'prod-1000000000003'].map(leer))[0];

describe('juntar tallas (Firestore falsa)', () => {
  it('junta 3 productos en uno: existencia, respaldo y movimientos (el total no cambia)', async () => {
    expect(await juntarTallas(db, grupo(), 'prod-1000000000002', admin, 'Equipo')).toBeNull();
    const queda = leer('prod-1000000000002');
    expect(queda.codigo).toBe('ANIX001325333XP');
    expect(queda.nombre).toBe('AN PROMESA');
    expect(queda.variantes.map(v => [v.talla, v.stock, v.codigo])).toEqual([['6', 2, 'ANIX001325333#6XP'], ['7', 1, 'ANIX001325333#7XP'], ['8', 4, 'ANIX001325333#8XP']]);
    expect(queda.variantes.reduce((s, v) => s + v.stock, 0)).toBe(7);
    expect(F.datos.has('productos/prod-1000000000001')).toBe(false);
    expect(F.datos.has('productos/prod-1000000000003')).toBe(false);
    const claves = [...F.datos.keys()];
    expect(claves.filter(k => k.startsWith('brilloRespaldosProductos/'))).toHaveLength(2);
    const movs = claves.filter(k => k.startsWith('brilloMovimientosStock/')).map(k => F.datos.get(k) as { cantidad: number; nota: string });
    // Sale de cada uno lo que entra al que se queda: suma 0.
    expect(movs.reduce((s, m) => s + m.cantidad, 0)).toBe(0);
    expect(movs.length).toBe(4);
    expect(movs.every(m => m.nota.startsWith('Juntar tallas'))).toBe(true);
  });
  it('no junta si alguien tiene apartado uno de los que se van', async () => {
    F.datos.set('ventanasApartado/w1', { estado: 'abierta', usuarioNombre: 'Ana Demo', apartados: [{ productoId: 'prod-1000000000003', estado: 'activa' }] });
    expect(await juntarTallas(db, grupo(), 'prod-1000000000002', admin, 'Equipo')).toMatch(/Ana Demo/);
    expect(F.datos.has('productos/prod-1000000000003')).toBe(true);
  });
  it('solo Admin', async () => {
    expect(await juntarTallas(db, grupo(), 'prod-1000000000002', staff, 'Equipo')).toMatch(/Administración/);
  });
});

describe('agregar talla (Firestore falsa)', () => {
  it('agrega la talla con existencia 0 y su código', async () => {
    F.datos.set('productos/a1', { nombre: 'Anillo Demo', codigo: 'ANIR2611180001XP', variantes: [{ id: 'v7', talla: '7', stock: 2 }] });
    const r = await agregarTalla(db, 'a1', 'ANIR2611180001#9XP', admin, 'Equipo');
    expect('varianteId' in r).toBe(true);
    expect(leer('a1').variantes.map(v => [v.talla, v.stock, v.codigo ?? ''])).toEqual([['7', 2, ''], ['9', 0, 'ANIR2611180001#9XP']]);
    expect(await agregarTalla(db, 'a1', 'ANIR2611180001#9XP', admin, 'Equipo')).toMatchObject({ error: expect.stringMatching(/ya tiene la talla 9/) });
    expect(await agregarTalla(db, 'a1', 'ANIR2611180001#8XP', staff, 'Equipo')).toMatchObject({ error: expect.stringMatching(/Administración/) });
  });
});
