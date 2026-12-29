// Documentos: si lo que se busca parece folio de abono ("AB-000004", "ab-4"),
// además de las ventas se busca el abono en las concesiones (filtrado en el
// aparato) y se puede ver y reimprimir su ticket, el mismo de caja.
import { useEffect, useState } from 'react';
import { collection, doc, getDoc, getDocs } from '../datos/firestore';
import { db } from '../firebase';
import type { PerfilUsuario } from '../sesion/perfil';
import { COL_CONCESIONES } from '../concesiones/modelo';
import { normalizarConcesion, type TicketAbono } from '../concesiones/acciones';
import { COL_REVENTA_ABONOS, type ReventaAbono } from '../concesiones/reventa';
import { TEXTO_SIN_ABONO, buscarAbono, puedeVerAbonos, textoAbonoEncontrado, ticketDeAbono, type AbonoEncontrado } from '../concesiones/buscarAbono';
import { COLECCION_TURNOS, type IdCaja } from '../caja/turno';
import { nombreMetodo } from '../venta/carrito';
import { fechaTicket } from '../venta/ticketFormato';
import { ImprimirAbono } from './Concesiones';

const MXN = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' });
const $ = (n: number) => MXN.format(n);

export function AbonoPorFolio({ folio, perfil }: { folio: string; perfil: PerfilUsuario }) {
  const [estado, setEstado] = useState<{ folio: string; abono: AbonoEncontrado | null } | 'cargando' | 'error'>('cargando');
  const [ticket, setTicket] = useState<TicketAbono | null>(null);
  const [abriendo, setAbriendo] = useState(false);
  const puede = puedeVerAbonos(perfil.rol);

  useEffect(() => {
    if (!puede) return;
    let vivo = true;
    setEstado('cargando');
    getDocs(collection(db, COL_CONCESIONES))
      .then(s => { if (vivo) setEstado({ folio, abono: buscarAbono(s.docs.map(d => normalizarConcesion(d.id, d.data())), folio) }); })
      .catch(() => { if (vivo) setEstado('error'); });
    return () => { vivo = false; };
  }, [folio, puede]);

  if (!puede) return null;
  if (estado === 'cargando') return <p className="muted small">Buscando el abono {folio}…</p>;
  if (estado === 'error') return <p className="error small">No se pudo buscar el abono. Revisa la conexión.</p>;
  const a = estado.abono;

  async function verTicket(a: AbonoEncontrado) {
    setAbriendo(true);
    try {
      // Referencia y caja viven en el turno; a quién le cuenta, en el registro de reventa.
      const [turno, reventa] = await Promise.all([
        a.turnoId ? getDoc(doc(db, COLECCION_TURNOS, a.turnoId)).catch(() => null) : null,
        getDoc(doc(db, COL_REVENTA_ABONOS, a.folioAbono)).catch(() => null)
      ]);
      const t = turno?.exists() ? turno.data() : null;
      const enTurno = ((t?.abonosConcesion as { folioAbono: string; referencia?: string }[] | undefined) ?? []).find(x => x.folioAbono === a.folioAbono);
      const rv = reventa?.exists() ? (reventa.data() as ReventaAbono) : null;
      setTicket(ticketDeAbono(a, {
        caja: (t?.caja as IdCaja | undefined) ?? ('caja1' as IdCaja), referencia: enTurno?.referencia,
        ventaDe: rv?.renglones.map(r => ({ personaId: r.personaId, personaNombre: r.personaNombre, monto: r.monto }))
      }));
    } finally {
      setAbriendo(false);
    }
  }

  return (
    <div className="abono-documento" aria-label={`Abono ${folio}`}>
      {!a ? <p className="muted">{TEXTO_SIN_ABONO}</p> : (
        <div className="fila-titulo">
          <span>{textoAbonoEncontrado(a, $, fechaTicket, nombreMetodo)}</span>
          <button className="btn mini" disabled={abriendo} onClick={() => void verTicket(a)}>{abriendo ? 'Abriendo…' : 'Ver y reimprimir ticket'}</button>
        </div>
      )}
      {ticket && <ImprimirAbono t={ticket} onCerrar={() => setTicket(null)} />}
    </div>
  );
}
