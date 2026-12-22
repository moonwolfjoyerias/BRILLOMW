import { describe, expect, it } from 'vitest';
import { armarIndice, buscarParecidas, coseno, cumpleFiltros, cuantizar, descuantizar, faltaHuella, metaDeProducto, normalizar, parteHuella, MODELO_VERSION, SIN_FILTROS, type EntradaHuella } from './modelo';
import { MotorFoto, type ImagenPlana } from './motor';

// ---------- 20 "piezas" de ejemplo como imágenes sintéticas ----------
const LADO = 64;
function piezaSintetica(semilla: number): ImagenPlana {
  // Cada pieza: fondo claro, una forma (aro/barra/punto) de color propio en una posición propia.
  let s = semilla * 9973 + 17;
  const azar = () => ((s = (s * 1103515245 + 12345) >>> 0) / 2 ** 32);
  const color = [80 + azar() * 170, 60 + azar() * 170, 40 + azar() * 170];
  const cx = 20 + azar() * 24, cy = 20 + azar() * 24, r = 8 + azar() * 12, forma = semilla % 3;
  const data = new Uint8ClampedArray(LADO * LADO * 4);
  for (let y = 0; y < LADO; y++) for (let x = 0; x < LADO; x++) {
    const d = Math.hypot(x - cx, y - cy);
    const dentro = forma === 0 ? Math.abs(d - r) < 3 : forma === 1 ? Math.abs(y - cy) < 3 && Math.abs(x - cx) < r : d < r / 2;
    const i = (y * LADO + x) * 4;
    data[i] = dentro ? color[0] : 245; data[i + 1] = dentro ? color[1] : 242; data[i + 2] = dentro ? color[2] : 238; data[i + 3] = 255;
  }
  return { data, width: LADO, height: LADO };
}
/** "Foto" de la pieza: más oscura, con ruido y un poco movida. */
function fotoDe(img: ImagenPlana, semilla: number): ImagenPlana {
  let s = semilla;
  const azar = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
  const data = new Uint8ClampedArray(img.data.length);
  for (let y = 0; y < LADO; y++) for (let x = 0; x < LADO; x++) {
    const sx = Math.min(LADO - 1, x + 1), sy = Math.min(LADO - 1, y + 1);
    const o = (sy * LADO + sx) * 4, i = (y * LADO + x) * 4;
    for (let c = 0; c < 3; c++) data[i + c] = img.data[o + c] * 0.85 + (azar() - 0.5) * 30;
    data[i + 3] = 255;
  }
  return { data, width: LADO, height: LADO };
}
/** Extractor de prueba (en BRILLO es DINOv2 dentro del worker): color por zonas de 8×8. */
async function extractorPrueba(img: ImagenPlana): Promise<Float32Array> {
  const z = 8, v = new Float32Array(z * z * 3), paso = img.width / z;
  for (let y = 0; y < img.height; y++) for (let x = 0; x < img.width; x++) {
    const k = (Math.floor(y / paso) * z + Math.floor(x / paso)) * 3, i = (y * img.width + x) * 4;
    for (let c = 0; c < 3; c++) v[k + c] += img.data[i + c];
  }
  // Sin el brillo general (la foto puede salir más oscura): cada número contra el promedio.
  const prom = v.reduce((a, b) => a + b, 0) / v.length;
  return v.map(x => x - prom);
}

const meta = (i: number) => metaDeProducto({ categoria: i % 2 ? 'Anillos' : 'Dijes', subcategoria: i % 4 === 0 ? 'cruces' : '', colorOro: i % 3 ? 'Amarillo' : 'Blanco', material: i % 5 ? 'oro_laminado' : 'acero-inoxidable', variantes: [] });

describe('búsqueda por foto', () => {
  it('con 20 productos de ejemplo, la foto de uno lo devuelve entre los primeros 3', async () => {
    const motor = new MotorFoto(extractorPrueba, MODELO_VERSION);
    const entradas: EntradaHuella[] = [];
    for (let i = 0; i < 20; i++) entradas.push({ productoId: `prod-${i}`, fotoId: 'f1', huella: await motor.huella(piezaSintetica(i)), version: MODELO_VERSION, en: '', ...meta(i) });
    motor.ponerIndice(entradas);
    for (let i = 0; i < 20; i++) {
      const r = await motor.buscar(fotoDe(piezaSintetica(i), i + 1), SIN_FILTROS, 12, 0);
      expect(r.tipo).toBe('ok');
      if (r.tipo === 'ok') expect(r.parecidas.slice(0, 3).map(p => p.productoId)).toContain(`prod-${i}`);
    }
  });

  it('la huella en 8 bits casi no cambia la comparación', () => {
    const v = normalizar(Array.from({ length: 384 }, (_, i) => Math.sin(i * 1.7) * (i % 7)));
    const q = descuantizar(cuantizar(v));
    expect(coseno(v, q)).toBeGreaterThan(0.999);
    expect(cuantizar(v).length).toBe(512); // 384 bytes en base64
  });

  it('filtros: tipo (con subcategorías de dijes), color y material', () => {
    const m = metaDeProducto({ categoria: 'Dijes', subcategoria: 'cruces', colorOro: '', material: 'oro_laminado', variantes: [{ colorOro: 'Rosa' }] });
    expect(m.material).toBe('oro-laminado');
    expect(cumpleFiltros(m, { categoria: 'Dijes', colorOro: '', material: '' })).toBe(true);
    expect(cumpleFiltros(m, { categoria: 'Dijes:cruces', colorOro: 'Rosa', material: 'oro-laminado' })).toBe(true);
    expect(cumpleFiltros(m, { categoria: 'Dijes:religiosos', colorOro: '', material: '' })).toBe(false);
    expect(cumpleFiltros(m, { categoria: '', colorOro: 'Blanco', material: '' })).toBe(false);
    expect(cumpleFiltros(m, { categoria: '', colorOro: '', material: 'acero-inoxidable' })).toBe(false);
    expect(cumpleFiltros(metaDeProducto({ categoria: 'Dijes', subcategoria: '' }), { categoria: 'Dijes:otros', colorOro: '', material: '' })).toBe(true);
  });

  it('solo compara contra las piezas que cumplen los filtros; sin ninguna, lo dice', async () => {
    const motor = new MotorFoto(extractorPrueba, MODELO_VERSION);
    const entradas: EntradaHuella[] = [];
    for (let i = 0; i < 20; i++) entradas.push({ productoId: `prod-${i}`, fotoId: 'f1', huella: await motor.huella(piezaSintetica(i)), version: MODELO_VERSION, en: '', ...meta(i) });
    motor.ponerIndice(entradas);
    const soloAnillos = { categoria: 'Anillos', colorOro: '', material: '' };
    const r = await motor.buscar(fotoDe(piezaSintetica(3), 9), soloAnillos, 12, 0);
    expect(r.tipo === 'ok' && r.parecidas.every(p => Number(p.productoId.split('-')[1]) % 2 === 1)).toBe(true);
    expect(motor.contar(soloAnillos)).toBe(10);
    expect(await motor.buscar(fotoDe(piezaSintetica(3), 9), { categoria: 'Tiaras', colorOro: '', material: '' })).toEqual({ tipo: 'sin-piezas-filtro' });
  });

  it('si nada se parece lo suficiente, no inventa resultados', () => {
    const a = normalizar([1, 0, 0, 0]);
    const indice = armarIndice([{ productoId: 'x', fotoId: 'f', huella: cuantizar([0, 1, 0, 0]), version: MODELO_VERSION, en: '', ...metaDeProducto({}) }]);
    expect(buscarParecidas(a, indice)).toEqual({ tipo: 'nada-parecido' });
    expect(buscarParecidas(a, [])).toEqual({ tipo: 'sin-huellas' });
  });

  it('huellas de otra versión del modelo u otra foto se regeneran', () => {
    const e = { productoId: 'x', fotoId: 'f1', huella: 'AA==', version: MODELO_VERSION, en: '', ...metaDeProducto({}) };
    expect(faltaHuella(e, 'f1')).toBe(false);
    expect(faltaHuella(e, 'f2')).toBe(true);
    expect(faltaHuella({ ...e, version: 'viejo' }, 'f1')).toBe(true);
    expect(faltaHuella(undefined, 'f1')).toBe(true);
    expect(armarIndice([{ ...e, version: 'viejo' }])).toEqual([]);
  });

  it('reparte en 8 partes, siempre la misma', () => {
    expect(parteHuella('prod-1795561371700')).toBe(parteHuella('prod-1795561371700'));
    const partes = new Set(Array.from({ length: 200 }, (_, i) => parteHuella(`prod-${i}`)));
    expect(partes.size).toBe(8);
  });
});
