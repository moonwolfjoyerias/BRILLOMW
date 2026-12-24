import { describe, expect, it } from 'vitest';
import { ControlEscaneoSeguido, TIEMPO_ERROR_SEGUIDO_MS, validarExistenciaCorregida } from './seguido';

describe('escaneo seguido simulado', () => {
  it('permite corregir existencia cuando la variante tiene 0', () => {
    expect(validarExistenciaCorregida(1)).toBeNull();
    expect(validarExistenciaCorregida(0)).toBeNull();
    expect(validarExistenciaCorregida(-1)).toBe('Escribe una existencia entera, 0 o más.');
    expect(validarExistenciaCorregida(1.5)).toBe('Escribe una existencia entera, 0 o más.');
  });
  it('confirma una lectura, mantiene el mismo código bloqueado y acepta otro de inmediato', () => {
    const control = new ControlEscaneoSeguido();
    const agregar: string[] = [];

    const detectado = control.detectar('CLAUDE_PRUEBA_A', 0);
    expect(detectado).toBe('CLAUDE_PRUEBA_A');
    if (detectado && control.confirmar(detectado)) agregar.push(detectado);

    expect(control.detectar('CLAUDE_PRUEBA_A', 100)).toBeNull();
    expect(control.escaneadas).toBe(1);
    const distinto = control.detectar('CLAUDE_PRUEBA_B', 200);
    expect(distinto).toBe('CLAUDE_PRUEBA_B');
    if (distinto && control.confirmar(distinto)) agregar.push(distinto);
    expect(agregar).toEqual(['CLAUDE_PRUEBA_A', 'CLAUDE_PRUEBA_B']);
    expect(control.detectar(null, 1200)).toBeNull();
    expect(control.detectar('CLAUDE_PRUEBA_A', 1201)).toBe('CLAUDE_PRUEBA_A');
  });

  it('No no confirma y el código puede volver a leerse tras estar fuera un segundo', () => {
    const control = new ControlEscaneoSeguido();
    const texto = control.detectar('CLAUDE_PRUEBA_A', 0)!;
    expect(control.rechazar(texto)).toBe(true);
    expect(control.escaneadas).toBe(0);
    expect(control.detectar('CLAUDE_PRUEBA_A', 100)).toBeNull();
    expect(control.detectar(null, 200)).toBeNull();
    expect(control.detectar(null, 1199)).toBeNull();
    expect(control.detectar(null, 1200)).toBeNull();
    expect(control.detectar('CLAUDE_PRUEBA_A', 1201)).toBe('CLAUDE_PRUEBA_A');
  });

  it('reanuda tras 1.5 s de error sin confirmar, y Terminar bloquea nuevas lecturas', () => {
    const control = new ControlEscaneoSeguido();
    const texto = control.detectar('CLAUDE_PRUEBA_ERROR', 0)!;
    control.esperarError(texto, 0);
    expect(control.detectar('CLAUDE_PRUEBA_OTRO', 100)).toBeNull();
    expect(control.reanudarError(TIEMPO_ERROR_SEGUIDO_MS - 1)).toBeNull();
    expect(control.reanudarError(TIEMPO_ERROR_SEGUIDO_MS)).toBe(texto);
    expect(control.escaneadas).toBe(0);
    const distinto = control.detectar('CLAUDE_PRUEBA_OTRO', 1600);
    expect(distinto).toBe('CLAUDE_PRUEBA_OTRO');
    control.terminar();
    expect(control.detectar('CLAUDE_PRUEBA_FINAL', 1700)).toBeNull();
  });
});
