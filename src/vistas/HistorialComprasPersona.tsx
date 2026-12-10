// Ficha de la e/l → Compras: historial de TODO lo que compró (tienda, pedidos
// en línea y apartados liquidados), con buscador por pieza, código o folio y
// por fechas. No carga nada hasta buscar: lee un documento por mes del rango
// (brilloTicketsPersona) y la venta completa solo al abrir un ticket.
import { useState } from 'react';
import { db } from '../firebase';
import { doc, getDoc } from '../datos/firestore';
import type { PerfilUsuario } from '../sesion/perfil';
import { COL_TICKETS_PERSONA, type ResumenTicket } from '../venta/historial';
import { leerVenta } from '../venta/accionesVenta';
import type { VentaRegistrada } from '../venta/registrarVenta';
import { DetalleVenta } from './HistorialVentas';
import { diaTienda } from '../compras/puntos';

const MXN = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' });
const $ = (n: number) => MXN.format(n);
const normal = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const fechaLarga = (dia: string) => (dia ? new Date(`${dia}T12:00:00`).toLocaleDateString('es-MX', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }) : '');

export interface PiezaApartadoHistorial { clave: string; producto: string; total: number; fecha: string; estado: 'confirmada' | 'rechazada' | 'pendiente'; ventanaId: string }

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

export function HistorialComprasPersona({ personaId, nombre, perfil, apartados, soloLectura = false }: { personaId: string; nombre: string; perfil: PerfilUsuario; apartados: PiezaApartadoHistorial[]; soloLectura?: boolean }) {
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
            nota: a.estado === 'confirmada' ? 'Cuenta para Plan MW' : a.estado === 'rechazada' ? 'No se confirmó: no cuenta' : 'Por confirmar'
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
                  <span><strong>{fechaLarga(f.dia)}</strong> · {f.titulo}{f.folio ? ` · ${f.folio}` : ''} {f.cancelada && <span className="chip peligro">Cancelada</span>}{f.nota && <span className="muted small"> · {f.nota}</span>}</span>
                  <strong>{$(f.total)}</strong>
                </div>
                <ul className="piezas-historial small">
                  {f.piezas.map((p, i) => <li key={i}>{p.cantidad > 1 ? `${p.cantidad} × ` : ''}{p.nombre}{p.variante ? ` (${p.variante})` : ''}{p.codigo ? <span className="muted"> · {p.codigo}</span> : null} — {$(p.importe)}</li>)}
                </ul>
                {f.folio && <button className="btn mini" onClick={() => void verTicket(f.folio!)}>Ver ticket</button>}
              </li>
            ))}
          </ul>
        </>
      )}
      {abierta && <DetalleVenta venta={abierta} perfil={perfil} hoy={hoyTienda()} soloLectura={soloLectura} onCambio={v => setAbierta(v)} onCerrar={() => setAbierta(null)} />}
    </section>
  );
}
