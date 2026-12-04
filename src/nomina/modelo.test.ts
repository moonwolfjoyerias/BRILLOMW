import { describe, expect, it } from 'vitest';
import * as N from './modelo';

const emp = N.normalizarEmpleado('emp-1', { numeroEmpleado: 'S01', nombre: 'Ana', cargo: 'staff', fechaInicio: '2026-10-23', salarioBase: 1440, diasPorSemana: 6, horasPorDia: 8 });
const quien = { usuarioId: 'int-1', usuarioNombre: 'Vale', rol: 'encargado' };
const ahora = new Date('2026-10-27T12:00:00');

describe('Nómina (mismas reglas que la página)', () => {
  it('calcula salario diario, hora normal y hora extra al doble', () => {
    expect(N.salarioDiario(emp)).toBe(240);
    expect(N.tarifaHoraNormal(emp)).toBe(30);
    expect(N.tarifaHoraExtra(emp)).toBe(60);
    expect(emp.pagoHoraExtra).toBe(60);
  });

  it('una semana nueva trae solo el sueldo base y la fecha de pago del viernes', () => {
    const p = N.periodoNuevo(emp, '2026-10-26', ahora);
    expect(p.id).toBe('emp-1__2026-10-26');
    expect(p.totalAPagar).toBe(1440);
    expect(p.fechaPagoProgramada).toBe('2026-10-30');
    expect(p.guardado).toBe(false);
  });

  it('editar, agregar y quitar filas deja el historial de ajustes', () => {
    const p = N.periodoNuevo(emp, '2026-10-26', ahora);
    const a = N.agregarFila(p.conceptos, N.filaDesfaseHoras(emp, 2, true), ahora);
    expect(a.filas[1].total).toBe(120);
    expect(a.cambio).toMatchObject({ concepto: 'Horas extra', campo: 'agregado', valorNuevo: 120 });
    const e = N.editarFila(a.filas, a.filas[1].filaId, 'cantidad', 3);
    expect(e.filas[1].total).toBe(180);
    expect(e.cambio).toMatchObject({ campo: 'cantidad', valorAnterior: 2, valorNuevo: 3 });
    expect(N.editarFila(e.filas, e.filas[1].filaId, 'cantidad', 3).cambio).toBeNull();
    expect(N.quitarFila(e.filas, e.filas[0].filaId).cambio).toBeNull(); // sueldo base no se quita
    const q = N.quitarFila(e.filas, e.filas[1].filaId);
    expect(q.filas).toHaveLength(1);
    expect(N.calcularTotales([...q.filas, { filaId: 'x', conceptoId: 'falta', nombre: 'Falta', tipo: 'deduccion', cantidad: 1, importe: 240, total: 240 }]).totalAPagar).toBe(1200);
  });

  it('el documento guardado conserva campos que BRILLO no conoce y recalcula totales', () => {
    const p = N.normalizarPeriodoNomina('emp-1__2026-10-26', { empleadoId: 'emp-1', periodoKey: '2026-10-26', conceptos: [{ filaId: 'f1', conceptoId: 'sueldo_base', nombre: 'Sueldo base', tipo: 'percepcion', cantidad: 1, importe: 1440, total: 1440 }], totalAPagar: 1, guardado: true, campoDeLaPagina: 'x' });
    const doc = N.documentoPeriodo(p, { metodoPago: 'Transferencia' });
    expect(doc).toMatchObject({ campoDeLaPagina: 'x', totalAPagar: 1440, metodoPago: 'Transferencia', guardado: true, id: 'emp-1__2026-10-26' });
  });

  it('flujo: Encargado envía, Admin valida o pide corrección, el pago solo ya validado', () => {
    const p = { ...N.periodoNuevo(emp, '2026-10-26', ahora), guardado: true };
    expect(N.registrarPago(p, 100, 'Admin', ahora).ok).toBe(false);
    expect(N.validar(p, quien, ahora).ok).toBe(false);
    const env = N.enviarAValidacion(p, quien, ahora);
    expect(env.ok && env.estadoNuevo).toBe('necesita_validacion_admin');
    const enRevision = { ...p, estadoNomina: 'necesita_validacion_admin' };
    expect(N.enviarAValidacion(enRevision, quien, ahora).ok).toBe(false);
    expect(N.solicitarCorreccion(enRevision, '  ').ok).toBe(false);
    expect(N.solicitarCorreccion(enRevision, 'Falta una falta').ok).toBe(true);
    const validada = { ...p, estadoNomina: 'validado_admin' };
    const pago = N.registrarPago(validada, 1440, 'Admin', ahora);
    expect(pago.ok && pago.cambios.estadoPago).toMatchObject({ estado: 'pagada', montoPagado: 1440, registradoPor: 'Admin' });
    expect(N.semanaEditable({ ...p, estadoNomina: 'pagado' })).toBe(false);
  });

  it('desfase de inicio: entra viernes → 5 días; pagar parcial o acumular', () => {
    expect(N.diasDesfaseInicio('2026-10-28')).toBe(7); // miércoles
    expect(N.diasDesfaseInicio('2026-10-23')).toBe(5); // viernes
    const de = (k: string) => N.periodoNuevo(emp, k, ahora);
    const parcial = N.aplicarDesfaseInicio(emp, 'pagar_parcial', de);
    expect(parcial.ok && parcial.periodos.map(p => [p.periodoKey, p.totalAPagar])).toEqual([['2026-10-19', 1200]]);
    const acum = N.aplicarDesfaseInicio(emp, 'acumular_siguiente', de);
    expect(acum.ok && acum.periodos.map(p => [p.periodoKey, p.totalAPagar])).toEqual([['2026-10-19', 0], ['2026-10-26', 2640]]);
    const yaAplicado = { ...emp, desfaseInicioEstado: { modo: 'pagar_parcial' as const, dias: 5, periodoAplicado: '2026-10-19', periodoQuePaga: '2026-10-19', pagado: false } };
    expect(N.aplicarDesfaseInicio(yaAplicado, 'pagar_parcial', de).ok).toBe(false);
  });

  it('empleados, conceptos y solicitudes validan igual que la página', () => {
    const datos = { numeroEmpleado: 's01', nombre: 'Otra', cargo: 'staff', fechaInicio: '', salarioBase: 1000, diasPorSemana: 6, horasPorDia: 8, metodoPago: 'Efectivo', fotoUrl: '' };
    expect(N.validarEmpleado(datos, [emp], null)).toBe('Ya existe un empleado con ese número.');
    expect(N.validarEmpleado(datos, [emp], 'emp-1')).toBeNull();
    const nuevo = N.documentoEmpleado({ ...datos, numeroEmpleado: 'S02' }, null, ahora);
    expect(nuevo).toMatchObject({ estado: 'activo', fechaInicio: '2026-10-27', desfaseInicioEstado: null });
    const editado = N.documentoEmpleado({ ...datos, salarioBase: 1200 }, emp, ahora);
    expect(editado).toMatchObject({ id: 'emp-1', salarioBase: 1200, cargo: 'staff' });
    const conceptos = [N.normalizarConcepto('bono', { nombre: 'Bono', tipo: 'percepcion' })];
    expect(N.validarConcepto('bono', 'percepcion', conceptos, null)).toBe('Ya existe un concepto con ese nombre.');
    expect(N.etiquetaConcepto({ nombre: 'Otro (deducción)', tipo: 'deduccion' })).toBe('Otro (deducción)');
    expect(N.etiquetaConcepto({ nombre: 'Bono', tipo: 'percepcion' })).toBe('Bono (Percepción)');
    expect(N.nuevaSolicitudAlta({ nombre: 'X', numeroEmpleado: 'S01', cargo: 'staff', fechaInicio: '', salarioBase: 0, correo: '', celular: '' }, [emp], quien, ahora).ok).toBe(false);
    const baja = N.nuevaSolicitudBaja(emp, { motivoBaja: 'Renuncia', fechaEfectivaBaja: '', observaciones: '' }, quien, ahora);
    expect(baja.ok && baja.doc).toMatchObject({ tipo: 'baja', empleadoId: 'emp-1', estado: 'pendiente', solicitadoPorRol: 'encargado', fechaEfectivaBaja: '2026-10-27' });
  });
});

describe('Sueldo por hora o por semana', () => {
  const porHora = N.normalizarEmpleado('emp-2', { numeroEmpleado: 'S02', nombre: 'Beto', cargo: 'staff', fechaInicio: '2026-10-23', tipoSueldo: 'hora', tarifaHora: 50, salarioBase: 2400, diasPorSemana: 6, horasPorDia: 8 });

  it('sin tipoSueldo es por semana y calcula igual que antes', () => {
    expect(emp.tipoSueldo).toBe('semana');
    expect(emp.tarifaHora).toBe(0);
    expect(N.salarioDiario(emp)).toBe(240);
    expect(N.tarifaHoraNormal(emp)).toBe(30);
    expect(N.tarifaHoraExtra(emp)).toBe(60);
    const p = N.periodoNuevo(emp, '2026-10-26', ahora);
    expect(p.conceptos[0]).toMatchObject({ conceptoId: 'sueldo_base', nombre: 'Sueldo base', cantidad: 1, importe: 1440, total: 1440 });
    expect(p.conceptos[0].porHora).toBeUndefined();
    expect(N.textoSueldo(emp)).toEqual({ etiqueta: 'Salario base semanal', valor: 1440, unidad: '/semana', semanaEstimada: null });
  });

  it('por hora: normal = tarifa, extra = doble, diario = tarifa × horas', () => {
    expect(N.tarifaHoraNormal(porHora)).toBe(50);
    expect(N.tarifaHoraExtra(porHora)).toBe(100);
    expect(N.salarioDiario(porHora)).toBe(400);
    expect(porHora.pagoHoraExtra).toBe(100);
    expect(N.filaDesfaseHoras(porHora, 2, true).importe).toBe(100);
    expect(N.textoSueldo(porHora)).toEqual({ etiqueta: 'Pago por hora', valor: 50, unidad: '/hora', semanaEstimada: 2400 });
  });

  it('por hora: la semana nueva trae las horas de la semana y solo se cambia la cantidad', () => {
    const p = N.periodoNuevo(porHora, '2026-10-26', ahora);
    const f = p.conceptos[0];
    expect(f).toMatchObject({ conceptoId: 'sueldo_base', nombre: 'Sueldo base (por hora)', cantidad: 48, importe: 50, total: 2400, porHora: true });
    expect(p.totalAPagar).toBe(2400);
    const menos = N.editarFila(p.conceptos, f.filaId, 'cantidad', 40);
    expect(menos.filas[0].total).toBe(2000);
    expect(menos.cambio).toMatchObject({ concepto: 'Sueldo base (por hora)', campo: 'cantidad', valorAnterior: 48, valorNuevo: 40 });
    const importe = N.editarFila(menos.filas, f.filaId, 'importe', 80);
    expect(importe.cambio).toBeNull();
    expect(importe.filas[0].importe).toBe(50);
    // Al guardar y volver a leer, la fila sigue marcada por hora.
    const leido = N.normalizarPeriodoNomina(p.id, N.documentoPeriodo(p));
    expect(N.esFilaSueldoPorHora(leido.conceptos[0])).toBe(true);
  });

  it('por hora: salarioBase guardado = tarifa × días × horas; el cambio de tipo queda en el historial', () => {
    const datos = { numeroEmpleado: 'S03', nombre: 'Caro', cargo: 'staff', fechaInicio: '2026-10-26', salarioBase: 0, tipoSueldo: 'hora' as const, tarifaHora: 62.5, diasPorSemana: 5, horasPorDia: 8, metodoPago: 'Efectivo', fotoUrl: '' };
    expect(N.validarEmpleado(datos, [emp], null)).toBeNull();
    const doc = N.documentoEmpleado(datos, null, ahora);
    expect(doc).toMatchObject({ tipoSueldo: 'hora', tarifaHora: 62.5, salarioBase: 2500, diasPorSemana: 5, horasPorDia: 8, pagoHoraExtra: 125 });
    // De hora a semana: tarifaHora desaparece y el semanal es el capturado.
    const aSemana = N.documentoEmpleado({ ...datos, numeroEmpleado: 'S02', tipoSueldo: 'semana', salarioBase: 2600 }, porHora, ahora);
    expect(aSemana).toMatchObject({ tipoSueldo: 'semana', salarioBase: 2600 });
    expect('tarifaHora' in aSemana).toBe(false);
    const texto = N.cambioTipoSueldo('Beto', porHora, N.normalizarEmpleado('emp-2', aSemana));
    expect(texto).toContain('Por hora ($50.00/hora) → Por semana ($2,600.00/semana)');
    expect(texto).toContain(N.AVISO_CAMBIO_SUELDO);
    expect(N.cambioTipoSueldo('Ana', emp, emp)).toBeNull();
  });

  it('un cambio de tipo no recalcula semanas ya guardadas', () => {
    const guardada = N.normalizarPeriodoNomina('emp-2__2026-10-19', { empleadoId: 'emp-2', periodoKey: '2026-10-19', guardado: true, conceptos: [{ filaId: 'f1', conceptoId: 'sueldo_base', nombre: 'Sueldo base', tipo: 'percepcion', cantidad: 1, importe: 1440, total: 1440 }] });
    expect(N.documentoPeriodo(guardada).totalAPagar).toBe(1440);
    expect(N.periodoNuevo(porHora, '2026-10-26', ahora).totalAPagar).toBe(2400);
  });

  it('sin días u horas no se guarda (no se suponen 6 y 8), en los dos tipos', () => {
    const base = { numeroEmpleado: 'S09', nombre: 'Dani', cargo: 'staff', fechaInicio: '', salarioBase: 1000, metodoPago: 'Efectivo', fotoUrl: '' };
    expect(N.validarEmpleado({ ...base, diasPorSemana: 0, horasPorDia: 8 }, [], null)).toBe('Captura días por semana y horas por turno.');
    expect(N.validarEmpleado({ ...base, diasPorSemana: 6, horasPorDia: 0 }, [], null)).toBe('Captura días por semana y horas por turno.');
    expect(N.validarEmpleado({ ...base, tipoSueldo: 'hora', tarifaHora: 50, diasPorSemana: 6, horasPorDia: NaN }, [], null)).toBe('Captura días por semana y horas por turno.');
    expect(N.validarEmpleado({ ...base, tipoSueldo: 'hora', tarifaHora: 0, diasPorSemana: 6, horasPorDia: 8 }, [], null)).toBe('Captura el pago por hora.');
    const sol = { nombre: 'Eli', numeroEmpleado: 'S10', cargo: 'staff', fechaInicio: '2026-10-26', salarioBase: 0, correo: '', celular: '' };
    expect(N.nuevaSolicitudAlta({ ...sol, tipoSueldo: 'hora', tarifaHora: 50 }, [emp], quien, ahora)).toEqual({ ok: false, error: 'Captura días por semana y horas por turno.' });
    const ok = N.nuevaSolicitudAlta({ ...sol, tipoSueldo: 'hora', tarifaHora: 50, diasPorSemana: 6, horasPorDia: 8 }, [emp], quien, ahora);
    expect(ok.ok && ok.doc.datosAlta).toMatchObject({ tipoSueldo: 'hora', tarifaHora: 50, salarioBase: 2400, diasPorSemana: 6, horasPorDia: 8 });
    const s = N.normalizarSolicitud('sol-1', ok.ok ? ok.doc : {});
    expect(s.datosAlta).toMatchObject({ tipoSueldo: 'hora', tarifaHora: 50, salarioBase: 2400 });
  });

  it('el desfase de inicio no aplica a quien cobra por hora', () => {
    expect(N.diasDesfaseInicio(porHora.fechaInicio)).toBe(5);
    expect(N.puedeAplicarDesfaseInicio(porHora)).toBe(false);
    expect(N.razonSinDesfaseInicio(porHora)).toBe('No disponible: se paga por hora.');
    expect(N.textoDesfaseInicio(porHora)).toBe('No disponible: se paga por hora');
    expect(N.aplicarDesfaseInicio(porHora, 'pagar_parcial', k => N.periodoNuevo(porHora, k, ahora)).ok).toBe(false);
  });
});

describe('Ventana "Desfase de horas"', () => {
  it('abre en De inicio solo si se puede usar; si no, en Normal y la opción dice "no disponible"', () => {
    expect(N.tipoInicialDesfase(emp)).toBe('inicio');
    expect(N.opcionDesfaseInicio(emp)).toBe('De inicio (primera semana incompleta)');
    expect(N.razonSinDesfaseInicio(emp)).toBeNull();
    const aplicado = { ...emp, desfaseInicioEstado: { modo: 'pagar_parcial' as const, dias: 5, periodoAplicado: '2026-10-19', periodoQuePaga: '2026-10-19', pagado: false } };
    const pagado = { ...aplicado, desfaseInicioEstado: { ...aplicado.desfaseInicioEstado, pagado: true } };
    const sinDias = { ...emp, fechaInicio: '2026-10-28' };
    const porHora = { ...emp, tipoSueldo: 'hora' as const, tarifaHora: 30 };
    for (const e of [aplicado, pagado, sinDias, porHora]) {
      expect(N.tipoInicialDesfase(e)).toBe('normal');
      expect(N.opcionDesfaseInicio(e)).toBe('De inicio (primera semana incompleta) — no disponible');
    }
    expect(N.razonSinDesfaseInicio(aplicado)).toContain('pendiente de pago');
    expect(N.razonSinDesfaseInicio(pagado)).toContain('Ya se pagó');
    expect(N.razonSinDesfaseInicio(sinDias)).toContain('miércoles');
  });
});

describe('Prima dominical', () => {
  const porHora = N.normalizarEmpleado('emp-3', { nombre: 'Fer', tipoSueldo: 'hora', tarifaHora: 45.5, diasPorSemana: 6, horasPorDia: 7 });

  it('por semana: 1 y 2 domingos al 25 % del salario diario', () => {
    const p = N.periodoNuevo(emp, '2026-10-26', ahora);
    const uno = N.agregarPrimaDominical(p.conceptos, emp, 1, ahora);
    expect(uno.ok && uno.filas[1]).toMatchObject({ conceptoId: 'prima_dominical', nombre: 'Prima dominical', tipo: 'percepcion', cantidad: 1, importe: 60, total: 60 });
    expect(uno.ok && uno.cambio).toMatchObject({ concepto: 'Prima dominical', campo: 'agregado', valorNuevo: 60 });
    const dos = N.agregarPrimaDominical(p.conceptos, emp, 2, ahora);
    expect(dos.ok && N.calcularTotales(dos.filas).totalAPagar).toBe(1560);
    expect(N.PRIMA_DOMINICAL).toBe(0.25);
  });

  it('por hora: 25 % de tarifa × horas por turno, redondeado a centavos', () => {
    // diario = 45.5 × 7 = 318.5; 25 % = 79.625
    const r = N.resumenPrimaDominical(porHora, 1);
    expect(r).toEqual({ domingos: 1, diario: 318.5, importe: 79.625, total: 79.63 });
    const p = N.periodoNuevo(porHora, '2026-10-26', ahora);
    const uno = N.agregarPrimaDominical(p.conceptos, porHora, 1, ahora);
    expect(uno.ok && uno.filas[1].total).toBe(79.63);
    const dos = N.agregarPrimaDominical(p.conceptos, porHora, 2, ahora);
    expect(dos.ok && dos.filas[1].total).toBe(159.25);
    // Al cambiar la cantidad en la fila, el total también se redondea.
    const tres = dos.ok ? N.editarFila(dos.filas, dos.filas[1].filaId, 'cantidad', 3) : null;
    expect(tres?.filas[1].total).toBe(238.88);
  });

  it('no se agrega dos veces ni con domingos inválidos', () => {
    const p = N.periodoNuevo(emp, '2026-10-26', ahora);
    const uno = N.agregarPrimaDominical(p.conceptos, emp, 1, ahora);
    if (!uno.ok) throw new Error('debía agregarse');
    expect(N.agregarPrimaDominical(uno.filas, emp, 1, ahora)).toEqual({ ok: false, error: 'Ya tiene prima dominical; cambia la cantidad en esa fila.' });
    expect(N.agregarPrimaDominical(p.conceptos, emp, 0, ahora).ok).toBe(false);
    expect(N.agregarPrimaDominical(p.conceptos, emp, 1.5, ahora).ok).toBe(false);
  });

  it('el concepto se agrega al catálogo una sola vez', () => {
    const catalogo = [N.normalizarConcepto('sueldo_base', { nombre: 'Sueldo base', tipo: 'percepcion', fijo: true })];
    expect(N.conceptosFaltantes(catalogo)).toEqual([{ id: 'prima_dominical', nombre: 'Prima dominical', tipo: 'percepcion', activo: true, fijo: true }]);
    const conPrima = [...catalogo, N.normalizarConcepto('prima_dominical', { ...N.CONCEPTO_PRIMA_DOMINICAL })];
    expect(N.conceptosFaltantes(conPrima)).toEqual([]);
  });
});
