// Revisión del árbol antes de mudarlo (Plan MW → "Mudar árbol"): personas
// repetidas y personas sin vincular con su cuenta de la página. Solo AVISA:
// nunca une, borra ni vincula a nadie por su cuenta.
import { normalizarNombre, sugerirMiembro, type Miembro } from './modelo';

export type MotivoRepetido = 'cuenta de la página' | 'membresía' | 'nombre';

/** Miembros que comparten portalPersonaId, clientCode o nombre normalizado. */
export interface GrupoRepetido { motivos: MotivoRepetido[]; valor: string; miembros: Miembro[] }

/** Dos miembros con nombre parecido (mismo criterio que sugerirMiembro). */
export interface PosibleRepetido { a: Miembro; b: Miembro }

export interface RevisionDuplicados { repetidos: GrupoRepetido[]; posibles: PosibleRepetido[] }

const codigo = (m: Miembro) => String(m.clientCode ?? '').trim().toUpperCase();
const palabras = (s: string) => [...new Set(normalizarNombre(s).split(' ').filter(w => w.length > 1))];

/**
 * Grupos de personas repetidas (mismo portalPersonaId, misma membresía o
 * mismo nombre normalizado) y "posibles repetidos": pares con nombre
 * parecido según sugerirMiembro (al menos 2 palabras en común y la mitad o
 * más de las palabras del nombre más largo). Los pares que ya salen como
 * repetidos por nombre no se repiten como posibles.
 */
export function revisarDuplicadosArbol(miembros: Miembro[]): RevisionDuplicados {
  const grupos = new Map<string, GrupoRepetido>();
  const agrupar = (motivo: MotivoRepetido, clave: (m: Miembro) => string) => {
    const por = new Map<string, Miembro[]>();
    for (const m of miembros) {
      const k = clave(m);
      if (k) por.set(k, [...(por.get(k) ?? []), m]);
    }
    for (const [valor, ms] of por) {
      if (ms.length < 2) continue;
      // Si el mismo conjunto de personas ya salió por otro motivo, se junta.
      const id = ms.map(m => m.id).sort().join('|');
      const g = grupos.get(id);
      if (g) g.motivos.push(motivo);
      else grupos.set(id, { motivos: [motivo], valor, miembros: ms });
    }
  };
  agrupar('cuenta de la página', m => String(m.portalPersonaId ?? '').trim());
  agrupar('membresía', codigo);
  agrupar('nombre', m => normalizarNombre(m.fullName));

  // Posibles: solo se comparan pares que comparten 2 o más palabras.
  const indice = new Map<string, number[]>();
  miembros.forEach((m, i) => palabras(m.fullName).forEach(w => indice.set(w, [...(indice.get(w) ?? []), i])));
  const comunes = new Map<string, number>();
  for (const idx of indice.values()) {
    for (let x = 0; x < idx.length; x++) for (let y = x + 1; y < idx.length; y++) {
      const k = `${idx[x]},${idx[y]}`;
      comunes.set(k, (comunes.get(k) ?? 0) + 1);
    }
  }
  const posibles: PosibleRepetido[] = [];
  for (const [k, n] of comunes) {
    if (n < 2) continue;
    const [i, j] = k.split(',').map(Number);
    const a = miembros[i];
    const b = miembros[j];
    if (normalizarNombre(a.fullName) === normalizarNombre(b.fullName)) continue;
    if (sugerirMiembro([b], a.fullName) === b) posibles.push({ a, b });
  }
  posibles.sort((p, q) => normalizarNombre(p.a.fullName).localeCompare(normalizarNombre(q.a.fullName)));
  return { repetidos: [...grupos.values()], posibles };
}

/** Personas del árbol sin vincular con su cuenta de la página (sin portalPersonaId). */
export const sinVincular = (miembros: Miembro[]) => miembros.filter(m => !String(m.portalPersonaId ?? '').trim());
