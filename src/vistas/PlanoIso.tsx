// Plano del local en vista isométrica, con colores planos: piso, vitrinas de cristal
// con base morada y el Mueble Morado al centro (dos lados). Todo en SVG,
// calculado a partir de la planta (las mismas proporciones del diagrama).
import type { LugarMueble, Plano } from '../ubicaciones/modelo';
import { piezasEnMueble } from '../ubicaciones/modelo';

type P2 = [number, number];
type Lugar = Exclude<LugarMueble, 'extra'>;

/** Planta de cada lugar (coordenadas del diagrama: x a la derecha, y hacia abajo). */
const PLANTA: Record<Lugar, P2[][]> = {
  'arriba-izq': [[[135, 135], [660, 135], [660, 340], [340, 340]]],
  'arriba-der': [[[660, 135], [1185, 135], [980, 340], [660, 340]]],
  'izq-1': [[[135, 135], [340, 340], [340, 513], [135, 513]]],
  'izq-2': [[[135, 513], [340, 513], [340, 897], [135, 897]]],
  'izq-3': [[[135, 897], [340, 897], [340, 1286], [135, 1286]]],
  'izq-4': [[[135, 1286], [340, 1286], [340, 1665], [135, 1665]]],
  'der-1': [[[1185, 135], [1185, 513], [980, 513], [980, 340]]],
  'der-2': [[[980, 513], [1185, 513], [1185, 897], [980, 897]]],
  'der-3': [[[980, 897], [1185, 897], [1185, 1286], [980, 1286]]],
  'der-4': [[[980, 1286], [1185, 1286], [1185, 1665], [980, 1665]]],
  // Mueble Morado: dos lados con la misma altura.
  centro: [[[557, 940], [660, 940], [660, 1665], [557, 1665]], [[660, 940], [763, 940], [763, 1665], [660, 1665]]]
};
export const LUGARES = Object.keys(PLANTA) as Lugar[];
const esLugar = (l: string): l is Lugar => l in PLANTA;

// Alturas (en las mismas unidades de la planta).
const BASE = 100;
const ALTO = 200;
const PISO = { x0: 95, y0: 95, x1: 1225, y1: 1705, grueso: 34 };

const iso = (x: number, y: number, z = 0): P2 => [(x - y) * 0.866, (x + y) * 0.5 - z];
const pts = (ps: P2[]) => ps.map(p => `${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(' ');
const area = (p: P2[]) => p.reduce((s, a, i) => { const b = p[(i + 1) % p.length]; return s + a[0] * b[1] - b[0] * a[1]; }, 0) / 2;

interface Cara { pts: string; luz: 'izq' | 'der'; visible: boolean }
/** Caras laterales de un prisma (planta × [z0, z1]); visible = mira hacia quien ve. */
function lados(planta: P2[], z0: number, z1: number): Cara[] {
  const sentido = area(planta) > 0 ? 1 : -1;
  return planta.map((a, i) => {
    const b = planta[(i + 1) % planta.length];
    const dx = b[0] - a[0], dy = b[1] - a[1];
    const nx = sentido * dy, ny = -sentido * dx;
    return {
      pts: pts([iso(a[0], a[1], z0), iso(b[0], b[1], z0), iso(b[0], b[1], z1), iso(a[0], a[1], z1)]),
      luz: Math.abs(nx) >= Math.abs(ny) ? 'der' : 'izq',
      visible: nx + ny > 0.01
    };
  });
}
const tapa = (planta: P2[], z: number) => pts(planta.map(([x, y]) => iso(x, y, z)));
const centroDe = (ps: P2[][]): P2 => {
  const todos = ps.flat();
  return [todos.reduce((s, p) => s + p[0], 0) / todos.length, todos.reduce((s, p) => s + p[1], 0) / todos.length];
};

/** Una vitrina: base morada, superficie de exhibición y cristal. */
function Vitrina({ plantas, morado }: { plantas: P2[][]; morado?: boolean }) {
  return (
    <>
      {plantas.map((pl, i) => {
        const base = lados(pl, 0, BASE);
        const vidrio = lados(pl, BASE, ALTO);
        return (
          <g key={i}>
            {base.filter(c => c.visible).map((c, j) => <polygon key={`b${j}`} className={`iso-base ${c.luz}${morado ? ' morado' : ''}`} points={c.pts} />)}
            {vidrio.filter(c => !c.visible).map((c, j) => <polygon key={`t${j}`} className="iso-vidrio atras" points={c.pts} />)}
            <polygon className={`iso-exhibe${morado ? ' morado' : ''}`} points={tapa(pl, BASE)} />
            {vidrio.filter(c => c.visible).map((c, j) => <polygon key={`f${j}`} className={`iso-vidrio frente ${c.luz}`} points={c.pts} />)}
            <polygon className="iso-vidrio tapa" points={tapa(pl, ALTO)} />
          </g>
        );
      })}
    </>
  );
}

export function PlanoIso({ plano, eligiendo, resaltar, onAbrir, editar, onAgregar }: {
  plano: Plano; eligiendo: string | null; resaltar: Set<string> | null; onAbrir: (id: string) => void; editar: boolean; onAgregar: (lugar: LugarMueble) => void;
}) {
  const enPlano = plano.muebles.filter(m => esLugar(m.lugar));
  const ocupados = new Set(enPlano.map(m => m.lugar));
  const libres = LUGARES.filter(l => !ocupados.has(l));
  // De atrás hacia adelante (los de menor x+y se pintan primero).
  const orden = [...enPlano].sort((a, b) => { const ca = centroDe(PLANTA[a.lugar as Lugar]), cb = centroDe(PLANTA[b.lugar as Lugar]); return ca[0] + ca[1] - (cb[0] + cb[1]); });
  const esquinas = [iso(PISO.x0, PISO.y0), iso(PISO.x1, PISO.y0), iso(PISO.x1, PISO.y1), iso(PISO.x0, PISO.y1)];
  const minX = Math.min(...esquinas.map(p => p[0])) - 40, maxX = Math.max(...esquinas.map(p => p[0])) + 40;
  const minY = Math.min(...esquinas.map(p => p[1])) - ALTO - 120, maxY = Math.max(...esquinas.map(p => p[1])) + PISO.grueso + 40;
  const teclas = (id: string) => (e: React.KeyboardEvent) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onAbrir(id); } };

  return (
    <svg viewBox={`${minX} ${minY} ${maxX - minX} ${maxY - minY}`} className="plano-iso" role="group" aria-label="Plano del local">
      {/* Piso */}
      <polygon className="iso-piso-lado izq" points={pts([iso(PISO.x0, PISO.y1), iso(PISO.x1, PISO.y1), iso(PISO.x1, PISO.y1, -PISO.grueso), iso(PISO.x0, PISO.y1, -PISO.grueso)])} />
      <polygon className="iso-piso-lado der" points={pts([iso(PISO.x1, PISO.y0), iso(PISO.x1, PISO.y1), iso(PISO.x1, PISO.y1, -PISO.grueso), iso(PISO.x1, PISO.y0, -PISO.grueso)])} />
      <polygon className="iso-piso" points={pts(esquinas)} />

      {editar && libres.map(l => {
        const c = centroDe(PLANTA[l]);
        const [tx, ty] = iso(c[0], c[1], 10);
        return (
          <g key={l} className="iso-hueco" role="button" tabIndex={0} aria-label="Agregar una vitrina aquí" onClick={() => onAgregar(l)} onKeyDown={e => { if (e.key === 'Enter') onAgregar(l); }}>
            {PLANTA[l].map((pl, i) => <polygon key={i} points={tapa(pl, 0)} />)}
            <text x={tx} y={ty} textAnchor="middle">+ Vitrina</text>
          </g>
        );
      })}

      {orden.map(m => {
        const plantas = PLANTA[m.lugar as Lugar];
        const clase = ['iso-mueble', eligiendo === m.id && 'eligiendo', resaltar?.has(m.id) && 'resaltado', resaltar && !resaltar.has(m.id) && 'atenuado'].filter(Boolean).join(' ');
        return (
          <g key={m.id} className={clase} role="button" tabIndex={0} aria-label={`${m.nombre}, ${piezasEnMueble(plano, m)} piezas`} onClick={() => onAbrir(m.id)} onKeyDown={teclas(m.id)}>
            <Vitrina plantas={plantas} morado={m.lugar === 'centro'} />
          </g>
        );
      })}

      {/* Letreros encima de todo */}
      {orden.map(m => {
        const c = centroDe(PLANTA[m.lugar as Lugar]);
        const [x, y] = iso(c[0], c[1], ALTO + 34);
        const n = piezasEnMueble(plano, m);
        const ancho = Math.max(m.nombre.length * 24 + 48, 170);
        return (
          <g key={`l-${m.id}`} className={`iso-letrero${resaltar?.has(m.id) ? ' resaltado' : ''}${resaltar && !resaltar.has(m.id) ? ' atenuado' : ''}`} transform={`translate(${x.toFixed(1)} ${y.toFixed(1)})`} onClick={() => onAbrir(m.id)} aria-hidden="true">
            <rect x={-ancho / 2} y={-38} width={ancho} height={n ? 96 : 60} rx={16} />
            <text y={4} textAnchor="middle" className="nombre">{m.nombre}</text>
            {n > 0 && <text y={44} textAnchor="middle" className="cuenta">{n} pz</text>}
          </g>
        );
      })}
    </svg>
  );
}
