// Un borrado con la cuenta compartida guarda su registro en la bitácora.
// Si el registro falla, el borrado se queda hecho, pero se avisa a quien lo
// hizo y queda un console.warn.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';

const llamadas: string[] = [];
let fallaBitacora = false;
vi.mock('firebase/firestore', async (original) => ({
  ...(await original<typeof import('firebase/firestore')>()),
  doc: (_db: unknown, ...partes: string[]) => ({ path: partes.join('/'), id: partes[partes.length - 1], firestore: {} }),
  deleteDoc: async (r: { path: string }) => { llamadas.push(`borrar ${r.path}`); },
  setDoc: async (r: { path: string }) => { if (fallaBitacora) throw new Error('sin red'); llamadas.push(`bitácora ${r.path.split('/')[0]}`); }
}));
vi.mock('../piloto', () => ({ PILOTO: false }));
vi.mock('./identidad', async (original) => ({
  ...(await original<typeof import('./identidad')>()),
  quienEscribe: async () => ({ usuario: 'karla', nombre: 'Karla Demo' }),
  sesionCompartida: () => ({ usuario: 'caja', nombre: 'Caja' })
}));

const { deleteDoc } = await import('./firestore');
const { escucharAvisoBitacora, TEXTO_SIN_BITACORA } = await import('./avisoBitacora');
const { AvisoBitacora } = await import('../vistas/AvisoBitacora');

afterEach(() => { llamadas.length = 0; fallaBitacora = false; vi.restoreAllMocks(); });

describe('borrado y bitácora', () => {
  it('si la bitácora se guarda, no hay aviso', async () => {
    const avisos: string[] = [];
    const quitar = escucharAvisoBitacora(t => avisos.push(t));
    await deleteDoc({ path: 'productos/p1', firestore: {} } as never);
    quitar();
    expect(llamadas).toEqual(['borrar productos/p1', 'bitácora auditoria']);
    expect(avisos).toEqual([]);
  });
  it('si la bitácora falla: el borrado queda, se avisa y se deja console.warn', async () => {
    fallaBitacora = true;
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const avisos: string[] = [];
    const quitar = escucharAvisoBitacora(t => avisos.push(t));
    await expect(deleteDoc({ path: 'productos/p1', firestore: {} } as never)).resolves.toBeUndefined();
    quitar();
    expect(llamadas).toEqual(['borrar productos/p1']);
    expect(avisos).toEqual([TEXTO_SIN_BITACORA]);
    expect(TEXTO_SIN_BITACORA).toBe('Se borró, pero no se pudo guardar en la bitácora.');
    expect(warn).toHaveBeenCalled();
  });
  it('sin aviso pendiente, el componente no pinta nada', () => {
    expect(renderToStaticMarkup(<AvisoBitacora />)).toBe('');
  });
});
