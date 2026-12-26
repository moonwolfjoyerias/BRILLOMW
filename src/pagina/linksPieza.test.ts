// "Link para apartar": token aleatorio y URL. Datos inventados "claude_prueba".
import { describe, expect, it } from 'vitest';
import { tokenAleatorio, urlLinkPieza } from './linksPieza';

describe('link para apartar', () => {
  it('token de 22 caracteres, solo letras y números, distinto cada vez', () => {
    const a = tokenAleatorio(), b = tokenAleatorio();
    expect(a).toMatch(/^[A-Za-z0-9]{22}$/);
    expect(a).not.toBe(b);
    expect(tokenAleatorio(16)).toHaveLength(16);
  });
  it('URL /apartar?l=<token>', () => {
    expect(urlLinkPieza('claudePruebaTok3nLink01')).toBe('https://mwjoyeriayaccesorios.com/apartar?l=claudePruebaTok3nLink01');
  });
});
