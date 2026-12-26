// authUid en la bitácora: siempre el uid de la sesión (las reglas exigen request.auth.uid). Datos inventados.
import { describe, expect, it } from 'vitest';
import { nuevoRegistroActividad } from './actividad';
import { conActor, esCampoDeQuien } from '../sesion/actor';
import type { PerfilUsuario } from '../sesion/perfil';

const sesion = { uid: 'claude-uid-tienda', usuario: 'tienda', nombre: 'Cuenta Tienda Demo' } as never;
const actor = { uid: 'claude-uid-ana', usuario: 'ana.demo', nombre: 'Ana Demo' } as never;

describe('authUid en auditoria', () => {
  it('el registro lleva el uid de la sesión', () => {
    const perfil = { uid: 'claude-uid-staff', usuario: 'staff.demo', nombre: 'Staff Demo', rol: 'staff' } as PerfilUsuario;
    expect(nuevoRegistroActividad(perfil, 'caja', 'x', 'y', 'claude_prueba').authUid).toBe('claude-uid-staff');
  });
  it('en la cuenta compartida, el nombre cambia a quien se identificó pero authUid sigue siendo el de la sesión', () => {
    expect(esCampoDeQuien('authUid')).toBe(false);
    const perfil = { uid: 'claude-uid-tienda', usuario: 'tienda', nombre: 'Cuenta Tienda Demo', rol: 'staff' } as PerfilUsuario;
    const r = conActor(nuevoRegistroActividad(perfil, 'caja', 'cobrar', 'Venta', 'claude_prueba'), sesion, actor, true);
    expect([r.usuarioId, r.usuarioNombre, r.authUid]).toEqual(['ana.demo', 'Ana Demo', 'claude-uid-tienda']);
  });
});
