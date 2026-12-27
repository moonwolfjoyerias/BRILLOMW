// Recuperar ubicaciones desde la bitácora. Datos "claude_prueba".
import { describe, expect, it } from 'vitest';
import { avisosRenglones, msDeRegistro, parsearMovimiento, reconstruir, renglonesDe, type RegistroBitacora } from './recuperar';
import { planoInicial } from './modelo';

const plano = planoInicial();
const v4 = plano.muebles.find(m => m.nombre === 'Vitrina 4')!;
const ch = (n: number) => v4.espacios.find(e => e.nombre === `Charola ${n}`)!.id;
let t = Date.parse('2026-12-20T10:00:00Z');
const reg = (descripcion: string, extra: Partial<RegistroBitacora> = {}): RegistroBitacora => ({ id: `AUD-${(t += 60000)}-1`, modulo: 'inventario', descripcion, ...extra });

describe('Recuperar ubicaciones', () => {
  it('lee el formato real de moverPiezas (con "desde BRILLO" y "ubicadas de más")', () => {
    expect(parsearMovimiento(reg('3 × Anillo Luna: sin ubicar → Vitrina 4 › Charola 2 · desde BRILLO (Tablet)'))).toMatchObject({ cantidad: 3, nombre: 'Anillo Luna', de: null, a: 'Vitrina 4 › Charola 2' });
    expect(parsearMovimiento(reg('2 × Aretes: Ana: Vitrina 4 › Charola 1 → sin ubicar (1 ubicadas de más: pasan de la existencia) · desde BRILLO (PC)'))).toMatchObject({ cantidad: 2, nombre: 'Aretes: Ana', de: 'Vitrina 4 › Charola 1', a: null });
    expect(parsearMovimiento(reg('Ubicadas de más: 1 × Collar Estrella se quitaron de Vitrina 4 › Charola 3 (la existencia no cambia). Motivo: x. Las ubicó Bea Demo. · desde BRILLO (PC)'))).toMatchObject({ cantidad: 1, nombre: 'Collar Estrella', de: 'Vitrina 4 › Charola 3', a: null });
    expect(parsearMovimiento(reg('Inventario visual: vitrina nueva'))).toBeNull();
    expect(msDeRegistro({ id: 'otro', modulo: 'inventario', descripcion: '', fecha: { seconds: 10 } })).toBe(10000);
  });

  it('entra, sale y se mueve, en orden de tiempo; otros muebles no cuentan; espacio que ya no existe se avisa', () => {
    const regs = [
      reg('5 × Anillo Luna: sin ubicar → Vitrina 4 › Charola 2 · desde BRILLO (Tablet)'),
      reg('2 × Anillo Luna: Vitrina 4 › Charola 2 → Vitrina 4 › Charola 5 · desde BRILLO (Tablet)'),
      reg('1 × Anillo Luna: Vitrina 4 › Charola 5 → sin ubicar · desde BRILLO (Tablet)'),
      reg('4 × Collar Estrella: sin ubicar → Vitrina 4 › Charola 2 · desde BRILLO (PC)'),
      reg('4 × Collar Estrella: Vitrina 4 › Charola 2 → Vitrina 1 › Charola 1 · desde BRILLO (PC)'),
      reg('3 × Pulsera Aurora: sin ubicar → Vitrina 1 › Charola 1 · desde BRILLO (PC)'),
      reg('2 × Dije Corazón: sin ubicar → Vitrina 4 › Charola 99 · desde BRILLO (PC)'),
      reg('12 pieza(s) de Vitrina 4 › Charola 7 pasaron a sin ubicar antes de quitar un espacio · desde BRILLO (PC)', { accion: 'reasignar_ubicacion' }),
      reg('9 × Broquel: sin ubicar → Vitrina 4 › Charola 1', { modulo: 'catalogo' })
    ];
    const r = reconstruir([...regs].reverse(), plano, v4);
    expect(Object.fromEntries([...r.porEspacio].map(([e, m]) => [e, Object.fromEntries(m)]))).toEqual({ [ch(2)]: { 'Anillo Luna': 3 }, [ch(5)]: { 'Anillo Luna': 1 } });
    expect(r.espaciosQueNoExisten).toEqual([{ ruta: 'Vitrina 4 › Charola 99', piezas: 2 }]);
    expect(r.avisos.map(a => a.descripcion)).toEqual(['12 pieza(s) de Vitrina 4 › Charola 7 pasaron a sin ubicar antes de quitar un espacio']);
    expect(r.movimientos).toBe(6);
  });

  it('nombres: único y una variante → listo; repetido → elegir producto; varias variantes → elegir; no existe → marcado; más que la existencia → aviso', () => {
    const regs = [
      reg('3 × Anillo Luna: sin ubicar → Vitrina 4 › Charola 1'),
      reg('1 × Collar Estrella: sin ubicar → Vitrina 4 › Charola 1'),
      reg('2 × Aretes Perla: sin ubicar → Vitrina 4 › Charola 2'),
      reg('1 × Pieza Fantasma: sin ubicar → Vitrina 4 › Charola 2')
    ];
    const productos = [
      { id: 'claude_prueba_luna', nombre: 'Anillo Luna', variantes: [{ id: 'u', stock: 2 }] },
      { id: 'claude_prueba_estrella_a', nombre: 'Collar Estrella', variantes: [{ id: 'u', stock: 5 }] },
      { id: 'claude_prueba_estrella_b', nombre: 'collar estrella ', variantes: [{ id: 'u', stock: 5 }] },
      { id: 'claude_prueba_perla', nombre: 'Aretes Perla', variantes: [{ id: 'blanco', stock: 4 }, { id: 'dorado', stock: 4 }] }
    ];
    const rs = renglonesDe(reconstruir(regs, plano, v4), productos);
    const por = Object.fromEntries(rs.map(r => [r.nombre, r]));
    expect(por['Anillo Luna']).toMatchObject({ productoId: 'claude_prueba_luna', varianteId: 'u', cantidad: 3 });
    expect(por['Collar Estrella']).toMatchObject({ productoId: '', candidatos: ['claude_prueba_estrella_a', 'claude_prueba_estrella_b'] });
    expect(por['Aretes Perla']).toMatchObject({ productoId: 'claude_prueba_perla', varianteId: '' });
    expect(por['Pieza Fantasma'].candidatos).toEqual([]);
    expect(avisosRenglones(rs, productos)).toEqual([
      'Hay 2 productos llamados "Collar Estrella": elige cuál.',
      '"Aretes Perla" tiene varias variantes (la bitácora no dice cuál): elige la variante.',
      '"Pieza Fantasma" no está en el catálogo: no se puede ubicar.',
      'Anillo Luna: se recuperarían 3 y la existencia es 2 (lo que pase irá a "ubicadas de más").'
    ]);
  });
});
