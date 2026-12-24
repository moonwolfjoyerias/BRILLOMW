// "¿Esta venta es de otra emprendedora?": renglones (emprendedora + monto) en
// los abonos a concesión, y "Pasar a emprendedora" (Admin) en un abono ya
// hecho. Lo abonado cuenta como compra de esas e/l; nunca de la titular.
// Ver src/concesiones/reventa.ts.
import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { db } from '../firebase';
import { usePersonas, type Persona } from '../pagina/persona';
import type { PerfilUsuario } from '../sesion/perfil';
import { equipoActual } from '../plataforma';
import { pasarAEmprendedora, quincenaYaPagada } from '../concesiones/acciones';
import {
  TEXTO_SIN_ALTA, periodoComision, personasParaReventa, problemaReventa, renglonesLlenos, sumaReventa,
  type AbonoDeTitular, type RenglonReventa
} from '../concesiones/reventa';
import { MarcoModal, useEnvio } from './Modal';

const MXN = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' });
const $ = (n: number) => MXN.format(n);
const sinAcentos = (t: string) => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const nombreDe = (p: Pick<Persona, 'nombre' | 'apellidos'>) => [p.nombre, p.apellidos].filter(Boolean).join(' ').trim();

/** Renglón en pantalla (el monto como se escribe). */
export interface RenglonEnPantalla { personaId: string; personaNombre: string; monto: string }
export const RENGLON_VACIO: RenglonEnPantalla = { personaId: '', personaNombre: '', monto: '' };

export const aRenglones = (rs: RenglonEnPantalla[]): RenglonReventa[] =>
  rs.map(r => ({ personaId: r.personaId, personaNombre: r.personaNombre, monto: Number(String(r.monto).replace(/[$,\s]/g, '')) || 0 }));

/** Problema de los renglones en pantalla (null si se puede guardar). */
export const problemaRenglones = (rs: RenglonEnPantalla[], disponible: number, titularId: string) =>
  problemaReventa(aRenglones(rs).filter(r => r.personaId || r.monto), disponible, titularId);

function BuscarEmprendedora({ opciones, valor, onElegir }: { opciones: Persona[]; valor: string; onElegir: (p: Persona) => void }) {
  const [q, setQ] = useState(valor);
  const [abierto, setAbierto] = useState(false);
  useEffect(() => setQ(valor), [valor]);
  const t = sinAcentos(q.trim());
  const lista = t ? opciones.filter(p => sinAcentos(`${nombreDe(p)} ${p.usuario} ${p.telefono}`).includes(t)).slice(0, 6) : [];
  return (
    <div className="buscar-emprendedora">
      <input value={q} onChange={e => { setQ(e.target.value); setAbierto(true); }} onFocus={() => setAbierto(true)}
        placeholder="Buscar emprendedora" aria-label="Buscar emprendedora" autoComplete="off" />
      {abierto && t && q !== valor && (
        <ul className="buscar-emprendedora-lista" role="listbox">
          {lista.length ? lista.map(p => (
            <li key={p.id}>
              <button type="button" onClick={() => { onElegir(p); setAbierto(false); }}>
                <strong>{nombreDe(p)}</strong> <span className="muted small">{p.usuario}{p.tipo === 'lider' ? ' · Líder' : ''}</span>
              </button>
            </li>
          )) : <li className="muted small sin-resultado">No aparece. {TEXTO_SIN_ALTA}</li>}
        </ul>
      )}
    </div>
  );
}

/**
 * Sección opcional del abono. `disponible`: el monto del abono (o lo que
 * falta por asignar). Siempre abierta si `siempre` (Pasar a emprendedora).
 */
export function SeccionReventa({ titularId, disponible, renglones, onCambio, siempre = false }: {
  titularId: string; disponible: number; renglones: RenglonEnPantalla[]; onCambio: (rs: RenglonEnPantalla[]) => void; siempre?: boolean;
}) {
  const personas = usePersonas();
  const opciones = useMemo(() => (personas.estado === 'listo' ? personasParaReventa(personas.personas, titularId) : []), [personas, titularId]);
  const abierta = siempre || renglones.length > 0;
  const poner = (i: number, cambio: Partial<RenglonEnPantalla>) => onCambio(renglones.map((r, j) => (j === i ? { ...r, ...cambio } : r)));
  const llenos = renglonesLlenos(aRenglones(renglones));
  const suma = sumaReventa(llenos);
  const problema = problemaRenglones(renglones, disponible, titularId);
  return (
    <fieldset className="seccion-reventa">
      {!siempre && (
        <label className="check-reventa">
          <input type="checkbox" checked={abierta} onChange={e => onCambio(e.target.checked ? [{ ...RENGLON_VACIO }] : [])} />
          <span>¿Esta venta es de otra emprendedora?</span>
        </label>
      )}
      {abierta && (
        <>
          <p className="muted small">Lo que pongas aquí cuenta como compra de esa emprendedora (Plan MW, comisiones de su línea, rango, constancia y puntos). A la titular no le cuenta.</p>
          {personas.estado === 'cargando' && <p className="muted small">Cargando emprendedoras…</p>}
          {renglones.map((r, i) => (
            <div key={i} className="renglon-reventa">
              <BuscarEmprendedora opciones={opciones} valor={r.personaNombre} onElegir={p => poner(i, { personaId: p.id, personaNombre: nombreDe(p) })} />
              <input className="monto-reventa" inputMode="decimal" value={r.monto} onChange={e => poner(i, { monto: e.target.value })} placeholder="Monto" aria-label={`Monto de ${r.personaNombre || 'la emprendedora'}`} />
              <button type="button" className="btn mini" aria-label="Quitar renglón" onClick={() => onCambio(renglones.filter((_, j) => j !== i))}>Quitar</button>
            </div>
          ))}
          <div className="acciones izq">
            <button type="button" className="btn mini" onClick={() => onCambio([...renglones, { ...RENGLON_VACIO }])}>+ otra emprendedora</button>
          </div>
          <p className="small">
            Asignado {$(suma)} de {$(disponible)}
            {!problema && suma < disponible - 0.005 && <span className="muted"> · lo que sobra ({$(Math.round((disponible - suma) * 100) / 100)}) no cuenta para nadie</span>}
          </p>
          {problema && <p className="nota-apartado small" role="alert">{problema}</p>}
        </>
      )}
    </fieldset>
  );
}

/** Solo Admin: pasar un abono ya hecho (sin emprendedora, o con lo que falte) a otras e/l. */
export function PasarAEmprendedora({ titularId, titularNombre, abono, asignado, perfil, onCerrar, onListo }: {
  titularId: string; titularNombre: string; abono: AbonoDeTitular; asignado: number; perfil: PerfilUsuario; onCerrar: () => void; onListo: (m: string) => void;
}) {
  const disponible = Math.max(0, Math.round((abono.monto - asignado) * 100) / 100);
  const [renglones, setRenglones] = useState<RenglonEnPantalla[]>([{ ...RENGLON_VACIO }]);
  const [pagada, setPagada] = useState<boolean | null>(null);
  const { enviando, error, setError, enviar } = useEnvio();
  const periodo = periodoComision(abono.fecha);
  useEffect(() => { quincenaYaPagada(db, periodo).then(setPagada).catch(() => setPagada(false)); }, [periodo]);
  const problema = problemaRenglones(renglones, disponible, titularId);
  const llenos = renglonesLlenos(aRenglones(renglones));

  function guardar(e: FormEvent) {
    e.preventDefault();
    if (problema) return setError(problema);
    if (!llenos.length) return setError('Agrega al menos una emprendedora con su monto.');
    void enviar(async () => {
      const r = await pasarAEmprendedora(db, { titularId, titularNombre, abono, renglones: llenos, perfil, equipo: equipoActual() });
      if (!r.ok) return r.error;
      onListo(`Abono ${abono.folioAbono}: ahora cuenta como compra de ${llenos.map(x => `${x.personaNombre} ${$(x.monto)}`).join(', ')}.`);
      return null;
    });
  }

  return (
    <MarcoModal titulo={`Pasar a emprendedora: abono ${abono.folioAbono}`} onCerrar={onCerrar} enviando={enviando} onEnviar={guardar}>
      <dl className="totales">
        <dt>Titular</dt><dd>{titularNombre}</dd>
        <dt>Abono</dt><dd>{$(abono.monto)} · {new Date(abono.fecha).toLocaleDateString('es-MX', { day: 'numeric', month: 'short', year: 'numeric' })}</dd>
        <dt>Venta</dt><dd>{abono.foliosVenta.join(', ')}</dd>
        <dt>Ya asignado</dt><dd>{$(asignado)}</dd>
        <dt className="total">Disponible</dt><dd className="total">{$(disponible)}</dd>
      </dl>
      {pagada && (
        <p className="error small" role="alert">
          Las comisiones de esa quincena ({periodo}) ya se registraron como pagadas. Esta compra cuenta en la fecha del abono y puede cambiar comisiones ya pagadas; revísalo en Comisiones.
        </p>
      )}
      {disponible <= 0.005 ? <p className="muted">Este abono ya está asignado completo.</p> : (
        <SeccionReventa titularId={titularId} disponible={disponible} renglones={renglones} onCambio={setRenglones} siempre />
      )}
      {error && <p className="error" role="alert">{error}</p>}
      <button type="submit" className="btn primario ancho" disabled={enviando || !!problema || !llenos.length || disponible <= 0.005}>
        {enviando ? 'Guardando…' : pagada ? 'Pasar de todos modos' : 'Pasar a emprendedora'}
      </button>
    </MarcoModal>
  );
}
