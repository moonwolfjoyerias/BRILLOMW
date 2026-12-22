import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { normalizarProducto } from './producto';
import { PALABRAS_IGNORADAS_BUSQUEDA, SINONIMOS_BUSQUEDA, interpretarBusqueda } from './busquedaSinonimos';
import { limpiarPregunta, linkBusqueda, mensajeContestar, piezasQueCoinciden, textoBitacora, whatsappSinNumero } from './linkBusqueda';

// Las 3 preguntas de ejemplo: mismas palabras que la página (scripts/busqueda.test.mjs del portal).
const PREGUNTAS: [string, string][] = [
  ['¿Tienen pulseras premium para niño?', 'pulseras premium niño'],
  ['piezas de búho para hombre', 'búho hombre'],
  ['dije de cruz y medalla de la Virgen de Guadalupe', 'dije cruz y medalla Virgen']
];

const prod = (id: string, d: Record<string, unknown>, stock = 2) =>
  normalizarProducto(id, { precioEtiqueta: 300, material: 'oro-laminado', calidad: 'premium', mostrarEnCatalogo: true, variantes: [{ id: 'v', stock }], ...d });
const CATALOGO = [
  prod('p1', { nombre: 'Esclava Osito', categoria: 'Pulseras', subcategoria: '', descripcion: 'Infantil, ajustable' }),
  prod('p2', { nombre: 'Pulsera Corazones Niña', categoria: 'Pulseras' }),
  prod('p3', { nombre: 'Pulsera Tenis', categoria: 'Pulseras', descripcion: 'Para dama' }),
  prod('p4', { nombre: 'Pulsera Bebé', categoria: 'Pulseras' }, 0), // agotada
  prod('p5', { nombre: 'Brazalete Niño', categoria: 'Pulseras', mostrarEnCatalogo: false }), // solo tienda
  prod('p6', { nombre: 'Dije Búho', categoria: 'Dijes', descripcion: 'Para caballero' }),
  prod('p7', { nombre: 'Dije Cruz Lisa', categoria: 'Dijes', subcategoria: 'cruces' }),
  prod('p8', { nombre: 'Medalla Guadalupe', categoria: 'Dijes', subcategoria: 'religiosos' })
];

describe('limpiar la pregunta (misma regla que la página)', () => {
  it.each(PREGUNTAS)('%s → %s', (pregunta, palabras) => {
    expect(limpiarPregunta(pregunta)).toBe(palabras);
  });
  it('si la página está junto (BRILLO_PORTAL_DIR), las listas y las palabras son idénticas', () => {
    const dir = process.env.BRILLO_PORTAL_DIR ?? '../-mw-joyeria-portal';
    const archivo = `${dir}/js/busqueda-sinonimos.js`;
    if (!existsSync(archivo)) return;
    const ctx: Record<string, unknown> = {};
    runInNewContext(`${readFileSync(archivo, 'utf8')}\n;globalThis.__r = { SINONIMOS_BUSQUEDA, PALABRAS_IGNORADAS_BUSQUEDA, interpretarBusqueda };`, ctx);
    const r = (ctx as { __r: { SINONIMOS_BUSQUEDA: string[][]; PALABRAS_IGNORADAS_BUSQUEDA: string[]; interpretarBusqueda: typeof interpretarBusqueda } }).__r;
    expect(JSON.parse(JSON.stringify(r.SINONIMOS_BUSQUEDA))).toEqual(SINONIMOS_BUSQUEDA);
    expect(JSON.parse(JSON.stringify(r.PALABRAS_IGNORADAS_BUSQUEDA))).toEqual(PALABRAS_IGNORADAS_BUSQUEDA);
    for (const [pregunta] of PREGUNTAS) expect(JSON.parse(JSON.stringify(r.interpretarBusqueda(pregunta)))).toEqual(interpretarBusqueda(pregunta));
  });
});

describe('piezas que coinciden: visibles en catálogo y con existencia', () => {
  it('pulseras premium para niño', () => {
    expect(piezasQueCoinciden(CATALOGO, interpretarBusqueda(limpiarPregunta(PREGUNTAS[0][0]))).map(p => p.id)).toEqual(['p1', 'p2']);
  });
  it('búho para hombre', () => {
    expect(piezasQueCoinciden(CATALOGO, interpretarBusqueda(limpiarPregunta(PREGUNTAS[1][0]))).map(p => p.id)).toEqual(['p6']);
  });
  it('cruz y Virgen: dos piezas distintas', () => {
    expect(piezasQueCoinciden(CATALOGO, interpretarBusqueda(limpiarPregunta(PREGUNTAS[2][0]))).map(p => p.id)).toEqual(['p7', 'p8']);
  });
  it('sin palabras no cuenta nada', () => {
    expect(piezasQueCoinciden(CATALOGO, interpretarBusqueda('hola buen día'))).toEqual([]);
  });
});

describe('mensaje', () => {
  it('con piezas: cuántas, el link y el tutorial', () => {
    const m = mensajeContestar('pulseras premium niño', 2);
    expect(m).toContain('¡Hola! Sí tenemos 2 piezas de pulseras premium niño. Míralas y apártalas aquí 👉 https://mwjoyeriayaccesorios.com/buscar?q=pulseras%20premium%20ni%C3%B1o');
    expect(m).toContain('¿No sabes cómo apartar? 👉 mwjoyeriayaccesorios.com/como-apartar');
    expect(mensajeContestar('búho hombre', 1)).toContain('Sí tenemos 1 pieza de búho hombre.');
  });
  it('sin piezas: lista de deseos', () => {
    expect(mensajeContestar('collar perlas', 0)).toBe('Por ahora no tenemos collar perlas, pero agrégalo a tu lista de deseos y te avisamos cuando llegue 👉 https://mwjoyeriayaccesorios.com/buscar?q=collar%20perlas');
  });
  it('link de hasta 80 caracteres; WhatsApp sin número; bitácora', () => {
    expect(decodeURIComponent(linkBusqueda('a '.repeat(60)).split('q=')[1]).length).toBeLessThanOrEqual(80);
    expect(whatsappSinNumero('hola 👉')).toBe('https://wa.me/?text=hola%20%F0%9F%91%89');
    expect(textoBitacora('pulseras premium niño', 2)).toBe('Contestó con link de búsqueda: pulseras premium niño (2 piezas)');
  });
});
