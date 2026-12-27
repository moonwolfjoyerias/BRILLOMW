// Inventario → "Revisión de inventario": contar la tienda vitrina por vitrina
// escaneando o tecleando el código. Cada escaneo se guarda al momento en
// Firestore; "Guardar y salir" solo cierra la pantalla (ver revision/modelo.ts).
import { useContext, useEffect, useMemo, useRef, useState } from 'react';
import { db } from '../firebase';
import { equipoActual } from '../plataforma';
import type { PerfilUsuario } from '../sesion/perfil';
import type { Actor } from '../sesion/actor';
import { actorSinPreguntar, conIdentidad } from '../datos/identidad';
import { useCatalogo } from '../pagina/useCatalogo';
import { etiquetaVariante, fotoMostrable, type Producto } from '../pagina/producto';
import { usePlano } from '../ubicaciones/acciones';
import { esFueraDelLocal, filasParaContar, gruposDe, type Mueble, type Plano } from '../ubicaciones/modelo';
import { elegidaParaConteo, resolverCodigoConteo, type CodigoConteo } from '../apartados/escanear';
import { ElegirRepetido } from './ElegirRepetido';
import type { CoincidenciaCodigo } from '../pagina/producto';
import { LARGO_TALLA, destinoTalla, esTallaNueva } from '../pagina/tallaNueva';
import { sonar } from '../caja/sonidos';
import { Miniatura } from './Miniatura';
import { BotonCamara } from '../escaner/EscanerQR';
import { BotonLeerFoto } from '../escaner/LeerCodigoFoto';
import { BotonBuscarPorFoto } from './BuscarPorFoto';
import { cargarMiniatura } from '../pagina/fotosProducto';
import { moverStock, puedeMoverStock } from '../stock/acciones';
import { MarcoModal, correrEnvio } from './Modal';
import { ReporteRevision } from './ReporteRevision';
import { PersonaIdentificada } from './personaIdentificada';
import { iniciarRevision, leerRevisionesAnteriores, puedeContar, reabrirMueble, registrarConteo, registrarSinAlta, terminarMueble, vistaPreviaTerminar, useConteos, useRevisionAbierta, veSistemaEnRevision } from '../revision/acciones';
import { textoSinAlta, codigoSinAlta } from '../pagina/codigoSinAlta';
import {
  NOMBRE_ESTADO_MUEBLE, colorConteo, espacioTodo, piezasContadasEnMueble, textoContinuar,
  type CambioConteo, type Conteo, type DatosPieza, type Revision
} from '../revision/modelo';

/** Botón de Inventario: empieza o continúa la revisión. */
export function BotonRevisionInventario({ perfil }: { perfil: PerfilUsuario }) {
  const plano = usePlano(db);
  const revision = useRevisionAbierta(db);
  const [abierta, setAbierta] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [iniciando, setIniciando] = useState(false);
  const [anteriores, setAnteriores] = useState(false);
  const persona = useContext(PersonaIdentificada);
  if (!puedeContar(perfil) || !plano || plano === 'error' || revision === undefined) return null;
  const empezar = async () => {
    setError(null);
    if (revision) { setAbierta(true); return; }
    setIniciando(true);
    let r: { id: string } | { error: string } = { error: '' };
    const err = await correrEnvio(persona, async () => { r = await iniciarRevision(db, plano, perfil, equipoActual()); return 'error' in r ? r.error : null; });
    setIniciando(false);
    if (err) setError(err);
    else if ('id' in r) setAbierta(true);
  };
  return (
    <>
      <button className="btn primario" onClick={() => void empezar()} disabled={iniciando}>
        {iniciando ? 'Abriendo…' : revision ? textoContinuar(plano, revision) : 'Revisión del inventario'}
      </button>
      {veSistemaEnRevision(perfil) && <button className="btn" onClick={() => setAnteriores(true)}>Revisiones anteriores</button>}
      {error && <span className="error small" role="alert">{error}</span>}
      {abierta && revision && <PantallaRevision perfil={perfil} plano={plano} revision={revision} onSalir={() => setAbierta(false)} />}
      {anteriores && <RevisionesAnteriores perfil={perfil} onCerrar={() => setAnteriores(false)} />}
    </>
  );
}

/** "Se van a quitar N piezas de {espacios} porque no se contaron ahí. ¿Seguro?" */
export function textoQuitar(n: number, espacios: string[]): string {
  const lista = espacios.length <= 4 ? espacios.join(', ') : `${espacios.slice(0, 4).join(', ')} y ${espacios.length - 4} más`;
  return `Se van a quitar ${n} ${n === 1 ? 'pieza' : 'piezas'} de ${lista} porque no se contaron ahí. ¿Seguro?`;
}

/** Repisas del mueble con su nombre: Arriba, Piso 1, Piso 2…, Abajo (por lado en el Mueble Morado). */
function filasConNombre(m: Mueble) {
  // Esquina de la caja: por grupo (Mueble junto a la caja, Mueble bajo la caja).
  if (m.espacios.some(e => e.grupo)) return gruposDe(m).map((g, i) => ({ clave: `g${i}`, espacios: g.espacios, nombre: g.grupo || 'Otros' }));
  // Mueble Morado con lados: Arriba / Izquierda · Piso N / Derecha · Piso N (como Vitrinas).
  return filasParaContar(m);
}

export function PantallaRevision({ perfil, plano, revision, onSalir, vistaInicial = 'contar' }: { perfil: PerfilUsuario; plano: Plano; revision: Revision; onSalir: () => void; vistaInicial?: 'contar' | 'reporte' }) {
  const catalogo = useCatalogo();
  const productos = useMemo(() => (catalogo.estado === 'listo' ? catalogo.productos : []), [catalogo]);
  const porId = useMemo(() => new Map(productos.map(p => [p.id, p])), [productos]);
  const conteos = useConteos(db, revision.id);
  const [muebleId, setMuebleId] = useState<string | null>(() => plano.muebles.find(m => revision.muebles[m.id]?.estado === 'contando')?.id ?? null);
  const mueble = plano.muebles.find(m => m.id === muebleId) ?? null;
  const [vista, setVista] = useState<'contar' | 'reporte'>(vistaInicial);
  const [aviso, setAviso] = useState(false);
  const sinTerminar = plano.muebles.filter(m => revision.muebles[m.id]?.estado !== 'terminada');

  // Con la cuenta compartida se pregunta quién cuenta UNA vez; luego todo va a su nombre.
  const persona = useContext(PersonaIdentificada);
  const quien = useRef<Actor | null>(persona);
  async function escribir(f: () => Promise<string | null>): Promise<string | null> {
    if (quien.current) return conIdentidad(quien.current, f);
    return correrEnvio(null, async () => {
      const r = await f();
      const a = actorSinPreguntar();
      if (a) quien.current = a;
      return r;
    });
  }

  return (
    <MarcoModal titulo="Revisión de inventario" onCerrar={onSalir} sinConfirmar clase="modal-revision">
      <p className="muted small revision-ayuda">
        Cada pieza que escaneas se guarda al momento. Puedes salir y seguir después, en este u otro aparato.
        Iniciada por {revision.iniciadaPor} · {new Date(revision.iniciadaEn).toLocaleString('es-MX', { dateStyle: 'medium', timeStyle: 'short' })}
      </p>
      {vista === 'contar' && <div className="revision-muebles" role="list" aria-label="Muebles de la tienda">
        {plano.muebles.map(m => {
          const estado = revision.muebles[m.id]?.estado ?? 'pendiente';
          const piezas = conteos ? piezasContadasEnMueble(m, conteos) : 0;
          return (
            <button key={m.id} role="listitem" type="button" className={`revision-mueble estado-${estado}${m.id === muebleId ? ' activo' : ''}`} onClick={() => setMuebleId(m.id)} aria-pressed={m.id === muebleId}>
              <strong>{m.nombre}</strong>
              {esFueraDelLocal(m) && <span className="revision-fuera">Fuera del local</span>}
              <span className="revision-mueble-estado">{NOMBRE_ESTADO_MUEBLE[estado]} · {piezas} {piezas === 1 ? 'pza' : 'pzas'}</span>
            </button>
          );
        })}
      </div>}
      {vista === 'reporte' && veSistemaEnRevision(perfil) ? (
        <ReporteRevision perfil={perfil} revision={revision} soloLectura={false} onVolver={() => setVista('contar')} />
      ) : mueble ? (
        <ContarMueble key={mueble.id} perfil={perfil} revision={revision} mueble={mueble} conteos={conteos ?? []} porId={porId} productos={productos} escribir={escribir} cargando={catalogo.estado !== 'listo' || !conteos} />
      ) : (
        <p className="revision-vacio">Elige un mueble para empezar a contar.</p>
      )}
      {aviso && (
        <div className="confirmar-peligro revision-faltan">
          <p>Quedan {sinTerminar.length} {sinTerminar.length === 1 ? 'mueble' : 'muebles'} sin terminar: {sinTerminar.map(m => m.nombre).join(', ')}. Lo que no se cuente saldrá como «No se encontró».</p>
          <div className="acciones">
            <button className="btn" onClick={() => setAviso(false)}>Seguir contando</button>
            <button className="btn primario" onClick={() => { setAviso(false); setVista('reporte'); }}>Ver el reporte de todas formas</button>
          </div>
        </div>
      )}
      <div className="revision-pie">
        {vista === 'contar' && veSistemaEnRevision(perfil) && <button type="button" className="btn" onClick={() => (sinTerminar.length ? setAviso(true) : setVista('reporte'))}>Terminar revisión</button>}
        <button type="button" className="btn primario" onClick={onSalir}>Guardar y salir</button>
      </div>
    </MarcoModal>
  );
}

function ContarMueble({ perfil, revision, mueble, conteos, porId, productos, escribir, cargando }: {
  perfil: PerfilUsuario; revision: Revision; mueble: Mueble; conteos: Conteo[]; porId: Map<string, Producto>; productos: Producto[];
  escribir: (f: () => Promise<string | null>) => Promise<string | null>; cargando: boolean;
}) {
  const todo = espacioTodo(mueble.id);
  const [espacioId, setEspacioId] = useState<string>(todo);
  const [texto, setTexto] = useState('');
  const [aviso, setAviso] = useState<{ tipo: 'ok' | 'error' | 'aviso'; texto: string } | null>(null);
  const [otraTalla, setOtraTalla] = useState('');
  // Última pieza contada de un producto con una sola variante (para "Otra talla o medida").
  const [ultimaUnica, setUltimaUnica] = useState<{ producto: Producto; varianteId: string } | null>(null);
  // Al cambiar esa pieza a otra talla: la variante de la que se quita.
  const [cambiarDe, setCambiarDe] = useState<string | null>(null);
  const [elegir, setElegir] = useState<Producto | null>(null);
  const [repetidos, setRepetidos] = useState<CoincidenciaCodigo<Producto>[]>([]);
  const [pendientes, setPendientes] = useState(0);
  const [terminando, setTerminando] = useState(false);
  // Antes de Terminar: si se van a quitar piezas ubicadas que no se contaron ahí, se pide confirmar.
  const [confirmarQuitar, setConfirmarQuitar] = useState<{ texto: string } | null>(null);
  async function terminar(soloTodo: boolean) {
    setTerminando(true);
    const err = await escribir(() => terminarMueble(db, revision.id, mueble, perfil, equipoActual()));
    setTerminando(false);
    const nombre = mueble.nombre;
    const fin = mueble.tipo === 'vitrina' ? 'terminada' : 'terminado';
    setAviso(err ? { tipo: 'error', texto: err } : { tipo: 'ok', texto: soloTodo
      ? `${nombre}: ${fin}. Se contó solo en "Todo el mueble": las ubicaciones en Vitrinas no cambiaron.`
      : `${nombre}: ${fin}. Los espacios que se contaron uno por uno quedaron como la ubicación de cada pieza; los demás no cambiaron.` });
  }
  const entrada = useRef<HTMLInputElement>(null);
  const cola = useRef<Promise<unknown>>(Promise.resolve());
  const estado = revision.muebles[mueble.id]?.estado ?? 'pendiente';
  const verSistema = veSistemaEnRevision(perfil);
  useEffect(() => { entrada.current?.focus(); }, [espacioId]);

  const nombreEspacio = espacioId === todo ? 'Todo el mueble' : mueble.espacios.find(e => e.id === espacioId)?.nombre ?? '';

  /** Guarda en orden (un escaneo detrás de otro) y regresa el error si hubo. */
  function guardar(p: Producto, varianteId: string, cambio: CambioConteo): Promise<string | null> {
    const v = p.variantes.find(x => x.id === varianteId);
    return guardarPieza({ productoId: p.id, varianteId, codigo: v?.codigo || p.codigo, nombre: p.nombre, variante: v ? etiquetaVariante(v) : '' }, cambio);
  }
  function guardarPieza(pieza: DatosPieza, cambio: CambioConteo): Promise<string | null> {
    setPendientes(n => n + 1);
    const r = cola.current.then(() => escribir(async () => (await registrarConteo(db, revision.id, pieza, espacioId, cambio, mueble.id, perfil)).error));
    cola.current = r.catch(() => undefined);
    return r.finally(() => setPendientes(n => n - 1));
  }

  async function sumarUno(p: Producto, varianteId: string, sonarAlGuardar = true) {
    const err = await guardar(p, varianteId, { sumar: 1 });
    if (err) { if (sonarAlGuardar) sonar('error'); setAviso({ tipo: 'error', texto: err }); return; }
    if (sonarAlGuardar) sonar('aceptado');
    // Una sola variante: se cuenta directo, pero se puede cambiar a otra talla o medida.
    setUltimaUnica(p.variantes.length === 1 ? { producto: p, varianteId } : null);
    const v = p.variantes.find(x => x.id === varianteId);
    setAviso({ tipo: 'ok', texto: `+1 ${p.nombre}${v && p.variantes.length > 1 ? ` (${etiquetaVariante(v)})` : ''}` });
  }

  /** "Otra talla o medida" (o código con una talla que el producto no tiene): se cuenta como talla por revisar. */
  async function sumarTalla(p: Producto, texto: string, codigo?: string, sonarAlGuardar = true) {
    setUltimaUnica(null);
    const d = destinoTalla(p, texto);
    if (!d) { setAviso({ tipo: 'error', texto: 'Escribe la talla o medida.' }); return; }
    if (!d.nueva) { await sumarUno(p, d.varianteId, sonarAlGuardar); return; }
    const err = await guardarPieza({ productoId: p.id, varianteId: d.varianteId, codigo: codigo || p.codigo, nombre: p.nombre, variante: d.talla, tallaNueva: { texto: d.talla, por: perfil.nombre, en: new Date().toISOString() } }, { sumar: 1 });
    if (err) { if (sonarAlGuardar) sonar('error'); setAviso({ tipo: 'error', texto: err }); return; }
    if (sonarAlGuardar) sonar('aceptado');
    setAviso({ tipo: 'ok', texto: `+1 ${p.nombre} (${d.talla})` });
  }

  /** "Otra talla o medida": si la pieza ya se contó en otra variante (`de`), se quita de ahí primero. */
  async function cambiarATalla(p: Producto, texto: string, de: string | null) {
    const d = destinoTalla(p, texto);
    if (!d) { setAviso({ tipo: 'error', texto: 'Escribe la talla o medida.' }); return; }
    if (de && d.varianteId === de) return;
    if (de) {
      const err = await guardar(p, de, { sumar: -1 });
      if (err) { sonar('error'); setAviso({ tipo: 'error', texto: err }); return; }
    }
    await sumarTalla(p, texto);
  }

  /** Código que no es de ningún producto: se guarda en la revisión y se pide apartar la pieza (sonido de advertencia). */
  async function guardarSinAlta(codigo: string, sonarAlLeer = true): Promise<string> {
    const c = codigoSinAlta(codigo);
    if (sonarAlLeer) sonar('advertencia');
    const err = await escribir(() => registrarSinAlta(db, revision.id, c, espacioId, mueble.id, perfil));
    const texto = err ? `${textoSinAlta(c)} (No se pudo guardar: ${err})` : textoSinAlta(c);
    setAviso({ tipo: 'aviso', texto });
    return texto;
  }

  function leer() {
    const t = texto.trim();
    if (!t) return;
    setTexto('');
    tomarCodigo(resolverCodigoConteo(productos, t));
  }

  function tomarCodigo(r: CodigoConteo, sonarAlLeer = true) {
    setRepetidos(r.tipo === 'repetido' ? r.opciones : []);
    if (r.tipo === 'repetido') { if (sonarAlLeer) sonar('advertencia'); return; }
    if (r.tipo === 'falta_talla') { void sumarTalla(r.falta.producto, r.falta.talla, r.falta.codigo, sonarAlLeer); return; }
    if (r.tipo === 'no_encontrado') { void guardarSinAlta(r.codigo, sonarAlLeer); return; }
    if (r.tipo === 'servicio') { if (sonarAlLeer) sonar('error'); setAviso({ tipo: 'error', texto: `${r.producto.nombre} es un servicio: no se cuenta.` }); return; }
    if (!r.varianteId) { if (sonarAlLeer) sonar('advertencia'); setElegir(r.producto); return; }
    void sumarUno(r.producto, r.varianteId, sonarAlLeer);
  }

  async function resolverSeguido(texto: string) {
    if (cargando) return { ok: false as const, error: 'Cargando inventario. Intenta de nuevo en un momento.' };
    const r = resolverCodigoConteo(productos, texto);
    // Código sin alta: se guarda aquí mismo y la cámara sigue (aviso, no error).
    if (r.tipo === 'no_encontrado') return { ok: false as const, error: await guardarSinAlta(r.codigo) };
    if (r.tipo === 'servicio') return { ok: false as const, error: `${r.producto.nombre} es un servicio: no se cuenta.` };
    if (r.tipo === 'falta_talla') return { ok: true as const, nombre: r.falta.producto.nombre, detalle: r.falta.talla, foto: fotoMostrable(await cargarMiniatura(r.falta.producto)) };
    if (r.tipo === 'repetido') {
      const candidatos = r.opciones.filter(c => !c.producto.servicio);
      const opciones = candidatos.flatMap(c => (c.varianteId
        ? [c.producto.variantes.find(v => v.id === c.varianteId)].filter((v): v is Producto['variantes'][number] => !!v)
        : c.producto.variantes
      ).map(v => ({
        id: JSON.stringify([c.producto.id, v.id]),
        nombre: `${c.producto.nombre} · ${etiquetaVariante(v)}`,
        ...(verSistema ? { stock: v.stock } : {}),
        ...(verSistema && puedeMoverStock(perfil) && v.stock === 0 ? { corregirExistencia: {
          stock: v.stock,
          guardar: (cantidad: number) => moverStock(db, {
            productoId: c.producto.id, varianteId: v.id, tipo: 'ajuste', cambio: { fijar: cantidad },
            motivo: 'Conteo físico', nota: 'Corrección desde revisión seguida'
          }, perfil, equipoActual())
        } } : {})
      })));
      if (!opciones.length) return { ok: false as const, error: 'Ese código corresponde a un servicio: no se cuenta.' };
      const foto = await cargarMiniatura(candidatos[0].producto);
      return {
        ok: true as const,
        nombre: 'Elige el artículo',
        detalle: 'Elige la pieza o variante correcta.',
        foto: fotoMostrable(foto),
        variantes: opciones
      };
    }
    const v = r.varianteId ? r.producto.variantes.find(x => x.id === r.varianteId) : null;
    const foto = await cargarMiniatura(r.producto);
    const corregirExistencia = verSistema && v && v.stock === 0 && puedeMoverStock(perfil) ? {
      stock: v.stock,
      guardar: (cantidad: number) => moverStock(db, {
        productoId: r.producto.id, varianteId: v.id, tipo: 'ajuste', cambio: { fijar: cantidad },
        motivo: 'Conteo físico', nota: 'Corrección desde revisión seguida'
      }, perfil, equipoActual())
    } : undefined;
    return {
      ok: true as const,
      nombre: r.producto.nombre,
      detalle: v ? etiquetaVariante(v) : undefined,
      foto: fotoMostrable(foto),
      ...(corregirExistencia ? { corregirExistencia } : {}),
      otraTalla: true,
      ...(!r.varianteId && r.producto.variantes.length > 1
        ? { variantes: r.producto.variantes.map(x => ({
            id: JSON.stringify([r.producto.id, x.id]),
            nombre: etiquetaVariante(x),
            ...(verSistema ? { stock: x.stock } : {}),
            ...(verSistema && puedeMoverStock(perfil) && x.stock === 0 ? { corregirExistencia: {
              stock: x.stock,
              guardar: (cantidad: number) => moverStock(db, {
                productoId: r.producto.id, varianteId: x.id, tipo: 'ajuste', cambio: { fijar: cantidad },
                motivo: 'Conteo físico', nota: 'Corrección desde revisión seguida'
              }, perfil, equipoActual())
            } } : {})
          })) }
        : {})
    };
  }

  function confirmarSeguido(texto: string, opcionId?: string, talla?: string) {
    const r = resolverCodigoConteo(productos, texto);
    if (talla && (r.tipo === 'encontrado' || r.tipo === 'falta_talla')) { void sumarTalla(r.tipo === 'encontrado' ? r.producto : r.falta.producto, talla, undefined, false); return; }
    if (r.tipo === 'repetido' && opcionId) {
      let seleccion: [string, string] | null = null;
      try {
        const valor: unknown = JSON.parse(opcionId);
        if (Array.isArray(valor) && valor.length === 2 && typeof valor[0] === 'string' && typeof valor[1] === 'string') seleccion = [valor[0], valor[1]];
      } catch { /* el id solo se genera aquí y siempre es JSON */ }
      const encontrada = seleccion && r.opciones.find(c => c.producto.id === seleccion![0] && (!c.varianteId || c.varianteId === seleccion[1]));
      if (encontrada && seleccion) {
        const varianteId = seleccion[1] || encontrada.varianteId;
        if (varianteId) { void sumarUno(encontrada.producto, varianteId, false); return; }
        tomarCodigo(elegidaParaConteo(encontrada), false);
        return;
      }
    }
    if (r.tipo === 'encontrado' && !r.varianteId && opcionId) {
      const varianteId = r.producto.variantes.find(v => JSON.stringify([r.producto.id, v.id]) === opcionId)?.id;
      if (varianteId) { void sumarUno(r.producto, varianteId, false); return; }
    }
    if (r.tipo === 'encontrado' && r.varianteId) { void sumarUno(r.producto, r.varianteId, false); return; }
    tomarCodigo(r, false);
  }

  const aqui = conteos
    .filter(c => (c.porEspacio[espacioId] ?? 0) > 0)
    .sort((a, b) => (b.contadoEnPorEspacio[espacioId] ?? '').localeCompare(a.contadoEnPorEspacio[espacioId] ?? ''));
  const enMueble = piezasContadasEnMueble(mueble, conteos);

  return (
    <section className="revision-contar" aria-label={`Contar ${mueble.nombre}`}>
      <div className="revision-contar-cabeza">
        <h3>{mueble.nombre} <span className={`chip estado-${estado}`}>{NOMBRE_ESTADO_MUEBLE[estado]}</span></h3>
        <span className="muted small">{enMueble} {enMueble === 1 ? 'pieza contada' : 'piezas contadas'} en este mueble</span>
      </div>
      <label className="campo">
        <span>¿Dónde estás contando?</span>
        <select value={espacioId} onChange={e => setEspacioId(e.target.value)}>
          <option value={todo}>Todo el mueble (sin ir espacio por espacio)</option>
          {filasConNombre(mueble).map(f => (
            <optgroup key={f.clave} label={f.nombre}>
              {f.espacios.map(e => <option key={e.id} value={e.id}>{e.nombre}{e.etiqueta ? ` · ${e.etiqueta}` : ''}</option>)}
            </optgroup>
          ))}
        </select>
      </label>
      <form className="revision-escaner" data-sin-confirmar-guardar onSubmit={e => { e.preventDefault(); leer(); }}>
        <BotonCamara titulo={`Contar en ${mueble.nombre}`} onCodigo={t => tomarCodigo(resolverCodigoConteo(productos, t))}
          seguido={{ resolver: resolverSeguido, onConfirmar: confirmarSeguido }} />
        <input
          ref={entrada} value={texto} onChange={e => setTexto(e.target.value)} disabled={cargando || estado === 'terminada'}
          placeholder={cargando ? 'Cargando inventario…' : estado === 'terminada' ? 'Este mueble ya está terminado: reábrelo para seguir' : 'Escanea o escribe el código y Enter'}
          aria-label="Código de la pieza" autoComplete="off" inputMode="text" enterKeyHint="done"
        />
        <button className="btn primario" type="submit" disabled={cargando || !texto.trim() || estado === 'terminada'}>Agregar</button>
      </form>
      {!cargando && estado !== 'terminada' && (
        // Mismo camino que un código escaneado: el código leído de la foto, o el producto elegido por su foto.
        <div className="escaner-foto-botones">
          <BotonLeerFoto onCodigo={t => tomarCodigo(resolverCodigoConteo(productos, t))} />
          <BotonBuscarPorFoto productos={productos} etiqueta="Buscar por foto de la pieza" onElegir={p => tomarCodigo(elegidaParaConteo({ producto: p, varianteId: null }))} />
        </div>
      )}
      <p className={`revision-aviso ${aviso?.tipo ?? ''}`} role="status" aria-live="polite">
        {aviso?.texto ?? `Contando en: ${nombreEspacio}`}{pendientes > 0 ? ' · Guardando…' : ''}
        {ultimaUnica && aviso?.tipo === 'ok' && estado !== 'terminada' && (
          <> <button type="button" className="btn mini" onClick={() => { setOtraTalla(''); setElegir(ultimaUnica.producto); setCambiarDe(ultimaUnica.varianteId); }}>Otra talla o medida</button></>
        )}
      </p>

      {aqui.length === 0 ? (
        <p className="muted revision-vacio">Todavía no hay piezas contadas en {nombreEspacio.toLowerCase()}.</p>
      ) : (
        <ul className="revision-lista">
          {aqui.map(c => (
            <FilaConteo verSistema={verSistema} key={`${c.productoId}__${c.varianteId}`} c={c} espacioId={espacioId} producto={porId.get(c.productoId)}
              bloqueado={estado === 'terminada'}
              onCambio={async cambio => {
                const p = porId.get(c.productoId);
                if (!p) return;
                // Talla por revisar: se guarda con los datos del mismo conteo (no hay variante todavía).
                const err = esTallaNueva(c.varianteId)
                  ? await guardarPieza({ productoId: c.productoId, varianteId: c.varianteId, codigo: c.codigo, nombre: c.nombre, variante: c.variante, ...(c.tallaNueva ? { tallaNueva: c.tallaNueva } : {}) }, cambio)
                  : await guardar(p, c.varianteId, cambio);
                if (err) { sonar('error'); setAviso({ tipo: 'error', texto: err }); }
              }} />
          ))}
        </ul>
      )}

      <div className="revision-acciones">
        {estado === 'terminada' ? (
          <button type="button" className="btn" disabled={terminando} onClick={async () => {
            setTerminando(true);
            const err = await escribir(() => reabrirMueble(db, revision.id, mueble.id, perfil));
            setTerminando(false);
            if (err) setAviso({ tipo: 'error', texto: err });
          }}>Reabrir esta vitrina</button>
        ) : (
          <button type="button" className="btn primario" disabled={terminando || pendientes > 0 || cargando} onClick={async () => {
            setTerminando(true);
            const v = await vistaPreviaTerminar(db, revision.id, mueble);
            if (typeof v === 'string') { setTerminando(false); setAviso({ tipo: 'error', texto: v }); return; }
            if (v.quitar > 0) {
              setTerminando(false);
              setConfirmarQuitar({ texto: textoQuitar(v.quitar, Object.keys(v.porEspacio).map(id => mueble.espacios.find(e => e.id === id)?.nombre ?? id)) });
              return;
            }
            await terminar(v.soloTodoElMueble);
          }}>{terminando ? 'Guardando…' : `Terminar ${mueble.tipo === 'vitrina' ? 'esta vitrina' : 'este mueble'}`}</button>
        )}
      </div>

      {confirmarQuitar && (
        <MarcoModal titulo="¿Terminar?" onCerrar={() => setConfirmarQuitar(null)} sinConfirmar>
          <p className="aviso-quitar" role="alert">{confirmarQuitar.texto}</p>
          <p className="muted small">Lo que estaba ubicado ahí y no se contó queda "sin ubicar" (no se borra del inventario). Administración puede regresarlo desde el reporte.</p>
          <div className="acciones">
            <button type="button" className="btn" onClick={() => setConfirmarQuitar(null)}>Seguir contando</button>
            <button type="button" className="btn primario" onClick={() => { setConfirmarQuitar(null); void terminar(false); }}>Sí, terminar</button>
          </div>
        </MarcoModal>
      )}
      {repetidos.length > 0 && <ElegirRepetido opciones={repetidos} onElegir={c => { tomarCodigo(elegidaParaConteo(c)); entrada.current?.focus(); }} onCerrar={() => { setRepetidos([]); entrada.current?.focus(); }} />}
      {elegir && (
        <MarcoModal titulo={`¿Cuál variante de ${elegir.nombre}?`} onCerrar={() => { setElegir(null); setOtraTalla(''); setCambiarDe(null); entrada.current?.focus(); }} sinConfirmar>
          {cambiarDe && <p className="muted small">Ya se contó como {etiquetaVariante(elegir.variantes.find(v => v.id === cambiarDe)!) || 'Única'}. Si es otra talla o medida, escríbela: se quita de ahí y se cuenta como talla por revisar.</p>}
          <div className="revision-variantes">
            {elegir.variantes.map(v => (
              <button key={v.id} type="button" className="btn" onClick={() => { const p = elegir; const de = cambiarDe; setElegir(null); setCambiarDe(null); if (de !== v.id) void sumarUno(p, v.id); entrada.current?.focus(); }}>
                <strong>{etiquetaVariante(v) || 'Única'}</strong>{verSistema && <> <span className="muted small">En sistema: {v.stock}</span></>}
              </button>
            ))}
          </div>
          <form className="otra-talla" onSubmit={e => { e.preventDefault(); const p = elegir; const t = otraTalla; const de = cambiarDe; if (!t.trim()) return; setElegir(null); setOtraTalla(''); setCambiarDe(null); void cambiarATalla(p, t, de); entrada.current?.focus(); }}>
            <label className="campo"><span>Otra talla o medida</span>
              <input value={otraTalla} onChange={e => setOtraTalla(e.target.value)} maxLength={LARGO_TALLA} placeholder='Ej. 8, 45 cm' aria-label="Otra talla o medida" data-sin-confirmar />
            </label>
            <button type="submit" className="btn" disabled={!otraTalla.trim()}>Contar esta talla</button>
          </form>
        </MarcoModal>
      )}
    </section>
  );
}

/** Renglón de lo contado. Exportado para probar la revisión a ciegas. */
export function FilaConteo({ c, espacioId, producto, bloqueado, onCambio, verSistema }: {
  c: Conteo; espacioId: string; producto: Producto | undefined; bloqueado: boolean; onCambio: (cambio: CambioConteo) => Promise<void>; verSistema: boolean;
}) {
  const aqui = c.porEspacio[espacioId] ?? 0;
  const [valor, setValor] = useState(String(aqui));
  useEffect(() => setValor(String(aqui)), [aqui]);
  const sistema = producto?.variantes.find(v => v.id === c.varianteId)?.stock ?? 0;
  const color = colorConteo(c.total, sistema);
  const fijar = () => {
    const n = Number(valor);
    if (valor.trim() === '' || !Number.isInteger(n) || n < 0) { setValor(String(aqui)); return; }
    if (n !== aqui) void onCambio({ fijar: n });
  };
  const titulo = { ok: 'Ya cuadra con el sistema', falta: 'Faltan piezas por contar', sobra: 'Hay más de las que dice el sistema' }[color];
  return (
    <li className={verSistema && !esTallaNueva(c.varianteId) ? `revision-fila color-${color}` : 'revision-fila'}>
      <Miniatura producto={producto} className="miniatura" />
      <div className="revision-fila-datos">
        <strong>{c.nombre}</strong>
        <span className="muted small">{c.codigo}{c.variante ? ` · ${c.variante}` : ''}</span>
        {verSistema && esTallaNueva(c.varianteId) && <span className="chip pendiente">Talla por revisar</span>}
      </div>
      <div className="revision-cantidad">
        <span className="small">En tienda</span>
        <div className="revision-mas-menos">
          <button type="button" className="btn" aria-label={`Quitar una ${c.nombre}`} disabled={bloqueado || aqui <= 0} onClick={() => void onCambio({ sumar: -1 })}>−</button>
          <input type="number" min={0} inputMode="numeric" value={valor} disabled={bloqueado} aria-label={`Piezas de ${c.nombre} aquí`}
            onChange={e => setValor(e.target.value)} onBlur={fijar} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); fijar(); } }} />
          <button type="button" className="btn" aria-label={`Sumar una ${c.nombre}`} disabled={bloqueado} onClick={() => void onCambio({ sumar: 1 })}>+</button>
        </div>
      </div>
      {verSistema && !esTallaNueva(c.varianteId) ? (
        <div className={`revision-sistema color-${color}`} title={titulo}>
          <span className="small">En sistema</span>
          <strong>{sistema}</strong>
          <span className="small">{c.total !== aqui ? `${c.total} contadas en total` : titulo}</span>
        </div>
      ) : (
        // A ciegas: sin existencia del sistema ni colores; solo lo contado.
        <div className="revision-sistema revision-contadas">
          <span className="small">Contadas</span>
          <strong>{c.total}</strong>
        </div>
      )}
    </li>
  );
}

/** Revisiones cerradas o canceladas: el reporte en solo lectura. */
function RevisionesAnteriores({ perfil, onCerrar }: { perfil: PerfilUsuario; onCerrar: () => void }) {
  const [lista, setLista] = useState<Revision[] | null>(null);
  const [abierta, setAbierta] = useState<Revision | null>(null);
  useEffect(() => { void leerRevisionesAnteriores(db).then(setLista).catch(() => setLista([])); }, []);
  return (
    <MarcoModal titulo={abierta ? `Revisión del ${new Date(abierta.iniciadaEn).toLocaleDateString('es-MX', { dateStyle: 'medium' })}` : 'Revisiones anteriores'} onCerrar={onCerrar} sinConfirmar clase="modal-revision">
      {abierta ? (
        <>
          <button type="button" className="btn" onClick={() => setAbierta(null)}>← Todas las revisiones</button>
          <ReporteRevision perfil={perfil} revision={abierta} soloLectura />
        </>
      ) : !lista ? <p className="muted" role="status">Cargando…</p> : !lista.length ? <p className="muted">Todavía no hay revisiones cerradas.</p> : (
        <ul className="revision-anteriores">
          {lista.map(r => (
            <li key={r.id}>
              <button type="button" className="btn" onClick={() => setAbierta(r)}>
                <strong>{new Date(r.iniciadaEn).toLocaleDateString('es-MX', { dateStyle: 'long' })}</strong>
                <span className="muted small">{r.estado === 'cancelada' ? 'Cancelada' : 'Cerrada'} por {r.cerradaPor} · iniciada por {r.iniciadaPor}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </MarcoModal>
  );
}
