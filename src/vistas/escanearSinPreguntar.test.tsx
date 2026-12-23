// Escanear con Enter dentro de una ventana ya no pregunta "¿Guardar?".
// Solo cálculos y HTML: nada sale a Firebase.
import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';

vi.mock('../piloto', () => ({ PILOTO: false }));
vi.mock('../firebase', () => ({ db: {}, auth: {}, storage: {} }));

import { preguntaAlGuardar } from './Modal';
import { CampoPieza } from './CajaExtras';

/** Un elemento de mentira: "closest" encuentra lo que tenga alguno de sus atributos o clases. */
const elemento = (marcas: string[]) => ({
  closest: (selector: string) => (selector.split(',').map(s => s.trim()).some(s => marcas.includes(s)) ? {} : null)
});

describe('"¿Guardar?" en las ventanas', () => {
  it('sí pregunta al guardar un formulario normal', () => {
    expect(preguntaAlGuardar(elemento([]))).toBe(true);
  });

  it('no pregunta al escanear (formulario de escaneo o entrada del lector)', () => {
    expect(preguntaAlGuardar(elemento(['[data-escaneo]']))).toBe(false);
    expect(preguntaAlGuardar(elemento(['.entrada-lector']))).toBe(false);
  });

  it('sigue sin preguntar donde ya no preguntaba', () => {
    expect(preguntaAlGuardar(elemento(['[data-sin-confirmar-guardar]']))).toBe(false);
    expect(preguntaAlGuardar(elemento([]), true)).toBe(false);
  });

  it('el campo de pieza (cambio físico, garantía, entrada de mercancía…) está marcado como escaneo', () => {
    const html = renderToStaticMarkup(<CampoPieza etiqueta="Escanea la pieza" productos={[]} onPieza={() => {}} />);
    expect(html).toMatch(/<form[^>]*class="campo-pieza"[^>]*data-escaneo/);
  });
});
