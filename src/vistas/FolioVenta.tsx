// El folio de una venta ("26-200-001234") como botón: abre el mismo ticket
// que Historial de ventas (DetalleVenta), leyendo brilloVentas/{folio}.
import { useState } from 'react';
import { db } from '../firebase';
import { leerVenta } from '../venta/accionesVenta';
import type { VentaRegistrada } from '../venta/registrarVenta';
import type { PerfilUsuario } from '../sesion/perfil';
import { fechaLocal } from '../caja/turno';
import { DetalleVenta } from './HistorialVentas';
import { AccionesModal, MarcoModal } from './Modal';

export const NO_SE_ENCONTRO_TICKET = 'No se encontró ese ticket';

export function FolioVenta({ folio, perfil }: { folio: string; perfil?: PerfilUsuario }) {
  const [abierta, setAbierta] = useState<VentaRegistrada | null>(null);
  const [buscando, setBuscando] = useState(false);
  const [noEsta, setNoEsta] = useState(false);
  if (!perfil || !folio) return <>{folio}</>;
  async function abrir() {
    setBuscando(true);
    try {
      const v = await leerVenta(db, folio);
      if (v) setAbierta(v); else setNoEsta(true);
    } catch {
      setNoEsta(true);
    } finally {
      setBuscando(false);
    }
  }
  return (
    <>
      <button type="button" className="btn-texto folio-venta" title="Ver el ticket" disabled={buscando} onClick={() => void abrir()}>{folio}</button>
      {abierta && <DetalleVenta venta={abierta} perfil={perfil} hoy={fechaLocal()} soloLectura={perfil.rol === 'staff'} onCambio={setAbierta} onCerrar={() => setAbierta(null)} />}
      {noEsta && (
        <MarcoModal titulo={`Ticket ${folio}`} onCerrar={() => setNoEsta(false)} sinConfirmar>
          <p>{NO_SE_ENCONTRO_TICKET}.</p>
          <AccionesModal><button type="button" className="btn primario" onClick={() => setNoEsta(false)}>Entendido</button></AccionesModal>
        </MarcoModal>
      )}
    </>
  );
}
