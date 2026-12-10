// La sección Compras por confirmar ya no está en el menú.
import { describe, expect, it, vi } from 'vitest';
vi.mock('../piloto', () => ({ PILOTO: false }));
const { menuPara } = await import('./Principal');
import type { PerfilUsuario } from '../sesion/perfil';

const ids = (p: PerfilUsuario) => menuPara(p).flatMap(g => g.items.map(i => i.id));
const todo = { modulos: { clientes: true } } as unknown as PerfilUsuario['permisosBrillo'];

describe('menú', () => {
  it('Staff ve Emprendedoras y Líderes (solo consulta) aunque no tenga el permiso', () => {
    const m = ids({ uid: 'u', usuario: 'tienda', nombre: 'Tienda', rol: 'staff', permisosBrillo: todo });
    expect(m).toContain('emprendedoras');
    expect(ids({ uid: 'u', usuario: 'tienda', nombre: 'Tienda', rol: 'staff' })).toContain('emprendedoras');
    expect(m).not.toContain('compras');
    expect(m).toContain('inicio');
  });
  it('Administración y Encargado no tienen la sección Compras por confirmar', () => {
    expect(ids({ uid: 'a', usuario: 'a', nombre: 'A', rol: 'admin' })).toContain('emprendedoras');
    expect(ids({ uid: 'a', usuario: 'a', nombre: 'A', rol: 'admin' })).not.toContain('compras');
    expect(ids({ uid: 'e', usuario: 'e', nombre: 'E', rol: 'encargado' })).not.toContain('compras');
  });
});
