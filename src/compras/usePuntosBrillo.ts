// Conecta las compras de BRILLO con los puntos del árbol y la constancia
// mientras la app está abierta (ver compras/sincronizar.ts).
import { useEffect } from 'react';
import { db, dbEquipo } from '../firebase';
import type { PerfilUsuario } from '../sesion/perfil';
import { alCambiarCompra } from './avisoCompra';
import { alRegistrarCompra, sincronizarAlAbrir } from './sincronizar';

export function usePuntosBrillo(perfil: PerfilUsuario) {
  useEffect(() => {
    // Varias compras seguidas de la misma persona se juntan en una sola actualización.
    const pendientes = new Map<string, ReturnType<typeof setTimeout>>();
    alCambiarCompra((personaId, fecha) => {
      const clave = `${personaId}|${(fecha ?? new Date().toISOString()).slice(0, 7)}`;
      clearTimeout(pendientes.get(clave));
      pendientes.set(clave, setTimeout(() => { pendientes.delete(clave); alRegistrarCompra(db, dbEquipo, personaId, fecha); }, 2500));
    });
    if (perfil.rol === 'admin' || perfil.rol === 'encargado') {
      // Al abrir y luego cada hora: recoge lo confirmado desde la página o sin conexión.
      const correr = () => void sincronizarAlAbrir(db, dbEquipo).catch(() => undefined);
      const t = setTimeout(correr, 8000);
      const cada = setInterval(correr, 3600_000 + 5000);
      return () => { clearTimeout(t); clearInterval(cada); alCambiarCompra(null); };
    }
    return () => alCambiarCompra(null);
  }, [perfil.rol]);
}
