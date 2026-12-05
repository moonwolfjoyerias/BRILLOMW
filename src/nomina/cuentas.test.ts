import { describe, expect, it } from 'vitest';
import { normalizarEmpleado, normalizarPeriodoNomina } from './modelo';
import {
  cuentaEquipoDe,
  diferenciasConCuentas,
  enNomina,
  idEmpleadoDeCuenta,
  semanasSinPagarSinCuenta,
  siguienteNumero,
  sinLigarACuenta,
  sinSueldoNoSeEnvia,
  textoNominaNoAlDia,
  textoSemanasSinPagar,
  type CambioNomina
} from './cuentas';

const ahora = new Date('2026-12-02T18:00:00Z');
const emp = (id: string, d: Record<string, unknown>) => normalizarEmpleado(id, { numeroEmpleado: 'EMP001', cargo: 'staff', fechaInicio: '2026-01-05', salarioBase: 1500, ...d });
const cuenta = (uid: string, d: Record<string, unknown>) => cuentaEquipoDe(uid, { rol: 'staff', activa: true, ...d })!;

/** Aplica los cambios como lo hace la transacción: un alta solo si su documento no existe; lo demás sobre lo guardado. */
function aplicar(empleados: ReturnType<typeof emp>[], cambios: CambioNomina[]) {
  const docs = new Map(empleados.map(e => [e.id, { ...e.crudo }]));
  for (const c of cambios) {
    const id = String(c.doc.id);
    if (c.tipo === 'alta') { if (!docs.has(id)) docs.set(id, { ...c.campos }); continue; }
    if (docs.has(id)) docs.set(id, { ...docs.get(id), ...c.campos });
  }
  return [...docs].map(([id, d]) => normalizarEmpleado(id, d));
}

describe('Nómina sale de Cuentas', () => {
  it('solo cuentas del equipo', () => {
    expect(cuentaEquipoDe('u', { rol: 'emprendedora_lider', nombre: 'X' })).toBeNull();
    expect(cuentaEquipoDe('u', { rol: 'admin', nombre: 'Claudia' })?.rol).toBe('admin');
  });

  it('cuenta nueva → empleado pendiente de sueldo, con id que sale de la cuenta (igual que la página)', () => {
    const c = diferenciasConCuentas([cuenta('u1', { nombre: 'Ana Ruiz', cuentaId: 'int-1', fechaAlta: '2026-12-01T10:00:00Z' })], [emp('e0', { nombre: 'Otra', numeroEmpleado: 'EMP004', cuentaInternaId: 'int-9' })], ahora, { huerfanos: false });
    expect(c).toHaveLength(1);
    expect(c[0]).toMatchObject({ tipo: 'alta', doc: { id: 'emp-int-1', nombre: 'Ana Ruiz', numeroEmpleado: 'EMP005', estado: 'activo', cuentaInternaId: 'int-1', datosPendientes: true, fechaInicio: '2026-12-01', cargo: 'staff' } });
    // Sin cuentaId (cuenta creada solo en BRILLO) el id sale del uid, igual que allá.
    expect(idEmpleadoDeCuenta(cuenta('uid-7', { nombre: 'Beto' }))).toBe('emp-uid-7');
  });

  it('una cuenta sin acceso y sin empleado no crea nada', () => {
    expect(diferenciasConCuentas([cuenta('u1', { nombre: 'Ana', cuentaId: 'int-1', activa: false })], [], ahora)).toEqual([]);
  });

  it('cuenta borrada → inactivo y oculto; sin acceso → inactivo; regresa → activo con su historial', () => {
    const empleados = [
      emp('e1', { nombre: 'Borrada', cuentaInternaId: 'int-1' }),
      emp('e2', { nombre: 'Sin acceso', cuentaInternaId: 'int-2' }),
      emp('e3', { nombre: 'Regresa', cuentaInternaId: 'int-3', estado: 'inactivo', fechaBaja: '2026-11-01', tipoSueldo: 'hora', tarifaHora: 50, numeroEmpleado: 'EMP003' })
    ];
    const c = diferenciasConCuentas([cuenta('u2', { nombre: 'Sin acceso', cuentaId: 'int-2', activa: false }), cuenta('u3', { nombre: 'Regresa', cuentaId: 'int-3' })], empleados, ahora);
    expect(c.map(x => [x.tipo, x.nombre])).toEqual([['baja', 'Sin acceso'], ['reactivar', 'Regresa'], ['baja', 'Borrada']]);
    expect(c[0].campos).toEqual({ estado: 'inactivo', fechaBaja: '2026-12-02' });
    expect(c[1].campos).toEqual({ estado: 'activo', fechaBaja: null });
    const despues = aplicar(empleados, c);
    expect(despues.filter(enNomina).map(e => e.nombre)).toEqual(['Regresa']);
    // Nunca se borra: el que regresa conserva su número y su sueldo por hora.
    expect(despues.find(e => e.id === 'e3')).toMatchObject({ estado: 'activo', numeroEmpleado: 'EMP003', tipoSueldo: 'hora', tarifaHora: 50 });
    expect(despues.find(e => e.id === 'e1')).toMatchObject({ estado: 'inactivo', salarioBase: 1500 });
  });

  it('sinNomina → no aparece (su empleado queda inactivo); liga por nombre sin duplicar', () => {
    const c = diferenciasConCuentas(
      [cuenta('u1', { nombre: 'José  Pérez', cuentaId: 'int-1' }), cuenta('u2', { nombre: 'Staff general', cuentaId: 'int-2', sinNomina: true })],
      [emp('e1', { nombre: 'José Pérez' }), emp('e2', { nombre: 'Staff general', cuentaInternaId: 'int-2' })], ahora);
    expect(c.map(x => [x.tipo, x.doc.id])).toEqual([['ligar', 'e1'], ['baja', 'e2']]);
    expect(c[0].campos).toMatchObject({ cuentaInternaId: 'int-1' });
  });

  it('dos cuentas con el mismo nombre no se quedan con el mismo empleado', () => {
    const c = diferenciasConCuentas(
      [cuenta('u1', { nombre: 'Ana López', cuentaId: 'int-1' }), cuenta('u2', { nombre: 'Ana López', cuentaId: 'int-2' })],
      [emp('e1', { nombre: 'Ana López' })], ahora);
    expect(c.map(x => [x.tipo, x.doc.id])).toEqual([['ligar', 'e1'], ['alta', 'emp-int-2']]);
  });

  it('cuenta con empleadoNominaId: liga ese empleado (no crea otro) y nadie más lo toma por nombre', () => {
    const c = diferenciasConCuentas(
      [cuenta('u1', { nombre: 'Ana López', cuentaId: 'int-1' }), cuenta('u2', { nombre: 'Ana López', cuentaId: 'int-2', empleadoNominaId: 'e1' })],
      [emp('e1', { nombre: 'Ana López' })], ahora);
    expect(c.map(x => [x.tipo, x.doc.id])).toEqual([['alta', 'emp-int-1'], ['ligar', 'e1']]);
    expect(c[1].campos).toMatchObject({ cuentaInternaId: 'int-2' });
  });

  it('cuenta sin acceso o eliminada encontrada por nombre: queda inactivo sin ligarle esa cuenta', () => {
    const c = diferenciasConCuentas([cuenta('u1', { nombre: 'Lupe', cuentaId: 'int-1', activa: false })], [emp('e1', { nombre: 'Lupe' })], ahora, { huerfanos: false });
    expect(c).toEqual([expect.objectContaining({ tipo: 'baja', campos: { estado: 'inactivo', fechaBaja: '2026-12-02' } })]);
  });

  it('nombre y cargo salen de la cuenta', () => {
    const c = diferenciasConCuentas([cuenta('u1', { nombre: 'Ana María López', cuentaId: 'int-1', rol: 'encargado' })], [emp('e1', { nombre: 'Ana López', cuentaInternaId: 'int-1' })], ahora);
    expect(c).toEqual([expect.objectContaining({ tipo: 'datos', campos: { nombre: 'Ana María López', cargo: 'encargado' } })]);
  });

  it('dos sincronizaciones seguidas (o a la vez) no duplican', () => {
    const cuentas = [cuenta('u1', { nombre: 'Ana', cuentaId: 'int-1' }), cuenta('u2', { nombre: 'Beto', cuentaId: 'int-2' })];
    const primera = diferenciasConCuentas(cuentas, [], ahora);
    // Otra persona abrió Nómina al mismo tiempo y calculó lo mismo: mismos ids.
    const otra = diferenciasConCuentas(cuentas, [], ahora);
    expect(otra.map(c => c.doc.id)).toEqual(primera.map(c => c.doc.id));
    const tras = aplicar(aplicar([], primera), otra);
    expect(tras.map(e => e.id).sort()).toEqual(['emp-int-1', 'emp-int-2']);
    expect(diferenciasConCuentas(cuentas, tras, ahora)).toEqual([]);
  });

  it('nada que cambiar cuando ya coinciden', () => {
    expect(diferenciasConCuentas([cuenta('u1', { nombre: 'Ana', cuentaId: 'int-1' })], [emp('e1', { nombre: 'Ana', cuentaInternaId: 'u1' })], ahora)).toEqual([]);
    expect(siguienteNumero([], ['EMP002'])).toBe('EMP003');
  });

  it('aviso: quien ya no tiene cuenta y tiene semanas sin pagar', () => {
    const empleados = [emp('e1', { nombre: 'Lupe', estado: 'inactivo', cuentaInternaId: 'int-1' }), emp('e2', { nombre: 'Ana', cuentaInternaId: 'int-2' })];
    const periodo = (empleadoId: string, periodoKey: string, extra: Record<string, unknown> = {}) =>
      normalizarPeriodoNomina(`${empleadoId}__${periodoKey}`, { empleadoId, periodoKey, conceptos: [], estadoNomina: 'pendiente', ...extra });
    const periodos = [
      periodo('e1', '2026-11-23'),
      periodo('e1', '2026-11-16', { estadoNomina: 'validado_admin' }),
      periodo('e1', '2026-11-09', { estadoNomina: 'pagado', estadoPago: { estado: 'pagada' } }),
      periodo('e2', '2026-11-23')
    ];
    const lista = semanasSinPagarSinCuenta(empleados, periodos);
    expect(lista.map(x => [x.empleado.nombre, x.semanas])).toEqual([['Lupe', ['2026-11-16', '2026-11-23']]]);
    expect(textoSemanasSinPagar(lista[0])).toBe('Lupe ya no tiene cuenta y tiene 2 semanas sin pagar.');
    expect(textoSemanasSinPagar({ ...lista[0], semanas: ['2026-11-23'] })).toBe('Lupe ya no tiene cuenta y tiene 1 semana sin pagar.');
  });

  it('activos sin ligar a su cuenta: Nómina no está al día (Encargado no envía)', () => {
    const empleados = [emp('e1', { nombre: 'Ana', cuentaInternaId: 'int-1' }), emp('e2', { nombre: 'Viejo' }), emp('e3', { nombre: 'Baja', estado: 'inactivo' })];
    expect(sinLigarACuenta(empleados).map(e => e.id)).toEqual(['e2']);
    expect(textoNominaNoAlDia(1)).toBe('Nómina todavía no está al día con las cuentas (1 persona sin ligar a su cuenta). Pide a Administración que abra Nómina; mientras tanto no se puede enviar a validación.');
  });

  it('sin sueldo capturado no se envía a validación', () => {
    expect(sinSueldoNoSeEnvia('Ana')).toBe('Falta capturar sueldo de Ana: complétalo en Datos → Empleados antes de enviar su nómina a validación.');
  });
});
