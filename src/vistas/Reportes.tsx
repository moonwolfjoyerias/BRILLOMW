// Documentos → Reportes: lo vendido en el rango, por tipo de pago, por
// cliente, por usuario y por caja; descuentos manuales, piezas más vendidas
// y entradas/salidas de efectivo. Se puede descargar en Excel.
import { Fragment } from 'react';
import type { VentaRegistrada } from '../venta/registrarVenta';
import type { TurnoCaja } from '../caja/turno';
import { nombreCaja } from '../caja/turno';
import { nombreMetodo } from '../venta/carrito';
import { calcularReporte, type DevueltoConcesion, type FilaGrupo } from '../documentos/reportes';
import { descargarXlsx, type Hoja } from '../exportar/xlsx';

const MXN = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' });
const $ = (n: number) => MXN.format(n);
const n = (x: number) => x.toLocaleString('es-MX');

function TablaGrupos({ titulo, filas, metodos, nombre = (s: string) => s }: { titulo: string; filas: FilaGrupo[]; metodos: string[]; nombre?: (s: string) => string }) {
  return (
    <section className="reporte">
      <h3>{titulo}</h3>
      <div className="tabla-scroll">
        <table className="tabla">
          <thead>
            <tr><th /><th className="num">Tickets</th><th className="num">Total</th>{metodos.map(m => <th key={m} className="num">{nombreMetodo(m)}</th>)}</tr>
          </thead>
          <tbody>
            {filas.map(f => (
              <tr key={f.nombre}>
                <td><strong>{nombre(f.nombre)}</strong></td>
                <td className="num">{n(f.tickets)}</td>
                <td className="num">{$(f.total)}</td>
                {metodos.map(m => (
                  <td key={m} className="num">{f.porMetodo[m] ? <>{$(f.porMetodo[m].monto)}<span className="muted small bloque">{n(f.porMetodo[m].tickets)} ticket{f.porMetodo[m].tickets === 1 ? '' : 's'}</span></> : '—'}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

export function Reportes({ ventas, turnos, desde, hasta, devueltas }: { ventas: VentaRegistrada[]; turnos: TurnoCaja[]; desde: string; hasta: string; devueltas?: DevueltoConcesion }) {
  const r = calcularReporte(ventas, turnos, devueltas);
  const metodos = r.porMetodo.map(m => m.metodo);
  const grupoHoja = (nombre: string, filas: FilaGrupo[], etiqueta = (s: string) => s): Hoja => ({
    nombre,
    columnas: [{ titulo: nombre, ancho: 26 }, { titulo: 'Tickets', ancho: 10 }, { titulo: 'Total', ancho: 14 }, ...metodos.flatMap(m => [{ titulo: `${nombreMetodo(m)} $`, ancho: 14 }, { titulo: `${nombreMetodo(m)} tickets`, ancho: 12 }])],
    filas: filas.map(f => [etiqueta(f.nombre), f.tickets, { dinero: f.total }, ...metodos.flatMap(m => [{ dinero: f.porMetodo[m]?.monto ?? 0 }, f.porMetodo[m]?.tickets ?? 0])])
  });
  const descargar = () => descargarXlsx([
    { nombre: 'Tipo de pago', columnas: [{ titulo: 'Tipo de pago', ancho: 22 }, { titulo: 'Tickets', ancho: 10 }, { titulo: 'Monto', ancho: 14 }], filas: r.porMetodo.map(m => [nombreMetodo(m.metodo), m.tickets, { dinero: m.monto }]) },
    grupoHoja('Por cliente', r.porCliente),
    grupoHoja('Por usuario', r.porUsuario),
    grupoHoja('Por caja', r.porCaja, nombreCaja),
    { nombre: 'Piezas vendidas', columnas: [{ titulo: 'Pieza', ancho: 34 }, { titulo: 'Código', ancho: 18 }, { titulo: 'Piezas', ancho: 10 }, { titulo: 'Importe', ancho: 14 }], filas: r.masVendidas.map(p => [p.nombre, p.codigo, p.piezas, { dinero: p.importe }]) },
    { nombre: 'Mayoreo sin alta', columnas: [{ titulo: 'Nombre', ancho: 28 }, { titulo: 'Teléfono', ancho: 14 }, { titulo: 'Compras', ancho: 10 }, { titulo: 'Piezas', ancho: 10 }, { titulo: 'Total', ancho: 14 }, { titulo: 'Última compra', ancho: 14 }, { titulo: 'Tickets', ancho: 40 }], filas: r.sinAlta.map(f => [f.nombre, f.telefono, f.compras, f.piezas, { dinero: f.total }, f.ultima, f.folios.join(', ')]) },
    { nombre: 'Efectivo', columnas: [{ titulo: 'Fecha', ancho: 12 }, { titulo: 'Caja', ancho: 12 }, { titulo: 'Movimiento', ancho: 12 }, { titulo: 'Monto', ancho: 12 }, { titulo: 'Motivo', ancho: 34 }, { titulo: 'Quién', ancho: 20 }], filas: r.movimientos.map(m => [m.fecha, nombreCaja(m.caja), m.tipo === 'retiro' ? 'Salida' : 'Entrada', { dinero: m.monto }, m.motivo, m.por]) }
  ], `reportes-${desde}-a-${hasta}`);

  return (
    <div className="reportes">
      <div className="tarjetas-datos">
        <div className="tarjeta-dato"><span className="muted">Ventas</span><strong>{n(r.ventas)}</strong></div>
        <div className="tarjeta-dato"><span className="muted">Total vendido</span><strong>{$(r.total)}</strong>
          {r.devolucionesConcesion.monto > 0 && <small className="muted">Tickets {$(r.totalBruto)} − devoluciones de concesión {$(r.devolucionesConcesion.monto)} ({n(r.devolucionesConcesion.piezas)} {r.devolucionesConcesion.piezas === 1 ? 'pieza' : 'piezas'})</small>}
        </div>
        <div className="tarjeta-dato"><span className="muted">Dinero que entró</span><strong>{$(r.dineroEntro)}</strong></div>
        <div className="tarjeta-dato tarjeta-promedio-dia">
          <span className="muted">Promedio de dinero recibido por día</span>
          {r.promedioDia.porDia === null ? <strong className="sin-dato">Sin días de caja en este periodo</strong> : (
            <>
              <strong>{$(r.promedioDia.porDia)}</strong>
              <small className="muted">Efectivo {$(r.promedioDia.efectivo)} · Terminal {$(r.promedioDia.terminal)} · Transferencia {$(r.promedioDia.transferencia)}{r.promedioDia.otros > 0 ? ` · Otros ${$(r.promedioDia.otros)}` : ''} por día</small>
              <small className="muted">Entre {n(r.promedioDia.dias)} {r.promedioDia.dias === 1 ? 'día' : 'días'} con caja abierta</small>
            </>
          )}
        </div>
        {r.pagadoConSaldo > 0 && <div className="tarjeta-dato"><span className="muted">Pagado con saldo a favor</span><strong>{$(r.pagadoConSaldo)}</strong></div>}
        <div className="tarjeta-dato"><span className="muted">Ticket promedio</span><strong>{$(r.ticketPromedio)}</strong></div>
        <div className="tarjeta-dato"><span className="muted">Piezas</span><strong>{n(r.piezas)}</strong></div>
        <div className="tarjeta-dato"><span className="muted">Canceladas</span><strong>{n(r.canceladas)}</strong></div>
      </div>
      <p><button className="btn" onClick={descargar} disabled={!r.ventas && !r.movimientos.length}>Descargar Excel</button></p>

      <section className="reporte">
        <h3>Por tipo de pago</h3>
        <div className="tabla-scroll">
          <table className="tabla">
            <thead><tr><th>Tipo de pago</th><th className="num">Tickets que lo usaron</th><th className="num">Monto</th></tr></thead>
            <tbody>{r.porMetodo.map(m => <tr key={m.metodo}><td>{nombreMetodo(m.metodo)}</td><td className="num">{n(m.tickets)}</td><td className="num">{$(m.monto)}</td></tr>)}</tbody>
          </table>
        </div>
      </section>

      <TablaGrupos titulo="Tipo de pago por cliente (público, emprendedoras, líderes)" filas={r.porCliente} metodos={metodos} />
      <TablaGrupos titulo="Tipo de pago por usuario (quién cobró)" filas={r.porUsuario} metodos={metodos} />
      <TablaGrupos titulo="Por caja" filas={r.porCaja} metodos={metodos} nombre={nombreCaja} />

      <section className="reporte">
        <h3>Descuentos manuales</h3>
        <p>{n(r.descuentos.tickets)} ticket{r.descuentos.tickets === 1 ? '' : 's'} con descuento · {$(r.descuentos.monto)} descontados</p>
        {r.descuentos.porMotivo.length > 0 && <ul>{r.descuentos.porMotivo.map(d => <li key={d.motivo}>{d.motivo}: {n(d.piezas)} pieza{d.piezas === 1 ? '' : 's'}</li>)}</ul>}
      </section>

      <section className="reporte">
        <h3>Piezas más vendidas</h3>
        {r.masVendidas.length ? (
          <ol>{r.masVendidas.slice(0, 20).map(p => <li key={p.nombre + p.codigo}>{p.nombre} <span className="muted small">{p.codigo}</span> · {n(p.piezas)} pz · {$(p.importe)}</li>)}</ol>
        ) : <p className="muted">Sin ventas en el rango.</p>}
      </section>

      <section className="reporte" id="reporte-sin-alta">
        <h3>Mayoreo sin alta</h3>
        <p className="muted small">Quiénes compraron a precio de mayoreo sin estar dadas de alta (para invitarlas a registrarse).</p>
        {r.sinAlta.length ? (
          <div className="tabla-scroll">
            <table className="tabla">
              <thead><tr><th>Nombre</th><th>Teléfono</th><th className="num">Compras</th><th className="num">Piezas</th><th className="num">Total</th><th>Última compra</th><th>Tickets</th></tr></thead>
              <tbody>{r.sinAlta.map(f => (
                <tr key={f.telefono + f.nombre}>
                  <td><strong>{f.nombre}</strong></td><td>{f.telefono || '—'}</td><td className="num">{n(f.compras)}</td><td className="num">{n(f.piezas)}</td>
                  <td className="num">{$(f.total)}</td><td>{f.ultima}</td><td className="small">{f.folios.join(', ')}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        ) : <p className="muted">Nadie compró con "Mayoreo sin alta" en este rango.</p>}
      </section>

      <section className="reporte">
        <h3>Entradas y salidas de efectivo</h3>
        {r.movimientos.length ? (
          <ul>{r.movimientos.map((m, i) => <Fragment key={i}><li>{m.fecha} · {nombreCaja(m.caja)} · <strong>{m.tipo === 'retiro' ? 'Salida' : 'Entrada'} {$(m.monto)}</strong> · {m.motivo} <span className="muted small">({m.por})</span></li></Fragment>)}</ul>
        ) : <p className="muted">Sin movimientos de efectivo.</p>}
      </section>
    </div>
  );
}
