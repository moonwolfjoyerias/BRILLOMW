// @vitest-environment jsdom
// Catálogo: círculos de páginas que se deslizan, "Ir a página" y recordar la
// página en la sesión. Datos inventados.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { renderToStaticMarkup } from 'react-dom/server';
import { useRef } from 'react';
import { ajustarPagina, Paginas, PaginasDeslizables, usePaginas } from './Paginas';

const productos = Array.from({ length: 200 }, (_, i) => `Pieza Demo ${i + 1}`); // 9 páginas de 24
const scroll = vi.fn();

function Catalogo({ firma = '' }: { firma?: string }) {
  const inicio = useRef<HTMLDivElement>(null);
  const p = usePaginas(productos, firma, undefined, { memoria: 'claude.prueba.pagina' });
  return (
    <>
      <div ref={inicio} data-testid="inicio" />
      <span data-testid="pagina">{p.pagina}</span>
      <PaginasDeslizables p={p} inicio={inicio} />
    </>
  );
}
const pagina = () => screen.getByTestId('pagina').textContent;
const ir = (texto: string) => {
  const campo = screen.getByLabelText('Ir a página');
  act(() => { fireEvent.change(campo, { target: { value: texto } }); });
  act(() => { fireEvent.submit(campo.closest('form')!); }); // Enter en el campo
};

beforeEach(() => { sessionStorage.clear(); scroll.mockClear(); Element.prototype.scrollIntoView = scroll; });
afterEach(() => cleanup());

describe('páginas del Catálogo', () => {
  it('muestra todos los números como círculos y la actual con aria-current', () => {
    render(<Catalogo />);
    const circulos = screen.getAllByRole('button', { name: /^Página \d+$/ });
    expect(circulos.map(b => b.textContent)).toEqual(['1', '2', '3', '4', '5', '6', '7', '8', '9']);
    expect(screen.getByRole('button', { name: 'Página 1' }).getAttribute('aria-current')).toBe('page');
    expect(screen.getByRole('button', { name: 'Página 2' }).getAttribute('aria-current')).toBeNull();
  });
  it('escribir 7 + Enter va a la 7 y lleva al principio de la lista', () => {
    render(<Catalogo />);
    ir('7');
    expect(pagina()).toBe('7');
    expect(screen.getByRole('button', { name: 'Página 7' }).getAttribute('aria-current')).toBe('page');
    expect(scroll).toHaveBeenCalledWith({ behavior: 'auto', block: 'start' });
    expect(scroll.mock.instances[0]).toBe(screen.getByTestId('inicio'));
  });
  it('999 va a la última; 0 a la primera', () => {
    render(<Catalogo />);
    ir('999');
    expect(pagina()).toBe('9');
    ir('0');
    expect(pagina()).toBe('1');
    expect(ajustarPagina(-4, 9)).toBe(1);
  });
  it('tocar un círculo cambia de página; Siguiente también lleva al principio', () => {
    render(<Catalogo />);
    act(() => { fireEvent.click(screen.getByRole('button', { name: 'Página 3' })); });
    expect(pagina()).toBe('3');
    act(() => { fireEvent.click(screen.getByRole('button', { name: 'Siguiente' })); });
    expect(pagina()).toBe('4');
    expect(scroll).toHaveBeenCalledTimes(2);
  });
});

describe('recordar la página', () => {
  it('con la misma firma regresa a la página; con otra firma va a la 1', () => {
    const { result, unmount } = renderHook(() => usePaginas(productos, 'anillos', undefined, { memoria: 'claude.prueba.memoria' }));
    act(() => result.current.setPagina(5));
    unmount(); // se fue a otra pantalla
    const misma = renderHook(() => usePaginas(productos, 'anillos', undefined, { memoria: 'claude.prueba.memoria' }));
    expect(misma.result.current.pagina).toBe(5);
    misma.unmount();
    const otra = renderHook(() => usePaginas(productos, 'aretes', undefined, { memoria: 'claude.prueba.memoria' }));
    expect(otra.result.current.pagina).toBe(1);
  });
  it('sin memoria (Productos, Stock, Avisar) siempre empieza en la 1, y cambiar filtros regresa a la 1', () => {
    const a = renderHook(() => usePaginas(productos, 'x'));
    act(() => a.result.current.setPagina(4));
    a.unmount();
    expect(renderHook(() => usePaginas(productos, 'x')).result.current.pagina).toBe(1);
    const { result, rerender } = renderHook(({ f }) => usePaginas(productos, f, undefined, { memoria: 'claude.prueba.m2' }), { initialProps: { f: 'a' } });
    act(() => result.current.setPagina(6));
    rerender({ f: 'a|vip' });
    expect(result.current.pagina).toBe(1);
  });
  it('los demás usos de Paginas no cambian (1 … 4 5 6 … 9)', () => {
    const html = renderToStaticMarkup(<Paginas p={{ pagina: 5, total: 9, setPagina: () => {}, cuantos: 200, porPagina: 24 }} />);
    expect(html).toContain('…');
    expect(html).not.toContain('tira-paginas');
    expect((html.match(/btn mini/g) ?? []).length).toBe(7); // Anterior, 1, 4, 5, 6, 9, Siguiente
  });
});
