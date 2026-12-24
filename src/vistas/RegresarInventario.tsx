// "Regresar al inventario": las piezas que dejaron las emprendedoras/líderes
// en cambio físico y que todavía no vuelven a la venta. Se ve todo lo que
// falta (o solo lo de una venta), cada pieza con su casilla y un botón para
// seleccionarlas todas. Se abre desde Caja, Documentos, Inventario y al
// terminar una venta con cambio físico.
import { useEffect, useMemo, useState } from 'react';
import { collection, onSnapshot, query, where } from '../datos/firestore';
import { db } from '../firebase';
import { equipoActual } from '../plataforma';
import type { PerfilUsuario } from '../sesion/perfil';
import { COLECCION_VENTAS, type VentaRegistrada } from '../venta/registrarVenta';
import { piezasPorRegresar, type PiezaCambio } from '../venta/cambios';
import { regresarAlInventario } from '../venta/accionesVenta';
import { AccionesModal, MarcoModal } from './Modal';
import { useCatalogo } from '../pagina/useCatalogo';
import { cargarMiniatura } from '../pagina/fotosProducto';
import { moverStock, puedeMoverStock } from '../stock/acciones';
import { cambiarMostrarEnCatalogo } from '../pagina/mostrarEnCatalogo';
import { coincidenciasPorCodigo, etiquetaVariante, fotoMostrable, type Producto } from '../pagina/producto';
import { limpiarCodigo } from '../pagina/codigoProducto';
import { BotonCamara } from '../escaner/EscanerQR';
import { ProductoForm } from './ProductoForm';

/**
 * ¿Se le pide foto/catálogo a esta pieza? A todo, menos al oro laminado que
 * no es XP (esas piezas no se fotografían ni se suben al catálogo).
 */
export function revisarAlRegresar(p: Pick<Producto, 'material' | 'codigo'>): boolean {
  return !(p.material === 'oro-laminado' && !p.codigo.trim().toUpperCase().endsWith('XP'));
}

interface PorRevisar { producto: Producto; sinFoto: boolean; fueraCatalogo: boolean }

export interface PorRegresar {
  folio: string;
  cliente: string;
  fecha: string;
  pieza: PiezaCambio;
}

/** Piezas de cambio físico que faltan por regresar (de ventas completadas). */
export function usePorRegresar(): PorRegresar[] | null {
  const [lista, setLista] = useState<PorRegresar[] | null>(null);
  useEffect(
    () =>
      onSnapshot(
        // Solo las ventas con cambio físico sin terminar de regresar (regresado: null).
        query(collection(db, COLECCION_VENTAS), where('cambioFisico.regresado', '==', null)),
        s => {
          const out: PorRegresar[] = [];
          s.docs.forEach(d => {
            const v = d.data() as VentaRegistrada;
            if (v.estado !== 'completada' || !v.cambioFisico) return;
            piezasPorRegresar(v.cambioFisico).forEach(pieza => out.push({ folio: v.folio, cliente: v.cliente.nombre, fecha: v.fechaDia, pieza }));
          });
          setLista(out.sort((a, b) => b.fecha.localeCompare(a.fecha) || a.folio.localeCompare(b.folio)));
        },
        () => setLista([])
      ),
    []
  );
  return lista;
}

const fechaCorta = (dia: string) => {
  const [a, m, d] = dia.split('-').map(Number);
  return a ? new Date(a, m - 1, d).toLocaleDateString('es-MX', { day: 'numeric', month: 'short' }) : dia;
};

export function RegresarInventarioModal({ perfil, folio, onCerrar, onListo }: {
  perfil: PerfilUsuario;
  /** Solo las piezas de esta venta (si no, todo lo que falta). */
  folio?: string;
  onCerrar: () => void;
  onListo?: (n: number) => void;
}) {
  const todas = usePorRegresar();
  const lista = useMemo(() => (todas ?? []).filter(x => !folio || x.folio === folio), [todas, folio]);
  const clave = (x: PorRegresar) => `${x.folio}|${x.pieza.clave}`;
  const [elegidas, setElegidas] = useState<Set<string>>(new Set());
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const catalogo = useCatalogo();
  const productos = catalogo.estado === 'listo' ? catalogo.productos : [];
  // Piezas recién regresadas sin foto o fuera del catálogo.
  const [revisar, setRevisar] = useState<PorRevisar[]>([]);
  const [editando, setEditando] = useState<Producto | null>(null);
  const [ocupado, setOcupado] = useState<string | null>(null);

  function candidatasEscaneo(texto: string, varianteId?: string) {
    const coincidencias = coincidenciasPorCodigo(productos, limpiarCodigo(texto));
    return lista.filter(x =>
      !elegidas.has(clave(x)) &&
      coincidencias.some(c => c.producto.id === x.pieza.productoId && (!c.varianteId || c.varianteId === x.pieza.varianteId) && (!varianteId || varianteId === JSON.stringify([c.producto.id, x.pieza.varianteId ?? ''])))
    );
  }

  async function resolverSeguido(texto: string) {
    if (catalogo.estado !== 'listo') return { ok: false as const, error: 'Cargando inventario. Intenta de nuevo en un momento.' };
    const todas = coincidenciasPorCodigo(productos, limpiarCodigo(texto));
    const pendientes = candidatasEscaneo(texto);
    if (!todas.length) return { ok: false as const, error: 'No encontré ese código.' };
    if (!pendientes.length) return { ok: false as const, error: 'No hay más piezas pendientes de ese código.' };
    const opciones = [...new Map(pendientes.map(x => {
      const prod = productos.find(p => p.id === x.pieza.productoId);
      const variante = prod?.variantes.find(v => v.id === x.pieza.varianteId);
      const id = JSON.stringify([x.pieza.productoId ?? '', x.pieza.varianteId ?? '']);
      return [id, { id, nombre: `${x.pieza.nombre}${variante ? ` · ${etiquetaVariante(variante)}` : x.pieza.variante ? ` · ${x.pieza.variante}` : ''}`, producto: prod }] as const;
    }))].map(([, x]) => x);
    const seleccion = opciones.length === 1 ? opciones[0] : null;
    const item = (seleccion && pendientes.find(x => JSON.stringify([x.pieza.productoId ?? '', x.pieza.varianteId ?? '']) === seleccion.id)) ?? pendientes[0];
    const producto = item && productos.find(p => p.id === item.pieza.productoId);
    const foto = producto ? await cargarMiniatura(producto) : '';
    const variante = producto?.variantes.find(v => v.id === item?.pieza.varianteId);
    const corregirExistencia = variante && variante.stock === 0 && puedeMoverStock(perfil) ? {
      stock: variante.stock,
      guardar: (cantidad: number) => moverStock(db, {
        productoId: producto!.id, varianteId: variante.id, tipo: 'ajuste', cambio: { fijar: cantidad },
        motivo: 'Conteo físico', nota: 'Corrección desde regreso al inventario seguido'
      }, perfil, equipoActual())
    } : undefined;
    const opcionesSeguida = opciones.map(({ id, nombre }) => {
      const partida = pendientes.find(x => JSON.stringify([x.pieza.productoId ?? '', x.pieza.varianteId ?? '']) === id);
      const productoOpcion = productos.find(p => p.id === partida?.pieza.productoId);
      const varianteOpcion = productoOpcion?.variantes.find(v => v.id === partida?.pieza.varianteId);
      const accion = varianteOpcion?.stock === 0 && puedeMoverStock(perfil) ? {
        stock: varianteOpcion.stock,
        guardar: (cantidad: number) => moverStock(db, {
          productoId: productoOpcion!.id, varianteId: varianteOpcion.id, tipo: 'ajuste', cambio: { fijar: cantidad },
          motivo: 'Conteo físico', nota: 'Corrección desde regreso al inventario seguido'
        }, perfil, equipoActual())
      } : undefined;
      return { id, nombre, stock: varianteOpcion?.stock ?? 0, ...(accion ? { corregirExistencia: accion } : {}) };
    });
    return {
      ok: true as const,
      nombre: item?.pieza.nombre ?? 'Elige la variante',
      detalle: opciones.length > 1 ? 'Elige la pieza o variante correcta.' : item?.pieza.variante || undefined,
      foto: fotoMostrable(foto),
      ...(corregirExistencia ? { corregirExistencia } : {}),
      ...(opciones.length > 1 ? { variantes: opcionesSeguida } : {})
    };
  }

  function confirmarSeguido(texto: string, opcionId?: string) {
    const candidatas = candidatasEscaneo(texto, opcionId);
    const elegida = candidatas[0];
    if (elegida) setElegidas(s => new Set(s).add(clave(elegida)));
  }

  async function prepararRevision(ids: string[]) {
    const vistos = new Set<string>();
    const out: PorRevisar[] = [];
    for (const id of ids) {
      if (vistos.has(id)) continue;
      vistos.add(id);
      const prod = productos.find(x => x.id === id);
      if (!prod || prod.servicio || !revisarAlRegresar(prod)) continue;
      const sinFoto = !(await cargarMiniatura(prod).catch(() => ''));
      if (sinFoto || !prod.mostrarEnCatalogo) out.push({ producto: prod, sinFoto, fueraCatalogo: !prod.mostrarEnCatalogo });
    }
    setRevisar(out);
  }

  async function alCatalogo(r: PorRevisar) {
    if (r.sinFoto) { setEditando(r.producto); return; }
    setOcupado(r.producto.id);
    const err = await cambiarMostrarEnCatalogo(db, r.producto, true, perfil, equipoActual());
    setOcupado(null);
    if (err) { setError(err); return; }
    setRevisar(rs => rs.filter(x => x.producto.id !== r.producto.id));
    setAviso(`${r.producto.nombre} ya se muestra en el catálogo.`);
  }

  // Lo que ya no está en la lista (otra persona lo regresó) deja de estar elegido.
  useEffect(() => {
    setElegidas(s => new Set([...s].filter(k => lista.some(x => clave(x) === k))));
  }, [lista]);

  const todasElegidas = lista.length > 0 && lista.every(x => elegidas.has(clave(x)));
  const alternar = (k: string) => setElegidas(s => { const n = new Set(s); if (n.has(k)) n.delete(k); else n.add(k); return n; });

  async function regresar() {
    const porVenta = new Map<string, string[]>();
    lista.filter(x => elegidas.has(clave(x))).forEach(x => porVenta.set(x.folio, [...(porVenta.get(x.folio) ?? []), x.pieza.clave]));
    if (!porVenta.size) return;
    setEnviando(true);
    setError(null);
    let n = 0;
    const errores: string[] = [];
    const regresados: string[] = [];
    for (const [f, claves] of porVenta) {
      const err = await regresarAlInventario(db, f, perfil, equipoActual(), claves);
      if (err) errores.push(`Ticket ${f}: ${err}`);
      else {
        n += claves.length;
        lista.filter(x => x.folio === f && claves.includes(x.pieza.clave) && x.pieza.productoId).forEach(x => regresados.push(x.pieza.productoId!));
      }
    }
    setEnviando(false);
    setElegidas(new Set());
    if (errores.length) setError(errores.join(' '));
    if (n) {
      setAviso(`${n} pieza${n === 1 ? '' : 's'} regresaron al inventario y ya están a la venta.`);
      onListo?.(n);
      await prepararRevision(regresados);
    }
  }

  return (
    <MarcoModal titulo="Regresar al inventario" onCerrar={onCerrar} enviando={enviando} clase="modal-amplio">
      <p className="muted small">Piezas que dejaron en cambio físico. Marca las que ya revisaste y van de regreso a la venta.</p>
      {aviso && <p className="aviso-ok" role="status">{aviso}</p>}
      {revisar.length > 0 && (
        <div className="revisar-regreso">
          <h3>Antes de terminar</h3>
          <p className="muted small">Estas piezas ya están a la venta, pero les falta foto o no salen en el catálogo.</p>
          <ul className="regresar-lista">
            {revisar.map(r => (
              <li key={r.producto.id} className="revisar-fila">
                <span className="regresar-pieza">
                  <strong>{r.producto.nombre}</strong>
                  <span className="muted small">{r.producto.codigo}</span>
                  <span>
                    {r.sinFoto && <span className="chip pendiente">Sin foto</span>} {r.fueraCatalogo && <span className="chip neutro">No está en el catálogo</span>}
                  </span>
                </span>
                <span className="acciones-fila">
                  {r.sinFoto && <button className="btn primario mini" onClick={() => setEditando(r.producto)}>Tomar foto</button>}
                  {r.fueraCatalogo && (
                    <button className="btn mini" disabled={ocupado === r.producto.id} onClick={() => void alCatalogo(r)} title={r.sinFoto ? 'Primero necesita foto' : undefined}>
                      {r.sinFoto ? 'Tomar foto y agregar al catálogo' : '¿Agregar al catálogo?'}
                    </button>
                  )}
                  <button className="btn mini" onClick={() => setRevisar(rs => rs.filter(x => x.producto.id !== r.producto.id))}>Ahora no</button>
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {editando && (
        <ProductoForm
          producto={productos.find(x => x.id === editando.id) ?? editando}
          catalogo={productos}
          perfil={perfil}
          onCerrar={guardado => {
            const id = editando.id;
            setEditando(null);
            if (guardado) {
              // Se vuelve a revisar con lo recién guardado (foto y "mostrar en catálogo").
              setRevisar(rs => rs.filter(x => x.producto.id !== id));
              setAviso('Producto guardado.');
            }
          }}
        />
      )}
      {todas === null ? (
        <p className="muted">Cargando…</p>
      ) : !lista.length ? (
        <p className="muted vacio">{folio ? 'Las piezas de este cambio ya están a la venta.' : 'No hay piezas pendientes de regresar al inventario.'}</p>
      ) : (
        <>
          <BotonCamara titulo="Regresar piezas al inventario" onCodigo={() => {}}
            seguido={{ resolver: resolverSeguido, onConfirmar: confirmarSeguido }} />
          <label className="interruptor regresar-todas">
            <input type="checkbox" checked={todasElegidas} onChange={() => setElegidas(todasElegidas ? new Set() : new Set(lista.map(clave)))} />
            <span>Seleccionar todas ({lista.length})</span>
          </label>
          <ul className="regresar-lista">
            {lista.map(x => (
              <li key={clave(x)}>
                <label>
                  <input type="checkbox" checked={elegidas.has(clave(x))} onChange={() => alternar(clave(x))} />
                  <span className="regresar-pieza">
                    <strong>{x.pieza.nombre}</strong>
                    <span className="muted small">{[x.pieza.codigo, x.pieza.colorOro, x.pieza.variante].filter(Boolean).join(' · ')}</span>
                    <span className="muted small">{x.cliente} · ticket {x.folio} · {fechaCorta(x.fecha)}</span>
                  </span>
                </label>
              </li>
            ))}
          </ul>
        </>
      )}
      {error && <p className="error" role="alert">{error}</p>}
      <AccionesModal>
        <button className="btn" onClick={onCerrar} disabled={enviando}>Cerrar</button>
        <button className="btn primario" disabled={enviando || !elegidas.size} onClick={() => void regresar()}>
          {enviando ? 'Regresando…' : elegidas.size ? `Regresar ${elegidas.size} pieza${elegidas.size === 1 ? '' : 's'}` : 'Regresar al inventario'}
        </button>
      </AccionesModal>
    </MarcoModal>
  );
}

/** Botón con el número de piezas pendientes; abre la lista completa. */
export function BotonRegresarInventario({ perfil }: { perfil: PerfilUsuario }) {
  const lista = usePorRegresar();
  const [abierto, setAbierto] = useState(false);
  const n = lista?.length ?? 0;
  return (
    <>
      <button className={n ? 'btn primario' : 'btn'} onClick={() => setAbierto(true)}>Regresar al inventario{n ? ` (${n})` : ''}</button>
      {abierto && <RegresarInventarioModal perfil={perfil} onCerrar={() => setAbierto(false)} />}
    </>
  );
}
