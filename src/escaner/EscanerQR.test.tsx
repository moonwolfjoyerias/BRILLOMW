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
