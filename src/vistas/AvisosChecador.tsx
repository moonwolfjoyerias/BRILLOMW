// Aviso "no ha checado": banner en TODAS las sesiones abiertas de BRILLO y,
// una sola vez, aviso en la campana de Encargado y Administración. Lo revisa
// cada minuto cualquier BRILLO abierto (si nadie lo tiene abierto, no se
// genera). Se quita solo en cuanto la persona checa.
import { useEffect, useMemo, useRef, useState } from 'react';
import { db } from '../firebase';
import { avisarCampana, useConfigChecador, useHorariosSemana, useResumenDia } from '../checador/acciones';
import { avisosPendientes, fechaTienda, inicioSemana, minutosTienda } from '../checador/modelo';

export function AvisosChecador({ onChecar }: { onChecar: () => void }) {
  const [ahora, setAhora] = useState(() => new Date());
  const [cerrados, setCerrados] = useState<Set<string>>(() => new Set());
  useEffect(() => {
    const t = setInterval(() => setAhora(new Date()), 60_000);
    return () => clearInterval(t);
  }, []);
  const fecha = fechaTienda(ahora);
  const horarios = useHorariosSemana(db, inicioSemana(fecha));
  const resumen = useResumenDia(db, fecha);
  const config = useConfigChecador(db);
  const avisos = useMemo(
    () => (horarios && resumen && config ? avisosPendientes(horarios, resumen, fecha, minutosTienda(ahora), config) : []),
    [horarios, resumen, config, fecha, ahora]
  );
  const visibles = avisos.filter(a => !cerrados.has(a.id));
  const enviados = useRef(new Set<string>());
  useEffect(() => {
    for (const a of visibles) {
      if (enviados.current.has(a.id)) continue;
      enviados.current.add(a.id);
      void avisarCampana(db, a).catch(() => enviados.current.delete(a.id));
    }
  }, [visibles]);

  if (!visibles.length) return null;
  return (
    <div className="banner-checador" role="status">
      <ul>
        {visibles.map(a => (
          <li key={a.id}>
            <span>{a.texto}</span>
            <button
              type="button"
              className="banner-checador-cerrar"
              aria-label={`Cerrar aviso: ${a.texto}`}
              title="Cerrar aviso"
              onClick={() => setCerrados(actual => {
                const siguiente = new Set(actual);
                siguiente.add(a.id);
                return siguiente;
              })}
            >×</button>
          </li>
        ))}
      </ul>
      <button className="btn mini" onClick={onChecar}>Ir a checar</button>
    </div>
  );
}
