// Editar distribución solo Admin; quitar con piezas pide destino o QUITAR; respaldo para deshacer. Datos "claude_prueba".
import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';

vi.mock('../datos/firestore', async () => ({ ...(await import('../pagina/firestoreFalsa')), onSnapshot: () => () => {} }));
vi.mock('../firebase', () => ({ app: {}, db: {}, auth: {} }));
vi.mock('../piloto', () => ({ PILOTO: false }));
vi.mock('../pagina/useCatalogo', () => ({ useCatalogo: () => ({ estado: 'listo', productos: [] }) }));
vi.mock('./acciones', async orig => {
  const real = await orig() as Record<string, unknown>;
  const { planoInicial } = await import('./modelo');
  return { ...real, usePlano: () => ({ ...planoInicial(), conteo: { 'v1-ch1': 3 } }), useRespaldosVaciado: () => [], useUbicadasDeMas: () => [] };
});

const { Vitrinas } = await import('../vistas/Vitrinas');
const { armarRespaldoVaciado, espaciosFaltantes, planDeshacer, problemaQuitar } = await import('./respaldoVaciado');
const { planoInicial } = await import('./modelo');
const { vaciarEspacios } = await import('./acciones');
import type { PerfilUsuario } from '../sesion/perfil';

const ADMIN: PerfilUsuario = { uid: 'a', usuario: 'admin', nombre: 'Admin Demo', rol: 'admin' };
const STAFF: PerfilUsuario = { uid: 's', usuario: 'staff', nombre: 'Staff Demo', rol: 'staff' };
const ENC: PerfilUsuario = { uid: 'e', usuario: 'enc', nombre: 'Encargado Demo', rol: 'encargado' };

describe('Editar distribución y quitar', () => {
  it('solo Admin ve la casilla "Editar distribución"', () => {
    expect(renderToStaticMarkup(<Vitrinas perfil={ADMIN} />)).toContain('Editar distribución');
    expect(renderToStaticMarkup(<Vitrinas perfil={STAFF} />)).not.toContain('Editar distribución');
    expect(renderToStaticMarkup(<Vitrinas perfil={ENC} />)).not.toContain('Editar distribución');
  });

  it('quitar con piezas: destino obligatorio; "sin ubicar" solo escribiendo QUITAR', () => {
    expect(problemaQuitar(0, '', '')).toBeNull();
    expect(problemaQuitar(5, 'v2-ch1', '')).toBeNull();
    expect(problemaQuitar(5, '', '')).toBe('Elige a dónde pasan las 5 piezas, o escribe QUITAR para dejarlas sin ubicar.');
    expect(problemaQuitar(5, '', 'quita')).not.toBeNull();
    expect(problemaQuitar(5, '', 'QUITAR')).toBeNull();
  });

  it('Staff no puede vaciar espacios (ni desde la consola)', async () => {
    expect(await vaciarEspacios({} as never, ['v1-ch1'], null, STAFF, 'claude_prueba')).toBe('Solo Administración quita muebles o espacios.');
  });

  it('respaldo: solo esos espacios, quién/cuándo/a dónde; deshacer pide otro lugar si el espacio ya no existe', () => {
    const p = planoInicial();
    const r = armarRespaldoVaciado(p, ['v1-ch1', 'v1-ch2'], [
      { productoId: 'claude_prueba_a', varianteId: 'u', lugares: { 'v1-ch1': 3, 'v5-ch1': 1 } },
      { productoId: 'claude_prueba_b', varianteId: 'u', lugares: { 'v9-ch1': 2 } }
    ], null, { nombre: 'Admin Demo', uid: 'a' }, '2026-12-28T10:00:00Z', 'antes de quitar vitrina 1');
    expect(r).toMatchObject({ por: 'Admin Demo', muebleId: 'v1', destino: null, destinoRuta: 'sin ubicar', total: 3, piezas: [{ productoId: 'claude_prueba_a', varianteId: 'u', lugares: { 'v1-ch1': 3 } }] });
    expect(r.espacios.map(e => e.ruta)).toEqual(['Vitrina 1 › Charola 1', 'Vitrina 1 › Charola 2']);
    expect(planDeshacer(p, r, {})).toEqual({ destinoDe: { 'v1-ch1': 'v1-ch1', 'v1-ch2': 'v1-ch2' } });
    const sinV1 = { ...p, muebles: p.muebles.filter(m => m.id !== 'v1') };
    expect(espaciosFaltantes(sinV1, r).map(e => e.id)).toEqual(['v1-ch1', 'v1-ch2']);
    expect(planDeshacer(sinV1, r, { 'v1-ch1': 'v2-ch1' })).toMatch(/Charola 2 ya no existe/);
    expect(planDeshacer(sinV1, r, { 'v1-ch1': 'v2-ch1', 'v1-ch2': 'v2-ch1' })).toEqual({ destinoDe: { 'v1-ch1': 'v2-ch1', 'v1-ch2': 'v2-ch1' } });
  });
});
