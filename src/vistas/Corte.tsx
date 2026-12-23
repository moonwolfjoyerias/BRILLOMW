// Corte del día: por caja y general. Mientras la caja está abierta se ve el
// corte parcial en vivo; al cerrarla se cuenta el efectivo y queda el corte
// final (esperado contra contado). También aquí se registran las entradas y
// salidas de efectivo durante el día.
import { dineroQueEntro } from '../pagos/tipos';
import { pagosEnCaja, usePedidosPagados } from '../pedidos/pagados';
import { hayConteo, limpiarConteo, textoConteo, totalConteo, type Conteo } from '../caja/denominaciones';
import { Denominaciones } from './Denominaciones';
import { useState, type FormEvent } from 'react';
import { createPortal } from 'react-dom';
import { db } from '../firebase';
import type { PerfilUsuario } from '../sesion/perfil';
import { fechaLocal, leerMonto, nombreCaja, type IdCaja, type MovimientoEfectivo, type TurnoCaja } from '../caja/turno';
import { filasDelCorte, filasDelLugar, lugaresDelCorte, useCajas } from '../caja/cajas';
import { anularMovimiento, cerrarCaja, puedeMoverEfectivo, registrarMovimiento, useTurnosDelDia, useVentasDelDia } from '../caja/turnos';
import { depositosApartado, efectivoAbonos, totalAbonos, metodosDelCorte, calcularCorte, diferenciaCierre, sumarCortes, textoDiferencia, totalEdicionesEfectivo, type ResumenCorte } from '../caja/corte';
import { TicketCorte } from '../caja/TicketCorte';
import { nombreMetodo } from '../venta/carrito';
import type { VentaRegistrada } from '../venta/registrarVenta';
import type { AnchoTicket } from '../venta/Ticket';
import { anchoGuardado, imprimirTicket } from '../venta/imprimir';
import { AccionesModal, MarcoModal, useEnvio } from './Modal';

const MXN = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' });
const $ = (n: number) => MXN.format(n);
const hora = (iso: string) => new Date(iso).toLocaleTimeString('es-MX', { hour: 'numeric', minute: '2-digit' });

type Impresion = { titulo: string; resumen: ResumenCorte; turno?: TurnoCaja; general?: { nombre: string; turno?: TurnoCaja }[] };

export function Corte({ perfil }: { perfil: PerfilUsuario }) {
  const hoy = fechaLocal();
  const turnos = useTurnosDelDia(hoy);
  const ventas = useVentasDelDia(hoy);
  const [cerrando, setCerrando] = useState<IdCaja | null>(null);
  const [movimiento, setMovimiento] = useState<IdCaja | null>(null);
  const [anular, setAnular] = useState<{ caja: IdCaja; mov: MovimientoEfectivo } | null>(null);
  const [imprimir, setImprimir] = useState<Impresion | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const cajas = useCajas();
  // Corte general: todas las cajas o solo las de un lugar.
  const [lugar, setLugar] = useState('todos');

  if (turnos.estado === 'cargando' || ventas.estado === 'cargando') return <p className="muted">Calculando el corte…</p>;
  if (turnos.estado === 'error' || ventas.estado === 'error') return <p className="error" role="alert">No se pudo consultar el corte. Revisa la conexión.</p>;

  const todas = ventas.ventas;
  // Las cajas activas y, aunque ya esté desactivada, cualquiera que se abrió hoy.
  const filas = filasDelCorte(cajas, turnos.turnos).map(c => {
    const turno = turnos.turnos.find(t => t.caja === c.id);
    const propias = todas.filter(v => v.caja === c.id);
    const ajustes = ventas.estado === 'listo' ? ventas.ajustes.filter(a => a.caja === c.id) : [];
    return { caja: c.id, nombre: c.nombre, lugarId: c.lugarId, turno, ventas: propias, ajustes, resumen: turno ? calcularCorte(turno, propias, ajustes) : null };
  });
  const lugares = lugaresDelCorte(cajas, filas);
  const lugarElegido = lugares.some(l => l.id === lugar) ? lugar : 'todos';
  const delLugar = filasDelLugar(filas, lugarElegido);
  const abiertas = delLugar.filter(f => f.resumen);
  const general = sumarCortes(abiertas.map(f => f.resumen!));
  const nombreLugar = lugares.find(l => l.id === lugarElegido)?.nombre;
  const listo = (m: string) => {
    setAviso(m);
    setTimeout(() => setAviso(null), 6000);
  };

  return (
    <>
      {aviso && <p className="aviso-ok" role="status">{aviso}</p>}
      <div className="cortes">
        {filas.map(f => (
          <article key={f.caja} className={f.turno?.estado === 'cerrada' ? 'tarjeta-caja' : 'tarjeta-caja abierta'}>
            <header>
              <h2>{f.nombre}</h2>
              <span className={!f.turno ? 'chip agotado' : f.turno.estado === 'abierta' ? 'chip ok' : 'chip neutro'}>
                {!f.turno ? 'Sin abrir' : f.turno.estado === 'abierta' ? 'Abierta' : 'Cerrada'}
              </span>
            </header>
            {!f.turno || !f.resumen ? (
              <p className="muted">Esta caja no se abrió hoy.</p>
            ) : (
              <>
                <p className="muted small">
                  Abrió {f.turno.abiertaPor.nombre}{f.turno.abiertaEn ? ` a las ${hora(f.turno.abiertaEn)}` : ''}
                  {f.turno.cierre ? ` · cerró ${f.turno.cierre.cerradaPor.nombre} a las ${hora(f.turno.cierre.cerradaEnLocal)}` : ''}
                </p>
                <Resumen r={f.resumen} />
                {f.turno.movimientos.length > 0 && (
                  <ul className="historial movimientos">
                    {f.turno.movimientos.map(m => (
                      <li key={m.id} className={m.anulado ? 'anulado' : undefined}>
                        <strong>{m.tipo === 'retiro' ? 'Salida' : 'Entrada'} de {$(m.monto)}</strong> · {m.motivo}
                        <span className="muted small bloque">{m.por.nombre} · {hora(m.fecha)}{m.anulado ? ` · ANULADO por ${m.anulado.por}: ${m.anulado.motivo}` : ''}</span>
                        {!m.anulado && f.turno!.estado === 'abierta' && (perfil.rol === 'admin' || perfil.rol === 'encargado') && (
                          <button className="btn mini" onClick={() => setAnular({ caja: f.caja, mov: m })}>Anular</button>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
                {f.turno.cierre && (
                  <dl className="totales cierre">
                    {hayConteo(f.turno.cierre.denominaciones) && <><dt>Billetes y monedas</dt><dd className="small">{textoConteo(f.turno.cierre.denominaciones!)}</dd></>}
                    <dt>Efectivo contado</dt>
                    <dd>{$(f.turno.cierre.efectivoContado)}</dd>
                    <dt className="total">Resultado</dt>
                    <dd className={f.turno.cierre.diferencia < 0 ? 'total peligro-texto' : 'total'}>{textoDiferencia(f.turno.cierre.diferencia, $)}</dd>
                    {f.turno.cierre.nota && <><dt>Nota</dt><dd>{f.turno.cierre.nota}</dd></>}
                  </dl>
                )}
                <AccionesModal>
                  <button className="btn" onClick={() => setImprimir({ titulo: `CORTE ${f.nombre.toUpperCase()}`, resumen: f.resumen!, turno: f.turno })}>
                    {f.turno.estado === 'abierta' ? 'Imprimir corte parcial' : 'Reimprimir corte'}
                  </button>
                  {f.turno.estado === 'abierta' && (
                    <>
                      {puedeMoverEfectivo(perfil) && <button className="btn" onClick={() => setMovimiento(f.caja)}>Entrada / salida de efectivo</button>}
                      <button className="btn primario" onClick={() => setCerrando(f.caja)}>Cerrar caja</button>
                    </>
                  )}
                </AccionesModal>
              </>
            )}
          </article>
        ))}
      </div>

      <article className="tarjeta-caja corte-general">
        <header>
          <h2>Corte general del día{nombreLugar ? ` · ${nombreLugar}` : ''}</h2>
          {lugares.length > 1 && (
            <label className="selector-lugar">
              <select value={lugarElegido} onChange={e => setLugar(e.target.value)} aria-label="Lugar del corte general">
                <option value="todos">Todos los lugares</option>
                {lugares.map(l => <option key={l.id} value={l.id}>{l.nombre}</option>)}
              </select>
            </label>
          )}
          <span className={abiertas.length && abiertas.every(f => f.turno?.estado === 'cerrada') ? 'chip neutro' : 'chip ok'}>
            {!abiertas.length ? 'Sin cajas abiertas' : abiertas.every(f => f.turno?.estado === 'cerrada') ? 'Final' : 'Parcial'}
          </span>
        </header>
        <Resumen r={general} />
        {general.referencias.length > 0 && (
          <details className="referencias">
            <summary>Referencias de tarjeta y transferencia ({general.referencias.length})</summary>
            <ul className="historial">
              {general.referencias.map((r, i) => (
                <li key={i}>
                  <strong>{nombreMetodo(r.metodo)} {r.referencia}</strong> · {$(r.monto)}
                  <span className="muted small bloque">Recibo {r.folio}</span>
                </li>
              ))}
            </ul>
          </details>
        )}
        <AccionesModal>
          <button
            className="btn"
            disabled={!abiertas.length}
            onClick={() => setImprimir({ titulo: nombreLugar ? `CORTE GENERAL ${nombreLugar.toUpperCase()}` : 'CORTE GENERAL', resumen: general, general: delLugar.filter(f => f.turno).map(f => ({ nombre: f.nombre, turno: f.turno })) })}
          >
            Imprimir corte general
          </button>
        </AccionesModal>
      </article>

      {cerrando && (
        <CerrarCaja
          caja={cerrando}
          fecha={hoy}
          turno={filas.find(f => f.caja === cerrando)!.turno!}
          ventas={todas}
          ajustes={ventas.ajustes}
          perfil={perfil}
          onListo={(m, turno) => {
            setCerrando(null);
            listo(m);
            const r = calcularCorte(turno, todas.filter(v => v.caja === turno.caja), ventas.ajustes.filter(a => a.caja === turno.caja));
            setImprimir({ titulo: `CORTE ${nombreCaja(turno.caja).toUpperCase()}`, resumen: r, turno });
          }}
          onCerrar={() => setCerrando(null)}
        />
      )}
      {anular && (
        <AnularMovimiento caja={anular.caja} fecha={hoy} mov={anular.mov} perfil={perfil} onCerrar={() => setAnular(null)} onListo={m => { setAnular(null); listo(m); }} />
      )}
      {movimiento && (
        <Movimiento caja={movimiento} fecha={hoy} perfil={perfil} onListo={m => { setMovimiento(null); listo(m); }} onCerrar={() => setMovimiento(null)} />
      )}
      {imprimir && <ImprimirCorte datos={imprimir} fecha={hoy} turnos={turnos.turnos} onCerrar={() => setImprimir(null)} />}
    </>
  );
}

function Resumen({ r }: { r: ResumenCorte }) {
  return (
    <dl className="totales">
      <dt>Ventas</dt>
      <dd>{r.ventas} · {r.piezas} art.</dd>
      {r.descuentoManual > 0 && (
        <>
          <dt>Descuentos manuales</dt>
          <dd>−{$(r.descuentoManual)}</dd>
        </>
      )}
      {r.descuentoMayoreo > 0 && (
        <>
          <dt>Descuento mayoreo</dt>
          <dd>−{$(r.descuentoMayoreo)}</dd>
        </>
      )}
      <dt className="muted small">IVA incluido (16%)</dt>
      <dd className="muted small">{$(r.iva)}</dd>
      <dt className="total">Total vendido</dt>
      <dd className="total">{$(r.total)}</dd>
      <dt className="total">Dinero que entró</dt>
      <dd className="total">{$(dineroQueEntro(r.porMetodo) + totalAbonos(r))}</dd>
      {totalAbonos(r) > 0 && (
        <>
          <dt>Abonos a concesión ({r.abonosConcesion!.abonos}{efectivoAbonos(r) > 0 ? ` · ${$(efectivoAbonos(r))} en efectivo` : ''})</dt>
          <dd>{$(totalAbonos(r))}</dd>
        </>
      )}
      {(r.porMetodo.saldo_favor?.monto ?? 0) !== 0 && (<><dt>Pagado con saldo a favor (no es dinero)</dt><dd>{$(r.porMetodo.saldo_favor.monto)}</dd></>)}
      {depositosApartado(r) !== 0 && (<><dt>Depósito de apartado aplicado (ya entró antes; no es dinero de hoy)</dt><dd>{$(depositosApartado(r))}</dd></>)}
      {(r.porMetodo.cambio_fisico?.monto ?? 0) !== 0 && (<><dt>Pagado con cambio físico (no es dinero)</dt><dd>{$(r.porMetodo.cambio_fisico.monto)}</dd></>)}
      {r.excedenteASaldo > 0 && (
        <>
          <dt>Pagado de más → saldo a favor</dt>
          <dd>+{$(r.excedenteASaldo)}</dd>
        </>
      )}
      {r.ajustesEdicion > 0 && (
        <>
          <dt>Ajustes de tickets</dt>
          <dd>{r.ajustesEdicion}</dd>
        </>
      )}
      {metodosDelCorte(r).map(m => (
        <div key={m} className="contenido-par">
          <dt>{nombreMetodo(m)} ({r.porMetodo[m].pagos || 'ajuste'})</dt>
          <dd>{$(r.porMetodo[m].monto)}</dd>
        </div>
      ))}
      <dt>Fondo inicial</dt>
      <dd>{$(r.fondoInicial)}</dd>
      {(r.ingresos > 0 || r.retiros > 0) && (
        <>
          <dt>Entradas / salidas</dt>
          <dd>+{$(r.ingresos)} / −{$(r.retiros)}</dd>
        </>
      )}
      {(r.edicionesEfectivo ?? []).some(x => x.monto !== 0) && (
        <>
          <dt>
            Tickets {(r.edicionesEfectivo ?? []).some(x => x.anulado) ? 'editados o anulados' : 'editados'} (efectivo, ya incluido arriba)
            <span className="muted small"> · {(r.edicionesEfectivo ?? []).filter(x => x.monto !== 0).map(x => `${x.folio} ${x.monto < 0 ? '−' : '+'}${$(Math.abs(x.monto))}${x.anulado ? ' (anulado)' : ''}`).join(' · ')}</span>
          </dt>
          <dd>{totalEdicionesEfectivo(r) < 0 ? '−' : '+'}{$(Math.abs(totalEdicionesEfectivo(r)))}</dd>
        </>
      )}
      <dt className="total">Efectivo esperado</dt>
      <dd className="total">{$(r.efectivoEsperado)}</dd>
    </dl>
  );
}

export function CerrarCaja({ caja, fecha, turno, ventas, ajustes, perfil, onListo, onCerrar }: {
  caja: IdCaja;
  fecha: string;
  turno: TurnoCaja;
  ventas: VentaRegistrada[];
  ajustes: import('../caja/turno').AjusteVentaCorte[];
  perfil: PerfilUsuario;
  onListo: (m: string, turno: TurnoCaja) => void;
  onCerrar: () => void;
}) {
  const [contado, setContado] = useState('');
  const [conteo, setConteo] = useState<Conteo>({});
  const [nota, setNota] = useState('');
  const [revisar, setRevisar] = useState<number | null>(null);
  const { enviando, error, setError, enviar } = useEnvio();
  const propios = ventas.filter(v => v.caja === caja);
  const propiosAjustes = ajustes.filter(a => a.caja === caja);
  const pedidosPagados = usePedidosPagados(db);
  const pagosSinTerminar = pedidosPagados.estado === 'listo' ? pagosEnCaja(pedidosPagados.pedidos, caja) : [];
  const resumen = calcularCorte(turno, propios, propiosAjustes);
  const monto = leerMonto(contado);
  const dif = monto === null || contado.trim() === '' ? null : diferenciaCierre(monto, resumen.efectivoEsperado);

  function continuar(e: FormEvent) {
    e.preventDefault();
    if (pagosSinTerminar.length) return setError(`Antes de cerrar, termina ${pagosSinTerminar.length === 1 ? 'el pago' : `los ${pagosSinTerminar.length} pagos`} de la página que mandaron a esta caja (${pagosSinTerminar.map(p => p.personaNombre).join(', ')}): botón "Pagos de la página" en la caja.`);
    if (contado.trim() === '' || monto === null) return setError('Escribe el efectivo que contaste, por ejemplo 1,250.50.');
    if (hayConteo(conteo) && totalConteo(conteo) !== monto) return setError(`Los billetes y monedas suman ${$(totalConteo(conteo))}, pero escribiste ${$(monto)}. Revisa el conteo.`);
    if (dif !== 0 && !nota.trim()) return setError('No cuadra: escribe una nota que explique la diferencia.');
    setError(null);
    setRevisar(monto);
  }

  function cerrar() {
    void enviar(async () => {
      const err = await cerrarCaja(db, caja, fecha, ventas, revisar!, nota, perfil, limpiarConteo(conteo), ajustes);
      if (err) {
        setRevisar(null);
        return err;
      }
      onListo(`${nombreCaja(caja)} cerrada. ${textoDiferencia(dif ?? 0, $)}.`, {
        ...turno,
        estado: 'cerrada',
        cierre: {
          cerradaPor: { uid: perfil.uid, nombre: perfil.nombre, rol: perfil.rol },
          cerradaEnLocal: new Date().toISOString(),
          efectivoContado: revisar!,
          efectivoEsperado: resumen.efectivoEsperado,
          diferencia: dif ?? 0,
          nota: nota.trim(),
          ...(hayConteo(conteo) ? { denominaciones: limpiarConteo(conteo) } : {})
        }
      });
      return null;
    });
  }

  return (
    <MarcoModal titulo={`Cerrar ${nombreCaja(caja)}`} onCerrar={onCerrar} enviando={enviando} onEnviar={continuar}>
      <Resumen r={resumen} />
      {revisar === null ? (
        <>
          <label className="campo">
            <span>Efectivo contado en caja</span>
            <input inputMode="decimal" value={contado} onChange={e => setContado(e.target.value)} placeholder="0.00" autoFocus />
          </label>
          <Denominaciones conteo={conteo} onCambio={c => { setConteo(c); setContado(hayConteo(c) ? String(totalConteo(c)) : ''); }} />
          {dif !== null && (
            <p className={dif === 0 ? 'resumen-cobro' : 'resumen-cobro falta'}>{textoDiferencia(dif, $)}</p>
          )}
          <label className="campo">
            <span>Nota {dif !== null && dif !== 0 ? '(obligatoria si no cuadra)' : '(opcional)'}</span>
            <textarea rows={2} value={nota} onChange={e => setNota(e.target.value)} placeholder="Ej. Se dio cambio de más en una venta." />
          </label>
          {error && <p className="error" role="alert">{error}</p>}
          <AccionesModal>
            <button type="submit" className="btn primario">Revisar cierre</button>
          </AccionesModal>
        </>
      ) : (
        <div className="confirmar-peligro">
          <p>
            ¿Cerrar <strong>{nombreCaja(caja)}</strong> con <strong>{$(revisar)}</strong> contados? Esperado {$(resumen.efectivoEsperado)}:{' '}
            <strong>{textoDiferencia(dif ?? 0, $)}</strong>. Después de cerrarla ya no se puede cobrar en esta caja hoy.
          </p>
          {error && <p className="error" role="alert">{error}</p>}
          <AccionesModal>
            <button type="button" className="btn" onClick={() => setRevisar(null)} disabled={enviando}>Corregir</button>
            <button type="button" className="btn peligro-lleno" onClick={cerrar} disabled={enviando}>{enviando ? 'Cerrando…' : 'Sí, cerrar caja'}</button>
          </AccionesModal>
        </div>
      )}
    </MarcoModal>
  );
}

/**
 * Guarda una salida o entrada de efectivo desde la ventana y arma el mensaje.
 * Aparte del componente para poder probarlo sin pantalla.
 */
export async function guardarMovimientoCaja(
  registrar: typeof registrarMovimiento,
  d: { caja: IdCaja; fecha: string; perfil: PerfilUsuario; tipo: 'retiro' | 'ingreso'; monto: string; motivo: string; deposito: boolean }
): Promise<{ error: string } | { mensaje: string }> {
  const m = leerMonto(d.monto) ?? -1;
  const err = await registrar(db, d.caja, d.fecha, { tipo: d.tipo, monto: d.monto.trim() ? m : 0, motivo: d.motivo }, d.perfil);
  if (err) return { error: err };
  if (d.deposito) return { mensaje: `Depósito de ${$(m)} registrado en ${nombreCaja(d.caja)}.` };
  return { mensaje: `${d.tipo === 'retiro' ? 'Salida' : 'Entrada'} de ${$(m)} registrada en ${nombreCaja(d.caja)}.` };
}

export function Movimiento({ caja, fecha, perfil, onListo, onCerrar, solo: soloProp, soloRetiro = false, montoInicial = '', motivoInicial = '', obligatorio, aviso }: {
  caja: IdCaja; fecha: string; perfil: PerfilUsuario; onListo: (m: string) => void; onCerrar: () => void;
  /** Botones de la caja: 'retiro' = solo salidas; 'ingreso' = depósito (solo entradas). */
  solo?: 'retiro' | 'ingreso';
  /** Igual que solo="retiro" (se deja para el aviso obligatorio de retiro). */
  soloRetiro?: boolean;
  montoInicial?: string;
  motivoInicial?: string;
  /** Aviso de mucho efectivo: no se puede cerrar sin registrar el retiro. */
  obligatorio?: boolean;
  aviso?: string;
}) {
  const solo = soloProp ?? (soloRetiro ? 'retiro' : undefined);
  const [tipoElegido, setTipo] = useState<'retiro' | 'ingreso'>('retiro');
  const tipo = solo ?? tipoElegido;
  const [monto, setMonto] = useState(montoInicial);
  const [motivo, setMotivo] = useState(motivoInicial);
  const { enviando, error, enviar } = useEnvio();
  function guardar(e: FormEvent) {
    e.preventDefault();
    void enviar(async () => {
      const r = await guardarMovimientoCaja(registrarMovimiento, { caja, fecha, perfil, tipo, monto, motivo, deposito: solo === 'ingreso' });
      if ('error' in r) return r.error;
      onListo(r.mensaje);
      return null;
    });
  }
  return (
    <MarcoModal titulo={obligatorio ? 'Retira efectivo de la caja' : solo === 'retiro' ? `Retiro de efectivo · ${nombreCaja(caja)}` : solo === 'ingreso' ? `Depósito de efectivo · ${nombreCaja(caja)}` : `Efectivo · ${nombreCaja(caja)}`} onCerrar={onCerrar} enviando={enviando} onEnviar={guardar} sinCerrar={obligatorio}>
      {aviso && <p className="aviso-sin-stock">{aviso}</p>}
      {!solo && (
        <label className="campo">
          <span>Movimiento</span>
          <select value={tipo} onChange={e => setTipo(e.target.value as 'retiro' | 'ingreso')}>
            <option value="retiro">Salida de efectivo (retiro, pago, depósito al banco)</option>
            <option value="ingreso">Entrada de efectivo (depósito, más cambio)</option>
          </select>
        </label>
      )}
      <label className="campo"><span>Monto</span><input inputMode="decimal" value={monto} onChange={e => setMonto(e.target.value)} placeholder="0.00" autoFocus /></label>
      <label className="campo"><span>Motivo</span><input value={motivo} onChange={e => setMotivo(e.target.value)} placeholder={solo === 'retiro' ? 'Ej. Garrafón de agua (se lo di a Juan)' : solo === 'ingreso' ? 'Ej. Más cambio / dinero que dejó Juan para guardar' : 'Ej. Pago a proveedor de bolsas'} /></label>
      <p className="muted small">Queda registrado a nombre de {perfil.nombre} y entra en el corte de esta caja.</p>
      {error && <p className="error" role="alert">{error}</p>}
      <AccionesModal>
        <button type="submit" className="btn primario" disabled={enviando}>{enviando ? 'Guardando…' : 'Registrar'}</button>
      </AccionesModal>
    </MarcoModal>
  );
}

function ImprimirCorte({ datos, fecha, turnos, onCerrar }: { datos: Impresion; fecha: string; turnos: TurnoCaja[]; onCerrar: () => void }) {
  const [ancho, setAncho] = useState<AnchoTicket>(anchoGuardado);
  // El turno más reciente (por si se acaba de cerrar y la suscripción ya lo trajo).
  const turno = datos.turno ? turnos.find(t => t.id === datos.turno!.id && t.cierre) ?? datos.turno : undefined;
  const ticket = (
    <TicketCorte
      titulo={datos.titulo}
      fecha={fecha}
      resumen={datos.resumen}
      cierre={turno?.cierre}
      movimientos={turno ? turno.movimientos : turnos.flatMap(t => t.movimientos)}
      abiertaPor={turno?.abiertaPor.nombre}
      cierres={datos.general?.map(g => ({ nombre: g.nombre, cierre: turnos.find(t => t.id === g.turno?.id)?.cierre ?? null }))}
      ancho={ancho}
    />
  );
  return (
    <MarcoModal titulo="Imprimir corte" onCerrar={onCerrar}>
      <div className="ticket-vista">{ticket}</div>
      <AccionesModal>
        <button className="btn primario" onClick={async () => { await imprimirTicket(); setAncho(anchoGuardado()); }} autoFocus>Imprimir</button>
      </AccionesModal>
      {createPortal(<div className="ticket-impresion" aria-hidden="true">{ticket}</div>, document.body)}
    </MarcoModal>
  );
}

function AnularMovimiento({ caja, fecha, mov, perfil, onCerrar, onListo }: { caja: IdCaja; fecha: string; mov: MovimientoEfectivo; perfil: PerfilUsuario; onCerrar: () => void; onListo: (m: string) => void }) {
  const [motivo, setMotivo] = useState('');
  const { enviando, error, enviar } = useEnvio();
  function guardar(e: FormEvent) {
    e.preventDefault();
    void enviar(async () => {
      const err = await anularMovimiento(db, caja, fecha, mov.id, motivo, perfil);
      if (err) return err;
      onListo(`${mov.tipo === 'retiro' ? 'Salida' : 'Entrada'} de ${$(mov.monto)} anulada: ya no cuenta en el corte.`);
      return null;
    });
  }
  return (
    <MarcoModal titulo="Anular movimiento de efectivo" onCerrar={onCerrar} enviando={enviando} onEnviar={guardar}>
      <p><strong>{mov.tipo === 'retiro' ? 'Salida' : 'Entrada'} de {$(mov.monto)}</strong> · {mov.motivo} <span className="muted small">({mov.por.nombre})</span></p>
      <p className="muted small">Úsalo si se capturó por error. Queda en el historial como anulado y deja de contar en el efectivo esperado.</p>
      <label className="campo"><span>¿Por qué se anula?</span><input value={motivo} onChange={e => setMotivo(e.target.value)} placeholder="Ej. Se capturó $500 en vez de $50" autoFocus /></label>
      {error && <p className="error" role="alert">{error}</p>}
      <AccionesModal>
        <button type="button" className="btn" onClick={onCerrar} disabled={enviando}>Cancelar</button>
        <button type="submit" className="btn peligro" disabled={enviando}>{enviando ? 'Anulando…' : 'Anular'}</button>
      </AccionesModal>
    </MarcoModal>
  );
}
