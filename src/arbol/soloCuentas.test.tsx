import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
vi.mock('../firebase', () => ({ db: {}, dbEquipo: {} }));
import {
  arbolVisible,
  borrarConRespaldo,
  borradoSinCuenta,
  coincideVista,
  contenidoRespaldo,
  filasSinCuenta,
  idsSeguras,
  nombreRespaldo,
  TEXTO_CONFIRMAR_BORRAR,
  TEXTO_OCULTAS,
  TEXTO_POSIBLE_REPETIDA,
  type GuardarBorrado
} from './soloCuentas';
import { BorrarSinCuenta } from '../vistas/ArbolPersonas';
import type { CuentaPagina } from './personasArbol';
import type { Miembro } from './modelo';

const cta = (id: string, nombre: string, usuario: string): CuentaPagina => ({ id, nombre, usuario, activa: true });
const CUENTAS = new Map([
  cta('pR', 'Rosa Raíz Gómez', 'MW0001'),
  cta('pA', 'Ana María López', 'MW0003'),
  cta('pE', 'Eva Martín', 'MW0006'),
  cta('pZ', 'Zoe Herrera', 'MW0007')
].map(c => [c.id, c]));

/**
 * R (cuenta) → S (sin cuenta) → T (sin cuenta, cuenta borrada) → E (cuenta)
 *                             → A (cuenta)
 * R → Z (cuenta) → U (sin cuenta, sin equipo, sin puntos)
 * V: sin cuenta, raíz, con puntos en septiembre. "ANA MARIA LOPEZ": sin cuenta, parecida a Ana (posible repetida).
 */
function arbol(): Miembro[] {
  return [
    { id: 'R', fullName: 'ROSA RAIZ', leaderId: null, clientCode: '000001', portalPersonaId: 'pR', pointsHistory: { '2026-12': { p1: 100, p2: 50 } } },
    { id: 'S', fullName: 'Sara Sin Cuenta', leaderId: 'R', clientCode: '000010' },
    { id: 'T', fullName: 'Tere Perdida', leaderId: 'S', clientCode: '000011', portalPersonaId: 'p-borrada' },
    { id: 'E', fullName: 'Eva Martin', leaderId: 'T', clientCode: '000006', portalPersonaId: 'pE' },
    { id: 'A', fullName: 'Ana López', leaderId: 'S', clientCode: '000003', portalPersonaId: 'pA' },
    { id: 'Z', fullName: 'Zoe Herrera', leaderId: 'R', clientCode: '000007', portalPersonaId: 'pZ' },
    { id: 'U', fullName: 'Úrsula Única', leaderId: 'Z', clientCode: '000012' },
    { id: 'V', fullName: 'Vero Vieja', leaderId: null, clientCode: '000013', pointsHistory: { '2026-09': { p1: 300, p2: null } } },
    { id: 'W', fullName: 'ANA MARIA LOPEZ', leaderId: 'Z', clientCode: '000014' }
  ];
}

describe('Árbol completo: solo personas con cuenta', () => {
  const v = arbolVisible(arbol(), CUENTAS);

  it('no muestra a quien no tiene cuenta; su equipo cuelga de la líder con cuenta más cercana', () => {
    expect(v.nodos.map(n => n.miembro.id).sort()).toEqual(['A', 'E', 'R', 'Z']);
    expect(v.ocultas.map(m => m.id).sort()).toEqual(['S', 'T', 'U', 'V', 'W']);
    const lider = (id: string) => v.miembrosVista.find(m => m.id === id)!.leaderId;
    expect(lider('E')).toBe('R'); // E → T (sin cuenta) → S (sin cuenta) → R
    expect(lider('A')).toBe('R'); // A → S (sin cuenta) → R
    expect(lider('R')).toBeNull();
  });

  it('el nodo lleva el nombre y el usuario de la cuenta; los puntos son los mismos', () => {
    const r = v.miembrosVista.find(m => m.id === 'R')!;
    expect([r.fullName, r.clientCode]).toEqual(['Rosa Raíz Gómez', 'MW0001']);
    expect(r.pointsHistory).toEqual({ '2026-12': { p1: 100, p2: 50 } });
  });

  it('no cambia los datos del árbol', () => {
    const l = arbol();
    const antes = JSON.stringify(l);
    arbolVisible(l, CUENTAS);
    expect(JSON.stringify(l)).toBe(antes);
  });

  it('buscador y "Ver desde": por nombre de la cuenta, usuario o membresía', () => {
    const n = v.porId.get('R');
    expect(coincideVista(n, 'gómez')).toBe(true);   // nombre de la cuenta (no está en el árbol)
    expect(coincideVista(n, 'mw0001')).toBe(true);  // usuario
    expect(coincideVista(n, '000001')).toBe(true);  // membresía en el árbol
    expect(coincideVista(n, 'zoe')).toBe(false);
  });

  it('aviso de las que no se muestran', () => {
    expect(TEXTO_OCULTAS(5)).toBe('5 personas del árbol no tienen cuenta y no se muestran.');
  });
});

describe('Borrar personas sin cuenta: la lista', () => {
  const filas = filasSinCuenta(arbol(), CUENTAS);
  const fila = (id: string) => filas.find(f => f.miembro.id === id)!;

  it('líder, directas y puntos por mes (agosto a diciembre) con total', () => {
    expect(fila('S')).toMatchObject({ lider: { id: 'R' }, directas: 2, total: 0, tienePuntos: false });
    expect(fila('V').porMes).toEqual([
      { mk: '2026-08', puntos: 0 }, { mk: '2026-09', puntos: 300 }, { mk: '2026-10', puntos: 0 }, { mk: '2026-11', puntos: 0 }, { mk: '2026-12', puntos: 0 }
    ]);
    expect(fila('V')).toMatchObject({ total: 300, tienePuntos: true });
  });

  it('posible repetida: alguien CON cuenta con nombre igual o muy parecido', () => {
    expect(fila('W').posibleRepetida?.miembro.id).toBe('A');
    expect(TEXTO_POSIBLE_REPETIDA('Ana María López', '000003')).toBe('Posible repetida de Ana María López (000003). Revisa antes de borrar.');
    expect(fila('U').posibleRepetida).toBeNull();
  });

  it('"Marcar las que no tienen puntos ni posible repetida" deja fuera a las de puntos y a las repetidas', () => {
    expect([...idsSeguras(filas)].sort()).toEqual(['S', 'T', 'U']);
  });

  it('todas las casillas empiezan desmarcadas y "Borrar 0 personas" está apagado', () => {
    const html = renderToStaticMarkup(<BorrarSinCuenta miembros={arbol()} cuentas={CUENTAS} guardar={async () => null} onRegresar={() => undefined} />);
    expect((html.match(/type="checkbox"/g) ?? []).length).toBe(5);
    expect(html).not.toMatch(/type="checkbox"[^>]*checked/);
    expect(html).toMatch(/<button class="btn peligro" disabled="">Borrar 0 personas<\/button>/);
    expect(html).toContain('Tiene puntos: si la borras se pierden');
    expect(html).toContain('Posible repetida de Ana María López (000003). Revisa antes de borrar.');
  });
});

describe('Borrar personas sin cuenta: respaldo y guardado', () => {
  /** Como cambiarArbol: corre sobre una copia del árbol "más reciente" y solo la guarda si no hubo error. */
  function guardarFalso(reciente: Miembro[]) {
    const pasos: string[] = [];
    let guardado: Miembro[] | null = null;
    let actividad = '';
    const guardar: GuardarBorrado = async (cambiar, _tipo, _accion, descripcion) => {
      pasos.push('guardar');
      const copia = reciente.map(m => ({ ...m }));
      const err = cambiar(copia);
      if (err) return err;
      guardado = copia;
      actividad = descripcion();
      return null;
    };
    return { guardar, pasos, get guardado() { return guardado; }, get actividad() { return actividad; } };
  }
  const AHORA = new Date(2026, 11, 4, 9, 5);

  it('nombre del respaldo y contenido (árbol completo, sin contraseñas)', () => {
    expect(nombreRespaldo(AHORA)).toBe('respaldo-arbol-2026-12-04-0905.json');
    const l = arbol();
    l[0].viewPassword = 'secreta';
    const texto = contenidoRespaldo(l);
    expect(JSON.parse(texto)).toHaveLength(9);
    expect(texto).not.toContain('secreta');
  });

  it('primero se baja el respaldo y luego se guarda; las directas pasan a su líder', async () => {
    const g = guardarFalso(arbol());
    const bajadas: string[] = [];
    const r = await borrarConRespaldo({ miembros: arbol(), ids: ['S', 'U'], cuentas: CUENTAS, guardar: g.guardar, descargar: n => { g.pasos.push('respaldo'); bajadas.push(n); }, ahora: AHORA });
    expect(g.pasos).toEqual(['respaldo', 'guardar']);
    expect(bajadas).toEqual(['respaldo-arbol-2026-12-04-0905.json']);
    expect(r).toMatchObject({ ok: true, mensaje: 'Se borraron 2 personas. Respaldo guardado como respaldo-arbol-2026-12-04-0905.json.' });
    const l = g.guardado!;
    expect(l.map(m => m.id).sort()).toEqual(['A', 'E', 'R', 'T', 'V', 'W', 'Z']);
    expect(l.find(m => m.id === 'A')!.leaderId).toBe('R'); // la directa de S pasa a R
    expect(g.actividad).toBe('Árbol: se borraron 2 persona(s) sin cuenta: Sara Sin Cuenta (000010), Úrsula Única (000012)');
  });

  it('si no se puede bajar el respaldo, no se borra nada', async () => {
    const g = guardarFalso(arbol());
    const r = await borrarConRespaldo({ miembros: arbol(), ids: ['S'], cuentas: CUENTAS, guardar: g.guardar, descargar: () => { throw new Error('bloqueado'); } });
    expect(r).toEqual({ ok: false, error: 'No se pudo descargar el respaldo del árbol. No se borró nada.' });
    expect(g.pasos).toEqual([]);
  });

  it('si al guardar alguna ya tiene cuenta o ya no existe, se la salta y lo dice', async () => {
    const reciente = arbol().filter(m => m.id !== 'U').map(m => (m.id === 'S' ? { ...m, portalPersonaId: 'pZ2' } : m));
    const cuentas = new Map(CUENTAS); cuentas.set('pZ2', cta('pZ2', 'Sara S.', 'MW0010'));
    const g = guardarFalso(reciente);
    const r = await borrarConRespaldo({ miembros: arbol(), ids: ['S', 'U', 'T'], cuentas, guardar: g.guardar, descargar: () => undefined, ahora: AHORA });
    expect(r).toMatchObject({ ok: true });
    if (!r.ok) return;
    expect(r.resultado.borradas.map(m => m.id)).toEqual(['T']);
    expect(r.mensaje).toBe('Se borró 1 persona. Respaldo guardado como respaldo-arbol-2026-12-04-0905.json. No se borraron (se saltaron): Sara Sin Cuenta (ya tiene cuenta), Úrsula Única (ya no existe en el árbol).');
    expect(g.guardado!.some(m => m.id === 'S')).toBe(true);
  });

  it('si nadie se puede borrar, no se guarda nada', async () => {
    const reciente = arbol().map(m => (m.id === 'U' ? { ...m, portalPersonaId: 'pZ' } : m));
    const g = guardarFalso(reciente);
    const r = await borrarConRespaldo({ miembros: arbol(), ids: ['U'], cuentas: CUENTAS, guardar: g.guardar, descargar: () => undefined, ahora: AHORA });
    expect(r.ok).toBe(false);
    expect(g.guardado).toBeNull();
  });

  it('si eliminarPersona da error, el guardado regresa el error (no se guarda nada)', () => {
    // eliminarPersona solo falla si la persona desaparece entre la revisión y el borrado; se simula con un árbol que no la encuentra al borrar.
    const b = borradoSinCuenta(['S'], new Map(), CUENTAS);
    const l = arbol();
    const raro = new Proxy(l, { get: (t, k) => (k === 'findIndex' ? () => -1 : Reflect.get(t, k)) });
    expect(b.cambiar(raro)).toBe('Esa persona ya no existe en el árbol (quizá alguien más la eliminó).');
  });

  it('texto de la confirmación', () => {
    expect(TEXTO_CONFIRMAR_BORRAR).toBe('Se borrarán del árbol. Sus directas pasan a su líder. Sus puntos se pierden y pueden cambiar rangos y comisiones, también de meses pasados. Esto no se puede deshacer fácil.');
  });
});
