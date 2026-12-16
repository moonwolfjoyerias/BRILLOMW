// Avisar piezas nuevas (carrusel por el bot) y mandar el link para apartar una
// pieza. Todo lo que no toca Firebase vive aquí para probarlo sin red.
// El envío real lo hace la función enviarPiezasNuevas de la página
// (functions/piezas-nuevas.js); el link y el tutorial son páginas públicas:
//   https://mwjoyeriayaccesorios.com/apartar?p=<productoId>
//   https://mwjoyeriayaccesorios.com/como-apartar
import type { Rol } from '../sesion/perfil';
import { marcaAlta, type Producto } from '../pagina/producto';

export const SITIO = 'https://mwjoyeriayaccesorios.com';
export const URL_TUTORIAL = `${SITIO}/como-apartar`;
export const URL_CATALOGO = `${SITIO}/login`;

export type Audiencia = 'todas' | 'lideres' | 'emprendedoras' | 'compraron30' | 'compraron60';
export const AUDIENCIAS: { id: Audiencia; nombre: string }[] = [
  { id: 'todas', nombre: 'Todas las emprendedoras y líderes' },
  { id: 'lideres', nombre: 'Solo líderes' },
  { id: 'emprendedoras', nombre: 'Solo emprendedoras' },
  { id: 'compraron30', nombre: 'Compraron en los últimos 30 días' },
  { id: 'compraron60', nombre: 'Compraron en los últimos 60 días' }
];
export const nombreAudiencia = (a: string) => AUDIENCIAS.find(x => x.id === a)?.nombre ?? a;

/** Quién puede avisar piezas nuevas y mandar el link para apartar. */
export const puedeAvisarPiezas = (rol: Rol | string | undefined) => rol === 'staff' || rol === 'encargado' || rol === 'admin';

export const linkApartar = (productoId: string) => `${SITIO}/apartar?p=${encodeURIComponent(productoId)}`;

/** Primer nombre con mayúscula inicial ("valeria lópez" → "Valeria"); vacío si no hay. */
export function nombreDePila(nombre: string | null | undefined): string {
  const n = String(nombre ?? '').trim().split(/\s+/)[0] ?? '';
  return n ? n[0].toLocaleUpperCase('es-MX') + n.slice(1).toLocaleLowerCase('es-MX') : '';
}

/** Mensaje para una persona que pidió una pieza por WhatsApp. */
export function mensajeLinkApartar(nombre: string | null | undefined, productoId: string): string {
  const pila = nombreDePila(nombre);
  return [
    pila ? `¡Hola, ${pila}! 💜✨` : '¡Hola! 💜✨',
    'Esa pieza ya la puedes apartar tú misma desde el catálogo, en un minuto 🙌',
    `👉 Toca aquí y apártala: ${linkApartar(productoId)}`,
    '📌 Así queda a tu nombre al instante y nadie te la gana.',
    `📲 ¿Primera vez? Aquí te enseñamos paso a paso: ${URL_TUTORIAL}`,
    '¿Alguna duda? Aquí estamos 💬'
  ].join('\n');
}

/** Mensaje general (sin pieza) para el grupo: el tutorial y el catálogo. */
export const MENSAJE_TUTORIAL = [
  '¡Hola! 💜✨ Ya puedes apartar tus piezas tú misma desde la página, sin esperar respuesta 🙌',
  `📲 Aquí te enseñamos paso a paso: ${URL_TUTORIAL}`,
  `💍 Y aquí está el catálogo: ${URL_CATALOGO}`,
  '¿Alguna duda? Aquí estamos 💬'
].join('\n');

/** 10 dígitos de un teléfono de México (acepta +52, 52, 521, espacios); '' si no sirve. */
export function telefonoMexico(telefono: string | null | undefined): string {
  const d = String(telefono ?? '').replace(/\D/g, '');
  if (d.length === 10) return d;
  if (d.length === 12 && d.startsWith('52')) return d.slice(2);
  if (d.length === 13 && d.startsWith('521')) return d.slice(3);
  return '';
}

/** Dirección de WhatsApp (se abre desde el aparato, no desde el bot). */
export function enlaceWhatsapp(telefono: string, mensaje: string): string {
  const t = telefonoMexico(telefono);
  return t ? `https://wa.me/52${t}?text=${encodeURIComponent(mensaje)}` : '';
}

// ------------------------------------------------------------ piezas candidatas

/** ¿Tiene foto guardada? (sin descargarla) */
export function tieneFoto(p: Pick<Producto, 'fotosIds' | 'galeria' | 'imagen'>): boolean {
  if (Array.isArray(p.fotosIds)) return p.fotosIds.length > 0 || p.galeria.some(f => Boolean(f.src)) || Boolean(p.imagen);
  return p.galeria.some(f => Boolean(f.src)) || Boolean(p.imagen);
}

export const existenciaTotal = (p: Pick<Producto, 'variantes'>) => p.variantes.reduce((t, v) => t + Math.max(0, Number(v.stock) || 0), 0);

const normal = (t: string) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/**
 * Piezas que se pueden mandar: visibles en catálogo y con existencia; las
 * más nuevas primero. Las que no tienen foto salen, pero no se pueden elegir.
 */
export function candidatas(productos: Producto[], q = ''): Producto[] {
  const t = normal(q.trim());
  return productos
    .filter(p => p.mostrarEnCatalogo && !p.servicio && existenciaTotal(p) > 0)
    .filter(p => !t || normal(`${p.nombre} ${p.codigo} ${(p.codigosExtra ?? []).join(' ')}`).includes(t))
    .sort((a, b) => marcaAlta(b) - marcaAlta(a));
}

/** Precio "Para ti": el mismo que ve la e/l en el catálogo (precioConDescuento de la página). */
export function precioParaTi(p: Pick<Producto, 'precioEtiqueta' | 'descuento'>): number {
  return Math.round((Number(p.precioEtiqueta) || 0) * (1 - (Number(p.descuento) || 0) / 100) * 100) / 100;
}

/** Texto de cada tarjeta, como sale en WhatsApp. */
export function textoTarjeta(p: Pick<Producto, 'nombre' | 'precioEtiqueta' | 'descuento'>): string {
  const nombre = String(p.nombre || 'Pieza nueva').replace(/\s+/g, ' ').trim();
  const corto = nombre.length > 60 ? `${nombre.slice(0, 59).trimEnd()}…` : nombre;
  return `💍 ${corto}\n🏷️ Etiqueta $${(Number(p.precioEtiqueta) || 0).toFixed(2)} · 💜 Para ti $${precioParaTi(p).toFixed(2)} ✨`;
}

/** Texto de arriba del carrusel. */
export const cuerpoCarrusel = (nombre: string, piezas: number) =>
  `✨💜 ¡Llegaron piezas nuevas a MW Joyería! 💜✨\n\nHola ${nombre} 👋 Te traemos ${piezas} piezas recién llegadas. Desliza para verlas 👉\n\n💍 Apártalas tú misma desde el catálogo, en un minuto y sin esperar respuesta.\n⏰ Las piezas únicas vuelan, ¡que no te ganen la tuya!`;

export type Cantidad = 5 | 10;
/** El botón de enviar solo se activa con exactamente las piezas elegidas en el selector. */
export const puedeEnviarSeleccion = (elegidas: readonly string[], cantidad: Cantidad) =>
  elegidas.length === cantidad && new Set(elegidas).size === cantidad;

/** Agrega o quita una pieza de la selección (no deja pasar de la cantidad). */
export function alternarEleccion(elegidas: string[], id: string, cantidad: Cantidad): string[] {
  if (elegidas.includes(id)) return elegidas.filter(x => x !== id);
  return elegidas.length >= cantidad ? elegidas : [...elegidas, id];
}

/** Sube o baja una pieza en el orden (la primera es la primera tarjeta). */
export function mover(elegidas: string[], id: string, paso: -1 | 1): string[] {
  const i = elegidas.indexOf(id);
  const j = i + paso;
  if (i < 0 || j < 0 || j >= elegidas.length) return elegidas;
  const copia = [...elegidas];
  [copia[i], copia[j]] = [copia[j], copia[i]];
  return copia;
}

// ------------------------------------------------------------ historial

export interface EnvioPiezas {
  id: string;
  fecha: string;
  porNombre: string;
  productoIds: string[];
  audiencia: string;
  enviados: number;
  fallidos: { personaId: string; motivo: string }[];
  destinatarios: number;
  detenido?: { motivo: string; faltaron: number } | null;
}

export function normalizarEnvio(id: string, d: Record<string, unknown>): EnvioPiezas {
  const por = (d.por ?? {}) as { nombre?: unknown };
  return {
    id,
    fecha: typeof d.fecha === 'string' ? d.fecha : '',
    porNombre: typeof por.nombre === 'string' ? por.nombre : '',
    productoIds: Array.isArray(d.productoIds) ? d.productoIds.map(String) : [],
    audiencia: typeof d.audiencia === 'string' ? d.audiencia : '',
    enviados: Number(d.enviados) || 0,
    destinatarios: Number(d.destinatarios) || 0,
    fallidos: Array.isArray(d.fallidos)
      ? d.fallidos.map(f => ({ personaId: String((f as { personaId?: unknown })?.personaId ?? ''), motivo: String((f as { motivo?: unknown })?.motivo ?? '') }))
      : [],
    detenido: (d.detenido as EnvioPiezas['detenido']) ?? null
  };
}
