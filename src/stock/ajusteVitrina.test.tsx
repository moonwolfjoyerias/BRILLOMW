// Vitrinas → "Existencia" (solo Administración). Datos "claude_prueba".
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import * as F from '../pagina/firestoreFalsa';

vi.mock('../datos/firestore', async () => ({ ...(await import('../pagina/firestoreFalsa')), onSnapshot: () => () => {} }));
vi.mock('../firebase', () => ({ app: {}, db: {}, auth: {} }));
vi.mock('../piloto', () => ({ PILOTO: false }));

const { guardarAjusteVitrina, problemaAjusteVitrina, puedeAjustarEnVitrina, cambioDeVitrina } = await import('./ajusteVitrina');
const { ArticuloEspacio, AjustarExistencia } = await import('../vistas/Vitrinas');
const { normalizarProducto } = await import('../pagina/producto');
import type { PerfilUsuario } from '../sesion/perfil';
import type { Revision } from '../revision/modelo';

const ADMIN: PerfilUsuario = { uid: 'a', usuario: 'admin', nombre: 'Admin Demo', rol: 'admin' };
const STAFF: PerfilUsuario = { uid: 's', usuario: 'staff', nombre: 'Staff Demo', rol: 'staff' };
const ENC: PerfilUsuario = { uid: 'e', usuario: 'enc', nombre: 'Encargado Demo', rol: 'encargado' };
const crudo = { nombre: 'Anillo claude_prueba', codigo: 'MWCP01', categoria: 'Anillos', variantes: [{ id: 'v6', talla: '6', stock: 4 }], claude_prueba: true };
const producto = normalizarProducto('claude_prueba_anillo', crudo);
const u = { productoId: 'claude_prueba_anillo', varianteId: 'v6', lugares: { 'v1-ch1': 6 }, espacios: ['v1-ch1'] };
const espacio = { id: 'v1-ch1', nombre: 'Charola 1', tipo: 'charola' as const, fila: 0 };
const nada = () => {};
const ruta = 'Vitrina 1 › Charola 1';

describe('Existencia desde Vitrinas', () => {
  beforeEach(() => {
    F.datos.clear();
    F.datos.set('productos/claude_prueba_anillo', JSON.parse(JSON.stringify(crudo)));
  });

  it('el botón y la existencia solo los ve Admin', () => {
    const fila = (perfil: PerfilUsuario) => renderToStaticMarkup(<ArticuloEspacio u={u} espacio={espacio} producto={producto} perfil={perfil} onVer={nada} onMover={nada} onExistencia={nada} />);
    expect(fila(ADMIN)).toContain('>Existencia<');
    expect(fila(ADMIN)).toContain('Hay 6 ubicadas y solo 4 en existencia');
    for (const p of [STAFF, ENC]) {
      expect(fila(p)).not.toContain('>Existencia<');
      expect(fila(p)).not.toContain('existencia total');
    }
    expect(puedeAjustarEnVitrina(ENC)).toBe(false);
  });

  it('la ventana enseña la existencia, las ubicadas y el atajo para igualar', () => {
    const html = renderToStaticMarkup(<AjustarExistencia producto={producto} varianteId="v6" ubicadas={6} ruta={ruta} perfil={ADMIN} revision={null} onIrReporte={nada} onCerrar={nada} onListo={nada} />);
    expect(html).toContain('Anillo claude_prueba · 6');
    expect(html).toContain('Existencia en sistema: <strong>4</strong>');
    expect(html).toContain('Ubicadas en la tienda: <strong>6</strong>');
    expect(html).toContain('Igualar a las ubicadas (6)');
    expect(html).toContain('value="4"');
    expect(html).not.toContain('Hay una revisión abierta');
  });

  it('con una revisión abierta sale el aviso con "Ir al reporte" y "Ajustar aquí de todos modos"', () => {
    const rev = { id: 'claude-rev', estado: 'abierta', muebles: {} } as unknown as Revision;
    const html = renderToStaticMarkup(<AjustarExistencia producto={producto} varianteId="v6" ubicadas={6} ruta={ruta} perfil={ADMIN} revision={rev} onIrReporte={nada} onCerrar={nada} onListo={nada} />);
    expect(html).toContain('Hay una revisión abierta. Para no corregir dos veces, ajusta desde el reporte de la revisión (Diferencias).');
    expect(html).toContain('Ir al reporte');
    expect(html).toContain('Ajustar aquí de todos modos');
    expect(html).not.toContain('Guardar existencia');
  });

  it('fijar 10 crea un movimiento de ajuste con su motivo y la nota de Vitrinas', async () => {
    expect(await guardarAjusteVitrina({} as never, { productoId: 'claude_prueba_anillo', varianteId: 'v6', nueva: '10', motivo: 'Conteo físico', otro: '', ruta }, ADMIN, 'claude_prueba')).toBeNull();
    const prod = F.datos.get('productos/claude_prueba_anillo') as { variantes: { stock: number }[] };
    expect(prod.variantes[0].stock).toBe(10);
    const movs = [...F.datos.entries()].filter(([k]) => k.startsWith('brilloMovimientosStock/')).map(([, v]) => v as Record<string, unknown>);
    expect(movs).toHaveLength(1);
    expect(movs[0]).toMatchObject({ tipo: 'ajuste', cantidad: 6, antes: 4, despues: 10, motivo: 'Conteo físico', nota: `Desde Vitrinas · ${ruta}`, por: 'Admin Demo' });
    expect([...F.datos.keys()].some(k => k.startsWith('auditoria/'))).toBe(true);
    // "Otro" lleva el texto escrito antes de la nota.
    expect(cambioDeVitrina({ productoId: 'x', varianteId: 'y', nueva: '0', motivo: 'Otro', otro: 'Se perdió en el envío', ruta }).nota).toBe(`Se perdió en el envío · Desde Vitrinas · ${ruta}`);
  });

  it('sin motivo (u Otro sin texto, o un número inválido) no guarda; Staff tampoco', async () => {
    const base = { productoId: 'claude_prueba_anillo', varianteId: 'v6', nueva: '10', otro: '', ruta };
    expect(await guardarAjusteVitrina({} as never, { ...base, motivo: '' }, ADMIN, 'claude_prueba')).toBe('Elige el motivo del ajuste.');
    expect(await guardarAjusteVitrina({} as never, { ...base, motivo: 'Otro' }, ADMIN, 'claude_prueba')).toBe('Escribe el motivo del ajuste.');
    for (const nueva of ['', '-1', '2.5', '10000', 'diez']) expect(problemaAjusteVitrina({ nueva, motivo: 'Conteo físico', otro: '' })).toMatch(/número entero de 0 a 9,999/);
    expect(problemaAjusteVitrina({ nueva: '0', motivo: 'Pieza dañada', otro: '' })).toBeNull();
    expect(await guardarAjusteVitrina({} as never, { ...base, motivo: 'Conteo físico' }, STAFF, 'claude_prueba')).toMatch(/Solo Administración/);
    expect((F.datos.get('productos/claude_prueba_anillo') as { variantes: { stock: number }[] }).variantes[0].stock).toBe(4);
    expect([...F.datos.keys()].some(k => k.startsWith('brilloMovimientosStock/'))).toBe(false);
  });
});
