// Ticket del corte de caja (por caja o general), en papel de 58 u 80 mm.
import { dineroQueEntro } from '../pagos/tipos';
import { Fila, type AnchoTicket } from '../venta/Ticket';
import { TIENDA } from '../venta/tienda';
import { fechaTicket } from '../venta/ticketFormato';
import { nombreMetodo } from '../venta/carrito';
import { depositosApartado, efectivoAbonos, metodosDelCorte, textoDiferencia, totalAbonos, totalEdicionesEfectivo, type ResumenCorte } from './corte';
import type { CierreCaja, MovimientoEfectivo } from './turno';
import { hayConteo, textoConteo } from './denominaciones';

const MXN = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' });
const $ = (n: number) => MXN.format(n);

export function TicketCorte({
  titulo,
  fecha,
  resumen: c,
  cierre,
  cierres,
  movimientos = [],
  abiertaPor,
  ancho = 80
}: {
  /** "CORTE CAJA 1", "CORTE GENERAL"… */
  titulo: string;
  /** Día del corte, 'YYYY-MM-DD'. */
  fecha: string;
  resumen: ResumenCorte;
  /** Cierre de esta caja (corte final); sin él, el corte es parcial. */
  cierre?: CierreCaja | null;
  /** En el corte general: el cierre de cada caja. */
  cierres?: { nombre: string; cierre: CierreCaja | null }[];
  movimientos?: MovimientoEfectivo[];
  abiertaPor?: string;
  ancho?: AnchoTicket;
}) {
  const final = cierres ? cierres.every(x => x.cierre) : !!cierre;
  // Tickets editados que cambiaron el efectivo: ya están dentro del efectivo de
  // ventas; se separan para que los renglones cuadren con el esperado.
  const editados = (c.edicionesEfectivo ?? []).filter(x => x.monto !== 0);
  const totalEditados = totalEdicionesEfectivo(c);
  const signo = (n: number) => (n < 0 ? `-${$(-n)}` : `+${$(n)}`);
  return (
    <div className={ancho === 58 ? 'ticket t58' : 'ticket'}>
      <div className="t-centro">
        <div className="t-tienda">{TIENDA.nombre}</div>
        <div className="t-fuerte">{titulo}</div>
        <div>{final ? 'CORTE FINAL' : 'CORTE PARCIAL (caja abierta)'}</div>
      </div>
      <div className="t-espacio" />
      <div>Día: {fecha.split('-').reverse().join('/')}</div>
      <div>Impreso: {fechaTicket(new Date().toISOString())}</div>
      {abiertaPor && <div>Abrió: {abiertaPor}</div>}
      {cierre && <div>Cerró: {cierre.cerradaPor.nombre} · {fechaTicket(cierre.cerradaEnLocal)}</div>}
      <div className="t-linea" />
      <Fila izq="Ventas:" der={String(c.ventas)} />
      <Fila izq="Artículos:" der={String(c.piezas)} />
      {c.primerFolio && <div>Folios: {c.primerFolio} a {c.ultimoFolio}</div>}
      <div className="t-linea" />
      <Fila izq="Precio etiqueta:" der={$(c.totalEtiqueta)} />
      <Fila izq="Descuento mayoreo:" der={`-${$(c.descuentoMayoreo)}`} />
      {c.descuentoManual > 0 && <Fila izq="Descuentos manuales:" der={`-${$(c.descuentoManual)}`} />}
      <Fila izq="Subtotal:" der={$(c.baseSinIva)} />
      <Fila izq="Impuestos 16%:" der={$(c.iva)} />
      <Fila izq="TOTAL VENDIDO:" der={$(c.total)} fuerte />
      <Fila izq="DINERO QUE ENTRÓ:" der={$(dineroQueEntro(c.porMetodo) + totalAbonos(c))} fuerte />
      {totalAbonos(c) > 0 && <Fila izq={`Abonos a concesión (${c.abonosConcesion!.abonos}):`} der={$(totalAbonos(c))} />}
      {(c.porMetodo.saldo_favor?.monto ?? 0) !== 0 && <Fila izq="Pagado con saldo a favor:" der={$(c.porMetodo.saldo_favor.monto)} />}
      {depositosApartado(c) !== 0 && <Fila izq="Depósito de apartado (ya entró):" der={$(depositosApartado(c))} />}
      {(c.porMetodo.cambio_fisico?.monto ?? 0) !== 0 && <Fila izq="Pagado con cambio físico:" der={$(c.porMetodo.cambio_fisico.monto)} />}
      {c.ajustesEdicion > 0 && <Fila izq="Ajustes de tickets:" der={String(c.ajustesEdicion)} />}
      <Fila izq="E/L (mayoreo):" der={$(c.totalMayoreo)} />
      <Fila izq="Público general:" der={$(c.totalPublico)} />
      {c.souvenirs > 0 && <Fila izq="Souvenirs:" der={$(c.souvenirs)} />}
      <div className="t-linea" />
      {metodosDelCorte(c).map(m => (
        <Fila key={m} izq={`${nombreMetodo(m).toUpperCase()} (${c.porMetodo[m].pagos || 'AJUSTE'}):`} der={$(c.porMetodo[m].monto)} />
      ))}
      {Object.entries(c.abonosConcesion?.porMetodo ?? {}).map(([m, monto]) => (
        <Fila key={`ab-${m}`} izq={`ABONOS ${nombreMetodo(m).toUpperCase()}:`} der={$(monto)} />
      ))}
      {c.referencias.length > 0 && (
        <>
          <div className="t-linea" />
          <div>Referencias:</div>
          {c.referencias.map((r, i) => (
            <div key={i} className="t-sangria">
              {r.metodo === 'tarjeta' ? 'TAR' : 'TRA'} {r.referencia} · {$(r.monto)} · {r.folio.slice(-6)}
            </div>
          ))}
        </>
      )}
      <div className="t-linea" />
      <div className="t-fuerte">EFECTIVO EN CAJA</div>
      <Fila izq="Fondo inicial:" der={$(c.fondoInicial)} />
      <Fila izq={editados.length ? 'Ventas en efectivo (como se cobraron):' : 'Ventas en efectivo:'} der={$(c.porMetodo.efectivo.monto - totalEditados)} />
      {efectivoAbonos(c) > 0 && <Fila izq="Abonos a concesión en efectivo:" der={$(efectivoAbonos(c))} />}
      <Fila izq="Entradas:" der={$(c.ingresos)} />
      <Fila izq="Salidas:" der={`-${$(c.retiros)}`} />
      {editados.length > 0 && (
        <>
          <Fila izq={editados.some(x => x.anulado) ? 'Tickets editados o anulados:' : 'Tickets editados:'} der={signo(totalEditados)} />
          {editados.map((x, i) => (
            <div key={i} className="t-sangria t-chico">{x.folio} · {signo(x.monto)}{x.anulado ? ' (anulado)' : ''}</div>
          ))}
        </>
      )}
      <Fila izq="Esperado:" der={$(c.efectivoEsperado)} fuerte />
      {movimientos.map(m => (
        <div key={m.id} className="t-sangria">
          {m.tipo === 'retiro' ? 'Salida' : 'Entrada'} {$(m.monto)} · {m.motivo}
        </div>
      ))}
      {cierre && (
        <>
          <Fila izq="Contado:" der={$(cierre.efectivoContado)} fuerte />
          {hayConteo(cierre.denominaciones) && <div className="t-sangria">{textoConteo(cierre.denominaciones!)}</div>}
          <div className="t-fuerte">{textoDiferencia(cierre.diferencia, $).toUpperCase()}</div>
          {cierre.nota && <div>Nota: {cierre.nota}</div>}
        </>
      )}
      {cierres && (
        <>
          <div className="t-linea" />
          {cierres.map(x => (
            <div key={x.nombre}>
              {x.nombre}:{' '}
              {x.cierre ? `contado ${$(x.cierre.efectivoContado)} · ${textoDiferencia(x.cierre.diferencia, $)}` : 'sin cerrar'}
            </div>
          ))}
        </>
      )}
      <div className="t-espacio" />
      <div className="t-espacio" />
      <div className="t-centro">______________________</div>
      <div className="t-centro">Firma</div>
    </div>
  );
}
