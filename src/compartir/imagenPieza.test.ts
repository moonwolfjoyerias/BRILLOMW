import { describe, expect, it } from 'vitest';
import { ALTO_FOTO, LADO, MARGEN_SEGURO, datosImagen, dibujarImagen, encajar, nombreArchivo, recortarRenglon, type Caja, type Lienzo } from './imagenPieza';

/** Lienzo de mentira: mide el texto por su tamaño de letra y guarda lo que se dibuja. */
function lienzo() {
  const textos: { t: string; x: number; y: number; font: string; align: string }[] = [];
  const dibujos: unknown[][] = [];
  const x = {
    fillStyle: '', font: '10px x', textAlign: 'left', textBaseline: 'top', globalAlpha: 1,
    fillRect() {}, save() {}, restore() {},
    drawImage: (...a: unknown[]) => { dibujos.push(a); },
    fillText(t: string, px: number, py: number) { textos.push({ t, x: px, y: py, font: this.font, align: this.textAlign }); },
    measureText(t: string) { const px = Number(/(\d+)px/.exec(this.font)?.[1] ?? 10); return { width: t.length * px * 0.62 } as TextMetrics; }
  };
  return { x: x as unknown as Lienzo, textos, dibujos };
}

const dentroDel80 = (c: Caja) =>
  c.x >= MARGEN_SEGURO - 0.5 && c.y >= MARGEN_SEGURO - 0.5 && c.x + c.w <= LADO - MARGEN_SEGURO + 0.5 && c.y + c.h <= LADO - MARGEN_SEGURO + 0.5;

const foto = (w: number, h: number) => ({ width: w, height: h }) as unknown as HTMLImageElement;
const iso = { img: foto(400, 300), sx: 0, sy: 0, sw: 400, sh: 300 };

// 4 piezas de ejemplo: nombre corto, nombre muy largo, con talla y sin foto.
const CASOS = [
  { caso: 'nombre corto', p: { nombre: 'Anillo Luna', codigo: 'MWF000', colorOro: 'Dorado', precioEtiqueta: 349 }, v: null, foto: foto(1200, 1600) },
  { caso: 'nombre muy largo', p: { nombre: 'Collar Corazón Doble con Zirconias Rosas y Cadena Veneciana de 45 cm', codigo: 'COLX001234567XP', colorOro: 'Rosa', precioEtiqueta: 1299 }, v: null, foto: foto(2000, 900) },
  { caso: 'con talla', p: { nombre: 'Anillo Promesa Clara', codigo: 'ANIR2611180001XP', colorOro: 'Blanco', precioEtiqueta: 489 }, v: { color: 'Zirconia blanca', talla: '7' }, foto: foto(1080, 1080) },
  { caso: 'sin foto', p: { nombre: 'Arracadas Sol', codigo: 'MWF002', colorOro: 'Amarillo', precioEtiqueta: 380 }, v: null, foto: null }
];

describe('Imagen cuadrada para compartir', () => {
  it('mide 1080 x 1080; la foto 1080 x 800', () => {
    expect(LADO).toBe(1080);
    expect(ALTO_FOTO).toBe(800);
  });

  it.each(CASOS)('$caso: nombre, precio e isotipo dentro del 80% central; la pieza completa', ({ p, v, foto: f }) => {
    const L = lienzo();
    const d = datosImagen(p, v);
    const r = dibujarImagen(L.x, d, f, iso);
    expect(dentroDel80(r.nombre)).toBe(true);
    expect(dentroDel80(r.precio)).toBe(true);
    expect(dentroDel80(r.isotipo!)).toBe(true);
    // El precio es el más grande de la franja y es el de etiqueta, sin cambios.
    const precio = L.textos.find(t => t.t === d.precio)!;
    expect(precio.font).toMatch(/70px Cinzel/);
    expect(d.precio).toBe(`$${p.precioEtiqueta.toLocaleString('en-US')}.00 MXN`);
    // Nombre en un renglón ("…" si no cabe).
    const nombre = L.textos.find(t => /42px Cinzel/.test(t.font))!;
    expect(nombre.t === p.nombre || nombre.t.endsWith('…')).toBe(true);
    // Sin descripción ni etiquetas "CATEGORÍA / CÓDIGO".
    expect(L.textos.some(t => /CATEGOR|CÓDIGO|COLOR DE ORO/.test(t.t))).toBe(false);
    // Foto completa (contain) dentro del área de arriba; sin foto, "Sin foto".
    if (f) {
      const [, fx, fy, fw, fh] = L.dibujos[0] as number[];
      expect(fx).toBeGreaterThanOrEqual(0);
      expect(fy).toBeGreaterThanOrEqual(0);
      expect(fx + fw).toBeLessThanOrEqual(LADO + 0.5);
      expect(fy + fh).toBeLessThanOrEqual(ALTO_FOTO + 0.5);
      expect(fw / fh).toBeCloseTo(f.width / f.height, 5);
    } else {
      expect(L.textos.some(t => t.t === 'Sin foto')).toBe(true);
    }
  });

  it('nombre largo: un renglón con …; talla en el detalle; código chico', () => {
    expect(datosImagen(CASOS[2].p, CASOS[2].v)).toEqual({ nombre: 'Anillo Promesa Clara', detalle: 'Blanco · Zirconia blanca · Talla 7', codigo: 'ANIR2611180001XP', precio: '$489.00 MXN' });
    const L = lienzo();
    dibujarImagen(L.x, datosImagen(CASOS[1].p, null), CASOS[1].foto, iso);
    const n = L.textos.find(t => /42px Cinzel/.test(t.font))!;
    expect(n.t.endsWith('…')).toBe(true);
    expect(n.t.length * 42 * 0.62).toBeLessThanOrEqual(LADO - 2 * MARGEN_SEGURO);
    expect(L.textos.find(t => t.t === 'COLX001234567XP')?.font).toMatch(/20px/);
  });

  it('encajar: contain y centrado', () => {
    expect(encajar(2000, 1000, { x: 0, y: 0, w: 1000, h: 800 })).toEqual({ x: 0, y: 150, w: 1000, h: 500 });
  });

  it('recortar renglón y nombre del archivo', () => {
    expect(recortarRenglon(s => s.length, 'uno dos tres', 8)).toBe('uno dos…');
    expect(recortarRenglon(s => s.length, 'uno', 8)).toBe('uno');
    expect(nombreArchivo({ codigo: 'ANI 01', nombre: 'x' }, { color: 'Azul Marino', talla: 'Ñ' })).toBe('mw-ani-01-azul-marino-n.jpg');
  });
});
