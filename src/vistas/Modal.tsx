// Marco común de los modales de BRILLO (cerrar con Esc, formulario o no)
// y el estado de "guardando… / error" de cada envío.
import { useEffect, useRef, useState, type FormEvent, type ReactNode, type SyntheticEvent } from 'react';

const PREGUNTA_CERRAR = '¿Cerrar sin guardar? Se perderán los cambios que hiciste en esta ventana.';

/** Cambios en un campo de la ventana (no cuentan los buscadores ni la entrada del lector). */
function esCambio(e: SyntheticEvent): boolean {
  const t = e.target as HTMLElement;
  if (!(t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement)) return false;
  if (t instanceof HTMLInputElement && t.type === 'search') return false;
  return !t.closest('.entrada-lector, [data-sin-confirmar]');
}

export function MarcoModal({ titulo, onCerrar, enviando, children, onEnviar, clase, sinCerrar = false, sinConfirmar = false }: {
  titulo: string;
  /** No preguntar al cerrar aunque haya cambios (ventanas de solo consulta o búsqueda). */
  sinConfirmar?: boolean;
  /** Obligatorio: sin botón Cerrar ni Esc. */
  sinCerrar?: boolean;
  /** Clase extra del recuadro (p. ej. "modal-amplio"). */
  clase?: string;
  onCerrar: () => void;
  enviando?: boolean;
  children: ReactNode;
  onEnviar?: (e: FormEvent) => void;
}) {
  // Si se escribió algo, al cerrar (Cerrar, Esc o Cancelar) se pide confirmación.
  const sucio = useRef(false);
  const cerrar = () => {
    if (!sinConfirmar && sucio.current && !window.confirm(PREGUNTA_CERRAR)) return;
    onCerrar();
  };
  const alCambiar = (e: SyntheticEvent) => { if (esCambio(e)) sucio.current = true; };
  const alClic = (e: React.MouseEvent) => {
    const b = (e.target as HTMLElement).closest('button');
    if (!b || b.type === 'submit' || b.textContent?.trim() !== 'Cancelar') return;
    if (!sinConfirmar && sucio.current && !window.confirm(PREGUNTA_CERRAR)) { e.preventDefault(); e.stopPropagation(); }
  };
  const cerrarRef = useRef(cerrar);
  cerrarRef.current = cerrar;
  useEffect(() => {
    const alTeclear = (e: KeyboardEvent) => e.key === 'Escape' && !enviando && !sinCerrar && cerrarRef.current();
    window.addEventListener('keydown', alTeclear);
    return () => window.removeEventListener('keydown', alTeclear);
  }, [enviando, sinCerrar]);
  const cabeza = (
    <div className="modal-cabeza">
      <h2>{titulo}</h2>
      {!sinCerrar && <button type="button" className="btn" onClick={cerrar} disabled={enviando}>Cerrar</button>}
    </div>
  );
  return (
    <div className="modal-fondo">
      {onEnviar ? (
        <form className={`modal${clase ? ' ' + clase : ''}`} role="dialog" aria-modal="true" aria-label={titulo} onSubmit={onEnviar} noValidate onInput={alCambiar} onChange={alCambiar} onClickCapture={alClic}>
          {cabeza}
          {children}
        </form>
      ) : (
        <div className={`modal${clase ? ' ' + clase : ''}`} role="dialog" aria-modal="true" aria-label={titulo} onInput={alCambiar} onChange={alCambiar} onClickCapture={alClic}>
          {cabeza}
          {children}
        </div>
      )}
    </div>
  );
}

export function useEnvio() {
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function enviar(f: () => Promise<string | null>) {
    setError(null);
    setEnviando(true);
    const err = await f();
    setEnviando(false);
    if (err) setError(err);
  }
  return { enviando, error, setError, enviar };
}
