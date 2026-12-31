// @vitest-environment jsdom
// Catálogo: "Sigue deslizando" pasa a la página siguiente al seguir
// deslizando con el aviso a la vista. Datos inventados.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { useRef } from 'react';
import { PAUSA_MS, SeguirDeslizando, usePaginas } from './Paginas';

const visibles: ((e: { isIntersecting: boolean }[]) => void)[] = [];
class IOFalso {
  constructor(cb: (e: { isIntersecting: boolean }[]) => void) { visibles.push(cb); }
  observe() {}
  disconnect() {}
}
const productos = Array.from({ length: 60 }, (_, i) => `Pieza Demo ${i + 1}`); // 3 páginas de 24
const scroll = vi.fn();

function Catalogo({ firma = '' }: { firma?: string }) {
  const inicio = useRef<HTMLDivElement>(null);
  const p = usePaginas(productos, firma);
  return (
    <>
      <div ref={inicio} data-testid="inicio" />
      <span data-testid="pagina">{p.pagina}</span>
      <SeguirDeslizando p={p} inicio={inicio} />
      <button onClick={() => p.setPagina(p.total)}>ir al final</button>
    </>
  );
}
const aLaVista = () => act(() => visibles.forEach(cb => cb([{ isIntersecting: true }])));
const rueda = (dy: number, veces = 1) => { for (let i = 0; i < veces; i++) act(() => { fireEvent.wheel(window, { deltaY: dy }); vi.advanceTimersByTime(16); }); };
const pagina = () => screen.getByTestId('pagina').textContent;

beforeEach(() => {
  vi.useFakeTimers();
  visibles.length = 0;
  scroll.mockClear();
  (globalThis as { IntersectionObserver?: unknown }).IntersectionObserver = IOFalso;
  Element.prototype.scrollIntoView = scroll;
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe('Sigue deslizando', () => {
  it('con el aviso a la vista, deslizar lo suficiente pasa a la página 2 y lleva al principio de la lista', () => {
    render(<Catalogo />);
    expect(screen.getByText('Sigue deslizando para ver la página 2 de 3')).toBeTruthy();
    aLaVista();
    rueda(60, 5); // 300 px
    expect(pagina()).toBe('2');
    expect(scroll).toHaveBeenCalledTimes(1);
    expect(scroll).toHaveBeenCalledWith({ behavior: 'auto', block: 'start' });
    expect(scroll.mock.instances[0]).toBe(screen.getByTestId('inicio'));
  });

  it('en tablet: el dedo que sube también cuenta', () => {
    render(<Catalogo />);
    aLaVista();
    act(() => { fireEvent.touchStart(window, { touches: [{ clientY: 600 }] }); });
    for (const y of [520, 440, 360, 300]) act(() => { fireEvent.touchMove(window, { touches: [{ clientY: y }] }); vi.advanceTimersByTime(16); });
    expect(pagina()).toBe('2');
  });

  it('poquito no cambia, y si deja de deslizar la barrita se vacía', () => {
    const { container } = render(<Catalogo />);
    aLaVista();
    rueda(40, 2);
    expect(pagina()).toBe('1');
    const barra = container.querySelector('.seguir-barra > span') as HTMLElement;
    expect(barra.style.transform).not.toBe('scaleX(0)');
    act(() => { vi.advanceTimersByTime(400); });
    expect(barra.style.transform).toBe('scaleX(0)');
    rueda(40, 2);
    expect(pagina()).toBe('1');
  });

  it('sin el aviso a la vista no hace nada; hacia arriba tampoco', () => {
    render(<Catalogo />);
    rueda(100, 5);
    expect(pagina()).toBe('1');
    aLaVista();
    rueda(-100, 5);
    expect(pagina()).toBe('1');
  });

  it('en la última página: "Ya viste todo el catálogo" y no cambia', () => {
    render(<Catalogo />);
    act(() => { fireEvent.click(screen.getByText('ir al final')); });
    expect(screen.getByText('Ya viste todo el catálogo')).toBeTruthy();
    aLaVista();
    rueda(100, 6);
    expect(pagina()).toBe('3');
    expect(scroll).not.toHaveBeenCalled();
  });

  it('no se brinca dos páginas seguidas', () => {
    render(<Catalogo />);
    aLaVista();
    rueda(100, 3);
    expect(pagina()).toBe('2');
    // Justo después, el deslizamiento no mueve la lista (se queda al principio de la página nueva).
    let movio = true;
    act(() => { movio = fireEvent.wheel(window, { deltaY: 100, cancelable: true }); });
    expect(movio).toBe(false);
    aLaVista();
    rueda(100, 6); // sigue deslizando justo después: se ignora
    expect(pagina()).toBe('2');
    act(() => { vi.advanceTimersByTime(PAUSA_MS); });
    rueda(100, 3);
    expect(pagina()).toBe('3');
  });

  it('los filtros y la búsqueda siguen regresando a la página 1', () => {
    const { result, rerender } = renderHook(({ firma }) => usePaginas(productos, firma), { initialProps: { firma: 'a' } });
    act(() => result.current.setPagina(3));
    expect(result.current.pagina).toBe(3);
    rerender({ firma: 'a|anillos' });
    expect(result.current.pagina).toBe(1);
  });
});
