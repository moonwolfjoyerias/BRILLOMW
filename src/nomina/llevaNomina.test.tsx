// "Lleva nómina": quitar sinNomina hace que la cuenta salga en Horarios y
// Nómina; la lista de "no salen aquí" con su motivo; solo Administración
// cambia la casilla. Firestore de mentira: nada sale a Firebase.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import * as F from '../pagina/firestoreFalsa';

vi.mock('../datos/firestore', () => import('../pagina/firestoreFalsa'));
vi.mock('../firebase', () => ({ app: {}, db: {}, auth: {} }));
vi.mock('../piloto', () => ({ PILOTO: false }));

const { cuentaEquipoDe, cuentasQueNoSalen, diferenciasConCuentas } = await import('./cuentas');
const { normalizarEmpleado } = await import('./modelo');
const { fijarNominaCuenta } = await import('../cuentas/acciones');
const { AccesoCuenta } = await import('../vistas/Usuarios');
const { ListaCuentasFuera } = await import('../vistas/CuentasFuera');
import type { PerfilUsuario } from '../sesion/perfil';

const ADMIN: PerfilUsuario = { uid: 'uid-admin', usuario: 'admin', nombre: 'Administración', rol: 'admin' };
const ENCARGADO: PerfilUsuario = { uid: 'uid-enc', usuario: 'enc', nombre: 'Encargada', rol: 'encargado' };
const ALBERTO = { usuario: 'Alberto', nombre: 'JESUS ALBERTO BLANCO OVIEDO', rol: 'staff', cuentaId: 'int-10', activa: true, sinNomina: true };
/** Igual que usePersonasNomina de Horarios. */
const enHorarios = (usuarios: [string, Record<string, unknown>][]) =>
  usuarios.map(([uid, d]) => cuentaEquipoDe(uid, d)).filter(c => c && c.activa && !c.sinNomina).map(c => c!.nombre);

beforeEach(() => F.reiniciar());

describe('lleva nómina', () => {
  it('con sinNomina no sale; al quitarlo sale en Horarios y Nómina le crea su empleado', async () => {
    F.datos.set('users/u-alberto', { ...ALBERTO });
    expect(enHorarios([['u-alberto', F.datos.get('users/u-alberto')!]])).toEqual([]);
    expect(diferenciasConCuentas([cuentaEquipoDe('u-alberto', F.datos.get('users/u-alberto')!)!], [], new Date())).toEqual([]);

    expect(await fijarNominaCuenta(null as never, { uid: 'u-alberto', usuario: 'Alberto', nombre: ALBERTO.nombre }, true, ADMIN, 'tienda')).toBeNull();
    const u = F.datos.get('users/u-alberto')!;
    expect(u.sinNomina).toBe(false);
    expect(enHorarios([['u-alberto', u]])).toEqual([ALBERTO.nombre]);
    // seguirCuentaEnNomina creó su empleado activo, ligado a su cuenta, con el sueldo por capturar
    const emp = F.datos.get('nominaEmpleados/emp-int-10');
    expect(emp).toMatchObject({ estado: 'activo', cuentaInternaId: 'int-10', nombre: ALBERTO.nombre, datosPendientes: true });
    // y queda en la bitácora
    expect([...F.datos.entries()].some(([k, v]) => k.startsWith('auditoria/') && v.accion === 'cuenta_lleva_nomina')).toBe(true);
  });

  it('solo Administración puede cambiarla', async () => {
    F.datos.set('users/u-alberto', { ...ALBERTO });
    expect(await fijarNominaCuenta(null as never, { uid: 'u-alberto', usuario: 'Alberto', nombre: ALBERTO.nombre }, true, ENCARGADO, 'tienda')).toMatch(/Solo Administración/);
    expect(F.datos.get('users/u-alberto')!.sinNomina).toBe(true);
    const c = { uid: 'u-alberto', nombre: ALBERTO.nombre, usuario: 'Alberto', rol: 'staff' as const, activa: true, sinNomina: true, permisosBrillo: {} };
    const comoAdmin = renderToStaticMarkup(<AccesoCuenta c={c} perfil={ADMIN} onPassword={() => {}} onCambio={() => {}} />);
    const comoEncargado = renderToStaticMarkup(<AccesoCuenta c={c} perfil={ENCARGADO} onPassword={() => {}} onCambio={() => {}} />);
    expect(comoAdmin).toContain('Lleva nómina');
    expect(comoAdmin).not.toMatch(/<input type="checkbox"[^>]*disabled/);
    expect(comoEncargado).toMatch(/<input type="checkbox"[^>]*disabled/);
  });
});

describe('cuentas que no salen aquí', () => {
  const emp = (id: string, d: Record<string, unknown>) => normalizarEmpleado(id, { numeroEmpleado: id.toUpperCase(), cargo: 'staff', fechaInicio: '2026-01-05', salarioBase: 1500, ...d });
  const usuarios = [
    { uid: 'u1', datos: { ...ALBERTO } },
    { uid: 'u2', datos: { usuario: 'lupe', nombre: 'Lupe', rol: 'staff', cuentaId: 'int-2', activa: false } },
    { uid: 'u3', datos: { usuario: 'caja', nombre: 'Caja Centro', rol: 'cajera', cuentaId: 'int-3' } },
    { uid: 'u4', datos: { usuario: 'ana', nombre: 'Ana', rol: 'staff', cuentaId: 'int-4' } },
    { uid: 'u5', datos: { usuario: 'eva', nombre: 'Eva', rol: 'staff', cuentaId: 'int-5' } },
    { uid: 'u6', datos: { usuario: 'sol', nombre: 'Sol', rol: 'encargado', cuentaId: 'int-6' } }
  ];
  it('en Horarios: sin nómina, sin acceso y rol no válido, con su motivo', () => {
    const f = cuentasQueNoSalen(usuarios);
    expect(f.map(x => [x.nombre, x.motivo])).toEqual([
      ['Caja Centro', 'rol_no_valido'],
      ['JESUS ALBERTO BLANCO OVIEDO', 'sin_nomina'],
      ['Lupe', 'sin_acceso']
    ]);
    const html = renderToStaticMarkup(<ListaCuentasFuera fuera={f} />);
    expect(html).toContain('Cuentas del equipo que no salen aquí (3)');
    expect(html).toContain('sin nómina');
  });
  it('en Nómina: también quien no tiene empleado, o lo tiene inactivo o ligado a otra cuenta', () => {
    const empleados = [
      emp('e4', { nombre: 'Ana', estado: 'activo', cuentaInternaId: 'int-4' }),
      emp('e5', { nombre: 'Eva', estado: 'inactivo', cuentaInternaId: 'int-5' })
    ];
    const conOtra = [...empleados, emp('e6', { nombre: 'Sol', estado: 'activo', cuentaInternaId: 'int-99' })];
    const u6 = usuarios.map(u => (u.uid === 'u6' ? { ...u, datos: { ...u.datos, empleadoNominaId: 'e6' } } : u));
    const f = cuentasQueNoSalen(u6, conOtra);
    const motivo = (n: string) => f.find(x => x.nombre === n)?.motivo;
    expect(motivo('Ana')).toBeUndefined();
    expect(motivo('Eva')).toBe('empleado_inactivo');
    expect(motivo('Sol')).toBe('empleado_de_otra');
    expect(cuentasQueNoSalen(usuarios, empleados).find(x => x.nombre === 'Sol')?.motivo).toBe('sin_empleado');
  });
});
