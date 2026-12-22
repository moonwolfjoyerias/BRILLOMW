// Guardar la publicación contra la Firestore falsa (nunca la real).
import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as F from '../pagina/firestoreFalsa';

vi.mock('../datos/firestore', async () => ({ ...(await import('../pagina/firestoreFalsa')), onSnapshot: () => () => {} }));
vi.mock('../firebase', () => ({ app: {}, db: {}, auth: {} }));
const { guardarPublicacion, leerPublicacionesRecientes } = await import('./acciones');
import type { PerfilUsuario } from '../sesion/perfil';

const staff = { uid: 'u1', nombre: 'Staff Demo', rol: 'staff' } as PerfilUsuario;
beforeEach(() => F.reiniciar());

describe('publicacionesGrupo', () => {
  it('guarda la publicación y la bitácora; se lee como reciente', async () => {
    const ahora = new Date('2026-12-22T18:00:00Z');
    expect(await guardarPublicacion({} as never, staff, 'Equipo', ['p1', 'p2', 'p1'], ahora)).toBeNull();
    const pubs = [...F.datos.entries()].filter(([k]) => k.startsWith('publicacionesGrupo/'));
    expect(pubs).toHaveLength(1);
    expect(pubs[0][1]).toMatchObject({ fecha: ahora.toISOString(), por: 'Staff Demo', piezas: ['p1', 'p2'] });
    const bit = [...F.datos.values()].filter(v => (v as { accion?: string }).accion === 'publicacion_del_dia');
    expect(bit).toHaveLength(1);
    expect(String((bit[0] as { descripcion: string }).descripcion)).toContain('Publicación del día: 2 piezas');
    expect((await leerPublicacionesRecientes({} as never, ahora)).map(p => p.piezas)).toEqual([['p1', 'p2']]);
  });
  it('sin piezas mandadas no guarda nada', async () => {
    expect(await guardarPublicacion({} as never, staff, 'Equipo', [])).toBeNull();
    expect(F.datos.size).toBe(0);
  });
});
