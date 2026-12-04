// Plan MW → Personas del árbol: "Recalcular resúmenes" (solo Admin). Reescribe
// todos los resúmenes de equipo del portal (resumenEquipo/) sin mirar el hash.
import { useState } from 'react';
import { db } from '../firebase';
import type { PerfilUsuario } from '../sesion/perfil';
import type { Miembro } from '../arbol/modelo';
import { actualizarResumenes, registroConPerfil } from '../arbol/resumenEquipo';

export const TEXTO_RESUMENES_LISTO = (n: number) => `Listo: ${n.toLocaleString('es-MX')} ${n === 1 ? 'resumen actualizado' : 'resúmenes actualizados'}.`;

export function RecalcularResumenes({ perfil, miembros }: { perfil: PerfilUsuario; miembros: Miembro[] }) {
  const [trabajando, setTrabajando] = useState(false);
  const [resultado, setResultado] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  if (perfil.rol !== 'admin') return null;

  async function recalcular() {
    setTrabajando(true); setError(null); setResultado(null);
    try {
      const registrar = registroConPerfil(db, perfil);
      const r = await actualizarResumenes(db, miembros, { forzar: true, registrar });
      const texto = TEXTO_RESUMENES_LISTO(r.escritos);
      setResultado(texto);
      await registrar('recalcular_resumenes', `Resúmenes de equipo del portal recalculados. ${texto}`).catch(() => undefined);
    } catch (e) {
      console.warn('No se pudieron recalcular los resúmenes', e);
      setError('No se pudieron recalcular los resúmenes. Revisa la conexión e inténtalo de nuevo.');
    } finally {
      setTrabajando(false);
    }
  }

  return (
    <div className="tarjeta-caja recalcular-resumenes">
      <h3>Resúmenes de equipo del portal</h3>
      <p className="muted small">
        Después de cada guardado del árbol se actualiza solo el resumen de quien cambió (puntos, rango, comisión y su equipo), y cada persona ve el suyo en el portal.
        Si algo se ve atrasado, aquí se reescriben todos.
      </p>
      <div className="acciones izquierda">
        <button className="btn" disabled={trabajando} onClick={recalcular}>{trabajando ? 'Recalculando…' : 'Recalcular resúmenes'}</button>
      </div>
      {resultado && <p className="aviso-ok" role="status">{resultado}</p>}
      {error && <p className="error" role="alert">{error}</p>}
    </div>
  );
}
