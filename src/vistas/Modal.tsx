// Marco común de los modales de BRILLO (cerrar con Esc, formulario o no)
// y el estado de "guardando… / error" de cada envío.
//
// Los botones de cada ventana (<AccionesModal>) se muestran ARRIBA, junto a
// "Cerrar", y se quedan fijos al bajar: así no hay que desplazarse para
// verlos. En las ventanas donde se captura algo (con formulario), "Cerrar"
// dice "Cerrar sin guardar" (pregunta si hubo cambios) y guardar también
// pide confirmación, salvo que la ventana diga sinConfirmarGuardar.
import { accionCancelada, conIdentidad, enAccion, SinIdentificar } from '../datos/identidad';
import { PersonaIdentificada } from './personaIdentificada';
import type { Actor } from '../sesion/actor';
import {
  Children, cloneElement, createContext, isValidElement, useContext, useEffect, useLayoutEffect, useRef, useState,
  type FormEvent, type ReactElement, type ReactNode, type SyntheticEvent
} from 'react';
import { createPortal } from 'react-dom';

const PREGUNTA_CERRAR = '¿Cerrar sin guardar? Se perderán los cambios que hiciste en esta ventana.';
const PREGUNTA_GUARDAR = '¿Guardar? Revisa que los datos estén correctos.';

/** Lugar de la cabeza del modal donde van sus botones. */
const RanuraAcciones = createContext<HTMLElement | null>(null);
let siguienteForm = 0;

/**
 * Fila de botones de una ventana. Si es la fila principal (directo en la
 * ventana, o en su formulario), se muestra arriba junto a "Cerrar"; si va a
 * media ventana (p. ej. "Es el mismo / Es otro"), se queda donde está.
 * "Cancelar" ya no hace falta arriba: lo hace "Cerrar sin guardar".
 */
export function AccionesModal({ children, className = '' }: { children: ReactNode; className?: string }) {
  const deMarco = useContext(RanuraAcciones);
  const marca = useRef<HTMLElement | null>(null);
  const [arriba, setArriba] = useState<{ form?: string; ranura: HTMLElement } | null>(null);
  useLayoutEffect(() => {
    const el = marca.current;
    if (!el) return;
    const padre = el.parentElement;
    const esPrincipal = !!padre && (padre.classList.contains('modal') || (padre.tagName === 'FORM' && !!padre.parentElement?.classList.contains('modal')));
    if (!esPrincipal) return;
    // Ventanas propias (sin MarcoModal): su cabeza trae su propia ranura.
    const ranura = deMarco ?? el.closest('.modal')?.querySelector<HTMLElement>('.modal-cabeza .modal-ranura') ?? null;
    if (!ranura) return;
    // Un botón de enviar fuera de su <form> lo sigue enviando con el atributo form.
    const form = padre.closest('form');
    if (form && !form.id) form.id = `form-modal-${++siguienteForm}`;
    setArriba(a => (a && a.ranura === ranura && a.form === (form?.id || undefined) ? a : { ranura, form: form?.id || undefined }));
  }, [deMarco]);
  if (!arriba) {
    return <div ref={n => { marca.current = n; }} className={`acciones ${className}`.trim()}>{children}</div>;
  }
  const hijos: ReactNode[] = [];
  Children.toArray(children).forEach(c => {
    if (!isValidElement(c)) { hijos.push(c); return; }
    const props = c.props as { type?: string; children?: ReactNode };
    if (c.type === 'button' && props.type !== 'submit' && props.children === 'Cancelar') return;
    if (c.type === 'button' && props.type === 'submit' && typeof props.children === 'string' && !/…$/.test(props.children) && !/ y cerrar$/i.test(props.children)) {
      const texto = `${props.children} y cerrar`;
      hijos.push(cloneElement(c as ReactElement<{ form?: string; children?: ReactNode }>, {
        ...(arriba.form ? { form: arriba.form } : {}),
        children: texto
      }));
      return;
    }
    hijos.push(props.type === 'submit' && arriba.form ? cloneElement(c as ReactElement<{ form?: string }>, { form: arriba.form }) : c);
  });
  return (
    <>
      <span ref={n => { marca.current = n; }} hidden />
      {createPortal(<div className={`acciones acciones-arriba ${className}`.trim()}>{hijos}</div>, arriba.ranura)}
    </>
  );
}

/** Lo mínimo de un elemento que se revisa (así se prueba sin navegador). */
type Elemento = { closest?: (selector: string) => unknown } | null;

/**
 * Formularios de escaneo dentro de una ventana: el lector de mano termina con
 * Enter y eso "envía" su formulario. Ahí no se pregunta "¿Guardar?": solo
 * busca o agrega la pieza (CampoPieza, la entrada manual del escáner, etc.).
 */
export const SELECTOR_ESCANEO = '[data-escaneo], .entrada-lector';

/** ¿Este envío pregunta "¿Guardar?"? No al escanear ni en formularios marcados para no preguntar. */
export function preguntaAlGuardar(t: Elemento, sinConfirmarGuardar = false): boolean {
  if (sinConfirmarGuardar) return false;
  return !t?.closest?.(`[data-sin-confirmar-guardar], ${SELECTOR_ESCANEO}`);
}

/** Cambios en un campo de la ventana (no cuentan los buscadores ni la entrada del lector). */
function esCambio(e: SyntheticEvent): boolean {
  const t = e.target as HTMLElement;
  if (!(t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement)) return false;
  if (t instanceof HTMLInputElement && t.type === 'search') return false;
  return !t.closest('.entrada-lector, [data-sin-confirmar]');
}

export function MarcoModal({ titulo, onCerrar, enviando, children, onEnviar, clase, sinCerrar = false, sinConfirmar = false, sinConfirmarGuardar = false }: {
  titulo: string;
  /** No preguntar "¿Guardar?" al enviar (p. ej. búsquedas). */
  sinConfirmarGuardar?: boolean;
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
  // Guardar pide confirmación (cualquier formulario de la ventana), salvo al escanear.
  const alEnviar = (e: FormEvent) => {
    if (!preguntaAlGuardar(e.target as Elemento, sinConfirmarGuardar)) return;
    if (!window.confirm(PREGUNTA_GUARDAR)) { e.preventDefault(); e.stopPropagation(); }
  };
  // ¿La ventana captura algo? (tiene formulario): entonces "Cerrar sin guardar".
  const caja = useRef<HTMLElement | null>(null);
  const [captura, setCaptura] = useState(Boolean(onEnviar));
  useLayoutEffect(() => {
    const hay = Boolean(onEnviar) || Boolean(caja.current?.querySelector('form:not([data-sin-confirmar-guardar])'));
    if (hay !== captura) setCaptura(hay);
  });
  const [ranura, setRanura] = useState<HTMLElement | null>(null);
  const cerrarRef = useRef(cerrar);
  cerrarRef.current = cerrar;
  useAltoVisible();
  useEffect(() => {
    const alTeclear = (e: KeyboardEvent) => e.key === 'Escape' && !enviando && !sinCerrar && cerrarRef.current();
    window.addEventListener('keydown', alTeclear);
    return () => window.removeEventListener('keydown', alTeclear);
  }, [enviando, sinCerrar]);
  const cabeza = (
    <div className="modal-cabeza">
      <h2>{titulo}</h2>
      <div className="modal-cabeza-botones">
        <div className="modal-ranura" ref={setRanura} />
        {!sinCerrar && (
          <button type="button" className="btn" onClick={cerrar} disabled={enviando}>{captura ? 'Cerrar sin guardar' : 'Cerrar'}</button>
        )}
      </div>
    </div>
  );
  return (
    <div className="modal-fondo">
      <RanuraAcciones.Provider value={ranura}>
        {onEnviar ? (
          <form ref={n => { caja.current = n; }} className={`modal${clase ? ' ' + clase : ''}`} role="dialog" aria-modal="true" aria-label={titulo} onSubmitCapture={alEnviar} onSubmit={onEnviar} noValidate onInput={alCambiar} onChange={alCambiar} onClickCapture={alClic}>
            {cabeza}
            {children}
          </form>
        ) : (
          <div ref={n => { caja.current = n; }} className={`modal${clase ? ' ' + clase : ''}`} role="dialog" aria-modal="true" aria-label={titulo} onSubmitCapture={alEnviar} onInput={alCambiar} onChange={alCambiar} onClickCapture={alClic}>
            {cabeza}
            {children}
          </div>
        )}
      </RanuraAcciones.Provider>
    </div>
  );
}

/**
 * Alto que de verdad se ve (sin el teclado del celular): --alto-visible,
 * --vv-arriba y --barra-alto en <html>, desde visualViewport. Las ventanas lo usan en lugar
 * de 100vh para que el campo y Guardar sigan a la vista con el teclado abierto.
 */
let ventanasAbiertas = 0;
export function useAltoVisible() {
  useEffect(() => {
    const vv = typeof window !== 'undefined' ? window.visualViewport : null;
    if (!vv) return;
    const raiz = document.documentElement;
    const medir = () => {
      raiz.style.setProperty('--alto-visible', `${Math.round(vv.height)}px`);
      raiz.style.setProperty('--vv-arriba', `${Math.round(vv.offsetTop)}px`);
      // La barra de arriba tapa las ventanas que se abren dentro del panel de Vitrinas.
      const barra = document.querySelector('header.barra');
      if (barra) raiz.style.setProperty('--barra-alto', `${Math.round(barra.getBoundingClientRect().height)}px`);
    };
    ventanasAbiertas++;
    medir();
    vv.addEventListener('resize', medir);
    vv.addEventListener('scroll', medir);
    return () => {
      vv.removeEventListener('resize', medir);
      vv.removeEventListener('scroll', medir);
      if (--ventanasAbiertas === 0) ['--alto-visible', '--vv-arriba', '--barra-alto'].forEach(v => raiz.style.removeProperty(v));
    };
  }, []);
}

/**
 * Corre lo que guarda un botón. Con la persona de una pantalla personal, a su
 * nombre sin preguntar; si no, como una acción (pregunta una vez). Regresa el
 * error para mostrar (null si salió bien o si se canceló "¿Quién hace esto?").
 */
export async function correrEnvio(persona: Actor | null, f: () => Promise<string | null>): Promise<string | null> {
  const correr = persona ? conIdentidad(persona, f) : enAccion(f);
  const err = await correr.catch((e: unknown) => (e instanceof SinIdentificar ? null : String((e as Error)?.message ?? e)));
  return err && (persona || !accionCancelada()) ? err : null;
}

export function useEnvio() {
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const persona = useContext(PersonaIdentificada);
  async function enviar(f: () => Promise<string | null>) {
    setError(null);
    setEnviando(true);
    // Una acción: con la cuenta compartida de Staff se pregunta quién la hace
    // una sola vez, en la primera escritura (datos/identidad.ts). En una
    // pantalla personal ya se sabe quién es: va a su nombre sin preguntar.
    const err = await correrEnvio(persona, f);
    setEnviando(false);
    if (err) setError(err);
  }
  return { enviando, error, setError, enviar };
}
