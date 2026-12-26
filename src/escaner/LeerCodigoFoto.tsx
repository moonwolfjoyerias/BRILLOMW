// Botón "Leer código de una foto" (Vitrinas → Agregar y Revisión del inventario).
// Abre la galería, lee el QR/código con el lector del navegador
// (BarcodeDetector) o, si no hay, jsQR. Si no lo encuentra, muestra la foto
// para acercarla y moverla (pellizcar o rueda) y leer solo lo visible.
// La foto NO se sube ni se guarda: se lee en el aparato y se descarta.
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { TEXTO_NO_SE_PUDO_LEER, areaVisible, ajustarRect, leerPixeles, lectorJsQR, medidasReducidas, type Rect } from './leerFoto';

interface DetectorImagen { detect(v: CanvasImageSource): Promise<{ rawValue: string }[]> }
interface ClaseDetector { new (o: { formats: string[] }): DetectorImagen; getSupportedFormats(): Promise<string[]> }

let detector: Promise<DetectorImagen | null> | null = null;
/** El mismo lector que la cámara: BarcodeDetector del navegador si existe (QR y code 128). */
function detectorNativo(): Promise<DetectorImagen | null> {
  detector ??= (async () => {
    const Nativo = (window as unknown as { BarcodeDetector?: ClaseDetector }).BarcodeDetector;
    if (!Nativo) return null;
    try {
      const formatos = await Nativo.getSupportedFormats();
      return formatos.includes('qr_code') ? new Nativo({ formats: ['qr_code', ...formatos.filter(f => f === 'code_128')] }) : null;
    } catch { return null; }
  })();
  return detector;
}

/** Lee una parte de la foto original (en px de la foto), dibujada a 2000 px como máximo. */
async function leerRegion(foto: ImageBitmap, r: Rect): Promise<string | null> {
  const m = medidasReducidas(r.w, r.h);
  const lienzo = document.createElement('canvas');
  lienzo.width = m.width; lienzo.height = m.height;
  const ctx = lienzo.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(foto, r.x, r.y, r.w, r.h, 0, 0, m.width, m.height);
  const nativo = await detectorNativo();
  if (nativo) {
    try {
      const t = (await nativo.detect(lienzo))[0]?.rawValue?.trim();
      if (t) return t;
    } catch { /* se intenta con jsQR */ }
  }
  return leerPixeles(ctx.getImageData(0, 0, m.width, m.height), await lectorJsQR());
}

export function BotonLeerFoto({ onCodigo, className = 'btn' }: { onCodigo: (texto: string) => void; className?: string }) {
  const entrada = useRef<HTMLInputElement>(null);
  const [leyendo, setLeyendo] = useState(false);
  const [visor, setVisor] = useState<ImageBitmap | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function alElegir(archivo: File | undefined) {
    if (entrada.current) entrada.current.value = ''; // la misma foto se puede volver a elegir
    if (!archivo) return;
    setLeyendo(true); setError(null);
    let foto: ImageBitmap | null = null;
    try {
      foto = await createImageBitmap(archivo);
      const codigo = await leerRegion(foto, { x: 0, y: 0, w: foto.width, h: foto.height });
      if (codigo) { foto.close(); onCodigo(codigo); return; }
      setVisor(foto); // no se encontró: a acercar y mover
    } catch {
      foto?.close();
      setError('No se pudo abrir esa foto. Prueba con otra.');
    } finally {
      setLeyendo(false);
    }
  }

  return (
    <>
      <button type="button" className={`${className} boton-foto-codigo`} onClick={() => entrada.current?.click()} disabled={leyendo}>
        <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
          <rect x="3.5" y="5" width="17" height="14" rx="2" /><path d="m3.5 16 5-5 4 4 3-3 5 5" /><rect x="14" y="7.5" width="4" height="4" rx=".5" />
        </svg>
        <span>{leyendo ? 'Leyendo…' : 'Leer código de una foto'}</span>
      </button>
      <input ref={entrada} type="file" accept="image/*" hidden aria-hidden="true" tabIndex={-1} onChange={e => void alElegir(e.target.files?.[0])} />
      {error && <span className="error small" role="alert">{error}</span>}
      {visor && <VisorFoto foto={visor} onCerrar={() => { visor.close(); setVisor(null); }} onCodigo={t => { visor.close(); setVisor(null); onCodigo(t); }} />}
    </>
  );
}

/** La foto para acercar (pellizcar / rueda / + −) y mover; "Leer otra vez" lee solo lo visible. */
function VisorFoto({ foto, onCerrar, onCodigo }: { foto: ImageBitmap; onCerrar: () => void; onCodigo: (t: string) => void }) {
  const vista = useRef<HTMLDivElement>(null);
  const lienzo = useRef<HTMLCanvasElement>(null);
  const reducida = medidasReducidas(foto.width, foto.height);
  const [t, setT] = useState<{ x: number; y: number; escala: number } | null>(null);
  const [leyendo, setLeyendo] = useState(false);
  const [mensaje, setMensaje] = useState(TEXTO_NO_SE_PUDO_LEER);
  const punteros = useRef(new Map<number, { x: number; y: number }>());

  // La foto reducida se dibuja una vez; al inicio cabe completa y centrada.
  useEffect(() => {
    const c = lienzo.current, v = vista.current;
    if (!c || !v) return;
    c.width = reducida.width; c.height = reducida.height;
    c.getContext('2d')!.drawImage(foto, 0, 0, reducida.width, reducida.height);
    const caja = v.getBoundingClientRect();
    const escala = Math.min(caja.width / reducida.width, caja.height / reducida.height);
    setT({ escala, x: (caja.width - reducida.width * escala) / 2, y: (caja.height - reducida.height * escala) / 2 });
  }, [foto, reducida.width, reducida.height]);

  const zoom = (factor: number, cx?: number, cy?: number) => setT(a => {
    if (!a || !vista.current) return a;
    const caja = vista.current.getBoundingClientRect();
    const px = cx ?? caja.width / 2, py = cy ?? caja.height / 2;
    const escala = Math.min(40, Math.max(0.05, a.escala * factor));
    const f = escala / a.escala;
    return { escala, x: px - (px - a.x) * f, y: py - (py - a.y) * f };
  });

  // Rueda del mouse (no pasiva, para que no se mueva la página).
  useEffect(() => {
    const v = vista.current;
    if (!v) return;
    const rueda = (e: WheelEvent) => { e.preventDefault(); const caja = v.getBoundingClientRect(); zoom(e.deltaY < 0 ? 1.15 : 1 / 1.15, e.clientX - caja.left, e.clientY - caja.top); };
    v.addEventListener('wheel', rueda, { passive: false });
    return () => v.removeEventListener('wheel', rueda);
  }, []);

  const mover = (e: React.PointerEvent) => {
    const ps = punteros.current;
    const antes = ps.get(e.pointerId);
    if (!antes || !vista.current) return;
    const caja = vista.current.getBoundingClientRect();
    if (ps.size >= 2) {
      const [a, b] = [...ps.entries()];
      const otro = a[0] === e.pointerId ? b[1] : a[1];
      const d0 = Math.hypot(antes.x - otro.x, antes.y - otro.y), d1 = Math.hypot(e.clientX - otro.x, e.clientY - otro.y);
      if (d0 > 0) zoom(d1 / d0, (e.clientX + otro.x) / 2 - caja.left, (e.clientY + otro.y) / 2 - caja.top);
    } else {
      setT(a => (a ? { ...a, x: a.x + e.clientX - antes.x, y: a.y + e.clientY - antes.y } : a));
    }
    ps.set(e.pointerId, { x: e.clientX, y: e.clientY });
  };

  async function leerOtraVez() {
    if (!t || !vista.current) return;
    setLeyendo(true);
    const caja = vista.current.getBoundingClientRect();
    const visible = areaVisible({ ancho: caja.width, alto: caja.height }, t, reducida);
    const f = foto.width / reducida.width;
    const enOriginal = ajustarRect({ x: visible.x * f, y: visible.y * f, w: visible.w * f, h: visible.h * f }, foto.width, foto.height);
    const codigo = await leerRegion(foto, enOriginal).catch(() => null);
    setLeyendo(false);
    if (codigo) onCodigo(codigo);
    else setMensaje(TEXTO_NO_SE_PUDO_LEER);
  }

  return createPortal(
    <div className="modal-fondo lector-foto-fondo">
      <div className="modal lector-foto" role="dialog" aria-modal="true" aria-label="Acercar el código de la foto">
        <div className="modal-cabeza">
          <h2>Acerca el código</h2>
          <button type="button" className="btn" onClick={onCerrar}>Cerrar</button>
        </div>
        <p className="aviso-sin-alta small lector-foto-ayuda" role="status">{mensaje}</p>
        <p className="muted small lector-foto-ayuda">Pellizca (tablet) o usa la rueda (compu) para acercar; arrastra para mover. Deja el código dentro del recuadro y toca «Leer otra vez».</p>
        <div ref={vista} className="lector-foto-vista"
          onPointerDown={e => { (e.target as HTMLElement).setPointerCapture?.(e.pointerId); punteros.current.set(e.pointerId, { x: e.clientX, y: e.clientY }); }}
          onPointerMove={mover}
          onPointerUp={e => punteros.current.delete(e.pointerId)} onPointerCancel={e => punteros.current.delete(e.pointerId)}>
          <canvas ref={lienzo} aria-label="Foto elegida" style={t ? { transform: `translate(${t.x}px, ${t.y}px) scale(${t.escala})` } : { visibility: 'hidden' }} />
          <span className="lector-foto-guia" aria-hidden="true" />
        </div>
        <div className="lector-foto-botones">
          <button type="button" className="btn" onClick={() => zoom(1 / 1.4)} aria-label="Alejar">−</button>
          <button type="button" className="btn" onClick={() => zoom(1.4)} aria-label="Acercar">+</button>
          <button type="button" className="btn primario" onClick={() => void leerOtraVez()} disabled={leyendo || !t}>{leyendo ? 'Leyendo…' : 'Leer otra vez'}</button>
        </div>
      </div>
    </div>,
    document.body
  );
}
