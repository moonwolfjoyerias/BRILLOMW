// Archivo de Excel (.xlsx) sin dependencias: una hoja, encabezado en
// negritas y columnas de dinero con formato $. El .xlsx es un ZIP de XML;
// aquí se arma sin comprimir (Excel lo abre igual). La página tiene la
// misma función en js/exportar-xlsx.js; si cambia una, cambia la otra.
//
// Opcional (solo BRILLO): gráficas nativas de Excel (DrawingML) que apuntan a
// celdas de la misma hoja, y celdas en negritas ({ titulo }). Si una hoja no
// trae `graficas`, el archivo sale exactamente igual que antes.
//
// Opcional (solo BRILLO, hojas para imprimir): celdas con estilo (bordes,
// relleno, alineación), celdas combinadas, alto de renglón y ajustes de
// impresión. Si ninguna hoja los usa, el archivo sale idéntico a antes.

/** Estilos de celda para hojas que se imprimen (cuadritos con borde). */
export type EstiloCelda =
  | 'encabezado'  // negritas, fondo lila claro, borde, centrado
  | 'borde'       // borde delgado
  | 'bordeTexto'  // borde, como texto (códigos de barras)
  | 'bordeNombre' // borde, baja de renglón
  | 'bordeCentro' // borde, centrado (números)
  | 'gris'        // borde y fondo gris claro (no aplica)
  | 'tituloHoja'  // negritas, más grande, sin borde
  | 'etiquetaChica' // letra chica gris, borde de abajo
  | 'lineaAbajo'; // solo borde de abajo

export type Celda = string | number | { dinero: number } | { titulo: string } | { valor?: string | number; estilo: EstiloCelda };

/** Celdas de una columna (0 = A), de la fila `desde` a la `hasta` (como en Excel: 1 = primera fila). */
export interface RangoCeldas { columna: number; desde: number; hasta: number }

export interface GraficaHoja {
  /** columnas = agrupadas; columnasApiladas = una encima de otra; barras = horizontales. */
  tipo: 'columnas' | 'columnasApiladas' | 'barras';
  titulo: string;
  categorias: RangoCeldas;
  /** Cada serie: celda con su nombre y sus valores. */
  series: { nombre: { columna: number; fila: number }; valores: RangoCeldas }[];
  /** Eje de valores con formato $. */
  dinero?: boolean;
  /** Esquina superior izquierda (columna 0 = A, fila 1 = primera) y tamaño en columnas × filas. */
  posicion: { columna: number; fila: number; columnas: number; filas: number };
}
export interface Hoja {
  nombre: string;
  /** `texto`: la columna es de texto (Excel no convierte códigos largos a "4.12E+11"). */
  columnas: { titulo: string; ancho?: number; texto?: boolean }[];
  /** Listas desplegables: en la columna `columna` (0 = A) solo se puede elegir de `valores`. */
  listas?: { columna: number; valores: string[] }[];
  /** Renglones que se pueden llenar (para el formato de texto y las listas). Por omisión, 1000. */
  renglonesLlenables?: number;
  filas: Celda[][];
  /** Sin fila de títulos: las columnas solo dan el ancho (reportes armados a mano). */
  sinEncabezado?: boolean;
  /** Gráficas nativas de Excel sobre celdas de esta misma hoja. */
  graficas?: GraficaHoja[];
  /** Celdas combinadas, como en Excel: ['A1:D1', 'E2:P2']. */
  combinadas?: string[];
  /** Alto (en puntos) de cada renglón de `filas`, en el mismo orden; undefined = el normal. */
  altos?: (number | undefined)[];
  /** Para imprimir: horizontal, a 1 página de ancho y renglones de título repetidos (1 = primera fila). */
  impresion?: { horizontal?: boolean; unaPaginaDeAncho?: boolean; repetirFilas?: [number, number] };
}

/** Colores de la marca para las series (morado, lila, dorado…). */
export const COLORES_GRAFICA = ['5E1A8A', 'B597E5', 'CB924F', 'C5ABF6', '3D1159'];

const xml = (s: string) =>
  s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '');

function columna(i: number): string {
  let s = '';
  for (i++; i > 0; i = Math.floor((i - 1) / 26)) s = String.fromCharCode(65 + ((i - 1) % 26)) + s;
  return s;
}

/** Índice en styles.xml de cada estilo (se agregan después de los 4 de siempre). */
const ESTILOS: Record<EstiloCelda, number> = {
  encabezado: 4, borde: 5, bordeTexto: 6, bordeNombre: 7, bordeCentro: 8, gris: 9, tituloHoja: 10, etiquetaChica: 11, lineaAbajo: 12
};
const conEstilo = (v: Celda): v is { valor?: string | number; estilo: EstiloCelda } => typeof v === 'object' && v !== null && 'estilo' in v;

function celda(ref: string, v: Celda, estilo = 0): string {
  if (conEstilo(v)) {
    const s = ESTILOS[v.estilo];
    return v.valor === undefined || v.valor === '' ? `<c r="${ref}" s="${s}"/>` : celda(ref, v.valor, s);
  }
  if (estilo === 0 && typeof v === 'string' && textoEn.has(ref.replace(/\d+$/, ''))) estilo = 3;
  if (typeof v === 'number') return Number.isFinite(v) ? `<c r="${ref}"${estilo ? ` s="${estilo}"` : ''}><v>${v}</v></c>` : `<c r="${ref}"/>`;
  if (typeof v === 'object') return 'titulo' in v ? celda(ref, v.titulo, 1) : celda(ref, v.dinero, 2);
  return `<c r="${ref}" t="inlineStr"${estilo ? ` s="${estilo}"` : ''}><is><t xml:space="preserve">${xml(v)}</t></is></c>`;
}

/** Columnas de texto de la hoja que se está armando (para el estilo de cada celda). */
let textoEn = new Set<string>();

function hojaXml(h: Hoja, conDibujo = false): string {
  textoEn = new Set(h.columnas.flatMap((c, i) => (c.texto ? [columna(i)] : [])));
  const cols = h.columnas.map((c, i) => `<col min="${i + 1}" max="${i + 1}" width="${c.ancho ?? 15}" customWidth="1"${c.texto ? ' style="3"' : ''}/>`).join('');
  const hasta = (h.renglonesLlenables ?? 1000) + 1;
  const listas = (h.listas ?? []).filter(l => l.valores.length);
  const validaciones = listas.length
    ? `<dataValidations count="${listas.length}">${listas.map(l => `<dataValidation type="list" allowBlank="1" showErrorMessage="1" errorTitle="Valor no válido" error="Elige una opción de la lista." sqref="${columna(l.columna)}2:${columna(l.columna)}${hasta}"><formula1>${xml(`"${l.valores.join(',')}"`)}</formula1></dataValidation>`).join('')}</dataValidations>`
    : '';
  const inicio = h.sinEncabezado ? 1 : 2;
  const enc = h.sinEncabezado ? '' : `<row r="1">${h.columnas.map((c, i) => celda(`${columna(i)}1`, c.titulo, 1)).join('')}</row>`;
  const alto = (r: number) => { const a = h.altos?.[r]; return a ? ` ht="${a}" customHeight="1"` : ''; };
  const filas = h.filas.map((f, r) => `<row r="${r + inicio}"${alto(r)}>${f.map((v, i) => celda(`${columna(i)}${r + inicio}`, v)).join('')}</row>`).join('');
  const congelar = h.sinEncabezado ? '' : '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>';
  // Solo si la hoja los pide (las demás salen igual que siempre).
  const combinadas = h.combinadas?.length ? `<mergeCells count="${h.combinadas.length}">${h.combinadas.map(r => `<mergeCell ref="${r}"/>`).join('')}</mergeCells>` : '';
  const imp = h.impresion;
  const ajustar = imp?.unaPaginaDeAncho ? '<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>' : '';
  const pagina = imp
    ? `<printOptions horizontalCentered="1"/><pageMargins left="0.4" right="0.4" top="0.5" bottom="0.5" header="0.3" footer="0.3"/><pageSetup paperSize="1"${imp.horizontal ? ' orientation="landscape"' : ''}${imp.unaPaginaDeAncho ? ' fitToWidth="1" fitToHeight="0"' : ''}/>`
    : '';
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"${conDibujo ? ' xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"' : ''}>${ajustar}${congelar}<cols>${cols}</cols><sheetData>${enc}${filas}</sheetData>${combinadas}${validaciones}${pagina}${conDibujo ? '<drawing r:id="rId1"/>' : ''}</worksheet>`;
}

// ------------------------------------------------------------ gráficas (DrawingML)

const NS_C = 'http://schemas.openxmlformats.org/drawingml/2006/chart';
const NS_A = 'http://schemas.openxmlformats.org/drawingml/2006/main';
const NS_R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

/** Valor de una celda de la hoja (fila 1 = primera fila del archivo). */
function valorEn(h: Hoja, columnaI: number, fila: number): Celda | undefined {
  if (!h.sinEncabezado && fila === 1) return h.columnas[columnaI]?.titulo;
  const r = h.filas[fila - (h.sinEncabezado ? 1 : 2)];
  return r?.[columnaI];
}
const comoTexto = (v: Celda | undefined): string => (v === undefined ? '' : typeof v === 'object' ? ('titulo' in v ? v.titulo : 'dinero' in v ? String(v.dinero) : String(v.valor ?? '')) : String(v));
const comoNumero = (v: Celda | undefined) => (typeof v === 'number' ? v : v && typeof v === 'object' && 'dinero' in v ? v.dinero : null);

/** Referencia absoluta: 'Ventas'!$B$5:$B$20 (el nombre de la hoja entre comillas, con '' si trae '). */
function referencia(hoja: string, columnaI: number, desde: number, hasta?: number): string {
  const c = columna(columnaI);
  return `'${hoja.replace(/'/g, "''")}'!$${c}$${desde}${hasta === undefined ? '' : `:$${c}$${hasta}`}`;
}

function cacheTexto(h: Hoja, r: RangoCeldas): string {
  const n = r.hasta - r.desde + 1;
  const pts = Array.from({ length: n }, (_, i) => `<c:pt idx="${i}"><c:v>${xml(comoTexto(valorEn(h, r.columna, r.desde + i)))}</c:v></c:pt>`).join('');
  return `<c:strCache><c:ptCount val="${n}"/>${pts}</c:strCache>`;
}
function cacheNumeros(h: Hoja, r: RangoCeldas, formato: string): string {
  const n = r.hasta - r.desde + 1;
  const pts = Array.from({ length: n }, (_, i) => { const v = comoNumero(valorEn(h, r.columna, r.desde + i)); return v === null || !Number.isFinite(v) ? '' : `<c:pt idx="${i}"><c:v>${v}</c:v></c:pt>`; }).join('');
  return `<c:numCache><c:formatCode>${xml(formato)}</c:formatCode><c:ptCount val="${n}"/>${pts}</c:numCache>`;
}

const FORMATO_DINERO = '"$"#,##0';

function graficaXml(h: Hoja, nombreHoja: string, g: GraficaHoja): string {
  const horizontal = g.tipo === 'barras';
  const apilada = g.tipo === 'columnasApiladas';
  const formato = g.dinero ? FORMATO_DINERO : 'General';
  const series = g.series.map((s, i) => `<c:ser><c:idx val="${i}"/><c:order val="${i}"/>`
    + `<c:tx><c:strRef><c:f>${xml(referencia(nombreHoja, s.nombre.columna, s.nombre.fila))}</c:f><c:strCache><c:ptCount val="1"/><c:pt idx="0"><c:v>${xml(comoTexto(valorEn(h, s.nombre.columna, s.nombre.fila)))}</c:v></c:pt></c:strCache></c:strRef></c:tx>`
    + `<c:spPr><a:solidFill><a:srgbClr val="${COLORES_GRAFICA[i % COLORES_GRAFICA.length]}"/></a:solidFill></c:spPr><c:invertIfNegative val="0"/>`
    + `<c:cat><c:strRef><c:f>${xml(referencia(nombreHoja, g.categorias.columna, g.categorias.desde, g.categorias.hasta))}</c:f>${cacheTexto(h, g.categorias)}</c:strRef></c:cat>`
    + `<c:val><c:numRef><c:f>${xml(referencia(nombreHoja, s.valores.columna, s.valores.desde, s.valores.hasta))}</c:f>${cacheNumeros(h, s.valores, formato)}</c:numRef></c:val>`
    + '</c:ser>').join('');
  const texto = (sz: number, negrita: boolean) => `<c:txPr><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr sz="${sz}"${negrita ? ' b="1"' : ''}><a:solidFill><a:srgbClr val="3A3340"/></a:solidFill></a:defRPr></a:pPr><a:endParaRPr lang="es-MX"/></a:p></c:txPr>`;
  const linea = '<c:spPr><a:ln w="9525"><a:solidFill><a:srgbClr val="E6DFF0"/></a:solidFill></a:ln></c:spPr>';
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<c:chartSpace xmlns:c="${NS_C}" xmlns:a="${NS_A}" xmlns:r="${NS_R}"><c:roundedCorners val="0"/><c:chart>`
    + `<c:title><c:tx><c:rich><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr sz="1300" b="1"/></a:pPr><a:r><a:rPr lang="es-MX" sz="1300" b="1"><a:solidFill><a:srgbClr val="5E1A8A"/></a:solidFill></a:rPr><a:t>${xml(g.titulo)}</a:t></a:r></a:p></c:rich></c:tx><c:overlay val="0"/></c:title>`
    + '<c:autoTitleDeleted val="0"/><c:plotArea><c:layout/>'
    + `<c:barChart><c:barDir val="${horizontal ? 'bar' : 'col'}"/><c:grouping val="${apilada ? 'stacked' : 'clustered'}"/><c:varyColors val="0"/>${series}<c:gapWidth val="${horizontal ? 60 : 80}"/>${apilada ? '<c:overlap val="100"/>' : ''}<c:axId val="111"/><c:axId val="222"/></c:barChart>`
    // Barras horizontales: la primera fila de la tabla queda arriba (eje invertido) y los valores abajo.
    + `<c:catAx><c:axId val="111"/><c:scaling><c:orientation val="${horizontal ? 'maxMin' : 'minMax'}"/></c:scaling><c:delete val="0"/><c:axPos val="${horizontal ? 'l' : 'b'}"/><c:numFmt formatCode="General" sourceLinked="0"/><c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/>${linea}${texto(900, false)}<c:crossAx val="222"/><c:crosses val="autoZero"/><c:auto val="1"/><c:lblAlgn val="ctr"/><c:lblOffset val="100"/><c:noMultiLvlLbl val="0"/></c:catAx>`
    + `<c:valAx><c:axId val="222"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="${horizontal ? 'b' : 'l'}"/><c:majorGridlines>${linea}</c:majorGridlines><c:numFmt formatCode="${xml(formato)}" sourceLinked="0"/><c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/><c:spPr><a:ln><a:noFill/></a:ln></c:spPr>${texto(900, false)}<c:crossAx val="111"/><c:crosses val="${horizontal ? 'max' : 'autoZero'}"/><c:crossBetween val="between"/></c:valAx>`
    + '</c:plotArea>'
    + (g.series.length > 1 ? `<c:legend><c:legendPos val="b"/><c:overlay val="0"/>${texto(900, false)}</c:legend>` : '')
    + '<c:plotVisOnly val="1"/><c:dispBlanksAs val="gap"/></c:chart>'
    + '<c:spPr><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill><a:ln w="9525"><a:solidFill><a:srgbClr val="E6DFF0"/></a:solidFill></a:ln></c:spPr>'
    + '</c:chartSpace>';
}

function dibujoXml(gs: GraficaHoja[]): string {
  const anclas = gs.map((g, i) => {
    const p = g.posicion;
    return '<xdr:twoCellAnchor editAs="oneCell">'
      + `<xdr:from><xdr:col>${p.columna}</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>${p.fila - 1}</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from>`
      + `<xdr:to><xdr:col>${p.columna + p.columnas}</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>${p.fila - 1 + p.filas}</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:to>`
      + `<xdr:graphicFrame macro=""><xdr:nvGraphicFramePr><xdr:cNvPr id="${i + 2}" name="${xml(`Gráfica ${i + 1}`)}"/><xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr>`
      + '<xdr:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/></xdr:xfrm>'
      + `<a:graphic><a:graphicData uri="${NS_C}"><c:chart xmlns:c="${NS_C}" r:id="rId${i + 1}"/></a:graphicData></a:graphic></xdr:graphicFrame><xdr:clientData/></xdr:twoCellAnchor>`;
  }).join('');
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="${NS_A}" xmlns:r="${NS_R}">${anclas}</xdr:wsDr>`;
}

const rels = (lista: [string, string][]) => `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${lista.map(([tipo, destino], i) => `<Relationship Id="rId${i + 1}" Type="${tipo}" Target="${destino}"/>`).join('')}</Relationships>`;

function archivos(hojas: Hoja[]): [string, string][] {
  const limpios = hojas.map((h, i) => h.nombre.replace(/[\\/?*[\]:]/g, ' ').slice(0, 31) || `Hoja${i + 1}`);
  const nombres = limpios.map(xml);
  // Gráficas: un dibujo por hoja que las tenga y un archivo por gráfica (numerados en todo el libro).
  const extra: [string, string][] = [];
  const tipos: string[] = [];
  const conDibujo = new Set<number>();
  let nDibujo = 0, nGrafica = 0;
  hojas.forEach((h, i) => {
    const gs = (h.graficas ?? []).filter(g => g.series.length && g.categorias.hasta >= g.categorias.desde);
    if (!gs.length) return;
    conDibujo.add(i);
    const d = ++nDibujo;
    const primera = nGrafica + 1;
    extra.push([`xl/worksheets/_rels/sheet${i + 1}.xml.rels`, rels([['http://schemas.openxmlformats.org/officeDocument/2006/relationships/drawing', `../drawings/drawing${d}.xml`]])]);
    extra.push([`xl/drawings/drawing${d}.xml`, dibujoXml(gs)]);
    extra.push([`xl/drawings/_rels/drawing${d}.xml.rels`, rels(gs.map((_, k) => ['http://schemas.openxmlformats.org/officeDocument/2006/relationships/chart', `../charts/chart${primera + k}.xml`]))]);
    tipos.push(`<Override PartName="/xl/drawings/drawing${d}.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/>`);
    gs.forEach(g => {
      const n = ++nGrafica;
      extra.push([`xl/charts/chart${n}.xml`, graficaXml(h, limpios[i], g)]);
      tipos.push(`<Override PartName="/xl/charts/chart${n}.xml" ContentType="application/vnd.openxmlformats-officedocument.drawingml.chart+xml"/>`);
    });
  });
  return [
    ['[Content_Types].xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${hojas.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${tipos.join('')}</Types>`],
    ['_rels/.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
    ['xl/workbook.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${nombres.map((n, i) => `<sheet name="${n}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets>${titulosImpresion(hojas, limpios)}</workbook>`],
    ['xl/_rels/workbook.xml.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${hojas.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${hojas.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`],
    ['xl/styles.xml', hojas.some(usaEstilos) ? ESTILOS_IMPRESION : ESTILOS_BASE],
    ...hojas.map((h, i): [string, string] => [`xl/worksheets/sheet${i + 1}.xml`, hojaXml(h, conDibujo.has(i))]),
    ...extra
  ];
}

// Estilos de siempre (4). Los archivos que no usan celdas con estilo llevan EXACTAMENTE estos.
const ESTILOS_BASE = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="1"><numFmt numFmtId="164" formatCode="&quot;$&quot;#,##0.00"/></numFmts><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="4"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/><xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="49" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;

// Los mismos 4 y, después, los de las hojas para imprimir (ver ESTILOS): letra
// grande y chica gris, fondo lila claro (#EFE6F5) y gris claro, borde delgado
// completo y solo abajo.
const BORDE = '<left style="thin"><color rgb="FF808080"/></left><right style="thin"><color rgb="FF808080"/></right><top style="thin"><color rgb="FF808080"/></top><bottom style="thin"><color rgb="FF808080"/></bottom><diagonal/>';
const xf = (o: { fmt?: number; font?: number; fill?: number; borde?: number; alinear?: string }) =>
  `<xf numFmtId="${o.fmt ?? 0}" fontId="${o.font ?? 0}" fillId="${o.fill ?? 0}" borderId="${o.borde ?? 0}" xfId="0"${o.fmt ? ' applyNumberFormat="1"' : ''}${o.font ? ' applyFont="1"' : ''}${o.fill ? ' applyFill="1"' : ''}${o.borde ? ' applyBorder="1"' : ''}${o.alinear ? ` applyAlignment="1"><alignment ${o.alinear}/></xf>` : '/>'}`;
const ESTILOS_IMPRESION = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="1"><numFmt numFmtId="164" formatCode="&quot;$&quot;#,##0.00"/></numFmts>`
  + '<fonts count="4"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="14"/><color rgb="FF5E1A8A"/><name val="Calibri"/></font><font><sz val="8"/><color rgb="FF808080"/><name val="Calibri"/></font></fonts>'
  + '<fills count="4"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFEFE6F5"/><bgColor indexed="64"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFE3E3E3"/><bgColor indexed="64"/></patternFill></fill></fills>'
  + `<borders count="3"><border><left/><right/><top/><bottom/><diagonal/></border><border>${BORDE}</border><border><left/><right/><top/><bottom style="thin"><color rgb="FF808080"/></bottom><diagonal/></border></borders>`
  + '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>'
  + '<cellXfs count="13"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/><xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="49" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>'
  + xf({ font: 1, fill: 2, borde: 1, alinear: 'horizontal="center" vertical="center" wrapText="1"' })
  + xf({ borde: 1, alinear: 'vertical="center"' })
  + xf({ fmt: 49, borde: 1, alinear: 'vertical="center"' })
  + xf({ borde: 1, alinear: 'vertical="center" wrapText="1"' })
  + xf({ borde: 1, alinear: 'horizontal="center" vertical="center"' })
  + xf({ fill: 3, borde: 1 })
  + xf({ font: 2, alinear: 'vertical="center"' })
  + xf({ font: 3, borde: 2, alinear: 'vertical="center"' })
  + xf({ borde: 2 })
  + '</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>';

const usaEstilos = (h: Hoja) => h.filas.some(f => f.some(conEstilo));

/** Renglones de título que se repiten al imprimir (solo hojas que lo pidan). */
function titulosImpresion(hojas: Hoja[], limpios: string[]): string {
  const ns = hojas.flatMap((h, i) => {
    const r = h.impresion?.repetirFilas;
    return r ? [`<definedName name="_xlnm.Print_Titles" localSheetId="${i}">${xml(`'${limpios[i].replace(/'/g, "''")}'!$${r[0]}:$${r[1]}`)}</definedName>`] : [];
  });
  return ns.length ? `<definedNames>${ns.join('')}</definedNames>` : '';
}

const TABLA_CRC = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(b: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < b.length; i++) c = TABLA_CRC[(c ^ b[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** ZIP sin comprimir (método 0). */
function zip(entradas: [string, Uint8Array][]): Uint8Array {
  const enc = new TextEncoder();
  const partes: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let pos = 0;
  for (const [nombre, datos] of entradas) {
    const n = enc.encode(nombre);
    const crc = crc32(datos);
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true);
    local.setUint16(6, 0x0800, true); // nombres en UTF-8
    local.setUint16(10, 0, true);
    local.setUint16(12, 0x21, true); // 1980-01-01
    local.setUint32(14, crc, true);
    local.setUint32(18, datos.length, true);
    local.setUint32(22, datos.length, true);
    local.setUint16(26, n.length, true);
    partes.push(new Uint8Array(local.buffer), n, datos);
    const c = new DataView(new ArrayBuffer(46));
    c.setUint32(0, 0x02014b50, true);
    c.setUint16(4, 20, true);
    c.setUint16(6, 20, true);
    c.setUint16(8, 0x0800, true);
    c.setUint16(14, 0x21, true);
    c.setUint32(16, crc, true);
    c.setUint32(20, datos.length, true);
    c.setUint32(24, datos.length, true);
    c.setUint16(28, n.length, true);
    c.setUint32(42, pos, true);
    central.push(new Uint8Array(c.buffer), n);
    pos += 30 + n.length + datos.length;
  }
  const tamCentral = central.reduce((s, b) => s + b.length, 0);
  const fin = new DataView(new ArrayBuffer(22));
  fin.setUint32(0, 0x06054b50, true);
  fin.setUint16(8, entradas.length, true);
  fin.setUint16(10, entradas.length, true);
  fin.setUint32(12, tamCentral, true);
  fin.setUint32(16, pos, true);
  const todo = [...partes, ...central, new Uint8Array(fin.buffer)];
  const out = new Uint8Array(todo.reduce((s, b) => s + b.length, 0));
  let o = 0;
  for (const b of todo) { out.set(b, o); o += b.length; }
  return out;
}

/** Libro con una o varias hojas. */
export function xlsx(h: Hoja | Hoja[]): Uint8Array {
  const enc = new TextEncoder();
  const hojas = Array.isArray(h) ? h : [h];
  return zip(archivos(hojas.length ? hojas : [{ nombre: 'Hoja1', columnas: [], filas: [] }]).map(([n, t]) => [n, enc.encode(t)]));
}

export function descargarXlsx(h: Hoja | Hoja[], nombreArchivo: string) {
  const datos = xlsx(h);
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([datos.buffer as ArrayBuffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
  a.download = nombreArchivo;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
