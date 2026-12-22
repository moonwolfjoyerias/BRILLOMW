// Cuadro "Total invertido con MW" de una persona (ficha → Compras). Solo consulta.
import type { TotalInvertido } from '../compras/totalInvertido';

const MXN = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' });

export function CuadroTotalInvertido({ t, desde }: { t: TotalInvertido | null; desde: string | null }) {
  return (
    <div className="total-invertido">
      <div className="total-invertido-cabeza">
        <span>Total invertido con MW</span>
        <strong>{t ? MXN.format(t.total) : '…'}</strong>
      </div>
      <ul className="total-invertido-desglose">
        <li><span>Antes de BRILLO (Aronium{desde ? `, desde la ${desde}` : ''})</span><strong>{t ? MXN.format(t.aronium) : '…'}</strong></li>
        <li><span>Tienda y en línea (BRILLO)</span><strong>{t ? MXN.format(t.tienda) : '…'}</strong></li>
        <li><span>Apartados liquidados</span><strong>{t ? MXN.format(t.apartados) : '…'}</strong></li>
      </ul>
      <p className="muted small">Incluye todo lo que pagó, también souvenirs y lo pagado con saldo a favor. No es lo mismo que lo que cuenta para Plan MW.</p>
    </div>
  );
}

export const textoTotal = (t: TotalInvertido | null | undefined, cargando: boolean) => (cargando ? '…' : MXN.format(t?.total ?? 0));
