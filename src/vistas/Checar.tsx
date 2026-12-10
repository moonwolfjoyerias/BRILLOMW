// Checador: cada quien registra su llegada y salida en la tablet o el
// celular de la tienda, con SU usuario y contraseña de BRILLO y una selfie
// tomada en ese momento (sin opción de subir archivo). La sesión abierta no
// cambia. BRILLO propone el siguiente movimiento del día.
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { db } from '../firebase';
import type { PerfilUsuario } from '../sesion/perfil';
import { abrirCamaraFrontal, capturarFoto, cerrarCamara, leerUbicacion } from '../checador/camara';
import { aceptarPrivacidad, registrarChecada, ultimoDeHoy, useConfigChecador, yaAceptoPrivacidad } from '../checador/acciones';
import {
  NOMBRE_MOVIMIENTO, ORDEN_MOVIMIENTOS, minutosTienda, revisarMovimiento, siguienteMovimiento, textoHora,
  type TipoMovimiento, type Ubicacion
} from '../checador/modelo';
import { verificarChecador, type PersonaChecador, type ResultadoChecador } from '../checador/verificar';

type Paso =
  | { paso: 'identificar' }
  | { paso: 'privacidad'; persona: PersonaChecador; ultimo: TipoMovimiento | null }
  | { paso: 'camara'; persona: PersonaChecador; ultimo: TipoMovimiento | null }
  | { paso: 'listo'; persona: PersonaChecador; tipo: TipoMovimiento; hora: string; marcas: string[] };

const VOLVER_MS = 5000;
/** Si nadie toca la cámara en 60 s, vuelve al inicio (para no dejar la cámara abierta). */
const ESPERA_CAMARA_MS = 60_000;
const primerNombre = (n: string) => n.trim().split(/\s+/)[0] || n;

export function Checar({ perfil, verificar = verificarChecador }: { perfil: PerfilUsuario; verificar?: (u: string, c: string) => Promise<ResultadoChecador> }) {
  const [paso, setPaso] = useState<Paso>({ paso: 'identificar' });
  const inicio = () => setPaso({ paso: 'identificar' });

  useEffect(() => {
    if (paso.paso !== 'listo') return;
    const t = setTimeout(inicio, VOLVER_MS);
    return () => clearTimeout(t);
  }, [paso]);

  return (
    <section className="checador" aria-live="polite">
      {paso.paso === 'identificar' && (
        <Identificar
          verificar={verificar}
          onListo={async persona => {
            const [ultimo, acepto] = await Promise.all([ultimoDeHoy(db, persona.uid).catch(() => null), yaAceptoPrivacidad(db, persona.uid)]);
            setPaso(acepto ? { paso: 'camara', persona, ultimo } : { paso: 'privacidad', persona, ultimo });
          }}
        />
      )}
      {paso.paso === 'privacidad' && (
        <AvisoPrivacidad
          nombre={primerNombre(paso.persona.nombre)}
          onEntendido={async () => {
            await aceptarPrivacidad(db, paso.persona).catch(() => undefined);
            setPaso({ paso: 'camara', persona: paso.persona, ultimo: paso.ultimo });
          }}
          onCancelar={inicio}
        />
      )}
      {paso.paso === 'camara' && (
        <Camara
          perfil={perfil}
          persona={paso.persona}
          ultimo={paso.ultimo}
          onCancelar={inicio}
          onListo={(tipo, hora, marcas) => setPaso({ paso: 'listo', persona: paso.persona, tipo, hora, marcas })}
        />
      )}
      {paso.paso === 'listo' && (
        <div className="checador-tarjeta checador-listo" role="status">
          <span className="checador-palomita" aria-hidden="true">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
          </span>
          <h1>Listo, {primerNombre(paso.persona.nombre)}</h1>
          <p className="checador-grande">{NOMBRE_MOVIMIENTO[paso.tipo].toLowerCase()} {paso.hora}</p>
          {!!paso.marcas.length && <p className="muted">Quedó marcado: {paso.marcas.join(' · ')}</p>}
          <button className="btn checador-btn-sec" onClick={inicio}>Siguiente persona</button>
        </div>
      )}
    </section>
  );
}

function Identificar({ verificar, onListo }: { verificar: (u: string, c: string) => Promise<ResultadoChecador>; onListo: (p: PersonaChecador) => Promise<void> }) {
  const [usuario, setUsuario] = useState('');
  const [contrasena, setContrasena] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [revisando, setRevisando] = useState(false);
  const refUsuario = useRef<HTMLInputElement>(null);
  useEffect(() => { refUsuario.current?.focus(); }, []);

  async function enviar(e: FormEvent) {
    e.preventDefault();
    if (revisando) return;
    setRevisando(true);
    setError(null);
    const r = await verificar(usuario, contrasena);
    setContrasena(''); // la contraseña no se queda en ningún lado
    if (r.ok) {
      await onListo(r.persona);
      return;
    }
    setRevisando(false);
    setError(r.error);
    refUsuario.current?.select();
  }

  return (
    <form className="checador-tarjeta" onSubmit={enviar}>
      <p className="checador-eyebrow">Checador</p>
      <h1>Registra tu llegada o tu salida</h1>
      <p className="muted">Escribe tu usuario y contraseña de BRILLO. Después te tomaremos una foto.</p>
      <label className="campo">
        <span>Usuario</span>
        <input ref={refUsuario} value={usuario} onChange={e => setUsuario(e.target.value)} autoComplete="off" autoCapitalize="none" spellCheck={false} disabled={revisando} />
      </label>
      <label className="campo">
        <span>Contraseña</span>
        <input type="password" value={contrasena} onChange={e => setContrasena(e.target.value)} autoComplete="off" disabled={revisando} />
      </label>
      {error && <p className="error" role="alert">{error}</p>}
      <button type="submit" className="btn primario checador-btn" disabled={revisando || !usuario.trim() || !contrasena}>{revisando ? 'Comprobando…' : 'Continuar'}</button>
      <p className="checador-pie">Tu contraseña no se guarda. La sesión abierta en este equipo no cambia.</p>
    </form>
  );
}

function AvisoPrivacidad({ nombre, onEntendido, onCancelar }: { nombre: string; onEntendido: () => Promise<void>; onCancelar: () => void }) {
  const [guardando, setGuardando] = useState(false);
  return (
    <div className="checador-tarjeta">
      <p className="checador-eyebrow">Antes de tu primera checada</p>
      <h1>Hola, {nombre}</h1>
      <p>Para el control de asistencia, cada vez que checas se guardan <strong>tu foto, la hora y la ubicación</strong> del equipo.</p>
      <ul className="checador-lista">
        <li>Solo Administración y Encargado pueden ver tus checadas.</li>
        <li>La foto se borra después de 7 días; la hora y la ubicación se conservan.</li>
        <li>No se usa para nada más que la asistencia.</li>
      </ul>
      <button className="btn primario checador-btn" disabled={guardando} onClick={async () => { setGuardando(true); await onEntendido(); }}>{guardando ? 'Guardando…' : 'Entendido'}</button>
      <button className="btn checador-btn-sec" onClick={onCancelar} disabled={guardando}>Cancelar</button>
    </div>
  );
}

function Camara({ perfil, persona, ultimo, onCancelar, onListo }: {
  perfil: PerfilUsuario;
  persona: PersonaChecador;
  ultimo: TipoMovimiento | null;
  onCancelar: () => void;
  onListo: (tipo: TipoMovimiento, hora: string, marcas: string[]) => void;
}) {
  const config = useConfigChecador(db);
  const video = useRef<HTMLVideoElement>(null);
  const [errorCamara, setErrorCamara] = useState<string | null>(null);
  const [lista, setLista] = useState(false);
  const [ubicacion, setUbicacion] = useState<Ubicacion | null | undefined>(undefined);
  const ubicacionPromesa = useRef<Promise<Ubicacion | null> | null>(null);
  const propuesto = siguienteMovimiento(ultimo);
  const [tipo, setTipo] = useState<TipoMovimiento | null>(propuesto);
  const [otros, setOtros] = useState(propuesto === null);
  const [confirmar, setConfirmar] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let flujo: MediaStream | null = null;
    let vivo = true;
    abrirCamaraFrontal()
      .then(s => {
        if (!vivo) return cerrarCamara(s);
        flujo = s;
        if (video.current) {
          video.current.srcObject = s;
          void video.current.play().catch(() => undefined);
        }
      })
      .catch((e: Error) => vivo && setErrorCamara(e.message));
    ubicacionPromesa.current = leerUbicacion().then(u => { if (vivo) setUbicacion(u); return u; });
    const reloj = setTimeout(onCancelar, ESPERA_CAMARA_MS);
    return () => { vivo = false; clearTimeout(reloj); cerrarCamara(flujo); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function checar(confirmado = false) {
    if (!tipo || guardando) return;
    const rev = revisarMovimiento(ultimo, tipo);
    if (!rev.ok) return setError(rev.error);
    if (rev.fueraDeOrden && !confirmado) return setConfirmar(rev.aviso);
    setConfirmar(null);
    setError(null);
    setGuardando(true);
    try {
      const foto = await capturarFoto(video.current!);
      const u = await (ubicacionPromesa.current ?? Promise.resolve(null));
      const cfg = config ?? { tienda: null, radioMetros: 150, toleranciaMin: 10, avisoMin: 10 };
      const r = await registrarChecada(db, { persona, tipo, foto, ubicacion: u, fueraDeOrden: rev.fueraDeOrden, config: cfg, sesion: perfil });
      const marcas = [rev.fueraDeOrden ? 'fuera de orden' : '', !u ? 'sin ubicación' : ''].filter(Boolean);
      onListo(tipo, textoHora(minutosTienda(new Date(r.horaMs ?? Date.now()))), marcas);
    } catch (e) {
      setGuardando(false);
      setError((e as Error)?.message || 'No se pudo checar. Revisa tu conexión e inténtalo de nuevo.');
    }
  }

  return (
    <div className="checador-tarjeta checador-camara">
      <div className="checador-encabezado">
        <div>
          <p className="checador-eyebrow">Checando como</p>
          <h1>{persona.nombre}</h1>
        </div>
        <button className="btn" onClick={onCancelar} disabled={guardando}>No soy yo</button>
      </div>

      <div className="checador-visor">
        {errorCamara ? <p className="error checador-sin-camara" role="alert">{errorCamara}</p> : (
          <video ref={video} className="checador-video" playsInline muted autoPlay onLoadedData={() => setLista(true)} aria-label="Cámara frontal" />
        )}
        <span className="checador-ubicacion">
          {ubicacion === undefined ? 'Buscando ubicación…' : ubicacion ? `Ubicación lista (±${ubicacion.precision} m)` : 'Sin ubicación: se puede checar, pero queda marcado'}
        </span>
      </div>

      {ultimo && <p className="muted checador-ultimo">Lo último de hoy: {NOMBRE_MOVIMIENTO[ultimo].toLowerCase()}.</p>}
      {propuesto === null && <p className="aviso-ok">Ya checaste tu salida de hoy.</p>}

      {confirmar ? (
        <div className="checador-confirmar" role="alertdialog" aria-label="Movimiento fuera de orden">
          <p>{confirmar}</p>
          <div className="checador-fila">
            <button className="btn checador-btn-sec" onClick={() => setConfirmar(null)}>Cambiar</button>
            <button className="btn primario checador-btn" onClick={() => checar(true)}>Sí, checar así</button>
          </div>
        </div>
      ) : (
        <>
          {tipo && (
            <button className="btn primario checador-btn checador-principal" disabled={guardando || !!errorCamara || !lista} onClick={() => checar()}>
              {guardando ? 'Guardando…' : `Checar ${NOMBRE_MOVIMIENTO[tipo].toLowerCase()}`}
            </button>
          )}
          {otros ? (
            <div className="checador-otros" role="group" aria-label="Elegir movimiento">
              {ORDEN_MOVIMIENTOS.map(t => (
                <button key={t} className={t === tipo ? 'seg activo' : 'seg'} aria-pressed={t === tipo} onClick={() => { setTipo(t); setError(null); }} disabled={guardando}>{NOMBRE_MOVIMIENTO[t]}</button>
              ))}
            </div>
          ) : (
            <button className="btn checador-btn-sec" onClick={() => setOtros(true)} disabled={guardando}>Es otro movimiento</button>
          )}
        </>
      )}
      {error && <p className="error" role="alert">{error}</p>}
    </div>
  );
}
