// Mueble Morado guardado antes de los dos lados (f4ff674): sus espacios no tienen
// `lado`, así que los dos lados del dibujo abrían el mismo interior. Datos "claude_prueba".
import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';

vi.mock('../datos/firestore', async () => ({ ...(await import('../pagina/firestoreFalsa')), onSnapshot: () => () => {} }));
vi.mock('../firebase', () => ({ app: {}, db: {}, auth: {} }));
vi.mock('../piloto', () => ({ PILOTO: false }));

const M = await import('./modelo');
const { InteriorMueble } = await import('../vistas/Vitrinas');
const { ubicacionesDeMueble } = await import('../revision/modelo');
import type { PerfilUsuario } from '../sesion/perfil';
import type { Espacio, Plano } from './modelo';
import type { Conteo } from '../revision/modelo';

/** El Mueble Morado como lo creaba planoInicial() antes de f4ff674: arriba + 9 "Espacio N" sin lado. */
function planoViejo(): Plano {
  const p = M.planoInicial();
  const espacios: Espacio[] = [{ id: 'morado-arriba', nombre: 'Parte de arriba', tipo: 'zona', fila: M.FILA_ARRIBA }];
  for (let f = 0; f < 3; f++) for (let c = 0; c < 3; c++) espacios.push({ id: `morado-e${f * 3 + c + 1}`, nombre: `Espacio ${f * 3 + c + 1}`, tipo: 'compartimento', fila: f });
  espacios[6] = { ...espacios[6], nombre: 'Anillos claude_prueba', etiqueta: 'Anillos' }; // nombre propio
  return { ...p, muebles: p.muebles.map(m => (m.id === 'morado' ? { ...m, espacios } : m)), conteo: { 'morado-e1': 3, 'morado-e5': 2, 'morado-arriba': 1, 'v1-ch1': 4 } };
}
const morado = (p: Plano) => p.muebles.find(m => m.id === 'morado')!;
let n = 0;
const ids = (pre: string) => `${pre}-claude${++n}`;

describe('Mueble Morado sin lados', () => {
  it('causa: el plano viejo no tiene lados, así que izquierda y derecha abren lo mismo', () => {
    const m = morado(planoViejo());
    expect(M.conLados(m)).toBe(false);
    expect(M.filasDe(m, 'izq')).toEqual([]);
    expect(M.puedeSepararLados(m)).toBe(true);
    // El plano nuevo ya viene separado: no se ofrece.
    expect(M.puedeSepararLados(morado(M.planoInicial()))).toBe(false);
  });

  it('separar: arriba compartida, izquierda con los ids viejos y sus piezas, derecha nueva y vacía', () => {
    const antes = planoViejo();
    expect(M.resumenSepararLados(antes, morado(antes))).toEqual({ arriba: 1, izquierda: 9, piezasIzquierda: 5, derecha: 9 });
    const r = M.separarLados(antes, 'morado', ids);
    if (typeof r === 'string') throw new Error(r);
    const m = morado(r);
    expect(M.conLados(m)).toBe(true);
    const arriba = m.espacios.find(e => e.id === 'morado-arriba')!;
    expect(arriba).toEqual({ id: 'morado-arriba', nombre: 'Parte de arriba', tipo: 'zona', fila: M.FILA_ARRIBA });
    const izq = m.espacios.filter(e => e.lado === 'izq');
    expect(izq.map(e => e.id)).toEqual(Array.from({ length: 9 }, (_, i) => `morado-e${i + 1}`));
    expect(izq.map(e => e.nombre)).toEqual(['Izquierda 1', 'Izquierda 2', 'Izquierda 3', 'Izquierda 4', 'Izquierda 5', 'Anillos claude_prueba', 'Izquierda 7', 'Izquierda 8', 'Izquierda 9']);
    expect(izq[5].etiqueta).toBe('Anillos');
    const der = m.espacios.filter(e => e.lado === 'der');
    expect(der.map(e => e.nombre)).toEqual(Array.from({ length: 9 }, (_, i) => `Derecha ${i + 1}`));
    expect(der.map(e => [e.tipo, e.fila])).toEqual(izq.map(e => [e.tipo, e.fila]));
    expect(der.every(e => !izq.some(i => i.id === e.id) && !(e.id in r.conteo))).toBe(true);
    // El conteo y los demás muebles no cambian.
    expect(r.conteo).toEqual(antes.conteo);
    expect(r.muebles.filter(x => x.id !== 'morado')).toEqual(antes.muebles.filter(x => x.id !== 'morado'));
    // Cada lado abre su propio interior; arriba es de los dos.
    expect(M.filasDe(m, 'izq').flatMap(f => f.espacios.map(e => e.id))).not.toContain(der[0].id);
    // Otra vez: no se vuelve a separar.
    expect(M.separarLados(r, 'morado', ids)).toMatch(/ya tiene lado izquierdo y derecho/);
    expect(M.puedeSepararLados(m)).toBe(false);
  });

  it('el botón solo aparece a Admin, en editar y si el mueble no tiene lados', () => {
    const admin = { uid: 'a', usuario: 'admin', nombre: 'Admin Demo', rol: 'admin' } as PerfilUsuario;
    const staff = { uid: 's', usuario: 'staff', nombre: 'Staff Demo', rol: 'staff' } as PerfilUsuario;
    const ver = (p: Plano, perfil: PerfilUsuario, editar: boolean) => renderToStaticMarkup(
      <InteriorMueble plano={p} mueble={morado(p)} editar={editar} seleccionado={null} resaltar={null} onElegir={() => {}} porId={new Map()}
        onEditar={async () => null} perfil={perfil} onBorrado={() => {}} />
    );
    const texto = 'Separar lado izquierdo y derecho';
    expect(ver(planoViejo(), admin, true)).toContain(texto);
    expect(ver(planoViejo(), admin, false)).not.toContain(texto);
    expect(ver(planoViejo(), staff, true)).not.toContain(texto);
    const separado = M.separarLados(planoViejo(), 'morado', ids) as Plano;
    expect(ver(separado, admin, true)).not.toContain(texto);
  });

  it('revisión: lo contado en los espacios viejos sigue siendo del lado izquierdo; el conteo se separa por lado', () => {
    const separado = M.separarLados(planoViejo(), 'morado', ids) as Plano;
    const conteos = [{ productoId: 'claude_prueba_anillo', varianteId: 'u', codigo: 'X', nombre: 'Anillo', variante: '', porEspacio: { 'morado-e1': 2, 'morado-arriba': 1 }, total: 3 }] as unknown as Conteo[];
    expect(ubicacionesDeMueble(morado(planoViejo()), conteos)).toEqual(ubicacionesDeMueble(morado(separado), conteos));
    const filas = M.filasParaContar(morado(separado));
    expect(filas.map(f => f.nombre)).toEqual(['Arriba', 'Izquierda · Piso 1', 'Izquierda · Piso 2', 'Izquierda · Piso 3', 'Derecha · Piso 1', 'Derecha · Piso 2', 'Derecha · Piso 3']);
    expect(new Set(filas.map(f => f.clave)).size).toBe(filas.length);
    expect(filas[1].espacios.map(e => e.id)).toEqual(['morado-e1', 'morado-e2', 'morado-e3']);
    // Sin lados, como siempre.
    expect(M.filasParaContar(morado(planoViejo())).map(f => f.nombre)).toEqual(['Arriba', 'Piso 1', 'Piso 2', 'Piso 3']);
    // Una vitrina no cambia.
    expect(M.filasParaContar(separado.muebles[0]).map(f => f.nombre).at(-1)).toBe('Abajo');
  });
});
