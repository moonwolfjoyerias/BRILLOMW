// Sin pantalla: cuando Administración o Encargado abren BRILLO (y cada vez
// que cambian las cuentas), las cuentas nuevas de Emprendedora/Líder creadas
// desde la página web se ponen solas en el árbol del Plan MW, debajo de su
// líder y ligadas a su cuenta (ver arbol/cuentasAlArbol.ts). Si no hay nada
// nuevo, no guarda nada.
import { useEffect, useRef } from 'react';
import { db } from '../firebase';
import type { PerfilUsuario } from '../sesion/perfil';
import { usePersonasAdmin } from '../personas/acciones';
import { nombreCompletoPersona } from '../personas/modelo';
import { cuentasNuevasSinArbol, ponerCuentasEnArbol } from '../arbol/cuentasAlArbol';
import { equipoActual } from '../plataforma';

export function CuentasNuevasAlArbol({ perfil }: { perfil: PerfilUsuario }) {
  const personas = usePersonasAdmin(db, false);
  const corriendo = useRef(false);
  const lista = personas.estado === 'listo' ? personas.personas : null;
  useEffect(() => {
    if (!lista) return;
    const t = setTimeout(() => {
      if (corriendo.current) return;
      corriendo.current = true;
      const datos = lista.map(p => ({ id: p.id, nombre: nombreCompletoPersona(p), usuario: p.usuario, liderId: p.liderId, fechaAlta: p.fechaAlta, estado: p.estado }));
      void ponerCuentasEnArbol(db, miembros => cuentasNuevasSinArbol(miembros, datos), perfil, equipoActual(), 'cuentas nuevas de la página')
        .then(r => { if (!r.ok) console.warn('Cuentas nuevas al árbol:', r.error); })
        .finally(() => { corriendo.current = false; });
    }, 3000);
    return () => clearTimeout(t);
  }, [lista, perfil]);
  return null;
}
