// "Leer código de una foto": QR generados en la prueba (datos inventados "claude_prueba"). Sin navegador ni Firebase.
import { describe, expect, it, vi } from 'vitest';
import qrcode from 'qrcode-generator';
import { TEXTO_NO_SE_PUDO_LEER, areaVisible, ajustarRect, leerFoto, leerPixeles, lectorJsQR, medidasReducidas, recortar, reducir, rotar, type Pixeles } from './leerFoto';
import { resolverCodigoConteo } from '../apartados/escanear';
import { escanearParaAgregar } from '../ubicaciones/escanear';
import { normalizarProducto } from '../pagina/producto';

/** Lienzo blanco con un QR dibujado en (x, y), `modulo` px por cuadrito y margen blanco. */
function conQR(texto: string, ancho: number, alto: number, x: number, y: number, modulo: number): Pixeles {
  const qr = qrcode(0, 'M'); qr.addData(texto); qr.make();
  const n = qr.getModuleCount();
  const data = new Uint8ClampedArray(ancho * alto * 4).fill(255);
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) {
    if (!qr.isDark(r, c)) continue;
    for (let dy = 0; dy < modulo; dy++) for (let dx = 0; dx < modulo; dx++) {
      const o = ((y + r * modulo + dy) * ancho + (x + c * modulo + dx)) * 4;
      data[o] = data[o + 1] = data[o + 2] = 0;
    }
  }
  return { data, width: ancho, height: alto };
}
const blanco = (w: number, h: number): Pixeles => ({ data: new Uint8ClampedArray(w * h * 4).fill(255), width: w, height: h });

describe('leer código de una foto', () => {
  it('lee el QR de una imagen y lo entrega como un escaneo', async () => {
    const lector = await lectorJsQR();
    const onCodigo = vi.fn();
    const r = await leerFoto(conQR('CLAUDEPRUEBA001', 800, 600, 250, 150, 8), lector, onCodigo);
    expect(r).toEqual({ ok: true, codigo: 'CLAUDEPRUEBA001' });
    expect(onCodigo).toHaveBeenCalledWith('CLAUDEPRUEBA001');
  });

  it('una imagen sin QR da el mensaje y no entrega nada', async () => {
    const onCodigo = vi.fn();
    const r = await leerFoto(blanco(640, 480), await lectorJsQR(), onCodigo);
    expect(r).toEqual({ ok: false, mensaje: 'No se pudo leer el código. Acerca más el QR o escribe el número del código en la barra.' });
    expect(TEXTO_NO_SE_PUDO_LEER).toBe(r.ok ? '' : r.mensaje);
    expect(onCodigo).not.toHaveBeenCalled();
  });

  it('QR chico en una foto grande: reducida a 2000 px no se lee; el recorte del área visible sí', async () => {
    const lector = await lectorJsQR();
    const foto = conQR('CLAUDEPRUEBA-CHICO', 3200, 2400, 2100, 1500, 1);
    const chica = reducir(foto);
    expect([chica.width, chica.height]).toEqual([2000, 1500]);
    expect(await leerPixeles(chica, lector)).toBeNull();
    // El visor muestra la foto reducida; lo visible se traduce a la foto original y se lee ahí.
    const visible = areaVisible({ ancho: 400, alto: 300 }, { x: -1250 * 4, y: -890 * 4, escala: 4 }, chica); // acercado ×4 sobre el QR
    const f = 3200 / chica.width;
    const enOriginal = ajustarRect({ x: visible.x * f, y: visible.y * f, w: visible.w * f, h: visible.h * f }, foto.width, foto.height);
    expect(await leerPixeles(recortar(foto, enOriginal), lector)).toBe('CLAUDEPRUEBA-CHICO');
  });

  it('prueba girada: un QR de cabeza también se lee', async () => {
    const lector = await lectorJsQR();
    expect(await leerPixeles(rotar(conQR('CLAUDEPRUEBA-GIRO', 600, 600, 150, 150, 6), 180), lector)).toBe('CLAUDEPRUEBA-GIRO');
    expect(medidasReducidas(4000, 3000)).toEqual({ width: 2000, height: 1500, escala: 0.5 });
    expect(medidasReducidas(800, 600).escala).toBe(1);
  });

  it('el código leído sigue el mismo camino que un escaneo (Revisión y Vitrinas)', async () => {
    const productos = [normalizarProducto('claude_prueba_anillo', { nombre: 'Anillo Demo', codigo: 'ANIX900000001XP', variantes: [{ id: 't7', color: '', talla: '7', stock: 1, codigo: 'ANIX900000001#7XP' }] })];
    let leido = '';
    await leerFoto(conQR(']Q1ANIX900000001#7XP', 700, 700, 200, 200, 6), await lectorJsQR(), t => { leido = t; });
    expect(resolverCodigoConteo(productos, leido)).toEqual(resolverCodigoConteo(productos, 'ANIX900000001#7XP'));
    expect(resolverCodigoConteo(productos, leido)).toMatchObject({ tipo: 'encontrado', varianteId: 't7' });
    expect(escanearParaAgregar(productos, leido, null)).toMatchObject({ tipo: 'elegida', varianteId: 't7' });
  });
});
