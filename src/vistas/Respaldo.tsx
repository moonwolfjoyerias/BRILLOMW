// Configuración → Respaldo (solo Admin): baja a la computadora una copia de
// los datos de Firebase cifrada con contraseña, y revisa un respaldo ya
// bajado (solo lo lee; nunca regresa nada a Firebase).
import { useRef, useState, type FormEvent } from 'react';
import { db } from '../firebase';
import { PILOTO } from '../piloto';
import { equipoActual } from '../plataforma';
import type { PerfilUsuario } from '../sesion/perfil';
import { armarRespaldo, registrarRespaldo, type Avance } from '../respaldo/armar';
import { abrir, empaquetar, ErrorRespaldo, MIN_CONTRASENA, nombreArchivo, resumir, validarContrasena, type ResumenRespaldo } from '../respaldo/formato';
import { COLECCIONES_DATOS, COLECCIONES_FOTOS } from '../respaldo/colecciones';
import { descargarArchivo } from '../respaldo/guardar';
import { VERSION_BRILLO } from '../respaldo/version';

const num = (n: number) => n.toLocaleString('es-MX');
const fechaLarga = (iso: string) => new Date(iso).toLocaleString('es-MX', { dateStyle: 'long', timeStyle: 'short' });
const AVISO_CONTRASENA = 'Si olvidas esta contraseña, el respaldo no se puede abrir. Nadie puede recuperarla: ni BRILLO ni Firebase la guardan.';

export function Respaldo({ perfil }: { perfil: PerfilUsuario }) {
  return (
    <div className="respaldo">
      <Descargar perfil={perfil} />
      <Revisar />
    </div>
  );
}

function textoAvance(a: Avance): string {
  const de = a.deTotal != null ? ` de ${num(a.deTotal)}` : '';
  return `Leyendo ${a.etiqueta}… ${num(a.leidos)}${de}`;
}

function Descargar({ perfil }: { perfil: PerfilUsuario }) {
  const [fotos, setFotos] = useState(false);
  const [c1, setC1] = useState('');
  const [c2, setC2] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [avance, setAvance] = useState<Avance | null>(null);
  const [paso, setPaso] = useState<'listo' | 'leyendo' | 'cifrando'>('listo');
  const [hecho, setHecho] = useState<{ nombre: string; total: number; errores: Record<string, string> } | null>(null);
  const cancelar = useRef<AbortController | null>(null);
  const trabajando = paso !== 'listo';

  async function descargar(e: FormEvent) {
    e.preventDefault();
    setHecho(null);
    const err = validarContrasena(c1, c2);
    if (err) return setError(err);
    setError(null);
    const control = new AbortController();
    cancelar.current = control;
    try {
      setPaso('leyendo');
      const r = await armarRespaldo(db, {
        incluirFotos: fotos,
        perfil,
        versionBrillo: VERSION_BRILLO,
        proyecto: db.app.options.projectId ?? '',
        alAvanzar: setAvance,
        señal: control.signal
      });
      // Se anota en Actividad desde ya (sin esperar): el archivo no depende de esto.
      registrarRespaldo(db, perfil, equipoActual(), r).catch(e3 => console.warn('No se pudo anotar el respaldo en Actividad', e3));
      setPaso('cifrando');
      const bytes = await empaquetar(r, c1);
      const nombre = nombreArchivo(new Date(r.meta.fecha));
      descargarArchivo(bytes, nombre);
      setC1('');
      setC2('');
      setHecho({ nombre, total: Object.values(r.meta.conteos).reduce((t, n) => t + n, 0), errores: r.meta.errores });
      setPaso('listo');
      setAvance(null);
    } catch (e2) {
      setError((e2 as Error)?.name === 'AbortError' ? 'Se canceló el respaldo. No se bajó ningún archivo.' : 'No se pudo armar el respaldo. Revisa tu conexión e inténtalo de nuevo.');
    } finally {
      setPaso('listo');
      setAvance(null);
      cancelar.current = null;
    }
  }

  if (PILOTO) {
    return (
      <div className="config-grupo">
        <h2>Descargar respaldo</h2>
        <p className="muted">En BRILLO PILOTO no se bajan respaldos. Hazlo desde BRILLO normal.</p>
      </div>
    );
  }

  const pct = avance ? Math.round(((avance.indice - 1 + (avance.deTotal ? Math.min(1, avance.leidos / avance.deTotal) : 0)) / avance.total) * 100) : 0;

  return (
    <form className="config-grupo respaldo-descargar" onSubmit={descargar} noValidate>
      <h2>Descargar respaldo</h2>
      <p className="muted small">
        Baja a esta computadora una copia de los datos de BRILLO y de la página ({num(COLECCIONES_DATOS.length)} colecciones: productos, personas, ventas,
        compras, apartados, pedidos, nómina, configuración, Actividad y más). El archivo va cifrado con la contraseña que pongas aquí. No cambia nada en Firebase.
      </p>
      <label className="interruptor">
        <input type="checkbox" checked={fotos} disabled={trabajando} onChange={e => setFotos(e.target.checked)} />
        <span>Incluir fotos (más pesado) <span className="muted small">— {COLECCIONES_FOTOS.length} colecciones de fotos de productos, del sitio y de perfil</span></span>
      </label>
      <div className="config-campos">
        <label className="campo"><span>Contraseña del respaldo</span>
          <input type="password" autoComplete="new-password" value={c1} disabled={trabajando} minLength={MIN_CONTRASENA} onChange={e => setC1(e.target.value)} />
        </label>
        <label className="campo"><span>Escríbela otra vez</span>
          <input type="password" autoComplete="new-password" value={c2} disabled={trabajando} onChange={e => setC2(e.target.value)} />
        </label>
      </div>
      <p className="muted small">Mínimo {MIN_CONTRASENA} caracteres.</p>
      <p className="respaldo-aviso" role="note">{AVISO_CONTRASENA}</p>

      {trabajando && (
        <div className="respaldo-avance" role="status" aria-live="polite">
          <div className="respaldo-barra" aria-hidden="true"><span style={{ width: `${paso === 'cifrando' ? 100 : pct}%` }} /></div>
          <p>
            {paso === 'cifrando' ? 'Comprimiendo y cifrando…' : avance ? textoAvance(avance) : 'Empezando…'}
            {paso === 'leyendo' && avance && <span className="muted small"> · colección {avance.indice} de {avance.total}</span>}
          </p>
        </div>
      )}
      {error && <p className="error" role="alert">{error}</p>}
      {hecho && (
        <div className="aviso-ok" role="status">
          <p>Listo: se bajó <strong>{hecho.nombre}</strong> con {num(hecho.total)} documentos. Guárdalo en un lugar seguro (otra memoria o la nube).</p>
          {Object.keys(hecho.errores).length > 0 && (
            <p className="error">No se pudieron leer: {Object.entries(hecho.errores).map(([c, m]) => `${c} (${m})`).join(', ')}.</p>
          )}
        </div>
      )}
      <div className="acciones izquierda">
        <button type="submit" className="btn primario" disabled={trabajando}>{trabajando ? 'Armando respaldo…' : 'Descargar respaldo'}</button>
        {paso === 'leyendo' && <button type="button" className="btn" onClick={() => cancelar.current?.abort()}>Cancelar</button>}
      </div>
    </form>
  );
}

function Revisar() {
  const [archivo, setArchivo] = useState<File | null>(null);
  const [contrasena, setContrasena] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [abriendo, setAbriendo] = useState(false);
  const [resumen, setResumen] = useState<ResumenRespaldo | null>(null);

  async function revisar(e: FormEvent) {
    e.preventDefault();
    if (!archivo) return setError('Elige el archivo del respaldo.');
    if (!contrasena) return setError('Escribe la contraseña del respaldo.');
    setError(null);
    setResumen(null);
    setAbriendo(true);
    try {
      const r = await abrir(new Uint8Array(await archivo.arrayBuffer()), contrasena);
      setResumen(resumir(r));
      setContrasena('');
    } catch (e2) {
      setError(e2 instanceof ErrorRespaldo ? e2.message : 'No se pudo abrir el archivo.');
    } finally {
      setAbriendo(false);
    }
  }

  return (
    <form className="config-grupo respaldo-revisar" onSubmit={revisar} noValidate>
      <h2>Revisar un respaldo</h2>
      <p className="muted small">Abre un archivo .mwrespaldo para ver qué trae. Solo lo lee: no regresa nada a Firebase.</p>
      <div className="config-campos">
        <label className="campo"><span>Archivo</span>
          <input type="file" accept=".mwrespaldo" onChange={e => { setArchivo(e.target.files?.[0] ?? null); setResumen(null); }} />
        </label>
        <label className="campo"><span>Contraseña del respaldo</span>
          <input type="password" autoComplete="off" value={contrasena} onChange={e => setContrasena(e.target.value)} />
        </label>
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="acciones izquierda">
        <button type="submit" className="btn" disabled={abriendo}>{abriendo ? 'Abriendo…' : 'Revisar un respaldo'}</button>
      </div>
      {resumen && <ResumenVista r={resumen} />}
    </form>
  );
}

function ResumenVista({ r }: { r: ResumenRespaldo }) {
  const errores = Object.entries(r.errores);
  return (
    <div className="respaldo-resumen">
      <dl className="respaldo-datos">
        <div><dt>Fecha</dt><dd>{fechaLarga(r.fecha)}</dd></div>
        <div><dt>Lo hizo</dt><dd>{r.hechoPor.nombre} ({r.hechoPor.usuario})</dd></div>
        <div><dt>Versión de BRILLO</dt><dd>{r.versionBrillo}</dd></div>
        <div><dt>Fotos</dt><dd>{r.incluyeFotos ? 'Incluidas' : 'No incluidas'}</dd></div>
        <div><dt>Total</dt><dd>{num(r.totalDocumentos)} documentos en {num(r.colecciones.length)} colecciones</dd></div>
      </dl>
      <p className={r.cuadra ? 'aviso-ok' : 'error'}>{r.cuadra ? '✓ Los conteos cuadran con lo que trae el archivo.' : 'Los conteos no cuadran: el archivo podría estar incompleto.'}</p>
      {errores.length > 0 && <p className="error">Al hacerlo no se pudieron leer: {errores.map(([c, m]) => `${c} (${m})`).join(', ')}.</p>}
      <div className="tabla-scroll">
        <table className="tabla">
          <thead><tr><th>Colección</th><th className="num">Documentos</th></tr></thead>
          <tbody>
            {r.colecciones.map(c => <tr key={c.nombre}><td>{c.nombre}</td><td className="num">{num(c.documentos)}</td></tr>)}
          </tbody>
        </table>
      </div>
    </div>
  );
}
