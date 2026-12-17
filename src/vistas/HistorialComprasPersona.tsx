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
import { marcarNoCuenta, planMWAntesDespues, puedeCorregirApartados, textoCambioPlan, volverAContar } from '../apartados/correcciones';
import { equipoActual } from '../plataforma';
import { ConfirmarCambio } from './CorreccionesApartados';

const MXN = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' });
const $ = (n: number) => MXN.format(n);
const normal = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const fechaLarga = (dia: string) => (dia ? new Date(`${dia}T12:00:00`).toLocaleDateString('es-MX', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }) : '');

export interface PiezaApartadoHistorial { clave: string; producto: string; total: number; fecha: string; estado: 'confirmada' | 'rechazada' | 'pendiente'; ventanaId: string; /** Motivo, si Administración la marcó "No cuenta". */ noCuenta?: string }

type Tipo = 'todas' | 'tienda' | 'en_linea' | 'apartado';
interface Fila { clave: string; dia: string; tipo: Exclude<Tipo, 'todas'>; titulo: string; total: number; cancelada: boolean; piezas: { nombre: string; codigo: string; variante: string; cantidad: number; importe: number }[]; folio?: string; nota?: string }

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

/** Qué botón de corrección lleva un apartado liquidado (solo Administración y con las compras cargadas). */
export function botonCorreccion(perfil: Pick<PerfilUsuario, 'rol'>, soloLectura: boolean, hayLibro: boolean, a: Pick<PiezaApartadoHistorial, 'estado' | 'noCuenta'> | undefined): 'no_cuenta' | 'volver' | null {
  if (!puedeCorregirApartados(perfil) || soloLectura || !hayLibro || !a) return null;
  if (a.estado === 'confirmada') return 'no_cuenta';
  if (a.estado === 'rechazada' && a.noCuenta) return 'volver';
  return null;
}

export function HistorialComprasPersona({ personaId, nombre, perfil, apartados, soloLectura = false, libro = null }: { personaId: string; nombre: string; perfil: PerfilUsuario; apartados: PiezaApartadoHistorial[]; soloLectura?: boolean; /** Compras de Plan MW: con ellas Administración corrige qué apartados cuentan. */ libro?: ComprasBrillo | null }) {
  const [corrigiendo, setCorrigiendo] = useState<{ a: PiezaApartadoHistorial; cuenta: boolean } | null>(null);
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
      if (tipo === 'todas' || tipo === 'apartado') {
        for (const a of apartados) {
          const dia = a.fecha ? diaTienda(a.fecha) : '';
          if (!dia || dia < desde || dia > hasta) continue;
          if (q.length && !coincide(`${a.producto} ${a.ventanaId}`)) continue;
          out.push({
            clave: a.clave, dia, tipo: 'apartado', titulo: 'Apartado liquidado', total: a.total, cancelada: false,
            piezas: [{ nombre: a.producto, codigo: '', variante: '', cantidad: 1, importe: a.total }],
            nota: notaApartado(a)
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
            {filas.map(f => (
              <li key={f.clave} className={f.cancelada ? 'cancelada' : ''}>
                <div className="fila-titulo">
                  <span><strong>{fechaLarga(f.dia)}</strong> · {f.titulo}{f.folio ? ` · ${f.folio}` : ''} {f.cancelada && <span className="chip peligro">Cancelada</span>}{(() => { const c = f.folio && !f.cancelada ? libro?.docs.get(idCompraVenta(f.folio)) : undefined; return c && c.tipo === 'venta' && c.fechaCuentaManual ? <> <EtiquetaFechaManual compra={c} /><span className="muted small"> · cuenta para Plan MW el {fechaCorta(c.fechaCuenta)}</span></> : null; })()}{(() => { const a = f.tipo === 'apartado' ? apartados.find(x => x.clave === f.clave) : undefined; const n = a ? notaApartado(a) : f.nota; return n ? <span className="muted small"> · {n}</span> : null; })()}</span>
                  <strong>{$(f.total)}</strong>
                </div>
                <ul className="piezas-historial small">
                  {f.piezas.map((p, i) => <li key={i}>{p.cantidad > 1 ? `${p.cantidad} × ` : ''}{p.nombre}{p.variante ? ` (${p.variante})` : ''}{p.codigo ? <span className="muted"> · {p.codigo}</span> : null} — {$(p.importe)}</li>)}
                </ul>
                {f.folio && <button className="btn mini" onClick={() => void verTicket(f.folio!)}>Ver ticket</button>}
                {f.tipo === 'apartado' && (() => {
                  const a = apartados.find(x => x.clave === f.clave);
                  const b = botonCorreccion(perfil, soloLectura, !!libro, a);
                  if (!a || !b) return null;
                  return b === 'no_cuenta'
                    ? <button className="btn mini peligro" onClick={() => setCorrigiendo({ a, cuenta: false })}>No cuenta</button>
                    : <button className="btn mini" onClick={() => setCorrigiendo({ a, cuenta: true })}>Volver a contar</button>;
                })()}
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
      {abierta && <DetalleVenta venta={abierta} perfil={perfil} hoy={hoyTienda()} soloLectura={soloLectura} onCambio={v => setAbierta(v)} onCerrar={() => setAbierta(null)} />}
    </section>
  );
}
