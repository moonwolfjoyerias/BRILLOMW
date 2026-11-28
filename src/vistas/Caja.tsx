import { useState, type FormEvent } from 'react';
import type { PerfilUsuario } from '../sesion/perfil';
import { ETIQUETA_ROL } from '../sesion/perfil';
import { leerMonto, type IdCaja, type TurnoCaja } from '../caja/turno';
import { abrirCaja } from '../caja/turnos';
import { hayConteo, limpiarConteo, textoConteo, totalConteo, type Conteo } from '../caja/denominaciones';
import { Denominaciones } from './Denominaciones';
import { db } from '../firebase';

const MXN = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' });
const hora = (iso: string) =>
  new Date(iso).toLocaleTimeString('es-MX', { hour: 'numeric', minute: '2-digit' });

/** Tarjeta de una caja del día: sus datos si ya se abrió, o el formulario para abrirla. */
export function TarjetaCaja({
  caja,
  nombre,
  turno,
  hoy,
  perfil
}: {
  caja: IdCaja;
  nombre: string;
  turno: TurnoCaja | undefined;
  hoy: string;
  perfil: PerfilUsuario;
}) {
  const [fondo, setFondo] = useState('');
  const [conteo, setConteo] = useState<Conteo>({});
  const [confirmando, setConfirmando] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);

  if (turno) {
    return (
      <article className="tarjeta-caja abierta">
        <header>
          <h2>{nombre}</h2>
          <span className={turno.estado === 'abierta' ? 'chip ok' : 'chip'}>
            {turno.estado === 'abierta' ? 'Abierta' : 'Cerrada'}
          </span>
        </header>
        <dl className="datos">
          <dt>Abrió</dt>
          <dd>
            {turno.abiertaPor.nombre}
            {turno.abiertaPor.rol && (
              <span className="muted"> · {ETIQUETA_ROL[turno.abiertaPor.rol as PerfilUsuario['rol']] ?? turno.abiertaPor.rol}</span>
            )}
          </dd>
          <dt>Hora</dt>
          <dd>{turno.abiertaEn ? hora(turno.abiertaEn) : 'Confirmando…'}</dd>
          <dt>Fondo inicial</dt>
          <dd>{MXN.format(turno.fondoInicial)}{hayConteo(turno.denominacionesApertura) && <span className="muted small bloque">{textoConteo(turno.denominacionesApertura!)}</span>}</dd>
        </dl>
      </article>
    );
  }

  function revisar(e: FormEvent) {
    e.preventDefault();
    const monto = leerMonto(fondo);
    if (monto === null) {
      setError('Escribe el fondo como cantidad, por ejemplo 500 o 1,250.50.');
      return;
    }
    if (hayConteo(conteo) && totalConteo(conteo) !== monto) {
      setError(`Los billetes y monedas suman ${MXN.format(totalConteo(conteo))}, pero el fondo dice ${MXN.format(monto)}. Revisa el conteo.`);
      return;
    }
    setError(null);
    setConfirmando(monto);
  }

  async function confirmar() {
    if (confirmando === null) return;
    setEnviando(true);
    const err = await abrirCaja(db, caja, hoy, confirmando, perfil, limpiarConteo(conteo));
    setEnviando(false);
    if (err) {
      setError(err);
      setConfirmando(null);
    }
    // Si se abrió, el turno llega por la suscripción y la tarjeta cambia sola.
  }

  return (
    <article className="tarjeta-caja">
      <header>
        <h2>{nombre}</h2>
        <span className="chip agotado">Sin abrir</span>
      </header>
      {confirmando === null ? (
        <form onSubmit={revisar} noValidate>
          <label className="campo">
            <span>Fondo inicial en efectivo</span>
            <input
              inputMode="decimal"
              placeholder="0.00"
              value={fondo}
              onChange={e => setFondo(e.target.value)}
              aria-describedby={`ayuda-${caja}`}
            />
          </label>
          <p id={`ayuda-${caja}`} className="muted small ayuda">
            El efectivo con el que empieza la caja. Déjalo vacío si empieza en $0. Anota cuántos billetes y monedas hay de cada uno: el fondo se llena solo.
          </p>
          <Denominaciones conteo={conteo} onCambio={c => { setConteo(c); setFondo(hayConteo(c) ? String(totalConteo(c)) : ''); }} />
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
          <button className="btn primario ancho" type="submit">
            Abrir {nombre}
          </button>
        </form>
      ) : (
        <div className="confirmar">
          <p>
            ¿Abrir <strong>{nombre}</strong> con un fondo de <strong>{MXN.format(confirmando)}</strong>?
            Quedará registrado a nombre de <strong>{perfil.nombre}</strong>.
          </p>
          <div className="acciones">
            <button className="btn" onClick={() => setConfirmando(null)} disabled={enviando}>
              Corregir
            </button>
            <button className="btn primario" onClick={confirmar} disabled={enviando}>
              {enviando ? 'Abriendo…' : 'Sí, abrir caja'}
            </button>
          </div>
        </div>
      )}
    </article>
  );
}
