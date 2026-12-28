// Inventario → "Igualar existencia a lo contado" (solo Administración).
// 1) Vista previa (no guarda nada). 2) Descargar el Excel. 3) Escribir IGUALAR
// y Aplicar (con barra de avance; si se corta, Continuar). 4) Deshacer.
// Nunca toca ubicaciones (brilloUbicacionPiezas) ni el plano.
import { useMemo, useState } from 'react';
import { db } from '../firebase';
import { equipoActual } from '../plataforma';
import type { PerfilUsuario } from '../sesion/perfil';
import { useCatalogo } from '../pagina/useCatalogo';
import { usePedidosPagados } from '../pedidos/pagados';
import { descargarXlsx } from '../exportar/xlsx';
import { reservasDe } from '../revision/reporte';
import { SUFIJO_TODO } from '../revision/modelo';
import { leerBitacoraInventario, usePlano } from '../ubicaciones/acciones';
import { buscarEspacio, rutaEspacio, type Plano, type UbicacionPieza } from '../ubicaciones/modelo';
import { msDeRegistro } from '../ubicaciones/recuperar';
import type { UbicadaDeMas } from '../ubicaciones/deMas';
import type { MovimientoStock } from '../stock/modelo';
import {
  CORTE_POR_OMISION, NOTA_PEDIDOS, PALABRA_CONFIRMAR, advertenciasVitrinas, calcularIgualar, filtrarFilas, hojasIgualar, localMexico, msHoraMexico,
  nombreArchivo, stockAlDeshacer, textoCorte, type FilaCorte
} from '../stock/igualar';
import {
  aplicarCorte, crearCorte, deshacerCorte, leerCortes, leerDeMasPendientes, leerFilasCorte, leerMovimientosDesde, leerUbicaciones, type Corte
} from '../stock/igualarAcciones';

const $ = (n: number) => n.toLocaleString('es-MX', { style: 'currency', currency: 'MXN' });
const signo = (n: number) => (n > 0 ? `+${n}` : String(n));
const pz = (n: number) => `${n} pieza${n === 1 ? '' : 's'}`;

function nombreEspacio(plano: Plano | null, id: string): string {
  if (!plano) return id;
  if (id.endsWith(SUFIJO_TODO)) {
    const m = plano.muebles.find(x => x.id === id.slice(0, -SUFIJO_TODO.length));
    return m ? `${m.nombre} › Todo el mueble` : id;
  }
  const e = buscarEspacio(plano, id);
  return e ? rutaEspacio(e.mueble, e.espacio) : id;
}

interface Leido { corteMs: number; ubicaciones: UbicacionPieza[]; movimientos: MovimientoStock[]; deMas: UbicadaDeMas[]; avisos: { ms: number; descripcion: string }[] }

export function IgualarExistencia({ perfil, inicial }: { perfil: PerfilUsuario; inicial?: Leido }) {
  const catalogo = useCatalogo();
  const pagados = usePedidosPagados(db);
  const planoV = usePlano(db);
  const plano = planoV && planoV !== 'error' ? planoV : null;
  const productos = useMemo(() => (catalogo.estado === 'listo' ? catalogo.productos : []), [catalogo]);
  const pedidos = useMemo(() => {
    const r = reservasDe([], pagados.estado === 'listo' ? pagados.pedidos : []);
    return new Map([...r].map(([k, v]) => [k, v.pedidos]));
  }, [pagados]);
  const [corteLocal, setCorteLocal] = useState(inicial ? localMexico(inicial.corteMs) : CORTE_POR_OMISION);
  const [leido, setLeido] = useState<Leido | null>(inicial ?? null);
  const [leyendo, setLeyendo] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [excluir, setExcluir] = useState<Set<string>>(new Set());
  const [texto, setTexto] = useState('');
  const [filtro, setFiltro] = useState<'todas' | 'suben' | 'bajan' | 'iguales'>('todas');
  const [verMas, setVerMas] = useState(200);
  const [descargado, setDescargado] = useState(false);
  const [confirmar, setConfirmar] = useState('');
  const [avance, setAvance] = useState<{ hechos: number; total: number; que: string } | null>(null);
  const [listo, setListo] = useState<string | null>(null);
  const [cortes, setCortes] = useState<Corte[] | null>(null);
  const [deshacer, setDeshacer] = useState<{ corte: Corte; filas: FilaCorte[] } | null>(null);
  const [confirmarDeshacer, setConfirmarDeshacer] = useState('');

  if (perfil.rol !== 'admin') return <p className="muted">Solo Administración puede igualar la existencia.</p>;

  const r = leido ? calcularIgualar({ productos, ubicaciones: leido.ubicaciones, movimientos: leido.movimientos, pedidos, excluir, deMas: leido.deMas }) : null;
  // Espacios con piezas (para marcar los de apartados).
  const espacios = leido ? [...leido.ubicaciones.reduce((m, u) => { for (const [e, n] of Object.entries(u.lugares ?? {})) m.set(e, (m.get(e) ?? 0) + (Number(n) || 0)); return m; }, new Map<string, number>())]
    .filter(([, n]) => n > 0).map(([id, n]) => ({ id, n, nombre: nombreEspacio(plano, id) })).sort((a, b) => a.nombre.localeCompare(b.nombre, 'es', { numeric: true })) : [];
  const visibles = r ? filtrarFilas(r.filas, texto, filtro) : [];
  const conCambio = r ? r.filas.filter(f => f.delta !== 0).length : 0;

  async function calcular() {
    const ms = msHoraMexico(corteLocal);
    if (!Number.isFinite(ms)) return setError('Elige la fecha y hora del corte.');
    setLeyendo(true); setError(null); setListo(null); setDescargado(false); setConfirmar('');
    try {
      const [ubicaciones, movimientos, deMas, bitacora] = await Promise.all([
        leerUbicaciones(db), leerMovimientosDesde(db, ms), leerDeMasPendientes(db), leerBitacoraInventario(db, ms, Date.now())
      ]);
      setLeido({ corteMs: ms, ubicaciones, movimientos, deMas, avisos: advertenciasVitrinas(bitacora, msDeRegistro, ms) });
    } catch { setError('No se pudo leer todo lo necesario. Revisa la conexión.'); }
    setLeyendo(false);
  }
  const cambiarExcluir = (id: string) => { setExcluir(s => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; }); setDescargado(false); };
  const espaciosFuera = espacios.filter(e => excluir.has(e.id)).map(e => e.nombre);

  async function aplicar() {
    if (!r || !leido) return;
    setError(null); setListo(null);
    const c = await crearCorte(db, { corteMs: leido.corteMs, filas: r.filas, totales: r.totales, espaciosApartados: espaciosFuera }, perfil);
    if ('error' in c) return setError(c.error);
    await correr(c.corte.id, 'aplicar');
  }
  async function correr(id: string, modo: 'aplicar' | 'deshacer') {
    setAvance({ hechos: 0, total: 0, que: modo === 'aplicar' ? 'Aplicando' : 'Deshaciendo' });
    const fn = modo === 'aplicar' ? aplicarCorte : deshacerCorte;
    const x = await fn(db, id, perfil, equipoActual(), (hechos, total) => setAvance({ hechos, total, que: modo === 'aplicar' ? 'Aplicando' : 'Deshaciendo' }))
      .catch(() => ({ error: 'Se cortó la conexión. Toca "Cortes anteriores" y luego Continuar: lo ya hecho no se repite.', aplicadas: 0, fallidas: [] }));
    setAvance(null);
    if (x.error) setError(x.error);
    else setListo(modo === 'aplicar' ? `Listo: se igualaron ${x.aplicadas} variante(s). Las ubicaciones no cambiaron.` : `Listo: se regresaron ${x.aplicadas} variante(s).`);
    setCortes(await leerCortes(db).catch(() => null));
  }
  async function abrirDeshacer(c: Corte) {
    const partes = await leerFilasCorte(db, c);
    setConfirmarDeshacer('');
    setDeshacer({ corte: c, filas: partes.flat().filter(f => f.aplicada && !f.deshecha && f.despuesReal !== f.antesReal) });
  }
  const stockActual = (f: FilaCorte) => Number(productos.find(p => p.id === f.productoId)?.variantes.find(v => v.id === f.varianteId)?.stock ?? 0);

  return (
    <section className="igualar" aria-label="Igualar existencia a lo contado">
      <h2>Igualar existencia a lo contado</h2>
      <p className="muted small">Lo ubicado en Vitrinas es el inventario real. Nueva existencia = ubicadas + movimientos desde el corte (ventas, apartados, devoluciones, entradas). Los pedidos pagados sin entregar no se suman: ya se descontaron al pedirse o apartarse. No cambia ubicaciones, ventas ni cortes de caja.</p>
      <p className="igualar-aviso" role="note">Desde el corte hasta Aplicar, no retires, muevas ni agregues piezas en Vitrinas; vender y apartar sí se puede.</p>

      <div className="igualar-corte">
        <label className="campo"><span>Corte: cuando terminó el conteo (hora de México)</span>
          <input type="datetime-local" value={corteLocal} onChange={e => { setCorteLocal(e.target.value); setDescargado(false); }} />
        </label>
        <button type="button" className="btn primario" disabled={leyendo || catalogo.estado !== 'listo'} onClick={() => void calcular()}>{leyendo ? 'Leyendo…' : 'Ver vista previa'}</button>
        <button type="button" className="btn" onClick={() => void leerCortes(db).then(setCortes).catch(() => setError('No se pudieron leer los cortes.'))}>Cortes anteriores</button>
      </div>

      {r && leido && (
        <>
          <p className="small">Vista previa del corte <strong>{textoCorte(leido.corteMs)}</strong> · no se ha guardado nada.</p>
          <div className="igualar-totales">
            <div className="sube"><span>Suben</span><strong>{r.totales.suben.variantes} variantes</strong><span>+{pz(r.totales.suben.piezas)} · {$(r.totales.suben.valor)}</span></div>
            <div className="baja"><span>Bajan</span><strong>{r.totales.bajan.variantes} variantes</strong><span>−{pz(r.totales.bajan.piezas)} · {$(r.totales.bajan.valor)}</span></div>
            <div><span>Quedan igual</span><strong>{r.totales.iguales} variantes</strong><span>Sistema {r.totales.sistema} → {r.totales.nueva} pzas</span></div>
          </div>

          {leido.avisos.length > 0 && (
            <div className="igualar-advertencia" role="alert">
              <strong>Hubo {leido.avisos.length} movimiento(s) en Vitrinas después del corte.</strong> Revísalos: esas piezas pueden contarse de más o de menos.
              <ul>{leido.avisos.slice(0, 20).map((a, i) => <li key={i}>{new Date(a.ms).toLocaleString('es-MX', { dateStyle: 'short', timeStyle: 'short' })}: {a.descripcion}</li>)}</ul>
            </div>
          )}

          <details className="igualar-apartados" open={excluir.size > 0}>
            <summary>Espacios con piezas apartadas (no contar){r.totales.fueraApartados > 0 ? ` · ${pz(r.totales.fueraApartados)} fuera del cálculo` : ''}</summary>
            <p className="muted small">Marca los espacios donde guardan piezas apartadas: esas piezas ya se descontaron con el apartado.</p>
            <ul>
              {espacios.map(e => (
                <li key={e.id}><label className="check"><input type="checkbox" checked={excluir.has(e.id)} onChange={() => cambiarExcluir(e.id)} /> Aquí hay piezas apartadas (no contar): <strong>{e.nombre}</strong> <span className="muted">· {pz(e.n)}</span></label></li>
              ))}
            </ul>
          </details>

          <div className="igualar-filtros">
            <input type="search" value={texto} onChange={e => setTexto(e.target.value)} placeholder="Buscar nombre, código o talla" aria-label="Buscar" />
            {(['todas', 'suben', 'bajan', 'iguales'] as const).map(f => (
              <button key={f} type="button" className={filtro === f ? 'nav-boton activo' : 'nav-boton'} onClick={() => setFiltro(f)}>{f === 'todas' ? 'Todas' : f === 'suben' ? 'Suben' : f === 'bajan' ? 'Bajan' : 'Iguales'}</button>
            ))}
          </div>
          <div className="igualar-tabla">
            <table>
              <thead><tr><th>Producto</th><th>Variante</th><th>Sistema</th><th>Ubicadas</th><th>Mov. desde corte</th><th title={NOTA_PEDIDOS}>Pedidos sin entregar <span className="muted small">(info)</span></th><th>Nueva</th><th>Diferencia</th></tr></thead>
              <tbody>
                {visibles.slice(0, verMas).map(f => (
                  <tr key={`${f.productoId}__${f.varianteId}`} className={f.delta > 0 ? 'sube' : f.delta < 0 ? 'baja' : ''}>
                    <td><strong>{f.nombre}</strong><br /><span className="muted small">{f.codigo}</span></td>
                    <td>{f.variante}</td><td>{f.sistema}</td>
                    <td>{f.ubicadas}{f.fueraApartados > 0 && <span className="muted small"> (+{f.fueraApartados} apartadas)</span>}</td>
                    <td>{signo(f.movimientos)}</td><td className="muted" title={f.pedidos ? NOTA_PEDIDOS : undefined}>{f.pedidos || ''}</td><td><strong>{f.nueva}</strong></td>
                    <td className="igualar-dif">{f.delta ? signo(f.delta) : '='}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {visibles.length > verMas && <button type="button" className="btn" onClick={() => setVerMas(n => n + 300)}>Ver más ({visibles.length - verMas})</button>}
            <p className="muted small">Pedidos sin entregar: {NOTA_PEDIDOS.replace(/^Solo información: /, 'solo información, ')}</p>
          </div>

          {r.pendientes.length > 0 && (
            <div className="igualar-pendientes">
              <h3>Pendientes de Admin (no se tocan)</h3>
              <ul>{r.pendientes.map((p, i) => <li key={i}><strong>{p.nombre}</strong> · {p.detalle} · {pz(p.piezas)}</li>)}</ul>
            </div>
          )}

          <div className="igualar-aplicar">
            <button type="button" className="btn" onClick={() => { descargarXlsx(hojasIgualar(r, leido.corteMs, espaciosFuera), `${nombreArchivo(leido.corteMs)}.xlsx`); setDescargado(true); }}>1. Descargar Excel</button>
            <label className="campo"><span>2. Escribe {PALABRA_CONFIRMAR} para confirmar</span>
              <input value={confirmar} onChange={e => setConfirmar(e.target.value)} disabled={!descargado} placeholder={descargado ? PALABRA_CONFIRMAR : 'Primero descarga el Excel'} aria-label={`Escribe ${PALABRA_CONFIRMAR}`} autoComplete="off" />
            </label>
            <button type="button" className="btn primario" disabled={!descargado || confirmar.trim() !== PALABRA_CONFIRMAR || !!avance || !conCambio} onClick={() => void aplicar()}>
              3. Aplicar ({conCambio} variante{conCambio === 1 ? '' : 's'})
            </button>
          </div>
        </>
      )}

      {avance && (
        <div className="igualar-avance" role="status">
          <span>{avance.que}… {avance.hechos} de {avance.total} productos</span>
          <progress max={Math.max(1, avance.total)} value={avance.hechos} />
        </div>
      )}
      {listo && <p className="aviso-ok" role="status">{listo}</p>}
      {error && <p className="error" role="alert">{error}</p>}

      {cortes && (
        <div className="igualar-cortes">
          <h3>Cortes anteriores</h3>
          {!cortes.length ? <p className="muted">Todavía no hay cortes.</p> : (
            <ul>{cortes.map(c => (
              <li key={c.id}>
                <span><strong>{textoCorte(c.corteMs)}</strong> · {c.estado === 'aplicado' ? 'Aplicado' : c.estado === 'deshecho' ? 'Deshecho' : c.estado === 'aplicando' ? 'Aplicando (sin terminar)' : 'Deshaciendo (sin terminar)'} · {c.por}</span>
                {c.estado === 'aplicando' && <button type="button" className="btn primario" disabled={!!avance} onClick={() => void correr(c.id, 'aplicar')}>Continuar</button>}
                {c.estado === 'deshaciendo' && <button type="button" className="btn" disabled={!!avance} onClick={() => void correr(c.id, 'deshacer')}>Continuar deshacer</button>}
                {c.estado === 'aplicado' && <button type="button" className="btn" disabled={!!avance} onClick={() => void abrirDeshacer(c)}>Deshacer…</button>}
              </li>
            ))}</ul>
          )}
        </div>
      )}

      {deshacer && (
        <div className="igualar-deshacer">
          <h3>Deshacer el corte {textoCorte(deshacer.corte.corteMs)}</h3>
          <p className="muted small">Cada variante regresa con el cambio inverso (no a un número fijo), así se respetan las ventas hechas después.</p>
          <div className="igualar-tabla"><table>
            <thead><tr><th>Producto</th><th>Variante</th><th>Cambió</th><th>Ahora</th><th>Queda</th></tr></thead>
            <tbody>{deshacer.filas.slice(0, 300).map(f => { const a = stockActual(f); return (
              <tr key={`${f.productoId}__${f.varianteId}`}><td>{f.nombre}</td><td>{f.variante}</td><td>{signo((f.despuesReal ?? 0) - (f.antesReal ?? 0))}</td><td>{a}</td><td><strong>{stockAlDeshacer(a, f)}</strong></td></tr>
            ); })}</tbody>
          </table></div>
          <div className="igualar-aplicar">
            <label className="campo"><span>Escribe DESHACER para confirmar</span><input value={confirmarDeshacer} onChange={e => setConfirmarDeshacer(e.target.value)} aria-label="Escribe DESHACER" autoComplete="off" /></label>
            <button type="button" className="btn" onClick={() => setDeshacer(null)}>Cancelar</button>
            <button type="button" className="btn primario" disabled={confirmarDeshacer.trim() !== 'DESHACER' || !!avance} onClick={() => { const id = deshacer.corte.id; setDeshacer(null); void correr(id, 'deshacer'); }}>Deshacer ({deshacer.filas.length})</button>
          </div>
        </div>
      )}
    </section>
  );
}
