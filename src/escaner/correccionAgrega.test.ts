// Corregir existencia en el escaneo seguido: al guardar, la pieza entra a la
// lista de inmediato (antes quedaba sin ubicar). Datos "claude_prueba".
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { guardarCorreccionYAgregar, textoCorregidaYAgregada } from './seguido';

describe('Corregir existencia también agrega la pieza', () => {
  it('producto con una sola variante: se guarda y se agrega sin variante', async () => {
    const guardar = vi.fn(async () => null);
    const continuar = vi.fn();
    const r = await guardarCorreccionYAgregar({ codigo: 'CLAUDE001', cantidad: 2, guardar, continuar });
    expect(guardar).toHaveBeenCalledWith(2);
    expect(continuar).toHaveBeenCalledWith('CLAUDE001', undefined);
    expect(r).toEqual({ aviso: 'Existencia corregida a 2 y 1 pieza agregada. Escanea cada pieza para ubicarla.' });
  });
  it('producto con varias tallas: se agrega con la variante corregida (talla 9)', async () => {
    const continuar = vi.fn();
    const r = await guardarCorreccionYAgregar({ codigo: 'CLAUDE-ANILLO', varianteId: 'v9', cantidad: 1, guardar: async () => null, continuar });
    expect(continuar).toHaveBeenCalledWith('CLAUDE-ANILLO', 'v9');
    expect(r).toEqual({ aviso: textoCorregidaYAgregada(1) });
  });
  it('si la corrección falla (o la cantidad no vale), no se agrega nada', async () => {
    const continuar = vi.fn();
    expect(await guardarCorreccionYAgregar({ codigo: 'X', varianteId: 'v7', cantidad: 1, guardar: async () => 'Firebase rechazó el cambio.', continuar })).toEqual({ error: 'Firebase rechazó el cambio.' });
    const guardar = vi.fn(async () => null);
    expect(await guardarCorreccionYAgregar({ codigo: 'X', cantidad: -1, guardar, continuar })).toEqual({ error: 'Escribe una existencia entera, 0 o más.' });
    expect(guardar).not.toHaveBeenCalled();
    expect(continuar).not.toHaveBeenCalled();
  });
  it('EscanerQR usa esta función con continuar (Vitrinas y Revisión usan el mismo escáner)', () => {
    const f = readFileSync('src/escaner/EscanerQR.tsx', 'utf8');
    expect(f).toContain('guardarCorreccionYAgregar({ codigo, varianteId, cantidad: Number(cantidadCorreccion), guardar: accion.guardar, continuar })');
    expect(readFileSync('src/vistas/Vitrinas.tsx', 'utf8')).toContain("nota: 'Corrección desde escaneo seguido'");
    expect(readFileSync('src/vistas/RevisionInventario.tsx', 'utf8')).toContain("nota: 'Corrección desde revisión seguida'");
  });
});
