// Inventario → Vitrinas: el inventario recorrido como el local.
// Nivel 1: plano del local (vitrinas alrededor y el Mueble Morado al centro).
// Nivel 2: interior del mueble (repisas con charolas/compartimentos, zona de
// arriba y cajas de abajo). Nivel 3: panel del espacio con sus artículos,
// conectados al inventario real (ver ubicaciones/modelo.ts).
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { db } from '../firebase';
import { equipoActual } from '../plataforma';
import type { PerfilUsuario } from '../sesion/perfil';
import { useCatalogo } from '../pagina/useCatalogo';
import { etiquetaVariante, fotoMostrable, textoCodigos, type Producto } from '../pagina/producto';
import { Miniatura } from './Miniatura';
import { LUGARES, PlanoIso } from './PlanoIso';
import { AccionesModal, MarcoModal } from './Modal';
import { moverStock, puedeMoverStock } from '../stock/acciones';
import { doc, getDoc } from '../datos/firestore';
import { MAX_EXISTENCIA, MOTIVOS_VITRINA, guardarAjusteVitrina, problemaAjusteVitrina, puedeAjustarEnVitrina, type MotivoVitrina } from '../stock/ajusteVitrina';
import { useRevisionAbierta } from '../revision/acciones';
import type { Revision } from '../revision/modelo';
const PantallaRevision = lazy(() => import('./RevisionInventario').then(m => ({ default: m.PantallaRevision })));
import {
  COL_UBICACION, ETIQUETAS_SUGERIDAS, FILA_ABAJO, FILA_ARRIBA, NOMBRE_TIPO, buscarEspacio, filasDe, idUbicacion, interiorVitrina,
  NOMBRE_LADO, GRUPOS_ESQUINA, puedeSepararLados, resumenSepararLados, TIPOS_FUERA, agregarEsquinaCaja, conLados, esEsquinaCaja, esFueraDelLocal, gruposDe, seEditaComoLugar, tieneEsquinaCaja, rutaEspacio, tiposPermitidos, nuevoId, piezasEnMueble, type EspacioFuera, type Lado, siguienteNombre, totalUbicado, type Espacio, type LugarMueble, type Mueble, type Plano, type TipoEspacio, type UbicacionPieza
} from '../ubicaciones/modelo';
import { deshacerVaciado, useRespaldosVaciado, borrarLugarFuera, descartarDeMas, editarPlano, repartirConteoPlano, vistaPreviaReparto, separarLadosMueble, guardarLugarFuera, moverPiezas, registrarSinAltaVitrina, resolverSinAltaVitrina, resolverTallaVitrina, deshacerTallaVitrina, useTallasPasadas, sumarDeMas, ubicarTallaNueva, ubicacionesDeProducto, useUbicadasDeMas, usePiezasDeEspacio, usePiezasDeMueble, usePlano, vaciarEspacios } from '../ubicaciones/acciones';
import { MOTIVO_ENCONTRADAS, type UbicadaDeMas } from '../ubicaciones/deMas';
import { RecuperarUbicaciones } from './RecuperarUbicaciones';
import { PALABRA_QUITAR, espaciosFaltantes, problemaQuitar, type RespaldoVaciado } from '../ubicaciones/respaldoVaciado';
import { LARGO_TALLA, destinoTalla, esTallaNueva, textoPasarTalla } from '../pagina/tallaNueva';
import { tallaFaltante } from '../pagina/codigoTalla';
import { codigoSinAlta, pareceCodigo, textoSinAlta } from '../pagina/codigoSinAlta';
import { CodigoSinAltaAdmin } from './CodigoSinAltaAdmin';
import { TEXTO_NO_ENCONTRE, escanearParaAgregar } from '../ubicaciones/escanear';
import {
  agregarALista, avisoSinUbicar, cambiarCantidad, elegirVarianteRenglon, guardarLista, guardarListaLocal, leerListaLocal, problemaLista,
  quitarRenglon, textoTotales, totalesLista, type RenglonLista
} from '../ubicaciones/listaEscaneo';
import { BotonCamara } from '../escaner/EscanerQR';
import { BotonLeerFoto } from '../escaner/LeerCodigoFoto';
import { BotonBuscarPorFoto } from './BuscarPorFoto';
import { sonar } from '../caja/sonidos';
import { cargarMiniatura } from '../pagina/fotosProducto';

const normal = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
const pz = (n: number) => `${n} pieza${n === 1 ? '' : 's'}`;

export function Vitrinas({ perfil }: { perfil: PerfilUsuario }) {
  const plano = usePlano(db);
  const catalogo = useCatalogo();
  const productos = catalogo.estado === 'listo' ? catalogo.productos : [];
  const porId = useMemo(() => new Map(productos.map(p => [p.id, p])), [productos]);
  const [muebleId, setMuebleId] = useState<string | null>(null);
  /** Lado elegido del Mueble Morado (la parte de arriba se ve en los dos). */
  const [lado, setLado] = useState<Lado | null>(null);
  const [espacioId, setEspacioId] = useState<string | null>(null);
  const [eligiendo, setEligiendo] = useState<string | null>(null);
  const [editarElegido, setEditar] = useState(false);
  const [aviso, setAviso] = useState<string | null>(null);
  const [resaltar, setResaltar] = useState<{ muebles: Set<string>; espacios: Set<string> } | null>(null);
  /** Editor de un lugar fuera del local: 'nuevo' o el id del lugar. */
  const [lugarFuera, setLugarFuera] = useState<string | null>(null);
  const esAdmin = perfil.rol === 'admin';
  // "Editar distribución" (quitar/agregar muebles, espacios, repisas, renombrar): solo Administración.
  const editar = esAdmin && editarElegido;

  if (plano === 'error') return <p className="error">No se pudo abrir el plano del local. Revisa la conexión.</p>;
  if (!plano) return <p className="muted">Cargando el plano del local…</p>;
  const mueble = plano.muebles.find(m => m.id === muebleId) ?? null;
  const ubic = espacioId ? buscarEspacio(plano, espacioId) : null;

  const abrir = (id: string, l?: Lado) => {
    setEligiendo(l ? `${id}:${l}` : id);
    setTimeout(() => { setMuebleId(id); setLado(l ?? null); setEspacioId(null); setEligiendo(null); }, 230);
  };
  const ladoVisto: Lado | null = mueble && conLados(mueble) ? (lado ?? 'izq') : null;
  const editarP = async (f: (p: Plano) => Plano | string, desc: string) => {
    const e = await editarPlano(db, f, perfil, equipoActual(), desc);
    setAviso(e);
    return e;
  };

  return (
    <div className="vitrinas">
      <div className="vitrinas-barra">
        <nav className="migas" aria-label="Ubicación">
          <button className="miga" onClick={() => { setMuebleId(null); setEspacioId(null); }} disabled={!mueble}>Inventario</button>
          {mueble && <><span aria-hidden="true">›</span><button className="miga" onClick={() => setEspacioId(null)} disabled={!ubic}>{mueble.nombre}{ladoVisto ? ` · ${NOMBRE_LADO[ladoVisto].toLowerCase()}` : ''}</button></>}
          {ubic && <><span aria-hidden="true">›</span><span className="miga actual">{ubic.espacio.nombre}</span></>}
        </nav>
        {esAdmin && <label className="check interruptor-editar"><input type="checkbox" checked={editar} onChange={e => setEditar(e.target.checked)} /> Editar distribución</label>}
      </div>
      {aviso && <p className="error" role="alert">{aviso}</p>}

      {!mueble ? (
        <div className="nivel nivel-local" key="local">
          <DondeEsta productos={productos} plano={plano} onResaltar={setResaltar} onIr={(m, e) => { setMuebleId(m); setLado(buscarEspacio(plano, e)?.espacio.lado ?? null); setEspacioId(e); }} />
          <PlanoLocal plano={plano} eligiendo={eligiendo} resaltar={resaltar?.muebles ?? null} onAbrir={abrir} editar={editar}
            onAgregar={lugar => void editarP(p => {
              const n = p.muebles.filter(m => m.tipo === 'vitrina').length + 1;
              const id = nuevoId('v');
              return { ...p, muebles: [...p.muebles, { id, nombre: `Vitrina ${n}`, tipo: 'vitrina', lugar, espacios: interiorVitrina(id) }] };
            }, 'vitrina nueva')} />
          {esAdmin && plano.conteoViejo && <PasarConteos perfil={perfil} />}
          {esAdmin && <DeshacerQuitados plano={plano} perfil={perfil} />}
          {esAdmin && !tieneEsquinaCaja(plano) && (
            <div className="aviso-esquina">
              <span className="small">Este plano todavía no tiene la Esquina de la caja (muebles junto y bajo la caja) o la Repisa de bustos.</span>
              <button className="btn primario mini" onClick={() => void editarP(agregarEsquinaCaja, 'se agregaron la Esquina de la caja y la Repisa de bustos')}>Agregar Esquina de la caja y Repisa de bustos</button>
            </div>
          )}
          <FueraDelLocal plano={plano} eligiendo={eligiendo} resaltar={resaltar?.muebles ?? null} onAbrir={abrir} esAdmin={esAdmin} onEditar={setLugarFuera} />
          {esAdmin && <UbicadasDeMas perfil={perfil} productos={productos} />}
        </div>
      ) : (
        <div className={`nivel nivel-mueble${ubic ? ' con-panel' : ''}`} key={mueble.id}>
          {ladoVisto && (
            <div className="cambiar-lado" role="group" aria-label="Lado del mueble">
              {(['izq', 'der'] as const).map(l => (
                <button key={l} className={ladoVisto === l ? 'nav-boton activo' : 'nav-boton'} aria-pressed={ladoVisto === l} onClick={() => { setLado(l); setEspacioId(null); }}>{NOMBRE_LADO[l]}</button>
              ))}
            </div>
          )}
          {seEditaComoLugar(mueble) && (
            <div className="fuera-cabeza">
              {esFueraDelLocal(mueble) && <span className="chip">Fuera del local</span>}
              {esAdmin && <button className="btn mini" onClick={() => setLugarFuera(mueble.id)}>{esEsquinaCaja(mueble) ? 'Editar espacios' : 'Editar lugar y espacios'}</button>}
            </div>
          )}
          <InteriorMueble lado={ladoVisto ?? undefined} plano={plano} mueble={mueble} editar={editar && !seEditaComoLugar(mueble)} seleccionado={espacioId} resaltar={resaltar?.espacios ?? null}
            onElegir={id => setEspacioId(id === espacioId ? null : id)} onEditar={editarP} perfil={perfil}
            onBorrado={() => { setMuebleId(null); setEspacioId(null); }} porId={porId} />
          {ubic && (
            <PanelEspacio key={ubic.espacio.id} plano={plano} mueble={ubic.mueble} espacio={ubic.espacio} perfil={perfil} porId={porId} productos={productos}
              onCerrar={() => setEspacioId(null)} onEditar={editarP} onBorrado={() => setEspacioId(null)} />
          )}
        </div>
      )}
      {lugarFuera && (
        <EditorLugarFuera plano={plano} perfil={perfil} lugar={lugarFuera === 'nuevo' ? null : plano.muebles.find(m => m.id === lugarFuera) ?? null}
          onCerrar={() => setLugarFuera(null)}
          onQuitado={() => { setLugarFuera(null); setMuebleId(null); setEspacioId(null); }} />
      )}
    </div>
  );
}

// ------------------------------------------------------------ nivel 1

function PlanoLocal({ plano, eligiendo, resaltar, onAbrir, editar, onAgregar }: {
  plano: Plano; eligiendo: string | null; resaltar: Set<string> | null; onAbrir: (id: string) => void; editar: boolean; onAgregar: (lugar: LugarMueble) => void;
}) {
  const extras = plano.muebles.filter(m => !LUGARES.includes(m.lugar as never) && !esFueraDelLocal(m));
  return (
    <div className="plano-local escena">
      <PlanoIso plano={plano} eligiendo={eligiendo} resaltar={resaltar} onAbrir={onAbrir} editar={editar} onAgregar={onAgregar} />
      {(extras.length > 0 || editar) && (
        <div className="muebles-extra">
          <span className="muted small">Otros muebles</span>
          <div className="muebles-extra-lista">
            {extras.map(m => (
              <button key={m.id} className={`mueble-extra${eligiendo === m.id ? ' eligiendo' : ''}${resaltar?.has(m.id) ? ' resaltado' : ''}`} onClick={() => onAbrir(m.id)}>
                <strong>{m.nombre}</strong><span className="muted small">{pz(piezasEnMueble(plano, m))}</span>
              </button>
            ))}
            {editar && <button className="mueble-extra agregar" onClick={() => onAgregar('extra')}>+ Agregar vitrina</button>}
          </div>
        </div>
      )}
    </div>
  );
}

/** Lugares fuera del local (Oficina, Bodega…): debajo del dibujo de la tienda, no dentro. */
function FueraDelLocal({ plano, eligiendo, resaltar, onAbrir, esAdmin, onEditar }: {
  plano: Plano; eligiendo: string | null; resaltar: Set<string> | null; onAbrir: (id: string) => void; esAdmin: boolean; onEditar: (id: string) => void;
}) {
  const fuera = plano.muebles.filter(esFueraDelLocal);
  if (!fuera.length && !esAdmin) return null;
  return (
    <section className="fuera-del-local" aria-label="Fuera del local">
      <div className="fuera-titulo">
        <h3>Fuera del local</h3>
        <span className="muted small">Misma existencia, otro lugar (no cambia lo que vende la caja).</span>
      </div>
      <div className="muebles-extra-lista">
        {fuera.map(m => (
          <div key={m.id} className={`lugar-fuera${eligiendo === m.id ? ' eligiendo' : ''}${resaltar?.has(m.id) ? ' resaltado' : ''}`}>
            <button className="mueble-extra" onClick={() => onAbrir(m.id)}>
              <strong>{m.nombre}</strong>
              <span className="muted small">{m.espacios.length} espacio{m.espacios.length === 1 ? '' : 's'} · {pz(piezasEnMueble(plano, m))}</span>
            </button>
            {esAdmin && <button className="btn mini" onClick={() => onEditar(m.id)} aria-label={`Editar ${m.nombre}`}>Editar</button>}
          </div>
        ))}
        {esAdmin && <button className="mueble-extra agregar" onClick={() => onEditar('nuevo')}>+ Agregar lugar fuera del local</button>}
      </div>
      {!fuera.length && <p className="muted small">Todavía no hay lugares fuera del local (ej. Oficina con Caja 1, Estante A).</p>}
    </section>
  );
}

/** Crear o cambiar un lugar fuera del local: nombre y espacios. Solo se quita un espacio vacío. */
function EditorLugarFuera({ plano, perfil, lugar, onCerrar, onQuitado }: { plano: Plano; perfil: PerfilUsuario; lugar: Mueble | null; onCerrar: () => void; onQuitado: () => void }) {
  const [nombre, setNombre] = useState(lugar?.nombre ?? '');
  const tipos = lugar ? tiposPermitidos(lugar) : TIPOS_FUERA;
  const esquina = !!lugar && esEsquinaCaja(lugar);
  const conGrupo = lugar?.lugar === 'caja';
  const [espacios, setEspacios] = useState<EspacioFuera[]>(lugar ? lugar.espacios.map(e => ({ id: e.id, nombre: e.nombre, tipo: tipos.includes(e.tipo) ? e.tipo : tipos[0], ...(e.grupo ? { grupo: e.grupo } : {}) })) : [{ nombre: 'Caja 1', tipo: 'caja' }]);
  const [error, setError] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const piezasDe = (id?: string) => (id ? plano.conteo[id] ?? 0 : 0);
  const cambiar = (i: number, x: Partial<EspacioFuera>) => setEspacios(l => l.map((e, k) => (k === i ? { ...e, ...x } : e)));
  const guardar = async () => {
    setEnviando(true);
    const e = await guardarLugarFuera(db, { id: lugar?.id, nombre, espacios }, perfil, equipoActual(), plano);
    setEnviando(false);
    if (e) setError(e); else onCerrar();
  };
  return (
    <MarcoModal titulo={lugar ? `Editar ${lugar.nombre}` : 'Agregar lugar fuera del local'} onCerrar={onCerrar} clase="modal-lugar-fuera" sinConfirmarGuardar>
      <p className="muted small">{esquina ? `Espacios de ${lugar!.nombre}. Solo dicen dónde está la pieza: no cambian existencias ni lo que vende la caja.` : 'Un lugar fuera del local (ej. Oficina) es parte de la misma existencia: solo dice dónde está la pieza. No cambia existencias ni lo que vende la caja.'}</p>
      <label className="campo"><span>Nombre del lugar</span><input value={nombre} onChange={e => setNombre(e.target.value)} placeholder="Ej. Oficina" /></label>
      <h3>Espacios</h3>
      <ul className="lista-espacios-fuera">
        {espacios.map((e, i) => {
          const n = piezasDe(e.id);
          return (
            <li key={e.id ?? `nuevo-${i}`} className={`espacio-fuera-fila${conGrupo ? ' con-grupo' : ''}`}>
              <input value={e.nombre} onChange={x => cambiar(i, { nombre: x.target.value })} aria-label={`Nombre del espacio ${i + 1}`} placeholder="Ej. Caja 1, Estante A" />
              <select value={e.tipo} onChange={x => cambiar(i, { tipo: x.target.value as TipoEspacio })} aria-label={`Tipo del espacio ${i + 1}`}>
                {tipos.map(t => <option key={t} value={t}>{NOMBRE_TIPO[t]}</option>)}
              </select>
              {conGrupo && (
                <select value={e.grupo ?? GRUPOS_ESQUINA[0]} onChange={x => cambiar(i, { grupo: x.target.value })} aria-label={`Grupo del espacio ${i + 1}`} disabled={!!e.id}>
                  {GRUPOS_ESQUINA.map(g => <option key={g} value={g}>{g}</option>)}
                </select>
              )}
              {n > 0 ? <span className="muted small" title="Muévelas a otro lugar para poder quitarlo">{pz(n)}</span>
                : <button type="button" className="btn mini peligro" onClick={() => setEspacios(l => l.filter((_, k) => k !== i))} aria-label={`Quitar ${e.nombre || 'espacio'}`}>Quitar</button>}
            </li>
          );
        })}
      </ul>
      <button type="button" className="btn mini" onClick={() => setEspacios(l => [...l, conGrupo ? { nombre: `Compartimento ${l.length + 1}`, tipo: 'compartimento', grupo: GRUPOS_ESQUINA[0] } : esquina ? { nombre: `Busto ${l.length + 1}`, tipo: 'busto' } : { nombre: `Caja ${l.length + 1}`, tipo: 'caja' }])}>+ Agregar espacio</button>
      {error && <p className="error" role="alert">{error}</p>}
      <AccionesModal>
        {lugar && !esquina && <button type="button" className="btn peligro" disabled={enviando} onClick={async () => {
          if (!window.confirm(`¿Quitar ${lugar.nombre}? Solo se puede si todos sus espacios están vacíos.`)) return;
          setEnviando(true);
          const e = await borrarLugarFuera(db, lugar.id, perfil, equipoActual(), plano);
          setEnviando(false);
          if (e) setError(e); else onQuitado();
        }}>Quitar lugar</button>}
        <button type="button" className="btn primario" disabled={enviando} onClick={() => void guardar()}>{lugar ? 'Guardar cambios' : 'Agregar lugar'}</button>
      </AccionesModal>
    </MarcoModal>
  );
}

/** "¿Dónde está?": busca una pieza y resalta dónde hay. */
function DondeEsta({ productos, plano, onResaltar, onIr }: {
  productos: Producto[]; plano: Plano; onResaltar: (r: { muebles: Set<string>; espacios: Set<string> } | null) => void; onIr: (mueble: string, espacio: string) => void;
}) {
  const [q, setQ] = useState('');
  const [elegido, setElegido] = useState<Producto | null>(null);
  const [lugares, setLugares] = useState<{ espacio: string; varianteId: string; n: number }[] | null>(null);
  const resultados = useMemo(() => {
    const t = normal(q);
    if (t.length < 2 || elegido) return [];
    return productos.filter(p => normal(`${p.nombre} ${p.nombreNoem} ${textoCodigos(p)}`).includes(t)).slice(0, 8);
  }, [q, productos, elegido]);
  async function elegir(p: Producto) {
    setElegido(p); setQ(p.nombre); setLugares(null);
    const us = await ubicacionesDeProducto(db, p.id);
    const ls = us.flatMap(u => Object.entries(u.lugares).map(([espacio, n]) => ({ espacio, varianteId: u.varianteId, n: Number(n) || 0 }))).filter(x => x.n > 0 && buscarEspacio(plano, x.espacio));
    setLugares(ls);
    onResaltar({
      muebles: new Set(ls.flatMap(x => { const b = buscarEspacio(plano, x.espacio)!; return b.espacio.lado ? [b.mueble.id, `${b.mueble.id}:${b.espacio.lado}`] : b.espacio.tipo === 'zona' && conLados(b.mueble) ? [b.mueble.id, `${b.mueble.id}:izq`, `${b.mueble.id}:der`] : [b.mueble.id]; })),
      espacios: new Set(ls.map(x => x.espacio))
    });
  }
  const limpiar = () => { setQ(''); setElegido(null); setLugares(null); onResaltar(null); setAviso(null); };
  const [aviso, setAviso] = useState<string | null>(null);
  /** Código de la cámara o del lector de mano (Enter): elige la pieza y muestra dónde está. */
  function escanear(texto: string) {
    const r = escanearParaAgregar(productos, texto, null);
    if (r.tipo === 'no_encontrado') { setQ(texto.trim()); setAviso(TEXTO_NO_ENCONTRE); sonar('error'); return; }
    setAviso(null); sonar('aceptado');
    void elegir(r.producto);
  }
  return (
    <div className="donde-esta">
      <div className="campo-escaneo">
        <BotonCamara titulo="¿Dónde está? Escanea la etiqueta" etiqueta="Escanear la etiqueta para saber dónde está" onCodigo={escanear} />
        <input type="search" enterKeyHint="search" value={q} onChange={e => { setQ(e.target.value); setAviso(null); if (elegido) { setElegido(null); setLugares(null); onResaltar(null); } }}
          onKeyDown={e => { if (e.key === 'Enter' && q.trim()) { e.preventDefault(); escanear(q); } }}
          placeholder="¿Dónde está una pieza? Nombre, NOEM o código" aria-label="Buscar dónde está una pieza" />
      </div>
      {aviso && <p className="nota-apartado small" role="status">{aviso}. Busca por nombre.</p>}
      {resultados.length > 0 && (
        <ul className="resultados-donde">
          {resultados.map(p => <li key={p.id}><button className="btn izq ancho" onClick={() => void elegir(p)}><Miniatura producto={p} className="mini-vit" /> <span><strong>{p.nombre}</strong> <span className="muted small">{p.codigo}</span></span></button></li>)}
        </ul>
      )}
      {elegido && lugares && (
        <div className="lugares-pieza">
          {lugares.length ? lugares.map((l, i) => {
            const x = buscarEspacio(plano, l.espacio)!;
            const v = elegido.variantes.find(y => y.id === l.varianteId);
            return <button key={i} className="chip-lugar" onClick={() => onIr(x.mueble.id, l.espacio)}>{rutaEspacio(x.mueble, x.espacio)}{v && etiquetaVariante(v) !== 'Única' ? ` · ${etiquetaVariante(v)}` : ''}: <strong>{l.n}</strong></button>;
          }) : <span className="muted small">{elegido.nombre} no está ubicada en ninguna vitrina todavía.</span>}
          <button className="btn mini" onClick={limpiar}>Limpiar</button>
        </div>
      )}
    </div>
  );
}

// ------------------------------------------------------------ nivel 2

export function InteriorMueble({ plano, mueble, editar, seleccionado, resaltar, onElegir, onEditar, perfil, onBorrado, porId, lado: ladoVisto }: {
  lado?: Lado; plano: Plano; mueble: Mueble; editar: boolean; seleccionado: string | null; resaltar: Set<string> | null; onElegir: (id: string) => void; porId: Map<string, Producto>;
  onEditar: (f: (p: Plano) => Plano | string, desc: string) => Promise<string | null>; perfil: PerfilUsuario; onBorrado: () => void;
}) {
  const [nombre, setNombre] = useState(mueble.nombre);
  const [borrar, setBorrar] = useState(false);
  const [separar, setSeparar] = useState(false);
  const [recuperar, setRecuperar] = useState(false);
  useEffect(() => setNombre(mueble.nombre), [mueble.nombre]);
  const filas = filasDe(mueble);
  const tipoRepisa: TipoEspacio = mueble.tipo === 'mueble' ? 'compartimento' : 'charola';
  const agregar = (tipo: TipoEspacio, fila: number, lado?: Lado) => void onEditar(p => cambiarMueble(p, mueble.id, m => ({
    ...m, espacios: [...m.espacios, { id: nuevoId('e'), nombre: siguienteNombre(m, tipo, lado), tipo, fila, ...(lado ? { lado } : {}) }]
  })), `${NOMBRE_TIPO[tipo].toLowerCase()} nueva en ${mueble.nombre}${lado ? ` (${NOMBRE_LADO[lado].toLowerCase()})` : ''}`);
  const enEspacios = usePiezasDeMueble(db, mueble.espacios.map(e => e.id));
  const boton = (e: Espacio) => (
    <BotonEspacio key={e.id} e={e} n={plano.conteo[e.id] ?? 0} sel={seleccionado === e.id} res={resaltar?.has(e.id)} onClick={() => onElegir(e.id)}
      fotos={(enEspacios.get(e.id) ?? []).flatMap(id => { const p = porId.get(id); return p ? [p] : []; })} />
  );
  const piezasVistas = ladoVisto ? mueble.espacios.filter(e => !e.lado || e.lado === ladoVisto).reduce((s, e) => s + (plano.conteo[e.id] ?? 0), 0) : null;
  /** Repisas de todo el mueble o de un lado (Mueble Morado). */
  const repisasDe = (lado?: Lado) => {
    const repisas = filasDe(mueble, lado).filter(f => f.fila !== FILA_ARRIBA && f.fila !== FILA_ABAJO);
    return (
      <>
        {repisas.map((f, i) => {
          // En las vitrinas, cada piso de vidrio también es un lugar (con o sin charolas encima).
          const vidrio = f.espacios.find(e => e.tipo === 'vidrio');
          const encima = f.espacios.filter(e => e.tipo !== 'vidrio');
          return (
            <div key={f.fila} className={`piso${vidrio ? ' de-vidrio' : ''}${encima.length ? '' : ' sin-charolas'}`} style={{ ['--escalon' as string]: String(repisas.length - 1 - i) }}>
              {(encima.length > 0 || editar) && (
                <div className="repisa" style={{ gridTemplateColumns: `repeat(${encima.length + (editar ? 1 : 0)}, minmax(0, 1fr))` }}>
                  {encima.map(boton)}
                  {editar && <button className="agregar-espacio" onClick={() => agregar(encima[0]?.tipo ?? tipoRepisa, f.fila, lado)} aria-label="Agregar una charola a este piso">+</button>}
                </div>
              )}
              {vidrio && boton(vidrio)}
            </div>
          );
        })}
        {editar && <button className="agregar-espacio repisa-nueva" onClick={() => agregar(tipoRepisa, Math.max(-1, ...repisas.map(r => r.fila)) + 1, lado)}>+ Repisa</button>}
      </>
    );
  };
  const piezas = piezasEnMueble(plano, mueble);
  // Esquina de la caja (por grupo) y Repisa de bustos (un solo grupo sin título).
  const conGrupos = mueble.espacios.some(e => e.grupo) || mueble.lugar === 'bustos';
  const tituloGrupo = (g: string) => g || (mueble.espacios.some(e => e.grupo) ? 'Otros espacios' : null);
  return (
    <section className="interior" aria-label={mueble.nombre}>
      <div className="interior-cabeza">
        {editar ? (
          <form className="en-linea" onSubmit={e => { e.preventDefault(); if (nombre.trim() && nombre.trim() !== mueble.nombre) void onEditar(p => cambiarMueble(p, mueble.id, m => ({ ...m, nombre: nombre.trim() })), `${mueble.nombre} se llama ahora ${nombre.trim()}`); }}>
            <input value={nombre} onChange={e => setNombre(e.target.value)} aria-label="Nombre del mueble" data-sin-confirmar />
            <button className="btn mini" type="submit">Renombrar</button>
            <button className="btn mini peligro" type="button" onClick={() => setBorrar(true)}>Quitar mueble</button>
          </form>
        ) : <h2>{mueble.nombre}{ladoVisto ? ` · ${NOMBRE_LADO[ladoVisto].toLowerCase()}` : ''} <span className="muted small">· {pz(piezasVistas ?? piezas)}</span></h2>}
        <span className="leyenda"><span className="punto punto-lleno" /> con artículos <span className="punto punto-vacio" /> vacío</span>
        {perfil.rol === 'admin' && <button type="button" className="btn mini" onClick={() => setRecuperar(true)}>Recuperar ubicaciones desde la bitácora</button>}
      </div>
      {/* Plano viejo (antes de los dos lados): los dos lados abrían lo mismo. Solo Administración lo separa. */}
      {editar && perfil.rol === 'admin' && puedeSepararLados(mueble) && (
        <div className="aviso-separar-lados">
          <span className="small">Este mueble todavía no tiene lado izquierdo y derecho: los dos lados del dibujo abren lo mismo.</span>
          <button className="btn" onClick={() => setSeparar(true)}>Separar lado izquierdo y derecho</button>
        </div>
      )}
      {recuperar && <RecuperarUbicaciones plano={plano} mueble={mueble} productos={[...porId.values()]} perfil={perfil} onCerrar={() => setRecuperar(false)} />}
      {separar && <SepararLados plano={plano} mueble={mueble} perfil={perfil} onCerrar={() => setSeparar(false)} />}

      {conGrupos ? (
        <div className="mueble-int grupos">
          {gruposDe(mueble).map(g => (
            <section key={g.grupo} className="grupo-mueble" aria-label={tituloGrupo(g.grupo) ?? mueble.nombre}>
              {tituloGrupo(g.grupo) && <h3 className="grupo-titulo">{tituloGrupo(g.grupo)} <span className="muted small">· {pz(g.espacios.reduce((s, e) => s + (plano.conteo[e.id] ?? 0), 0))}</span></h3>}
              {filasDe({ ...mueble, espacios: g.espacios }).map(f => (
                <div key={f.fila} className={`grupo-fila${f.espacios.every(e => e.tipo === 'busto') ? ' de-bustos' : ''}`} style={{ gridTemplateColumns: `repeat(${f.espacios.length}, minmax(0, 1fr))` }}>
                  {f.espacios.map(boton)}
                </div>
              ))}
            </section>
          ))}
        </div>
      ) : (
      <div className={`mueble-int ${mueble.tipo}${ladoVisto ? ` lado-${ladoVisto}` : ''}`}>
        {(filas.some(f => f.fila === FILA_ARRIBA) || editar) && (
          <div className="fila-arriba">
            {filas.find(f => f.fila === FILA_ARRIBA)?.espacios.map(boton)}
            {editar && <button className="agregar-espacio" onClick={() => agregar('zona', FILA_ARRIBA)}>+ Zona arriba</button>}
          </div>
        )}
        {conLados(mueble) ? (
          <div className="lado" role="group" aria-label={NOMBRE_LADO[ladoVisto ?? 'izq']}>
            <span className="lado-titulo">{NOMBRE_LADO[ladoVisto ?? 'izq']}</span>
            {repisasDe(ladoVisto ?? 'izq')}
          </div>
        ) : repisasDe()}
        {(filas.some(f => f.fila === FILA_ABAJO) || (editar && mueble.tipo === 'vitrina')) && (
          <div className="fila-cajas">
            {filas.find(f => f.fila === FILA_ABAJO)?.espacios.map(boton)}
            {editar && <button className="agregar-espacio" onClick={() => agregar('caja', FILA_ABAJO)}>+ Caja</button>}
          </div>
        )}
      </div>
      )}
      {!seleccionado && <p className="muted small centro">Toca una charola, el vidrio de un piso, una caja o un espacio para ver sus artículos.</p>}
      {borrar && (
        <Reasignar plano={plano} titulo={`Quitar ${mueble.nombre}`} quitar={mueble.espacios.map(e => e.id)} perfil={perfil}
          texto={`Se quita ${mueble.nombre} del plano. Los artículos NO se borran del inventario.`}
          onCerrar={() => setBorrar(false)}
          onListo={async () => {
            const e = await onEditar(p => ({ ...p, muebles: p.muebles.filter(m => m.id !== mueble.id) }), `se quitó ${mueble.nombre}`);
            if (!e) onBorrado();
            setBorrar(false);
          }} />
      )}
    </section>
  );
}

/**
 * El plano todavía guarda el conteo de piezas por espacio (formato viejo): Admin
 * lo pasa a cada mueble. Vista previa con totales antes = después.
 */
function PasarConteos({ perfil }: { perfil: PerfilUsuario }) {
  const [vista, setVista] = useState<Awaited<ReturnType<typeof vistaPreviaReparto>> | null>(null);
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const r = vista && typeof vista !== 'string' ? vista : null;
  return (
    <div className="aviso-esquina">
      <span className="small">Las piezas por espacio todavía se guardan dentro del plano. Pásalas a cada mueble para que varios aparatos puedan guardar a la vez sin chocar.</span>
      <button className="btn primario mini" onClick={async () => setVista(await vistaPreviaReparto(db))}>Pasar conteos a su lugar</button>
      {vista && (
        <MarcoModal titulo="Pasar conteos a su lugar" onCerrar={() => setVista(null)} enviando={enviando} sinConfirmarGuardar
          onEnviar={async e => {
            e.preventDefault();
            setEnviando(true); setError(null);
            const err = await repartirConteoPlano(db, perfil, equipoActual());
            setEnviando(false);
            if (err) return setError(err);
            setVista(null);
          }}>
          {typeof vista === 'string' ? <p className="error" role="alert">{vista}</p> : (
            <>
              <p><strong>Antes: {pz(r!.antes)}</strong> · <strong>Después: {pz(r!.despues)}</strong> {r!.antes === r!.despues ? <span className="chip ok">cuadra</span> : <span className="chip pendiente">no cuadra</span>}</p>
              <div className="tabla-scroll">
                <table className="tabla">
                  <thead><tr><th>Mueble</th><th className="num">Antes</th><th className="num">Después</th></tr></thead>
                  <tbody>{r!.porMueble.filter(m => m.antes || m.despues).map(m => <tr key={m.muebleId}><td>{m.nombre}</td><td className="num">{m.antes}</td><td className="num">{m.despues}</td></tr>)}</tbody>
                </table>
              </div>
              {r!.huerfanas.length > 0 && <p className="nota-apartado small">{pz(r!.huerfanas.reduce((s, h) => s + h.n, 0))} anotadas en espacios que ya no existen en el plano (hoy tampoco se ven): se quedan solo en el respaldo.</p>}
              <p className="muted small">El conteo viejo se guarda como respaldo dentro del plano; nada se borra del inventario ni de la ubicación de las piezas.</p>
            </>
          )}
          {error && <p className="error" role="alert">{error}</p>}
          <AccionesModal>
            <button type="button" className="btn" onClick={() => setVista(null)}>Cancelar</button>
            <button type="submit" className="btn primario" disabled={enviando || !r || r.antes !== r.despues}>{enviando ? 'Guardando…' : 'Pasar conteos'}</button>
          </AccionesModal>
        </MarcoModal>
      )}
    </div>
  );
}

/** Vista previa y confirmación de "Separar lado izquierdo y derecho" (Mueble Morado viejo). */
function SepararLados({ plano, mueble, perfil, onCerrar }: { plano: Plano; mueble: Mueble; perfil: PerfilUsuario; onCerrar: () => void }) {
  const r = resumenSepararLados(plano, mueble);
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <MarcoModal titulo={`Separar ${mueble.nombre}`} onCerrar={onCerrar} enviando={enviando} sinConfirmarGuardar
      onEnviar={async e => {
        e.preventDefault();
        setEnviando(true); setError(null);
        const err = await separarLadosMueble(db, mueble.id, perfil, equipoActual(),
          `${mueble.nombre}: se separó en lado izquierdo (${r.izquierda} espacios de siempre, ${pz(r.piezasIzquierda)}) y lado derecho (${r.derecha} espacios nuevos, vacíos); la parte de arriba queda compartida`);
        setEnviando(false);
        if (err) return setError(err);
        onCerrar();
      }}>
      <ul className="vista-separar">
        <li><strong>Arriba:</strong> compartida.</li>
        <li><strong>Izquierda:</strong> {r.izquierda} espacios (con {pz(r.piezasIzquierda)}, se quedan).</li>
        <li><strong>Derecha:</strong> {r.derecha} espacios nuevos, vacíos.</li>
      </ul>
      <p className="nota-apartado small">Las piezas ya ubicadas quedan en el lado izquierdo; si estaban del derecho, muévelas con Mover.</p>
      {error && <p className="error" role="alert">{error}</p>}
      <AccionesModal>
        <button type="button" className="btn" onClick={onCerrar}>Cancelar</button>
        <button type="submit" className="btn primario" disabled={enviando}>{enviando ? 'Guardando…' : 'Separar los dos lados'}</button>
      </AccionesModal>
    </MarcoModal>
  );
}

function BotonEspacio({ e, n, sel, res, fotos, onClick }: { e: Espacio; n: number; sel: boolean; res?: boolean; fotos: Producto[]; onClick: () => void }) {
  // Charola de terciopelo, cajón de madera, hueco del Mueble Morado o vidrio de arriba, con las fotos de lo que hay.
  const piezas = fotos.slice(0, e.tipo === 'caja' ? 0 : e.tipo === 'vidrio' ? 6 : 3);
  return (
    <button className={`espacio ${e.tipo}${n > 0 ? ' lleno' : ' vacio'}${sel ? ' seleccionado' : ''}${res ? ' resaltado' : ''}`} onClick={onClick} aria-pressed={sel} aria-label={`${e.nombre}${e.etiqueta ? ` (${e.etiqueta})` : ''}, ${n ? pz(n) : 'vacío'}`}>
      <span className="espacio-cosa" aria-hidden="true">
        <span className="espacio-fondo">
          {piezas.map(p => <Miniatura key={p.id} producto={p} className="pieza-mini" />)}
          {fotos.length > piezas.length && e.tipo !== 'caja' && <span className="pieza-mas">+{fotos.length - piezas.length}</span>}
        </span>
        {e.tipo === 'caja' && <span className="jaladera" />}
        <span className={`estado-punto${n > 0 ? ' si' : ''}`} />
      </span>
      <span className="espacio-rotulo">
        <strong>{e.nombre}</strong>
        {e.etiqueta && <span className="espacio-etiqueta">{e.etiqueta}</span>}
        <span className="espacio-cuenta">{n ? pz(n) : 'vacío'}</span>
      </span>
    </button>
  );
}

/**
 * Nombre, tipo y etiqueta de un espacio. Con la etiqueta vacía se QUITA la
 * propiedad (Firestore no acepta valores undefined: antes salía "No se pudo guardar").
 */
export function conDatosDeEspacio(x: Espacio, datos: { nombre: string; tipo: TipoEspacio; etiqueta: string }): Espacio {
  const { etiqueta: _sin, ...resto } = x;
  const etiqueta = datos.etiqueta.trim();
  return { ...resto, nombre: datos.nombre.trim(), tipo: datos.tipo, ...(etiqueta ? { etiqueta } : {}) };
}

export const LARGO_NOMBRE_ESPACIO = 40;
const sinAcentos = (t: string) => t.trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ');

/**
 * Nombre y etiqueta de un espacio (Staff, Encargado y Admin). El tipo solo lo
 * cambia Administración (`puedeTipo`). Error si falta el nombre, si pasa de 40
 * caracteres o si ya hay otro espacio con ese nombre en el mismo mueble.
 */
export function renombrarEspacio(p: Plano, espacioId: string, datos: { nombre: string; etiqueta: string; tipo?: TipoEspacio }, puedeTipo: boolean): Plano | string {
  const nombre = datos.nombre.trim().replace(/\s+/g, ' ');
  const etiqueta = datos.etiqueta.trim();
  if (!nombre) return 'Escribe el nombre del espacio.';
  if (nombre.length > LARGO_NOMBRE_ESPACIO) return `El nombre puede tener hasta ${LARGO_NOMBRE_ESPACIO} caracteres.`;
  if (etiqueta.length > LARGO_NOMBRE_ESPACIO) return `La etiqueta puede tener hasta ${LARGO_NOMBRE_ESPACIO} caracteres.`;
  const mueble = p.muebles.find(m => m.espacios.some(e => e.id === espacioId));
  const actual = mueble?.espacios.find(e => e.id === espacioId);
  if (!mueble || !actual) return 'Ese espacio ya no existe.';
  if (mueble.espacios.some(e => e.id !== espacioId && sinAcentos(e.nombre) === sinAcentos(nombre))) return `Ya hay un espacio llamado ${nombre} en ${mueble.nombre}`;
  const tipo = puedeTipo && datos.tipo ? datos.tipo : actual.tipo;
  return cambiarEspacio(p, espacioId, x => conDatosDeEspacio(x, { nombre, etiqueta, tipo }));
}

/** Bitácora: "{mueble} › {nombre viejo}: nombre/etiqueta → {nombre nuevo}". "Recuperar ubicaciones" lo usa para seguir espacios renombrados: no cambiar. */
export const textoRenombreEspacio = (mueble: string, viejo: string, nuevo: string) => `${mueble} › ${viejo}: nombre/etiqueta${nuevo.trim() !== viejo ? ` → ${nuevo.trim()}` : ''}`;

const cambiarMueble = (p: Plano, id: string, f: (m: Mueble) => Mueble): Plano => ({ ...p, muebles: p.muebles.map(m => (m.id === id ? f(m) : m)) });
const cambiarEspacio = (p: Plano, id: string, f: (e: Espacio) => Espacio): Plano => ({ ...p, muebles: p.muebles.map(m => ({ ...m, espacios: m.espacios.map(e => (e.id === id ? f(e) : e)) })) });

// ------------------------------------------------------------ nivel 3

export function PanelEspacio({ plano, mueble, espacio, perfil, porId, productos, onCerrar, onEditar, onBorrado }: {
  plano: Plano; mueble: Mueble; espacio: Espacio; perfil: PerfilUsuario; porId: Map<string, Producto>; productos: Producto[];
  onCerrar: () => void; onEditar: (f: (p: Plano) => Plano | string, desc: string) => Promise<string | null>; onBorrado: () => void;
}) {
  const piezas = usePiezasDeEspacio(db, espacio.id);
  const [datos, setDatos] = useState({ nombre: espacio.nombre, etiqueta: espacio.etiqueta ?? '', tipo: espacio.tipo });
  const [agregando, setAgregando] = useState(false);
  const [mover, setMover] = useState<{ u: UbicacionPieza; modo: 'mover' | 'retirar' } | null>(null);
  const [ver, setVer] = useState<Producto | null>(null);
  // "Existencia" (solo Admin): ajustar la existencia desde aquí; con revisión abierta, se sugiere el reporte.
  const [ajustar, setAjustar] = useState<UbicacionPieza | null>(null);
  const [reporte, setReporte] = useState(false);
  const revision = useRevisionAbierta(db);
  const [borrar, setBorrar] = useState(false);
  const [destello, setDestello] = useState<string | null>(null);
  const cambiado = datos.nombre.trim() !== espacio.nombre || datos.etiqueta.trim() !== (espacio.etiqueta ?? '') || datos.tipo !== espacio.tipo;
  const guardarDatos = async () => {
    setErrorDatos(null);
    const prueba = renombrarEspacio(plano, espacio.id, datos, puedeTipo);
    if (typeof prueba === 'string') return setErrorDatos(prueba);
    const e = await onEditar(p => renombrarEspacio(p, espacio.id, datos, puedeTipo), textoRenombreEspacio(mueble.nombre, espacio.nombre, datos.nombre.trim().replace(/\s+/g, ' ')));
    if (e) setErrorDatos(e); else listo('Guardado.');
  };
  const n = plano.conteo[espacio.id] ?? 0;
  const listo = (msg: string) => { setDestello(msg); setTimeout(() => setDestello(null), 2600); };
  // Lugar fuera del local: solo Admin cambia sus espacios, y solo se quita uno vacío.
  const fuera = seEditaComoLugar(mueble);
  // Nombre y etiqueta: Staff, Encargado y Admin. El tipo: solo Administración.
  const puedeTipo = perfil.rol === 'admin';
  const [errorDatos, setErrorDatos] = useState<string | null>(null);
  const conPiezas = n > 0 || (piezas?.length ?? 0) > 0;

  return (
    <aside className="panel-espacio" aria-label={`Artículos de ${espacio.nombre}`}>
      <div className="panel-cabeza">
        <div>
          <span className="muted small">{mueble.nombre}{espacio.lado ? ` · ${NOMBRE_LADO[espacio.lado]}` : ''} · {NOMBRE_TIPO[espacio.tipo]}</span>
          <h2>{espacio.nombre}</h2>
          {espacio.etiqueta && <span className="espacio-etiqueta">{espacio.etiqueta}</span>}
        </div>
        <button className="btn" onClick={onCerrar} aria-label="Cerrar panel">Cerrar</button>
      </div>
      <form className="panel-datos" onSubmit={e => { e.preventDefault(); void guardarDatos(); }}>
        <label className="campo"><span>Nombre</span><input value={datos.nombre} maxLength={LARGO_NOMBRE_ESPACIO} onChange={e => { setDatos(d => ({ ...d, nombre: e.target.value })); setErrorDatos(null); }} data-sin-confirmar /></label>
        <label className="campo"><span>Etiqueta</span><input value={datos.etiqueta} maxLength={LARGO_NOMBRE_ESPACIO} onChange={e => { setDatos(d => ({ ...d, etiqueta: e.target.value })); setErrorDatos(null); }} list="etiquetas-espacio" placeholder="Ej. Anillos, Exhibidor, Bolsas" data-sin-confirmar /></label>
        <datalist id="etiquetas-espacio">{ETIQUETAS_SUGERIDAS.map(x => <option key={x} value={x} />)}</datalist>
        {puedeTipo && <label className="campo"><span>Tipo</span>
          <select value={datos.tipo} onChange={e => setDatos(d => ({ ...d, tipo: e.target.value as TipoEspacio }))} data-sin-confirmar>
            {(Object.keys(NOMBRE_TIPO) as TipoEspacio[]).map(t => <option key={t} value={t}>{NOMBRE_TIPO[t]}</option>)}
          </select>
        </label>}
        {cambiado && <button className="btn mini primario" type="submit" disabled={!datos.nombre.trim()}>Guardar nombre</button>}
        {errorDatos && <p className="error small" role="alert">{errorDatos}</p>}
      </form>
      {destello && <p className="aviso-ok destello" role="status">{destello}</p>}

      <div className="panel-articulos-cabeza">
        <h3>Artículos <span className="muted small">· {pz(n)}</span></h3>
        <button className="btn primario mini" onClick={() => setAgregando(true)}>+ Agregar artículo</button>
      </div>
      {piezas === null ? <p className="muted small">Cargando…</p> : !piezas.length ? (
        <p className="muted vacio">Este espacio está vacío.</p>
      ) : (
        <ul className="articulos-espacio">
          {piezas.map(u => (
            <ArticuloEspacio key={idUbicacion(u.productoId, u.varianteId)} u={u} espacio={espacio} producto={porId.get(u.productoId)} perfil={perfil}
              onVer={setVer} onMover={modo => setMover({ u, modo })} onExistencia={() => setAjustar(u)} />
          ))}
        </ul>
      )}
      <div className="panel-pie">
        {!fuera ? perfil.rol === 'admin' && <button className="btn mini peligro" onClick={() => setBorrar(true)}>Quitar este espacio</button>
          : perfil.rol === 'admin' && (conPiezas
            ? <span className="muted small">Para quitar {espacio.nombre}, primero mueve sus piezas a otro lugar.</span>
            : <button className="btn mini peligro" onClick={() => {
              if (!window.confirm(`¿Quitar ${espacio.nombre} de ${mueble.nombre}?`)) return;
              void guardarLugarFuera(db, { id: mueble.id, nombre: mueble.nombre, espacios: mueble.espacios.filter(x => x.id !== espacio.id).map(x => ({ id: x.id, nombre: x.nombre, tipo: x.tipo, ...(x.grupo ? { grupo: x.grupo } : {}) })) }, perfil, equipoActual(), plano)
                .then(e => { if (e) listo(e); else onBorrado(); });
            }}>Quitar este espacio</button>)}
      </div>

      {agregando && <AgregarArticulo espacio={espacio} mueble={mueble} productos={productos} perfil={perfil} onCerrar={() => setAgregando(false)} onListo={m => { setAgregando(false); listo(m); }} />}
      {mover && <MoverArticulo plano={plano} espacio={espacio} u={mover.u} modo={mover.modo} producto={porId.get(mover.u.productoId) ?? null} perfil={perfil} onCerrar={() => setMover(null)} onListo={m => { setMover(null); listo(m); }} />}
      {ver && <VerArticulo producto={ver} plano={plano} onCerrar={() => setVer(null)} />}
      {ajustar && (() => {
        const p = porId.get(ajustar.productoId);
        const v = p?.variantes.find(x => x.id === ajustar.varianteId);
        if (!p || !v) return null;
        return <AjustarExistencia producto={p} varianteId={v.id} ubicadas={totalUbicado(ajustar)} ruta={rutaEspacio(mueble, espacio)} perfil={perfil}
          revision={revision ?? null} onIrReporte={() => { setAjustar(null); setReporte(true); }}
          onCerrar={() => setAjustar(null)} onListo={m => { setAjustar(null); listo(m); }} />;
      })()}
      {reporte && revision && (
        <Suspense fallback={<p className="muted" role="status">Abriendo el reporte…</p>}>
          <PantallaRevision perfil={perfil} plano={plano} revision={revision} vistaInicial="reporte" onSalir={() => setReporte(false)} />
        </Suspense>
      )}
      {borrar && (
        <Reasignar plano={plano} titulo={`Quitar ${espacio.nombre}`} quitar={[espacio.id]} perfil={perfil}
          texto={`Se quita ${espacio.nombre} de ${mueble.nombre}. Los artículos NO se borran del inventario.`}
          onCerrar={() => setBorrar(false)}
          onListo={async () => {
            const e = await onEditar(p => cambiarMueble(p, mueble.id, m => ({ ...m, espacios: m.espacios.filter(x => x.id !== espacio.id) })), `se quitó ${mueble.nombre} › ${espacio.nombre}`);
            setBorrar(false);
            if (!e) onBorrado();
          }} />
      )}
    </aside>
  );
}

/** Un artículo del espacio: foto, cuántas hay aquí y (solo Admin) la existencia. */
export function ArticuloEspacio({ u, espacio, producto: p, perfil, onVer, onMover, onExistencia }: {
  u: UbicacionPieza; espacio: Espacio; producto?: Producto; perfil: PerfilUsuario;
  onVer: (p: Producto) => void; onMover: (modo: 'mover' | 'retirar') => void; onExistencia: () => void;
}) {
  const v = p?.variantes.find(x => x.id === u.varianteId);
  const aqui = Number(u.lugares[espacio.id]) || 0;
  const existencia = v?.stock ?? 0;
  const ubicadas = totalUbicado(u);
  return (
    <li className="articulo-espacio">
      <Miniatura producto={p} className="mini-vit" />
      <div className="articulo-texto">
        <strong>{p?.nombre ?? 'Artículo que ya no está en el inventario'}</strong>
        <span className="muted small">{[p?.codigo, v && etiquetaVariante(v) !== 'Única' ? etiquetaVariante(v) : ''].filter(Boolean).join(' · ')}</span>
        <span className="small">Aquí: <strong>{aqui}</strong>{perfil.rol === 'admin' ? ` · existencia total: ${existencia}${existencia - ubicadas > 0 ? ` · sin ubicar: ${existencia - ubicadas}` : ''}` : ''}</span>
        {perfil.rol === 'admin' && ubicadas > existencia && <span className="chip pendiente">Hay {ubicadas} ubicadas y solo {existencia} en existencia: retira las que ya se vendieron.</span>}
      </div>
      <div className="articulo-acciones">
        {p && <button className="btn mini" onClick={() => onVer(p)}>Ver</button>}
        <button className="btn mini" onClick={() => onMover('mover')}>Mover</button>
        <button className="btn mini" onClick={() => onMover('retirar')}>Retirar</button>
        {p && v && puedeAjustarEnVitrina(perfil) && <button className="btn mini" onClick={onExistencia}>Existencia</button>}
      </div>
    </li>
  );
}

/**
 * "Existencia" (solo Administración): fija la existencia de la variante con un
 * ajuste de Stock (motivo obligatorio). Con una revisión abierta, primero sugiere
 * ajustar desde el reporte (Diferencias) para no corregir dos veces.
 */
export function AjustarExistencia({ producto, varianteId, ubicadas, ruta, perfil, revision, onIrReporte, onCerrar, onListo }: {
  producto: Producto; varianteId: string; ubicadas: number; ruta: string; perfil: PerfilUsuario; revision: Revision | null;
  onIrReporte: () => void; onCerrar: () => void; onListo: (msg: string) => void;
}) {
  const v = producto.variantes.find(x => x.id === varianteId);
  const stock = v?.stock ?? 0;
  const [nueva, setNueva] = useState(String(stock));
  const [motivo, setMotivo] = useState<MotivoVitrina | ''>('');
  const [otro, setOtro] = useState('');
  const [aunAsi, setAunAsi] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const variante = v && etiquetaVariante(v) !== 'Única' ? etiquetaVariante(v) : '';
  const conRevision = !!revision && !aunAsi;
  return (
    <MarcoModal titulo="Existencia" onCerrar={onCerrar} enviando={enviando} clase="modal-existencia-vitrina"
      onEnviar={async e => {
        e.preventDefault();
        if (conRevision) return;
        const d = { productoId: producto.id, varianteId, nueva, motivo, otro, ruta };
        const p = problemaAjusteVitrina(d);
        if (p) return setError(p);
        setEnviando(true); setError(null);
        const err = await guardarAjusteVitrina(db, d, perfil, equipoActual());
        setEnviando(false);
        if (err) return setError(err);
        onListo(`Existencia de ${producto.nombre}${variante ? ` · ${variante}` : ''}: ${stock} → ${Number(nueva)}.`);
      }}>
      <p className="existencia-titulo"><strong>{producto.nombre}{variante ? ` · ${variante}` : ''}</strong></p>
      <p className="small">Existencia en sistema: <strong>{stock}</strong> · Ubicadas en la tienda: <strong>{ubicadas}</strong></p>
      {conRevision ? (
        <div className="aviso-revision-abierta" role="alert">
          <p className="small">Hay una revisión abierta. Para no corregir dos veces, ajusta desde el reporte de la revisión (Diferencias).</p>
          <div className="acciones-en-linea">
            <button type="button" className="btn primario mini" onClick={onIrReporte}>Ir al reporte</button>
            <button type="button" className="btn mini" onClick={() => setAunAsi(true)}>Ajustar aquí de todos modos</button>
          </div>
        </div>
      ) : (
        <>
          <label className="campo"><span>Nueva existencia</span>
            <input type="number" min={0} max={MAX_EXISTENCIA} step={1} inputMode="numeric" value={nueva} onChange={e => { setNueva(e.target.value); setError(null); }} autoFocus />
          </label>
          {ubicadas !== stock && <button type="button" className="btn mini" onClick={() => { setNueva(String(ubicadas)); setError(null); }}>Igualar a las ubicadas ({ubicadas})</button>}
          <label className="campo"><span>Motivo</span>
            <select value={motivo} onChange={e => { setMotivo(e.target.value as MotivoVitrina | ''); setError(null); }} required>
              <option value="">Elige el motivo…</option>
              {MOTIVOS_VITRINA.map(m => <option key={m} value={m}>{m}</option>)}
            </select>
          </label>
          {motivo === 'Otro' && <label className="campo"><span>¿Cuál?</span><input value={otro} onChange={e => { setOtro(e.target.value); setError(null); }} maxLength={200} /></label>}
          <p className="muted small">Queda como ajuste en el historial de Stock: Desde Vitrinas · {ruta}.</p>
        </>
      )}
      {error && <p className="error" role="alert">{error}</p>}
      <AccionesModal>
        <button type="button" className="btn" onClick={onCerrar}>Cancelar</button>
        {!conRevision && <button type="submit" className="btn primario" disabled={enviando}>{enviando ? 'Guardando…' : 'Guardar existencia'}</button>}
      </AccionesModal>
    </MarcoModal>
  );
}

/** Elegir un espacio de cualquier mueble (o "sin ubicar"). */
function ElegirEspacio({ plano, valor, onCambio, excluir, conSinUbicar }: { plano: Plano; valor: string; onCambio: (v: string) => void; excluir: string[]; conSinUbicar?: boolean }) {
  return (
    <select value={valor} onChange={e => onCambio(e.target.value)} aria-label="Lugar de destino">
      <option value="">{conSinUbicar ? 'Sin ubicar (fuera de las vitrinas)' : 'Elige…'}</option>
      {plano.muebles.map(m => (
        <optgroup key={m.id} label={m.nombre}>
          {m.espacios.filter(e => !excluir.includes(e.id)).map(e => <option key={e.id} value={e.id}>{e.nombre}{e.etiqueta ? ` (${e.etiqueta})` : ''}</option>)}
        </optgroup>
      ))}
    </select>
  );
}

/**
 * "Agregar a {espacio}" como LISTA: cada escaneo (cámara o lector + Enter) o
 * búsqueda por nombre agrega un renglón (o suma 1 al mismo producto y
 * variante). Se guarda todo al final, renglón por renglón con moverPiezas (y
 * moverStock si son piezas nuevas), igual que antes. La lista se queda en el
 * aparato (por espacio) hasta guardarla o descartarla.
 */
function AgregarArticulo({ espacio, mueble, productos, perfil, onCerrar, onListo }: {
  espacio: Espacio; mueble: Mueble; productos: Producto[]; perfil: PerfilUsuario; onCerrar: () => void; onListo: (m: string) => void;
}) {
  const porId = useMemo(() => new Map(productos.map(x => [x.id, x])), [productos]);
  const [q, setQ] = useState('');
  const [lista, setLista] = useState<RenglonLista[]>([]);
  // Lista que quedó en este aparato: se ofrece seguir con ella (no se pisa mientras no se decida).
  const [anterior, setAnterior] = useState<RenglonLista[] | null>(() => { const l = leerListaLocal(espacio.id); return l.length ? l : null; });
  const [entrada, setEntrada] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const guardandoRef = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [resaltado, setResaltado] = useState<string | null>(null);
  const [resumen, setResumen] = useState<{ guardados: string[]; fallidos: { nombre: string; error: string }[] } | null>(null);
  const [ubicadas, setUbicadas] = useState<Record<string, number>>({});
  // Solo Administración ve la existencia y lo que queda sin ubicar; a los demás no se les bloquea ni avisa.
  const verExistencia = perfil.rol === 'admin';
  // "Otra talla o medida" en un renglón.
  const [otraDe, setOtraDe] = useState<string | null>(null);
  const [otraTexto, setOtraTexto] = useState('');
  const usarOtra = (prod: Producto, clave: string) => {
    const d = destinoTalla(prod, otraTexto);
    if (!d) return;
    setLista(l => elegirVarianteRenglon(l, clave, d.varianteId, d.nueva ? d.talla : undefined));
    setOtraDe(null); setOtraTexto('');
  };
  const campo = useRef<HTMLInputElement | null>(null);

  useEffect(() => { if (!anterior) guardarListaLocal(espacio.id, lista); }, [lista, anterior, espacio.id]);
  useEffect(() => { if (!resaltado) return; const t = setTimeout(() => setResaltado(null), 1200); return () => clearTimeout(t); }, [resaltado]);
  // Cuántas ya están ubicadas de cada variante de la lista (para "Hay N sin ubicar").
  const llaves = [...new Set(lista.filter(r => r.varianteId).map(r => idUbicacion(r.productoId, r.varianteId)))].sort().join('|');
  useEffect(() => {
    let vivo = true;
    for (const k of llaves ? llaves.split('|') : []) {
      if (k in ubicadas) continue;
      void getDoc(doc(db, COL_UBICACION, k)).then(sn => { if (vivo) setUbicadas(u => ({ ...u, [k]: sn.exists() ? totalUbicado(sn.data() as UbicacionPieza) : 0 })); }).catch(() => undefined);
    }
    return () => { vivo = false; };
  }, [llaves]); // eslint-disable-line react-hooks/exhaustive-deps

  const resultados = useMemo(() => {
    const t = normal(q);
    if (t.length < 2) return [];
    return productos.filter(x => !x.servicio && normal(`${x.nombre} ${x.nombreNoem} ${textoCodigos(x)}`).includes(t)).slice(0, 10);
  }, [q, productos]);

  const base = () => (anterior ? (setAnterior(null), anterior) : lista);
  function agregar(producto: Producto, varianteId: string, talla?: string, codigo?: string) {
    const r = agregarALista(base(), { productoId: producto.id, varianteId, nombre: producto.nombre, ...(talla ? { talla, codigo } : {}) });
    setLista(r.lista); setResaltado(r.clave); setResumen(null); setError(null);
    setAviso(talla ? `+1 ${producto.nombre} (${talla})` : r.sumado ? `Otra igual: ${producto.nombre} (${r.lista[0].cantidad}).` : null);
  }
  /** Código que no es de ningún producto: se guarda en "Ubicadas de más" (códigos sin alta) y se pide apartar la pieza. */
  async function guardarSinAlta(texto: string, sonarAlLeer = true): Promise<string> {
    const c = codigoSinAlta(texto);
    // Sin inventario cargado todo parecería "sin alta": no se guarda nada.
    if (!productos.length) { const m = 'Cargando inventario. Intenta de nuevo en un momento.'; setAviso(m); return m; }
    if (sonarAlLeer) sonar('advertencia');
    const err = await registrarSinAltaVitrina(db, c, espacio.id, perfil, equipoActual());
    const msg = err ? `${textoSinAlta(c)} (No se pudo guardar: ${err})` : textoSinAlta(c);
    setAviso(msg);
    return msg;
  }
  /** Código con una talla que el producto no tiene: se agrega como esa talla (por revisar). */
  const tallaDelCodigo = (texto: string) => tallaFaltante(productos.filter(x => !x.servicio), texto);
  function agregarTalla(producto: Producto, texto: string, codigo?: string) {
    const d = destinoTalla(producto, texto);
    if (!d) return;
    agregar(producto, d.varianteId, d.nueva ? d.talla : undefined, codigo);
    if (!d.nueva) setAviso(`+1 ${producto.nombre} (${d.talla})`);
  }
  const elegir = (x: Producto) => { agregar(x, x.variantes.length === 1 ? x.variantes[0].id : ''); setQ(''); campo.current?.focus(); };
  /** Código de la cámara o del lector de mano (Enter en el campo). */
  async function resolverSeguido(texto: string) {
    const r = escanearParaAgregar(productos, texto, null);
    if (r.tipo === 'no_encontrado') {
      const falta = tallaDelCodigo(texto);
      // Código sin alta: se guarda y la cámara sigue (aviso, no error).
      if (!falta) return { ok: false as const, error: await guardarSinAlta(texto) };
      return { ok: true as const, nombre: falta.producto.nombre, detalle: falta.talla, foto: fotoMostrable(await cargarMiniatura(falta.producto)) };
    }
    const variante = r.producto.variantes.find(v => v.id === r.varianteId);
    const foto = await cargarMiniatura(r.producto);
    const accionStock = (varianteId: string) => {
      const actual = r.producto.variantes.find(v => v.id === varianteId);
      if (!verExistencia || !puedeMoverStock(perfil) || actual?.stock !== 0) return undefined;
      return {
        stock: actual.stock,
        guardar: (cantidad: number) => moverStock(db, {
          productoId: r.producto.id, varianteId, tipo: 'ajuste', cambio: { fijar: cantidad },
          motivo: 'Conteo físico', nota: 'Corrección desde escaneo seguido'
        }, perfil, equipoActual())
      };
    };
    return {
      ok: true as const,
      nombre: r.producto.nombre,
      detalle: variante ? etiquetaVariante(variante) : undefined,
      foto: fotoMostrable(foto),
      otraTalla: true,
      ...(verExistencia && variante?.stock === 0 ? { corregirExistencia: accionStock(variante.id) } : {}),
      ...(!r.varianteId && r.producto.variantes.length > 1
        ? { variantes: r.producto.variantes.map(v => ({
            id: v.id,
            nombre: etiquetaVariante(v),
            ...(verExistencia ? { stock: v.stock } : {}),
            corregirExistencia: accionStock(v.id)
          })) }
        : {})
    };
  }
  /** Cámara seguida: la pieza con "Otra talla o medida" (también si el producto tiene una sola variante). */
  function escanearConTalla(texto: string, talla: string) {
    const r = escanearParaAgregar(productos, texto, null);
    const producto = r.tipo === 'no_encontrado' ? tallaDelCodigo(texto)?.producto : r.producto;
    if (!producto) { escanear(texto, undefined, false); return; }
    setQ('');
    agregarTalla(producto, talla);
  }
  function escanear(texto: string, varianteElegida?: string, sonarAlLeer = true) {
    const r = escanearParaAgregar(productos, texto, null);
    if (r.tipo === 'no_encontrado') {
      const falta = tallaDelCodigo(texto);
      if (falta) { if (sonarAlLeer) sonar('aceptado'); setQ(''); agregarTalla(falta.producto, falta.talla, falta.codigo); return; }
      // ¿Parece un código (sin espacios, con números, 4+ letras)? Se guarda como código sin alta. Si no, se busca por nombre.
      if (pareceCodigo(texto)) { setQ(''); void guardarSinAlta(texto, sonarAlLeer); return; }
      setQ(texto.trim()); setAviso(TEXTO_NO_ENCONTRE); sonar('error'); return;
    }
    if (sonarAlLeer) sonar('aceptado');
    setQ('');
    agregar(r.producto, varianteElegida ?? r.varianteId);
  }

  const tot = totalesLista(lista);
  const sinUbicarDe = (r: RenglonLista) => {
    const v = porId.get(r.productoId)?.variantes.find(x => x.id === r.varianteId);
    const k = idUbicacion(r.productoId, r.varianteId);
    return v && k in ubicadas ? Math.max(0, v.stock - ubicadas[k]) : null;
  };
  const cerrar = () => {
    if (lista.length && !window.confirm(`Tienes ${pz(tot.piezas)} en la lista sin guardar. ¿Cerrar? La lista se queda en este aparato para seguir después.`)) return;
    onCerrar();
  };
  const descartar = () => {
    if (!window.confirm('¿Descartar la lista? Se borran los renglones sin guardar.')) return;
    setLista([]); setResumen(null); setAviso(null); guardarListaLocal(espacio.id, []);
  };

  async function guardarTodo() {
    if (guardandoRef.current) return; // nunca dos veces
    const problema = problemaLista(lista);
    if (problema) { setError(problema); return; }
    guardandoRef.current = true; setEnviando(true); setError(null);
    const conEntrada = entrada;
    const r = await guardarLista(lista, async x => {
      const prod = porId.get(x.productoId);
      if (!prod) return { error: 'Ese artículo ya no está en el inventario.' };
      // Talla por revisar: no se ubica en ninguna variante; queda para que Administración la resuelva.
      if (esTallaNueva(x.varianteId)) return { error: await ubicarTallaNueva(db, { productoId: prod.id, talla: x.talla ?? '', cantidad: x.cantidad, espacioId: espacio.id, nombre: prod.nombre, ...(x.codigo ? { codigo: x.codigo } : {}) }, perfil, equipoActual()) };
      if (conEntrada && !x.entradaHecha) {
        // Piezas que llegaron: entran al inventario (con su permiso) y se ubican aquí.
        const err = await moverStock(db, { productoId: prod.id, varianteId: x.varianteId, tipo: 'entrada', cambio: { sumar: x.cantidad }, nota: `Ubicadas en ${rutaEspacio(mueble, espacio)}` }, perfil, equipoActual());
        if (err) return { error: err };
      }
      const err = await moverPiezas(db, { productoId: prod.id, varianteId: x.varianteId, de: null, a: espacio.id, cantidad: x.cantidad, nombre: prod.nombre }, perfil, equipoActual());
      return { error: err, entradaHecha: conEntrada };
    });
    const etiqueta = (x: RenglonLista) => { const v = porId.get(x.productoId)?.variantes.find(y => y.id === x.varianteId); const t = x.talla ?? (v && etiquetaVariante(v) !== 'Única' ? etiquetaVariante(v) : ''); return `${x.cantidad} × ${x.nombre}${t ? ` (${t})` : ''}`; };
    setLista(r.restantes);
    guardarListaLocal(espacio.id, r.restantes);
    setUbicadas({});
    guardandoRef.current = false; setEnviando(false);
    if (!r.fallidos.length) {
      onListo(`${pz(r.guardados.reduce((s, x) => s + x.cantidad, 0))} ${conEntrada ? 'entraron al inventario y ' : ''}quedaron en ${espacio.nombre}.`);
      return;
    }
    setResumen({ guardados: r.guardados.map(etiqueta), fallidos: r.fallidos.map(f => ({ nombre: etiqueta(f.renglon), error: f.error })) });
  }

  return (
    <MarcoModal titulo={`Agregar a ${espacio.nombre}`} onCerrar={cerrar} enviando={enviando} sinConfirmar sinConfirmarGuardar clase="modal-lista-vitrina"
      onEnviar={e => { e.preventDefault(); void guardarTodo(); }}>
      <div className="lista-vitrina-arriba">
        {/* La cámara va antes del campo: en tablet queda visible arriba del teclado. */}
        <div className="campo-escaneo">
          <BotonCamara titulo={`Escanear para ${espacio.nombre}`} etiqueta="Escanear la etiqueta con la cámara" onCodigo={escanear}
            seguido={{ resolver: resolverSeguido, onConfirmar: (t, v, talla) => (talla ? escanearConTalla(t, talla) : escanear(t, v, false)) }} />
          <input ref={campo} type="search" enterKeyHint="search" value={q} data-escaneo onChange={e => { setQ(e.target.value); setAviso(null); }}
            onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); if (q.trim()) escanear(q); } }}
            placeholder="Escanea o escribe nombre, NOEM o código" aria-label="Artículo" autoFocus />
        </div>
        {/* Mismo camino que un código escaneado: el código leído de la foto, o el producto elegido por su foto. */}
        {/* En celular van juntos en "Más opciones" (menú pequeño); en tablet y compu, a la vista. */}
        <MasOpciones>
          <div className="escaner-foto-botones">
            <BotonLeerFoto onCodigo={t => escanear(t)} />
            <BotonBuscarPorFoto productos={productos} etiqueta="Buscar por foto de la pieza" onElegir={elegir} />
          </div>
        </MasOpciones>
        {aviso && <p className={aviso === TEXTO_NO_ENCONTRE ? 'nota-apartado small' : aviso.startsWith('Código sin registrar') ? 'aviso-sin-alta small' : 'aviso-ok small'} role="status">{aviso === TEXTO_NO_ENCONTRE ? `${aviso}. Puedes buscarlo por nombre.` : aviso}</p>}
        {resultados.length > 0 && (
          <ul className="resultados-donde">
            {resultados.map(x => <li key={x.id}><button type="button" className="btn izq ancho" onClick={() => elegir(x)}><Miniatura producto={x} className="mini-vit" /> <span><strong>{x.nombre}</strong> <span className="muted small">{x.codigo}</span></span></button></li>)}
          </ul>
        )}
        {anterior && (
          <div className="lista-anterior" role="status">
            <span>Quedó una lista sin guardar en este aparato.</span>
            <button type="button" className="btn mini primario" onClick={() => { setLista(anterior); setAnterior(null); }}>Seguir con la lista anterior ({pz(totalesLista(anterior).piezas)})</button>
            <button type="button" className="btn mini" onClick={() => { setAnterior(null); guardarListaLocal(espacio.id, []); }}>Empezar de nuevo</button>
          </div>
        )}
        <div className="lista-vitrina-totales">
          <strong>{textoTotales(tot)}</strong>
          {lista.length > 0 && <button type="button" className="btn mini" onClick={descartar}>Descartar lista</button>}
        </div>
      </div>
      <ul className="lista-vitrina-renglones" aria-label="Piezas por agregar">
        {!lista.length && <li className="muted small vacia">Escanea las etiquetas: cada pieza se agrega aquí. La misma otra vez suma 1.</li>}
        {lista.map(r => {
          const prod = porId.get(r.productoId);
          const v = prod?.variantes.find(x => x.id === r.varianteId);
          const avisoR = verExistencia ? avisoSinUbicar(lista, r.clave, sinUbicarDe(r), entrada) : null;
          return (
            <li key={r.clave} className={`renglon-vitrina${resaltado === r.clave ? ' resaltado' : ''}${!r.varianteId ? ' falta-variante' : ''}`}>
              {prod ? <Miniatura producto={prod} className="mini-vit" /> : <span className="mini-vit" />}
              <div className="renglon-vitrina-datos">
                <strong>{r.nombre}</strong>
                {prod && prod.variantes.length > 1 ? (
                  <select aria-label={`Variante de ${r.nombre}`} value={r.varianteId} onChange={e => { if (e.target.value === OTRA) { setOtraDe(r.clave); setOtraTexto(''); return; } setLista(l => elegirVarianteRenglon(l, r.clave, e.target.value)); }}>
                    <option value="">Elige la variante…</option>
                    {prod.variantes.map(x => <option key={x.id} value={x.id}>{etiquetaVariante(x)}{verExistencia ? ` · existencia ${x.stock}` : ''}</option>)}
                    {r.talla && <option value={r.varianteId}>{r.talla}</option>}
                    <option value={OTRA}>Otra talla o medida…</option>
                  </select>
                ) : (
                  <span className="renglon-variante-unica">
                    {r.talla ? <span className="chip pendiente">{r.talla} · por revisar</span> : <span className="muted small">{v ? etiquetaVariante(v) || 'Única' : ''}</span>}
                    {prod && otraDe !== r.clave && <button type="button" className="btn mini" onClick={() => { setOtraDe(r.clave); setOtraTexto(''); }}>Otra talla o medida</button>}
                  </span>
                )}
                {otraDe === r.clave && prod && (
                  <span className="renglon-otra-talla">
                    <input value={otraTexto} onChange={e => setOtraTexto(e.target.value)} maxLength={LARGO_TALLA} placeholder="Ej. 8, 45 cm" aria-label={`Otra talla o medida de ${r.nombre}`} data-sin-confirmar autoFocus
                      onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); usarOtra(prod, r.clave); } }} />
                    <button type="button" className="btn mini primario" disabled={!otraTexto.trim()} onClick={() => usarOtra(prod, r.clave)}>Usar</button>
                    <button type="button" className="btn mini" onClick={() => setOtraDe(null)}>Cancelar</button>
                  </span>
                )}
                {avisoR && <span className="aviso-sin-ubicar small" role="status">{avisoR}</span>}
              </div>
              <div className="renglon-vitrina-cantidad" role="group" aria-label={`Cantidad de ${r.nombre}`}>
                <button type="button" className="btn mini" aria-label="Una menos" disabled={r.cantidad <= 1} onClick={() => setLista(l => cambiarCantidad(l, r.clave, -1))}>−</button>
                <strong aria-live="polite">{r.cantidad}</strong>
                <button type="button" className="btn mini" aria-label="Una más" onClick={() => setLista(l => cambiarCantidad(l, r.clave, +1))}>+</button>
              </div>
              <button type="button" className="btn mini" onClick={() => setLista(l => quitarRenglon(l, r.clave))} aria-label={`Quitar ${r.nombre}`}>Quitar</button>
            </li>
          );
        })}
      </ul>
      <div className="lista-vitrina-pie">
        {resumen && (
          <div className="resumen-guardado" role="alert">
            {resumen.guardados.length > 0 && <p className="aviso-ok small">Se guardaron: {resumen.guardados.join(', ')}.</p>}
            <p className="error small">No se guardaron (siguen en la lista para reintentar):</p>
            <ul className="small">{resumen.fallidos.map((f, i) => <li key={i}><strong>{f.nombre}</strong>: {f.error}</li>)}</ul>
          </div>
        )}
        {error && <p className="error" role="alert">{error}</p>}
        {puedeMoverStock(perfil) && (
          <label className="check"><input type="checkbox" checked={entrada} onChange={e => setEntrada(e.target.checked)} /> Son piezas nuevas que llegaron: registrar la entrada al inventario (toda la lista)</label>
        )}
        <button type="submit" className="btn primario ancho" disabled={enviando || !lista.length}>{enviando ? 'Guardando…' : resumen ? `Reintentar (${pz(tot.piezas)})` : `Guardar todo en ${espacio.nombre}`}</button>
      </div>
    </MarcoModal>
  );
}

/**
 * "Más opciones": en pantallas de 600 px o menos junta los botones de foto en un
 * menú pequeño (en tablet y compu se ven como siempre). El menú NO se desmonta al
 * cerrarse: las ventanas que abren esos botones siguen vivas.
 */
export function MasOpciones({ children }: { children: React.ReactNode }) {
  const [abierto, setAbierto] = useState(false);
  const caja = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!abierto) return;
    const fuera = (e: PointerEvent) => { if (caja.current && !caja.current.contains(e.target as Node)) setAbierto(false); };
    window.addEventListener('pointerdown', fuera);
    return () => window.removeEventListener('pointerdown', fuera);
  }, [abierto]);
  return (
    <div className={`mas-opciones${abierto ? ' abierto' : ''}`} ref={caja}>
      <button type="button" className="btn mas-opciones-boton" aria-expanded={abierto} onClick={() => setAbierto(a => !a)}>
        Más opciones <span className="mas-opciones-flecha" aria-hidden="true">▾</span>
      </button>
      <div className="mas-opciones-menu" role="group" aria-label="Más opciones">{children}</div>
    </div>
  );
}

function MoverArticulo({ plano, espacio, u, modo, producto, perfil, onCerrar, onListo }: {
  plano: Plano; espacio: Espacio; u: UbicacionPieza; modo: 'mover' | 'retirar'; producto: Producto | null; perfil: PerfilUsuario; onCerrar: () => void; onListo: (m: string) => void;
}) {
  const aqui = Number(u.lugares[espacio.id]) || 0;
  const [cantidad, setCantidad] = useState(String(aqui));
  const [destino, setDestino] = useState('');
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const nombre = producto?.nombre ?? 'artículo';
  return (
    <MarcoModal titulo={modo === 'mover' ? `Mover ${nombre}` : `Retirar ${nombre}`} onCerrar={onCerrar} enviando={enviando}
      onEnviar={async e => {
        e.preventDefault();
        const n = Number(cantidad);
        if (modo === 'mover' && !destino) return setError('Elige a dónde se mueve.');
        setEnviando(true); setError(null);
        const err = await moverPiezas(db, { productoId: u.productoId, varianteId: u.varianteId, de: espacio.id, a: modo === 'mover' ? destino : null, cantidad: n, nombre }, perfil, equipoActual());
        setEnviando(false);
        if (err) return setError(err);
        const d = destino ? buscarEspacio(plano, destino) : null;
        onListo(modo === 'mover' ? `${n} × ${nombre} se movieron a ${d ? rutaEspacio(d.mueble, d.espacio) : ''}.` : `${n} × ${nombre} se retiraron de ${espacio.nombre} (quedan sin ubicar; siguen en el inventario).`);
      }}>
      <p className="small">Aquí hay <strong>{aqui}</strong>. {modo === 'retirar' ? 'Retirar no las saca del inventario: quedan "sin ubicar" hasta ponerlas en otro lugar.' : ''}</p>
      <label className="campo"><span>Piezas</span><input type="number" min={1} max={aqui} inputMode="numeric" value={cantidad} onChange={e => setCantidad(e.target.value)} autoFocus /></label>
      {modo === 'mover' && <label className="campo"><span>A dónde</span><ElegirEspacio plano={plano} valor={destino} onCambio={setDestino} excluir={[espacio.id]} /></label>}
      {error && <p className="error" role="alert">{error}</p>}
      <AccionesModal>
        <button type="button" className="btn" onClick={onCerrar}>Cancelar</button>
        <button type="submit" className="btn primario" disabled={enviando}>{enviando ? 'Guardando…' : modo === 'mover' ? 'Mover' : 'Retirar'}</button>
      </AccionesModal>
    </MarcoModal>
  );
}

function VerArticulo({ producto: p, plano, onCerrar }: { producto: Producto; plano: Plano; onCerrar: () => void }) {
  const [lugares, setLugares] = useState<UbicacionPieza[] | null>(null);
  useEffect(() => { void ubicacionesDeProducto(db, p.id).then(setLugares); }, [p.id]);
  return (
    <MarcoModal titulo={p.nombre} onCerrar={onCerrar}>
      <div className="ver-articulo">
        <Miniatura producto={p} className="ver-foto" ampliable />
        <dl className="datos">
          <dt>Código</dt><dd>{[p.codigo, ...(p.codigosExtra ?? [])].join(', ')}</dd>
          {p.nombreNoem && <><dt>NOEM</dt><dd>{p.nombreNoem}</dd></>}
          <dt>Precio etiqueta</dt><dd>${p.precioEtiqueta.toFixed(2)} · mayoreo −{p.descuento}%</dd>
          <dt>Categoría</dt><dd>{[p.material, p.categoria].filter(Boolean).join(' · ')}</dd>
          <dt>Existencia</dt><dd>{p.variantes.map(v => `${etiquetaVariante(v)}: ${v.stock}`).join(' · ')}</dd>
        </dl>
      </div>
      <h3>Dónde está</h3>
      {lugares === null ? <p className="muted small">Buscando…</p> : (
        <ul className="lista-simple">
          {lugares.flatMap(u => Object.entries(u.lugares).map(([e, n]) => {
            const x = buscarEspacio(plano, e);
            const v = p.variantes.find(y => y.id === u.varianteId);
            return x ? <li key={`${u.varianteId}-${e}`}>{rutaEspacio(x.mueble, x.espacio)}{v && etiquetaVariante(v) !== 'Única' ? ` · ${etiquetaVariante(v)}` : ''}: <strong>{n}</strong></li> : null;
          }))}
          {!lugares.some(u => Object.keys(u.lugares).length) && <li className="muted">No está ubicada en ninguna vitrina.</li>}
        </ul>
      )}
    </MarcoModal>
  );
}

/** Quitar espacios: si tienen artículos, primero se pasan a otro lugar (o quedan sin ubicar). */
function Reasignar({ plano, titulo, texto, quitar, perfil, onCerrar, onListo }: {
  plano: Plano; titulo: string; texto: string; quitar: string[]; perfil: PerfilUsuario; onCerrar: () => void; onListo: () => Promise<void>;
}) {
  const n = quitar.reduce((s, id) => s + (plano.conteo[id] ?? 0), 0);
  const [destino, setDestino] = useState('');
  const [confirmacion, setConfirmacion] = useState('');
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const problema = problemaQuitar(n, destino, confirmacion);
  return (
    <MarcoModal titulo={titulo} onCerrar={onCerrar} enviando={enviando}
      onEnviar={async e => {
        e.preventDefault();
        if (problema) return setError(problema);
        setEnviando(true); setError(null);
        if (n > 0) {
          const err = await vaciarEspacios(db, quitar, destino || null, perfil, equipoActual(), `antes de ${titulo.toLowerCase()}`);
          if (err) { setEnviando(false); return setError(err); }
        }
        await onListo();
        setEnviando(false);
      }}>
      <p>{texto}</p>
      {n > 0 ? (
        <>
          <label className="campo"><span>Tiene {pz(n)}: ¿a dónde pasan?</span>
            <ElegirEspacio plano={plano} valor={destino} onCambio={v => { setDestino(v); setError(null); }} excluir={quitar} />
          </label>
          {!destino && (
            <label className="campo quitar-sin-ubicar">
              <span>¿Dejarlas sin ubicar? Escribe <strong>{PALABRA_QUITAR}</strong> para confirmar (la vitrina quedará vacía)</span>
              <input value={confirmacion} onChange={e => { setConfirmacion(e.target.value); setError(null); }} autoComplete="off" aria-label={`Escribe ${PALABRA_QUITAR} para dejarlas sin ubicar`} />
            </label>
          )}
          <p className="muted small">Se guarda un respaldo: Administración puede deshacerlo desde Vitrinas durante 7 días.</p>
        </>
      ) : <p className="muted small">Está vacío.</p>}
      {error && <p className="error" role="alert">{error}</p>}
      <AccionesModal>
        <button type="button" className="btn" onClick={onCerrar}>Cancelar</button>
        <button type="submit" className="btn peligro-lleno" disabled={enviando || !!problema}>{enviando ? 'Quitando…' : n > 0 ? (destino ? 'Pasar artículos y quitar' : 'Dejar sin ubicar y quitar') : 'Quitar'}</button>
      </AccionesModal>
    </MarcoModal>
  );
}

/**
 * Administración: "Deshacer" de los muebles/espacios quitados en los últimos 7
 * días. Regresa las piezas a sus espacios; si alguno ya no existe, se elige otro.
 */
export function DeshacerQuitados({ plano, perfil }: { plano: Plano; perfil: PerfilUsuario }) {
  const lista = useRespaldosVaciado(db, perfil.rol === 'admin');
  const [abierto, setAbierto] = useState<RespaldoVaciado | null>(null);
  const pendientes = (lista ?? []).filter(r => !r.deshechoEn);
  if (!pendientes.length) return null;
  const cuando = (iso: string) => new Date(iso).toLocaleString('es-MX', { dateStyle: 'medium', timeStyle: 'short' });
  return (
    <section className="deshacer-quitados" aria-label="Deshacer">
      <h3>Deshacer <span className="muted small">· muebles y espacios quitados (últimos 7 días)</span></h3>
      <ul>
        {pendientes.map(r => (
          <li key={r.id}>
            <span className="small"><strong>{r.espacios.length === 1 ? r.espacios[0].ruta : `${r.espacios.length} espacios de ${r.espacios[0]?.ruta.split(' › ')[0] ?? ''}`}</strong> · {pz(r.total)} → {r.destinoRuta} · {r.por} · {cuando(r.en)}</span>
            <button type="button" className="btn mini" onClick={() => setAbierto(r)}>Deshacer</button>
          </li>
        ))}
      </ul>
      {abierto && <VentanaDeshacer plano={plano} r={abierto} perfil={perfil} onCerrar={() => setAbierto(null)} />}
    </section>
  );
}

function VentanaDeshacer({ plano, r, perfil, onCerrar }: { plano: Plano; r: RespaldoVaciado; perfil: PerfilUsuario; onCerrar: () => void }) {
  const faltan = espaciosFaltantes(plano, r);
  const [cambio, setCambio] = useState<Record<string, string>>({});
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const porEspacio = (id: string) => r.piezas.reduce((s, x) => s + (x.lugares[id] ?? 0), 0);
  return (
    <MarcoModal titulo="Deshacer" onCerrar={onCerrar} enviando={enviando} sinConfirmarGuardar
      onEnviar={async e => {
        e.preventDefault();
        setEnviando(true); setError(null);
        const err = await deshacerVaciado(db, r.id!, cambio, perfil, equipoActual());
        setEnviando(false);
        if (err) return setError(err);
        onCerrar();
      }}>
      <p className="small">Lo quitó {r.por}. Las piezas regresan a donde estaban{r.destino ? ` (y se quitan de ${r.destinoRuta}, si siguen ahí)` : ''}. La existencia no cambia.</p>
      <ul className="lista-deshacer">
        {r.espacios.map(x => {
          const falta = faltan.some(f => f.id === x.id);
          return (
            <li key={x.id}>
              <span><strong>{x.ruta}</strong> · {pz(porEspacio(x.id))}</span>
              {falta && (
                <label className="campo"><span className="aviso-sin-ubicar small">Este espacio ya no existe: ¿a dónde regresan?</span>
                  <ElegirEspacio plano={plano} valor={cambio[x.id] ?? ''} onCambio={v => setCambio(c => ({ ...c, [x.id]: v }))} excluir={[]} />
                </label>
              )}
            </li>
          );
        })}
      </ul>
      {error && <p className="error" role="alert">{error}</p>}
      <AccionesModal>
        <button type="button" className="btn" onClick={onCerrar}>Cancelar</button>
        <button type="submit" className="btn primario" disabled={enviando || faltan.some(f => !cambio[f.id])}>{enviando ? 'Regresando…' : `Regresar ${pz(r.total)}`}</button>
      </AccionesModal>
    </MarcoModal>
  );
}

const OTRA = '__otra_talla';

/** Administración: piezas ubicadas de más (pasaron de la existencia). Sumar a la existencia o descartar, con motivo. */
function UbicadasDeMas({ perfil, productos }: { perfil: PerfilUsuario; productos: Producto[] }) {
  const todas = useUbicadasDeMas(db, true);
  const lista = (todas ?? []).filter(d => !d.tallaNueva && d.tipo !== 'sin_alta');
  const tallas = (todas ?? []).filter(d => !!d.tallaNueva);
  const sinAlta = (todas ?? []).filter(d => d.tipo === 'sin_alta');
  const pasadas = useTallasPasadas(db, perfil.rol === 'admin');
  return (
    <>
      {sinAlta.length > 0 && (
        <section className="tallas-por-revisar codigos-sin-alta" aria-label="Códigos sin alta">
          <h3>Códigos sin alta <span className="muted small">· {sinAlta.length}</span></h3>
          <p className="muted small">Se escanearon códigos que no son de ningún producto. No están ubicados hasta darlos de alta o ligarlos.</p>
          <ul>{sinAlta.map(d => (
            <CodigoSinAltaAdmin key={d.id} codigo={d.codigo ?? ''} veces={d.cantidad} lugar={d.lugar} por={d.por} en={d.en} productos={productos} perfil={perfil}
              onResolver={a => resolverSinAltaVitrina(db, d.id, a, perfil, equipoActual())} />
          ))}</ul>
        </section>
      )}
      {tallas.length > 0 && (
        <section className="tallas-por-revisar" aria-label="Tallas por revisar">
          <h3>Tallas por revisar <span className="muted small">· {tallas.length}</span></h3>
          <p className="muted small">Se ubicaron tallas o medidas que el producto no tiene dadas de alta. No están ubicadas en ninguna variante hasta resolverlas.</p>
          <ul>{tallas.map(d => <RenglonTallaVitrina key={d.id} d={d} producto={productos.find(p => p.id === d.productoId)} perfil={perfil} />)}</ul>
        </section>
      )}
      {pasadas.length > 0 && (
        <section className="tallas-por-revisar tallas-pasadas" aria-label="Tallas pasadas a una talla existente">
          <h3>Tallas pasadas a otra talla <span className="muted small">· últimos 30 días</span></h3>
          <p className="muted small">Si se eligió la talla equivocada, "Deshacer" regresa la talla a la lista y quita las piezas de ese lugar. No se puede si las piezas de más ya se sumaron a la existencia.</p>
          <ul>{pasadas.map(d => <RenglonTallaPasada key={d.id} d={d} producto={productos.find(p => p.id === d.productoId)} perfil={perfil} />)}</ul>
        </section>
      )}
      {lista.length > 0 && (
        <section className="ubicadas-de-mas" aria-label="Ubicadas de más">
          <h3>Ubicadas de más <span className="muted small">· {lista.length} {lista.length === 1 ? 'renglón' : 'renglones'}</span></h3>
          <p className="muted small">Se ubicaron más piezas de las que dice la existencia. La existencia no cambia sola: decide cada renglón.</p>
          <ul>{lista.map(d => <RenglonDeMas key={d.id} d={d} perfil={perfil} />)}</ul>
        </section>
      )}
    </>
  );
}

function RenglonTallaVitrina({ d, producto, perfil }: { d: UbicadaDeMas; producto: Producto | undefined; perfil: PerfilUsuario }) {
  const [accion, setAccion] = useState<'existente' | 'descartar' | null>(null);
  const [varianteId, setVarianteId] = useState('');
  const [confirmar, setConfirmar] = useState(false);
  const [motivo, setMotivo] = useState('');
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const talla = d.tallaNueva?.texto ?? '';
  const destino = producto?.variantes.find(v => v.id === varianteId);
  const hacer = async (a: Parameters<typeof resolverTallaVitrina>[2]) => {
    setEnviando(true); setError(null);
    const err = await resolverTallaVitrina(db, d.id, a, perfil, equipoActual());
    setEnviando(false);
    if (err) setError(err);
  };
  return (
    <li className="fila-talla">
      <div className="fila-talla-datos">
        <strong>{d.cantidad} × {d.nombre} · talla {talla}</strong>
        <span className="small">{d.lugar}</span>
        <span className="muted small">La ubicó {d.por} · {d.en ? new Date(d.en).toLocaleString('es-MX', { dateStyle: 'medium', timeStyle: 'short' }) : ''}</span>
      </div>
      {!accion && (
        <div className="fila-talla-acciones">
          <button type="button" className="btn mini primario" disabled={enviando} onClick={() => void hacer({ tipo: 'crear' })}>{enviando ? 'Guardando…' : `Crear talla ${talla}`}</button>
          <button type="button" className="btn mini" disabled={enviando || !producto?.variantes.length} onClick={() => setAccion('existente')}>Es una talla que ya existe</button>
          <button type="button" className="btn mini" disabled={enviando} onClick={() => setAccion('descartar')}>Descartar</button>
        </div>
      )}
      {accion === 'existente' && !confirmar && (
        <form className="fila-talla-acciones" onSubmit={e => { e.preventDefault(); if (varianteId) setConfirmar(true); }}>
          <select value={varianteId} onChange={e => setVarianteId(e.target.value)} aria-label={`Talla que ya existe para ${d.nombre}`}>
            <option value="">¿Cuál talla es?</option>
            {(producto?.variantes ?? []).map(v => <option key={v.id} value={v.id}>{etiquetaVariante(v) || 'Única'} · existencia {v.stock}</option>)}
          </select>
          <button type="submit" className="btn mini primario" disabled={enviando || !varianteId}>Pasar ahí</button>
          <button type="button" className="btn mini" onClick={() => setAccion(null)} disabled={enviando}>Cancelar</button>
        </form>
      )}
      {accion === 'existente' && confirmar && destino && (
        <div className="fila-talla-confirmar" role="alertdialog" aria-label="Confirmar cambio de talla">
          <p><strong>{textoPasarTalla(d.cantidad, talla, destino.talla || etiquetaVariante(destino) || 'Única', d.nombre)}</strong></p>
          <p className="muted small">Quedan ubicadas en {d.lugar}. Si pasan de la existencia, quedan como "ubicadas de más".</p>
          <div className="fila-talla-acciones">
            <button type="button" className="btn mini primario" disabled={enviando} onClick={() => void hacer({ tipo: 'existente', varianteId })}>{enviando ? 'Guardando…' : 'Sí, pasar'}</button>
            <button type="button" className="btn mini" disabled={enviando} onClick={() => setConfirmar(false)}>Cambiar talla</button>
          </div>
        </div>
      )}
      {accion === 'descartar' && (
        <form className="fila-talla-acciones" onSubmit={e => { e.preventDefault(); if (motivo.trim()) void hacer({ tipo: 'descartar', motivo }); }}>
          <input value={motivo} onChange={e => setMotivo(e.target.value)} placeholder="Motivo" aria-label={`Motivo para descartar la talla ${talla} de ${d.nombre}`} data-sin-confirmar />
          <button type="submit" className="btn mini primario" disabled={enviando || !motivo.trim()}>Descartar</button>
          <button type="button" className="btn mini" onClick={() => setAccion(null)} disabled={enviando}>Cancelar</button>
        </form>
      )}
      {error && <p className="error small" role="alert">{error}</p>}
    </li>
  );
}

function RenglonTallaPasada({ d, producto, perfil }: { d: UbicadaDeMas; producto: Producto | undefined; perfil: PerfilUsuario }) {
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const v = producto?.variantes.find(x => x.id === d.varianteFinal);
  return (
    <li className="fila-talla">
      <div className="fila-talla-datos">
        <strong>{d.pasadas ?? d.cantidad} × {d.nombre} · talla {d.tallaNueva?.texto} → {v ? etiquetaVariante(v) || 'Única' : 'otra talla'}</strong>
        <span className="small">{d.lugar}</span>
        <span className="muted small">La ubicó {d.por} · La resolvió {d.resueltaPor ?? '—'}{d.resueltaEn ? ` · ${new Date(d.resueltaEn).toLocaleString('es-MX', { dateStyle: 'medium', timeStyle: 'short' })}` : ''}</span>
      </div>
      <div className="fila-talla-acciones">
        <button type="button" className="btn mini" disabled={enviando} onClick={async () => { setEnviando(true); setError(null); const e = await deshacerTallaVitrina(db, d.id, perfil, equipoActual()); setEnviando(false); if (e) setError(e); }}>{enviando ? 'Deshaciendo…' : 'Deshacer'}</button>
      </div>
      {error && <p className="error small" role="alert">{error}</p>}
    </li>
  );
}

function RenglonDeMas({ d, perfil }: { d: UbicadaDeMas; perfil: PerfilUsuario }) {
  const [accion, setAccion] = useState<'sumar' | 'descartar' | null>(null);
  const [motivo, setMotivo] = useState('');
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const hacer = async () => {
    if (!accion) return;
    if (!motivo.trim()) { setError('Escribe el motivo.'); return; }
    setEnviando(true); setError(null);
    const err = await (accion === 'sumar' ? sumarDeMas : descartarDeMas)(db, d.id, motivo, perfil, equipoActual());
    setEnviando(false);
    if (err) setError(err);
  };
  return (
    <li className="renglon-de-mas">
      <div className="renglon-de-mas-datos">
        <strong>{d.cantidad} × {d.nombre}</strong>
        <span className="small">{d.lugar}</span>
        <span className="muted small">{d.resolvioTalla ? 'La ubicó' : 'Las ubicó'} {d.por}{d.resolvioTalla ? ` · La resolvió ${d.resolvioTalla}` : ''} · {d.en ? new Date(d.en).toLocaleString('es-MX', { dateStyle: 'medium', timeStyle: 'short' }) : ''}</span>
      </div>
      {!accion ? (
        <div className="renglon-de-mas-acciones">
          <button type="button" className="btn mini primario" onClick={() => setAccion('sumar')}>Sumar a la existencia</button>
          <button type="button" className="btn mini" onClick={() => setAccion('descartar')}>Descartar</button>
        </div>
      ) : (
        <form className="renglon-de-mas-motivo" onSubmit={e => { e.preventDefault(); void hacer(); }}>
          <span className="small">{accion === 'sumar' ? `Entran ${d.cantidad} a la existencia (movimiento «${MOTIVO_ENCONTRADAS}»).` : `Se quitan ${d.cantidad} de ${d.lugar}. La existencia no cambia.`}</span>
          <input value={motivo} onChange={e => setMotivo(e.target.value)} placeholder="Motivo" aria-label={`Motivo para ${accion === 'sumar' ? 'sumar' : 'descartar'} ${d.nombre}`} data-sin-confirmar autoFocus />
          <button type="submit" className="btn mini primario" disabled={enviando}>{enviando ? 'Guardando…' : accion === 'sumar' ? 'Sumar' : 'Descartar'}</button>
          <button type="button" className="btn mini" onClick={() => { setAccion(null); setMotivo(''); setError(null); }} disabled={enviando}>Cancelar</button>
          {error && <span className="error small" role="alert">{error}</span>}
        </form>
      )}
    </li>
  );
}
