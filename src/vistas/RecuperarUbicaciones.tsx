// Vitrinas → mueble → "Recuperar ubicaciones desde la bitácora" (solo Administración).
// Arma lo que debería haber en cada espacio con los movimientos de la bitácora
// (Agregar, Mover, Retirar). Vista previa por espacio; Admin elige producto o
// variante cuando hay duda y puede quitar renglones. Aplicar coloca desde
// "sin ubicar" con moverPiezas. No cambia existencias.
import { useState } from 'react';
import { db } from '../firebase';
import { equipoActual } from '../plataforma';
import type { PerfilUsuario } from '../sesion/perfil';
import { etiquetaVariante, type Producto } from '../pagina/producto';
import { AccionesModal, MarcoModal } from './Modal';
import { aplicarRecuperacion, leerBitacoraInventario } from '../ubicaciones/acciones';
import type { Mueble, Plano } from '../ubicaciones/modelo';
import { avisosRenglones, listoParaAplicar, reconstruir, renglonesDe, type RenglonRecuperar, type ResultadoRecuperar } from '../ubicaciones/recuperar';

const pz = (n: number) => `${n} pieza${n === 1 ? '' : 's'}`;
const aLocal = (ms: number) => new Date(ms - new Date(ms).getTimezoneOffset() * 60000).toISOString().slice(0, 16);

export function RecuperarUbicaciones({ plano, mueble, productos, perfil, onCerrar, inicial }: {
  plano: Plano; mueble: Mueble; productos: Producto[]; perfil: PerfilUsuario; onCerrar: () => void;
  /** Para pruebas y capturas: resultado ya leído. */
  inicial?: { resultado: ResultadoRecuperar; desde: number; hasta: number };
}) {
  const ahora = Date.now();
  const [desde, setDesde] = useState(aLocal(inicial?.desde ?? ahora - 10 * 86400000));
  const [hasta, setHasta] = useState(aLocal(inicial?.hasta ?? ahora));
  const [leyendo, setLeyendo] = useState(false);
  const [res, setRes] = useState<ResultadoRecuperar | null>(inicial?.resultado ?? null);
  const [renglones, setRenglones] = useState<RenglonRecuperar[]>(() => (inicial ? renglonesDe(inicial.resultado, productos) : []));
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [listo, setListo] = useState<string | null>(null);
  const porId = new Map(productos.map(p => [p.id, p]));
  const nombreEsp = (id: string) => mueble.espacios.find(e => e.id === id)?.nombre ?? id;
  const avisos = avisosRenglones(renglones, productos);
  const aplicables = renglones.filter(listoParaAplicar);
  const total = aplicables.reduce((s, r) => s + r.cantidad, 0);
  const cambiar = (clave: string, c: Partial<RenglonRecuperar>) => setRenglones(rs => rs.map(r => (r.clave === clave ? { ...r, ...c } : r)));
  async function buscar() {
    const a = Date.parse(desde), b = Date.parse(hasta);
    if (!Number.isFinite(a) || !Number.isFinite(b) || a >= b) return setError('Elige un rango de fechas válido (desde antes que hasta).');
    setLeyendo(true); setError(null); setListo(null);
    try {
      const r = reconstruir(await leerBitacoraInventario(db, a, b), plano, mueble);
      setRes(r); setRenglones(renglonesDe(r, productos));
    } catch { setError('No se pudo leer la bitácora. Revisa la conexión.'); }
    setLeyendo(false);
  }
  const orden = (id: string) => mueble.espacios.findIndex(e => e.id === id);
  const espacios = [...new Set(renglones.map(r => r.espacioId))].sort((x, y) => orden(x) - orden(y));
  return (
    <MarcoModal titulo={`Recuperar ubicaciones de ${mueble.nombre}`} onCerrar={onCerrar} enviando={enviando} clase="modal-amplio modal-recuperar" sinConfirmarGuardar
      onEnviar={async e => {
        e.preventDefault();
        if (!aplicables.length) return;
        setEnviando(true); setError(null);
        const r = await aplicarRecuperacion(db, mueble, aplicables.map(x => ({ espacioId: x.espacioId, productoId: x.productoId, varianteId: x.varianteId, cantidad: x.cantidad, nombre: porId.get(x.productoId)?.nombre ?? x.nombre })), perfil, equipoActual(), `${desde.replace('T', ' ')} a ${hasta.replace('T', ' ')}`);
        setEnviando(false);
        if (r.errores.length) setError(r.errores.join(' · '));
        setListo(`Se ubicaron ${pz(r.hechos)} en ${mueble.nombre}.`);
      }}>
      <p className="muted small">Arma lo que debería haber en cada espacio con los movimientos de la bitácora (Agregar, Mover, Retirar). Solo cuenta lo que se movió entre estas fechas: lo que ya estaba antes y no se movió no aparece. No cambia existencias.</p>
      <div className="recuperar-fechas">
        <label className="campo"><span>Desde</span><input type="datetime-local" value={desde} onChange={e => setDesde(e.target.value)} /></label>
        <label className="campo"><span>Hasta</span><input type="datetime-local" value={hasta} onChange={e => setHasta(e.target.value)} /></label>
        <button type="button" className="btn" onClick={() => void buscar()} disabled={leyendo}>{leyendo ? 'Leyendo la bitácora…' : 'Buscar en la bitácora'}</button>
      </div>
      {listo ? <p className="aviso-ok" role="status">{listo}</p> : res && (
        <>
          <p className="small"><strong>{pz(renglones.reduce((s, r) => s + r.cantidad, 0))}</strong> en {espacios.length} espacio(s) · {res.movimientos} movimiento(s) leídos</p>
          {(avisos.length > 0 || res.avisos.length > 0 || res.espaciosQueNoExisten.length > 0) && (
            <ul className="recuperar-avisos">
              {avisos.map((a, i) => <li key={`a${i}`}>{a}</li>)}
              {res.espaciosQueNoExisten.map(x => <li key={x.ruta}>{x.ruta} ya no existe ({pz(x.piezas)}): no se pueden ubicar ahí.</li>)}
              {res.avisos.map(x => <li key={x.id}>{new Date(x.ms).toLocaleString('es-MX', { dateStyle: 'short', timeStyle: 'short' })}: «{x.descripcion}» movió piezas sin decir cuáles; revísalo a mano.</li>)}
            </ul>
          )}
          {!renglones.length ? <p className="muted">No hay movimientos de {mueble.nombre} en esas fechas.</p> : espacios.map(eid => (
            <section key={eid} className="recuperar-espacio">
              <h4>{nombreEsp(eid)}</h4>
              <ul>
                {renglones.filter(r => r.espacioId === eid).map(r => {
                  const p = r.productoId ? porId.get(r.productoId) : undefined;
                  return (
                    <li key={r.clave} className={listoParaAplicar(r) ? '' : 'falta'}>
                      {r.candidatos.length > 1 ? (
                        <select value={r.productoId} aria-label={`Producto para ${r.nombre}`}
                          onChange={e => { const q = porId.get(e.target.value); cambiar(r.clave, { productoId: e.target.value, varianteId: q && q.variantes.length === 1 ? q.variantes[0].id : '' }); }}>
                          <option value="">¿Cuál «{r.nombre}»?</option>
                          {r.candidatos.map(id => <option key={id} value={id}>{porId.get(id)?.nombre} · {porId.get(id)?.codigo || id}</option>)}
                        </select>
                      ) : <strong>{r.nombre}{!r.candidatos.length && <> <span className="chip pendiente">no está en el catálogo</span></>}</strong>}
                      {p ? (p.variantes.length > 1 ? (
                        <select value={r.varianteId} onChange={e => cambiar(r.clave, { varianteId: e.target.value })} aria-label={`Variante de ${r.nombre}`}>
                          <option value="">Elige la variante…</option>
                          {p.variantes.map(v => <option key={v.id} value={v.id}>{etiquetaVariante(v)} · existencia {v.stock}</option>)}
                        </select>
                      ) : <span className="muted small">{etiquetaVariante(p.variantes[0])}</span>) : <span />}
                      <span className="recuperar-cantidad">{r.cantidad}</span>
                      <button type="button" className="btn mini" onClick={() => setRenglones(rs => rs.filter(x => x.clave !== r.clave))} aria-label={`Quitar ${r.nombre} de ${nombreEsp(eid)}`}>Quitar</button>
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
        </>
      )}
      {error && <p className="error" role="alert">{error}</p>}
      <AccionesModal>
        <button type="button" className="btn" onClick={onCerrar}>{listo ? 'Cerrar' : 'Cancelar'}</button>
        {!listo && <button type="submit" className="btn primario" disabled={enviando || !aplicables.length}>{enviando ? 'Ubicando…' : `Aplicar (${pz(total)})`}</button>}
      </AccionesModal>
    </MarcoModal>
  );
}
