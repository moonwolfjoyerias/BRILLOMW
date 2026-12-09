// Staff (cuenta compartida) no ve Emprendedoras y Líderes ni Compras por
// confirmar; Encargado y Administración sí, como antes.
import { describe, expect, it, vi } from 'vitest';
vi.mock('../piloto', () => ({ PILOTO: false }));
const { menuPara } = await import('./Principal');
import type { PerfilUsuario } from '../sesion/perfil';

const ids = (p: PerfilUsuario) => menuPara(p).flatMap(g => g.items.map(i => i.id));
const todo = { modulos: { clientes: true, compras: true } } as unknown as PerfilUsuario['permisosBrillo'];

describe('menú de Staff', () => {
  it('Staff no ve Emprendedoras y Líderes ni Compras por confirmar, aunque tenga el permiso', () => {
    const m = ids({ uid: 'u', usuario: 'tienda', nombre: 'Tienda', rol: 'staff', permisosBrillo: todo });
    expect(m).not.toContain('emprendedoras');
    expect(m).not.toContain('compras');
    expect(m).toContain('inicio');
  });
  it('Administración y Encargado siguen viéndolas', () => {
    expect(ids({ uid: 'a', usuario: 'a', nombre: 'A', rol: 'admin' })).toEqual(expect.arrayContaining(['emprendedoras', 'compras']));
    expect(ids({ uid: 'e', usuario: 'e', nombre: 'E', rol: 'encargado' })).toContain('compras');
  });
});
