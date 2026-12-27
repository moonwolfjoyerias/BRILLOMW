// Guardar un espacio con la etiqueta vacía (antes: "No se pudo guardar"). Datos "claude_prueba".
import { describe, expect, it, vi } from 'vitest';
import { FirebaseError } from 'firebase/app';

vi.mock('../datos/firestore', async () => ({ ...(await import('../pagina/firestoreFalsa')), onSnapshot: () => () => {} }));
vi.mock('../firebase', () => ({ app: {}, db: {}, auth: {} }));
vi.mock('../piloto', () => ({ PILOTO: false }));

const { limpiarPlano, sinIndefinidos, planoInicial } = await import('./modelo');
const { conDatosDeEspacio } = await import('../vistas/Vitrinas');
const { mensaje, MENSAJE_DATO_INVALIDO } = await import('./acciones');

const espacio = { id: 'v1-ch1', nombre: 'Charola 1', tipo: 'charola' as const, fila: 0, etiqueta: 'Anillos claude_prueba' };

describe('etiqueta vacía y limpiarPlano', () => {
  it('etiqueta vacía: se quita la propiedad (sin undefined); con etiqueta se guarda', () => {
    const sin = conDatosDeEspacio(espacio, { nombre: ' Charola 1 ', tipo: 'charola', etiqueta: '   ' });
    expect(sin).toEqual({ id: 'v1-ch1', nombre: 'Charola 1', tipo: 'charola', fila: 0 });
    expect('etiqueta' in sin).toBe(false);
    const con = conDatosDeEspacio({ ...espacio, etiqueta: undefined }, { nombre: 'Charola 1', tipo: 'caja', etiqueta: ' Aretes ' });
    expect(con).toEqual({ id: 'v1-ch1', nombre: 'Charola 1', tipo: 'caja', fila: 0, etiqueta: 'Aretes' });
  });

  it('limpiarPlano quita undefined a cualquier profundidad y lo que solo vive en pantalla', () => {
    const p = planoInicial();
    const sucio = { ...p, actualizadoPor: undefined, conteoViejo: { x: 1 }, muebles: p.muebles.map((m, i) => (i ? m : { ...m, espacios: [{ ...m.espacios[0], etiqueta: undefined, grupo: undefined }, ...m.espacios.slice(1)] })) };
    const limpio = limpiarPlano(sucio);
    expect(JSON.stringify(limpio)).toBe(JSON.stringify(sucio).replace(/,"conteoViejo":\{"x":1\}/, ''));
    expect('actualizadoPor' in limpio).toBe(false);
    expect('conteoViejo' in limpio).toBe(false);
    expect('etiqueta' in limpio.muebles[0].espacios[0]).toBe(false);
    expect(limpio.muebles).toHaveLength(p.muebles.length);
    // Listas, números, null y ceros se quedan como estaban.
    expect(sinIndefinidos({ a: [1, undefined, { b: undefined, c: 0 }], d: null, e: '' })).toEqual({ a: [1, { c: 0 }], d: null, e: '' });
  });

  it("un 'invalid-argument' de Firestore da un mensaje claro y queda en la consola", () => {
    const consola = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(mensaje(new FirebaseError('invalid-argument', 'Unsupported field value: undefined (found in field etiqueta)'))).toBe(MENSAJE_DATO_INVALIDO);
    expect(MENSAJE_DATO_INVALIDO).toBe('Hay un dato inválido en el plano; avísale a Administración.');
    expect(consola).toHaveBeenCalledWith(expect.stringContaining('plano'), expect.any(FirebaseError));
    consola.mockRestore();
  });
});
