// Caja → Concesiones → "Regresó piezas" (Administración y Encargado): la e/l
// devuelve piezas que se llevó en concesión, sin pagarlas. Ver
// src/concesiones/devolucion.ts.
//
// - Barra para escanear (lector de mano + Enter, o cámara): marca la pieza.
// - "Ya se regresaron al inventario": baja la deuda igual, pero no suma
//   existencias (ya se regresaron a mano).
import { useEffect, useMemo, useRef, useState } from 'react';
import { db } from '../firebase';
import type { PerfilUsuario } from '../sesion/perfil';
import { equipoActual } from '../plataforma';
import { useCatalogo } from '../pagina/useCatalogo';
import { coincidenciasPorCodigo, etiquetaVariante, fotoMostrable } from '../pagina/producto';
import { BotonCamara } from '../escaner/EscanerQR';
import { cargarMiniatura } from '../pagina/fotosProducto';
import { moverStock, puedeMoverStock } from '../stock/acciones';
import { limpiarCodigo } from '../pagina/codigoProducto';
import { sonar } from '../caja/sonidos';
import {
  conDevolucion, indicesDevueltos, marcarPorEscaneo, MENSAJE_SALDO_NEGATIVO, TEXTO_NO_ESTA, TEXTO_TODAS_MARCADAS, valorDevuelto, type Concesion
} from '../concesiones/modelo';
import { devolverPiezasConcesion, prepararDevolucion, type DatosDevolucion } from '../concesiones/devolucion';
import { AccionesModal, MarcoModal, useEnvio } from './Modal';

const MXN = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' });
const $ = (n: number) => MXN.format(n);
const r2 = (n: number) => Math.round(n * 100) / 100;

export const AVISO_YA_EN_INVENTARIO = 'No se sumarán existencias porque ya se regresaron a mano.';

/** Vibración corta al marcar (si el aparato lo permite). */
function vibrar(ms = 60) {
  try { if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') navigator.vibrate(ms); } catch { /* no vibra */ }
}

export function RegresoPiezasConcesion({ c, perfil, onCerrar, onListo }: { c: Concesion; perfil: PerfilUsuario; onCerrar: () => void; onListo: (mensaje: string) => void }) {
  const [datos, setDatos] = useState<DatosDevolucion | null>(null);
  const [errorCarga, setErrorCarga] = useState<string | null>(null);
  const [elegidas, setElegidas] = useState<Set<number>>(() => new Set());
  const [variantes, setVariantes] = useState<Record<number, string>>({});
  const [motivo, setMotivo] = useState('');
  const [yaEnInventario, setYaEnInventario] = useState(false);
  const [confirmar, setConfirmar] = useState(false);
  const { enviando, error, setError, enviar } = useEnvio();
  // Escáner
  const catalogo = useCatalogo();
  const productos = catalogo.estado === 'listo' ? catalogo.productos : [];
  const [codigo, setCodigo] = useState('');
  const [escaneadas, setEscaneadas] = useState<Set<number>>(() => new Set());
  const [avisoEscaneo, setAvisoEscaneo] = useState<{ texto: string; ok: boolean } | null>(null);
  const [resaltada, setResaltada] = useState<number | null>(null);
  const campoRef = useRef<HTMLInputElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);

  const ya = useMemo(() => indicesDevueltos(c), [c]);
  const devueltaEn = useMemo(() => {
    const m = new Map<number, { fecha: string; yaEnInventario: boolean }>();
    (c.devoluciones ?? []).forEach(d => d.piezas.forEach(p => m.set(p.indice, { fecha: d.fecha, yaEnInventario: d.yaEnInventario === true })));
    return m;
  }, [c]);

  useEffect(() => {
    let vigente = true;
    prepararDevolucion(db, c).then(d => { if (vigente) setDatos(d); }).catch(() => { if (vigente) setErrorCarga('No se pudo leer la venta original. Revisa la conexión.'); });
    return () => { vigente = false; };
  }, [c]);
  useEffect(() => { if (datos) campoRef.current?.focus(); }, [datos]);

  const pendientes = c.piezas.map((_, i) => i).filter(i => !ya.has(i));
  const factor = datos?.factor ?? 1;
  const monto = r2([...elegidas].reduce((t, i) => t + valorDevuelto(c.piezas[i].precio, factor), 0));
  const varianteDe = (i: number) => datos?.variantes[i]?.varianteId || variantes[i] || '';
  // La variante solo hace falta para sumar existencias.
  const faltaVariante = !yaEnInventario && [...elegidas].some(i => !varianteDe(i));
  const despues = conDevolucion(c, { piezas: [], monto, por: '', fecha: '' });
  const negativo = monto > c.saldo + 0.005;
  const todas = pendientes.length > 0 && pendientes.every(i => elegidas.has(i));
  const alternar = (i: number) => setElegidas(s => { const n = new Set(s); if (n.has(i)) n.delete(i); else n.add(i); return n; });

  /** Lector de mano (Enter) o cámara: marca la siguiente pieza libre de ese código. */
  function alEscanear(texto: string, varianteElegida?: string, sonarAlMarcar = true) {
    const limpio = limpiarCodigo(texto);
    setCodigo('');
    campoRef.current?.focus();
    if (!limpio || !datos) return;
    const coincidencias = coincidenciasPorCodigo(productos, limpio).map(x => ({ productoId: x.producto.id, varianteId: x.varianteId }));
    const r = marcarPorEscaneo(c.piezas, datos.variantes, coincidencias, ya, elegidas);
    if (r.tipo !== 'marcada') {
      sonar(r.tipo === 'todas_marcadas' ? 'advertencia' : 'error');
      vibrar(r.tipo === 'todas_marcadas' ? 120 : 200);
      return setAvisoEscaneo({ texto: r.tipo === 'todas_marcadas' ? TEXTO_TODAS_MARCADAS : TEXTO_NO_ESTA, ok: false });
    }
    setElegidas(s => new Set(s).add(r.indice));
    setEscaneadas(s => new Set(s).add(r.indice));
    const varianteId = varianteElegida ?? r.varianteId;
    if (!datos.variantes[r.indice] && varianteId) setVariantes(v => ({ ...v, [r.indice]: varianteId }));
    if (sonarAlMarcar) { sonar('aceptado'); vibrar(); }
    setAvisoEscaneo({ texto: `Marcada: ${c.piezas[r.indice].nombre}`, ok: true });
    setResaltada(r.indice);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setResaltada(null), 1200);
  }

  async function resolverSeguido(texto: string) {
    if (!datos) return { ok: false as const, error: 'Todavía no se leyó la venta original.' };
    if (catalogo.estado !== 'listo') return { ok: false as const, error: 'Cargando inventario. Intenta de nuevo en un momento.' };
    const coincidencias = coincidenciasPorCodigo(productos, limpiarCodigo(texto)).map(x => ({ productoId: x.producto.id, varianteId: x.varianteId }));
    const r = marcarPorEscaneo(c.piezas, datos.variantes, coincidencias, ya, elegidas);
    if (r.tipo !== 'marcada') return { ok: false as const, error: r.tipo === 'todas_marcadas' ? TEXTO_TODAS_MARCADAS : TEXTO_NO_ESTA };
    const pieza = c.piezas[r.indice];
    const opciones = datos.opciones[pieza.id] ?? [];
    const necesitaVariante = !yaEnInventario && !datos.variantes[r.indice] && !r.varianteId;
    if (necesitaVariante && !opciones.length) return { ok: false as const, error: 'No hay variantes disponibles para esta pieza.' };
    const producto = productos.find(p => p.id === pieza.id);
    const variante = datos.variantes[r.indice]?.variante
      || (r.varianteId ? opciones.find(o => o.id === r.varianteId)?.etiqueta : '')
      || (r.varianteId ? etiquetaVariante(producto?.variantes.find(v => v.id === r.varianteId) ?? { color: '', talla: '' }) : '');
    const foto = producto ? await cargarMiniatura(producto) : '';
    const varianteProducto = producto?.variantes.find(v => v.id === r.varianteId);
    const corregirExistencia = varianteProducto && varianteProducto.stock === 0 && puedeMoverStock(perfil) ? {
      stock: varianteProducto.stock,
      guardar: (cantidad: number) => moverStock(db, {
        productoId: producto!.id, varianteId: varianteProducto.id, tipo: 'ajuste', cambio: { fijar: cantidad },
        motivo: 'Conteo físico', nota: 'Corrección desde devolución de concesión seguida'
      }, perfil, equipoActual())
    } : undefined;
    const variantesSeguida = necesitaVariante ? opciones.map(o => {
      const varianteOpcion = producto?.variantes.find(v => v.id === o.id);
      const accion = varianteOpcion?.stock === 0 && puedeMoverStock(perfil) ? {
        stock: varianteOpcion.stock,
        guardar: (cantidad: number) => moverStock(db, {
          productoId: producto!.id, varianteId: varianteOpcion.id, tipo: 'ajuste', cambio: { fijar: cantidad },
          motivo: 'Conteo físico', nota: 'Corrección desde devolución de concesión seguida'
        }, perfil, equipoActual())
      } : undefined;
      return { id: o.id, nombre: o.etiqueta, stock: varianteOpcion?.stock ?? 0, ...(accion ? { corregirExistencia: accion } : {}) };
    }) : undefined;
    return {
      ok: true as const,
      nombre: pieza.nombre,
      detalle: variante || undefined,
      foto: fotoMostrable(foto),
      ...(corregirExistencia ? { corregirExistencia } : {}),
      ...(variantesSeguida ? { variantes: variantesSeguida } : {})
    };
  }

  function guardar() {
    void enviar(async () => {
      const r = await devolverPiezasConcesion(db, {
        concesionId: c.id,
        elegidas: [...elegidas].sort((a, b) => a - b).map(i => ({ indice: i, varianteId: varianteDe(i) })),
        motivo, yaEnInventario, perfil, equipo: equipoActual()
      });
      if (!r.ok) { setConfirmar(false); return r.error; }
      const estado = r.estado === 'pagada' ? ' La concesión quedó pagada.' : r.estado === 'devuelta' ? ' La concesión quedó devuelta completa.' : '';
      const inventario = yaEnInventario ? ' Las piezas ya estaban en el inventario: no se sumaron existencias.' : ' Las piezas ya están en el inventario.';
      onListo(`${c.personaNombre} regresó ${elegidas.size} pieza${elegidas.size === 1 ? '' : 's'}: la concesión baja ${$(r.monto)}.${estado}${inventario}`);
      return null;
    });
  }

  if (confirmar) {
    return (
      <MarcoModal titulo="¿Registrar las piezas que regresaron?" onCerrar={() => setConfirmar(false)} enviando={enviando} sinConfirmar>
        <ul className="cambios-correccion">
          <li><strong>{yaEnInventario ? (elegidas.size === 1 ? '1 pieza (ya estaba en el inventario)' : `${elegidas.size} piezas (ya estaban en el inventario)`) : `${elegidas.size} pieza${elegidas.size === 1 ? '' : 's'} regresan al inventario`}</strong></li>
          <li><strong>La concesión baja {$(monto)}</strong></li>
          <li>Total {$(c.total)} → {$(despues.total)} · Saldo {$(c.saldo)} → {$(despues.saldo)}{despues.estado === 'pagada' ? ' (queda pagada)' : despues.estado === 'devuelta' ? ' (queda devuelta)' : ''}</li>
        </ul>
        {yaEnInventario && <p className="nota-apartado"><strong>{AVISO_YA_EN_INVENTARIO}</strong></p>}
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
            <div className="escaner-regreso">
              <label className="campo">
                <span>Escanea las piezas que regresó</span>
                <span className="buscar-con-camara">
                  <input
                    ref={campoRef}
                    type="search"
                    value={codigo}
                    onChange={e => { setCodigo(e.target.value); setAvisoEscaneo(null); }}
                    // El lector de mano termina con Enter: solo marca la pieza, nunca envía la ventana.
                    onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); alEscanear(codigo); } }}
                    placeholder="Lector de mano o escribe el código y Enter"
                    aria-label="Código de la pieza que regresó"
                    enterKeyHint="done"
                    autoComplete="off"
                    data-sin-confirmar
                  />
                  <BotonCamara titulo="Escanear pieza que regresó" etiqueta="📷 Escanear" onCodigo={alEscanear}
                    seguido={{ resolver: resolverSeguido, onConfirmar: (t, v) => alEscanear(t, v, false) }} />
                </span>
              </label>
              <p className="contador-escaneo"><strong>Escaneadas {[...escaneadas].filter(i => elegidas.has(i)).length} de {pendientes.length}</strong></p>
              {avisoEscaneo && <p className={avisoEscaneo.ok ? 'aviso-ok small' : 'error small'} role="status">{avisoEscaneo.texto}</p>}
            </div>
          )}
          {pendientes.length > 0 && (
            <label className="check elegir-todas"><input type="checkbox" checked={todas} onChange={e => setElegidas(e.target.checked ? new Set(pendientes) : new Set())} /> Elegir todas</label>
          )}
          <ul className="regreso-piezas">
            {c.piezas.map((p, i) => {
              const devuelta = devueltaEn.get(i);
              const conocida = datos?.variantes[i];
              const opciones = datos?.opciones[p.id] ?? [];
              const porEscaneo = !conocida && variantes[i] ? opciones.find(o => o.id === variantes[i])?.etiqueta : '';
              return (
                <li key={i} className={[devuelta ? 'devuelta' : '', resaltada === i ? 'resaltada' : ''].filter(Boolean).join(' ') || undefined}>
                  <label className="check">
                    <input type="checkbox" checked={!!devuelta || elegidas.has(i)} disabled={!!devuelta} onChange={() => alternar(i)} />
                    <span>
                      <strong>{p.nombre}</strong>
                      {conocida?.variante ? <span className="muted"> · {conocida.variante}</span> : porEscaneo ? <span className="muted"> · {porEscaneo}</span> : null}
                      {escaneadas.has(i) && elegidas.has(i) && <span className="chip ok">Escaneada</span>}
                      {devuelta && <span className="chip ok">Devuelta {new Date(devuelta.fecha).toLocaleDateString('es-MX', { day: 'numeric', month: 'short' })}</span>}
                      {devuelta?.yaEnInventario && <span className="chip mixto">Piezas ya estaban en inventario</span>}
                    </span>
                  </label>
                  <span className="num">{factor < 1 ? <><span className="muted small tachado">{$(p.precio)}</span> </> : null}{$(valorDevuelto(p.precio, factor))}</span>
                  {!devuelta && !conocida && !yaEnInventario && elegidas.has(i) && !variantes[i] && (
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
          <label className="check ya-en-inventario">
            <input type="checkbox" checked={yaEnInventario} onChange={e => setYaEnInventario(e.target.checked)} />
            <span>Ya se regresaron al inventario <span className="muted small">(baja la deuda, pero no suma existencias)</span></span>
          </label>
          {yaEnInventario && <p className="nota-apartado small">{AVISO_YA_EN_INVENTARIO}</p>}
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
