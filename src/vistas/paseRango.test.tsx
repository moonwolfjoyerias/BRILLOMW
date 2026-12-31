// Pase de rango en pantalla: solo Administración ve el botón; Admin ve
// "Plata (pase de Admin)" con el motivo. Datos inventados "claude_prueba".
import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
vi.mock('../firebase', () => ({ db: {} }));
import type { Miembro } from '../arbol/modelo';
import { fijarPaseRango, rangoDelMes } from '../arbol/modelo';
import type { PerfilUsuario } from '../sesion/perfil';
const { BotonPaseRango, RangoConPase } = await import('./PaseRango');

function equipo(): Miembro[] {
  const l: Miembro[] = [{ id: 'L', fullName: 'Lucía Demo', leaderId: null, pointsHistory: { '2026-12': { p1: 2000, p2: 2000 } } }];
  for (let i = 1; i <= 5; i++) {
    l.push({ id: `d${i}`, fullName: `Directa Demo ${i}`, leaderId: 'L', pointsHistory: { '2026-12': { p1: 1600, p2: 1600 } } });
    l.push({ id: `n${i}`, fullName: `Nieta Demo ${i}`, leaderId: `d${i}`, pointsHistory: { '2026-12': { p1: 600, p2: 600 } } });
  }
  return l;
}
const perfil = (rol: PerfilUsuario['rol']) => ({ uid: rol, usuario: rol, nombre: `${rol} demo`, rol }) as PerfilUsuario;
const guardar = async () => null;

describe('botón "Dar pase de rango"', () => {
  it('Admin lo ve; Staff y Encargado no', () => {
    expect(renderToStaticMarkup(<BotonPaseRango miembros={equipo()} liderId="L" mk="2026-12" perfil={perfil('admin')} guardar={guardar} />)).toContain('Dar pase de rango');
    expect(renderToStaticMarkup(<BotonPaseRango miembros={equipo()} liderId="L" mk="2026-12" perfil={perfil('staff')} guardar={guardar} />)).toBe('');
    expect(renderToStaticMarkup(<BotonPaseRango miembros={equipo()} liderId="L" mk="2026-12" perfil={perfil('encargado')} guardar={guardar} />)).toBe('');
  });
  it('con pase guardado, Admin ve "Quitar pase" y "Plata (pase de Admin)" con el motivo', () => {
    const l = equipo();
    fijarPaseRango(l, 'L', '2026-12', { rango: 'plata', motivo: 'Le faltó un punto (claude_prueba)', por: 'Admin Demo', en: '2027-01-05T10:00:00.000Z' });
    expect(renderToStaticMarkup(<BotonPaseRango miembros={l} liderId="L" mk="2026-12" perfil={perfil('admin')} guardar={guardar} />)).toContain('Quitar pase');
    const html = renderToStaticMarkup(<RangoConPase info={rangoDelMes(l, 'L', '2026-12')} />);
    expect(html).toContain('Plata (pase de Admin)');
    expect(html).toContain('title="Pase de Admin (Admin Demo): Le faltó un punto (claude_prueba) · Calculado: Sin rango"');
    expect(renderToStaticMarkup(<RangoConPase info={rangoDelMes(equipo(), 'L', '2026-12')} />)).toBe('Sin rango');
  });
});
