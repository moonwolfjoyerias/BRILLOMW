import { describe, expect, it } from 'vitest';
import {
  activarCaja, activarLugar, agregarCaja, agregarLugar, CAJAS_POR_OMISION, cajaDelEquipo, cajasActivas, cajasDelLugar, documentoCajas, editarCaja,
  esDelLugar, filasDelCorte, filasDelLugar, fijarCajas, lugaresDelCorte, moverCaja, nombreDeCaja, normalizarCajas, renombrarLugar, type ConfigCajas, type Resultado
} from './cajas';
import { nombreCaja } from './turno';
import { calcularCorte, sumarCortes } from './corte';

const ok = (r: Resultado): ConfigCajas => { if (!r.ok) throw new Error(r.error); return r.config; };
const tot = (total: number) => ({ piezas: 1, totalEtiqueta: total, total, descuentoMayoreo: 0, baseSinIva: Math.round((total / 1.16) * 100) / 100, iva: Math.round((total - total / 1.16) * 100) / 100, totalSouvenirs: 0 });
const venta = (folio: string, caja: string, total: number) => ({ folio, caja, totales: tot(total), pagos: [{ metodo: 'efectivo' as const, monto: total, referencia: null }], cambio: 0, cliente: { tipo: 'publico' as const, personaId: null, nombre: 'Público general', membresia: null }, estado: 'completada' as const });

describe('cajas configurables', () => {
  it('sin configuración guardada: Caja 1 y Caja 2 en Tienda', () => {
    for (const d of [null, undefined, {}, { cajas: [] }]) {
      const c = normalizarCajas(d);
      expect(cajasActivas(c).map(x => [x.id, x.nombre, x.lugarId])).toEqual([['caja1', 'Caja 1', 'tienda'], ['caja2', 'Caja 2', 'tienda']]);
      expect(c.lugares).toEqual([{ id: 'tienda', nombre: 'Tienda', activo: true }]);
    }
    expect(nombreDeCaja(CAJAS_POR_OMISION, 'en_linea')).toBe('Caja en línea');
  });

  it('agregar una caja: id nuevo que nunca se reutiliza, al final del orden', () => {
    const conExpo = ok(agregarLugar(CAJAS_POR_OMISION, 'Expo Navidad'));
    const expo = conExpo.lugares.find(l => l.nombre === 'Expo Navidad')!;
    expect(expo.id).toBe('lugar2');
    const r = agregarCaja(conExpo, 'Caja Expo', expo.id);
    expect(r.ok && r.cambio).toBe('nueva caja "Caja Expo" en Expo Navidad');
    const c = ok(r);
    expect(cajasActivas(c).map(x => x.id)).toEqual(['caja1', 'caja2', 'caja3']);
    expect(c.cajas.find(x => x.id === 'caja3')).toMatchObject({ nombre: 'Caja Expo', lugarId: 'lugar2', activa: true, orden: 3 });
    // Desactivada, su id no se vuelve a usar; y sobrevive a guardarse y leerse.
    const sinExpo = ok(activarCaja(c, 'caja3', false, []));
    const leida = normalizarCajas(JSON.parse(JSON.stringify(documentoCajas(sinExpo))));
    expect(ok(agregarCaja(leida, 'Caja 4', 'tienda')).cajas.at(-1)!.id).toBe('caja4');
    // Aunque se pierda el contador, nunca choca con una existente.
    expect(ok(agregarCaja({ ...leida, siguienteCaja: 2 }, 'Otra', 'tienda')).cajas.at(-1)!.id).toBe('caja4');
    // Validaciones.
    expect(agregarCaja(c, ' caja expo ', 'tienda')).toMatchObject({ ok: false });
    expect(agregarCaja(c, '', 'tienda')).toMatchObject({ ok: false });
    expect(agregarLugar(conExpo, 'expo navidad')).toMatchObject({ ok: false });
  });

  it('renombrar, cambiar de lugar y de orden', () => {
    const c = ok(agregarLugar(CAJAS_POR_OMISION, 'Sucursal Centro'));
    const e = editarCaja(c, 'caja2', { nombre: 'Caja Centro', lugarId: 'lugar2' });
    expect(e.ok && e.cambio).toBe('caja "Caja 2" ahora se llama "Caja Centro"; caja "Caja Centro" pasó de Tienda a Sucursal Centro');
    const movida = ok(moverCaja(ok(e), 'caja2', -1));
    expect(cajasActivas(movida).map(x => x.id)).toEqual(['caja2', 'caja1']);
    expect(moverCaja(movida, 'caja2', -1)).toMatchObject({ ok: false });
    expect(ok(renombrarLugar(movida, 'lugar2', 'Centro')).lugares[1].nombre).toBe('Centro');
  });

  it('no se desactiva una caja con turno abierto (ni la última activa)', () => {
    const r = activarCaja(CAJAS_POR_OMISION, 'caja2', false, ['caja2']);
    expect(r).toMatchObject({ ok: false });
    expect(!r.ok && r.error).toMatch(/turno abierto/);
    const sinCaja2 = ok(activarCaja(CAJAS_POR_OMISION, 'caja2', false, ['caja1']));
    expect(cajasActivas(sinCaja2).map(x => x.id)).toEqual(['caja1']);
    expect(activarCaja(sinCaja2, 'caja1', false, [])).toMatchObject({ ok: false });
  });

  it('no se desactiva un lugar con cajas activas', () => {
    const c = ok(agregarCaja(ok(agregarLugar(CAJAS_POR_OMISION, 'Expo')), 'Caja Expo', 'lugar2'));
    expect(activarLugar(c, 'lugar2', false)).toMatchObject({ ok: false });
    const sinCajas = ok(activarLugar(ok(activarCaja(c, 'caja3', false, [])), 'lugar2', false));
    expect(sinCajas.lugares.find(l => l.id === 'lugar2')!.activo).toBe(false);
    // Con su lugar desactivado, la caja no se puede activar ni recibir cajas nuevas.
    expect(activarCaja(sinCajas, 'caja3', true, [])).toMatchObject({ ok: false });
    expect(agregarCaja(sinCajas, 'Otra', 'lugar2')).toMatchObject({ ok: false });
  });

  it('el corte general filtrado por lugar suma solo sus cajas', () => {
    const c = ok(agregarCaja(ok(agregarLugar(CAJAS_POR_OMISION, 'Expo')), 'Caja Expo', 'lugar2'));
    const turnos = [
      { caja: 'caja1', fondoInicial: 500, movimientos: [] },
      { caja: 'caja2', fondoInicial: 300, movimientos: [] },
      { caja: 'caja3', fondoInicial: 1000, movimientos: [] }
    ];
    const ventas = [venta('26-200-000001', 'caja1', 100), venta('26-200-000002', 'caja2', 250), venta('26-200-000003', 'caja3', 4000), venta('26-200-000004', 'en_linea', 999)];
    const filas = filasDelCorte(c, turnos).map(x => {
      const t = turnos.find(y => y.caja === x.id)!;
      return { lugarId: x.lugarId, resumen: calcularCorte(t, ventas.filter(v => v.caja === x.id)) };
    });
    expect(lugaresDelCorte(c, filas).map(l => l.nombre)).toEqual(['Tienda', 'Expo']);
    const todos = sumarCortes(filasDelLugar(filas, 'todos').map(f => f.resumen));
    const tienda = sumarCortes(filasDelLugar(filas, 'tienda').map(f => f.resumen));
    const expo = sumarCortes(filasDelLugar(filas, 'lugar2').map(f => f.resumen));
    expect(todos).toMatchObject({ ventas: 3, total: 4350, fondoInicial: 1800 });
    expect(tienda).toMatchObject({ ventas: 2, total: 350, fondoInicial: 800, efectivoEsperado: 1150 });
    expect(expo).toMatchObject({ ventas: 1, total: 4000, fondoInicial: 1000, efectivoEsperado: 5000 });
    // Documentos y reportes: mismo filtro por lugar; en línea no es de ningún lugar.
    expect(ventas.filter(v => esDelLugar(c, v.caja, 'lugar2')).map(v => v.caja)).toEqual(['caja3']);
    expect(ventas.filter(v => esDelLugar(c, v.caja, 'todos'))).toHaveLength(4);
    expect(cajasDelLugar(c, 'tienda')).toEqual(['caja1', 'caja2']);
  });

  it('una caja desactivada conserva su nombre en el historial y en el corte del día', () => {
    const c = ok(activarCaja(ok(agregarCaja(CAJAS_POR_OMISION, 'Caja Expo', 'tienda')), 'caja3', false, []));
    expect(cajasActivas(c).map(x => x.id)).toEqual(['caja1', 'caja2']);
    expect(nombreDeCaja(c, 'caja3')).toBe('Caja Expo');
    fijarCajas(c);
    expect(nombreCaja('caja3')).toBe('Caja Expo');
    expect(nombreCaja('en_linea')).toBe('Caja en línea');
    // Si se abrió hoy (antes de desactivarla), sigue saliendo en el corte.
    expect(filasDelCorte(c, [{ caja: 'caja3' }]).map(x => x.nombre)).toEqual(['Caja 1', 'Caja 2', 'Caja Expo']);
    fijarCajas(CAJAS_POR_OMISION);
  });

  it('la caja de este equipo: la guardada si sigue activa; si no, la primera activa', () => {
    const c = ok(activarCaja(ok(agregarCaja(CAJAS_POR_OMISION, 'Caja 3', 'tienda')), 'caja1', false, []));
    expect(cajaDelEquipo(c, 'caja3', true)).toBe('caja3');
    expect(cajaDelEquipo(c, 'caja1', true)).toBe('caja2');
    // Mientras no llega la configuración, se respeta la guardada.
    expect(cajaDelEquipo(CAJAS_POR_OMISION, 'caja3', false)).toBe('caja3');
  });
});
