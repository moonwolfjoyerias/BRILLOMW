// Inventario → "Correcciones perdidas" (solo Administración, junto a
// "Igualar a lo contado"). Lista las variantes que se corrigieron al escanear
// antes del último corte y que Igualar bajó. Nunca cambia nada sola: cada
// renglón tiene sus botones, con confirmación. Ver stock/correccionesPerdidas.ts.
import { useCallback, useEffect, useState } from 'react';
import { db } from '../firebase';
import type { PerfilUsuario } from '../sesion/perfil';
import { equipoActual } from '../plataforma';
import { useCatalogo } from '../pagina/useCatalogo';
import { usePlano } from '../ubicaciones/acciones';
import { buscarEspacio, totalUbicado } from '../ubicaciones/modelo';
import { descargarXlsx } from '../exportar/xlsx';
import { textoCorte } from '../stock/igualar';
import { fechaLocal } from '../caja/turno';
import { hojaCorrecciones, idRevisada, problemaSumar, type CorreccionPerdida, type HoyDeCorreccion } from '../stock/correccionesPerdidas';
import { leerCorreccionesPerdidas, marcarRevisada, sumarRecuperado, type DatosCorrecciones } from '../stock/correccionesPerdidasAcciones';

const fecha = (iso: string) => (iso ? new Date(iso).toLocaleString('es-MX', { timeZone: 'America/Mexico_City', dateStyle: 'medium', timeStyle: 'short' }) : '—');

export function CorreccionesPerdidas({ perfil }: { perfil: PerfilUsuario }) {
  const [datos, setDatos] = useState<DatosCorrecciones | null>(null);
  const [error, setError] = useState<string | null>(null);
  const catalogo = useCatalogo();
  const plano = usePlano(db);
  const cargar = useCallback(() => { setError(null); leerCorreccionesPerdidas(db).then(setDatos).catch(() => setError('No se pudo leer la lista. Revisa la conexión.')); }, []);
  useEffect(() => { cargar(); }, [cargar]);
  if (perfil.rol !== 'admin') return null;

  const productos = catalogo.estado === 'listo' ? catalogo.productos : [];
  const hoy = (f: CorreccionPerdida): HoyDeCorreccion => {
    const p = productos.find(x => x.id === f.productoId);
    const v = p?.variantes.find(x => x.id === f.varianteId);
    const u = datos?.ubicaciones.get(idRevisada(f.productoId, f.varianteId));
    const espacios = Object.entries(u?.lugares ?? {}).filter(([, n]) => Number(n) > 0).map(([id, n]) => {
      const e = plano && plano !== 'error' ? buscarEspacio(plano, id) : null;
      return `${e ? `${e.mueble.nombre} · ${e.espacio.nombre}` : id} (${n})`;
    });
    return { existencia: v ? v.stock : null, ubicadas: totalUbicado(u), espacios };
  };

  return (
    <section className="correcciones-perdidas">
      <h2>Correcciones que se perdieron al igualar</h2>
      <p className="muted small">
        Piezas a las que se les corrigió la existencia al escanear (Vitrinas o Revisión) antes del último corte, pero no quedaron ubicadas y "Igualar a lo contado" las bajó.
        Esta lista no cambia nada sola: decide en cada renglón.
      </p>
      {error && <p className="error">{error}</p>}
      {!datos && !error && <p className="muted">Buscando…</p>}
      {datos && !datos.corte && <p className="muted">Todavía no hay un corte aplicado de "Igualar a lo contado".</p>}
      {datos?.corte && (
        <>
          <div className="en-linea">
            <span className="small">Corte aplicado más reciente: <strong>{textoCorte(datos.corte.corteMs)}</strong> · {datos.filas.length} variante{datos.filas.length === 1 ? '' : 's'}</span>
            <button className="btn" disabled={!datos.filas.length} onClick={() => descargarXlsx(hojaCorrecciones(datos.filas, hoy, f => datos.revisadas.get(idRevisada(f.productoId, f.varianteId)), fecha), `Correcciones perdidas ${fechaLocal()}.xlsx`)}>Descargar Excel</button>
          </div>
          {!datos.filas.length ? <p className="muted vacio">No se perdió ninguna corrección en ese corte.</p> : (
            <ul className="lista-correcciones">
              {datos.filas.map(f => (
                <RenglonCorreccion key={`${idRevisada(f.productoId, f.varianteId)}|${f.recuperado}`} f={f} hoy={hoy(f)} revisada={datos.revisadas.get(idRevisada(f.productoId, f.varianteId))}
                  corteId={datos.corte!.id} perfil={perfil} onListo={cargar} />
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
}

function RenglonCorreccion({ f, hoy, revisada, corteId, perfil, onListo }: {
  f: CorreccionPerdida; hoy: HoyDeCorreccion; revisada?: { por: string; en: string }; corteId: string; perfil: PerfilUsuario; onListo: () => void;
}) {
  const [cantidad, setCantidad] = useState(String(f.sugerido || ''));
  const [motivo, setMotivo] = useState('');
  const [trabajando, setTrabajando] = useState(false);
  const [mensaje, setMensaje] = useState<{ ok: boolean; texto: string } | null>(null);
  const n = Number(cantidad);

  async function sumar() {
    const p = problemaSumar(n, motivo);
    if (p) return setMensaje({ ok: false, texto: p });
    if (!window.confirm(`¿Sumar ${n} pza a la existencia de ${f.producto} (${f.variante})? Hoy tiene ${hoy.existencia ?? '—'}.`)) return;
    setTrabajando(true);
    const err = await sumarRecuperado(db, f, n, motivo, perfil, equipoActual());
    setTrabajando(false);
    if (err) return setMensaje({ ok: false, texto: err });
    setMensaje({ ok: true, texto: `Se sumaron ${n} pza a la existencia.` });
    onListo();
  }
  async function yaEstaBien() {
    if (!window.confirm(`¿Marcar ${f.producto} (${f.variante}) como revisado? No cambia la existencia.`)) return;
    setTrabajando(true);
    const err = await marcarRevisada(db, f, corteId, perfil, equipoActual());
    setTrabajando(false);
    if (err) return setMensaje({ ok: false, texto: err });
    onListo();
  }

  return (
    <li className={revisada ? 'correccion revisada' : 'correccion'}>
      <div className="correccion-cabeza">
        <strong>{f.producto}</strong> <span className="muted small">{f.codigo} · {f.variante}</span>
        {revisada && <span className="chip ok">Revisado · {revisada.por} · {fecha(revisada.en)}</span>}
      </div>
      <ul className="correccion-datos small">
        <li>Corrigió a <strong>{f.corrigioA}</strong> · {f.corrigioPor} · {fecha(f.corrigioEn)}</li>
        <li>Igualar la dejó en <strong>{f.igualarDejo}</strong> (bajó {f.bajo}){f.recuperado ? ` · ya se sumaron ${f.recuperado}` : ''}</li>
        <li>Hoy: existencia <strong>{hoy.existencia ?? '—'}</strong> · ubicadas <strong>{hoy.ubicadas}</strong>{hoy.espacios.length ? ` (${hoy.espacios.join(', ')})` : ' (ningún espacio)'}</li>
      </ul>
      {!revisada && (
        <div className="correccion-acciones">
          <label className="campo-en-linea"><span>Cantidad</span><input inputMode="numeric" value={cantidad} onChange={e => setCantidad(e.target.value)} aria-label={`Cantidad a sumar de ${f.producto} ${f.variante}`} /></label>
          <input className="motivo" value={motivo} onChange={e => setMotivo(e.target.value)} placeholder="Motivo (obligatorio)" aria-label={`Motivo de ${f.producto} ${f.variante}`} />
          <button className="btn primario" disabled={trabajando} onClick={() => void sumar()}>Sumar a la existencia</button>
          <button className="btn" disabled={trabajando} onClick={() => void yaEstaBien()}>Ya está bien</button>
        </div>
      )}
      {mensaje && <p className={mensaje.ok ? 'aviso-ok small' : 'error small'} role={mensaje.ok ? 'status' : 'alert'}>{mensaje.texto}</p>}
    </li>
  );
}
