import { describe, expect, it } from 'vitest';
import {
  ALTO_FOTO, ALTO_FRANJA, ALTO_ISOTIPO, FIN_COL_DER, FIN_COL_IZQ, INICIO_COL_DER, LADO, MARGEN_IZQ, MARGEN_ISOTIPO, ORILLA, aSangre, colorParaImagen, datosImagen,
  dibujarImagen, encajar, materialParaImagen, nombreArchivo, nombreLegible, nombreParaImagen, pareceCodigo, precioImagen, recortarRenglon, renglones,
  tipoTitulo, type Caja, type Lienzo
} from './imagenPieza';

/** Lienzo de mentira: mide el texto por su tamaño de letra y guarda lo que se dibuja. */
function lienzo() {
  const textos: { t: string; x: number; y: number; font: string; align: string }[] = [];
  const rects: { x: number; y: number; w: number; h: number; color: string }[] = [];
  const x = {
    fillStyle: '', font: '10px x', textAlign: 'left', textBaseline: 'top', shadowColor: '', shadowBlur: 0, shadowOffsetY: 0,
    save() {}, restore() {}, drawImage() {},
    fillRect(px: number, py: number, w: number, h: number) { rects.push({ x: px, y: py, w, h, color: String(this.fillStyle) }); },
    fillText(t: string, px: number, py: number) { textos.push({ t, x: px, y: py, font: this.font, align: this.textAlign }); },
    measureText(t: string) { const px = Number(/(\d+)px/.exec(this.font)?.[1] ?? 10); return { width: t.length * px * 0.56 } as TextMetrics; }
  };
  return { x: x as unknown as Lienzo, textos, rects };
}

const lejosDeLaOrilla = (c: Caja) => c.x >= ORILLA && c.y >= ORILLA && c.x + c.w <= LADO - ORILLA && c.y + c.h <= LADO - ORILLA;
const dentroDeLaFranja = (c: Caja) => c.y >= ORILLA && c.y + c.h <= ALTO_FRANJA - ORILLA;
const seEncima = (a: Caja, b: Caja) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const foto = (w: number, h: number) => ({ width: w, height: h }) as unknown as HTMLImageElement;
const iso = { img: foto(400, 300), sx: 0, sy: 0, sw: 400, sh: 300 };
const base = { categoria: 'Cadenas', nombrePublicoPendiente: false, colorOro: 'Blanco', material: 'oro-laminado', descripcion: 'Cartier blanca 60.7 cm', codigo: 'CADT001271672XP', precioEtiqueta: 1229 };

// Ejemplos: nombre corto, nombre largo de 2 renglones, con talla, sin descripción y sin foto.
const CASOS = [
  { caso: 'nombre corto', p: { ...base, nombre: 'Cadena Cartier' }, v: null, f: foto(1200, 1600) },
  { caso: 'nombre largo', p: { ...base, categoria: 'Collares', colorOro: 'Rosa', precioEtiqueta: 1299, descripcion: 'Doble corazón con zirconias rosas y cadena veneciana diamantada', nombre: 'Collar Corazón Doble con Zirconias Rosas y Cadena Veneciana Diamantada de 45 cm' }, v: null, f: foto(2000, 900) },
  { caso: 'con talla', p: { ...base, categoria: 'Anillos', colorOro: 'Amarillo', precioEtiqueta: 489, descripcion: 'Solitario con zirconia', nombre: 'Anillo Promesa Clara' }, v: { color: '', talla: '7' }, f: foto(1080, 1080) },
  { caso: 'sin descripción', p: { ...base, categoria: 'Aretes', material: 'acero-inoxidable', colorOro: '', descripcion: '', precioEtiqueta: 259, nombre: 'Aretes Gota' }, v: null, f: foto(900, 1200) },
  { caso: 'sin foto', p: { ...base, categoria: 'Arracadas', colorOro: 'Amarillo', precioEtiqueta: 380.5, nombre: 'Arracadas Sol' }, v: null, f: null }
];

describe('datos de la imagen', () => {
  it('precio siempre con centavos, sin "MXN"', () => {
    expect(precioImagen(1229)).toBe('$1,229.00');
    expect(precioImagen(380.5)).toBe('$380.50');
    expect(precioImagen(12999.99)).toBe('$12,999.99');
  });
  it('tipo título', () => {
    expect(tipoTitulo('CADENA CUBANA 60.5CM')).toBe('Cadena Cubana 60.5 cm');
    expect(tipoTitulo('aretes de perla')).toBe('Aretes de Perla');
    expect(tipoTitulo('Anillo Luna Oro 18K')).toBe('Anillo Luna Oro 18K');
  });
  it('nombre que parece código: categoría + modelo + medida, sin abreviaturas', () => {
    expect(pareceCodigo('CA AM CUBANA 60.5')).toBe(true);
    expect(pareceCodigo('AN BL PROMESA CLARA 1Z 7.2MM')).toBe(true);
    expect(pareceCodigo('Cadena Cubana')).toBe(false);
    expect(nombreLegible('CA AM CUBANA 60.5', 'Cadenas')).toBe('Cadena Cubana 60.5 cm');
    expect(nombreLegible('AN BL PROMESA CLARA 1Z 7.2MM', 'Anillos')).toBe('Anillo Promesa Clara 7.2 mm');
  });
  it('siempre el nombre PÚBLICO (nunca el NOEM)', () => {
    expect(nombreParaImagen({ nombre: 'Cadena Cubana 60.5 cm', categoria: 'Cadenas', nombrePublicoPendiente: false })).toBe('Cadena Cubana 60.5 cm');
    expect(nombreParaImagen({ nombre: 'CA AM CUBANA 60.5', categoria: 'Cadenas', nombrePublicoPendiente: true })).toBe('Cadena Cubana 60.5 cm');
  });
  it('material y color de oro como los escribe Camila', () => {
    expect(materialParaImagen('oro-laminado')).toBe('Oro laminado');
    expect(materialParaImagen('acero-inoxidable')).toBe('Acero inoxidable');
    expect(colorParaImagen('Blanco')).toBe('Oro Blanco');
    expect(colorParaImagen('Oro Rosa')).toBe('Oro Rosa');
    expect(colorParaImagen('')).toBe('');
  });
  it('nombre en mayúsculas; datos: material, color (con talla) y descripción; código', () => {
    expect(datosImagen(CASOS[0].p, null)).toEqual({ nombre: 'CADENA CARTIER', precio: '$1,229.00', datos: ['Oro laminado', 'Oro Blanco', 'Cartier blanca 60.7 cm'], codigo: 'CADT001271672XP' });
    expect(datosImagen(CASOS[2].p, CASOS[2].v).datos[1]).toBe('Oro Amarillo · Talla 7');
    expect(datosImagen(CASOS[3].p, null).datos).toEqual(['Acero inoxidable']);
    expect(datosImagen(CASOS[0].p, { color: '', talla: '', codigo: 'VAR-1' }).codigo).toBe('VAR-1');
  });
  it('renglones: hasta 2 con "…"', () => {
    const r = renglones(s => s.length, 'uno dos tres cuatro cinco seis siete', 10, 2);
    expect(r).toHaveLength(2);
    expect(r[1].endsWith('…')).toBe(true);
    expect(recortarRenglon(s => s.length, 'uno', 8)).toBe('uno');
  });
});

describe('la foto a sangre', () => {
  const area = { x: 0, y: ALTO_FRANJA, w: LADO, h: ALTO_FOTO };
  it.each([[1200, 900], [1080, 1080], [1600, 1000]])('foto %ix%i: cubre todo el espacio de la foto', (w, h) => {
    const c = aSangre(w, h, area);
    expect(c.x).toBeLessThanOrEqual(0);
    expect(c.y).toBeLessThanOrEqual(ALTO_FRANJA);
    expect(c.x + c.w).toBeGreaterThanOrEqual(LADO);
    expect(c.y + c.h).toBeGreaterThanOrEqual(LADO);
  });
  it('foto muy vertical u horizontal: recorta a lo más 15% por lado (la pieza no se corta)', () => {
    for (const [w, h] of [[900, 2000], [3000, 800]]) {
      const c = aSangre(w, h, area);
      expect(Math.max(0, area.x - c.x) / c.w).toBeLessThanOrEqual(0.15 + 1e-9);
      expect(Math.max(0, area.y - c.y) / c.h).toBeLessThanOrEqual(0.15 + 1e-9);
      expect(c.w).toBeGreaterThanOrEqual(encajar(w, h, area).w - 1e-9);
    }
  });
});

describe('imagen 1080 x 1080 (diseño de Camila)', () => {
  it.each(CASOS)('$caso', ({ p, v, f }) => {
    const L = lienzo();
    const d = datosImagen(p, v);
    const r = dibujarImagen(L.x, d, f, iso, '#eee');
    // Franja morada arriba de orilla a orilla, 235 px; sin línea dorada ni marco.
    expect(L.rects.some(q => q.color === '#5E1A8A' && q.x === 0 && q.y === 0 && q.w === LADO && q.h === ALTO_FRANJA)).toBe(true);
    expect(L.rects.some(q => /#CB924F/i.test(q.color))).toBe(false);
    // Ninguna letra a menos de 40 px de la orilla; todo el texto dentro de la franja.
    for (const c of [r.nombre, r.precio, ...(r.datos ? [r.datos] : []), ...(r.codigo ? [r.codigo] : [])]) {
      expect(lejosDeLaOrilla(c)).toBe(true);
      expect(dentroDeLaFranja(c)).toBe(true);
    }
    // Columna izquierda: nombre (Poppins Medium 40, máx. 2 renglones) y precio (Poppins Bold 68) debajo.
    expect(r.nombre.x).toBe(MARGEN_IZQ);
    expect(r.nombre.x + r.nombre.w).toBeLessThanOrEqual(FIN_COL_IZQ);
    expect(r.precio.y).toBeGreaterThan(r.nombre.y + r.nombre.h);
    expect(r.renglonesNombre.length).toBeLessThanOrEqual(2);
    expect(L.textos.filter(t => /500 40px Poppins/.test(t.font))).toHaveLength(r.renglonesNombre.length);
    expect(L.textos.find(t => t.t === d.precio)!.font).toMatch(/700 68px Poppins/);
    expect(r.renglonesNombre.join(' ')).toBe(r.renglonesNombre.join(' ').toUpperCase());
    // Columna derecha: Poppins Regular 34, alineada a la izquierda desde el 46%; un renglón por dato.
    expect(r.datos!.x).toBe(INICIO_COL_DER);
    expect(r.datos!.x + r.datos!.w).toBeLessThanOrEqual(FIN_COL_DER);
    expect(L.textos.filter(t => /400 34px Poppins/.test(t.font))).toHaveLength(d.datos.length);
    // Código arriba a la derecha, chico, sin encimarse con los datos.
    expect(L.textos.find(t => t.t === d.codigo)!.font).toMatch(/600 20px Poppins/);
    expect(r.codigo!.x + r.codigo!.w).toBeCloseTo(LADO - ORILLA, 5);
    expect(seEncima(r.codigo!, r.datos!)).toBe(false);
    // Sin "MXN".
    expect(L.textos.some(t => /MXN/.test(t.t))).toBe(false);
    // Isotipo abajo a la izquierda, 110 px, a 40 px de las orillas.
    expect(r.isotipo).toMatchObject({ x: MARGEN_ISOTIPO, y: LADO - MARGEN_ISOTIPO - ALTO_ISOTIPO, h: ALTO_ISOTIPO });
    if (f) expect(r.foto!.w >= LADO - 1 || r.foto!.h >= ALTO_FOTO - 1).toBe(true); else expect(L.textos.some(t => t.t === 'Sin foto')).toBe(true);
  });
  it('el nombre largo usa 2 renglones y la descripción larga 1 con "…"', () => {
    const L = lienzo();
    const r = dibujarImagen(L.x, datosImagen(CASOS[1].p, null), CASOS[1].f, iso);
    expect(r.renglonesNombre).toHaveLength(2);
    expect(r.renglonesDatos[2].endsWith('…')).toBe(true);
  });
  it('sin descripción: los renglones que quedan se centran (no queda hueco)', () => {
    const con = dibujarImagen(lienzo().x, datosImagen(CASOS[0].p, null), null, iso).datos!;
    const sin = dibujarImagen(lienzo().x, datosImagen({ ...CASOS[0].p, descripcion: '' }, null), null, iso).datos!;
    const centro = (c: Caja) => c.y + c.h / 2;
    expect(Math.abs(centro(con) - centro(sin))).toBeLessThan(1);
  });
  it('nombre del archivo sin acentos ni espacios', () => {
    expect(nombreArchivo({ codigo: 'ANI 01', nombre: 'x' }, { color: 'Azul Marino', talla: 'Ñ' })).toBe('mw-ani-01-azul-marino-n.jpg');
  });
});
