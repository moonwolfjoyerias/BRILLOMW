// Escanear el QR de una etiqueta con la cámara (tablet, celular o la cámara
// de la PC). Usa el lector del navegador cuando lo tiene (Chrome en Android
// y Mac) y, si no, jsQR (Windows, iPad/iPhone), que se carga solo al abrir
// la cámara. El lector de mano tipo teclado sigue funcionando igual.
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { sonar } from '../caja/sonidos';
import { ControlEscaneoSeguido, TIEMPO_ERROR_SEGUIDO_MS, validarExistenciaCorregida } from './seguido';

type Leer = (video: HTMLVideoElement) => Promise<string | null>;
export type CorreccionExistenciaSeguida = {
  stock: number;
  guardar: (cantidad: number) => Promise<string | null>;
};
type VarianteSeguida = { id: string; nombre: string; stock?: number; corregirExistencia?: CorreccionExistenciaSeguida };
export type ResultadoSeguido =
  | { ok: true; nombre: string; detalle?: string; foto?: string; variantes?: VarianteSeguida[]; corregirExistencia?: CorreccionExistenciaSeguida;
      /** Muestra "Otra talla o medida" (también en productos de una sola variante). */
      otraTalla?: boolean }
  | { ok: false; error: string };
export interface ModoSeguido {
  resolver: (texto: string) => ResultadoSeguido | Promise<ResultadoSeguido>;
  /** `talla`: lo escrito en "Otra talla o medida" (entonces no hay varianteId). */
  onConfirmar: (texto: string, varianteId?: string, talla?: string) => void;
}

interface DetectorNativo { detect(v: HTMLVideoElement): Promise<{ rawValue: string }[]> }
interface ClaseDetector {
  new (o: { formats: string[] }): DetectorNativo;
  getSupportedFormats(): Promise<string[]>;
}

async function crearLector(): Promise<Leer> {
  const Nativo = (window as unknown as { BarcodeDetector?: ClaseDetector }).BarcodeDetector;
  if (Nativo) {
    try {
      const formatos = await Nativo.getSupportedFormats();
      if (formatos.includes('qr_code')) {
        const d = new Nativo({ formats: ['qr_code', ...formatos.filter(f => f === 'code_128')] });
        return async v => (await d.detect(v))[0]?.rawValue ?? null;
      }
    } catch {
      /* se usa jsQR */
    }
  }
  const { default: jsQR } = await import('jsqr');
  const lienzo = document.createElement('canvas');
  const ctx = lienzo.getContext('2d', { willReadFrequently: true })!;
  return async v => {
    if (!v.videoWidth) return null;
    const escala = Math.min(1, 720 / Math.max(v.videoWidth, v.videoHeight));
    lienzo.width = Math.round(v.videoWidth * escala);
    lienzo.height = Math.round(v.videoHeight * escala);
    ctx.drawImage(v, 0, 0, lienzo.width, lienzo.height);
    const img = ctx.getImageData(0, 0, lienzo.width, lienzo.height);
    return jsQR(img.data, img.width, img.height, { inversionAttempts: 'attemptBoth' })?.data ?? null;
  };
}

function mensajeDeError(e: unknown): string {
  const n = (e as { name?: string })?.name;
  if (n === 'NotAllowedError' || n === 'SecurityError') return 'No hay permiso para usar la cámara. Permítelo en el candado de la barra de direcciones y vuelve a intentar.';
  if (n === 'NotFoundError' || n === 'OverconstrainedError') return 'Este equipo no tiene cámara disponible.';
  if (n === 'NotReadableError') return 'La cámara la está usando otra aplicación. Ciérrala y vuelve a intentar.';
  return 'No se pudo abrir la cámara.';
}

export function EscanerQR({ titulo = 'Escanear etiqueta', onCodigo, onCerrar, conEntrada = false, seguido }: {
  titulo?: string;
  onCodigo: (texto: string) => void;
  onCerrar: () => void;
  /** Debajo de la cámara, una entrada para escanear con el lector (pistola) o escribir el código. */
  conEntrada?: boolean;
  seguido?: ModoSeguido;
}) {
  const [texto, setTexto] = useState('');
  const video = useRef<HTMLVideoElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [listo, setListo] = useState(false);
  const [confirmacion, setConfirmacion] = useState<{ codigo: string; resultado: ResultadoSeguido } | null>(null);
  const [escaneadas, setEscaneadas] = useState(0);
  const [correccion, setCorreccion] = useState<{ codigo: string; varianteId?: string; accion: CorreccionExistenciaSeguida } | null>(null);
  const [cantidadCorreccion, setCantidadCorreccion] = useState('1');
  const [errorCorreccion, setErrorCorreccion] = useState<string | null>(null);
  const [guardandoCorreccion, setGuardandoCorreccion] = useState(false);
  const alCodigo = useRef(onCodigo);
  alCodigo.current = onCodigo;
  const modoSeguido = useRef(seguido);
  modoSeguido.current = seguido;
  const control = useRef<ControlEscaneoSeguido | null>(null);
  if (seguido && !control.current) control.current = new ControlEscaneoSeguido();
  const temporizadorError = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Esc cierra solo el escáner (no el formulario de abajo).
  useEffect(() => {
    const alTeclear = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      onCerrar();
    };
    document.addEventListener('keydown', alTeclear, true);
    return () => document.removeEventListener('keydown', alTeclear, true);
  }, [onCerrar]);

  useEffect(() => {
    let vivo = true;
    let flujo: MediaStream | null = null;
    let cuadro = 0;
    (async () => {
      if (!navigator.mediaDevices?.getUserMedia) {
        setError('Este navegador no deja usar la cámara aquí (se necesita la página con https).');
        return;
      }
      try {
        flujo = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
          audio: false
        });
      } catch (e) {
        if (vivo) setError(mensajeDeError(e));
        return;
      }
      if (!vivo || !video.current) return flujo.getTracks().forEach(t => t.stop());
      video.current.srcObject = flujo;
      await video.current.play().catch(() => {});
      const leer = await crearLector();
      if (!vivo) return;
      setListo(true);
      let ultimo = 0;
      let ocupado = false;
      const paso = async (t: number) => {
        if (!vivo) return;
        cuadro = requestAnimationFrame(paso);
        if (ocupado || t - ultimo < 120 || !video.current || confirmacionRef.current) return;
        ultimo = t;
        ocupado = true;
        try {
          let texto: string | null;
          try {
            texto = (await leer(video.current))?.trim() || null;
          } catch {
            return;
          }
          if (!vivo) return;
          const modo = modoSeguido.current;
          if (modo) {
            const controlActual = control.current!;
            const codigo = controlActual.detectar(texto || null, t);
            if (codigo) {
              let resultado: ResultadoSeguido;
              try {
                resultado = await modo.resolver(codigo);
              } catch (e) {
                const detalle = e instanceof Error ? ` ${e.message}` : '';
                resultado = { ok: false, error: `No se pudo revisar la pieza.${detalle}` };
              }
              if (!vivo) return;
              setConfirmacion({ codigo, resultado });
              if (!resultado.ok) {
                controlActual.esperarError(codigo, t);
                temporizadorError.current = setTimeout(() => {
                  const reanudado = controlActual.reanudarError(performance.now());
                  if (reanudado) setConfirmacion(actual => actual?.codigo === reanudado ? null : actual);
                  temporizadorError.current = null;
                }, TIEMPO_ERROR_SEGUIDO_MS);
              }
            }
          } else if (texto) {
            vivo = false;
            navigator.vibrate?.(80);
            alCodigo.current(texto);
          }
        } catch {
          /* cuadro ilegible: se intenta con el siguiente */
        } finally {
          ocupado = false;
        }
      };
      cuadro = requestAnimationFrame(paso);
    })();
    return () => {
      vivo = false;
      cancelAnimationFrame(cuadro);
      if (temporizadorError.current) clearTimeout(temporizadorError.current);
      control.current?.terminar();
      flujo?.getTracks().forEach(t => t.stop());
    };
  }, []);

  const confirmacionRef = useRef(confirmacion);
  confirmacionRef.current = confirmacion;

  function continuar(codigo: string, varianteId?: string, talla?: string) {
    const modo = modoSeguido.current;
    const controlActual = control.current;
    if (!modo || !controlActual) return;
    if (temporizadorError.current) { clearTimeout(temporizadorError.current); temporizadorError.current = null; }
    if (!controlActual.confirmar(codigo)) return;
    modo.onConfirmar(codigo, varianteId, talla);
    setOtra(null);
    sonar('aceptado');
    try { navigator.vibrate?.(60); } catch { /* el dispositivo no admite vibración */ }
    setEscaneadas(controlActual.escaneadas);
    setConfirmacion(null);
  }

  function rechazar(codigo: string) {
    setOtra(null);
    control.current?.rechazar(codigo);
    setConfirmacion(null);
  }

  function abrirCorreccion(codigo: string, accion: CorreccionExistenciaSeguida, varianteId?: string) {
    setCantidadCorreccion(String(Math.max(1, accion.stock + 1)));
    setErrorCorreccion(null);
    setCorreccion({ codigo, varianteId, accion });
  }

  async function guardarCorreccion() {
    if (!correccion) return;
    const cantidad = Number(cantidadCorreccion);
    const invalid = validarExistenciaCorregida(cantidad);
    if (invalid) {
      setErrorCorreccion(invalid);
      return;
    }
    setGuardandoCorreccion(true);
    setErrorCorreccion(null);
    const err = await correccion.accion.guardar(cantidad);
    setGuardandoCorreccion(false);
    if (err) { setErrorCorreccion(err); return; }
    setConfirmacion(actual => actual?.codigo === correccion.codigo && actual.resultado.ok
      ? {
          ...actual,
          resultado: {
            ...actual.resultado,
            corregirExistencia: actual.resultado.corregirExistencia ? { ...actual.resultado.corregirExistencia, stock: cantidad } : undefined,
            detalle: `${actual.resultado.detalle ? `${actual.resultado.detalle} · ` : ''}Existencia corregida a ${cantidad}`,
            variantes: correccion.varianteId ? actual.resultado.variantes?.map(v => v.id === correccion.varianteId
              ? { ...v, stock: cantidad, corregirExistencia: undefined }
              : v) : actual.resultado.variantes
          }
        }
      : actual);
    setCorreccion(null);
  }

  // "Otra talla o medida" de la pieza que se está confirmando (código → lo escrito).
  const [otra, setOtra] = useState<{ codigo: string; texto: string } | null>(null);
  const otraAbierta = !!confirmacion && otra?.codigo === confirmacion.codigo;
  const accionExistencia = confirmacion?.resultado.ok ? confirmacion.resultado.corregirExistencia : undefined;

  return createPortal(
    <div className="modal-fondo escaner-fondo">
      <div className="modal escaner" role="dialog" aria-modal="true" aria-label={titulo}>
        <div className="modal-cabeza">
          <h2>{titulo}</h2>
          {seguido ? (
            <div className="escaner-seguido-resumen">
              <strong aria-live="polite">Escaneadas: {escaneadas}</strong>
              <button type="button" className="btn primario" onClick={() => { control.current?.terminar(); onCerrar(); }}>Terminar</button>
            </div>
          ) : <button type="button" className="btn" onClick={onCerrar}>Cerrar</button>}
        </div>
        {error ? (
          <p className="error">{error}</p>
        ) : (
          <>
            <div className="escaner-cuadro">
              <video ref={video} playsInline muted />
              <span className="escaner-mira" aria-hidden="true" />
              {confirmacion && (
                <div className="escaner-seguido-tarjeta" role="group" aria-label={confirmacion.resultado.ok ? 'Confirmar pieza' : 'Resultado del escaneo'}>
                  {confirmacion.resultado.ok ? (
                    <>
                      {confirmacion.resultado.foto
                        ? <img className="escaner-seguido-foto" src={confirmacion.resultado.foto} alt="" />
                        : <span className="escaner-seguido-foto sin-foto" aria-hidden="true" />}
                      <div className="escaner-seguido-datos">
                        <strong>{confirmacion.resultado.nombre}</strong>
                        {confirmacion.resultado.detalle && <span>{confirmacion.resultado.detalle}</span>}
                      </div>
                      {confirmacion.resultado.variantes?.length ? (
                        <div className="escaner-seguido-opciones">
                          {confirmacion.resultado.variantes.map(v => (
                            <button type="button" className="btn primario" key={v.id} onClick={() => v.stock === 0 && v.corregirExistencia
                              ? abrirCorreccion(confirmacion.codigo, v.corregirExistencia, v.id)
                              : continuar(confirmacion.codigo, v.id)}>
                              {v.nombre}{v.stock === 0 ? ' · Existencia 0' : ''}
                            </button>
                          ))}
                        </div>
                      ) : (
                        <>
                          {accionExistencia?.stock === 0 && (
                            <button type="button" className="btn" onClick={() => abrirCorreccion(confirmacion.codigo, accionExistencia)}>
                              Corregir existencia (actual 0)
                            </button>
                          )}
                          {accionExistencia && accionExistencia.stock > 0 && (
                            <span className="escaner-seguido-corregida">Existencia corregida: {accionExistencia.stock}</span>
                          )}
                          <div className="escaner-seguido-acciones">
                            <button type="button" className="btn primario" onClick={() => continuar(confirmacion.codigo)}>Sí</button>
                            <button type="button" className="btn" onClick={() => rechazar(confirmacion.codigo)}>No</button>
                          </div>
                        </>
                      )}
                      {confirmacion.resultado.otraTalla && (otraAbierta ? (
                        <form className="escaner-seguido-otra" onSubmit={e => { e.preventDefault(); const t = otra!.texto.trim(); if (t) continuar(confirmacion.codigo, undefined, t); }}>
                          <input value={otra!.texto} onChange={e => setOtra({ codigo: confirmacion.codigo, texto: e.target.value })} maxLength={20} placeholder="Ej. 8, 45 cm" aria-label="Otra talla o medida" autoFocus />
                          <button type="submit" className="btn primario" disabled={!otra!.texto.trim()}>Usar</button>
                          <button type="button" className="btn" onClick={() => setOtra(null)}>Cancelar</button>
                        </form>
                      ) : (
                        <button type="button" className="btn mini escaner-seguido-otra-boton" onClick={() => setOtra({ codigo: confirmacion.codigo, texto: '' })}>Otra talla o medida</button>
                      ))}
                      {correccion?.codigo === confirmacion.codigo && (
                        <div className="escaner-seguido-correccion">
                          <label>
                            <span>Piezas que hay</span>
                            <input type="number" min={0} inputMode="numeric" value={cantidadCorreccion} onChange={e => setCantidadCorreccion(e.target.value)} autoFocus />
                          </label>
                          {errorCorreccion && <p className="error" role="alert">{errorCorreccion}</p>}
                          <button type="button" className="btn primario" disabled={guardandoCorreccion} onClick={() => void guardarCorreccion()}>
                            {guardandoCorreccion ? 'Guardando…' : 'Guardar existencia'}
                          </button>
                          <button type="button" className="btn" disabled={guardandoCorreccion} onClick={() => setCorreccion(null)}>Cancelar</button>
                        </div>
                      )}
                    </>
                  ) : (
                    <p className="escaner-seguido-error" role="status">{confirmacion.resultado.error}</p>
                  )}
                </div>
              )}
            </div>
            <p className="muted small centro">{listo ? seguido ? 'Acerca cada etiqueta al recuadro y confirma la pieza.' : 'Acerca el QR de la etiqueta al recuadro.' : 'Abriendo la cámara…'}</p>
          </>
        )}
        {conEntrada && (
          <form className="campo entrada-lector" onSubmit={e => { e.preventDefault(); if (texto.trim()) alCodigo.current(texto.trim()); }}>
            <span>O escanéala con el lector (o escribe el código)</span>
            <input value={texto} onChange={e => setTexto(e.target.value)} autoFocus placeholder="Escanea aquí y presiona Enter" aria-label="Código de la tarjeta" />
          </form>
        )}
      </div>
    </div>,
    document.body
  );
}

/** Botón con cámara que abre el escáner y entrega lo leído. */
export function BotonCamara({ onCodigo, titulo, etiqueta = 'Escanear con la cámara', className = 'btn', conEntrada = false, seguido }: {
  onCodigo: (texto: string) => void;
  titulo?: string;
  etiqueta?: string;
  className?: string;
  conEntrada?: boolean;
  seguido?: ModoSeguido;
}) {
  const [abierto, setAbierto] = useState(false);
  return (
    <>
      <button type="button" className={`${className} boton-camara${seguido ? ' boton-camara-seguido' : ''}`} onClick={() => setAbierto(true)} aria-label={seguido ? 'Escanear seguido' : etiqueta} title={seguido ? 'Escanear seguido' : etiqueta}>
        <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
          <path d="M4 8V5.5A1.5 1.5 0 0 1 5.5 4H8M16 4h2.5A1.5 1.5 0 0 1 20 5.5V8M20 16v2.5a1.5 1.5 0 0 1-1.5 1.5H16M8 20H5.5A1.5 1.5 0 0 1 4 18.5V16" />
          <rect x="8" y="8" width="8" height="8" rx="1" />
        </svg>
        {seguido && <span>Escanear seguido</span>}
      </button>
      {abierto && (
        <EscanerQR
          titulo={titulo}
          conEntrada={conEntrada}
          seguido={seguido}
          onCerrar={() => setAbierto(false)}
          onCodigo={t => {
            setAbierto(false);
            onCodigo(t);
          }}
        />
      )}
    </>
  );
}
