import { describe, expect, it } from 'vitest';
import {
  ALTO_FOTO, LADO, MARGEN_ARRIBA, MARGEN_LADO, ORILLA, aSangre, datosImagen, dibujarImagen, encajar, nombreArchivo, nombreLegible, nombreParaImagen,
  pareceCodigo, precioCorto, recortarRenglon, renglones, tipoTitulo, type Caja, type Lienzo
} from './imagenPieza';

/** Lienzo de mentira: mide el texto por su tamaño de letra y guarda lo que se dibuja. */
function lienzo() {
  const textos: { t: string; x: number; y: number; font: string; align: string }[] = [];
  const dibujos: unknown[][] = [];
  const x = {
    fillStyle: '', strokeStyle: '', lineWidth: 1, font: '10px x', textAlign: 'left', textBaseline: 'top', shadowColor: '', shadowBlur: 0, shadowOffsetY: 0,
    fillRect() {}, save() {}, restore() {}, beginPath() {}, stroke() {}, roundRect() {},
    drawImage: (...a: unknown[]) => { dibujos.push(a); },
    fillText(t: string, px: number, py: number) { textos.push({ t, x: px, y: py, font: this.font, align: this.textAlign }); },
    measureText(t: string) { const px = Number(/(\d+)px/.exec(this.font)?.[1] ?? 10); return { width: t.length * px * 0.56 } as TextMetrics; }
  };
  return { x: x as unknown as Lienzo, textos, dibujos };
}

const lejosDeLaOrilla = (c: Caja) => c.x >= ORILLA && c.y >= ORILLA && c.x + c.w <= LADO - ORILLA && c.y + c.h <= LADO - ORILLA;
const foto = (w: number, h: number) => ({ width: w, height: h }) as unknown as HTMLImageElement;
const iso = { img: foto(400, 300), sx: 0, sy: 0, sw: 400, sh: 300 };
const base = { categoria: 'Anillos', nombrePublicoPendiente: false, colorOro: 'Dorado', precioEtiqueta: 349 };

// 4 ejemplos: nombre corto, nombre largo de 2 renglones, con talla y sin foto.
const CASOS = [
  { caso: 'nombre corto', p: { ...base, nombre: 'Anillo Luna' }, v: null, f: foto(1200, 1600) },
  { caso: 'nombre largo', p: { ...base, categoria: 'Collares', colorOro: 'Rosa', precioEtiqueta: 1299, nombre: 'Collar Corazón Doble con Zirconias Rosas y Cadena Veneciana Diamantada de 45 cm' }, v: null, f: foto(2000, 900) },
  { caso: 'con talla', p: { ...base, colorOro: 'Blanco', precioEtiqueta: 489, nombre: 'Anillo Promesa Clara' }, v: { color: '', talla: '7' }, f: foto(1080, 1080) },
  { caso: 'sin foto', p: { ...base, categoria: 'Arracadas', colorOro: 'Amarillo', precioEtiqueta: 380.5, nombre: 'Arracadas Sol' }, v: null, f: null }
];

describe('nombre y precio', () => {
  it('precio sin ".00" ni "MXN"; con centavos si los hay', () => {
    expect(precioCorto(1019)).toBe('$1,019');
    expect(precioCorto(380.5)).toBe('$380.50');
    expect(precioCorto(12999.99)).toBe('$12,999.99');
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
    expect(pareceCodigo('CADENA CUBANA')).toBe(false);
    expect(nombreLegible('CA AM CUBANA 60.5', 'Cadenas')).toBe('Cadena Cubana 60.5 cm');
    expect(nombreLegible('AN BL PROMESA CLARA 1Z 7.2MM', 'Anillos')).toBe('Anillo Promesa Clara 7.2 mm');
  });
  it('siempre el nombre PÚBLICO (nunca el NOEM); el provisional de Aronium se vuelve legible', () => {
    expect(nombreParaImagen({ nombre: 'Cadena Cubana 60.5 cm', categoria: 'Cadenas', nombrePublicoPendiente: false })).toBe('Cadena Cubana 60.5 cm');
    expect(nombreParaImagen({ nombre: 'CA AM CUBANA 60.5', categoria: 'Cadenas', nombrePublicoPendiente: true })).toBe('Cadena Cubana 60.5 cm');
    expect(nombreParaImagen({ nombre: 'CADENA CUBANA', categoria: 'Cadenas', nombrePublicoPendiente: false })).toBe('Cadena Cubana');
  });
  it('etiqueta: color de oro y talla', () => {
    expect(datosImagen(CASOS[2].p, CASOS[2].v)).toEqual({ nombre: 'Anillo Promesa Clara', etiqueta: 'Blanco · Talla 7', precio: '$489' });
  });
  it('renglones: hasta 2 con "…"', () => {
    const r = renglones(s => s.length, 'uno dos tres cuatro cinco seis siete', 10, 2);
    expect(r).toHaveLength(2);
    expect(r[0]).toBe('uno dos');
    expect(r[1].endsWith('…')).toBe(true);
    expect(recortarRenglon(s => s.length, 'uno', 8)).toBe('uno');
  });
});

describe('la foto a sangre', () => {
  const area = { x: 0, y: 0, w: LADO, h: ALTO_FOTO };
  it.each([[1200, 900], [1080, 1080], [1600, 1000]])('foto %ix%i: la cubre toda (sin bordes)', (w, h) => {
    const c = aSangre(w, h, area);
    expect(c.x).toBeLessThanOrEqual(0);
    expect(c.y).toBeLessThanOrEqual(0);
    expect(c.x + c.w).toBeGreaterThanOrEqual(LADO);
    expect(c.y + c.h).toBeGreaterThanOrEqual(ALTO_FOTO);
  });
  it('foto muy vertical u horizontal: recorta a lo más 15% por lado (la pieza no se corta)', () => {
    for (const [w, h] of [[900, 2000], [3000, 800]]) {
      const c = aSangre(w, h, area);
      expect(Math.max(0, -c.x) / c.w).toBeLessThanOrEqual(0.15 + 1e-9);
      expect(Math.max(0, -c.y) / c.h).toBeLessThanOrEqual(0.15 + 1e-9);
      expect(c.w).toBeGreaterThanOrEqual(encajar(w, h, area).w - 1e-9);
    }
  });
});

describe('imagen 1080 x 1080', () => {
  it.each(CASOS)('$caso: nada a menos de 60 px de la orilla; nombre arriba, etiqueta y precio abajo', ({ p, v, f }) => {
    const L = lienzo();
    const d = datosImagen(p, v);
    const r = dibujarImagen(L.x, d, f, iso, '#eee');
    for (const c of [r.nombre, r.precio, r.isotipo!, ...(r.etiqueta ? [r.etiqueta] : [])]) expect(lejosDeLaOrilla(c)).toBe(true);
    // Isotipo arriba a la derecha, 60–70 px.
    expect(r.isotipo!.h).toBeGreaterThanOrEqual(60);
    expect(r.isotipo!.h).toBeLessThanOrEqual(70);
    expect(r.isotipo!.y).toBeLessThan(ALTO_FOTO / 4);
    // Franja: nombre arriba con 48 px; al menos 20 px entre nombre y etiqueta.
    expect(r.nombre.y).toBe(ALTO_FOTO + MARGEN_ARRIBA);
    expect(r.nombre.x).toBe(MARGEN_LADO);
    if (r.etiqueta) expect(r.etiqueta.y - (r.nombre.y + r.nombre.h)).toBeGreaterThanOrEqual(20);
    // Precio a la derecha, alineado abajo con la etiqueta; Cinzel 72; sin "MXN" ni código.
    expect(r.precio.x + r.precio.w).toBeCloseTo(LADO - MARGEN_LADO, 5);
    if (r.etiqueta) expect(r.precio.y + r.precio.h).toBe(r.etiqueta.y + r.etiqueta.h);
    expect(L.textos.find(t => t.t === d.precio)!.font).toMatch(/700 72px Cinzel/);
    expect(L.textos.some(t => /MXN|CATEGOR|MWF|ANI/.test(t.t))).toBe(false);
    // Nombre en Poppins SemiBold 40, máximo 2 renglones.
    expect(r.renglonesNombre.length).toBeLessThanOrEqual(2);
    expect(L.textos.filter(t => /600 40px Poppins/.test(t.font))).toHaveLength(r.renglonesNombre.length);
    // Con foto: llena al menos uno de los dos lados del área (lo demás es el color de su orilla).
    if (f) expect(r.foto!.w >= LADO - 1 || r.foto!.h >= ALTO_FOTO - 1).toBe(true); else expect(L.textos.some(t => t.t === 'Sin foto')).toBe(true);
  });
  it('el nombre largo usa 2 renglones', () => {
    const L = lienzo();
    const r = dibujarImagen(L.x, datosImagen(CASOS[1].p, null), CASOS[1].f, iso);
    expect(r.renglonesNombre).toHaveLength(2);
  });
  it('nombre del archivo sin acentos ni espacios', () => {
    expect(nombreArchivo({ codigo: 'ANI 01', nombre: 'x' }, { color: 'Azul Marino', talla: 'Ñ' })).toBe('mw-ani-01-azul-marino-n.jpg');
  });
});
