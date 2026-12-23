// "Ese código lo tienen varios productos: ¿cuál es?" Lo usan las pantallas
// que escanean (Vender, Apartados, Revisión de inventario) cuando el mismo
// código está en dos o más productos.
import { etiquetaVariante, type CoincidenciaCodigo, type Producto } from '../pagina/producto';

export function ElegirRepetido({ opciones, onElegir, onCerrar }: {
  opciones: CoincidenciaCodigo<Producto>[];
  onElegir: (c: CoincidenciaCodigo<Producto>) => void;
  onCerrar: () => void;
}) {
  return (
    <div className="variantes-eleccion elegir-repetido" role="alert">
      <span className="muted small">Ese código lo tienen {opciones.length} productos: ¿cuál es?</span>
      {opciones.map(c => {
        const v = c.varianteId ? c.producto.variantes.find(x => x.id === c.varianteId) : undefined;
        return (
          <button type="button" key={c.producto.id} className="btn mini" onClick={() => onElegir(c)}>
            {c.producto.nombre}{v ? ` · ${etiquetaVariante(v)}` : ''}{c.producto.codigo ? ` · ${c.producto.codigo}` : ''}
          </button>
        );
      })}
      <button type="button" className="btn mini" onClick={onCerrar}>Cancelar</button>
    </div>
  );
}
