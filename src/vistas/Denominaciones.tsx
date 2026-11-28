// Cuántos billetes y monedas hay de cada denominación; suma el total.
import { BILLETES, MONEDAS, totalConteo, type Conteo } from '../caja/denominaciones';

const MXN = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' });

export function Denominaciones({ conteo, onCambio }: { conteo: Conteo; onCambio: (c: Conteo) => void }) {
  const fila = (d: number) => (
    <label key={d} className="denominacion">
      <span>{d < 1 ? '$0.50' : `$${d.toLocaleString('es-MX')}`}</span>
      <input
        inputMode="numeric"
        value={conteo[String(d)] ? String(conteo[String(d)]) : ''}
        placeholder="0"
        aria-label={`Piezas de ${d} pesos`}
        onChange={e => onCambio({ ...conteo, [String(d)]: Math.max(0, Math.floor(Number(e.target.value.replace(/\D/g, '')) || 0)) })}
      />
    </label>
  );
  return (
    <fieldset className="denominaciones">
      <legend>Billetes y monedas</legend>
      <div className="denominaciones-grupo"><span className="muted small">Billetes</span>{BILLETES.map(fila)}</div>
      <div className="denominaciones-grupo"><span className="muted small">Monedas</span>{MONEDAS.map(fila)}</div>
      <p className="denominaciones-total">Total contado: <strong>{MXN.format(totalConteo(conteo))}</strong></p>
    </fieldset>
  );
}
