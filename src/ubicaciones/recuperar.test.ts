// Recuperar ubicaciones desde la bitácora. Datos "claude_prueba".
import { describe, expect, it } from 'vitest';
import { avisosRenglones, listoParaAplicar, lugarDe, msDeRegistro, parsearMovimiento, parsearRenombre, reconstruir, renglonesDe, totalEsperado, type RegistroBitacora } from './recuperar';
import { conOrigen } from '../pagina/actividad';
import { textoCuentaCompartida } from '../sesion/actor';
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
    expect(r.espaciosQueNoExisten).toEqual([{ ruta: 'Vitrina 4 › Charola 99', nombre: 'Charola 99', piezas: 2, porProducto: [['Dije Corazón', 2]], renombradoMs: null }]);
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

  // Textos con la forma real de la bitácora (cuenta compartida de prueba, no real).
  const CUENTA = 'tienda_claude_prueba';
  const REALES = [
    `Vitrina 4 › Encima de la vitrina · desde BRILLO (Tablet) · desde la cuenta compartida ${CUENTA}`,
    `Vitrina 4 › Encima de la vitrina (4 ubicadas de más: pasan de la existencia) · desde BRILLO (Tablet) · desde la cuenta compartida ${CUENTA}`,
    `Vitrina 4 › Zona 1 · desde BRILLO (Tablet) · desde la cuenta compartida ${CUENTA}`
  ];

  it('corta lo que agregan conOrigen, la cuenta compartida y "(N ubicadas de más…)"', () => {
    // Los textos se arman con las mismas funciones que escriben la bitácora.
    expect(`${conOrigen('Vitrina 4 › Zona 1', 'Tablet')} · ${textoCuentaCompartida(CUENTA)}`).toBe(REALES[2]);
    expect(REALES.map(lugarDe)).toEqual(['Vitrina 4 › Encima de la vitrina', 'Vitrina 4 › Encima de la vitrina', 'Vitrina 4 › Zona 1']);
    expect(lugarDe(`sin ubicar · desde BRILLO (PC) · desde la cuenta compartida ${CUENTA}`)).toBeNull();
    expect(parsearMovimiento(reg(`6 × Anillo Luna claude_prueba: sin ubicar → ${REALES[1]}`))).toMatchObject({ cantidad: 6, nombre: 'Anillo Luna claude_prueba', de: null, a: 'Vitrina 4 › Encima de la vitrina' });
    expect(parsearMovimiento(reg(`2 × Anillo Luna claude_prueba: Vitrina 4 › Charola 1 → ${REALES[0]}`))).toMatchObject({ de: 'Vitrina 4 › Charola 1', a: 'Vitrina 4 › Encima de la vitrina' });
    const r = reconstruir([reg(`6 × Anillo Luna claude_prueba: sin ubicar → ${REALES[1]}`), reg(`1 × Anillo Luna claude_prueba: sin ubicar → ${REALES[0]}`)], plano, v4);
    const encima = v4.espacios.find(e => e.nombre === 'Encima de la vitrina')!.id;
    expect(r.espaciosQueNoExisten).toEqual([]);
    expect(Object.fromEntries(r.porEspacio.get(encima)!)).toEqual({ 'Anillo Luna claude_prueba': 7 });
  });

  it('espacio renombrado: lo encuentra por editar_plano; si no dice a cuál, Admin elige', () => {
    // Plano de prueba: Charola 6 ahora se llama G1 y Charola 7 se llama G2 (mismo id).
    const p2 = structuredClone(plano);
    const m = p2.muebles.find(x => x.nombre === 'Vitrina 4')!;
    const g1 = m.espacios.find(e => e.nombre === 'Charola 6')!; g1.nombre = 'G1';
    const g2 = m.espacios.find(e => e.nombre === 'Charola 7')!; g2.nombre = 'G2';
    const regs = [
      reg(`3 × Anillo Luna claude_prueba: sin ubicar → ${REALES[2]}`),
      reg(`2 × Collar Estrella claude_prueba: sin ubicar → Vitrina 4 › Zona 2 · desde BRILLO (PC) · desde la cuenta compartida ${CUENTA}`),
      // Formato nuevo (dice a cuál) y formato viejo (no lo dice).
      reg(`Inventario visual: Vitrina 4 › Zona 1: nombre/etiqueta → G1 · desde BRILLO (PC)`, { accion: 'editar_plano' }),
      reg(`Inventario visual: Vitrina 4 › Zona 2: nombre/etiqueta · desde BRILLO (PC) · desde la cuenta compartida ${CUENTA}`, { accion: 'editar_plano' }),
      reg(`1 × Anillo Luna claude_prueba: sin ubicar → Vitrina 4 › G1 · desde BRILLO (PC)`)
    ];
    expect(parsearRenombre(regs[3])).toMatchObject({ mueble: 'Vitrina 4', viejo: 'Zona 2', nuevo: null });
    const r = reconstruir(regs, p2, m);
    expect(Object.fromEntries(r.porEspacio.get(g1.id)!)).toEqual({ 'Anillo Luna claude_prueba': 4 });
    expect(r.renombrados).toEqual([{ ruta: 'Vitrina 4 › Zona 1', espacioId: g1.id }]);
    expect(r.espaciosQueNoExisten).toMatchObject([{ ruta: 'Vitrina 4 › Zona 2', nombre: 'Zona 2', piezas: 2, renombradoMs: msDeRegistro(regs[3]) }]);
    expect(totalEsperado(r)).toBe(6);
    const prods = [
      { id: 'claude_prueba_luna', nombre: 'Anillo Luna claude_prueba', variantes: [{ id: 'u', stock: 9 }] },
      { id: 'claude_prueba_collar', nombre: 'Collar Estrella claude_prueba', variantes: [{ id: 'u', stock: 9 }] }
    ];
    const rs = renglonesDe(r, prods);
    const vieja = rs.find(x => x.rutaVieja === 'Vitrina 4 › Zona 2')!;
    expect(vieja).toMatchObject({ espacioId: '', cantidad: 2, productoId: 'claude_prueba_collar' });
    expect(listoParaAplicar(vieja)).toBe(false); // falta elegir espacio
    expect(listoParaAplicar({ ...vieja, espacioId: g2.id })).toBe(true);
    // Movimientos después de "hasta" no cuentan; los renombres sí.
    expect(totalEsperado(reconstruir(regs, p2, m, msDeRegistro(regs[3])))).toBe(5);
  });
});
