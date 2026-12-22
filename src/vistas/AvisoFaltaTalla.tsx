// Al escanear un código con talla ("ANIX001258088#8XP") de un anillo que
// existe pero no tiene esa talla: se avisa y Admin puede agregarla con
// existencia 0 (Caja, Apartados, Revisión de inventario e Inventario).
import { useState } from 'react';
import { db } from '../firebase';
import { equipoActual } from '../plataforma';
import type { PerfilUsuario } from '../sesion/perfil';
import type { Producto } from '../pagina/producto';
import { textoFaltaTalla, type TallaFaltante } from '../pagina/codigoTalla';
import { agregarTalla } from '../pagina/tallas';

export function AvisoFaltaTalla({ falta, perfil, onCerrar, onAgregada }: {
  falta: TallaFaltante<Producto>;
  perfil: PerfilUsuario;
  onCerrar: () => void;
  onAgregada?: (producto: Producto, varianteId: string) => void;
}) {
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [listo, setListo] = useState(false);
  const admin = perfil.rol === 'admin';
  const separado = falta.productos.length > 1;

  async function agregar() {
    setGuardando(true); setError(null);
    const r = await agregarTalla(db, falta.producto.id, falta.codigo, perfil, equipoActual());
    setGuardando(false);
    if ('error' in r) { setError(r.error); return; }
    setListo(true);
    onAgregada?.(falta.producto, r.varianteId);
  }

  return (
    <div className="aviso-sin-stock" role="alert">
      {listo ? (
        <p><strong>Listo:</strong> talla {falta.talla} agregada a {falta.producto.nombre} con existencia 0 (código <code>{falta.codigo}</code>).</p>
      ) : (
        <>
          <p><strong>{textoFaltaTalla(falta.talla)}</strong> <span className="muted small">{falta.producto.nombre} · <code>{falta.codigo}</code></span></p>
          {separado && <p className="small">Este anillo está separado en {falta.productos.length} productos (uno por talla). Júntalos en Inventario → Juntar tallas.</p>}
          {!admin && <p className="small muted">Pide a Administración que la dé de alta.</p>}
        </>
      )}
      {error && <p className="error small">{error}</p>}
      <span className="en-linea">
        {admin && !separado && !listo && (
          <button type="button" className="btn primario" disabled={guardando} onClick={() => void agregar()}>
            {guardando ? 'Agregando…' : `Agregar talla ${falta.talla} (existencia 0)`}
          </button>
        )}
        <button type="button" className="btn mini" onClick={onCerrar}>Cerrar</button>
      </span>
    </div>
  );
}
