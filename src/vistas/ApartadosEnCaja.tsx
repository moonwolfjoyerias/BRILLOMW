// Caja (Vender): apartados que se cobran aquí (ver apartados/cobroEnCaja.ts).
// - "Apartados de {nombre}": piezas activas de la clienta elegida.
// - "Depósito disponible $X: ¿usarlo?" cuando se pagan todas las piezas de una ventana.
// - "Apartados mandados a caja": lo que el equipo mandó desde Apartados.
import { useState } from 'react';
import type { LineaCarrito } from '../venta/carrito';
import { claveApartado, lineaDeApartado, type ApartadosDeCliente, type DepositoVentana, type MandadoACaja } from '../apartados/cobroEnCaja';

const MXN = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' });
const dinero = (n: number) => MXN.format(n);
const fecha = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString('es-MX', { day: 'numeric', month: 'short' }) : 'sin vencimiento');

export function ApartadosDeClienta({ nombre, grupos, carrito, onAgregar }: {
  nombre: string;
  grupos: ApartadosDeCliente[];
  carrito: LineaCarrito[];
  onAgregar: (lineas: LineaCarrito[]) => void;
}) {
  const enCarrito = new Set(carrito.filter(l => l.apartado).map(l => l.clave));
  const pendientes = grupos.flatMap(g => g.piezas.filter(p => !enCarrito.has(claveApartado(g.ventana.id, p.id))).map(p => ({ g, p })));
  const [elegidas, setElegidas] = useState<string[]>([]);
  const [abierto, setAbierto] = useState(true);
  if (!grupos.length) return null;
  const clave = (vId: string, pId: string) => claveApartado(vId, pId);
  const alternar = (k: string) => setElegidas(es => (es.includes(k) ? es.filter(x => x !== k) : [...es, k]));
  const todas = pendientes.length > 0 && pendientes.every(x => elegidas.includes(clave(x.g.ventana.id, x.p.id)));
  const total = pendientes.filter(x => elegidas.includes(clave(x.g.ventana.id, x.p.id))).reduce((s, x) => s + x.p.saldo, 0);
  function agregar() {
    const lineas = pendientes.filter(x => elegidas.includes(clave(x.g.ventana.id, x.p.id))).map(x => lineaDeApartado(x.g.ventana, x.p));
    if (!lineas.length) return;
    onAgregar(lineas);
    setElegidas([]);
  }
  return (
    <section className="apartados-caja" aria-label={`Apartados de ${nombre}`}>
      <button type="button" className="apartados-caja-cabeza" onClick={() => setAbierto(a => !a)} aria-expanded={abierto}>
        <strong>Apartados de {nombre}</strong>
        <span className="chip pendiente">{grupos.reduce((s, g) => s + g.piezas.length, 0)} por pagar</span>
      </button>
      {abierto && (
        <>
          {pendientes.length === 0 && <p className="muted small">Todas sus piezas apartadas ya están en este cobro.</p>}
          {pendientes.length > 0 && (
            <label className="check elegir-todas">
              <input type="checkbox" checked={todas} onChange={() => setElegidas(todas ? [] : pendientes.map(x => clave(x.g.ventana.id, x.p.id)))} /> Elegir todas
            </label>
          )}
          <ul className="apartados-caja-lista">
            {grupos.map(g => g.piezas.map(p => {
              const k = clave(g.ventana.id, p.id);
              const detalle = <span className="ap-pieza"><strong>{p.producto}</strong><span className="muted small">{p.variante || 'Única'} · vence {fecha(g.ventana.fechaVencimiento)}</span></span>;
              const saldo = <span className="ap-saldo">{dinero(p.saldo)}<small className="muted">falta</small></span>;
              // Ya en el cobro (con "Agregar al cobro" o escaneada): se ve marcada.
              if (enCarrito.has(k)) {
                return (
                  <li key={k} className="agregada">
                    <span className="agregada-fila"><span className="chip ok" aria-label="Ya agregada">✓ En el cobro</span>{detalle}{saldo}</span>
                  </li>
                );
              }
              return (
                <li key={k}>
                  <label className="check">
                    <input type="checkbox" checked={elegidas.includes(k)} onChange={() => alternar(k)} />
                    {detalle}
                    {saldo}
                  </label>
                </li>
              );
            }))}
          </ul>
          {pendientes.length > 0 && (
            <button type="button" className="btn primario" disabled={!elegidas.length} onClick={agregar}>
              Agregar al cobro{elegidas.length ? ` (${elegidas.length} · ${dinero(total)})` : ''}
            </button>
          )}
        </>
      )}
    </section>
  );
}

/** "Depósito disponible $X: ¿usarlo?" (solo si se pagan TODAS las piezas activas de la ventana). */
export function DepositosEnCaja({ depositos, onUsar }: { depositos: DepositoVentana[]; onUsar: (ventanaId: string, usar: boolean) => void }) {
  const conDeposito = depositos.filter(d => d.disponible > 0);
  if (!conDeposito.length) return null;
  return (
    <>
      {conDeposito.map(d => (
        <div key={d.ventanaId} className="deposito-caja" role="group" aria-label={`Depósito de ${d.usuarioNombre}`}>
          {d.cubreTodo ? (
            <>
              <span>Depósito disponible <strong>{dinero(d.disponible)}</strong>: ¿usarlo?</span>
              <span className="en-linea">
                <button type="button" className={d.usar ? 'btn mini primario' : 'btn mini'} aria-pressed={d.usar} onClick={() => onUsar(d.ventanaId, true)}>Sí</button>
                <button type="button" className={!d.usar ? 'btn mini primario' : 'btn mini'} aria-pressed={!d.usar} onClick={() => onUsar(d.ventanaId, false)}>No (queda como crédito)</button>
              </span>
            </>
          ) : (
            <span className="muted small">Depósito de {dinero(d.disponible)}: solo se usa si paga todas sus piezas apartadas.</span>
          )}
        </div>
      ))}
    </>
  );
}

/** Apartados que el equipo mandó a cobrar a la caja desde Apartados. */
export function MandadosACaja({ mandados, onCargar, onQuitar }: { mandados: MandadoACaja[]; onCargar: (m: MandadoACaja) => void; onQuitar: (m: MandadoACaja) => void }) {
  if (!mandados.length) return null;
  return (
    <section className="mandados-caja" aria-label="Apartados mandados a caja">
      <strong>Apartados mandados a caja</strong>
      <ul>
        {mandados.map(m => (
          <li key={m.ventana.id}>
            <button type="button" className="btn mandado" onClick={() => onCargar(m)}>
              <span>{m.ventana.usuarioNombre}</span>
              <span className="muted small">{m.piezas.length} pieza{m.piezas.length === 1 ? '' : 's'} · mandó {m.por}</span>
              <strong>{dinero(m.monto)}</strong>
            </button>
            <button type="button" className="btn mini" onClick={() => onQuitar(m)} aria-label={`Quitar de la lista a ${m.ventana.usuarioNombre}`}>Quitar</button>
          </li>
        ))}
      </ul>
    </section>
  );
}
