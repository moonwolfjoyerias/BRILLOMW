// "Otra talla o medida" también en productos de una sola variante. Datos "claude_prueba".
import { describe, expect, it } from 'vitest';
import { destinoTalla, esTallaNueva } from '../pagina/tallaNueva';
import { agregarALista, elegirVarianteRenglon } from './listaEscaneo';

const unica = { codigo: 'MWCP001', variantes: [{ id: 'u', talla: '', stock: 2 }] };
const conTallas = { codigo: 'MWCP002', variantes: [{ id: 'v6', talla: '6', stock: 1 }, { id: 'v7', talla: '7', stock: 3 }] };

describe('Otra talla o medida', () => {
  it('producto de una sola variante: por omisión la Única; con "8" queda como talla por revisar', () => {
    const { lista, clave } = agregarALista([], { productoId: 'claude_prueba_unica', varianteId: 'u', nombre: 'Anillo Única claude_prueba' });
    expect(lista[0]).toMatchObject({ varianteId: 'u', cantidad: 1 });
    const d = destinoTalla(unica as never, '8')!;
    expect(d).toMatchObject({ nueva: true, talla: '8' });
    const otra = elegirVarianteRenglon(lista, clave, d.varianteId, d.talla);
    expect(otra[0]).toMatchObject({ talla: '8', cantidad: 1 });
    expect(esTallaNueva(otra[0].varianteId)).toBe(true);
  });

  it('producto con varias variantes: igual que hoy (talla existente → su variante; otra → por revisar)', () => {
    expect(destinoTalla(conTallas as never, '7')).toMatchObject({ varianteId: 'v7', nueva: false });
    const d = destinoTalla(conTallas as never, '9')!;
    expect(d.nueva).toBe(true);
    expect(esTallaNueva(d.varianteId)).toBe(true);
  });
});
