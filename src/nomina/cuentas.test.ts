import { describe, expect, it } from 'vitest';
import { normalizarEmpleado } from './modelo';
import { cuentaEquipoDe, diferenciasConCuentas, siguienteNumero } from './cuentas';

const ahora = new Date('2026-12-02T18:00:00Z');
const emp = (id: string, d: Record<string, unknown>) => normalizarEmpleado(id, { numeroEmpleado: 'EMP001', cargo: 'staff', fechaInicio: '2026-01-05', salarioBase: 1500, ...d });
const cuenta = (uid: string, d: Record<string, unknown>) => cuentaEquipoDe(uid, { rol: 'staff', activa: true, ...d })!;

describe('Nómina sale de Cuentas', () => {
  it('solo cuentas del equipo', () => {
    expect(cuentaEquipoDe('u', { rol: 'emprendedora_lider', nombre: 'X' })).toBeNull();
    expect(cuentaEquipoDe('u', { rol: 'admin', nombre: 'Claudia' })?.rol).toBe('admin');
  });

  it('cuenta nueva → empleado activo con datos por completar', () => {
    const c = diferenciasConCuentas([cuenta('u1', { nombre: 'Ana Ruiz', cuentaId: 'int-1', fechaAlta: '2026-12-01T10:00:00Z' })], [emp('e0', { nombre: 'Otra', numeroEmpleado: 'EMP004', cuentaInternaId: 'int-9' })], ahora, { huerfanos: false });
    expect(c).toHaveLength(1);
    expect(c[0]).toMatchObject({ tipo: 'alta', doc: { nombre: 'Ana Ruiz', numeroEmpleado: 'EMP005', estado: 'activo', cuentaInternaId: 'int-1', datosPendientes: true, fechaInicio: '2026-12-01', cargo: 'staff' } });
  });

  it('cuenta eliminada → su empleado queda inactivo; sin acceso → inactivo; con acceso otra vez → activo', () => {
    const empleados = [
      emp('e1', { nombre: 'Borrada', cuentaInternaId: 'int-1' }),
      emp('e2', { nombre: 'Sin acceso', cuentaInternaId: 'int-2' }),
      emp('e3', { nombre: 'Regresa', cuentaInternaId: 'int-3', estado: 'inactivo', fechaBaja: '2026-11-01' })
    ];
    const c = diferenciasConCuentas([cuenta('u2', { nombre: 'Sin acceso', cuentaId: 'int-2', activa: false }), cuenta('u3', { nombre: 'Regresa', cuentaId: 'int-3' })], empleados, ahora);
    expect(c.map(x => [x.tipo, x.nombre])).toEqual([['baja', 'Sin acceso'], ['reactivar', 'Regresa'], ['baja', 'Borrada']]);
    expect(c[0].doc).toMatchObject({ estado: 'inactivo', fechaBaja: '2026-12-02', salarioBase: 1500 });
    expect(c[1].doc).toMatchObject({ estado: 'activo', fechaBaja: null });
  });

  it('liga por nombre al empleado sin cuenta, sin duplicar; respeta sinNomina', () => {
    const c = diferenciasConCuentas(
      [cuenta('u1', { nombre: 'José  Pérez', cuentaId: 'int-1' }), cuenta('u2', { nombre: 'Staff general', cuentaId: 'int-2', sinNomina: true })],
      [emp('e1', { nombre: 'jose perez' })], ahora);
    expect(c).toEqual([expect.objectContaining({ tipo: 'ligar', doc: expect.objectContaining({ id: 'e1', cuentaInternaId: 'int-1' }) })]);
  });

  it('nada que cambiar cuando ya coinciden', () => {
    expect(diferenciasConCuentas([cuenta('u1', { nombre: 'Ana', cuentaId: 'int-1' })], [emp('e1', { nombre: 'Ana', cuentaInternaId: 'u1' })], ahora)).toEqual([]);
    expect(siguienteNumero([], ['EMP002'])).toBe('EMP003');
  });
});
