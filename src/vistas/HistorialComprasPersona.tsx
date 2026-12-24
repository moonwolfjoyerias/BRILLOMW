// Ficha de la e/l → Compras: historial de TODO lo que compró (tienda, pedidos
// en línea y apartados liquidados), con buscador por pieza, código o folio y
// por fechas. No carga nada hasta buscar: lee un documento por mes del rango
// (brilloTicketsPersona) y la venta completa solo al abrir un ticket.
import { EtiquetaFechaManual, fechaCorta } from './FechaPlanMWTicket';
import { useState } from 'react';
import { db } from '../firebase';
import { doc, getDoc } from '../datos/firestore';
import type { PerfilUsuario } from '../sesion/perfil';
import { COL_TICKETS_PERSONA, type ResumenTicket } from '../venta/historial';
import { leerVenta } from '../venta/accionesVenta';
import type { VentaRegistrada } from '../venta/registrarVenta';
import { DetalleVenta } from './HistorialVentas';
import { diaTienda } from '../compras/puntos';
import { etiquetaMes } from '../arbol/modelo';
import { idCompraVenta, type ComprasBrillo } from '../compras/modelo';
import { marcarNoCuenta, marcarVentanaNoCuenta, planMWAntesDespues, planMWVariasAntesDespues, puedeCorregirApartados, textoCambioPlan, textoCambioPlanMes, volverAContar, volverAContarVentana } from '../apartados/correcciones';
import { equipoActual } from '../plataforma';
import { ConfirmarCambio } from './CorreccionesApartados';
import { esCompraReventa, textoHistorialReventa, type CompraReventa } from '../concesiones/reventa';

const MXN = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' });
const $ = (n: number) => MXN.format(n);
const normal = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const fechaLarga = (dia: string) => (dia ? new Date(`${dia}T12:00:00`).toLocaleDateString('es-MX', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }) : '');

export interface PiezaApartadoHistorial { clave: string; producto: string; total: number; fecha: string; estado: 'confirmada' | 'rechazada' | 'pendiente'; ventanaId: string; /** Motivo, si Administración la marcó "No cuenta". */ noCuenta?: string }

type Tipo = 'todas' | 'tienda' | 'en_linea' | 'apartado';
interface Fila { clave: string; dia: string; tipo: Exclude<Tipo, 'todas'>; titulo: string; total: number; cancelada: boolean; piezas: { nombre: string; codigo: string; variante: string; cantidad: number; importe: number }[]; folio?: string; nota?: string; /** Apartados: un renglón por ventana con sus piezas. */ ventana?: VentanaHistorial; /** Compra por concesión de otra e/l (comprasBrillo ab__…). */ reventa?: { id: string; compra: CompraReventa } }

/** Compras por concesión de otra e/l (sin piezas), como renglones del historial. */
export function filasReventa(docs: Iterable<[string, unknown]>, personaId: string, desde: string, hasta: string): { id: string; dia: string; compra: CompraReventa }[] {
  const out: { id: string; dia: string; compra: CompraReventa }[] = [];
  for (const [id, d] of docs) {
    if (!esCompraReventa(d) || d.personaId !== personaId) continue;
    const f = d.fechaCuenta || d.noCuenta?.fechaCuentaAntes || d.en;
    const dia = f ? diaTienda(f) : '';
    if (!dia || dia < desde || dia > hasta) continue;
    out.push({ id, dia, compra: d });
  }
  return out;
}

/** "Cuenta para Plan MW" / "No cuenta: motivo" de una compra por concesión. */
export const notaReventa = (c: Pick<CompraReventa, 'estado' | 'noCuenta'>) => (c.estado === 'confirmada' ? 'Cuenta para Plan MW' : `No cuenta${c.noCuenta ? `: ${c.noCuenta.motivo}` : ''}`);

function mesesEntre(desde: string, hasta: string): string[] {
  const out: string[] = [];
  let [a, m] = desde.slice(0, 7).split('-').map(Number);
  const [a1, m1] = hasta.slice(0, 7).split('-').map(Number);
  while ((a < a1 || (a === a1 && m <= m1)) && out.length < 36) {
    out.push(`${a}-${String(m).padStart(2, '0')}`);
    m++; if (m > 12) { m = 1; a++; }
  }
  return out;
}

const hoyTienda = () => diaTienda(new Date().toISOString());
const haceMeses = (n: number) => { const d = new Date(); d.setMonth(d.getMonth() - n); return diaTienda(d.toISOString()).slice(0, 8) + '01'; };

/** Texto de cada apartado liquidado según si cuenta para Plan MW. */
export function notaApartado(a: Pick<PiezaApartadoHistorial, 'estado' | 'noCuenta'>): string {
  if (a.estado === 'confirmada') return 'Cuenta para Plan MW';
  if (a.estado === 'rechazada') return a.noCuenta ? `No cuenta: ${a.noCuenta}` : 'No se confirmó: no cuenta';
  return 'Por confirmar';
}

// ------------------------------------------------------------ apartados por ventana

export type EstadoVentana = 'cuenta' | 'no_cuenta' | 'mixto';
export interface VentanaHistorial { ventanaId: string; dia: string; piezas: (PiezaApartadoHistorial & { dia: string })[]; total: number; estado: EstadoVentana }

/** "Cuenta" / "No cuenta" / "Mixto": cuenta solo lo confirmado (como hoy por pieza). */
export function estadoVentana(piezas: Pick<PiezaApartadoHistorial, 'estado'>[]): EstadoVentana {
  const cuentan = piezas.filter(a => a.estado === 'confirmada').length;
  return cuentan === piezas.length ? 'cuenta' : cuentan === 0 ? 'no_cuenta' : 'mixto';
}
export const TEXTO_ESTADO_VENTANA: Record<EstadoVentana, string> = { cuenta: 'Cuenta', no_cuenta: 'No cuenta', mixto: 'Mixto' };

/** Un renglón por ventana (con la fecha de su pieza más reciente), de la más reciente a la más vieja. */
export function agruparPorVentana(piezas: (PiezaApartadoHistorial & { dia: string })[]): VentanaHistorial[] {
  const m = new Map<string, (PiezaApartadoHistorial & { dia: string })[]>();
  for (const a of piezas) m.set(a.ventanaId, [...(m.get(a.ventanaId) ?? []), a]);
  return [...m.entries()].map(([ventanaId, ps]) => ({
    ventanaId,
    dia: ps.reduce((d, a) => (a.dia > d ? a.dia : d), ''),
    piezas: [...ps].sort((a, b) => b.dia.localeCompare(a.dia) || a.producto.localeCompare(b.producto)),
    total: Math.round(ps.reduce((t, a) => t + a.total, 0) * 100) / 100,
    estado: estadoVentana(ps)
  })).sort((a, b) => b.dia.localeCompare(a.dia) || b.ventanaId.localeCompare(a.ventanaId));
}

/** Botones de toda la ventana (solo Administración, con las compras cargadas). */
export function botonesVentana(perfil: Pick<PerfilUsuario, 'rol'>, soloLectura: boolean, hayLibro: boolean, v: Pick<VentanaHistorial, 'piezas'>): { noCuenta: boolean; volver: boolean } {
  if (!puedeCorregirApartados(perfil) || soloLectura || !hayLibro) return { noCuenta: false, volver: false };
  return { noCuenta: v.piezas.some(a => a.estado === 'confirmada'), volver: v.piezas.some(a => a.estado === 'rechazada' && !!a.noCuenta) };
}

/** Qué botón de corrección lleva un apartado liquidado (solo Administración y con las compras cargadas). */
export function botonCorreccion(perfil: Pick<PerfilUsuario, 'rol'>, soloLectura: boolean, hayLibro: boolean, a: Pick<PiezaApartadoHistorial, 'estado' | 'noCuenta'> | undefined): 'no_cuenta' | 'volver' | null {
  if (!puedeCorregirApartados(perfil) || soloLectura || !hayLibro || !a) return null;
  if (a.estado === 'confirmada') return 'no_cuenta';
  if (a.estado === 'rechazada' && a.noCuenta) return 'volver';
  return null;
}

export function HistorialComprasPersona({ personaId, nombre, perfil, apartados, soloLectura = false, libro = null }: { personaId: string; nombre: string; perfil: PerfilUsuario; apartados: PiezaApartadoHistorial[]; soloLectura?: boolean; /** Compras de Plan MW: con ellas Administración corrige qué apartados cuentan. */ libro?: ComprasBrillo | null }) {
  const [corrigiendo, setCorrigiendo] = useState<{ a: PiezaApartadoHistorial; cuenta: boolean } | null>(null);
  const [corrigiendoVentana, setCorrigiendoVentana] = useState<{ v: VentanaHistorial; cuenta: boolean } | null>(null);
  const [corrigiendoReventa, setCorrigiendoReventa] = useState<{ id: string; compra: CompraReventa; cuenta: boolean } | null>(null);
  const [abiertas, setAbiertas] = useState<Set<string>>(() => new Set());
  const alternar = (id: string) => setAbiertas(s => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const [avisoCorreccion, setAvisoCorreccion] = useState<string | null>(null);

  const [desde, setDesde] = useState(haceMeses(2));
  const [hasta, setHasta] = useState(hoyTienda());
  const [texto, setTexto] = useState('');
  const [tipo, setTipo] = useState<Tipo>('todas');
  const [filas, setFilas] = useState<Fila[] | null>(null);
  const [cargando, setCargando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [abierta, setAbierta] = useState<VentaRegistrada | null>(null);

  async function buscar() {
    if (!desde || !hasta || desde > hasta) return setError('Revisa las fechas: "desde" debe ser antes de "hasta".');
    setError(null);
    setCargando(true);
    try {
      const tickets: ResumenTicket[] = [];
      for (const mk of mesesEntre(desde, hasta)) {
        const s = await getDoc(doc(db, COL_TICKETS_PERSONA, `${personaId}__${mk}`));
        if (s.exists()) tickets.push(...((s.data().tickets as ResumenTicket[]) ?? []));
      }
      const q = normal(texto.trim()).split(/\s+/).filter(Boolean);
      const coincide = (h: string) => q.every(w => normal(h).includes(w));
      const out: Fila[] = [];
      for (const t of tickets) {
        if (t.fechaDia < desde || t.fechaDia > hasta) continue;
        const tipoT = t.origen === 'en_linea' ? 'en_linea' : 'tienda';
        if (tipo !== 'todas' && tipo !== tipoT) continue;
        if (q.length && !coincide([t.folio, ...t.piezas.map(p => `${p.nombre} ${p.codigo} ${p.variante}`)].join(' '))) continue;
        out.push({ clave: t.folio, dia: t.fechaDia, tipo: tipoT, titulo: tipoT === 'en_linea' ? 'Pedido en línea' : 'Compra en tienda', total: t.total, cancelada: t.estado === 'cancelada', piezas: t.piezas, folio: t.folio });
      }
      if (libro && (tipo === 'todas' || tipo === 'tienda')) {
        for (const r of filasReventa(libro.docs, personaId, desde, hasta)) {
          const titulo = textoHistorialReventa(r.compra);
          if (q.length && !coincide(`${titulo} ${r.compra.concesion.foliosVenta.join(' ')}`)) continue;
          out.push({ clave: r.id, dia: r.dia, tipo: 'tienda', titulo, total: r.compra.normal, cancelada: false, piezas: [], nota: notaReventa(r.compra), reventa: { id: r.id, compra: r.compra } });
        }
      }
      if (tipo === 'todas' || tipo === 'apartado') {
        // Las piezas de apartado van juntas: un renglón por ventana.
        const enRango: (PiezaApartadoHistorial & { dia: string })[] = [];
        for (const a of apartados) {
          const dia = a.fecha ? diaTienda(a.fecha) : '';
          if (!dia || dia < desde || dia > hasta) continue;
          if (q.length && !coincide(`${a.producto} ${a.ventanaId}`)) continue;
          enRango.push({ ...a, dia });
        }
        for (const v of agruparPorVentana(enRango)) {
          out.push({
            clave: `ventana__${v.ventanaId}`, dia: v.dia, tipo: 'apartado', titulo: 'Apartado liquidado', total: v.total, cancelada: false,
            piezas: v.piezas.map(a => ({ nombre: a.producto, codigo: '', variante: '', cantidad: 1, importe: a.total })),
            ventana: v
          });
        }
      }
      out.sort((a, b) => b.dia.localeCompare(a.dia) || b.clave.localeCompare(a.clave));
      setFilas(out);
    } catch {
      setError('No se pudo leer el historial. Revisa la conexión.');
    } finally {
      setCargando(false);
    }
  }

  async function verTicket(folio: string) {
    const v = await leerVenta(db, folio);
    if (!v) return setError(`No se encontró el ticket ${folio}.`);
    setAbierta(v);
  }

  const validas = filas?.filter(f => !f.cancelada) ?? [];
  const piezas = validas.reduce((s, f) => s + f.piezas.reduce((x, p) => x + p.cantidad, 0), 0);
  return (
    <section className="historial-compras-persona">
      <h3>Historial de compras</h3>
      <form className="filtros-historial" onSubmit={e => { e.preventDefault(); void buscar(); }}>
        <label className="campo"><span>Pieza, código o ticket</span><input value={texto} onChange={e => setTexto(e.target.value)} placeholder="Ej. anillo, ANIX954876138XP, 26-200-…" /></label>
        <label className="campo"><span>Desde</span><input type="date" value={desde} onChange={e => setDesde(e.target.value)} /></label>
        <label className="campo"><span>Hasta</span><input type="date" value={hasta} onChange={e => setHasta(e.target.value)} /></label>
        <label className="campo"><span>Tipo</span>
          <select value={tipo} onChange={e => setTipo(e.target.value as Tipo)}>
            <option value="todas">Todas</option><option value="tienda">En tienda (caja)</option><option value="en_linea">Pedidos en línea</option><option value="apartado">Apartados liquidados</option>
          </select>
        </label>
        <button className="btn primario" type="submit" disabled={cargando}>{cargando ? 'Buscando…' : 'Buscar'}</button>
      </form>
      {error && <p className="error">{error}</p>}
      {filas === null ? (
        <p className="muted small">Elige fechas o escribe una pieza y da clic en Buscar.</p>
      ) : !filas.length ? (
        <p className="muted">Sin compras de {nombre} con esos datos.</p>
      ) : (
        <>
          <p className="small"><strong>{validas.length}</strong> compra{validas.length === 1 ? '' : 's'} · {piezas} pieza{piezas === 1 ? '' : 's'} · <strong>{$(validas.reduce((s, f) => s + f.total, 0))}</strong></p>
          <ul className="historial">
            {filas.map(f => f.ventana ? (
              <li key={f.clave} className="ventana-historial">
                {(() => {
                  const v = f.ventana!;
                  const abierta = abiertas.has(v.ventanaId);
                  const b = botonesVentana(perfil, soloLectura, !!libro, v);
                  return (
                    <>
                      <button type="button" className="fila-titulo fila-ventana" aria-expanded={abierta} onClick={() => alternar(v.ventanaId)}>
                        <span>
                          <span className="flecha-ventana" aria-hidden="true">{abierta ? '▾' : '▸'}</span>{' '}
                          <strong>{fechaLarga(v.dia)}</strong> · Apartado · ventana {v.ventanaId} · {v.piezas.length} pieza{v.piezas.length === 1 ? '' : 's'}{' '}
                          <span className={`chip ${v.estado === 'cuenta' ? 'ok' : v.estado === 'no_cuenta' ? 'agotado' : 'mixto'}`}>{TEXTO_ESTADO_VENTANA[v.estado]}</span>
                        </span>
                        <strong>{$(v.total)}</strong>
                      </button>
                      {(b.noCuenta || b.volver) && (
                        <div className="acciones izq acciones-ventana">
                          {b.noCuenta && <button className="btn mini peligro" onClick={() => setCorrigiendoVentana({ v, cuenta: false })}>No cuenta (toda la ventana)</button>}
                          {b.volver && <button className="btn mini" onClick={() => setCorrigiendoVentana({ v, cuenta: true })}>Volver a contar (toda la ventana)</button>}
                        </div>
                      )}
                      {abierta && (
                        <ul className="piezas-historial piezas-ventana small">
                          {v.piezas.map(a => {
                            const bp = botonCorreccion(perfil, soloLectura, !!libro, a);
                            return (
                              <li key={a.clave}>
                                <span>{a.producto} — {$(a.total)} <span className="muted">· {fechaLarga(a.dia)} · {notaApartado(a)}</span></span>
                                {bp === 'no_cuenta' && <button className="btn mini peligro" onClick={() => setCorrigiendo({ a, cuenta: false })}>No cuenta</button>}
                                {bp === 'volver' && <button className="btn mini" onClick={() => setCorrigiendo({ a, cuenta: true })}>Volver a contar</button>}
                              </li>
                            );
                          })}
                        </ul>
                      )}
                    </>
                  );
                })()}
              </li>
            ) : (
              <li key={f.clave} className={f.cancelada ? 'cancelada' : ''}>
                <div className="fila-titulo">
                  <span><strong>{fechaLarga(f.dia)}</strong> · {f.titulo}{f.folio ? ` · ${f.folio}` : ''} {f.cancelada && <span className="chip peligro">Cancelada</span>}{(() => { const c = f.folio && !f.cancelada ? libro?.docs.get(idCompraVenta(f.folio)) : undefined; return c && c.tipo === 'venta' && c.fechaCuentaManual ? <> <EtiquetaFechaManual compra={c} /><span className="muted small"> · cuenta para Plan MW el {fechaCorta(c.fechaCuenta)}</span></> : null; })()}{f.nota ? <span className="muted small"> · {f.nota}</span> : null}</span>
                  <strong>{$(f.total)}</strong>
                </div>
                <ul className="piezas-historial small">
                  {f.piezas.map((p, i) => <li key={i}>{p.cantidad > 1 ? `${p.cantidad} × ` : ''}{p.nombre}{p.variante ? ` (${p.variante})` : ''}{p.codigo ? <span className="muted"> · {p.codigo}</span> : null} — {$(p.importe)}</li>)}
                </ul>
                {f.folio && <button className="btn mini" onClick={() => void verTicket(f.folio!)}>Ver ticket</button>}
                {f.reventa && puedeCorregirApartados(perfil) && !soloLectura && (
                  f.reventa.compra.estado === 'confirmada'
                    ? <button className="btn mini peligro" onClick={() => setCorrigiendoReventa({ ...f.reventa!, cuenta: false })}>No cuenta</button>
                    : f.reventa.compra.noCuenta ? <button className="btn mini" onClick={() => setCorrigiendoReventa({ ...f.reventa!, cuenta: true })}>Volver a contar</button> : null
                )}
              </li>
            ))}
          </ul>
        </>
      )}
      {avisoCorreccion && <p className="aviso-ok" role="status">{avisoCorreccion}</p>}
      {corrigiendo && libro && (() => {
        const id = `pz__${corrigiendo.a.clave}`;
        const plan = planMWAntesDespues(libro.docs, id, corrigiendo.cuenta);
        const linea = plan ? `${textoCambioPlan(plan)} (${etiquetaMes(plan.mk)})` : 'Plan MW: no cambia (la compra no tiene mes de Plan MW)';
        return (
          <ConfirmarCambio
            titulo={corrigiendo.cuenta ? `Volver a contar: ${corrigiendo.a.producto}` : `No cuenta: ${corrigiendo.a.producto}`}
            cambios={[corrigiendo.cuenta ? 'Compra: No cuenta → Cuenta para Plan MW' : 'Compra: Cuenta para Plan MW → No cuenta', linea]}
            nota={corrigiendo.cuenta ? `Vuelve a contar en su fecha original. Se había quitado por: ${corrigiendo.a.noCuenta}.` : 'Solo deja de sumar en Plan MW. No cambia el apartado, saldo a favor, tickets, existencias ni comisiones ya pagadas.'}
            pedirMotivo={!corrigiendo.cuenta}
            boton={corrigiendo.cuenta ? 'Volver a contar' : 'Marcar que no cuenta'}
            onCerrar={() => setCorrigiendo(null)}
            onGuardar={async motivo => {
              const err = corrigiendo.cuenta
                ? await volverAContar(db, id, perfil, equipoActual())
                : await marcarNoCuenta(db, id, motivo, perfil, equipoActual());
              if (!err) { setAvisoCorreccion(`${corrigiendo.a.producto}: ${corrigiendo.cuenta ? 'vuelve a contar' : 'ya no cuenta'} para Plan MW.`); setCorrigiendo(null); }
              return err;
            }}
          />
        );
      })()}
      {corrigiendoReventa && libro && (() => {
        const { id, compra, cuenta } = corrigiendoReventa;
        const plan = planMWAntesDespues(libro.docs, id, cuenta);
        const titulo = textoHistorialReventa(compra);
        return (
          <ConfirmarCambio
            titulo={cuenta ? `Volver a contar: ${titulo}` : `No cuenta: ${titulo}`}
            cambios={[cuenta ? 'Compra: No cuenta → Cuenta para Plan MW' : 'Compra: Cuenta para Plan MW → No cuenta', plan ? `${textoCambioPlan(plan)} (${etiquetaMes(plan.mk)})` : 'Plan MW: no cambia']}
            nota={cuenta ? `Vuelve a contar en la fecha del abono. Se había quitado por: ${compra.noCuenta?.motivo ?? ''}.` : 'Solo deja de sumar en Plan MW de esta emprendedora. No cambia el abono, la concesión, el corte ni comisiones ya pagadas.'}
            pedirMotivo={!cuenta}
            boton={cuenta ? 'Volver a contar' : 'Marcar que no cuenta'}
            onCerrar={() => setCorrigiendoReventa(null)}
            onGuardar={async motivo => {
              const err = cuenta ? await volverAContar(db, id, perfil, equipoActual()) : await marcarNoCuenta(db, id, motivo, perfil, equipoActual());
              if (!err) { setAvisoCorreccion(`${titulo}: ${cuenta ? 'vuelve a contar' : 'ya no cuenta'} para Plan MW. Vuelve a buscar para ver el cambio.`); setCorrigiendoReventa(null); }
              return err;
            }}
          />
        );
      })()}
      {corrigiendoVentana && libro && (() => {
        const { v, cuenta } = corrigiendoVentana;
        const tocadas = v.piezas.filter(a => (cuenta ? a.estado === 'rechazada' && !!a.noCuenta : a.estado === 'confirmada'));
        const ids = tocadas.map(a => `pz__${a.clave}`);
        const meses = planMWVariasAntesDespues(libro.docs, ids, cuenta);
        const quedan = v.piezas.length - tocadas.length;
        return (
          <ConfirmarCambio
            titulo={cuenta ? `Volver a contar toda la ventana ${v.ventanaId}` : `No cuenta: toda la ventana ${v.ventanaId}`}
            cambios={[
              `${tocadas.length} pieza${tocadas.length === 1 ? '' : 's'} (${$(tocadas.reduce((t, a) => t + a.total, 0))}): ${cuenta ? 'No cuenta → Cuenta para Plan MW' : 'Cuenta para Plan MW → No cuenta'}`,
              ...(meses.length ? meses.map(c => textoCambioPlanMes(c, etiquetaMes)) : ['Plan MW: no cambia (las compras no tienen mes de Plan MW)'])
            ]}
            nota={[
              cuenta ? 'Cada pieza vuelve a contar en su fecha original.' : 'Solo deja de sumar en Plan MW. No cambia el apartado, saldo a favor, tickets, existencias ni comisiones ya pagadas.',
              quedan ? `${quedan} pieza${quedan === 1 ? '' : 's'} de la ventana no cambia${quedan === 1 ? '' : 'n'} (ya ${cuenta ? 'cuenta' : 'no cuenta'}${quedan === 1 ? '' : 'n'} o está${quedan === 1 ? '' : 'n'} por confirmar).` : ''
            ].filter(Boolean).join(' ')}
            pedirMotivo={!cuenta}
            boton={cuenta ? 'Volver a contar la ventana' : 'Marcar que no cuenta'}
            onCerrar={() => setCorrigiendoVentana(null)}
            onGuardar={async motivo => {
              const err = cuenta
                ? await volverAContarVentana(db, v.ventanaId, ids, perfil, equipoActual())
                : await marcarVentanaNoCuenta(db, v.ventanaId, ids, motivo, perfil, equipoActual());
              if (!err) { setAvisoCorreccion(`Ventana ${v.ventanaId}: ${tocadas.length} pieza${tocadas.length === 1 ? '' : 's'} ${cuenta ? 'vuelve' + (tocadas.length === 1 ? '' : 'n') + ' a contar' : 'ya no cuenta' + (tocadas.length === 1 ? '' : 'n')} para Plan MW.`); setCorrigiendoVentana(null); }
              return err;
            }}
          />
        );
      })()}
      {abierta && <DetalleVenta venta={abierta} perfil={perfil} hoy={hoyTienda()} soloLectura={soloLectura} onCambio={v => setAbierta(v)} onCerrar={() => setAbierta(null)} />}
    </section>
  );
}
