import { describe, expect, it } from 'vitest';
import { xlsx } from '../exportar/xlsx';
import { leerLibroXlsx } from '../exportar/leerXlsx';
import { cambiaDia, celdaDeDia, emparejar, hojaRol, horaDeCelda, interpretarRol, semanaDeFila } from './horariosExcel';

// Serie de Excel del jueves 17-dic-2026 y horas como fracción del día.
const JUEVES = 46373;
const H = (hh: number, mm = 0) => (hh * 60 + mm) / 1440;
const DIAS = ['Jueves', 'Viernes', 'Sábado', 'Domingo', 'Lunes', 'Martes', 'Miércoles'];

/** Un Excel con el formato de la hoja "Rol" (y otras hojas que se ignoran). */
function libroRol(primerDia = JUEVES): Uint8Array {
  const ancho = 2 + DIAS.length * 2;
  const notas = Array.from({ length: ancho }, (_, i) => ({ titulo: i === 4 ? 'POSADA' : '' }));
  const fila = (...v: (string | number)[]) => v;
  const turno = [H(12), H(17)];
  return xlsx([
    { nombre: 'Datos', columnas: [{ titulo: 'Cualquier cosa' }], filas: [['x']] },
    {
      nombre: 'ROL',
      columnas: notas,
      filas: [
        fila('', 'Dia', ...DIAS.flatMap(d => [d, ''])),
        fila('', 'Fecha', ...DIAS.flatMap((_, i) => [primerDia + i, ''])),
        fila('#', 'Colaborador', ...DIAS.flatMap(() => ['Entrada', 'Salida'])),
        fila(1, 'Ana', ...turno, 'DESCANSO', 'DESCANSO', ...turno, ...turno, ...turno, ...turno, H(9, 30), H(14)),
        fila(2, 'Sofía', ...turno, ...turno, ...turno, 'DESCANSO', 'DESCANSO', ...turno, ...turno, ...turno),
        fila(3, 'Mateo', 'mediodía', H(17), ...turno, ...turno, ...turno, ...turno, ...turno, ...turno),
        fila('', '*Horarios suceptibles a cambios.')
      ]
    },
    { nombre: 'Limpieza', columnas: [{ titulo: 'Zona' }], filas: [['Vitrinas']] }
  ]);
}

async function leer(bytes: Uint8Array) {
  const libro = await leerLibroXlsx(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
  const hoja = hojaRol(libro);
  if (!hoja) throw new Error('sin hoja Rol');
  return interpretarRol(hoja.filas);
}

describe('horarios desde Excel (hoja Rol)', () => {
  it('lee la hoja "Rol" aunque esté en mayúsculas, con fila de notas arriba, descanso y acentos', async () => {
    const r = await leer(libroRol());
    if (!r.ok) throw new Error(r.error);
    expect(r.inicio).toBe('2026-12-17');
    expect(r.filas.map(f => f.nombre)).toEqual(['Ana', 'Sofía', 'Mateo']); // termina en la fila "*Horarios…"
    const ana = r.filas[0];
    expect(ana.dias.jue.dia).toEqual({ descanso: false, entrada: '12:00', salidaComida: '', regresoComida: '', salida: '17:00' });
    expect(ana.dias.vie.dia?.descanso).toBe(true);
    expect(ana.dias.mie.dia).toMatchObject({ entrada: '09:30', salida: '14:00' });
    expect(r.filas[1].dias.dom.dia?.descanso).toBe(true);
  });

  it('marca en rojo la celda que no se entiende', async () => {
    const r = await leer(libroRol());
    if (!r.ok) throw new Error(r.error);
    expect(r.filas[2].dias.jue.error).toMatch(/entrada/);
    expect(r.filas[2].dias.vie.error).toBeNull();
    expect(semanaDeFila(r.filas[2], { uid: 'u3', nombre: 'Mateo Demo' }, r.inicio)).toBeNull();
  });

  it('si la semana no empieza en jueves da un error claro', async () => {
    const r = await leer(libroRol(JUEVES + 1));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(/viernes.*jueves/i);
  });

  it('sin las filas Dia/Fecha/Colaborador lo dice', () => {
    const r = interpretarRol([['algo'], ['otra']]);
    expect(r).toEqual({ ok: false, error: expect.stringMatching(/"Dia", "Fecha", "Colaborador"/) });
  });

  it('entiende horas de Excel y de texto, y descanso o celdas vacías', () => {
    expect(horaDeCelda(H(17))).toBe('17:00');
    expect(horaDeCelda(JUEVES + H(8, 15))).toBe('08:15');
    expect(horaDeCelda('5:30 pm')).toBe('17:30');
    expect(horaDeCelda('12:00')).toBe('12:00');
    expect(horaDeCelda('12')).toBeNull();
    expect(celdaDeDia(null, null).dia).toMatchObject({ descanso: false, entrada: '' });
    expect(celdaDeDia('Descanso', null).dia?.descanso).toBe(true);
    expect(celdaDeDia('DESCANSO', H(17)).error).toMatch(/descanso/);
    expect(celdaDeDia(H(17), H(12)).error).toMatch(/después/);
  });
});

describe('relacionar nombres con personas de Horarios', () => {
  const personas = [
    { uid: 'u1', nombre: 'Ana Demo' },
    { uid: 'u2', nombre: 'Sofia Ejemplo' },
    { uid: 'u3', nombre: 'Ana Prueba' },
    { uid: 'u4', nombre: 'Mateo Demo' }
  ];
  it('compara sin acentos ni mayúsculas con el primer nombre', () => {
    expect(emparejar('SOFÍA', personas, {}).uid).toBe('u2');
    expect(emparejar('Mateo', personas, {}).uid).toBe('u4');
  });
  it('si hay varias o ninguna, se elige; y se recuerda la elección', () => {
    const r = emparejar('Ana', personas, {});
    expect(r.uid).toBeNull();
    expect(r.candidatas.map(p => p.uid)).toEqual(['u1', 'u3']);
    expect(emparejar('Lupita', personas, {}).uid).toBeNull();
    expect(emparejar('Ana', personas, { ana: 'u3' }).uid).toBe('u3');
    // Si la persona recordada ya no está en Horarios, no se usa.
    expect(emparejar('Ana', personas, { ana: 'u9' }).uid).toBeNull();
  });
  it('marca lo que cambia contra lo guardado', () => {
    const d = { descanso: false, entrada: '12:00', salidaComida: '', regresoComida: '', salida: '17:00' };
    expect(cambiaDia(d, undefined)).toBe(true);
    expect(cambiaDia(d, { ...d })).toBe(false);
    expect(cambiaDia(d, { ...d, salidaComida: '14:00', regresoComida: '15:00' })).toBe(true);
    expect(cambiaDia({ ...d, descanso: true }, { ...d, descanso: true, entrada: '09:00' })).toBe(false);
  });
});
