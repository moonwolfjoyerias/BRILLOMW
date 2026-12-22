// Admin → Catálogo → "Huellas para búsqueda por foto": cuántas piezas con
// foto ya tienen huella, generar las que faltan (por lotes, se puede pausar
// y seguir otro día: lo ya guardado no se repite) y las piezas con
// existencia que no tienen foto (para que les tomen una).
import { useEffect, useMemo, useRef, useState } from 'react';
import { db } from '../firebase';
import type { Producto } from '../pagina/producto';
import { stockTotal } from '../pagina/producto';
import { cargarMiniatura } from '../pagina/fotosProducto';
import { MAX_BYTES_PARTE, MODELO_VERSION, PARTES_HUELLAS, faltaHuella, parteHuella, type EntradaHuella } from '../busquedaFoto/modelo';
import { Miniatura } from './Miniatura';
import { MarcoModal } from './Modal';

const LOTE = 10;

/** Id de la foto principal (la que se usa para la huella); '' si no tiene foto. */
export function fotoPrincipal(p: Producto): string {
  if (p.fotosIds?.length) return p.fotosIds[0];
  const g = p.galeria.find(f => f.src);
  if (g) return g.id;
  return p.imagen ? 'imagen' : '';
}

export function HuellasCatalogo({ productos, onCerrar }: { productos: Producto[]; onCerrar: () => void }) {
  const [huellas, setHuellas] = useState<Map<string, EntradaHuella> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [corriendo, setCorriendo] = useState(false);
  const [avance, setAvance] = useState<{ hechas: number; total: number; fallidas: number } | null>(null);
  const [modelo, setModelo] = useState<number | null>(null);
  const pausa = useRef(false);

  useEffect(() => {
    void import('../busquedaFoto/huellasCatalogo').then(m => m.leerHuellas(db)).then(setHuellas, () => setError('No se pudieron leer las huellas. Revisa la conexión (y que estén publicadas las reglas de huellasCatalogo).'));
  }, []);

  const conFoto = useMemo(() => productos.filter(p => fotoPrincipal(p)), [productos]);
  const faltan = useMemo(() => (huellas ? conFoto.filter(p => faltaHuella(huellas.get(p.id), fotoPrincipal(p))) : []), [conFoto, huellas]);
  const sinFoto = useMemo(() => productos.filter(p => !p.servicio && !fotoPrincipal(p) && stockTotal(p) > 0).sort((a, b) => a.nombre.localeCompare(b.nombre, 'es')), [productos]);
  const tienen = huellas ? conFoto.length - faltan.length : null;
  // Tamaño aproximado de la parte más llena (límite de Firestore ~1 MB).
  const parteMayor = useMemo(() => {
    if (!huellas) return 0;
    const bytes = new Map<string, number>();
    huellas.forEach(e => bytes.set(parteHuella(e.productoId), (bytes.get(parteHuella(e.productoId)) ?? 0) + JSON.stringify(e).length));
    return Math.max(0, ...bytes.values());
  }, [huellas]);

  async function generar() {
    if (!huellas) return;
    const lista = faltan.slice();
    pausa.current = false;
    setCorriendo(true);
    setError(null);
    setAvance({ hechas: 0, total: lista.length, fallidas: 0 });
    try {
      const cliente = await import('../busquedaFoto/cliente');
      const { entradaHuella, guardarHuellas } = await import('../busquedaFoto/huellasCatalogo');
      await cliente.prepararModelo(p => setModelo(p));
      setModelo(null);
      let hechas = 0;
      let fallidas = 0;
      const nuevas = new Map(huellas);
      for (let i = 0; i < lista.length && !pausa.current; i += LOTE) {
        const lote: EntradaHuella[] = [];
        for (const p of lista.slice(i, i + LOTE)) {
          try {
            const src = await cargarMiniatura(p);
            if (!src) { fallidas++; continue; }
            const huella = await cliente.huellaDeImagen(await cliente.imagenDeSrc(src));
            lote.push(entradaHuella(p, fotoPrincipal(p), huella));
          } catch { fallidas++; }
        }
        if (lote.length) {
          await guardarHuellas(db, lote);
          lote.forEach(e => { nuevas.set(e.productoId, e); void cliente.ponerPiezaEnIndice(e).catch(() => undefined); });
        }
        hechas += lote.length;
        setAvance({ hechas, total: lista.length, fallidas });
      }
      setHuellas(new Map(nuevas));
    } catch {
      setError('Se detuvo la generación (revisa la conexión). Lo que ya se guardó no se repite: vuelve a darle a "Generar huellas que faltan".');
    } finally {
      setCorriendo(false);
    }
  }

  return (
    <MarcoModal titulo="Huellas para búsqueda por foto" onCerrar={onCerrar} sinConfirmar sinCerrar={corriendo} clase="modal-amplio">
      <p className="muted small">La búsqueda por foto compara la foto que se toma con una "huella" (una lista de números) de la foto principal de cada pieza. La huella se saca en este aparato; nunca se guardan fotos nuevas. Versión del modelo: {MODELO_VERSION}.</p>
      {error && <p className="error" role="alert">{error}</p>}
      {!huellas ? <p className="muted">Leyendo huellas…</p> : (
        <>
          <div className="resumen-apartados">
            <div className="dato"><span>Piezas con foto</span><strong>{conFoto.length}</strong></div>
            <div className="dato"><span>Con huella</span><strong>{tienen}</strong></div>
            <div className="dato"><span>Faltan</span><strong>{faltan.length}</strong><span className="small">sin huella, de otra foto o de otro modelo</span></div>
          </div>
          {parteMayor > MAX_BYTES_PARTE * 0.85 && <p className="error">Las huellas ya casi llenan su espacio ({Math.round(parteMayor / 1000)} KB de {MAX_BYTES_PARTE / 1000} KB en una de las {PARTES_HUELLAS} partes). Pide a soporte que aumente las partes.</p>}
          {modelo !== null && <div className="preparando-foto"><p>Preparando búsqueda por foto, solo la primera vez…</p><div className="barra-avance"><span style={{ width: `${modelo}%` }} /></div></div>}
          {avance && (
            <div className="preparando-foto" role="status">
              <p>{corriendo ? 'Generando huellas…' : 'Listo.'} {avance.hechas} de {avance.total}{avance.fallidas ? ` · ${avance.fallidas} sin poder leer su foto` : ''}</p>
              <div className="barra-avance"><span style={{ width: `${avance.total ? Math.round(((avance.hechas + avance.fallidas) / avance.total) * 100) : 100}%` }} /></div>
            </div>
          )}
          <div className="acciones izquierda">
            {!corriendo
              ? <button type="button" className="btn primario" disabled={!faltan.length} onClick={() => void generar()}>{faltan.length ? `Generar huellas que faltan (${faltan.length})` : 'Todas las piezas con foto tienen huella'}</button>
              : <button type="button" className="btn" onClick={() => { pausa.current = true; }}>Pausar (se sigue otro día)</button>}
          </div>
          <h3>Piezas con existencia sin foto ({sinFoto.length})</h3>
          {!sinFoto.length ? <p className="muted">Todas las piezas con existencia tienen foto.</p> : (
            <ul className="lista-sin-foto">
              {sinFoto.slice(0, 300).map(p => (
                <li key={p.id}><Miniatura producto={p} /><span><strong>{p.nombre}</strong><span className="muted small">{p.codigo} · {stockTotal(p)} disp.</span></span></li>
              ))}
              {sinFoto.length > 300 && <li className="muted">…y {sinFoto.length - 300} más.</li>}
            </ul>
          )}
        </>
      )}
    </MarcoModal>
  );
}
