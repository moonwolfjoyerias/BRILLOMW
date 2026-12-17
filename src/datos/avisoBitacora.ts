// Aviso para quien hizo un cambio cuando el cambio sí se guardó pero su
// registro en la bitácora (auditoria) no. Lo muestra AvisoBitacora (App).
export const TEXTO_SIN_BITACORA = 'Se borró, pero no se pudo guardar en la bitácora.';

type Oyente = (texto: string) => void;
const oyentes = new Set<Oyente>();

export function escucharAvisoBitacora(f: Oyente): () => void {
  oyentes.add(f);
  return () => { oyentes.delete(f); };
}

export function avisarSinBitacora(texto = TEXTO_SIN_BITACORA) {
  oyentes.forEach(f => { try { f(texto); } catch { /* el aviso nunca detiene nada */ } });
}
