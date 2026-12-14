// Impresión de tickets (venta, corte, saldo a favor) en papel de 58 u 80 mm.
// Cada vez que se imprime se pregunta el papel (58 u 80 mm); la última
// elección queda marcada para la siguiente vez en este equipo.
//
// El ticket se imprime en un marco aparte que solo contiene el ticket, con
// una hoja exactamente del ancho del papel y del alto del ticket. Antes se
// imprimía la página completa (todo el sistema, ancho de pantalla) con
// `size: 80mm auto`, que el navegador no acepta: salía en hoja carta y la
// impresora la encogía hasta el rollo, por eso la letra salía diminuta.
import type { AnchoTicket } from './Ticket';

const CLAVE_ANCHO = 'brillo.anchoTicket';

export function anchoGuardado(): AnchoTicket {
  try {
    return localStorage.getItem(CLAVE_ANCHO) === '80' ? 80 : 58;
  } catch {
    return 58;
  }
}

export function guardarAncho(a: AnchoTicket) {
  try {
    localStorage.setItem(CLAVE_ANCHO, String(a));
  } catch {
    /* noop */
  }
}

// Ajuste del ticket de 80 mm (por equipo): tamaño de letra y margen a los lados.
// Algunas impresoras de 80 mm encogen la hoja; con esto se calibra desde la caja.
// v2: el margen anterior (2 mm) cortaba la primera letra en algunas impresoras.
const CLAVE_AJUSTE = 'brillo.ajusteTicket80.v2';
export interface Ajuste80 { letra: number; margen: number }
// 80 mm de papel con 72 mm de área impresa: 4 mm a cada lado.
export const AJUSTE_80_INICIAL: Ajuste80 = { letra: 125, margen: 4 };
export function ajusteGuardado(): Ajuste80 {
  try {
    const a = JSON.parse(localStorage.getItem(CLAVE_AJUSTE) || 'null');
    if (a && Number.isFinite(a.letra) && Number.isFinite(a.margen)) return { letra: Math.min(200, Math.max(80, a.letra)), margen: Math.min(10, Math.max(0, a.margen)) };
  } catch { /* noop */ }
  return AJUSTE_80_INICIAL;
}
function guardarAjuste(a: Ajuste80) {
  try { localStorage.setItem(CLAVE_AJUSTE, JSON.stringify(a)); } catch { /* noop */ }
}
/** CSS del ticket de 80 mm con el ajuste (ancho = papel menos márgenes). */
export function cssAjuste80(a: Ajuste80): string {
  return `.ticket:not(.t58) { width: ${80 - 2 * a.margen}mm !important; padding: 0 !important; margin: 0 ${a.margen}mm !important; font-size: ${(14 * a.letra / 100).toFixed(1)}px !important; }`;
}

const PX_A_MM = 25.4 / 96;

/** Alto de la hoja (mm) para un ticket, con margen para el corte y espacio para que quede vertical. */
export function altoHojaMm(altoPx: number, ancho: AnchoTicket): number {
  return Math.max(Math.ceil(altoPx * PX_A_MM) + 6, ancho + 20);
}

/** El ticket que está listo para imprimirse (el último con contenido). */
function ticketParaImprimir(): HTMLElement | null {
  const listos = [...document.querySelectorAll<HTMLElement>('.ticket-impresion')].filter(e => e.querySelector('.ticket'));
  return listos[listos.length - 1] ?? null;
}

function cargadas(doc: Document): Promise<void> {
  const imgs = [...doc.images].filter(i => !i.complete);
  // También las hojas de estilo que no se pudieron copiar como texto: sin
  // esperarlas, el ticket salía sin formato (otra letra, importes pegados
  // al texto) y con el alto mal medido (cortado arriba).
  const hojas = [...doc.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]')].filter(l => !l.sheet);
  const esperar = [
    ...imgs.map(i => new Promise<void>(r => { i.onload = i.onerror = () => r(); })),
    ...hojas.map(l => new Promise<void>(r => { l.onload = l.onerror = () => r(); }))
  ];
  // Por si alguna nunca avisa: máximo 3 segundos.
  return Promise.race([Promise.all(esperar).then(() => undefined), new Promise<void>(r => setTimeout(r, 3000))]);
}

/** Los estilos de BRILLO como texto (así el ticket ya trae su formato al instante). */
function estilosComoTexto(): string {
  const partes: string[] = [];
  for (const hoja of [...document.styleSheets]) {
    try {
      partes.push(`<style>${[...hoja.cssRules].map(r => r.cssText).join('\n')}</style>`);
    } catch {
      // Hoja de otro sitio (no se puede leer): se enlaza y se espera a que cargue.
      if (hoja.href) partes.push(`<link rel="stylesheet" href="${hoja.href}">`);
    }
  }
  return partes.join('');
}

/**
 * Pregunta en qué papel se imprime (58 u 80 mm). Resuelve con el ancho
 * elegido, o null si se cancela. La opción usada la última vez queda
 * marcada para que baste con Enter.
 */
export function preguntarAncho(): Promise<AnchoTicket | null> {
  return new Promise(resolve => {
    const previo = document.activeElement as HTMLElement | null;
    const fondo = document.createElement('div');
    fondo.className = 'modal-fondo pregunta-papel';
    fondo.innerHTML = `
      <div class="modal modal-papel" role="dialog" aria-modal="true" aria-labelledby="titulo-papel">
        <h2 id="titulo-papel">¿En qué papel lo imprimo?</h2>
        <div class="opciones-papel">
          <button type="button" class="btn" data-ancho="58"><strong>58 mm</strong><span>Impresora angosta</span></button>
          <button type="button" class="btn" data-ancho="80"><strong>80 mm</strong><span>Impresora ancha</span></button>
        </div>
        <details class="ajuste-80">
          <summary>Ajustar el ticket de 80 mm (letra y margen)</summary>
          <p class="muted small">Si sale chiquito o con mucho margen, sube la letra y baja el margen. Se guarda en este equipo.</p>
          <div class="fila-ajuste"><span>Letra</span><button type="button" class="btn mini" data-ajuste="letra:-10">A−</button><strong data-valor="letra"></strong><button type="button" class="btn mini" data-ajuste="letra:10">A+</button></div>
          <div class="fila-ajuste"><span>Margen a los lados</span><button type="button" class="btn mini" data-ajuste="margen:-1">−</button><strong data-valor="margen"></strong><button type="button" class="btn mini" data-ajuste="margen:1">+</button></div>
          <button type="button" class="btn mini" data-ajuste="reiniciar">Volver a lo normal</button>
        </details>
        <div class="acciones"><button type="button" class="btn" data-cancelar>Cancelar</button></div>
      </div>`;
    const ultimo = anchoGuardado();
    let ajuste = ajusteGuardado();
    const pintar = () => {
      const l = fondo.querySelector('[data-valor="letra"]'); if (l) l.textContent = `${ajuste.letra}%`;
      const m = fondo.querySelector('[data-valor="margen"]'); if (m) m.textContent = `${ajuste.margen} mm`;
    };
    fondo.querySelectorAll<HTMLButtonElement>('[data-ajuste]').forEach(b => b.addEventListener('click', () => {
      const v = b.dataset.ajuste!;
      if (v === 'reiniciar') ajuste = AJUSTE_80_INICIAL;
      else {
        const [k, d] = v.split(':') as ['letra' | 'margen', string];
        const n = ajuste[k] + Number(d);
        ajuste = { ...ajuste, [k]: k === 'letra' ? Math.min(200, Math.max(80, n)) : Math.min(10, Math.max(0, n)) };
      }
      guardarAjuste(ajuste);
      pintar();
    }));
    pintar();
    const fin = (a: AnchoTicket | null) => {
      window.removeEventListener('keydown', tecla, true);
      fondo.remove();
      previo?.focus?.();
      if (a) guardarAncho(a);
      resolve(a);
    };
    const tecla = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.stopPropagation(); e.preventDefault(); fin(null); }
      else if (e.key === '5') fin(58);
      else if (e.key === '8') fin(80);
    };
    fondo.querySelectorAll<HTMLButtonElement>('[data-ancho]').forEach(b => {
      const a = Number(b.dataset.ancho) as AnchoTicket;
      if (a === ultimo) { b.classList.add('primario'); b.setAttribute('aria-label', `${a} milímetros (la última vez)`); }
      b.addEventListener('click', () => fin(a));
    });
    fondo.querySelector('[data-cancelar]')?.addEventListener('click', () => fin(null));
    fondo.addEventListener('click', e => { if (e.target === fondo) fin(null); });
    window.addEventListener('keydown', tecla, true);
    document.body.appendChild(fondo);
    fondo.querySelector<HTMLButtonElement>(`[data-ancho="${ultimo}"]`)?.focus();
  });
}

/**
 * Imprime el ticket que está listo. Antes pregunta el papel (58 u 80 mm),
 * salvo que se pase `ancho` ya elegido. El parámetro que recibían antes las
 * pantallas ya no decide el papel: siempre se pregunta.
 */
export async function imprimirTicket(_sugerido?: AnchoTicket): Promise<void> {
  // Se copia el ticket ANTES de preguntar: varias pantallas lo quitan en cuanto se manda a imprimir.
  const origen = ticketParaImprimir();
  if (!origen) { window.print(); return; }
  const html = origen.innerHTML;
  const ancho = await preguntarAncho();
  if (!ancho) return;
  imprimirEn(ancho, html);
}

function imprimirEn(ancho: AnchoTicket, html: string) {

  const marco = document.createElement('iframe');
  marco.setAttribute('aria-hidden', 'true');
  marco.tabIndex = -1;
  marco.style.cssText = 'position:fixed;left:-10000px;top:0;width:600px;height:400px;border:0;visibility:hidden;';
  document.body.appendChild(marco);
  const win = marco.contentWindow;
  const doc = marco.contentDocument;
  if (!win || !doc) { marco.remove(); window.print(); return; }

  const estilos = estilosComoTexto();
  doc.open();
  doc.write(`<!doctype html><html lang="es-MX"><head><meta charset="utf-8"><base href="${document.baseURI}">${estilos}
<style id="hoja-ticket">
  html, body { margin: 0; padding: 0; background: #fff; }
  body > .ticket-impresion { display: block !important; position: static !important; }
</style></head><body class="${document.body.className}"><div class="ticket-impresion">${html}</div></body></html>`);
  doc.close();

  let hecho = false;
  const quitar = () => { if (!hecho) { hecho = true; setTimeout(() => marco.remove(), 500); } };

  void cargadas(doc).then(() => new Promise<void>(r => win.requestAnimationFrame(() => r()))).then(() => {
    const ticket = doc.querySelector<HTMLElement>('.ticket');
    doc.querySelectorAll('.ticket').forEach(t => t.classList.toggle('t58', ancho === 58));
    const hoja0 = doc.getElementById('hoja-ticket');
    if (hoja0 && ancho === 80) hoja0.textContent += `\n  ${cssAjuste80(ajusteGuardado())}`;
    const alto = ticket ? ticket.getBoundingClientRect().height : 0;
    const hoja = doc.getElementById('hoja-ticket');
    if (hoja) {
      hoja.textContent += `
  @page { size: ${ancho}mm ${altoHojaMm(alto, ancho)}mm; margin: 0; }
  @media print { html, body { width: ${ancho}mm; } }`;
    }
    win.addEventListener('afterprint', quitar);
    win.focus();
    win.print();
    setTimeout(quitar, 60000);
  });
}
