// Rifa del mes en pestañas. Datos inventados "claude_prueba"; sin Firebase.
import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { mesAnterior, mesKeyDe, normalizarConfig } from '../rifa/modelo';

const mesActual = mesKeyDe();
const mesPasado = mesAnterior(mesActual);
const sincronizar = vi.fn(async () => null);

vi.mock('../firebase', () => ({ app: {}, db: {}, auth: {} }));
vi.mock('../piloto', () => ({ PILOTO: false }));
vi.mock('../rifa/acciones', () => ({
  useRifa: () => ({
    actual: normalizarConfig(mesActual, undefined), anterior: normalizarConfig(mesPasado, undefined), solicitudes: [], votos: [],
    boletos: [{ folio: 1, personaId: 'claude_prueba_ana', personaNombre: 'Ana Demo', mesKey: mesPasado, asignadoEn: '2026-12-01T00:00:00.000Z' }]
  }),
  sincronizarFolios: (...a: unknown[]) => sincronizar(...(a as [])),
  confirmarGanadora: vi.fn(), eliminarOpcion: vi.fn(), fijarModo: vi.fn(), guardarOpcion: vi.fn(), guardarPremio: vi.fn()
}));
vi.mock('../personas/acciones', () => ({
  usePersonasAdmin: () => ({ estado: 'listo', personas: [{ id: 'claude_prueba_ana', nombre: 'Ana', apellidos: 'Demo', usuario: 'MW0100', estado: 'activa' }], financiero: new Map() })
}));
vi.mock('../arbol/fuente', () => ({
  useArbol: () => ({ estado: 'listo', miembros: [{ id: 'm1', fullName: 'Ana Demo', leaderId: null, portalPersonaId: 'claude_prueba_ana', pointsHistory: { [mesActual]: { p1: 5400, p2: 0 }, [mesPasado]: { p1: 3000, p2: 0 } } }] })
}));

const { Rifa, recordarPestanaRifa } = await import('./Rifa');
const admin = { uid: 'a', usuario: 'admin', nombre: 'Admin Demo', rol: 'admin' } as never;
const ver = () => renderToStaticMarkup(<Rifa perfil={admin} embebido />);

describe('Rifa del mes en pestañas', () => {
  it('abre en "Este mes" y cada pestaña muestra solo su sección', () => {
    const mes = ver();
    expect(mes).toContain('role="tablist"');
    expect(mes).toMatch(/aria-selected="true"[^>]*>Este mes</);
    expect(mes).toContain('Modo de la rifa');
    expect(mes).not.toContain('van hasta hoy');
    expect(mes).not.toContain('Sorteo oficial');

    recordarPestanaRifa('actual');
    const actual = ver();
    expect(actual).toContain('van hasta hoy');
    expect(actual).toContain('Ana Demo');
    expect(actual).not.toContain('Modo de la rifa');
    expect(actual).not.toContain('Sorteo oficial');

    recordarPestanaRifa('pasado');
    const pasado = ver(); // se recuerda al volver (sin recargar la página)
    expect(pasado).toContain('Sorteo oficial');
    expect(pasado).toContain('Imprimir boletos (1)');
    expect(pasado).not.toContain('van hasta hoy');
    recordarPestanaRifa('mes');
  });

  it('la sincronización de folios no depende de la pestaña: está antes de las pestañas y solo para el mes pasado', async () => {
    const { readFileSync } = await import('node:fs');
    const fuente = readFileSync(new URL('./Rifa.tsx', import.meta.url), 'utf8');
    const efecto = fuente.indexOf('void sincronizarFolios(db, mesPasado');
    expect(efecto).toBeGreaterThan(0);
    expect(efecto).toBeLessThan(fuente.indexOf('role="tablist"'));
    expect(fuente.slice(fuente.lastIndexOf('useEffect(', efecto), efecto)).not.toContain('pestana');
  });
});
