// Inventario con menos botones: qué ve cada rol y que las 7 herramientas abren
// lo mismo que antes. Solo cálculos y HTML: nada sale a Firebase (las
// funciones que escriben están simuladas). Datos inventados "claude_prueba".
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';

vi.mock('../piloto', () => ({ PILOTO: false }));
vi.mock('../firebase', () => ({ db: {}, auth: {}, storage: {} }));
const { revisar, regenerar } = vi.hoisted(() => ({
  revisar: vi.fn(async () => ({ ok: true, productos: new Map(), omitidos: [], publico: '' })),
  regenerar: vi.fn(async () => ({ ok: true, omitido: false, total: 3, partes: 1, kb: 2 }))
}));
vi.mock('../pagina/revisarIndice', () => ({ revisarIndiceCatalogo: revisar, textoResultado: () => 'sin cambios' }));
vi.mock('../pagina/catalogoPublico', () => ({ regenerarCatalogoPublico: regenerar }));

import { BotonResolverProblemas, HERRAMIENTAS_INDICE, estadoIndice, herramientasDe } from './IndiceCatalogo';
import { botonesInventario } from './botonesInventario';
import type { PerfilUsuario } from '../sesion/perfil';

const perfil = (rol: 'admin' | 'encargado' | 'staff', permisosBrillo?: unknown): PerfilUsuario =>
  ({ uid: `claude-uid-${rol}`, usuario: `${rol}.demo`, nombre: `${rol} Demo`, rol, ...(permisosBrillo ? { permisosBrillo } : {}) }) as PerfilUsuario;

describe('cada rol ve lo que le toca', () => {
  it('Admin: los 5, en orden (con la hoja por categoría)', () => {
    const p = perfil('admin');
    expect(botonesInventario(p, herramientasDe(p).length > 0)).toEqual(['revision', 'regresar', 'carga', 'hoja', 'problemas']);
    expect(herramientasDe(p).map(h => h.texto)).toEqual([
      'Revisar índice del catálogo', 'Productos duplicados', 'Juntar tallas', 'Pasar códigos de talla a su variante',
      'Reparar fotos que no se ven', 'Recuperar fotos de duplicados', 'Regenerar catálogo público'
    ]);
  });
  it('Encargado: sin "Resolver problemas" (las herramientas son de Administración)', () => {
    const p = perfil('encargado');
    expect(herramientasDe(p)).toEqual([]);
    const b = botonesInventario(p, false);
    expect(b).not.toContain('problemas');
    expect(b.slice(0, 2)).toEqual(['revision', 'regresar']);
    expect(renderToStaticMarkup(<BotonResolverProblemas perfil={p} />)).toBe('');
  });
  it('Staff: sin "Regresar al inventario" ni "Resolver problemas", como antes', () => {
    const p = perfil('staff');
    const b = botonesInventario(p, herramientasDe(p).length > 0);
    expect(b).not.toContain('regresar');
    expect(b).not.toContain('problemas');
    expect(b[0]).toBe('revision');
    expect(renderToStaticMarkup(<BotonResolverProblemas perfil={p} />)).toBe('');
  });
  it('Admin ve el botón "Resolver problemas de inventario"', () => {
    expect(renderToStaticMarkup(<BotonResolverProblemas perfil={perfil('admin')} />)).toContain('Resolver problemas de inventario');
  });
  it('cada herramienta tiene su línea de para qué sirve', () => {
    expect(HERRAMIENTAS_INDICE).toHaveLength(7);
    for (const h of HERRAMIENTAS_INDICE) expect(h.ayuda.length).toBeGreaterThan(20);
  });
});

describe('las 7 herramientas abren lo mismo que antes', () => {
  beforeEach(() => { revisar.mockClear(); regenerar.mockClear(); });
  const h = (id: string) => HERRAMIENTAS_INDICE.find(x => x.id === id)!;

  it('ventanas: duplicados, juntar tallas, códigos de talla, reparar y recuperar fotos', () => {
    const casos: [string, keyof ReturnType<typeof estadoIndice>][] = [['duplicados', 'duplicados'], ['tallas', 'tallas'], ['codigosTalla', 'codigosTalla'], ['reparar', 'reparar'], ['recuperar', 'recuperar']];
    for (const [id, bandera] of casos) {
      expect(estadoIndice()[bandera]).toBe(false);
      h(id).abrir();
      expect(estadoIndice()[bandera]).toBe(true);
    }
  });
  it('Revisar índice y Regenerar catálogo público corren lo mismo (con su aviso de avance)', async () => {
    h('indice').abrir();
    expect(estadoIndice().corriendo).toBe(true);
    expect(estadoIndice().avance).toBe('Leyendo el catálogo…');
    await vi.waitFor(() => expect(estadoIndice().corriendo).toBe(false));
    expect(revisar).toHaveBeenCalledTimes(1);
    h('publico').abrir();
    expect(estadoIndice().avance).toBe('Armando el catálogo público…');
    await vi.waitFor(() => expect(estadoIndice().corriendo).toBe(false));
    expect(regenerar).toHaveBeenCalledTimes(1);
    expect(estadoIndice().mensaje).toMatch(/Catálogo público regenerado/);
  });
});
