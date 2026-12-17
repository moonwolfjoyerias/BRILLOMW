// Aviso flotante: "Se borró, pero no se pudo guardar en la bitácora".
import { useEffect, useState } from 'react';
import { escucharAvisoBitacora } from '../datos/avisoBitacora';

export function AvisoBitacora() {
  const [texto, setTexto] = useState<string | null>(null);
  useEffect(() => escucharAvisoBitacora(setTexto), []);
  if (!texto) return null;
  return (
    <div className="aviso-bitacora aviso-pendiente" role="alert">
      <span>{texto}</span>
      <button type="button" className="btn mini" onClick={() => setTexto(null)}>Entendido</button>
    </div>
  );
}
