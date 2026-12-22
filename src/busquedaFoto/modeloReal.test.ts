// Prueba con el modelo REAL (DINOv2 small, el mismo de BRILLO). Baja el
// modelo de huggingface.co la primera vez (~25 MB), así que solo corre con
// BRILLO_MODELO_REAL=1:  BRILLO_MODELO_REAL=1 npx vitest run src/busquedaFoto/modeloReal.test.ts
// Con BRILLO_MODELO_DIR=<carpeta> lo lee de ahí (carpeta/Xenova/dinov2-small/...) en vez de bajarlo.
import { describe, expect, it } from 'vitest';
import { MODELO_ID, MODELO_VERSION, SIN_FILTROS, UMBRAL_PARECIDA, metaDeProducto } from './modelo';
import { MotorFoto, type ImagenPlana } from './motor';

const real = process.env.BRILLO_MODELO_REAL === '1';
const LADO = 224;

// 20 "piezas" dibujadas: aros, barras, cruces, gotas y pares, de distintos colores y tamaños.
function pieza(i: number): ImagenPlana {
  const colores = [[212, 160, 23], [201, 201, 209], [232, 166, 160], [58, 58, 58], [200, 149, 44]];
  const [r, g, b] = colores[i % 5];
  const forma = Math.floor(i / 5) % 4, escala = 0.7 + ((i * 7) % 5) * 0.08;
  const data = new Uint8ClampedArray(LADO * LADO * 4);
  for (let y = 0; y < LADO; y++) for (let x = 0; x < LADO; x++) {
    const u = (x - LADO / 2) / (LADO * 0.35 * escala), v = (y - LADO / 2) / (LADO * 0.35 * escala), d = Math.hypot(u, v);
    const dentro = forma === 0 ? Math.abs(d - 0.8) < 0.12
      : forma === 1 ? Math.abs(v) < 0.1 && Math.abs(u) < 1
      : forma === 2 ? (Math.abs(u) < 0.12 && Math.abs(v) < 0.9) || (Math.abs(v + 0.3) < 0.12 && Math.abs(u) < 0.55)
      : Math.hypot(u + 0.45, v) < 0.35 || Math.hypot(u - 0.45, v) < 0.35;
    const k = (y * LADO + x) * 4;
    data[k] = dentro ? r : 246; data[k + 1] = dentro ? g : 242; data[k + 2] = dentro ? b : 236; data[k + 3] = 255;
  }
  return { data, width: LADO, height: LADO };
}
/** "Foto": otra luz, ruido y un poco movida. */
function foto(img: ImagenPlana, s: number): ImagenPlana {
  const data = new Uint8ClampedArray(img.data.length);
  for (let y = 0; y < LADO; y++) for (let x = 0; x < LADO; x++) {
    const o = (Math.min(LADO - 1, y + 4) * LADO + Math.min(LADO - 1, x + 5)) * 4, k = (y * LADO + x) * 4;
    for (let c = 0; c < 3; c++) data[k + c] = img.data[o + c] * 0.88 + (((x * 31 + y * 17 + s * 13) % 23) - 11);
    data[k + 3] = 255;
  }
  return { data, width: LADO, height: LADO };
}

describe.skipIf(!real)('modelo real', () => {
  it('con 20 productos de ejemplo, la foto de uno lo devuelve entre los primeros 3', async () => {
    const { pipeline, RawImage, env } = await import('@huggingface/transformers');
    if (process.env.BRILLO_MODELO_DIR) { env.localModelPath = process.env.BRILLO_MODELO_DIR; env.allowRemoteModels = false; env.allowLocalModels = true; }
    const modelo = await pipeline('image-feature-extraction', MODELO_ID, { dtype: 'q8' });
    const motor = new MotorFoto(async img => {
      const t = await modelo(new RawImage(img.data, img.width, img.height, 4));
      const ancho = (t.dims as number[]).at(-1)!;
      return (t.data as Float32Array).slice(0, ancho);
    }, MODELO_VERSION);
    const entradas = [];
    const COLORES = ['Amarillo', 'Blanco', 'Rosa', 'Negro', 'Dorado'];
    for (let i = 0; i < 20; i++) entradas.push({ productoId: `prod-${i}`, fotoId: 'f1', huella: await motor.huella(pieza(i)), version: MODELO_VERSION, en: '', ...metaDeProducto({ colorOro: COLORES[i % 5] }) });
    motor.ponerIndice(entradas);
    let aciertos = 0, conColor = 0;
    const primeras: number[] = [];
    for (let i = 0; i < 20; i++) {
      const r = await motor.buscar(foto(pieza(i), i), SIN_FILTROS, 12, -1);
      if (r.tipo !== 'ok') throw new Error(r.tipo);
      if (r.parecidas.slice(0, 3).some(p => p.productoId === `prod-${i}`)) aciertos++;
      else console.log('sin filtro, fuera de los 3 primeros:', i, r.parecidas.slice(0, 4).map(p => `${p.productoId}:${p.similitud.toFixed(3)}`).join(' '));
      primeras.push(r.parecidas[0].similitud);
      // Con el filtro de color de la pieza (lo que hace el equipo con los chips).
      const f = await motor.buscar(foto(pieza(i), i), { ...SIN_FILTROS, colorOro: COLORES[i % 5] }, 12, -1);
      if (f.tipo === 'ok' && f.parecidas.slice(0, 3).some(p => p.productoId === `prod-${i}`)) conColor++;
    }
    console.log(`sin filtros ${aciertos}/20 entre los 3 primeros; con filtro de color ${conColor}/20; similitud de la primera: mín ${Math.min(...primeras).toFixed(2)} (umbral ${UMBRAL_PARECIDA})`);
    // Piezas dibujadas casi iguales que solo cambian de color: DINOv2 se fija más en la forma que en el color.
    expect(aciertos).toBeGreaterThanOrEqual(19);
    expect(conColor).toBe(20);
    expect(Math.min(...primeras)).toBeGreaterThan(UMBRAL_PARECIDA);
    // Fotos que no son joyería: ruido, un degradado, una mano (mancha piel) y algo oscuro.
    const plana = (f: (x: number, y: number) => [number, number, number]): ImagenPlana => {
      const data = new Uint8ClampedArray(LADO * LADO * 4);
      for (let y = 0; y < LADO; y++) for (let x = 0; x < LADO; x++) { const [r, g, b] = f(x, y), k = (y * LADO + x) * 4; data[k] = r; data[k + 1] = g; data[k + 2] = b; data[k + 3] = 255; }
      return { data, width: LADO, height: LADO };
    };
    const ajenas = [
      plana((x, y) => [(x * 7919 + y * 104729) % 255, (x * 31 + y * 17) % 255, (x * y) % 255]),
      plana((x, y) => [x, y, 128]),
      plana((x, y) => (Math.hypot(x - 112, y - 130) < 80 ? [224, 172, 140] : [70, 90, 60])),
      plana(() => [20, 22, 28])
    ];
    const maxAjena = [];
    for (const a of ajenas) {
      const r = await motor.buscar(a, SIN_FILTROS, 12, -1);
      maxAjena.push(r.tipo === 'ok' ? r.parecidas[0].similitud : 0);
    }
    console.log('imágenes ajenas, similitud más alta:', maxAjena.map(x => x.toFixed(2)).join(' '));
    // Ruido, degradado y algo oscuro: "No encontré piezas parecidas".
    for (const a of [ajenas[0], ajenas[1], ajenas[3]]) expect(await motor.buscar(a, SIN_FILTROS)).toEqual({ tipo: 'nada-parecido' });
  }, 300_000);
});

