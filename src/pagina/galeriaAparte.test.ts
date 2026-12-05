import { describe, expect, it, vi } from 'vitest';

// Firestore falsa: solo las fotos aparte que existen.
const guardadas = new Map<string, { src: string }>();
vi.mock('../datos/firestore', () => ({
  doc: (_db: unknown, col: string, id: string) => ({ path: `${col}/${id}` }),
  getDoc: async (r: { path: string }) => ({ exists: () => guardadas.has(r.path), data: () => guardadas.get(r.path) }),
  writeBatch: () => ({ set: (r: { path: string }, d: { src: string }) => guardadas.set(r.path, d), commit: async () => undefined })
}));

const { escribirFotosAparte, escribirIndiceGaleria, galeriaDeDocumento, galeriaGrande, repartirGaleria } = await import('./galeriaAparte');

const foto = (i: number, kb = 100) => ({ id: `f${i}`, src: 'x'.repeat(kb * 1000) });

describe('galerías sin límite de fotos', () => {
  it('si cabe en un documento se guarda como siempre', () => {
    const g = [foto(1), foto(2)];
    expect(galeriaGrande(g)).toBe(false);
    expect(repartirGaleria(g)).toEqual({ indice: { galeria: g }, aparte: [] });
  });

  it('si no cabe: índice con la primera foto y el orden, y una foto por documento', async () => {
    const g = Array.from({ length: 20 }, (_, i) => foto(i));
    const r = repartirGaleria(g);
    expect(r.indice).toEqual({ galeria: [g[0]], aparte: true, fotos: g.map(f => f.id) });
    expect(r.aparte).toHaveLength(19);
    await escribirFotosAparte({} as never, 'P1', r.aparte);
    expect(guardadas.size).toBe(19);
    // Se lee completa y en orden.
    const leida = await galeriaDeDocumento({} as never, 'P1', r.indice);
    expect(leida.map(f => f.id)).toEqual(g.map(f => f.id));
  });

  it('el índice borra las fotos aparte que se quitaron', () => {
    const ops: string[] = [];
    const w = { set: (r: { path: string }) => ops.push(`set ${r.path}`), delete: (r: { path: string }) => ops.push(`del ${r.path}`) };
    escribirIndiceGaleria(w as never, {} as never, 'P1', { galeria: [] }, 'mini', ['a', 'b', 'c'], ['a', 'c']);
    expect(ops).toEqual(['set productosFotos/P1', 'set productosMiniaturas/P1', 'del productosFotosGaleria/P1__b']);
  });

  it('documento viejo (todo junto) se lee igual que antes', async () => {
    expect(await galeriaDeDocumento({} as never, 'P2', { galeria: [{ id: 'a', src: 's' }, { id: 'b', src: '' }] })).toEqual([{ id: 'a', src: 's' }]);
  });
});
