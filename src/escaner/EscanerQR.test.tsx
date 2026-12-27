import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { BotonCamara } from './EscanerQR';

describe('BotonCamara', () => {
  it('muestra "Escanear seguido" solo cuando se activa ese modo', () => {
    const onCodigo = () => {};
    const seguido = { resolver: () => ({ ok: true as const, nombre: 'Pieza demo' }), onConfirmar: () => {} };
    const seguidoHtml = renderToStaticMarkup(<BotonCamara onCodigo={onCodigo} seguido={seguido} />);
    const normalHtml = renderToStaticMarkup(<BotonCamara onCodigo={onCodigo} />);

    expect(seguidoHtml).toContain('Escanear seguido');
    expect(seguidoHtml).toContain('aria-label="Escanear seguido"');
    expect(normalHtml).toContain('aria-label="Escanear con la cámara"');
    expect(normalHtml).not.toContain('Escanear seguido');
  });
});

import type { ModoSeguido, ResultadoSeguido } from './EscanerQR';

describe('Escanear seguido: otra talla', () => {
  it('onConfirmar recibe la talla escrita (también para productos de una sola variante)', () => {
    const llamadas: unknown[][] = [];
    const r: ResultadoSeguido = { ok: true, nombre: 'Anillo Única claude_prueba', detalle: 'Única', otraTalla: true };
    const m: ModoSeguido = { resolver: () => r, onConfirmar: (...a) => { llamadas.push(a); } };
    m.onConfirmar('MWCP001', undefined, '8');
    expect(llamadas).toEqual([['MWCP001', undefined, '8']]);
  });
});
