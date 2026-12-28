// Estadísticas → Excel con gráficas nativas. Datos "claude_prueba" (inventados).
import { describe, expect, it } from 'vitest';
import { xlsx, type Hoja } from '../exportar/xlsx';
import { leerLibroXlsx } from '../exportar/leerXlsx';
import { HOJAS, SIN_LEER, juntar, libroEstadisticas, nombreArchivoEstadisticas, tablaBarras, tablaLista, tablaTiempo, type EstadoSeccion } from './excel';

/** Lee un ZIP sin comprimir y sin compresión (lo que arma xlsx.ts) → nombre → texto. */
function abrirZip(b: Uint8Array): Map<string, string> {
  const d = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let fin = -1;
  for (let i = b.length - 22; i >= 0; i--) if (d.getUint32(i, true) === 0x06054b50) { fin = i; break; }
  expect(fin).toBeGreaterThan(0);
  const total = d.getUint16(fin + 10, true);
  let p = d.getUint32(fin + 16, true);
  const out = new Map<string, string>();
  const dec = new TextDecoder();
  for (let n = 0; n < total; n++) {
    expect(d.getUint32(p, true)).toBe(0x02014b50);
    const tam = d.getUint32(p + 20, true), ln = d.getUint16(p + 28, true), le = d.getUint16(p + 30, true), lc = d.getUint16(p + 32, true);
    const local = d.getUint32(p + 42, true);
    const nombre = dec.decode(b.subarray(p + 46, p + 46 + ln));
    expect(d.getUint32(local, true)).toBe(0x04034b50);
    const ini = local + 30 + d.getUint16(local + 26, true) + d.getUint16(local + 28, true);
    out.set(nombre, dec.decode(b.subarray(ini, ini + tam)));
    p += 46 + ln + le + lc;
  }
  return out;
}

/** XML bien formado: una declaración, etiquetas balanceadas, atributos entre comillas, sin & sueltos. */
function bienFormado(t: string): string | null {
  const s = t.replace(/^<\?xml[^?]*\?>\s*/, '');
  if (/&(?!(amp|lt|gt|quot|apos|#\d+|#x[0-9a-f]+);)/i.test(s)) return 'ampersand suelto';
  const pila: string[] = [];
  const re = /<(\/?)([A-Za-z_][\w:.-]*)((?:\s+[\w:.-]+\s*=\s*(?:"[^"<]*"|'[^'<]*'))*)\s*(\/?)>|<|>/g;
  let m: RegExpExecArray | null, raices = 0;
  while ((m = re.exec(s))) {
    if (m[0] === '<') return `"<" suelto en ${m.index}`;
    if (m[0] === '>') continue; // ">" en texto es válido
    const [, cierre, nombre, , sola] = m;
    if (cierre) { if (pila.pop() !== nombre) return `cierre ${nombre} sin abrir`; }
    else if (!sola) { if (!pila.length) raices++; pila.push(nombre); }
    else if (!pila.length) raices++;
  }
  if (pila.length) return `sin cerrar: ${pila.join(',')}`;
  return raices === 1 ? null : `raíces: ${raices}`;
}

const serieDia = (n: number) => Array.from({ length: n }, (_, i) => ({ clave: `2026-12-${String(i + 1).padStart(2, '0')}`, etiqueta: `${i + 1} dic`, caja: 1000 + i * 10, apartado: 200 + i }));
const ranking = Array.from({ length: 20 }, (_, i) => ({ nombre: `Anillo claude_prueba ${i + 1}`, unidades: 40 - i, importe: (40 - i) * 350 }));

function secciones(): Map<string, EstadoSeccion> {
  const m = new Map<string, EstadoSeccion>();
  m.set('Ventas', { notas: ['Nota de ventas'], indicadores: [{ etiqueta: 'Ventas totales', valor: 45678.5, dinero: true }, { etiqueta: 'Compras', valor: 120 }], tablas: [tablaTiempo('Ventas por día', serieDia(10), [{ clave: 'caja', nombre: 'Caja' }, { clave: 'apartado', nombre: 'Pedidos' }], { dinero: true, periodo: 'Día' })] });
  m.set('Productos', { indicadores: [{ etiqueta: 'Productos en catálogo', valor: 300 }], tablas: [
    tablaBarras('Más vendidos', ranking.map(f => ({ etiqueta: f.nombre, valor: f.unidades })), { valor: 'Piezas', extra: { titulo: 'Importe', dinero: true, valores: ranking.map(f => f.importe) } }),
    tablaLista('Menos vendidos', [{ titulo: 'Nombre' }, { titulo: 'Piezas' }], [...ranking].reverse().map(f => [f.nombre, f.unidades])),
    tablaBarras('Sin rotación (mayor existencia)', ranking.map(f => ({ etiqueta: f.nombre, valor: f.unidades, detalle: 'Anillos' })), { valor: 'Piezas en existencia', detalle: 'Categoría' }),
    tablaLista('Agotados o no disponibles', [{ titulo: 'Producto' }, { titulo: 'Estado' }], [['Collar claude_prueba', 'sin existencia']])
  ] });
  m.set('Emprendedoras', { indicadores: [{ etiqueta: 'Registradas', valor: 50 }], tablas: [tablaTiempo('Altas por día', serieDia(3).map(d => ({ ...d, emprendedoras: 2, lideres: 1 })), [{ clave: 'emprendedoras', nombre: 'Emprendedoras' }, { clave: 'lideres', nombre: 'Líderes' }])] });
  m.set('Comisiones', 'error'); // una sección con error no rompe la descarga
  m.set('Nómina y staff', juntar([{ indicadores: [{ etiqueta: 'Total a pagar', valor: 9000, dinero: true }], tablas: [] }, 'error']));
  // Equipos, Inscripciones, Constancia y Uso: no cargaron (null)
  return m;
}
const meta = { desde: '2026-12-01', hasta: '2026-12-28', periodo: 'Este mes', filtros: ['Categoría: Anillos', 'Equipo de Ana Demo'], descargadoEn: new Date('2026-12-28T18:30:00Z'), por: 'Admin Demo' };

describe('Excel de Estadísticas', () => {
  const hojas = libroEstadisticas(meta, secciones());
  const bytes = xlsx(hojas);
  const zip = abrirZip(bytes);

  it('una hoja por sección, en orden, y nombre de archivo', async () => {
    expect(hojas.map(h => h.nombre)).toEqual(['Resumen', ...HOJAS]);
    const libro = await leerLibroXlsx(bytes.slice().buffer);
    expect(libro.map(h => h.nombre)).toEqual(['Resumen', ...HOJAS]);
    expect(nombreArchivoEstadisticas(meta)).toBe('Estadisticas MW 2026-12-01 a 2026-12-28.xlsx');
    const resumen = libro[0].filas.map(f => f.join(' '));
    expect(resumen.some(t => t.includes('Este mes (2026-12-01 a 2026-12-28)'))).toBe(true);
    expect(resumen.some(t => t.includes('Categoría: Anillos · Equipo de Ana Demo'))).toBe(true);
    expect(resumen.some(t => t.includes('28 de diciembre de 2026') && t.includes('hora de México'))).toBe(true);
    expect(resumen.some(t => t.includes('Admin Demo'))).toBe(true);
    expect(resumen.some(t => t.includes('Ventas totales 45678.5'))).toBe(true);
  });

  it('una sección con error o sin cargar dice "No se pudo leer esta sección"', async () => {
    const libro = await leerLibroXlsx(bytes.slice().buffer);
    const texto = (n: string) => libro.find(h => h.nombre === n)!.filas.flat().join(' ');
    for (const n of ['Comisiones', 'Equipos', 'Inscripciones', 'Constancia', 'Uso de la plataforma']) expect(texto(n)).toContain(SIN_LEER);
    expect(texto('Nómina y staff')).toContain('Total a pagar'); // la parte que sí cargó
    expect(texto('Nómina y staff')).toContain('no se pudo leer esta sección');
  });

  it('todo el ZIP y cada XML están bien formados, con gráficas en [Content_Types]', () => {
    for (const [nombre, t] of zip) if (nombre.endsWith('.xml') || nombre.endsWith('.rels')) expect([nombre, bienFormado(t)]).toEqual([nombre, null]);
    const charts = [...zip.keys()].filter(n => /^xl\/charts\/chart\d+\.xml$/.test(n));
    // Ventas 1, Productos 2 (Más vendidos y Sin rotación), Emprendedoras 1.
    expect(charts).toHaveLength(4);
    const tipos = zip.get('[Content_Types].xml')!;
    charts.forEach(c => expect(tipos).toContain(`PartName="/${c}" ContentType="application/vnd.openxmlformats-officedocument.drawingml.chart+xml"`));
    expect(tipos).toContain('application/vnd.openxmlformats-officedocument.drawing+xml');
    expect(zip.get('xl/worksheets/sheet2.xml')).toContain('<drawing r:id="rId1"/>');
    expect(zip.get('xl/worksheets/_rels/sheet2.xml.rels')).toContain('../drawings/drawing1.xml');
  });

  it('las gráficas apuntan a las celdas de su tabla (apiladas Caja/Pedidos; barras top 15) con los colores de la marca', async () => {
    const libro = await leerLibroXlsx(bytes.slice().buffer);
    const ventas = libro.find(h => h.nombre === 'Ventas')!.filas;
    const enc = ventas.findIndex(f => f[0] === 'Día' && f[1] === 'Caja') + 1; // fila de Excel (1 = primera)
    const c1 = zip.get('xl/charts/chart1.xml')!;
    expect(c1).toContain('<c:grouping val="stacked"/>');
    expect(c1).toContain('<c:barDir val="col"/>');
    expect(c1).toContain(`<c:f>'Ventas'!$A$${enc + 1}:$A$${enc + 10}</c:f>`);
    expect(c1).toContain(`<c:f>'Ventas'!$B$${enc + 1}:$B$${enc + 10}</c:f>`);
    expect(c1).toContain(`<c:f>'Ventas'!$C$${enc + 1}:$C$${enc + 10}</c:f>`);
    expect(c1).toContain(`<c:f>'Ventas'!$B$${enc}</c:f>`);
    expect(c1).toContain('<a:srgbClr val="5E1A8A"/>');
    expect(c1).toContain('<a:srgbClr val="B597E5"/>');
    expect(c1).toContain('formatCode="&quot;$&quot;#,##0"');
    expect(c1).toContain('<a:t>Ventas por día</a:t>');
    // Las celdas de ese rango son las de la tabla.
    expect(ventas[enc][1]).toBe(1000);
    expect(ventas[enc + 9][2]).toBe(209);

    const prod = libro.find(h => h.nombre === 'Productos')!.filas;
    const encMas = prod.findIndex(f => f[0] === 'Nombre' && f[1] === 'Piezas' && f[2] === 'Importe') + 1;
    const c2 = zip.get('xl/charts/chart2.xml')!;
    expect(c2).toContain('<c:barDir val="bar"/>');
    expect(c2).toContain(`<c:f>'Productos'!$B$${encMas + 1}:$B$${encMas + 15}</c:f>`); // top 15 de 20
    expect(c2).toContain('<a:t>Más vendidos</a:t>');
    expect(prod.filter(f => String(f[0]).startsWith('Anillo claude_prueba')).length).toBeGreaterThanOrEqual(60); // todas las filas (no solo 8)
    expect(zip.get('xl/charts/chart3.xml')).toContain('<a:t>Sin rotación (mayor existencia)</a:t>');
  });

  it('el Excel de siempre (sin gráficas) no cambia: sin dibujos ni relaciones nuevas', () => {
    const h: Hoja = { nombre: 'Clientes', columnas: [{ titulo: 'Nombre' }, { titulo: 'Total' }], filas: [['Ana Demo', { dinero: 10 }]] };
    const z = abrirZip(xlsx(h));
    expect([...z.keys()].sort()).toEqual(['[Content_Types].xml', '_rels/.rels', 'xl/_rels/workbook.xml.rels', 'xl/styles.xml', 'xl/workbook.xml', 'xl/worksheets/sheet1.xml']);
    expect(z.get('xl/worksheets/sheet1.xml')).not.toContain('drawing');
    expect(z.get('xl/worksheets/sheet1.xml')).toContain('<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews>');
  });
});
