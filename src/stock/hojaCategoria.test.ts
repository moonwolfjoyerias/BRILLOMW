// Hoja por categoría (Excel) para contar a mano. Datos "claude_prueba".
import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { createElement } from 'react';
import { xlsx, type Celda } from '../exportar/xlsx';
import { LUGARES, cantidadDe, hojaCategoria, libroHoja, nombreArchivoHoja, tallasDe, TODAS } from './hojaCategoria';
import { BotonHojaCategoria, puedeHojaCategoria } from '../vistas/HojaCategoria';
import type { PerfilUsuario } from '../sesion/perfil';

const anillo = (nombre: string, codigo: string, tallas: [string, number][]) => ({ nombre, codigo, categoria: 'Anillos', variantes: tallas.map(([talla, stock]) => ({ talla, stock })) });
const productos = [
  anillo('Anillo Luna Demo', '412345678901', [['6', 1], ['7', 2], ['8', 0], ['9', 3], ['10', 1]]),
  anillo('Anillo Corazón Demo', '412345678902', [['6', 1], ['7', 1], ['8', 1], ['10', 2]]), // sin talla 9
  anillo('Anillo Sol Demo', 'CLAUDE3', [['10', 4], ['6', 1]]),
  { nombre: 'Arete Única Demo', codigo: 'CLAUDE4', categoria: 'Aretes', variantes: [{ talla: 'Única', stock: 5 }] },
  { nombre: 'Arete Flor Demo', codigo: 'CLAUDE5', categoria: 'aretes', variantes: [{ talla: '', stock: 2 }, { talla: '', stock: 1 }] },
  { nombre: 'Reparación Demo', codigo: 'SERV', categoria: 'Anillos', servicio: true, variantes: [{ talla: '', stock: 0 }] }
];
const valor = (c: Celda | undefined) => (c && typeof c === 'object' && 'estilo' in c ? c.valor : c);
const estilo = (c: Celda | undefined) => (c && typeof c === 'object' && 'estilo' in c ? c.estilo : null);

describe('Hoja por categoría', () => {
  const h = hojaCategoria('Anillos', productos, '2026-12-30');
  const iVar = 3 + LUGARES.length;

  it('encabezado de dos filas: títulos combinados ¿Dónde está? y Variante; tallas 6 a 10 en orden numérico', () => {
    expect(valor(h.filas[0][0])).toBe('Hoja de conteo — Anillos — 2026-12-30');
    expect(h.filas[1].slice(0, 4).map(valor)).toEqual(['Código de barras', 'Nombre', 'Cantidad', '¿Dónde está?']);
    expect(valor(h.filas[1][iVar])).toBe('Variante');
    expect(h.filas[2].slice(3, iVar).map(valor)).toEqual(['V1', 'V2', 'V3', 'V4', 'V5', 'V6', 'V7', 'V8', 'V9', 'V10', 'MM', 'Caja']);
    expect(h.filas[2].slice(iVar).map(valor)).toEqual(['6', '7', '8', '9', '10']);
    expect(h.filas[1].every(c => estilo(c) === 'encabezado') && h.filas[2].every(c => estilo(c) === 'encabezado')).toBe(true);
    expect(h.combinadas).toEqual(expect.arrayContaining(['A1:T1', 'A2:A3', 'B2:B3', 'C2:C3', 'D2:O2', 'P2:T2']));
    expect(tallasDe([anillo('x', '', [['10', 1], ['6.5', 1], ['6', 1], ['M', 1]])])).toEqual(['6', '6.5', '10', 'M']);
  });

  it('un renglón por producto (sin servicios), alfabético; Cantidad = suma de variantes; el anillo sin talla 9 tiene su cuadrito 9 gris', () => {
    const prods = h.filas.slice(3).filter((_, i) => i % 2 === 0);
    expect(prods.map(f => valor(f[1]))).toEqual(['Anillo Corazón Demo', 'Anillo Luna Demo', 'Anillo Sol Demo']);
    expect(prods.map(f => valor(f[2]))).toEqual([5, 7, 5]);
    expect(cantidadDe(productos[0])).toBe(7);
    const corazon = prods[0];
    expect(estilo(corazon[0])).toBe('bordeTexto');
    expect(valor(corazon[0])).toBe('412345678902');
    expect(corazon.slice(3, iVar).every(c => estilo(c) === 'borde' && valor(c) === undefined)).toBe(true);
    expect(corazon.slice(iVar).map(estilo)).toEqual(['borde', 'borde', 'borde', 'gris', 'borde']);
    expect(prods[1].slice(iVar).map(estilo)).toEqual(['borde', 'borde', 'borde', 'borde', 'borde']);
    expect(prods[2].slice(iVar).map(estilo)).toEqual(['borde', 'gris', 'gris', 'gris', 'borde']);
    expect(corazon.slice(iVar).every(c => valor(c) === undefined)).toBe(true);
  });

  it('después de cada producto viene su renglón de observaciones (Obs.: + línea combinada, alto 28)', () => {
    const resto = h.filas.slice(3);
    expect(resto).toHaveLength(6);
    resto.forEach((f, i) => {
      if (i % 2 === 0) { expect(typeof valor(f[1])).toBe('string'); expect(h.altos![3 + i]).toBe(22); return; }
      expect(valor(f[0])).toBe('Obs.:');
      expect(estilo(f[0])).toBe('etiquetaChica');
      expect(f.slice(1).every(c => estilo(c) === 'lineaAbajo' && valor(c) === undefined)).toBe(true);
      expect(h.altos![3 + i]).toBe(28);
      expect(h.combinadas).toContain(`B${4 + i}:T${4 + i}`);
    });
  });

  it('categoría sin tallas: 5 cuadritos sin título', () => {
    const a = hojaCategoria('Aretes', productos, '2026-12-30');
    expect(a.filas[2].slice(iVar).map(valor)).toEqual([undefined, undefined, undefined, undefined, undefined]);
    expect(a.filas.slice(3).filter((_, i) => i % 2 === 0).map(f => [valor(f[1]), valor(f[2])])).toEqual([['Arete Flor Demo', 3], ['Arete Única Demo', 5]]);
    expect(a.filas[3].slice(iVar).every(c => estilo(c) === 'borde')).toBe(true);
  });

  it('para imprimir: horizontal, 1 página de ancho, encabezado repetido; cuadritos de 6 y renglones de 22; código como texto', () => {
    expect(h.impresion).toEqual({ horizontal: true, unaPaginaDeAncho: true, repetirFilas: [2, 3] });
    expect(h.columnas.slice(3).every(c => (c.ancho ?? 0) >= 6)).toBe(true);
    expect(h.columnas[0].texto).toBe(true);
    // El ZIP va sin comprimir: el XML se lee tal cual.
    const todo = new TextDecoder().decode(xlsx(h));
    const hoja = todo;
    expect(hoja).toContain('<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>');
    expect(hoja).toContain('orientation="landscape" fitToWidth="1" fitToHeight="0"');
    expect(hoja).toContain('<mergeCell ref="D2:O2"/>');
    expect(hoja).toMatch(/<row r="4" ht="22" customHeight="1">/);
    expect(hoja).toMatch(/<row r="5" ht="28" customHeight="1">/);
    expect(hoja).toContain('<c r="A5" t="inlineStr" s="11"><is><t xml:space="preserve">Obs.:</t></is></c>');
    expect(todo).toContain(`<definedName name="_xlnm.Print_Titles" localSheetId="0">'Anillos'!$2:$3</definedName>`);
    const estilos = todo;
    expect(estilos).toContain('FFEFE6F5');
    expect(estilos).toContain('<cellXfs count="13">');
  });

  it('Todas: una hoja por categoría con productos; nombre del archivo', () => {
    expect(libroHoja(TODAS, productos, '2026-12-30').map(x => x.nombre)).toEqual(['Aretes', 'Anillos']);
    expect(nombreArchivoHoja('Anillos', '2026-12-30')).toBe('Hoja Anillos 2026-12-30.xlsx');
  });

  it('solo Administración ve el botón', () => {
    const p = (rol: string) => ({ uid: 'claude-uid', nombre: 'Demo', rol }) as PerfilUsuario;
    expect(puedeHojaCategoria(p('admin'))).toBe(true);
    for (const rol of ['encargado', 'staff']) {
      expect(puedeHojaCategoria(p(rol))).toBe(false);
      expect(renderToStaticMarkup(createElement(BotonHojaCategoria, { perfil: p(rol) }))).toBe('');
    }
    expect(renderToStaticMarkup(createElement(BotonHojaCategoria, { perfil: p('admin') }))).toContain('Hoja por categoría (Excel)');
  });
});
