// Páginas de 24 (como el catálogo de la página): solo se pintan (y se
// descargan las fotos de) los productos de la página que toca. Al cambiar
// los filtros (la "firma") se regresa a la página 1.
import { useEffect, useRef, useState, type RefObject } from 'react';

export const POR_PAGINA = 24;

export function usePaginas<T>(lista: T[], firma: string, porPagina = POR_PAGINA) {
  const [pagina, setPagina] = useState(1);
  useEffect(() => setPagina(1), [firma]);
  const total = Math.max(1, Math.ceil(lista.length / porPagina));
  const actual = Math.min(pagina, total);
  return { visibles: lista.slice((actual - 1) * porPagina, actual * porPagina), pagina: actual, total, setPagina, cuantos: lista.length, porPagina };
}

export function Paginas({ p }: { p: { pagina: number; total: number; setPagina: (n: number) => void; cuantos: number; porPagina: number } }) {
  if (p.total <= 1) return null;
  const ir = (n: number) => { p.setPagina(n); window.scrollTo({ top: 0, behavior: 'smooth' }); };
  const nums = [...new Set([1, p.total, p.pagina - 1, p.pagina, p.pagina + 1].filter(n => n >= 1 && n <= p.total))].sort((a, b) => a - b);
  const desde = (p.pagina - 1) * p.porPagina + 1;
  return (
    <nav className="paginas" aria-label="Páginas">
      <span className="muted small">{desde}–{Math.min(p.cuantos, p.pagina * p.porPagina)} de {p.cuantos.toLocaleString('es-MX')}</span>
      <div className="paginas-botones">
        <button className="btn mini" disabled={p.pagina === 1} onClick={() => ir(p.pagina - 1)}>Anterior</button>
        {nums.map((n, i) => (
          <span key={n} className="paginas-num">
            {i > 0 && n - nums[i - 1] > 1 && <span className="muted" aria-hidden="true">…</span>}
            <button className={n === p.pagina ? 'btn mini primario' : 'btn mini'} aria-current={n === p.pagina ? 'page' : undefined} onClick={() => ir(n)}>{n}</button>
          </span>
        ))}
        <button className="btn mini" disabled={p.pagina === p.total} onClick={() => ir(p.pagina + 1)}>Siguiente</button>
      </div>
    </nav>
  );
}

type InfoPaginas = { pagina: number; total: number; setPagina: (n: number) => void };

/** Deslizamiento que llena la barrita (px) y tiempo de seguir deslizando que también la llena (ms). */
export const UMBRAL_PX = 250;
export const UMBRAL_MS = 600;
/** Después de cambiar de página se ignora el deslizamiento este tiempo (para no brincarse dos). */
export const PAUSA_MS = 800;
/** Si deja de deslizar este tiempo, la barrita se vacía. */
const SE_VACIA_MS = 250;

/**
 * Al final de la página: "Sigue deslizando para ver la página n de total".
 * Con el aviso a la vista, seguir deslizando hacia abajo (rueda o dedo)
 * llena la barrita; al llenarse pasa a la página siguiente, como "Siguiente",
 * y lleva al principio de la lista (`inicio`), no a lo alto de la pantalla.
 */
export function SeguirDeslizando({ p, inicio }: { p: InfoPaginas; inicio: RefObject<HTMLElement | null> }) {
  const caja = useRef<HTMLDivElement>(null);
  const [progreso, setProgreso] = useState(0);
  const estado = useRef({ visible: false, acumulado: 0, desde: 0, ultimo: 0, bloqueadoHasta: 0, dedoY: null as number | null });
  const pRef = useRef(p);
  pRef.current = p;
  const hay = p.pagina < p.total;

  // ¿El aviso está a la vista? (IntersectionObserver; sin él, se mide al deslizar)
  useEffect(() => {
    const el = caja.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver(es => { estado.current.visible = es.some(e => e.isIntersecting); });
    io.observe(el);
    return () => io.disconnect();
  }, [hay]);

  useEffect(() => {
    if (!hay) return;
    const e = estado.current;
    let vaciar: ReturnType<typeof setTimeout> | undefined;
    const reiniciar = () => { e.acumulado = 0; e.desde = 0; setProgreso(0); };
    const aLaVista = () => {
      if (typeof IntersectionObserver !== 'undefined') return e.visible;
      const r = caja.current?.getBoundingClientRect();
      return !!r && r.top < window.innerHeight && r.bottom > 0;
    };
    const avanzar = (dy: number) => {
      const ahora = Date.now();
      if (ahora < e.bloqueadoHasta || dy <= 0 || !aLaVista()) return;
      if (!e.desde || ahora - e.ultimo > SE_VACIA_MS) { e.acumulado = 0; e.desde = ahora; }
      e.ultimo = ahora;
      e.acumulado += dy;
      const pr = Math.min(1, Math.max(e.acumulado / UMBRAL_PX, (ahora - e.desde) / UMBRAL_MS));
      clearTimeout(vaciar);
      if (pr >= 1) {
        const q = pRef.current;
        e.bloqueadoHasta = ahora + PAUSA_MS;
        reiniciar();
        q.setPagina(q.pagina + 1);
        inicio.current?.scrollIntoView({ behavior: 'auto', block: 'start' });
        return;
      }
      setProgreso(pr);
      vaciar = setTimeout(reiniciar, SE_VACIA_MS);
    };
    // Justo después de cambiar, el deslizamiento que sigue no mueve la lista: se queda al principio.
    const enPausa = (ev: Event) => { if (Date.now() < e.bloqueadoHasta && ev.cancelable) ev.preventDefault(); };
    const rueda = (ev: WheelEvent) => { enPausa(ev); avanzar(ev.deltaMode === 1 ? ev.deltaY * 16 : ev.deltaY); };
    const toca = (ev: TouchEvent) => { e.dedoY = ev.touches[0]?.clientY ?? null; };
    const mueve = (ev: TouchEvent) => {
      enPausa(ev);
      const y = ev.touches[0]?.clientY;
      if (y == null || e.dedoY == null) return;
      avanzar(e.dedoY - y); // el dedo sube = deslizar hacia abajo
      e.dedoY = y;
    };
    window.addEventListener('wheel', rueda, { passive: false });
    window.addEventListener('touchstart', toca, { passive: true });
    window.addEventListener('touchmove', mueve, { passive: false });
    return () => {
      clearTimeout(vaciar);
      window.removeEventListener('wheel', rueda);
      window.removeEventListener('touchstart', toca);
      window.removeEventListener('touchmove', mueve);
    };
  }, [hay, inicio]);

  if (p.total <= 1) return null;
  if (!hay) return <div ref={caja} className="seguir-deslizando fin" role="status">Ya viste todo el catálogo</div>;
  return (
    <div ref={caja} className="seguir-deslizando" role="status">
      <span className="seguir-flecha" aria-hidden="true">
        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 5v14M6 13l6 6 6-6" /></svg>
      </span>
      <span>Sigue deslizando para ver la página {p.pagina + 1} de {p.total}</span>
      <span className="seguir-barra" aria-hidden="true"><span style={{ transform: `scaleX(${progreso})` }} /></span>
    </div>
  );
}
