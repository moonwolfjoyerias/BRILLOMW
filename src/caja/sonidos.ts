// Sonidos de la caja (sin archivos: se generan con el navegador).
// - aceptado: la pieza pasó bien (dos tonos agudos cortos).
// - error: no se encontró el código, no pasó la pieza (tono grave).
// - advertencia: no hay inventario o hay que elegir talla/medida (dos tonos medios).
// Si el navegador no deja reproducir sonido, no pasa nada.

type Sonido = 'aceptado' | 'error' | 'advertencia';

let contexto: AudioContext | null = null;

function ctx(): AudioContext | null {
  try {
    const AC = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return null;
    contexto ??= new AC();
    if (contexto.state === 'suspended') void contexto.resume();
    return contexto;
  } catch {
    return null;
  }
}

function tono(c: AudioContext, frecuencia: number, inicio: number, duracion: number, tipo: OscillatorType, volumen = 0.18) {
  const o = c.createOscillator();
  const g = c.createGain();
  o.type = tipo;
  o.frequency.value = frecuencia;
  const t0 = c.currentTime + inicio;
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(volumen, t0 + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + duracion);
  o.connect(g).connect(c.destination);
  o.start(t0);
  o.stop(t0 + duracion + 0.02);
}

export function sonar(s: Sonido) {
  const c = ctx();
  if (!c) return;
  if (s === 'aceptado') {
    tono(c, 1320, 0, 0.08, 'sine');
    tono(c, 1760, 0.09, 0.1, 'sine');
  } else if (s === 'error') {
    tono(c, 196, 0, 0.18, 'square', 0.12);
    tono(c, 147, 0.2, 0.28, 'square', 0.12);
  } else {
    tono(c, 880, 0, 0.14, 'triangle', 0.22);
    tono(c, 660, 0.18, 0.18, 'triangle', 0.22);
  }
}
