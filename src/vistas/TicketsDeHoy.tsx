// Caja → "Tickets de hoy": acceso directo a los tickets del día de todas las
// cajas (con filtro para ver solo esta caja). Usa la lista en vivo de las
// ventas del día que ya tiene la caja, así que no lee nada de más. Al tocar
// uno se abre su detalle (reimprimir, WhatsApp, etc., como en Documentos).
import { useMemo, useState } from 'react';
import type { PerfilUsuario } from '../sesion/perfil';
import type { VentaRegistrada } from '../venta/registrarVenta';
import { nombreCaja } from '../caja/turno';
import { fechaTicket } from '../venta/ticketFormato';
import { MarcoModal } from './Modal';
import { DetalleVenta } from './HistorialVentas';

const dinero = (n: number) => `$${(Math.round(n * 100) / 100).toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const normal = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/** Tickets de hoy, del más reciente al más viejo, con filtro de caja y búsqueda. */
export function filtrarTicketsHoy(ventas: VentaRegistrada[], caja: string | null, texto: string): VentaRegistrada[] {
  const t = normal(texto.trim());
  return ventas
    .filter(v => !caja || v.caja === caja)
    .filter(v => !t || normal(`${v.folio} ${v.cliente?.nombre ?? ''}`).includes(t))
    .sort((a, b) => String(b.fechaLocal).localeCompare(String(a.fechaLocal)) || b.folio.localeCompare(a.folio));
}

export function TicketsDeHoy({ ventas, caja, hoy, perfil, onCerrar }: {
  /** null = todavía cargando. */
  ventas: VentaRegistrada[] | null;
  /** La caja donde se está cobrando. */
  caja: string;
  hoy: string;
  perfil: PerfilUsuario;
  onCerrar: () => void;
}) {
  const [soloEsta, setSoloEsta] = useState(false);
  const [texto, setTexto] = useState('');
  const [abierta, setAbierta] = useState<VentaRegistrada | null>(null);
  const lista = useMemo(() => filtrarTicketsHoy(ventas ?? [], soloEsta ? caja : null, texto), [ventas, soloEsta, caja, texto]);
  const completadas = lista.filter(v => v.estado !== 'cancelada');
  const total = completadas.reduce((s, v) => s + (Number(v.totales?.total) || 0), 0);

  if (abierta) {
    // La versión más nueva (por si cambió mientras estaba abierta).
    const viva = ventas?.find(v => v.folio === abierta.folio) ?? abierta;
    return <DetalleVenta venta={viva} perfil={perfil} hoy={hoy} onCambio={setAbierta} onCerrar={() => setAbierta(null)} />;
  }

  return (
    <MarcoModal titulo="Tickets de hoy" onCerrar={onCerrar} clase="modal-amplio">
      <div className="tickets-hoy-filtros">
        <div className="pestanas" role="group" aria-label="Caja">
          <button className={!soloEsta ? 'nav-boton activo' : 'nav-boton'} aria-pressed={!soloEsta} onClick={() => setSoloEsta(false)}>Todas las cajas</button>
          <button className={soloEsta ? 'nav-boton activo' : 'nav-boton'} aria-pressed={soloEsta} onClick={() => setSoloEsta(true)}>Solo {nombreCaja(caja)}</button>
        </div>
        <input type="search" value={texto} onChange={e => setTexto(e.target.value)} placeholder="Folio o nombre" aria-label="Buscar ticket por folio o nombre" />
      </div>
      {ventas === null ? <p className="muted">Cargando…</p> : (
        <>
          <p className="muted small">{completadas.length} ticket{completadas.length === 1 ? '' : 's'} · {dinero(total)}{lista.length > completadas.length ? ` · ${lista.length - completadas.length} cancelado${lista.length - completadas.length === 1 ? '' : 's'}` : ''}</p>
          {lista.length ? (
            <ul className="lineas tickets-hoy">
              {lista.map(v => (
                <li key={v.folio} className="linea">
                  <button className="btn ancho izq" onClick={() => setAbierta(v)}>
                    <strong>{v.folio}</strong>
                    <span className="muted small bloque">{fechaTicket(v.fechaLocal)} · {nombreCaja(v.caja)} · {v.cliente?.nombre ?? 'Público en general'} · {v.totales?.piezas ?? 0} pza</span>
                    {v.estado === 'cancelada' && <span className="chip agotado">Cancelado</span>}
                  </button>
                  <strong className="linea-importe">{dinero(Number(v.totales?.total) || 0)}</strong>
                </li>
              ))}
            </ul>
          ) : <p className="muted vacio">{texto ? 'Ningún ticket coincide con la búsqueda.' : 'Todavía no hay tickets hoy.'}</p>}
        </>
      )}
    </MarcoModal>
  );
}
