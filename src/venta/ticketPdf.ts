// PDF del ticket: se "fotografía" el ticket que se ve en pantalla
// (html2canvas) y se guarda en un PDF de una sola página, del ancho del
// papel (58 u 80 mm). El PDF se arma a mano (una imagen JPEG): no hace falta
// otra librería.
import html2canvas from 'html2canvas';

const enc = new TextEncoder();

/** PDF de una página con una imagen JPEG que la ocupa toda. Ancho en mm. */
export function pdfConImagen(jpeg: Uint8Array, pxAncho: number, pxAlto: number, anchoMm: number): Blob {
  const pt = (mm: number) => (mm * 72) / 25.4;
  const w = pt(anchoMm);
  const h = (w * pxAlto) / pxAncho;
  const contenido = `q ${w.toFixed(2)} 0 0 ${h.toFixed(2)} 0 0 cm /Im0 Do Q`;
  const partes: (string | Uint8Array)[] = [];
  const offsets: number[] = [];
  let largo = 0;
  const agregar = (x: string | Uint8Array) => { partes.push(x); largo += typeof x === 'string' ? enc.encode(x).length : x.length; };
  const objeto = (n: number, cuerpo: (string | Uint8Array)[]) => { offsets[n] = largo; agregar(`${n} 0 obj\n`); cuerpo.forEach(agregar); agregar('\nendobj\n'); };
  agregar('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');
  objeto(1, ['<< /Type /Catalog /Pages 2 0 R >>']);
  objeto(2, ['<< /Type /Pages /Kids [3 0 R] /Count 1 >>']);
  objeto(3, [`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${w.toFixed(2)} ${h.toFixed(2)}] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>`]);
  objeto(4, [`<< /Type /XObject /Subtype /Image /Width ${pxAncho} /Height ${pxAlto} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>\nstream\n`, jpeg, '\nendstream']);
  objeto(5, [`<< /Length ${contenido.length} >>\nstream\n${contenido}\nendstream`]);
  const xref = largo;
  agregar(`xref\n0 6\n0000000000 65535 f \n${[1, 2, 3, 4, 5].map(n => `${String(offsets[n]).padStart(10, '0')} 00000 n \n`).join('')}`);
  agregar(`trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`);
  return new Blob(partes as BlobPart[], { type: 'application/pdf' });
}

/** PDF del ticket que está en `elemento` (el .ticket que se ve en pantalla). */
export async function ticketAPdf(elemento: HTMLElement, anchoMm: 58 | 80): Promise<Blob> {
  const canvas = await html2canvas(elemento, { backgroundColor: '#ffffff', scale: 1.6, logging: false });
  const dataUrl = canvas.toDataURL('image/jpeg', 0.75);
  const bin = atob(dataUrl.split(',')[1]);
  const jpeg = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) jpeg[i] = bin.charCodeAt(i);
  return pdfConImagen(jpeg, canvas.width, canvas.height, anchoMm);
}
