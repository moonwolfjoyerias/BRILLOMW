// Cuenta compartida de Staff (ver sesion/actor.ts):
// - ModalQuienHace: "¿Quién hace esto?" antes de guardar. Usuario y
//   contraseña de una cuenta de Staff activa; sirve solo para esa acción.
// - PantallaPersonal: "Mi cuenta" y "Mis actividades" piden identificarse
//   para VERSE y se ocultan al salir o tras 2 minutos sin uso.
// Con Admin o Encargado nada de esto aparece.
import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { fijarPedirIdentidad, fijarSesionCompartida, nuevoGesto } from '../datos/identidad';
import { actorDe, esCuentaCompartida, type Actor } from '../sesion/actor';
import type { PerfilUsuario } from '../sesion/perfil';
import { verificarCuentaStaff, type ResultadoVerificar } from '../sesion/verificarStaff';

type Verificar = (usuario: string, contrasena: string) => Promise<ResultadoVerificar>;

/** Formulario de identificación (el mismo en el modal y en las pantallas personales). */
export function FormIdentificar({ titulo, texto, pie = 'Se registra a tu nombre. Tu contraseña no se guarda.', onListo, onCancelar, verificar = verificarCuentaStaff }: {
  titulo: string;
  texto: string;
  pie?: string;
  onListo: (a: Actor) => void;
  onCancelar?: () => void;
  verificar?: Verificar;
}) {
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
    setRevisando(false);
    if (r.ok) onListo(r.actor);
    else { setError(r.error); refUsuario.current?.select(); }
  }

  return (
    <form className="quien-hace" onSubmit={enviar} onKeyDown={e => { if (e.key === 'Escape' && onCancelar) { e.preventDefault(); onCancelar(); } }}>
      <h2 className="quien-titulo">{titulo}</h2>
      <p className="quien-texto">{texto}</p>
      <label className="campo">
        <span>Usuario</span>
        <input ref={refUsuario} value={usuario} onChange={e => setUsuario(e.target.value)} autoComplete="off" autoCapitalize="none" spellCheck={false} disabled={revisando} />
      </label>
      <label className="campo">
        <span>Contraseña</span>
        <input type="password" value={contrasena} onChange={e => setContrasena(e.target.value)} autoComplete="off" disabled={revisando} />
      </label>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="quien-acciones">
        {onCancelar && <button type="button" className="btn" onClick={onCancelar} disabled={revisando}>Cancelar</button>}
        <button type="submit" className="btn primario" disabled={revisando || !usuario.trim() || !contrasena}>{revisando ? 'Comprobando…' : 'Confirmar'}</button>
      </div>
      <p className="quien-pie">{pie}</p>
    </form>
  );
}

/**
 * Registra la cuenta compartida y el modal "¿Quién hace esto?". Va una vez
 * en Principal; con Admin o Encargado no hace nada.
 */
export function QuienHace({ perfil, verificar }: { perfil: PerfilUsuario; verificar?: Verificar }) {
  const [pidiendo, setPidiendo] = useState<{ resolver: (a: Actor | null) => void } | null>(null);
  const pendiente = useRef<((a: Actor | null) => void) | null>(null);
  const compartida = esCuentaCompartida(perfil);
  useEffect(() => {
    if (!compartida) return;
    fijarSesionCompartida({ uid: perfil.uid, usuario: perfil.usuario, nombre: perfil.nombre, ...(perfil.cuentaId ? { cuentaId: perfil.cuentaId } : {}) });
    fijarPedirIdentidad(() => new Promise<Actor | null>(resolver => {
      // Si ya había una pregunta abierta, la nueva la reemplaza: la anterior se cancela (nunca se queda colgada).
      pendiente.current?.(null);
      pendiente.current = resolver;
      setPidiendo({ resolver });
    }));
    // Cada toque o tecla fuera del modal empieza otra acción (la identificación no se reutiliza).
    const gesto = (e: Event) => { if (!(e.target instanceof Element && e.target.closest('.quien-modal'))) nuevoGesto(); };
    window.addEventListener('pointerdown', gesto, true);
    window.addEventListener('keydown', gesto, true);
    return () => {
      fijarSesionCompartida(null); fijarPedirIdentidad(null);
      pendiente.current?.(null); // al salir, lo que esperaba se cancela
      pendiente.current = null;
      window.removeEventListener('pointerdown', gesto, true);
      window.removeEventListener('keydown', gesto, true);
    };
  }, [compartida, perfil.uid, perfil.usuario, perfil.nombre, perfil.cuentaId]);
  if (!compartida || !pidiendo) return null;
  const terminar = (a: Actor | null) => { pidiendo.resolver(a); if (pendiente.current === pidiendo.resolver) pendiente.current = null; setPidiendo(null); };
  return (
    <div className="modal-fondo quien-fondo">
      <div className="modal quien-modal" role="dialog" aria-modal="true" aria-label="¿Quién hace esto?">
        <FormIdentificar
          titulo="¿Quién hace esto?"
          texto="Escribe tu usuario y contraseña de Staff para guardar este cambio a tu nombre."
          onListo={terminar}
          onCancelar={() => terminar(null)}
          verificar={verificar}
        />
      </div>
    </div>
  );
}

const DOS_MINUTOS = 120_000;

/**
 * Pantalla personal (Mi cuenta, recibo de nómina, Mis actividades). Con la
 * cuenta compartida pide identificarse para verla y muestra los datos de esa
 * persona; se oculta al salir o tras 2 minutos sin uso. Admin y Encargado la
 * ven como siempre.
 */
export function PantallaPersonal({ perfil, titulo, children, verificar, espera = DOS_MINUTOS }: {
  perfil: PerfilUsuario;
  titulo: string;
  children: (perfilPersona: PerfilUsuario) => ReactNode;
  verificar?: Verificar;
  espera?: number;
}) {
  const [persona, setPersona] = useState<Actor | null>(null);
  const reloj = useRef<ReturnType<typeof setTimeout> | null>(null);
  const compartida = esCuentaCompartida(perfil);
  const perfilPersona = useMemo(() => (persona ? actorDe(perfil, persona) : null), [perfil, persona]);
  useEffect(() => {
    if (!persona) return;
    const reiniciar = () => { if (reloj.current) clearTimeout(reloj.current); reloj.current = setTimeout(() => setPersona(null), espera); };
    reiniciar();
    const eventos = ['pointerdown', 'keydown', 'wheel', 'touchstart'] as const;
    eventos.forEach(ev => window.addEventListener(ev, reiniciar, { passive: true }));
    return () => { if (reloj.current) clearTimeout(reloj.current); eventos.forEach(ev => window.removeEventListener(ev, reiniciar)); };
  }, [persona, espera]);
  if (!compartida) return <>{children(perfil)}</>;
  if (!persona) {
    return (
      <section className="pantalla-personal">
        <FormIdentificar titulo={titulo} texto="Es información personal: escribe tu usuario y contraseña de Staff para verla. Se oculta sola tras 2 minutos sin uso." pie="Tu contraseña no se guarda." onListo={setPersona} verificar={verificar} />
      </section>
    );
  }
  return (
    <>
      <div className="aviso-personal" role="status">
        <span>Viendo la información de <strong>{persona.nombre}</strong>.</span>
        <button className="btn mini" onClick={() => setPersona(null)}>Ocultar</button>
      </div>
      {children(perfilPersona!)}
    </>
  );
}
