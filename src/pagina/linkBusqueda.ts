// "Contestar con link de búsqueda": Staff pega la pregunta del grupo de
// WhatsApp ("Pulseras premium para niño, ¿tendrán?"), BRILLO la limpia con
// la MISMA regla y sinónimos de la página (busquedaSinonimos.ts), cuenta las
// piezas visibles en catálogo y con existencia, y arma el mensaje con el link
// mwjoyeriayaccesorios.com/buscar?q=… (abre el catálogo de la e/l ya
// filtrado). Solo lectura del catálogo. Todo puro para poder probarlo.
import { coincideBusqueda, interpretarBusqueda, type Busqueda } from './busquedaSinonimos';
import { etiquetaCategoria } from './subcategoria';
import { codigosDe, nombreMaterial, stockTotal, type Producto } from './producto';
import { SITIO, URL_TUTORIAL } from '../piezasNuevas/modelo';

/** El link acepta hasta 80 caracteres (la página no abre uno más largo). */
export const MAX_BUSQUEDA = 80;

export const textoParaLink = (texto: string) => texto.replace(/\s+/g, ' ').trim().slice(0, MAX_BUSQUEDA).trim();
export const linkBusqueda = (texto: string) => `${SITIO}/buscar?q=${encodeURIComponent(textoParaLink(texto))}`;

/** Lo mismo en que busca el catálogo de la e/l (textoBuscableProducto de js/catalogo.js). */
export function textoBuscable(p: Producto): string {
  return [
    p.nombre, p.codigo, p.codigoAronium, ...codigosDe(p), p.descripcion, p.categoria, p.subcategoria, etiquetaCategoria(p), p.colorOro,
    nombreMaterial(String(p.material ?? '')), p.calidad, ...p.variantes.map(v => [v.color, v.talla].filter(Boolean).join(' '))
  ].filter(Boolean).join(' ');
}

/** Las que la e/l ve en su catálogo: visibles en catálogo, con existencia y que cumplen la búsqueda. */
export function piezasQueCoinciden(productos: Producto[], busqueda: Busqueda): Producto[] {
  if (!busqueda.partes.length) return [];
  return productos.filter(p => p.mostrarEnCatalogo && !p.servicio && stockTotal(p) > 0 && coincideBusqueda(textoBuscable(p), busqueda));
}

export function limpiarPregunta(pregunta: string): string {
  return interpretarBusqueda(pregunta).texto;
}

const sinProtocolo = (url: string) => url.replace(/^https?:\/\//, '');

/** El mensaje para el grupo. */
export function mensajeContestar(palabras: string, n: number): string {
  const link = linkBusqueda(palabras);
  // En el texto, en minúsculas ("Pulseras premium niño" → "pulseras premium niño"); el link queda igual.
  palabras = palabras.toLowerCase();
  if (n > 0) {
    return `¡Hola! Sí tenemos ${n} ${n === 1 ? 'pieza' : 'piezas'} de ${palabras}. Míralas y apártalas aquí 👉 ${link}\n\n¿No sabes cómo apartar? 👉 ${sinProtocolo(URL_TUTORIAL)}`;
  }
  return `Por ahora no tenemos ${palabras}, pero agrégalo a tu lista de deseos y te avisamos cuando llegue 👉 ${link}`;
}

/** WhatsApp sin número: se elige el chat o el grupo. */
export const whatsappSinNumero = (mensaje: string) => `https://wa.me/?text=${encodeURIComponent(mensaje)}`;

export const textoBitacora = (palabras: string, n: number) => `Contestó con link de búsqueda: ${palabras} (${n} ${n === 1 ? 'pieza' : 'piezas'})`;
