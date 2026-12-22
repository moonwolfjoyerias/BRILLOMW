import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as F from '../pagina/firestoreFalsa';

vi.mock('../datos/firestore', async () => ({ ...(await import('../pagina/firestoreFalsa')), sistema: await import('../pagina/firestoreFalsa') }));
vi.mock('../piloto', () => ({ PILOTO: false }));
const { guardarHuellas, leerHuellas, entradaHuella, actualizarMetaHuella, quitarHuella } = await import('./huellasCatalogo');

beforeEach(() => F.reiniciar());

describe('huellas en Firestore', () => {
  it('guarda en lotes sin borrar las que ya estaban en la misma parte', async () => {
    const ps = Array.from({ length: 24 }, (_, i) => ({ id: `prod-${i}`, categoria: 'Anillos', colorOro: 'Amarillo', material: 'oro_laminado' }));
    await guardarHuellas({} as never, ps.slice(0, 10).map(p => entradaHuella(p, 'f1', 'AAAA')));
    await guardarHuellas({} as never, ps.slice(10).map(p => entradaHuella(p, 'f1', 'AAAA')));
    const todas = await leerHuellas({} as never);
    expect(todas.size).toBe(24);
    expect(todas.get('prod-3')).toMatchObject({ material: 'oro-laminado', categoria: 'Anillos', fotoId: 'f1' });
    // Nunca se guarda la foto: solo la huella y los datos de la pieza.
    expect(Object.keys(todas.get('prod-3')!).sort()).toEqual(['categoria', 'colorOro', 'colores', 'en', 'fotoId', 'huella', 'material', 'productoId', 'subcategoria', 'version']);
  });

  it('al editar la pieza se ponen al día tipo, color y material; al quitar fotos se borra', async () => {
    await guardarHuellas({} as never, [entradaHuella({ id: 'p1', categoria: 'Anillos', colorOro: 'Amarillo', material: 'oro-laminado' }, 'f1', 'BBBB')]);
    expect(await actualizarMetaHuella({} as never, { id: 'p1', categoria: 'Dijes', subcategoria: 'cruces', colorOro: 'Rosa', material: 'acero-inoxidable' })).toBe(true);
    expect((await leerHuellas({} as never)).get('p1')).toMatchObject({ categoria: 'Dijes', subcategoria: 'cruces', colorOro: 'Rosa', material: 'acero-inoxidable', huella: 'BBBB' });
    expect(await actualizarMetaHuella({} as never, { id: 'p2', categoria: 'Dijes' })).toBe(false); // sin huella: no crea nada
    await quitarHuella({} as never, 'p1');
    expect((await leerHuellas({} as never)).size).toBe(0);
  });
});
