// Ventana "Certificado de garantía" (solo lectura). Lo que se muestra sale de
// venta/certificadoVista.ts, que el portal copia para Mis compras.
import { useEffect, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { doc, getDoc } from '../datos/firestore';
import { db } from '../firebase';
import { COL_GARANTIAS, normalizarFolio, type Garantia } from '../venta/garantias';
import { vistaCertificado, type CertificadoVista, type PiezaVista } from '../venta/certificadoVista';
import { fechaTicket } from '../venta/ticketFormato';
import { EncabezadoTienda, Fila, type AnchoTicket } from '../venta/Ticket';
import { anchoGuardado, imprimirTicket } from '../venta/imprimir';
import { AccionesModal, MarcoModal } from './Modal';

const MXN = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' });

function Piezas({ titulo, piezas }: { titulo: string; piezas: PiezaVista[] }) {
  return (
    <div className="cert-piezas">
      <span className="muted small">{titulo}</span>
      <ul>
        {piezas.map((p, i) => (
          <li key={i}>
            <span>{p.nombre}{p.detalle && <span className="muted small"> · {p.detalle}</span>}</span>
            <strong>{MXN.format(p.valor)}</strong>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** El certificado en formato ticket (para imprimir en 58/80 mm). */
export function TicketCertificado({ c, ancho = 80 }: { c: CertificadoVista; ancho?: AnchoTicket }) {
  return (
    <div className={ancho === 58 ? 'ticket t58' : 'ticket'}>
      <EncabezadoTienda />
      <div className="t-linea" />
      <div className="t-centro t-fuerte">CERTIFICADO DE GARANTIA</div>
      <Fila izq="Folio cert.:" der={c.folio} />
      <div>Cliente: {c.cliente}</div>
      <Fila izq="Valor que cubre:" der={MXN.format(c.valorCubre)} />
      <div className="t-fuerte">{c.estado.toUpperCase()}</div>
      {c.cambios.map((x, i) => (
        <div key={i} className="t-art">
          <div className="t-linea" />
          <div className="t-fuerte">{x.titulo.toUpperCase()} · ticket {x.folioVenta}</div>
          <div>{fechaTicket(x.fecha)}</div>
          {x.regreso.map((p, j) => <Fila key={`r${j}`} izq={`Regresó: ${p.nombre}`} der={MXN.format(p.valor)} />)}
          {x.sellevo.map((p, j) => <Fila key={`n${j}`} izq={`Se llevó: ${p.nombre}`} der={MXN.format(p.valor)} />)}
          <Fila izq="Diferencia pagada:" der={MXN.format(x.diferencia)} />
          {x.atendio && <div className="t-chico">Atendió: {x.atendio}</div>}
        </div>
      ))}
      <div className="t-linea" />
      <div className="t-chico">{c.pie}</div>
    </div>
  );
}

/** Ventana del certificado ya cargado. */
export function CertificadoGarantia({ g, onCerrar }: { g: Garantia; onCerrar: () => void }) {
  const c = vistaCertificado(g, true);
  const ticket: ReactNode = <TicketCertificado c={c} ancho={anchoGuardado()} />;
  return (
    <MarcoModal titulo={c.titulo} onCerrar={onCerrar} sinConfirmar>
      <div className="certificado-garantia">
        <p><span className={`chip ${c.terminado ? 'neutro' : 'ok'}`}>{c.estado}</span></p>
        <dl className="totales">
          <dt>Cliente</dt><dd>{c.cliente}</dd>
          <dt>Valor que cubre la garantía</dt><dd>{MXN.format(c.valorCubre)}</dd>
        </dl>
        <ol className="cert-cambios">
          {c.cambios.map((x, i) => (
            <li key={i}>
              <h3>{x.titulo} · {fechaTicket(x.fecha)} · ticket {x.folioVenta}</h3>
              <Piezas titulo="Regresó" piezas={x.regreso} />
              <Piezas titulo="Se llevó" piezas={x.sellevo} />
              <p className="small">Diferencia pagada <strong>{MXN.format(x.diferencia)}</strong>{x.atendio ? ` · Atendió ${x.atendio}` : ''}</p>
            </li>
          ))}
        </ol>
        <p className="muted small">{c.pie}</p>
      </div>
      <AccionesModal>
        <button className="btn primario" onClick={() => void imprimirTicket(anchoGuardado())}>Imprimir</button>
      </AccionesModal>
      {createPortal(<div className="ticket-impresion" aria-hidden="true">{ticket}</div>, document.body)}
    </MarcoModal>
  );
}

/** Busca el certificado por folio y abre la ventana (o dice que no existe). */
export function CertificadoPorFolio({ folio, onCerrar }: { folio: string; onCerrar: () => void }) {
  const [g, setG] = useState<Garantia | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let vivo = true;
    getDoc(doc(db, COL_GARANTIAS, normalizarFolio(folio)))
      .then(s => { if (vivo) setG(s.exists() ? (s.data() as Garantia) : null); })
      .catch(() => { if (vivo) setError('No se pudo leer el certificado. Revisa la conexión.'); });
    return () => { vivo = false; };
  }, [folio]);
  if (g) return <CertificadoGarantia g={g} onCerrar={onCerrar} />;
  return (
    <MarcoModal titulo={`Certificado ${normalizarFolio(folio)}`} onCerrar={onCerrar} sinConfirmar>
      {error ? <p className="error" role="alert">{error}</p> : g === null ? <p className="muted">Ese certificado todavía no tiene cambios registrados.</p> : <p className="muted">Cargando…</p>}
    </MarcoModal>
  );
}
