// Saca de un archivo .tsx los textos que se ven en sus botones (<button>…</button>),
// para que la prueba de la Ayuda revise que cada botón tenga su explicación.
// Textos fijos y los textos entre comillas de expresiones como {a ? 'Guardar' : 'Guardando…'}.

/** Fin de la etiqueta de apertura: respeta {…}, comillas y `…`. */
function finEtiqueta(s: string, i: number): number {
  let llaves = 0;
  for (; i < s.length; i++) {
    const c = s[i];
    if (c === '"' || c === "'" || c === '`') { i = finCadena(s, i); continue; }
    if (c === '{') llaves++;
    else if (c === '}') llaves--;
    else if (c === '>' && llaves === 0) return i;
  }
  return -1;
}
function finCadena(s: string, i: number): number {
  const q = s[i];
  for (i++; i < s.length; i++) {
    if (s[i] === '\\') { i++; continue; }
    if (q === '`' && s[i] === '$' && s[i + 1] === '{') { let n = 1; i += 2; for (; i < s.length && n; i++) { if (s[i] === '{') n++; else if (s[i] === '}') n--; } i--; continue; }
    if (s[i] === q) return i;
  }
  return i;
}

/** Textos de los botones de un archivo (únicos, sin "…" de "Guardando…"). */
export function botonesDeVista(fuente: string): string[] {
  const out = new Set<string>();
  let i = 0;
  while ((i = fuente.indexOf('<button', i)) >= 0) {
    const fin = finEtiqueta(fuente, i);
    if (fin < 0) break;
    const autocierre = fuente[fin - 1] === '/';
    const cierre = autocierre ? fin : fuente.indexOf('</button>', fin);
    if (cierre < 0) break;
    const dentro = autocierre ? '' : fuente.slice(fin + 1, cierre);
    // Textos fijos fuera de {…} y de etiquetas.
    let fijo = '', llaves = 0;
    for (let k = 0; k < dentro.length; k++) {
      const c = dentro[k];
      if (c === '{') { llaves++; continue; }
      if (c === '}') { llaves--; continue; }
      if (llaves === 0) fijo += c;
    }
    const textoFijo = fijo.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
    if (textoFijo.replace(/[^\p{L}]/gu, '').length > 1) out.add(textoFijo);
    else {
      // Solo expresiones: se toman sus cadenas (p. ej. 'Guardar entrada'), sin las de "…ando".
      for (const m of dentro.matchAll(/'([^'\n]{2,})'|`([^`$\n]{2,})`/g)) {
        const t = (m[1] ?? m[2]).trim();
        if (/[\p{L}]{2}/u.test(t) && !/…$/.test(t) && !/^[a-z]+$/.test(t)) out.add(t);
      }
    }
    i = cierre;
  }
  return [...out].map(t => t.replace(/…$/, '').trim()).filter(Boolean).sort((a, b) => a.localeCompare(b, 'es'));
}
