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
  TEXTO_ELLA_MISMA, TEXTO_SIN_ALTA, etiquetaPeriodo, periodoComision, periodosPlan, personasParaReventa, problemaReventa, renglonesLlenos, sumaReventa,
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
export const problemaRenglones = (rs: RenglonEnPantalla[], disponible: number, titularId: string, incluirTitular = false) =>
  problemaReventa(aRenglones(rs).filter(r => r.personaId || r.monto), disponible, titularId, undefined, incluirTitular);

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
export function SeccionReventa({ titularId, disponible, renglones, onCambio, siempre = false, incluirTitular = false }: {
  titularId: string; disponible: number; renglones: RenglonEnPantalla[]; onCambio: (rs: RenglonEnPantalla[]) => void; siempre?: boolean;
  /** "Le cuenta a ella misma": la titular se puede elegir (solo ese flujo). */
  incluirTitular?: boolean;
}) {
  const personas = usePersonas();
  const opciones = useMemo(() => (personas.estado === 'listo' ? personasParaReventa(personas.personas, titularId, incluirTitular) : []), [personas, titularId, incluirTitular]);
  const abierta = siempre || renglones.length > 0;
  const poner = (i: number, cambio: Partial<RenglonEnPantalla>) => onCambio(renglones.map((r, j) => (j === i ? { ...r, ...cambio } : r)));
  const llenos = renglonesLlenos(aRenglones(renglones));
  const suma = sumaReventa(llenos);
  const problema = problemaRenglones(renglones, disponible, titularId, incluirTitular);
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
          <p className="muted small">{incluirTitular
            ? 'Lo que pongas aquí cuenta como compra de cada persona (Plan MW, comisiones de su línea, rango, constancia y puntos), también a la titular en su renglón.'
            : 'Lo que pongas aquí cuenta como compra de esa emprendedora (Plan MW, comisiones de su línea, rango, constancia y puntos). A la titular no le cuenta.'}</p>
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

/** Periodos que se pueden elegir: desde 6 meses antes del abono hasta 3 meses después de hoy (o del abono). */
export function periodosParaElegir(fechaAbono: string, ahora = new Date()): { id: string; etiqueta: string }[] {
  const a = new Date(fechaAbono);
  const desde = new Date(Date.UTC(a.getUTCFullYear(), a.getUTCMonth() - 6, 2, 18));
  const tope = new Date(Math.max(ahora.getTime(), a.getTime()));
  const hasta = new Date(Date.UTC(tope.getUTCFullYear(), tope.getUTCMonth() + 3, 20, 18));
  return periodosPlan(desde.toISOString(), hasta.toISOString());
}

/**
 * Solo Admin: pasar un abono ya hecho (sin emprendedora, o con lo que falte) a otras e/l.
 * Con `ellaMisma` ("Le cuenta a ella misma"): la titular va ya elegida en el primer renglón.
 */
export function PasarAEmprendedora({ titularId, titularNombre, abono, asignado, perfil, onCerrar, onListo, ellaMisma = false }: {
  titularId: string; titularNombre: string; abono: AbonoDeTitular; asignado: number; perfil: PerfilUsuario; onCerrar: () => void; onListo: (m: string) => void;
  ellaMisma?: boolean;
}) {
  const disponible = Math.max(0, Math.round((abono.monto - asignado) * 100) / 100);
  const [renglones, setRenglones] = useState<RenglonEnPantalla[]>([ellaMisma ? { personaId: titularId, personaNombre: titularNombre, monto: '' } : { ...RENGLON_VACIO }]);
  const [pagada, setPagada] = useState<boolean | null>(null);
  const { enviando, error, setError, enviar } = useEnvio();
  // Por omisión cuenta en el periodo de la fecha del abono (el día que pagó).
  const periodoAbono = periodoComision(abono.fecha);
  const [periodo, setPeriodo] = useState<string>(periodoAbono ?? '');
  const periodos = useMemo(() => periodosParaElegir(abono.fecha), [abono.fecha]);
  useEffect(() => { setPagada(null); quincenaYaPagada(db, periodo || null).then(setPagada).catch(() => setPagada(false)); }, [periodo]);
  const problema = problemaRenglones(renglones, disponible, titularId, ellaMisma);
  const llenos = renglonesLlenos(aRenglones(renglones));
  const textoQuien = (x: RenglonReventa) => `${x.personaNombre}${x.personaId === titularId ? ' (ella misma)' : ''} ${$(x.monto)}`;

  function guardar(e: FormEvent) {
    e.preventDefault();
    if (problema) return setError(problema);
    if (!llenos.length) return setError('Agrega al menos una emprendedora con su monto.');
    void enviar(async () => {
      const r = await pasarAEmprendedora(db, { titularId, titularNombre, abono, renglones: llenos, perfil, equipo: equipoActual(), incluirTitular: ellaMisma, periodo: periodo || null });
      if (!r.ok) return r.error;
      onListo(`Abono ${abono.folioAbono}: ahora cuenta como compra de ${llenos.map(textoQuien).join(', ')} (periodo ${periodo ? etiquetaPeriodo(periodo) : '—'}).`);
      return null;
    });
  }

  return (
    <MarcoModal titulo={ellaMisma ? `Le cuenta a ella misma: abono ${abono.folioAbono}` : `Pasar a emprendedora: abono ${abono.folioAbono}`} onCerrar={onCerrar} enviando={enviando} onEnviar={guardar}>
      <dl className="totales">
        <dt>Titular</dt><dd>{titularNombre}</dd>
        <dt>Abono</dt><dd>{$(abono.monto)} · {new Date(abono.fecha).toLocaleDateString('es-MX', { day: 'numeric', month: 'short', year: 'numeric' })}</dd>
        <dt>Venta</dt><dd>{abono.foliosVenta.join(', ')}</dd>
        <dt>Ya asignado</dt><dd>{$(asignado)}</dd>
        <dt className="total">Disponible</dt><dd className="total">{$(disponible)}</dd>
      </dl>
      {ellaMisma && <p className="nota-apartado small">{TEXTO_ELLA_MISMA}</p>}
      <label className="campo">
        <span>Cuenta para el periodo</span>
        <select value={periodo} onChange={e => setPeriodo(e.target.value)} aria-label="Cuenta para el periodo">
          {periodos.map(p => <option key={p.id} value={p.id}>{p.etiqueta}{p.id === periodoAbono ? ' (el del abono)' : ''}</option>)}
        </select>
        {periodo && periodoAbono && periodo !== periodoAbono && <span className="muted small">Elegido; el abono fue del {etiquetaPeriodo(periodoAbono)}. Todos los renglones van a este periodo.</span>}
      </label>
      {pagada && periodo && (
        <p className="error small" role="alert">Cambia las comisiones del periodo {etiquetaPeriodo(periodo)}, que ya está pagado.</p>
      )}
      {disponible <= 0.005 ? <p className="muted">Este abono ya está asignado completo.</p> : (
        <SeccionReventa titularId={titularId} disponible={disponible} renglones={renglones} onCambio={setRenglones} siempre incluirTitular={ellaMisma} />
      )}
      {error && <p className="error" role="alert">{error}</p>}
      <button type="submit" className="btn primario ancho" disabled={enviando || !!problema || !llenos.length || disponible <= 0.005}>
        {enviando ? 'Guardando…' : pagada ? 'Guardar de todos modos' : ellaMisma ? 'Le cuenta a ella misma' : 'Pasar a emprendedora'}
      </button>
    </MarcoModal>
  );
}
