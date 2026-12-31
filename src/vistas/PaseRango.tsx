// Pase de rango (solo Administración): el mes en que a una líder le faltó
// poco cuenta COMO SI hubiera logrado el rango. No cambia puntos, compras ni
// el árbol; se guarda en el miembro (pasesRango) con motivo y queda en
// Actividad. La líder solo ve su rango (sin marca de pase).
import { useMemo, useState } from 'react';
import { db } from '../firebase';
import type { PerfilUsuario } from '../sesion/perfil';
import { AccionesModal, MarcoModal, useEnvio } from './Modal';
import type { Guardar } from './ArbolEditar';
import { etiquetaMes, fijarPaseRango, paseDelMes, RANGO_POR_KEY, type InfoRango, type Miembro, type RangoKey } from '../arbol/modelo';
import { personasPorMiembro, rangosParaPase, vistaPreviaPase } from '../arbol/planmw';
import { usePersonasAdmin } from '../personas/acciones';
import { useComisiones } from '../comisiones/acciones';
import { clavePago, montoBonoRango, periodosDePago } from '../comisiones/modelo';
import { mxn, pts } from './ArbolDetalle';

/** "Plata (pase de Admin)" con el motivo al pasar el mouse. Solo en pantallas de Admin. */
export function RangoConPase({ info }: { info: Pick<InfoRango, 'rango' | 'pase'> }) {
  if (!info.pase) return <>{info.rango.label}</>;
  return <span className="rango-con-pase" title={`Pase de Admin (${info.pase.por}): ${info.pase.motivo} · Calculado: ${info.pase.calculado.label}`}>{info.rango.label} (pase de Admin)</span>;
}

/** Botón "Dar pase de rango" / "Quitar pase" de una líder en un mes. Solo Admin. */
export function BotonPaseRango({ miembros, liderId, mk, perfil, guardar }: { miembros: Miembro[]; liderId: string; mk: string; perfil: PerfilUsuario; guardar?: Guardar }) {
  const [abierto, setAbierto] = useState(false);
  const { enviando, error, enviar } = useEnvio();
  if (perfil.rol !== 'admin' || !guardar) return null;
  const lider = miembros.find(m => m.id === liderId);
  if (!lider) return null;
  const pase = paseDelMes(lider, mk);
  if (pase) {
    return (
      <>
        <button className="btn mini" disabled={enviando} title={`Pase a ${RANGO_POR_KEY[pase.rango].label}: ${pase.motivo}`} onClick={() => {
          if (!window.confirm(`¿Quitar el pase de rango de ${lider.fullName} en ${etiquetaMes(mk)} (${RANGO_POR_KEY[pase.rango].label})? Ese mes vuelve a contar con su rango calculado y cambian sus comisiones del mes siguiente.`)) return;
          void enviar(() => guardar(l => fijarPaseRango(l, liderId, mk, null), 'pagos', 'quitar_pase_rango',
            `Se quitó el pase de rango: ${lider.fullName} ${etiquetaMes(mk)} (era ${RANGO_POR_KEY[pase.rango].label}). Motivo del pase: ${pase.motivo}`));
        }}>Quitar pase</button>
        {error && <span className="error small" role="alert">{error}</span>}
      </>
    );
  }
  if (!rangosParaPase(miembros, liderId, mk).length) return null;
  return (
    <>
      <button className="btn mini" onClick={() => setAbierto(true)}>Dar pase de rango</button>
      {abierto && <PaseRangoModal miembros={miembros} lider={lider} mk={mk} perfil={perfil} guardar={guardar} onCerrar={() => setAbierto(false)} />}
    </>
  );
}

export function PaseRangoModal({ miembros, lider, mk, perfil, guardar, onCerrar }: { miembros: Miembro[]; lider: Miembro; mk: string; perfil: PerfilUsuario; guardar: Guardar; onCerrar: () => void }) {
  const opciones = useMemo(() => rangosParaPase(miembros, lider.id, mk), [miembros, lider.id, mk]);
  const [rango, setRango] = useState<RangoKey>(opciones[0]?.key ?? 'plata');
  const [motivo, setMotivo] = useState('');
  const { enviando, error, setError, enviar } = useEnvio();
  const v = useMemo(() => vistaPreviaPase(miembros, lider.id, mk, rango), [miembros, lider.id, mk, rango]);
  const per = usePersonasAdmin(db, false);
  const com = useComisiones(db);
  const persona = per.estado === 'listo' ? personasPorMiembro(miembros, per.personas).get(lider.id) ?? null : null;
  const montoBono = v.bono && com.estado === 'listo' ? montoBonoRango(v.bono.key, v.mesComision, com.config) : null;
  // ¿Ya se pagó lo que cambia? (comisiones del mes siguiente o el bono de ese rango)
  const comisionPagada = !!lider.commissionPaid?.[v.mesComision]
    || (com.estado === 'listo' && !!persona && periodosDePago(v.mesComision).some(sub => com.pagos[clavePago(persona.id, v.mesComision, sub)]?.estado === 'pagada'));
  const bonoPagado = !!v.bono && com.estado === 'listo' && !!persona && !!com.bonos[`${persona.id}__${v.bono.key}`];
  const falto = v.falto.map(q => `${q.nombre.toLowerCase()}: ${q.dinero ? `${pts(q.lleva)} de ${pts(q.meta)}` : `${q.lleva} de ${q.meta}`}`).join('; ');

  function guardarPase() {
    if (!motivo.trim()) return setError('Escribe el motivo: es obligatorio.');
    const avisos = [comisionPagada ? `Las comisiones de ${etiquetaMes(v.mesComision)}` : '', bonoPagado ? `el bono de ${v.bono!.label}` : ''].filter(Boolean);
    if (avisos.length && !window.confirm(`${avisos.join(' y ')}: ese mes ya se pagó; cambiará lo calculado. ¿Seguro?`)) return;
    const etiqueta = RANGO_POR_KEY[rango].label;
    void enviar(async () => {
      const err = await guardar(l => fijarPaseRango(l, lider.id, mk, { rango, motivo: motivo.trim(), por: perfil.nombre, en: new Date().toISOString() }), 'pagos', 'pase_rango',
        `Pase de rango: ${lider.fullName} ${etiquetaMes(mk)} → ${etiqueta}. Motivo: ${motivo.trim()}`);
      if (!err) onCerrar();
      return err;
    });
  }

  return (
    <MarcoModal titulo="Dar pase de rango" onCerrar={onCerrar} enviando={enviando} onEnviar={e => { e.preventDefault(); guardarPase(); }} clase="pase-rango">
      <p className="muted small">{lider.fullName} · {etiquetaMes(mk)}. El mes cuenta como si hubiera logrado el rango: no cambia sus puntos, compras ni el árbol. Ella solo ve su rango.</p>
      <div className="rejilla-form">
        <label className="campo"><span>Rango del pase *</span>
          <select value={rango} onChange={e => setRango(e.target.value as RangoKey)}>
            {opciones.map(r => <option key={r.key} value={r.key}>{r.label}</option>)}
          </select>
        </label>
        <label className="campo ancho-3"><span>Motivo *</span><input value={motivo} onChange={e => setMotivo(e.target.value)} placeholder="Ej. le faltó un punto por un ticket que se capturó tarde" autoFocus /></label>
      </div>
      <div className="vista-previa-pase" aria-live="polite">
        <p><b>Calculado:</b> {v.calculado.label}{falto ? `; le faltó ${falto}` : ''}.</p>
        <p><b>Con el pase:</b> {v.conPase.label}.</p>
        <p><b>Comisión de {etiquetaMes(v.mesComision)}:</b> {mxn(v.comisionAntes)} → {mxn(v.comisionDespues)}.</p>
        <p><b>Bono por rango:</b> {v.bono ? `${montoBono != null ? mxn(montoBono) : '…'} (primera vez en ${v.bono.label})` : 'no aplica'}.</p>
        {(comisionPagada || bonoPagado) && <p className="nota-apartado small">Ese mes ya se pagó; cambiará lo calculado.</p>}
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      <AccionesModal>
        <button type="button" className="btn" onClick={onCerrar} disabled={enviando}>Cancelar</button>
        <button type="submit" className="btn primario" disabled={enviando || !opciones.length}>{enviando ? 'Guardando…' : 'Guardar pase'}</button>
      </AccionesModal>
    </MarcoModal>
  );
}
