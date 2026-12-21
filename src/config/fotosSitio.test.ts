import { describe, expect, it, vi } from 'vitest';
import { planActivar, planMover, planSubir, seccionesFotos, validarArchivo, type FotoSitio } from './fotosSitio';
import { leerSistema } from './acciones';

vi.mock('../datos/firestore', () => ({}));
vi.mock('../pagina/actividad', () => ({}));

const ahora = new Date('2026-12-21T12:00:00Z');
const foto = (id: string, ubicacion: string, orden: number, activa = true, seccion = 'inicio'): FotoSitio => ({
  id, seccion, ubicacion, nombre: id, imagenDataUrl: 'data:', orden, activa, fechaCreacion: '', fechaActualizacion: '', actualizadoPor: null
});

describe('fotos del sitio', () => {
  it('las secciones salen en el orden de la página', () => {
    expect(seccionesFotos().map(s => s.seccion)).toEqual(['inicio', 'colecciones', 'nosotros', 'plan-mw', 'contacto']);
  });

  it('en un carrusel la foto nueva va al final y no quita las demás', () => {
    const p = planSubir([foto('a', 'hero-carousel', 0), foto('b', 'hero-carousel', 3, false)], 'inicio', 'hero-carousel', 'n.jpg', 'data:x', 'Admin', ahora, 'foto-1');
    expect('error' in p).toBe(false);
    if ('error' in p) return;
    expect(p.nueva).toMatchObject({ id: 'foto-1', orden: 4, activa: true, seccion: 'inicio', ubicacion: 'hero-carousel', imagenDataUrl: 'data:x', actualizadoPor: 'Admin', fechaCreacion: ahora.toISOString() });
    expect(p.cambios).toEqual({});
  });

  it('en un espacio de una sola foto, la anterior se desactiva (no se borra)', () => {
    const p = planSubir([foto('a', 'fachada', 0, true, 'contacto')], 'contacto', 'fachada', 'n.jpg', 'data:x', null, ahora, 'foto-2');
    if ('error' in p) throw new Error(p.error);
    expect(p.nueva?.orden).toBe(0);
    expect(p.cambios).toEqual({ a: { activa: false, fechaActualizacion: ahora.toISOString() } });
  });

  it('activar una foto de un espacio único quita la que estaba', () => {
    const fotos = [foto('a', 'fachada', 0, true, 'contacto'), foto('b', 'fachada', 0, false, 'contacto')];
    const p = planActivar(fotos, 'b', true, 'Admin', ahora);
    if ('error' in p) throw new Error(p.error);
    expect(p.cambios.a).toMatchObject({ activa: false });
    expect(p.cambios.b).toMatchObject({ activa: true, actualizadoPor: 'Admin' });
  });

  it('mueve intercambiando el orden con la vecina, y no más allá de la orilla', () => {
    const fotos = [foto('a', 'hero-carousel', 0), foto('b', 'hero-carousel', 1)];
    const p = planMover(fotos, 'b', -1, null, ahora);
    if ('error' in p) throw new Error(p.error);
    expect(p.cambios.b.orden).toBe(0);
    expect(p.cambios.a.orden).toBe(1);
    expect(planMover(fotos, 'a', -1, null, ahora)).toEqual({ error: 'No se puede mover más en esa dirección.' });
  });

  it('valida tipo y tamaño del archivo', () => {
    expect(validarArchivo({ type: 'application/pdf', size: 10 })).toMatch(/imagen/);
    expect(validarArchivo({ type: 'image/jpeg', size: 6 * 1024 * 1024 })).toMatch(/5 MB/);
    expect(validarArchivo({ type: 'image/png', size: 100 })).toBeNull();
  });
});

describe('Sistema', () => {
  it('usa los mismos valores por omisión que la página', () => {
    expect(leerSistema(undefined)).toEqual({ zonaHoraria: 'America/Mexico_City', moneda: 'MXN', formatoFecha: 'dd/mm/aaaa', formatoCantidad: '1,234.56', modoMantenimiento: false });
    expect(leerSistema({ moneda: 'USD', modoMantenimiento: true }).moneda).toBe('USD');
  });
});
