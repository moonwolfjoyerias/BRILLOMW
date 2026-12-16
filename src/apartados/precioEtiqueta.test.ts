// Al equipo se le muestra el precio etiqueta de cada pieza; lo que se cobra no cambia.
import { describe, expect, it } from 'vitest';
import { precioEtiquetaPieza } from './precioEtiqueta';

describe('precio etiqueta de una pieza (solo para mostrar)', () => {
  it('usa el de la pieza si lo trae (pedidos del carrito)', () => {
    expect(precioEtiquetaPieza({ total: 364, precioEtiqueta: 520 }, { precioEtiqueta: 999 })).toBe(520);
  });
  it('si no lo trae (apartados), el del catálogo', () => {
    expect(precioEtiquetaPieza({ total: 364 }, { precioEtiqueta: 520 })).toBe(520);
    expect(precioEtiquetaPieza({ total: 364, precioEtiqueta: 0 }, { precioEtiqueta: 520 })).toBe(520);
  });
  it('sin producto en el catálogo, el que se cobra', () => {
    expect(precioEtiquetaPieza({ total: 364 }, null)).toBe(364);
    expect(precioEtiquetaPieza({ total: 364 }, { precioEtiqueta: 0 })).toBe(364);
  });
});
