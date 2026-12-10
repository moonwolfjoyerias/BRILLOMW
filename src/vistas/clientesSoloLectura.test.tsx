// Staff ve Emprendedoras y Líderes en solo consulta: sin "Editar" ni
// "+ Agregar saldo a favor"; Encargado sí edita.
import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
vi.mock('../piloto', () => ({ PILOTO: false }));
vi.mock('../personas/acciones', () => ({
  usePersonasAdmin: () => ({ estado: 'listo', personas: [{ id: 'p1', nombre: 'Ana', apellidos: 'Ruiz', tipo: 'emprendedora', categoria: 'normal', estado: 'activa', usuario: 'MW0001', telefono: '4440000000', correo: '', liderId: null, fechaAlta: '', crudo: {} }] }),
  guardarPersonas: async () => null
}));
const { Clientes } = await import('./Clientes');
import type { PerfilUsuario } from '../sesion/perfil';

const STAFF: PerfilUsuario = { uid: 's', usuario: 'tienda', nombre: 'Tienda', rol: 'staff', permisosBrillo: { acciones: { editarClientes: true, abonarSaldo: true } } as never };
const ENCARGADO: PerfilUsuario = { uid: 'e', usuario: 'eli', nombre: 'Eli', rol: 'encargado' };

describe('Emprendedoras y Líderes para Staff', () => {
  it('Staff ve la lista con Compras y Saldo a favor, pero sin Editar (aunque tenga el permiso)', () => {
    const html = renderToStaticMarkup(<Clientes perfil={STAFF} />);
    expect(html).toContain('Ana Ruiz');
    expect(html).toContain('>Compras<');
    expect(html).toContain('>Saldo a favor<');
    expect(html).not.toContain('>Editar<');
  });
  it('Encargado sigue pudiendo editar', () => {
    expect(renderToStaticMarkup(<Clientes perfil={ENCARGADO} />)).toContain('>Editar<');
  });
});
