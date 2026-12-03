// Documentos → Saldos a favor: un "ticket" por emprendedora/líder con su
// saldo de hoy y TODO su historial (cuánto tuvo, desde cuándo y en qué lo
// gastó), aunque ya lo haya terminado. Administración lo edita, y decide si
// lo pagado con saldo cuenta para comisiones, rango, constancia, retos y rifa.
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { db } from '../firebase';
import { collection, getDocs } from '../datos/firestore';
import { equipoActual } from '../plataforma';
import type { PerfilUsuario } from '../sesion/perfil';
import { COL_SALDOS, COL_SALDO_MOVIMIENTOS } from '../venta/cambios';
import { anchoGuardado, imprimirTicket } from '../venta/imprimir';
import { fechaTicket } from '../venta/ticketFormato';
import { DOC_CONFIG_SALDO, fijarSaldoCuentaGlobal, recalcularTicketsConSaldo, useSaldoCuentaGlobal } from '../venta/saldoCuenta';
import { SaldoAFavorModal } from './SaldoAFavor';

const MXN = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' });
const normal = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

interface FilaSaldo { personaId: string; nombre: string; saldo: number; desde: string | null; ultimo: string | null; entro: number; uso: number }

export function SaldosDocumentos({ perfil }: { perfil: PerfilUsuario }) {
  const [filas, setFilas] = useState<FilaSaldo[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [texto, setTexto] = useState('');
  const [soloConSaldo, setSoloConSaldo] = useState(false);
  const [abierta, setAbierta] = useState<FilaSaldo | null>(null);
  const [paraImprimir, setParaImprimir] = useState<ReactNode>(null);
  const [vuelta, setVuelta] = useState(0);
  const cuenta = useSaldoCuentaGlobal();
  const [aviso, setAviso] = useState<string | null>(null);
  const [trabajando, setTrabajando] = useState<string | null>(null);
  const admin = perfil.rol === 'admin';

  useEffect(() => {
    let vivo = true;
    Promise.all([getDocs(collection(db, COL_SALDOS)), getDocs(collection(db, COL_SALDO_MOVIMIENTOS))])
      .then(([saldos, movs]) => {
        if (!vivo) return;
        const porPersona = new Map<string, FilaSaldo>();
        saldos.docs.filter(d => d.id !== DOC_CONFIG_SALDO).forEach(d => {
          const x = d.data();
          porPersona.set(d.id, { personaId: d.id, nombre: String(x.personaNombre ?? d.id), saldo: Number(x.saldo) || 0, desde: null, ultimo: null, entro: 0, uso: 0 });
        });
        movs.docs.forEach(d => {
          const m = d.data();
          const pid = String(m.personaId ?? '');
          if (!pid) return;
          const f = porPersona.get(pid) ?? { personaId: pid, nombre: pid, saldo: 0, desde: null, ultimo: null, entro: 0, uso: 0 };
          const fecha = String(m.fecha ?? '');
          if (m.tipo === 'abono') { f.entro += Number(m.monto) || 0; if (!f.desde || fecha < f.desde) f.desde = fecha; }
          else f.uso += Number(m.monto) || 0;
          if (!f.ultimo || fecha > f.ultimo) f.ultimo = fecha;
          porPersona.set(pid, f);
        });
        setFilas([...porPersona.values()].sort((a, b) => (b.ultimo ?? '').localeCompare(a.ultimo ?? '')));
      })
      .catch(() => vivo && setError('No se pudieron leer los saldos. Revisa la conexión.'));
    return () => { vivo = false; };
  }, [vuelta]);

  useEffect(() => {
    if (!paraImprimir) return;
    const t = window.setTimeout(() => { imprimirTicket(anchoGuardado()); setParaImprimir(null); }, 50);
    return () => window.clearTimeout(t);
  }, [paraImprimir]);

  const lista = useMemo(() => (filas ?? [])
    .filter(f => !soloConSaldo || f.saldo > 0)
    .filter(f => !texto.trim() || normal(f.nombre).includes(normal(texto.trim()))), [filas, texto, soloConSaldo]);

  const cambiarGeneral = async (nuevo: boolean) => {
    setTrabajando('Guardando…');
    const err = await fijarSaldoCuentaGlobal(db, nuevo, perfil);
    if (err) { setTrabajando(null); return setError(err); }
    // Se rehace la compra de los tickets pagados con saldo (los que tengan algo propio en el ticket se respetan).
    const r = await recalcularTicketsConSaldo(db, perfil, equipoActual(), (n, t) => setTrabajando(`Actualizando tickets con saldo… ${n} de ${t}`));
    setTrabajando(null);
    setAviso(`Listo: lo pagado con saldo a favor ${nuevo ? 'SÍ' : 'NO'} cuenta. Se actualizaron ${r.hechos} ticket${r.hechos === 1 ? '' : 's'}${r.errores ? ` (${r.errores} no se pudieron; inténtalo otra vez)` : ''}.`);
  };

  return (
    <section>
      <div className={cuenta ? 'aviso-ok' : 'aviso-pendiente'}>
        <strong>Lo pagado con saldo a favor {cuenta ? 'SÍ cuenta' : 'NO cuenta'}</strong> para comisiones, rango, constancia, retos y rifa.
        {admin && (
          <> {' '}<button className="btn mini" disabled={!!trabajando} onClick={() => void cambiarGeneral(!cuenta)}>{cuenta ? 'Que no cuente' : 'Que sí cuente'}</button></>
        )}
        <p className="small muted">Para un ticket en particular se cambia en su detalle (Tickets de venta → abrir el ticket).</p>
        {trabajando && <p className="small">{trabajando}</p>}
        {aviso && <p className="small">{aviso}</p>}
      </div>
      <div className="filtros-documentos">
        <input type="search" value={texto} onChange={e => setTexto(e.target.value)} placeholder="Buscar emprendedora o líder" aria-label="Buscar" />
        <label className="en-linea small"><input type="checkbox" checked={soloConSaldo} onChange={e => setSoloConSaldo(e.target.checked)} /> Solo con saldo hoy</label>
      </div>
      {error && <p className="error">{error}</p>}
      {!filas && !error && <p className="muted">Cargando saldos…</p>}
      {filas && !lista.length && <p className="muted">No hay saldos a favor con ese filtro.</p>}
      <ul className="lista-documentos">
        {lista.map(f => (
          <li key={f.personaId}>
            <button className="fila-documento" onClick={() => setAbierta(f)}>
              <span>
                <strong>{f.nombre}</strong>
                <span className="muted small bloque">
                  {f.desde ? `Desde ${fechaTicket(f.desde)}` : 'Sin movimientos registrados'} · entró {MXN.format(f.entro)} · usó {MXN.format(f.uso)}
                  {f.ultimo ? ` · último movimiento ${fechaTicket(f.ultimo)}` : ''}
                </span>
              </span>
              <strong>{MXN.format(f.saldo)}</strong>
            </button>
          </li>
        ))}
      </ul>
      {abierta && (
        <SaldoAFavorModal
          cliente={{ tipo: 'emprendedora', personaId: abierta.personaId, nombre: abierta.nombre, membresia: null }}
          saldo={abierta.saldo}
          perfil={perfil}
          onImprimir={setParaImprimir}
          onCerrar={() => { setAbierta(null); setVuelta(n => n + 1); }}
        />
      )}
      <div className="ticket-impresion" aria-hidden="true">{paraImprimir}</div>
    </section>
  );
}
