// Inventario → "Carga masiva de inventario": sube el CSV del inventario (el
// formato de Aronium: Name, SKU, Quantity…), enseña qué se va a hacer,
// pregunta por los códigos parecidos y escribe todo. Si el archivo es una
// foto de cierta hora, se puede descontar lo que BRILLO movió después
// (ventas, cambios, apartados…). Se puede volver a subir: no se duplica nada.
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { collection, getDocs, query, where } from '../datos/firestore';
import { COL_MOVIMIENTOS_STOCK } from '../stock/modelo';
import { db } from '../firebase';
import { equipoActual } from '../plataforma';
import type { PerfilUsuario } from '../sesion/perfil';
import type { Producto } from '../pagina/producto';
import { useCatalogo } from '../pagina/useCatalogo';
import { ajustarFila, ajustarPlan, filaDe, leerInventario, netoMovimientos, planear, type AccionAnillo, type FilaAronium } from '../importar/aronium';
import { aplicarImportacion, type Avance, type DecisionCarga } from '../importar/aplicar';
import { leerTextoArchivo } from '../importar/codificacion';
import { AccionesModal, MarcoModal } from './Modal';
import { ModalMachote } from './ImportarMachote';

const plural = (n: number, uno: string, varios: string) => `${n.toLocaleString('es-MX')} ${n === 1 ? uno : varios}`;
/** Hoy a las 00:00 en formato de <input type="datetime-local">. */
function hoyInicio(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T00:00`;
}

function ModalImportar({ perfil, onCerrar, pestanas }: { perfil: PerfilUsuario; onCerrar: () => void; pestanas: ReactNode }) {
  const catalogo = useCatalogo();
  const [archivo, setArchivo] = useState('');
  const [filas, setFilas] = useState<FilaAronium[] | null>(null);
  const [descontar, setDescontar] = useState(false);
  const [desde, setDesde] = useState(hoyInicio);
  const [netos, setNetos] = useState<Map<string, number> | null>(null);
  const [movs, setMovs] = useState<{ cuantos: number; error?: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** Respuesta de cada código parecido: id del producto de BRILLO, o 'otro'. */
  const [respuestas, setRespuestas] = useState<Record<number, string>>({});
  /** Precio elegido de cada anillo cuyas tallas traen precios distintos (por código base). */
  const [precios, setPrecios] = useState<Record<string, number>>({});
  const [avance, setAvance] = useState<Avance | null>(null);
  const [resultado, setResultado] = useState<string | null>(null);
  const enviando = avance !== null && resultado === null && error === null;

  async function leer(f: File | undefined) {
    setError(null); setFilas(null); setRespuestas({}); setPrecios({}); setResultado(null); setAvance(null);
    if (!f) return;
    if (catalogo.estado !== 'listo') { setError('Espera a que cargue el catálogo y vuelve a elegir el archivo.'); return; }
    setArchivo(f.name);
    // UTF-8 o Windows-1252 (acentos y Ñ), se detecta solo.
    const r = leerInventario(await leerTextoArchivo(f));
    if ('error' in r) { setError(r.error); return; }
    setFilas(r.filas);
  }

  // Movimientos de BRILLO desde la hora del archivo (para descontarlos).
  useEffect(() => {
    setNetos(null); setMovs(null);
    if (!descontar || !desde) return;
    const iso = new Date(desde).toISOString();
    let vivo = true;
    getDocs(query(collection(db, COL_MOVIMIENTOS_STOCK), where('fecha', '>=', iso)))
      .then(s => {
        if (!vivo) return;
        const lista = s.docs.map(d => d.data() as { productoId: string; varianteId: string; cantidad: number; nota?: string });
        setNetos(netoMovimientos(lista));
        setMovs({ cuantos: lista.length });
      })
      .catch(() => vivo && setMovs({ cuantos: 0, error: 'No se pudieron leer los movimientos de BRILLO. Revisa la conexión.' }));
    return () => { vivo = false; };
  }, [descontar, desde]);

  const listoMovs = !descontar || (netos !== null);
  const plan = useMemo(() => {
    if (!filas || catalogo.estado !== 'listo' || !listoMovs) return null;
    return ajustarPlan(planear(filas, catalogo.productos), descontar ? netos : null);
  }, [filas, catalogo, descontar, netos, listoMovs]);
  const descontados = useMemo(() => (plan?.acciones ?? []).filter(a => (a.tipo === 'anillo' ? a.filas.some(f => f.descontado) : filaDe(a).descontado)).length, [plan]);

  const cuenta = useMemo(() => {
    const c = { nuevo: 0, actualizar: 0, igual: 0, parecido: 0, anillo: 0, separado: 0 };
    plan?.acciones.forEach(a => c[a.tipo]++);
    return c;
  }, [plan]);
  const anillos = useMemo(() => (plan?.acciones ?? []).flatMap(a => (a.tipo === 'anillo' ? [a] : [])), [plan]);
  const separados = useMemo(() => (plan?.acciones ?? []).flatMap(a => (a.tipo === 'separado' ? [a] : [])), [plan]);
  const precioDe = (a: AccionAnillo) => (a.precios.length === 1 ? a.precios[0] : precios[a.base]);
  const sinPrecio = anillos.filter(a => precioDe(a) === undefined);
  const pendientePrecio = sinPrecio[0];
  const parecidos = useMemo(() => (plan?.acciones ?? []).flatMap(a => (a.tipo === 'parecido' ? [a] : [])), [plan]);
  const pendiente = parecidos.find(a => !respuestas[a.fila.renglon]);
  const faltan = parecidos.filter(a => !respuestas[a.fila.renglon]).length;

  function responder(fila: FilaAronium, valor: string, todos = false) {
    setRespuestas(r => {
      const n = { ...r, [fila.renglon]: valor };
      if (todos) parecidos.forEach(a => { if (!n[a.fila.renglon]) n[a.fila.renglon] = valor === 'otro' ? 'otro' : a.candidatos[0].id; });
      return n;
    });
  }

  async function importar() {
    if (!plan || faltan || sinPrecio.length) return;
    const productos = new Map<string, Producto>(catalogo.estado === 'listo' ? catalogo.productos.map(p => [p.id, p]) : []);
    const decisiones: DecisionCarga[] = [];
    for (const a of plan.acciones) {
      if (a.tipo === 'igual' || a.tipo === 'separado') continue;
      if (a.tipo === 'anillo') {
        const precio = precioDe(a)!;
        const mismo = a.producto && !a.cambios.length && Math.round(a.producto.precioEtiqueta * 100) === Math.round(precio * 100);
        if (!mismo) decisiones.push({ anillo: a, precio });
        continue;
      }
      if (a.tipo === 'nuevo') decisiones.push({ fila: a.fila, producto: null });
      else if (a.tipo === 'actualizar') decisiones.push({ fila: a.fila, producto: a.producto });
      else {
        const r = respuestas[a.fila.renglon];
        const producto = r === 'otro' ? null : productos.get(r) ?? null;
        decisiones.push({ fila: ajustarFila(a.fila, producto, descontar ? netos : null), producto });
      }
    }
    if (!decisiones.length) { setResultado('No hay nada que cambiar: BRILLO ya tiene el inventario igual que el archivo.'); return; }
    setError(null);
    setAvance({ hechos: 0, total: decisiones.length });
    const r = await aplicarImportacion(db, decisiones, perfil, equipoActual(), setAvance);
    if (r.ok) setResultado(`Listo: ${plural(r.nuevos, 'producto nuevo', 'productos nuevos')} y ${plural(r.actualizados, 'actualizado', 'actualizados')}. Los nuevos quedaron como "solo tienda" (no salen en el catálogo).${r.fallidos.length ? `\n\nNo se pudieron importar ${r.fallidos.length}:\n${r.fallidos.slice(0, 30).map(f => `• ${f.codigo} ${f.nombre}: ${f.motivo}`).join('\n')}${r.fallidos.length > 30 ? `\n…y ${r.fallidos.length - 30} más` : ''}` : ''}`);
    else setError(r.error);
  }

  return (
    <MarcoModal titulo="Carga masiva de inventario" onCerrar={onCerrar} enviando={enviando} clase="modal-amplio">
      {pestanas}
      {!resultado && (
        <>
          <p className="muted small">
            Sube el archivo CSV del inventario (columnas Name, ProductGroup, SKU, Price, Quantity…, como el que exportaba Aronium). Si el código ya existe se actualizan precio, existencia y mínimo
            (fotos, nombre y "mostrar en catálogo" se quedan igual); si no existe se da de alta como <strong>solo tienda</strong>. Las existencias
            negativas se ponen en 0. Puedes volver a subirlo cuando quieras: no se duplica nada.
          </p>
          <label className="campo">
            <span>Archivo de inventario (.csv)</span>
            <input type="file" accept=".csv,text/csv" disabled={enviando} onChange={e => void leer(e.target.files?.[0])} />
          </label>
          <label className="check">
            <input type="checkbox" checked={descontar} disabled={enviando} onChange={e => setDescontar(e.target.checked)} />
            El archivo es el inventario de una hora anterior: descontar lo que BRILLO movió desde entonces
          </label>
          {descontar && (
            <div className="campo-desde">
              <label className="campo">
                <span>Hora del inventario del archivo</span>
                <input type="datetime-local" value={desde} max={hoyInicio().slice(0, 10) + 'T23:59'} disabled={enviando} onChange={e => setDesde(e.target.value)} />
              </label>
              <p className="muted small">
                A la cantidad del archivo se le restan las ventas y apartados hechos desde esa hora, y se le suma lo que regresó (cambios físicos, cancelaciones)
                y las entradas. Solo aplica a productos de una variante.
                {movs && !movs.error && <> Movimientos encontrados: <strong>{movs.cuantos.toLocaleString('es-MX')}</strong>.</>}
              </p>
              {movs?.error && <p className="error" role="alert">{movs.error}</p>}
            </div>
          )}
        </>
      )}
      {catalogo.estado === 'cargando' && <p className="muted">Cargando catálogo…</p>}

      {plan && !resultado && (
        <>
          <ul className="resumen-importacion">
            <li><strong>{cuenta.nuevo.toLocaleString('es-MX')}</strong> nuevos</li>
            <li><strong>{cuenta.actualizar.toLocaleString('es-MX')}</strong> se actualizan</li>
            <li><strong>{cuenta.igual.toLocaleString('es-MX')}</strong> ya están igual</li>
            <li><strong>{cuenta.parecido.toLocaleString('es-MX')}</strong> con código parecido</li>
            {cuenta.anillo > 0 && <li><strong>{cuenta.anillo.toLocaleString('es-MX')}</strong> anillos con tallas</li>}
          </ul>
          <p className="muted small">
            {archivo} · {plural(plan.acciones.reduce((n, a) => n + ('filas' in a ? a.filas.length : 1), 0) + plan.repetidos.length, 'renglón', 'renglones')}
            {descontar ? ` · ${plural(descontados, 'producto ajustado', 'productos ajustados')} por lo que se movió en BRILLO` : ''}
            {plan.negativos ? ` · ${plural(plan.negativos, 'existencia negativa queda', 'existencias negativas quedan')} en 0` : ''}
            {plan.repetidos.length ? ` · ${plural(plan.repetidos.length, 'renglón se omite', 'renglones se omiten')} porque su código ya venía antes en el archivo (${plan.repetidos.slice(0, 5).map(f => f.codigo).join(', ')}${plan.repetidos.length > 5 ? '…' : ''})` : ''}
          </p>
          {plan.danados > 0 && (
            <p className="aviso-sin-stock small">
              {plural(plan.danados, 'producto trae', 'productos traen')} el código dañado por Excel (por ejemplo "4.12103E+11"): se importan sin código y se reconocen por su nombre.
              Para conservar esos códigos, exporta de Aronium y sube el archivo sin abrirlo ni guardarlo en Excel.
            </p>
          )}

          {separados.length > 0 && (
            <div className="aviso-sin-stock small" role="alert">
              <p><strong>{plural(separados.length, 'anillo está separado', 'anillos están separados')} en BRILLO</strong> (un producto por talla), así que no se cargan:</p>
              <ul>{separados.slice(0, 10).map(a => <li key={a.base}><code>{a.base}</code>: {a.productos.map(p => p.codigo).join(', ')}</li>)}</ul>
              <p>Júntalos en Inventario → <strong>Juntar tallas</strong> y vuelve a subir el archivo.</p>
            </div>
          )}

          {pendientePrecio && (
            <div className="tarjeta parecido">
              <p><strong>Las tallas de este anillo traen precios distintos.</strong> <span className="muted small">({sinPrecio.length} por revisar)</span></p>
              <p><strong>{pendientePrecio.nombre}</strong> · <code>{pendientePrecio.base}</code></p>
              {pendientePrecio.precios.map(pr => (
                <div key={pr} className="fila-parecido">
                  <span>${pr.toLocaleString('es-MX')} en {pendientePrecio.filas.filter(f => Math.round(f.precio * 100) === Math.round(pr * 100)).map(f => `talla ${pendientePrecio.tallas.find(t => t.fila.renglon === f.renglon)?.talla ?? ''}`).join(', ')}</span>
                  <button className="btn primario" onClick={() => setPrecios(x => ({ ...x, [pendientePrecio.base]: pr }))}>Usar ${pr.toLocaleString('es-MX')}</button>
                </div>
              ))}
              <p className="muted small">Un anillo tiene un solo precio para todas sus tallas. No se guarda nada hasta que elijas.</p>
            </div>
          )}

          {anillos.length > 0 && (
            <details open={anillos.length <= 5}>
              <summary>Ver anillos con tallas ({anillos.length})</summary>
              <ul className="lista-cambios">
                {anillos.slice(0, 200).map(a => (
                  <li key={a.base}>
                    <strong>{a.nombre}</strong> <span className="muted small">({a.base}) · {a.producto ? (a.cambios.length ? 'se actualiza' : 'ya está igual') : 'nuevo'}
                      {precioDe(a) !== undefined ? ` · $${precioDe(a)!.toLocaleString('es-MX')}` : ' · falta elegir precio'}</span>
                    <br />
                    <span className="small">{a.tallas.map(t => `Talla ${t.talla}: ${t.antes !== null && t.antes !== t.fila.cantidad ? `${t.antes} → ` : ''}${t.fila.cantidad}${t.antes === null && a.producto ? ' (nueva)' : ''}`).join(' · ')}</span>
                  </li>
                ))}
              </ul>
            </details>
          )}

          {pendiente && (
            <div className="tarjeta parecido">
              <p><strong>¿Es el mismo producto?</strong> <span className="muted small">({faltan} por revisar)</span></p>
              <p>En el archivo: <strong>{pendiente.fila.nombre}</strong> · código <code>{pendiente.fila.codigo}</code> · ${pendiente.fila.precio}</p>
              {pendiente.candidatos.map(p => (
                <div key={p.id} className="fila-parecido">
                  <span>En BRILLO: <strong>{p.nombre}</strong> · código <code>{p.codigo}</code> · ${p.precioEtiqueta}</span>
                  <button className="btn primario" onClick={() => responder(pendiente.fila, p.id)}>Es el mismo</button>
                </div>
              ))}
              <AccionesModal>
                <button className="btn" onClick={() => responder(pendiente.fila, 'otro')}>Es otro producto</button>
                {faltan > 1 && <button className="btn" onClick={() => responder(pendiente.fila, pendiente.candidatos[0].id, true)}>Todos son el mismo</button>}
                {faltan > 1 && <button className="btn" onClick={() => responder(pendiente.fila, 'otro', true)}>Todos son otros</button>}
              </AccionesModal>
            </div>
          )}

          {cuenta.actualizar > 0 && (
            <details>
              <summary>Ver lo que se actualiza</summary>
              <ul className="lista-cambios">
                {plan.acciones.flatMap(a => (a.tipo === 'actualizar' ? [a] : [])).slice(0, 200).map(a => (
                  <li key={a.fila.renglon}><strong>{a.producto.nombre}</strong> <span className="muted small">({a.fila.codigo}): {a.cambios.join(', ')}{a.fila.descontado ? ` (archivo ${a.fila.cantidad - a.fila.descontado}, movido en BRILLO ${a.fila.descontado > 0 ? '+' : ''}${a.fila.descontado})` : ''}</span></li>
                ))}
              </ul>
            </details>
          )}
        </>
      )}

      {avance && !resultado && !error && <p role="status">Importando… {avance.hechos.toLocaleString('es-MX')} de {avance.total.toLocaleString('es-MX')}</p>}
      {resultado && <p className="aviso-ok" role="status" style={{ whiteSpace: 'pre-line' }}>{resultado}</p>}
      {error && <p className="error" role="alert">{error}</p>}
      <AccionesModal>
        <button className="btn" onClick={onCerrar} disabled={enviando}>{resultado ? 'Cerrar' : 'Cancelar'}</button>
        {plan && !resultado && (
          <button className="btn primario" disabled={enviando || faltan > 0 || sinPrecio.length > 0} onClick={() => void importar()}>
            {enviando ? 'Importando…' : faltan ? `Revisa ${faltan} parecido${faltan === 1 ? '' : 's'}` : sinPrecio.length ? `Elige el precio de ${plural(sinPrecio.length, 'anillo', 'anillos')}` : 'Importar'}
          </button>
        )}
      </AccionesModal>
    </MarcoModal>
  );
}

export function BotonImportarAronium({ perfil }: { perfil: PerfilUsuario }) {
  const [abierto, setAbierto] = useState(false);
  const [modo, setModo] = useState<'machote' | 'aronium'>('machote');
  const cerrar = () => setAbierto(false);
  const pestanas = (
    <nav className="pestanas" aria-label="Tipo de archivo">
      <button className={modo === 'machote' ? 'nav-boton activo' : 'nav-boton'} onClick={() => setModo('machote')}>Machote con variantes</button>
      <button className={modo === 'aronium' ? 'nav-boton activo' : 'nav-boton'} onClick={() => setModo('aronium')}>Archivo de Aronium</button>
    </nav>
  );
  return (
    <>
      <button className="btn" onClick={() => setAbierto(true)}>Carga masiva</button>
      {abierto && (modo === 'machote'
        ? <ModalMachote perfil={perfil} onCerrar={cerrar} pestanas={pestanas} />
        : <ModalImportar perfil={perfil} onCerrar={cerrar} pestanas={pestanas} />)}
    </>
  );
}
