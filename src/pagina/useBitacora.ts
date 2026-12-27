// Bitácora en vivo, ordenada de verdad por fecha.
// `fecha` llega con distinto tipo según quién escribió y Firestore ordena por tipo
// antes que por valor; por eso se leen dos consultas: los registros nuevos por
// `fechaMs` (número, siempre igual) y los viejos por `fecha`, y se ordenan aquí.
import { useEffect, useState } from 'react';
import { collection, getDocs, limit, onSnapshot, orderBy, query, type Firestore } from '../datos/firestore';
import { normalizarRegistro, unirRegistros, type RegistroLeido } from './actividad';

export type EstadoBitacora = { estado: 'cargando' } | { estado: 'error' } | { estado: 'listo'; registros: RegistroLeido[]; puedeHaberMas: boolean };

export function useBitacora(db: Firestore, cuantos: number): EstadoBitacora {
  const [porMs, setPorMs] = useState<RegistroLeido[] | null>(null);
  const [porFecha, setPorFecha] = useState<RegistroLeido[] | null>(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    const leer = (campo: 'fechaMs' | 'fecha', poner: (r: RegistroLeido[]) => void) =>
      onSnapshot(query(collection(db, 'auditoria'), orderBy(campo, 'desc'), limit(cuantos)),
        s => poner(s.docs.map(d => normalizarRegistro(d.id, d.data()))),
        () => { if (campo === 'fecha') setError(true); else poner([]); });
    const a = leer('fechaMs', setPorMs);
    const b = leer('fecha', setPorFecha);
    return () => { a(); b(); };
  }, [db, cuantos]);
  if (error && !porMs?.length) return { estado: 'error' };
  if (!porMs || !porFecha) return { estado: 'cargando' };
  return { estado: 'listo', registros: unirRegistros(porMs, porFecha), puedeHaberMas: porMs.length >= cuantos || porFecha.length >= cuantos };
}

/** Una sola lectura (mismo criterio que useBitacora): para pruebas y reportes. */
export async function leerBitacora(db: Firestore, cuantos: number): Promise<RegistroLeido[]> {
  const leer = async (campo: 'fechaMs' | 'fecha') =>
    (await getDocs(query(collection(db, 'auditoria'), orderBy(campo, 'desc'), limit(cuantos)))).docs.map(d => normalizarRegistro(d.id, d.data()));
  return unirRegistros(await leer('fechaMs'), await leer('fecha')).slice(0, cuantos);
}
