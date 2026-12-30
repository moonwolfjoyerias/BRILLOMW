// "Correcciones que se perdieron al igualar". Datos "claude_prueba"; nada contra Firebase (moverStock simulado).
import { describe, expect, it, vi } from 'vitest';
import type { MovimientoStock } from './modelo';
import type { PerfilUsuario } from '../sesion/perfil';

const llamadas: unknown[] = [];
vi.mock('./acciones', () => ({ moverStock: vi.fn(async (...a: unknown[]) => { llamadas.push(a); return null; }) }));
vi.mock('../datos/firestore', async (orig) => ({ ...(await orig<typeof import('../datos/firestore')>()), setDoc: vi.fn(async () => {}), doc: vi.fn(() => ({})) }));
vi.mock('../firebase', () => ({ db: {} }));

const { correccionesPerdidas, corteAplicadoReciente, hojaCorrecciones, problemaSumar, MOTIVO_RECUPERADO } = await import('./correccionesPerdidas');
const { sumarRecuperado, marcarRevisada } = await import('./correccionesPerdidasAcciones');

const CORTE = { id: 'corte-claude', corteMs: Date.parse('2026-12-28T06:00:00.000Z') };
const mov = (o: Partial<MovimientoStock>): MovimientoStock => ({
  productoId: 'claude_prueba_anillo', varianteId: 'v7', producto: 'Anillo Luna Demo', variante: 'Dorado · 7', codigo: 'CLAUDE-AN1',
  tipo: 'ajuste', cantidad: 1, antes: 0, despues: 1, por: 'Staff Demo', fecha: '2026-12-27T18:00:00.000Z', ...o
});
const movimientos: MovimientoStock[] = [
  // Correcciones al escanear (tallas 7 y 9) antes del corte; Igualar las bajó a 0.
  mov({ varianteId: 'v7', variante: 'Dorado · 7', motivo: 'Conteo físico', nota: 'Corrección desde escaneo seguido', antes: 0, despues: 2 }),
  mov({ varianteId: 'v9', variante: 'Dorado · 9', motivo: 'Conteo físico', nota: 'Corrección desde revisión seguida', antes: 0, despues: 1, por: 'Encargado Demo' }),
  mov({ varianteId: 'v7', variante: 'Dorado · 7', tipo: 'ajuste_conteo', cantidad: -2, antes: 2, despues: 0, referencia: CORTE.id, fecha: '2026-12-29T18:00:00.000Z', por: 'Admin Demo' }),
  mov({ varianteId: 'v9', variante: 'Dorado · 9', tipo: 'ajuste_conteo', cantidad: -1, antes: 1, despues: 0, referencia: CORTE.id, fecha: '2026-12-29T18:00:00.000Z', por: 'Admin Demo' }),
  // Talla 8: corregida pero Igualar la SUBIÓ → no sale.
  mov({ varianteId: 'v8', variante: 'Dorado · 8', nota: 'Corrección desde escaneo seguido', despues: 1 }),
  mov({ varianteId: 'v8', variante: 'Dorado · 8', tipo: 'ajuste_conteo', cantidad: 2, antes: 1, despues: 3, referencia: CORTE.id, fecha: '2026-12-29T18:00:00.000Z' }),
  // Talla 6: Igualar la bajó pero no tenía corrección al escanear → no sale.
  mov({ varianteId: 'v6', variante: 'Dorado · 6', tipo: 'ajuste_conteo', cantidad: -1, antes: 1, despues: 0, referencia: CORTE.id, fecha: '2026-12-29T18:00:00.000Z' }),
  // Talla 10: corrección DESPUÉS del corte → no sale.
  mov({ varianteId: 'v10', variante: 'Dorado · 10', nota: 'Corrección desde escaneo seguido', fecha: '2026-12-29T10:00:00.000Z' }),
  mov({ varianteId: 'v10', variante: 'Dorado · 10', tipo: 'ajuste_conteo', cantidad: -1, antes: 1, despues: 0, referencia: CORTE.id, fecha: '2026-12-29T18:00:00.000Z' })
];
const admin = { uid: 'claude-uid-admin', nombre: 'Admin Demo', rol: 'admin' } as PerfilUsuario;

describe('Correcciones que se perdieron al igualar', () => {
  it('el anillo con correcciones en tallas 7 y 9 que Igualar bajó a 0 aparece; la que subió no', () => {
    const filas = correccionesPerdidas(CORTE, movimientos);
    expect(filas.map(f => f.variante)).toEqual(['Dorado · 7', 'Dorado · 9']);
    expect(filas[0]).toMatchObject({ productoId: 'claude_prueba_anillo', codigo: 'CLAUDE-AN1', corrigioA: 2, corrigioPor: 'Staff Demo', igualarDejo: 0, bajo: 2, recuperado: 0, sugerido: 2 });
    expect(filas[1]).toMatchObject({ corrigioA: 1, corrigioPor: 'Encargado Demo', igualarDejo: 0, bajo: 1, sugerido: 1 });
  });
  it('la cantidad sugerida resta lo que ya se sumó después', () => {
    const extra = mov({ varianteId: 'v7', variante: 'Dorado · 7', tipo: 'entrada', cantidad: 1, motivo: MOTIVO_RECUPERADO, fecha: '2026-12-30T10:00:00.000Z' });
    const filas = correccionesPerdidas(CORTE, [...movimientos, extra]);
    expect(filas[0]).toMatchObject({ bajo: 2, recuperado: 1, sugerido: 1 });
  });
  it('el corte aplicado más reciente', () => {
    const c = corteAplicadoReciente([
      { id: 'a', corteMs: 1, estado: 'aplicado', creadoEn: '2026-12-01', aplicadoEn: '2026-12-02' },
      { id: 'b', corteMs: 2, estado: 'aplicado', creadoEn: '2026-12-20', aplicadoEn: '2026-12-21' },
      { id: 'c', corteMs: 3, estado: 'deshecho', creadoEn: '2026-12-25' }
    ]);
    expect(c?.id).toBe('b');
    expect(corteAplicadoReciente([])).toBeNull();
  });
  it('Sumar a la existencia: entrada con motivo "Recuperado de corrección al escanear" y la misma función de mover stock', async () => {
    const [f] = correccionesPerdidas(CORTE, movimientos);
    expect(await sumarRecuperado({} as never, f, 2, 'Se encontraron en Vitrina 3', admin, 'claude_prueba')).toBeNull();
    expect(llamadas).toHaveLength(1);
    expect((llamadas[0] as unknown[])[1]).toEqual({ productoId: 'claude_prueba_anillo', varianteId: 'v7', tipo: 'entrada', cambio: { sumar: 2 }, motivo: MOTIVO_RECUPERADO, nota: 'Se encontraron en Vitrina 3' });
  });
  it('no deja sumar sin motivo o con cantidad mala, ni a quien no es Admin', async () => {
    const [f] = correccionesPerdidas(CORTE, movimientos);
    expect(problemaSumar(0, 'x')).toMatch(/entero mayor a 0/);
    expect(problemaSumar(1.5, 'x')).toMatch(/entero/);
    expect(problemaSumar(1, '  ')).toBe('Escribe el motivo.');
    expect(await sumarRecuperado({} as never, f, 1, 'x', { ...admin, rol: 'encargado' } as PerfilUsuario, 'claude_prueba')).toMatch(/Solo Administración/);
    expect(await marcarRevisada({} as never, f, CORTE.id, { ...admin, rol: 'staff' } as PerfilUsuario, 'claude_prueba')).toMatch(/Solo Administración/);
    expect(llamadas).toHaveLength(1);
  });
  it('Excel de la lista', () => {
    const filas = correccionesPerdidas(CORTE, movimientos);
    const h = hojaCorrecciones(filas, () => ({ existencia: 0, ubicadas: 1, espacios: ['Vitrina 1 · Charola 2 (1)'] }), () => undefined, iso => iso.slice(0, 10));
    expect(h.filas[0]).toEqual(['Anillo Luna Demo', 'CLAUDE-AN1', 'Dorado · 7', 2, 'Staff Demo', '2026-12-27', 0, 2, 0, 0, 1, 'Vitrina 1 · Charola 2 (1)', '']);
  });
});
