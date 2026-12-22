// Al dar de alta un producto (o al agregarle foto): "¿Alguien pedía algo como
// esto?" — el mismo paso que la página (js/catalogo-notificar-deseos.js).
// Las solicitudes pendientes salen de la más parecida a la menos (por foto si
// el deseo y la pieza tienen; si no, por palabras), con "Muy parecida" o
// "Parecida" arriba. BRILLO solo SUGIERE: ninguna solicitud se marca sola;
// las que Staff palomea pasan a "Disponible" y se le avisa a quien la pidió.
import { useEffect, useMemo, useState } from 'react';
import { db } from '../firebase';
import { equipoActual } from '../plataforma';
import type { PerfilUsuario } from '../sesion/perfil';
import { COL_DESEOS, guardarDeseo, useListaDeseos } from '../deseos/acciones';
import { cambiarEstado } from '../deseos/modelo';
import { esPendiente, huellaDeFotoEnAparato, leerFotoDeseo, useHuellasDeseos } from '../deseos/huellas';
import { fotoIdDe, ordenarSolicitudes } from '../deseos/parecidos';
import type { ProductoParaDeseos } from './ProductoForm';
import { AccionesModal, MarcoModal, useEnvio } from './Modal';

/** Foto que mandó la e/l para esa pieza (listaDeseosFotos), si tiene. */
export function FotoDeseo({ fotoId, clase = 'foto-deseo-mini', alt = 'Foto de lo que busca' }: { fotoId: string; clase?: string; alt?: string }) {
  const [src, setSrc] = useState('');
  useEffect(() => {
    let vivo = true;
    if (fotoId) void leerFotoDeseo(db, fotoId).then(s => vivo && setSrc(s));
    return () => { vivo = false; };
  }, [fotoId]);
  return src ? <img className={clase} src={src} alt={alt} loading="lazy" /> : null;
}

export function RevisionDeseos({
  producto,
  perfil,
  onCerrar
}: {
  producto: ProductoParaDeseos;
  perfil: PerfilUsuario;
  onCerrar: (marcadas: number) => void;
}) {
  const datos = useListaDeseos(db);
  const [elegidas, setElegidas] = useState<string[]>([]);
  const { enviando, error, enviar } = useEnvio();
  const pendientes = useMemo(() => (datos.estado === 'listo' ? datos.deseos.filter(esPendiente) : []), [datos]);
  const { huellas } = useHuellasDeseos(db, datos.estado === 'listo' ? datos.deseos : null);
  const nada = datos.estado === 'error' || (datos.estado === 'listo' && !pendientes.length);

  // Huella de la foto de la pieza (solo si algún deseo trae foto).
  const hayFotos = [...huellas.values()].some(h => h.tipo === 'foto');
  const [huellaPieza, setHuellaPieza] = useState<string | null>(null);
  const [comparandoFotos, setComparandoFotos] = useState(false);
  useEffect(() => {
    if (!hayFotos || !producto.foto || huellaPieza) return;
    let vivo = true;
    setComparandoFotos(true);
    huellaDeFotoEnAparato(producto.foto)
      .then(h => { if (vivo) setHuellaPieza(h); })
      .catch(() => undefined)
      .finally(() => { if (vivo) setComparandoFotos(false); });
    return () => { vivo = false; };
  }, [hayFotos, producto.foto, huellaPieza]);

  const ordenadas = useMemo(
    () => ordenarSolicitudes(pendientes, huellas, { id: producto.id, texto: producto.texto, huella: huellaPieza }),
    [pendientes, huellas, producto.id, producto.texto, huellaPieza]
  );

  // Nada que revisar: no hace falta un modal vacío.
  useEffect(() => {
    if (nada) onCerrar(0);
  }, [nada, onCerrar]);
  if (datos.estado !== 'listo' || nada) return null;

  const alternar = (id: string) => setElegidas(es => (es.includes(id) ? es.filter(x => x !== id) : [...es, id]));

  function marcar() {
    if (!elegidas.length) return onCerrar(0);
    void enviar(async () => {
      let hechas = 0;
      for (const id of elegidas) {
        const r = await guardarDeseo(
          db,
          COL_DESEOS,
          id,
          a => (a ? cambiarEstado(a, 'disponible', { comentario: `Coincide con el producto nuevo: ${producto.nombre}`, productoId: producto.id }, perfil) : { ok: false, error: 'Esa solicitud ya no existe.' }),
          perfil,
          equipoActual()
        );
        if (!r.ok) return hechas ? `Se marcaron ${hechas}; la siguiente falló: ${r.error}` : r.error;
        hechas++;
      }
      onCerrar(hechas);
      return null;
    });
  }

  return (
    <MarcoModal titulo={`¿Alguien pedía algo como "${producto.nombre}"?`} onCerrar={() => onCerrar(0)} enviando={enviando}>
      <p className="muted">
        Hay {pendientes.length} solicitud{pendientes.length === 1 ? '' : 'es'} pendiente{pendientes.length === 1 ? '' : 's'} en la Lista de deseos,
        de la más parecida a la menos. Marca las que de verdad coincidan con esta pieza; ninguna se marca sola.
      </p>
      {comparandoFotos && <p className="muted small" role="status">Comparando con las fotos de los deseos…</p>}
      <fieldset className="piezas-liquidar revision-deseos">
        <legend>Solicitudes pendientes</legend>
        {ordenadas.map(({ solicitud: s, parecido, pieza }) => (
          <label key={s.id} className="check deseo-sugerido">
            <input type="checkbox" checked={elegidas.includes(s.id)} onChange={() => alternar(s.id)} />
            {pieza && fotoIdDe(pieza) && <FotoDeseo fotoId={fotoIdDe(pieza)} />}
            <span>
              {parecido.etiqueta && (
                <span className={`chip ${parecido.etiqueta === 'Muy parecida' ? 'ok' : 'neutro'} etiqueta-parecido`}>
                  {parecido.etiqueta}{parecido.por === 'foto' ? ' por la foto' : ''}
                </span>
              )}
              <strong className="bloque">{s.destinatario === 'emprendedora' ? s.personaNombre || '(sin nombre)' : 'Público en general'}</strong>
              <span className="muted small bloque">{s.piezas.map(p => p.producto).join(', ')}</span>
            </span>
          </label>
        ))}
      </fieldset>
      {error && <p className="error" role="alert">{error}</p>}
      <AccionesModal>
        <button className="btn primario" onClick={marcar} disabled={enviando}>{enviando ? 'Guardando…' : 'Marcar como disponibles'}</button>
      </AccionesModal>
    </MarcoModal>
  );
}
