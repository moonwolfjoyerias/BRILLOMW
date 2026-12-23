// Cuentas dadas de baja: no se borran, pero no salen en listas ni buscadores.
// Datos inventados "claude_prueba".
import { describe, expect, it } from 'vitest';
import { devolverAcceso, filtrarPersonas, lideresDisponibles, normalizarPersonaAdmin, perfilUsuarioPersona, personasVisibles, reactivarBaja, sinBajas } from './modelo';
import { buscarPersonas, normalizarPersona, personaDeTarjeta } from '../pagina/persona';
import { gruposTelefonoRepetido } from './telefono';
import { emparejarPersona } from '../constancia/acciones';

const crudo = (id: string, nombre: string, estado: string, extra: Record<string, unknown> = {}) =>
  ({ nombre, apellidos: 'Demo', usuario: `MW9${id}`, telefono: `44400000${id}`, tipo: 'emprendedora', categoria: 'normal', estado, liderId: null, claude_prueba: true, ...extra });
const datos = {
  '01': crudo('01', 'Ana', 'activa'),
  '02': crudo('02', 'Bety', 'baja', { tipo: 'lider' }),
  '03': crudo('03', 'Cris', 'inactiva'),
  '04': crudo('04', 'Bety', 'activa', { tipo: 'lider', telefono: '4440000002' })
};
const admin = Object.entries(datos).map(([id, d]) => normalizarPersonaAdmin('claude-prueba-' + id, d));
const caja = Object.entries(datos).map(([id, d]) => normalizarPersona('claude-prueba-' + id, d));
const vacios = { texto: '', tipo: '', estado: '', categoria: '', liderId: '', rango: '' };

describe('dadas de baja: no salen', () => {
  it('ni en buscadores de clienta (Caja, Apartados, Lista de deseos, editar ticket…) ni con su tarjeta', () => {
    expect(buscarPersonas(caja, 'Bety').map(p => p.usuario)).toEqual(['MW904']);
    expect(buscarPersonas(caja, 'MW902')).toEqual([]);
    expect(personaDeTarjeta(caja, 'MWE:MW902')).toEqual({ error: 'La cuenta de Bety Demo (MW902) está dada de baja.' });
  });

  it('ni en Emprendedoras y Líderes; con "Ver dadas de baja" (solo Admin) sí', () => {
    expect(filtrarPersonas(personasVisibles(admin, false, 'admin'), vacios).map(p => p.usuario)).toEqual(['MW901', 'MW904', 'MW903']);
    expect(filtrarPersonas(personasVisibles(admin, true, 'admin'), vacios).map(p => p.usuario)).toContain('MW902');
    expect(personasVisibles(admin, true, 'encargado').map(p => p.usuario)).not.toContain('MW902');
  });

  it('ni en selección de líder, Números repetidos ni Plan de constancia', () => {
    expect(lideresDisponibles(admin).map(p => p.usuario)).toEqual(['MW904']);
    expect(gruposTelefonoRepetido(sinBajas(admin))).toEqual([]);
    expect(gruposTelefonoRepetido(admin)).toHaveLength(1);
    expect(emparejarPersona('MW902', 'MW902', admin, [])).toBe('');
  });
});

describe('reactivar una cuenta dada de baja', () => {
  it('vuelve a activa y sin líder, pero sin acceso a la página hasta devolverlo', () => {
    const r = reactivarBaja({ ...datos['02'], id: 'claude-prueba-02', liderId: 'x' });
    expect(r.estado).toBe('activa');
    expect(r.liderId).toBeNull();
    expect(perfilUsuarioPersona(r).activa).toBe(false);
    expect(perfilUsuarioPersona(devolverAcceso(r)).activa).toBe(true);
  });
});
