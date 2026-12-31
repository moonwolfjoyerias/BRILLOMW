import { Fragment, type ReactNode } from 'react';
import { TIENDA } from './tienda';
import { certificadosAEntregar } from './cambios';
import qrcode from 'qrcode-generator';
import { codigoBonito, enlaceTarjeta, URL_TARJETA } from '../tarjetas/modelo';
import { alfabetico, esDeApartado, fechaTicket, renglonCantidad, renglonPieza, textoDescuentoManual } from './ticketFormato';
import { nombreMetodo, type MetodoBase } from './carrito';
import type { VentaRegistrada } from './registrarVenta';
import { garantiaTicket, TEXTO_GARANTIA_SIN_COBRO } from './ticketGarantia';

const MXN = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' });

const ETIQUETA_PAGO: Record<MetodoBase, string> = {
  efectivo: 'EFECTIVO',
  // En la tienda la terminal bancaria se llama así (igual que en Aronium).
  tarjeta: 'TERMINAL',
  transferencia: 'TRANSFERENCIA',
  gala: 'GALA',
  regalo: 'REGALO',
  souvenir: 'SOUVENIR',
  cambio_fisico: 'CAMBIO FISICO',
  saldo_favor: 'SALDO A FAVOR',
  deposito_apartado: 'DEPOSITO DE APARTADO'
};
const etiquetaPago = (m: string) => (ETIQUETA_PAGO as Record<string, string>)[m] ?? nombreMetodo(m).toUpperCase();

/**
 * Una pieza en dos columnas: a la izquierda el nombre (baja de renglón si es
 * largo), "1 PZ x …" y la nota del descuento; a la derecha el importe, en una
 * columna que nunca se encoge. El nombre nunca se mete donde van los precios.
 */
export function PiezaTicket({ nombre, cantidad, importe, nota }: { nombre: ReactNode; cantidad: string; importe: string; nota?: string }) {
  return (
    <div className="t-art t-pieza">
      <div className="t-pieza-nombre">{nombre}</div>
      <div className="t-pieza-cantidad">{cantidad}</div>
      <div className="t-pieza-importe">{importe}</div>
      {nota && <div className="t-pieza-nota">{nota}</div>}
    </div>
  );
}

/** Renglón con texto a la izquierda e importe cargado a la derecha. */
export function Fila({ izq, der, fuerte }: { izq: string; der: string; fuerte?: boolean }) {
  return (
    <div className={fuerte ? 't-fila t-fuerte' : 't-fila'}>
      <span>{izq}</span>
      <span>{der}</span>
    </div>
  );
}

/** QR con el folio (los lectores 2D y la cámara de BRILLO lo leen; el código de barras fallaba en algunas impresoras). */
function CodigoQR({ texto }: { texto: string }) {
  const qr = qrcode(0, 'M');
  qr.addData(texto);
  qr.make();
  // Imagen (no SVG): se ve igual en pantalla, al imprimir y en el PDF.
  return <img className="t-qr" src={qr.createDataURL(8, 16)} alt={`Código QR ${texto}`} />;
}

export type AnchoTicket = 58 | 80;

/**
 * Un cambio por garantía: Se lleva (valor de la pieza nueva) → Regresa (valor
 * que ya pagó) → Diferencia a pagar. Solo cómo se imprime (ver ticketGarantia.ts).
 */
function BloqueGarantia({ l, onVerCertificado }: { l: VentaRegistrada['lineas'][number]; onVerCertificado?: (folio: string) => void }) {
  const g = garantiaTicket(l);
  if (!g) return null;
  const varias = g.regresan.length > 1;
  return (
    <div className="t-art t-garantia">
      <div>Folio cert.: {onVerCertificado ? <button type="button" className="boton-enlace t-enlace" onClick={() => onVerCertificado(g.folio)}>{g.folio}</button> : g.folio} · {g.cambio} cambio</div>
      <div>Se lleva: {renglonPieza({ categoria: l.categoria, colorOro: l.colorOro, nombre: l.nombre, variante: l.variante })}</div>
      <div className="t-fila t-sangria">
        <span>Valor de la pieza nueva{g.etiqueta !== null && <> <span className="t-chico">(etiqueta {MXN.format(g.etiqueta)})</span></>}</span>
        <span>{MXN.format(g.valorNueva)}</span>
      </div>
      {g.regresan.map((r, j) => (
        <Fragment key={j}>
          <div>Regresa: {r.nombre}{r.codigo ? ` (${r.codigo})` : ''}</div>
          {varias && <div className="t-fila t-sangria t-chico"><span>Valor</span><span>{MXN.format(r.valor)}</span></div>}
        </Fragment>
      ))}
      <div className="t-fila t-sangria"><span>Valor que ya pagó</span><span>−{MXN.format(g.valorYaPagado)}</span></div>
      <Fila izq="Diferencia a pagar" der={MXN.format(g.diferencia)} fuerte />
      {g.sinCobro && <div className="t-chico">{TEXTO_GARANTIA_SIN_COBRO}</div>}
    </div>
  );
}

/** Primer renglón de la pieza; si es de apartado, "(apartado)" al final y más chico. */
export function RenglonPieza({ l }: { l: { categoria?: string; colorOro?: string; nombre: string; variante?: string; apartado?: unknown } }) {
  return (
    <>
      {renglonPieza({ categoria: l.categoria ?? '', colorOro: l.colorOro ?? '', nombre: l.nombre, variante: l.variante ?? '' })}
      {esDeApartado(l) && <> <span className="t-apartado">(apartado)</span></>}
    </>
  );
}

/** Ticket con el formato de la tienda, para papel de 58 u 80 mm. */
/** Encabezado de la tienda (lema, logo y datos), igual en todos los tickets. */
export function EncabezadoTienda() {
  return (
    <div className="t-centro">
      <div className="t-lema">{TIENDA.lema}</div>
      <img src="./isotipo-ticket.png" alt="MW Joyería" className="t-imagotipo" />
      <div className="t-tienda">{TIENDA.nombre}</div>
      {TIENDA.lineasEncabezado.map(l => (
        // El correo: un poco más chico y, si no cabe, baja de renglón después de la "@" (no a media palabra).
        l.includes('@')
          ? <div key={l} className="t-correo">{l.slice(0, l.indexOf('@') + 1)}<wbr />{l.slice(l.indexOf('@') + 1)}</div>
          : <div key={l}>{l}</div>
      ))}
    </div>
  );
}

export function Ticket({ venta: v, ancho = 80, onVerCertificado }: {
  venta: VentaRegistrada;
  ancho?: AnchoTicket;
  /** Solo en pantalla: el folio del certificado se vuelve un enlace a "Ver certificado". */
  onVerCertificado?: (folio: string) => void;
}) {
  const ahorro = Math.round((v.totales.totalEtiqueta - v.totales.total) * 100) / 100;
  // En orden alfabético (como pidió la tienda), en todos los tickets.
  const normales = alfabetico(v.lineas.filter(l => !l.garantia));
  const garantias = alfabetico(v.lineas.filter(l => l.garantia));
  return (
    <div className={ancho === 58 ? 'ticket t58' : 'ticket'}>
      {v.estado === 'cancelada' && <div className="t-centro t-fuerte">*** VENTA CANCELADA ***</div>}
      <EncabezadoTienda />
      <div className="t-espacio" />
      <div>N° Recibo: {v.folio}</div>
      <div>{fechaTicket(v.fechaLocal)}</div>
      <div>Usuario: {v.cobradoPor.nombre}</div>
      {v.orden != null && <div>Orden N°: {v.orden}</div>}
      <div className="t-linea" />
      <div className="t-fuerte">Cliente:</div>
      <div>{v.cliente.nombre.toUpperCase()}</div>
      {v.cliente.membresia && <div>{v.cliente.membresia}</div>}
      {v.cliente.sinAlta && <div>Emprendedora sin alta · Tel. {v.cliente.sinAlta.telefono}</div>}
      {v.cliente.codigoTarjeta && <div><span className="t-fuerte">Código:</span> {v.cliente.codigoTarjeta}</div>}
      <div className="t-linea" />
      {normales.map((l, i) => (
        <PiezaTicket key={i} nombre={<RenglonPieza l={l} />} cantidad={renglonCantidad(l)} importe={MXN.format(l.importe)}
          nota={l.descuentoManual ? `${textoDescuentoManual(l)} · ${l.descuentoManual.motivo}` : undefined} />
      ))}
      {garantias.length > 0 && (
        <>
          {normales.length > 0 && <div className="t-linea" />}
          <div className="t-centro t-fuerte">GARANTIA</div>
          {garantias.map((l, i) => (
            <BloqueGarantia key={i} l={l} onVerCertificado={onVerCertificado} />
          ))}
        </>
      )}
      {v.cambioFisico && (
        <>
          <div className="t-linea" />
          <div className="t-centro t-fuerte">CAMBIO FISICO</div>
          {alfabetico(v.cambioFisico.piezas).map((p, i) => (
            <PiezaTicket key={i} nombre={renglonPieza({ categoria: p.categoria, colorOro: p.colorOro, nombre: p.nombre, variante: p.variante })}
              cantidad={`1 PZ x ${MXN.format(p.precioEtiqueta)}${p.descuento ? ` (-${p.descuento}%)` : ''}`} importe={MXN.format(p.valor)} />
          ))}
          <Fila izq="Total a favor:" der={MXN.format(v.cambioFisico.valor)} fuerte />
        </>
      )}
      <div className="t-linea" />
      <div>Cantidad de artículos: {v.totales.piezas}</div>
      {(() => {
        // Un certificado por pieza de oro laminado (menos las que regresó en cambio físico).
        const cert = certificadosAEntregar(v.lineas, v.cambioFisico?.piezas ?? []);
        return cert.certificados > 0 ? <div className="t-fuerte">Certificados de garantía: {cert.certificados}</div> : null;
      })()}
      <div className="t-linea" />
      <Fila izq="Subtotal" der={MXN.format(v.totales.baseSinIva)} />
      <Fila izq="Impuestos 16%:" der={MXN.format(v.totales.iva)} />
      {(v.promociones ?? []).map(a => (
        <Fila key={a.id} izq={`${a.cupon ? `CUPON ${a.cupon}` : 'PROMOCION'}: ${a.nombre.toUpperCase()}`} der={`-${MXN.format(a.monto)}`} />
      ))}
      <Fila izq="TOTAL:" der={MXN.format(v.totales.total)} fuerte />
      <div className="t-linea" />
      {v.pagos.map((p, i) => (
        <div key={i}>
          <Fila izq={`${(ETIQUETA_PAGO as Record<string, string>)[p.metodo] ?? nombreMetodo(p.metodo).toUpperCase()}:`} der={MXN.format(p.monto)} />
          {p.referencia && <div className="t-sangria">Ref. {p.referencia}</div>}
        </div>
      ))}
      <Fila izq="Recibido:" der={MXN.format(v.recibido)} />
      {v.cambio > 0 && <Fila izq="Cambio:" der={MXN.format(v.cambio)} />}
      {v.saldoAFavor && v.saldoAFavor.guardado > 0 && (
        <>
          <div className="t-linea" />
          <Fila izq={v.depositoSaldo ? 'SALDO DEPOSITADO:' : 'SALDO A FAVOR GUARDADO:'} der={MXN.format(v.saldoAFavor.guardado)} fuerte />
        </>
      )}
      {v.saldoAFavor && <Fila izq="Tu saldo a favor:" der={MXN.format(v.saldoAFavor.saldoFinal)} />}
      {(v.tarjetasVendidas ?? []).map(c => (
        <div key={c} className="t-tarjeta-vendida">
          <div className="t-linea" />
          <div className="t-centro t-fuerte">TARJETA DE REGALO</div>
          <div className="t-centro t-fuerte">{codigoBonito(c)}</div>
          <div className="t-centro"><CodigoQR texto={enlaceTarjeta(c)} /></div>
          <div className="t-chico t-centro">Escanea el código para ver su balance en {URL_TARJETA.replace('https://', '')}</div>
        </div>
      ))}
      {v.concesion && v.concesion.monto > 0 && (
        <>
          <div className="t-linea" />
          <Fila izq="Concesión — saldo pendiente" der={MXN.format(v.concesion.monto)} fuerte />
          <div className="t-chico">Crédito a nombre de {v.cliente.nombre}. Abona en caja con tu folio {v.folio}.</div>
        </>
      )}
      {v.cancelada && (
        <>
          <div className="t-linea" />
          <div>Cancelada por {v.cancelada.por}: {v.cancelada.motivo}</div>
        </>
      )}
      {ahorro > 0 && (
        <>
          <div className="t-linea" />
          <Fila izq="Ahorraste:" der={MXN.format(ahorro)} fuerte />
        </>
      )}
      {v.comentarios && (
        <>
          <div className="t-linea" />
          <div className="t-fuerte">Comentarios:</div>
          <div className="t-comentarios">{v.comentarios}</div>
        </>
      )}
      <div className="t-espacio" />
      <div className="t-centro">
        <CodigoQR texto={v.folio} />
        <div>{v.folio}</div>
      </div>
      <div className="t-espacio" />
      {TIENDA.avisosGarantia.map(t => (
        <p key={t} className="t-aviso">"{t}"</p>
      ))}
    </div>
  );
}

/** "Venta de: Fulana $X, Mengana $Y" (abono que cuenta como compra de otras emprendedoras). */
function VentaDe({ rs }: { rs?: { personaNombre: string; monto: number }[] }) {
  if (!rs?.length) return null;
  return (
    <>
      <div className="t-linea" />
      <div className="t-fuerte">Venta de:</div>
      {rs.map((r, i) => <Fila key={i} izq={r.personaNombre} der={MXN.format(r.monto)} />)}
      <div className="t-chico">Cuenta como compra de cada una.</div>
    </>
  );
}

/** Ticket de "Recibir pago" a nombre de la persona (un folio, repartido en sus concesiones). */
export function TicketPagoPersona({ t, ancho = 80 }: { t: import('../concesiones/acciones').TicketPagoPersona; ancho?: AnchoTicket }) {
  return (
    <div className={ancho === 58 ? 'ticket t58' : 'ticket'}>
      <EncabezadoTienda />
      <div className="t-linea" />
      <div className="t-centro t-fuerte">PAGO A CONCESIONES</div>
      <Fila izq="Folio:" der={t.folioAbono} />
      <div>{fechaTicket(t.fecha)}</div>
      <div>Cliente: {t.personaNombre}</div>
      <div className="t-linea" />
      <Fila izq="Debía:" der={MXN.format(t.deudaAntes)} />
      <Fila izq={`PAGO (${etiquetaPago(t.metodo)}):`} der={MXN.format(t.monto)} fuerte />
      {t.referencia && <div className="t-sangria">Ref. {t.referencia}</div>}
      <div className="t-linea" />
      <div className="t-fuerte">Se aplicó a:</div>
      {t.reparto.map(r => (
        <div key={r.concesionId}>
          <Fila izq={`Venta ${r.folioVenta}`} der={MXN.format(r.monto)} />
          <div className="t-sangria t-chico">{r.saldoQueda > 0 ? `queda ${MXN.format(r.saldoQueda)}` : 'pagada'}</div>
        </div>
      ))}
      <div className="t-linea" />
      <Fila izq={t.deudaQueda > 0 ? 'DEUDA QUE QUEDA:' : 'DEUDA:'} der={MXN.format(t.deudaQueda)} fuerte />
      {t.deudaQueda <= 0 && <div className="t-centro t-fuerte">¡CONCESIONES PAGADAS!</div>}
      <VentaDe rs={t.ventaDe} />
      <div className="t-espacio" />
      <div className="t-chico">Recibió: {t.por}</div>
      <div className="t-chico">{t.ventaDe?.length ? `No cuenta como compra de ${t.personaNombre}.` : 'Un abono no cuenta como compra (Plan MW, comisiones ni rangos).'}</div>
      <div className="t-espacio" />
      <div className="t-centro">
        <CodigoQR texto={t.folioAbono} />
        <div>{t.folioAbono}</div>
      </div>
    </div>
  );
}

/** Ticket de un abono a concesión (src/concesiones): lo que abonó y lo que queda. */
export function TicketAbono({ t, ancho = 80 }: { t: import('../concesiones/acciones').TicketAbono; ancho?: AnchoTicket }) {
  return (
    <div className={ancho === 58 ? 'ticket t58' : 'ticket'}>
      <EncabezadoTienda />
      <div className="t-linea" />
      <div className="t-centro t-fuerte">ABONO A CONCESIÓN</div>
      <Fila izq="Folio:" der={t.folioAbono} />
      <div>{fechaTicket(t.fecha)}</div>
      <div>Cliente: {t.personaNombre}</div>
      <div>Concesión de la venta {t.folioVenta}</div>
      <div className="t-linea" />
      <Fila izq="Total de la concesión:" der={MXN.format(t.total)} />
      <Fila izq="Abonado antes:" der={MXN.format(t.pagadoAntes)} />
      <Fila izq={`ABONO (${etiquetaPago(t.metodo)}):`} der={MXN.format(t.monto)} fuerte />
      {t.referencia && <div className="t-sangria">Ref. {t.referencia}</div>}
      <div className="t-linea" />
      <Fila izq={t.liquidada ? 'SALDO:' : 'SALDO QUE QUEDA:'} der={MXN.format(t.saldoQueda)} fuerte />
      {t.liquidada && <div className="t-centro t-fuerte">¡CONCESIÓN PAGADA!</div>}
      <VentaDe rs={t.ventaDe} />
      <div className="t-espacio" />
      <div className="t-chico">Recibió: {t.por}</div>
      <div className="t-chico">{t.ventaDe?.length ? `No cuenta como compra de ${t.personaNombre}.` : 'Un abono no cuenta como compra (Plan MW, comisiones ni rangos).'}</div>
      <div className="t-espacio" />
      <div className="t-centro">
        <CodigoQR texto={t.folioAbono} />
        <div>{t.folioAbono}</div>
      </div>
    </div>
  );
}
