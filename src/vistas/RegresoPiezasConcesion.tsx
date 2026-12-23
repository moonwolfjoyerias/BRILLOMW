// Caja → Concesiones → "Regresó piezas" (Administración y Encargado): la e/l
// devuelve piezas que se llevó en concesión, sin pagarlas. Ver
// src/concesiones/devolucion.ts.
import { useEffect, useMemo, useState } from 'react';
import { db } from '../firebase';
import type { PerfilUsuario } from '../sesion/perfil';
import { equipoActual } from '../plataforma';
import { conDevolucion, indicesDevueltos, MENSAJE_SALDO_NEGATIVO, valorDevuelto, type Concesion } from '../concesiones/modelo';
import { devolverPiezasConcesion, prepararDevolucion, type DatosDevolucion } from '../concesiones/devolucion';
import { AccionesModal, MarcoModal, useEnvio } from './Modal';

const MXN = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' });
const $ = (n: number) => MXN.format(n);
const r2 = (n: number) => Math.round(n * 100) / 100;

export function RegresoPiezasConcesion({ c, perfil, onCerrar, onListo }: { c: Concesion; perfil: PerfilUsuario; onCerrar: () => void; onListo: (mensaje: string) => void }) {
  const [datos, setDatos] = useState<DatosDevolucion | null>(null);
  const [errorCarga, setErrorCarga] = useState<string | null>(null);
  const [elegidas, setElegidas] = useState<Set<number>>(() => new Set());
  const [variantes, setVariantes] = useState<Record<number, string>>({});
  const [motivo, setMotivo] = useState('');
  const [confirmar, setConfirmar] = useState(false);
  const { enviando, error, setError, enviar } = useEnvio();
  const ya = useMemo(() => indicesDevueltos(c), [c]);
  const devueltaEn = useMemo(() => {
    const m = new Map<number, string>();
    (c.devoluciones ?? []).forEach(d => d.piezas.forEach(p => m.set(p.indice, d.fecha)));
    return m;
  }, [c]);

  useEffect(() => {
    let vigente = true;
    prepararDevolucion(db, c).then(d => { if (vigente) setDatos(d); }).catch(() => { if (vigente) setErrorCarga('No se pudo leer la venta original. Revisa la conexión.'); });
    return () => { vigente = false; };
  }, [c]);

  const pendientes = c.piezas.map((_, i) => i).filter(i => !ya.has(i));
  const factor = datos?.factor ?? 1;
  const monto = r2([...elegidas].reduce((t, i) => t + valorDevuelto(c.piezas[i].precio, factor), 0));
  const varianteDe = (i: number) => datos?.variantes[i]?.varianteId || variantes[i] || '';
  const faltaVariante = [...elegidas].some(i => !varianteDe(i));
  const despues = conDevolucion(c, { piezas: [], monto, por: '', fecha: '' });
  const negativo = monto > c.saldo + 0.005;
  const todas = pendientes.length > 0 && pendientes.every(i => elegidas.has(i));
  const alternar = (i: number) => setElegidas(s => { const n = new Set(s); if (n.has(i)) n.delete(i); else n.add(i); return n; });

  function guardar() {
    void enviar(async () => {
      const r = await devolverPiezasConcesion(db, {
        concesionId: c.id,
        elegidas: [...elegidas].sort((a, b) => a - b).map(i => ({ indice: i, varianteId: varianteDe(i) })),
        motivo, perfil, equipo: equipoActual()
      });
      if (!r.ok) { setConfirmar(false); return r.error; }
      const estado = r.estado === 'pagada' ? ' La concesión quedó pagada.' : r.estado === 'devuelta' ? ' La concesión quedó devuelta completa.' : '';
      onListo(`${c.personaNombre} regresó ${elegidas.size} pieza${elegidas.size === 1 ? '' : 's'}: la concesión baja ${$(r.monto)}.${estado} Las piezas ya están en el inventario.`);
      return null;
    });
  }

  if (confirmar) {
    return (
      <MarcoModal titulo="¿Registrar las piezas que regresaron?" onCerrar={() => setConfirmar(false)} enviando={enviando} sinConfirmar>
        <ul className="cambios-correccion">
          <li><strong>{elegidas.size} pieza{elegidas.size === 1 ? '' : 's'} regresan al inventario</strong></li>
          <li><strong>La concesión baja {$(monto)}</strong></li>
          <li>Total {$(c.total)} → {$(despues.total)} · Saldo {$(c.saldo)} → {$(despues.saldo)}{despues.estado === 'pagada' ? ' (queda pagada)' : despues.estado === 'devuelta' ? ' (queda devuelta)' : ''}</li>
        </ul>
        <p className="muted small">No entra ni sale dinero: no va al corte ni a «Dinero que entró» y no cuenta para Plan MW. En Reportes resta del total vendido.</p>
        {error && <p className="error" role="alert">{error}</p>}
        <AccionesModal>
          <button className="btn" onClick={() => setConfirmar(false)} disabled={enviando}>Regresar</button>
          <button className="btn primario" onClick={guardar} disabled={enviando}>{enviando ? 'Guardando…' : 'Sí, registrar'}</button>
        </AccionesModal>
      </MarcoModal>
    );
  }

  return (
    <MarcoModal titulo={`Regresó piezas · ${c.personaNombre}`} onCerrar={onCerrar} enviando={enviando} clase="modal-amplio">
      <p className="muted small">Venta {c.folioVenta}. Elige las piezas que regresó sin pagarlas: vuelven al inventario y bajan lo que debe.{factor < 1 ? ` La venta fue mixta (parte pagada en otro método): cada pieza baja ${Math.round(factor * 10000) / 100}% de su precio.` : ''}</p>
      {errorCarga && <p className="error" role="alert">{errorCarga}</p>}
      {!datos && !errorCarga ? <p className="muted">Leyendo la venta original…</p> : (
        <>
          {pendientes.length > 0 && (
            <label className="check elegir-todas"><input type="checkbox" checked={todas} onChange={e => setElegidas(e.target.checked ? new Set(pendientes) : new Set())} /> Elegir todas</label>
          )}
          <ul className="regreso-piezas">
            {c.piezas.map((p, i) => {
              const devuelta = ya.has(i);
              const conocida = datos?.variantes[i];
              const opciones = datos?.opciones[p.id] ?? [];
              return (
                <li key={i} className={devuelta ? 'devuelta' : ''}>
                  <label className="check">
                    <input type="checkbox" checked={devuelta || elegidas.has(i)} disabled={devuelta} onChange={() => alternar(i)} />
                    <span>
                      <strong>{p.nombre}</strong>
                      {conocida?.variante ? <span className="muted"> · {conocida.variante}</span> : null}
                      {devuelta && <span className="chip ok">Devuelta {new Date(devueltaEn.get(i) ?? '').toLocaleDateString('es-MX', { day: 'numeric', month: 'short' })}</span>}
                    </span>
                  </label>
                  <span className="num">{factor < 1 ? <><span className="muted small tachado">{$(p.precio)}</span> </> : null}{$(valorDevuelto(p.precio, factor))}</span>
                  {!devuelta && !conocida && elegidas.has(i) && (
                    <label className="campo variante-regreso">
                      <span>¿De qué variante? (no se sabe por la venta)</span>
                      <select value={variantes[i] ?? ''} onChange={e => setVariantes(v => ({ ...v, [i]: e.target.value }))}>
                        <option value="">Elige…</option>
                        {opciones.map(o => <option key={o.id} value={o.id}>{o.etiqueta}</option>)}
                      </select>
                    </label>
                  )}
                </li>
              );
            })}
          </ul>
          <label className="campo"><span>Motivo (opcional)</span><input value={motivo} onChange={e => setMotivo(e.target.value)} maxLength={300} placeholder="Ej. No se vendieron" /></label>
          <div className="resumen-regreso">
            <span>Baja la concesión</span><strong>{$(monto)}</strong>
            <span className="muted small">Saldo {$(c.saldo)} → {$(negativo ? c.saldo - monto : despues.saldo)}</span>
          </div>
          {negativo && <p className="error" role="alert">{MENSAJE_SALDO_NEGATIVO}</p>}
        </>
      )}
      {error && <p className="error" role="alert">{error}</p>}
      <AccionesModal>
        <button className="btn" onClick={onCerrar}>Cancelar</button>
        <button className="btn primario" disabled={!elegidas.size || faltaVariante || negativo || !datos}
          onClick={() => { setError(null); setConfirmar(true); }}>
          {faltaVariante ? 'Elige la variante' : `Registrar (${elegidas.size})`}
        </button>
      </AccionesModal>
    </MarcoModal>
  );
}
