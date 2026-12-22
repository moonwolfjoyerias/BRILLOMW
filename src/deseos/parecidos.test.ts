// Lista de deseos por parecido. Nunca Firebase real: Firestore falsa.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as F from '../pagina/firestoreFalsa';

vi.mock('../datos/firestore', async () => {
  const f = await import('../pagina/firestoreFalsa');
  return { ...f, onSnapshot: () => () => {}, sistema: { writeBatch: f.writeBatch, setDoc: f.setDoc } };
});
vi.mock('../firebase', () => ({ app: {}, db: {}, auth: {} }));

const { cuantizar, normalizar } = await import('../busquedaFoto/modelo');
const P = await import('./parecidos');
const { completarHuellas } = await import('./huellas');
const { normalizarDeseo, cambiarEstado } = await import('./modelo');
const { guardarDeseo, COL_DESEOS } = await import('./acciones');
import type { PerfilUsuario } from '../sesion/perfil';

const staff = { uid: 'u1', nombre: 'Staff Demo', rol: 'staff' } as PerfilUsuario;
const db = {} as never;
const deseo = (id: string, producto: string, extra: Record<string, unknown> = {}, nombre = 'Ana Demo') =>
  normalizarDeseo(id, { destinatario: 'emprendedora', personaId: 'p-' + id, personaNombre: nombre, estado: 'pendiente', fechaCreacion: '2026-12-01T10:00:00Z', piezas: [{ id: 'pz1', producto, cantidad: 1, ...extra }] });
// Vectores de ejemplo: "dirección" de una foto (384 números).
const vector = (semilla: number, ruido = 0) => cuantizar(normalizar(Array.from({ length: 384 }, (_, i) => Math.sin(i * 0.37 + semilla) + ruido * Math.cos(i * 1.3))));

beforeEach(() => F.reiniciar());

describe('palabras', () => {
  it('sin acentos ni palabras vacías; singular y plural iguales', () => {
    expect(P.palabras('Unos ARETES de corazón')).toEqual(['arete', 'corazon']);
    expect(P.palabras('collares corazones')).toEqual(['collar', 'corazon']);
  });
});

describe('orden por parecido', () => {
  const producto = { id: 'prod1', texto: P.textoProducto({ nombre: 'Collar Corazón Mini', categoria: 'Collares', colorOro: 'Dorado' }), huella: vector(1) };
  const solicitudes = [
    deseo('d1', 'Anillo de compromiso plateado', {}, 'Bea Demo'),
    deseo('d2', 'Collar de corazón dorado', {}, 'Cris Demo'),
    deseo('d3', 'Cadena con dije', { fotoId: 'd3__pz1' }, 'Dana Demo'),
    deseo('d4', 'Algo bonito para regalo', { fotoId: 'd4__pz1' }, 'Eva Demo'),
    deseo('d5', 'Collar largo', {}, 'Flor Demo')
  ];
  const huellas = new Map([
    ['d3__pz1', P.huellaDeFoto('d3', solicitudes[2].piezas[0], vector(1, 0.15))], // casi la misma foto
    ['d4__pz1', P.huellaDeFoto('d4', solicitudes[3].piezas[0], vector(4))] // otra cosa
  ]);

  it('de la más parecida a la menos, con su etiqueta', () => {
    const r = P.ordenarSolicitudes(solicitudes, huellas, producto);
    expect(r.map(x => x.solicitud.id)).toEqual(['d3', 'd2', 'd5', 'd1', 'd4']);
    expect(r[0].parecido).toMatchObject({ etiqueta: 'Muy parecida', por: 'foto' });
    expect(r[1].parecido).toMatchObject({ etiqueta: 'Muy parecida', por: 'texto' });
    expect(r[2].parecido).toMatchObject({ etiqueta: 'Parecida', por: 'texto' });
    expect(r[3].parecido.etiqueta).toBeNull();
    expect(r[4].parecido.etiqueta).toBeNull();
  });

  it('pieza sin foto: el deseo con foto se compara por sus palabras', () => {
    const sinFoto = { ...producto, huella: null };
    const r = P.ordenarSolicitudes([solicitudes[2]], huellas, sinFoto);
    expect(r[0].parecido.por).toBe('texto');
  });

  it('buscar parecidas: las que tienen algo en común, máximo 8', () => {
    const piezas = Array.from({ length: 12 }, (_, i) => ({ id: 'c' + i, texto: `Collar ${i % 2 ? 'Corazón' : 'Perla'} Dorado`, huella: null }));
    piezas.push({ id: 'otro', texto: 'Anillo Luna', huella: null });
    const r = P.parecidasADeseo(undefined, 'collar corazón', piezas);
    expect(r).toHaveLength(8);
    expect(r.slice(0, 6).every(x => /Corazón/.test(x.texto))).toBe(true);
    expect(r.some(x => x.id === 'otro')).toBe(false);
  });
});

describe('huellas de los deseos', () => {
  it('un deseo sin foto usa su descripción; con foto, la foto', async () => {
    F.datos.set('listaDeseosFotos/d2__pz1', { personaId: 'p-d2', src: 'data:image/jpeg;base64,AAAA' });
    const sin = deseo('d1', 'Arracadas trenzadas doradas');
    const con = deseo('d2', 'Dije de cruz', { fotoId: 'd2__pz1' });
    const deFoto = vi.fn(async () => vector(2));
    const r = await completarHuellas(db, [sin, con], new Map(), deFoto);
    expect(r.nuevas).toBe(2);
    expect(deFoto).toHaveBeenCalledTimes(1);
    expect(F.datos.get('huellasDeseos/d1__pz1')).toMatchObject({ tipo: 'texto', palabras: ['arracada', 'trenzada', 'dorada'], version: P.VERSION_PALABRAS });
    expect(F.datos.get('huellasDeseos/d2__pz1')).toMatchObject({ tipo: 'foto', fotoId: 'd2__pz1' });
    // Abrir otra vez: nada que sacar.
    const otra = await completarHuellas(db, [sin, con], r.huellas, deFoto);
    expect(otra.nuevas).toBe(0);
    expect(deFoto).toHaveBeenCalledTimes(1);
  });
  it('solo las pendientes', async () => {
    const hecha = { ...deseo('d9', 'Pulsera'), estado: 'atendida' };
    expect((await completarHuellas(db, [hecha], new Map(), async () => '')).nuevas).toBe(0);
  });
});

describe('marcar disponible desde una sugerencia', () => {
  it('cambia el estado con ese producto y manda UN solo aviso', async () => {
    const d = deseo('d1', 'Collar corazón');
    F.datos.set('listaDeseos/d1', { ...d });
    const r = await guardarDeseo(db, COL_DESEOS, 'd1', a => (a ? cambiarEstado(a, 'disponible', { comentario: 'Coincide con Collar Corazón Mini (MW001)', productoId: 'prod1' }, staff) : { ok: false, error: 'x' }), staff, 'Equipo');
    expect(r.ok).toBe(true);
    expect(F.datos.get('listaDeseos/d1')).toMatchObject({ estado: 'disponible', productoId: 'prod1' });
    const avisos = [...F.datos.keys()].filter(k => k.startsWith('notificaciones/'));
    expect(avisos).toHaveLength(1);
    expect(F.datos.get(avisos[0])).toMatchObject({ productoId: 'prod1', paraId: 'p-d1' });
  });
});
