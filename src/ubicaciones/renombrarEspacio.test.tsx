// Staff, Encargado y Admin cambian el nombre y la etiqueta de un espacio; el tipo,
// quitar espacios y "Editar distribución" siguen siendo de Administración. Datos "claude_prueba".
import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';

vi.mock('../datos/firestore', async () => ({ ...(await import('../pagina/firestoreFalsa')), onSnapshot: () => () => {} }));
vi.mock('../firebase', () => ({ app: {}, db: {}, auth: {} }));
vi.mock('../piloto', () => ({ PILOTO: false }));
vi.mock('./acciones', async orig => {
  const real = await orig<typeof import('./acciones')>();
  const { planoInicial } = await import('./modelo');
  const p = planoInicial();
  return { ...real, usePlano: () => p };
});

const { planoInicial } = await import('./modelo');
const { PanelEspacio, Vitrinas, renombrarEspacio, textoRenombreEspacio } = await import('../vistas/Vitrinas');
const { parsearRenombre } = await import('./recuperar');
import type { PerfilUsuario } from '../sesion/perfil';
import type { Plano } from './modelo';

const perfil = (rol: PerfilUsuario['rol']): PerfilUsuario => ({ uid: `claude-${rol}`, usuario: rol, nombre: `${rol} Demo`, rol });
const plano = planoInicial();
const v1 = plano.muebles.find(m => m.nombre === 'Vitrina 1')!;
const ch1 = v1.espacios.find(e => e.nombre === 'Charola 1')!;

describe('Nombre y etiqueta de un espacio', () => {
  it('Staff renombra y pone etiqueta; el tipo no cambia aunque se mande', () => {
    const r = renombrarEspacio(plano, ch1.id, { nombre: '  Anillos  claude_prueba ', etiqueta: ' Anillos ', tipo: 'caja' }, false) as Plano;
    expect(typeof r).toBe('object');
    const e = r.muebles.find(m => m.id === v1.id)!.espacios.find(x => x.id === ch1.id)!;
    expect(e).toMatchObject({ nombre: 'Anillos claude_prueba', etiqueta: 'Anillos', tipo: ch1.tipo });
    // Admin sí cambia el tipo.
    const a = renombrarEspacio(plano, ch1.id, { nombre: 'Charola 1', etiqueta: '', tipo: 'caja' }, true) as Plano;
    expect(a.muebles.find(m => m.id === v1.id)!.espacios.find(x => x.id === ch1.id)!.tipo).toBe('caja');
    expect('etiqueta' in a.muebles.find(m => m.id === v1.id)!.espacios.find(x => x.id === ch1.id)!).toBe(false); // sin undefined
  });

  it('nombre obligatorio, máximo 40, y no se repite dentro del mismo mueble (sin importar acentos ni mayúsculas)', () => {
    expect(renombrarEspacio(plano, ch1.id, { nombre: '   ', etiqueta: '' }, false)).toBe('Escribe el nombre del espacio.');
    expect(renombrarEspacio(plano, ch1.id, { nombre: 'x'.repeat(41), etiqueta: '' }, false)).toMatch(/hasta 40/);
    expect(renombrarEspacio(plano, ch1.id, { nombre: 'Charola 1', etiqueta: 'e'.repeat(41) }, false)).toMatch(/etiqueta puede tener hasta 40/);
    expect(renombrarEspacio(plano, ch1.id, { nombre: 'charola 2', etiqueta: '' }, false)).toBe('Ya hay un espacio llamado charola 2 en Vitrina 1');
    // El mismo nombre en otro mueble sí se puede.
    const v2 = plano.muebles.find(m => m.nombre === 'Vitrina 2')!;
    const conOtro = renombrarEspacio(plano, v2.espacios[0].id, { nombre: 'Anillos claude_prueba', etiqueta: '' }, false) as Plano;
    expect(typeof renombrarEspacio(conOtro, ch1.id, { nombre: 'Anillos claude_prueba', etiqueta: '' }, false)).toBe('object');
  });

  it('bitácora: "{mueble} › {viejo}: nombre/etiqueta → {nuevo}", que "Recuperar ubicaciones" entiende', () => {
    const t = textoRenombreEspacio('Vitrina 1', 'Charola 1', 'Anillos claude_prueba');
    expect(t).toBe('Vitrina 1 › Charola 1: nombre/etiqueta → Anillos claude_prueba');
    expect(parsearRenombre({ id: 'AUD-1', modulo: 'inventario', accion: 'editar_plano', descripcion: `Inventario visual: ${t} · desde BRILLO (Tablet)` })).toMatchObject({ mueble: 'Vitrina 1', viejo: 'Charola 1', nuevo: 'Anillos claude_prueba' });
    expect(textoRenombreEspacio('Vitrina 1', 'Charola 1', 'Charola 1')).toBe('Vitrina 1 › Charola 1: nombre/etiqueta');
  });

  it('Staff ve Nombre y Etiqueta, pero no Tipo, Quitar ni Editar distribución; Admin sí', () => {
    const props = { plano, mueble: v1, espacio: ch1, porId: new Map(), productos: [], onCerrar: () => {}, onEditar: async () => null, onBorrado: () => {} };
    const staff = renderToStaticMarkup(<PanelEspacio {...props} perfil={perfil('staff')} />);
    expect(staff).toContain('<span>Nombre</span>');
    expect(staff).toContain('<span>Etiqueta</span>');
    expect(staff).toContain('maxLength="40"');
    expect(staff).not.toContain('<span>Tipo</span>');
    expect(staff).not.toContain('Quitar este espacio');
    const enc = renderToStaticMarkup(<PanelEspacio {...props} perfil={perfil('encargado')} />);
    expect(enc).toContain('<span>Etiqueta</span>');
    expect(enc).not.toContain('<span>Tipo</span>');
    const admin = renderToStaticMarkup(<PanelEspacio {...props} perfil={perfil('admin')} />);
    expect(admin).toContain('<span>Tipo</span>');
    expect(admin).toContain('Quitar este espacio');
    expect(renderToStaticMarkup(<Vitrinas perfil={perfil('staff')} />)).not.toContain('Editar distribución');
    expect(renderToStaticMarkup(<Vitrinas perfil={perfil('admin')} />)).toContain('Editar distribución');
  });
});
