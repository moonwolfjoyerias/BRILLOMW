// Foto principal de un producto para listas y tarjetas: si la página la
// guardó aparte (productosMiniaturas), se descarga al mostrarse.
// - sinCargar: no la descarga (agotados en inventario, para ahorrar lecturas).
// - ampliable: al tocarla se ve en grande (descarga la foto completa).
import { useState } from 'react';
import { fotoMostrable, type Producto } from '../pagina/producto';
import { cargarGaleria, useMiniatura } from '../pagina/fotosProducto';

export function Miniatura({ producto, className = '', alt = '', sinCargar = false, ampliable = false }: {
  producto: Producto | null | undefined;
  className?: string;
  alt?: string;
  sinCargar?: boolean;
  ampliable?: boolean;
}) {
  const src = fotoMostrable(useMiniatura(sinCargar ? null : producto));
  const [grande, setGrande] = useState<string | null>(null);
  if (!src) return <span className={`${className} sin-foto`.trim()} title={sinCargar ? 'Agotado: la foto no se carga' : undefined} />;
  if (!ampliable || !producto) return <img className={className} src={src} alt={alt} loading="lazy" />;
  return (
    <>
      <button type="button" className="miniatura-boton" aria-label={`Ver foto de ${producto.nombre}`} onClick={async () => {
        setGrande(src);
        const g = (await cargarGaleria(producto).catch(() => []))[0]?.src;
        if (g) setGrande(fotoMostrable(g) || src);
      }}>
        <img className={className} src={src} alt={alt} loading="lazy" />
      </button>
      {grande && (
        <div className="modal-fondo" onClick={() => setGrande(null)}>
          <div className="foto-ampliada" role="dialog" aria-modal="true" aria-label={producto.nombre}>
            <img src={grande} alt={producto.nombre} />
            <strong>{producto.nombre}</strong>
            <button className="btn" onClick={() => setGrande(null)}>Cerrar</button>
          </div>
        </div>
      )}
    </>
  );
}
