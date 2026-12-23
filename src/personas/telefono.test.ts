// Teléfono único: una sola forma de comparar (10 dígitos) en todo BRILLO.
// Datos inventados "claude_prueba".
import { describe, expect, it } from 'vitest';
import { gruposTelefonoRepetido, mismoTelefono, normalTelefono, problemaTelefono, quienTieneTelefono } from './telefono';
import { existeCorreoOTelefono } from '../solicitudes/modelo';
import { validarContacto } from '../vistas/Clientes';
import { telefonoComparable } from './sinAlta';

const personas = [
  { id: 'claude-prueba-ana', usuario: 'MW9001', nombre: 'Ana', apellidos: 'Demo', telefono: '+52 444 000 0001', correo: 'ana@ejemplo.invalid', fechaAlta: '2026-02-01' },
  { id: 'claude-prueba-bea', usuario: 'MW9002', nombre: 'Bea', apellidos: 'Demo', telefono: '444-000-0002', correo: '', fechaAlta: '2026-01-01' },
  { id: 'claude-prueba-cris', usuario: 'MW9003', nombre: 'Cris', apellidos: 'Demo', telefono: '521 444 000 0002', correo: '', fechaAlta: '2026-03-01' },
  { id: 'claude-prueba-dia', usuario: 'MW9004', nombre: 'Día', apellidos: 'Demo', telefono: '', correo: '', fechaAlta: '2026-03-01' }
];

describe('normalTelefono', () => {
  it('deja 10 dígitos con cualquier formato', () => {
    for (const t of ['+52 444 000 0001', '444 000 0001', '(444) 000-0001', '524440000001', '5214440000001', '+52 1 444 000 0001', '444.000.0001']) {
      expect(normalTelefono(t)).toBe('4440000001');
    }
    expect(normalTelefono('')).toBe('');
    expect(normalTelefono(null)).toBe('');
    expect(mismoTelefono('', '')).toBe(false);
    expect(telefonoComparable('+52 1 444 000 0001')).toBe('4440000001');
  });
});

describe('teléfono repetido', () => {
  it('encuentra a la otra cuenta aunque el formato sea distinto, y dice quién es', () => {
    expect(quienTieneTelefono(personas, '444 000 0001')?.id).toBe('claude-prueba-ana');
    expect(problemaTelefono(personas, '52 444 000 0001')).toBe('Ese teléfono ya lo tiene otra cuenta: MW9001 · Ana Demo. Corrige el número o revisa esa cuenta.');
    expect(problemaTelefono(personas, '+52 444 000 0001', 'claude-prueba-ana')).toBeNull();
    expect(problemaTelefono(personas, '444 000 0009')).toBeNull();
    expect(existeCorreoOTelefono(personas, '', '+524440000001')).toBe(true);
  });

  it('editar contacto (Clientes) no deja poner el número de otra persona', () => {
    const d = { nombre: 'Día', apellidos: 'Demo', telefono: '+52 444 000 0001', correo: '' };
    expect(validarContacto(d as never, 'claude-prueba-dia', personas)).toMatch(/MW9001 · Ana Demo/);
    expect(validarContacto({ ...d, telefono: '444 000 0007' } as never, 'claude-prueba-dia', personas)).toBeNull();
  });

  it('agrupa los números repetidos para Administración (más antigua primero)', () => {
    const g = gruposTelefonoRepetido(personas);
    expect(g).toHaveLength(1);
    expect(g[0].telefono).toBe('4440000002');
    expect(g[0].personas.map(p => p.usuario)).toEqual(['MW9002', 'MW9003']);
  });
});
