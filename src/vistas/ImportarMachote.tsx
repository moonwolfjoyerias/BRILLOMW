// Inventario → Carga masiva → "Machote con variantes": descargar el machote
// (Excel con instrucciones), subirlo lleno (Excel o CSV), ver qué se va a
// hacer y guardarlo. Ver importar/machote.ts.
import { useMemo, useState, type ReactNode } from 'react';
import { db } from '../firebase';
import { equipoActual } from '../plataforma';
import type { PerfilUsuario } from '../sesion/perfil';
import { useCatalogo } from '../pagina/useCatalogo';
import { nuevoIdVariante } from '../pagina/edicion';
import { descargarXlsx } from '../exportar/xlsx';
import { leerLibroXlsx } from '../exportar/leerXlsx';
import { leerCsv } from '../importar/aronium';
import { leerTextoArchivo } from '../importar/codificacion';
import { aplicarMachote, type Avance } from '../importar/aplicar';
import { esMachote, hojasMachote, leerMachote, planearMachote, type ProductoMachote } from '../importar/machote';
import { AccionesModal, MarcoModal } from './Modal';

const plural = (n: number, uno: string, varios: string) => `${n.toLocaleString('es-MX')} ${n === 1 ? uno : varios}`;

export const descargarMachote = () => descargarXlsx(hojasMachote(), 'machote-inventario-variantes.xlsx');

/** Renglones del archivo: de la hoja del machote si es Excel, o del CSV. */
async function renglonesDe(f: File): Promise<(string | number | null)[][]> {
  if (/\.xlsx$/i.test(f.name)) {
    const hojas = await leerLibroXlsx(await f.arrayBuffer());
    return (hojas.find(h => /inventario/i.test(h.nombre) && esMachote(h.filas)) ?? hojas.find(h => esMachote(h.filas)) ?? hojas[0])?.filas ?? [];
  }
  // CSV en UTF-8 o Windows-1252 (acentos y Ñ), se detecta solo.
  return leerCsv(await leerTextoArchivo(f));
}

export function ModalMachote({ perfil, onCerrar, pestanas }: { perfil: PerfilUsuario; onCerrar: () => void; pestanas: ReactNode }) {
  const catalogo = useCatalogo();
  const [archivo, setArchivo] = useState('');
  const [productos, setProductos] = useState<ProductoMachote[] | null>(null);
  const [erroresArchivo, setErroresArchivo] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [avance, setAvance] = useState<Avance | null>(null);
  const [resultado, setResultado] = useState<string | null>(null);
  /** Precio elegido de cada anillo cuyas tallas traen precios distintos (por código). */
  const [precios, setPrecios] = useState<Record<string, number>>({});
  const enviando = avance !== null && resultado === null && error === null;

  async function leer(f: File | undefined) {
    setError(null); setProductos(null); setErroresArchivo([]); setResultado(null); setAvance(null); setPrecios({});
    if (!f) return;
    setArchivo(f.name);
    try {
      const r = leerMachote(await renglonesDe(f));
      setErroresArchivo(r.errores);
      setProductos(r.productos);
    } catch (e) {
      setError((e as Error)?.message || 'No se pudo leer el archivo.');
    }
  }

  // Ids de variantes nuevas: se fijan al leer el archivo (no cambian al volver a pintar).
  const porElegir = (productos ?? []).filter(p => p.precios && p.precios.length > 1 && precios[p.codigo] === undefined);
  const conPrecio = useMemo(() => productos?.map(p => (p.precios && precios[p.codigo] !== undefined ? { ...p, precio: precios[p.codigo], precioElegido: true } : p)) ?? null, [productos, precios]);
  const plan = useMemo(() => (conPrecio && !porElegir.length && catalogo.estado === 'listo' ? planearMachote(conPrecio, catalogo.productos, nuevoIdVariante) : null), [conPrecio, porElegir.length, catalogo]);
  const pendientePrecio = erroresArchivo.length ? null : porElegir[0];
  const errores = [...erroresArchivo, ...(plan?.errores ?? [])];
  const cuenta = { nuevo: 0, actualizar: 0, igual: 0 };
  plan?.acciones.forEach(a => cuenta[a.tipo]++);
  const variantes = (productos ?? []).reduce((s, p) => s + p.variantes.length, 0);

  async function importar() {
    if (!plan || errores.length) return;
    const porHacer = plan.acciones.filter(a => a.tipo !== 'igual');
    if (!porHacer.length) { setResultado('No hay nada que cambiar: BRILLO ya tiene el inventario igual que el archivo.'); return; }
    setError(null);
    setAvance({ hechos: 0, total: porHacer.length });
    const r = await aplicarMachote(db, porHacer, perfil, equipoActual(), setAvance);
    if (r.ok) setResultado(`Listo: ${plural(r.nuevos, 'producto nuevo', 'productos nuevos')} y ${plural(r.actualizados, 'actualizado', 'actualizados')}.${r.fallidos.length ? `\n\nNo se pudieron guardar ${r.fallidos.length}:\n${r.fallidos.slice(0, 30).map(f => `• ${f.codigo} ${f.nombre}: ${f.motivo}`).join('\n')}` : ''}`);
    else setError(r.error);
  }

  return (
    <MarcoModal titulo="Carga masiva de inventario" onCerrar={onCerrar} enviando={enviando} clase="modal-amplio">
      {pestanas}
      {!resultado && (
        <>
          <p className="muted small">
            Para productos <strong>con variantes</strong> (color/piedra y talla). Descarga el machote, llénalo con un renglón por variante (repite el código
            del producto en cada renglón) y súbelo. Los productos nuevos se dan de alta con sus variantes; en los que ya existen solo cambian precio,
            descuento y existencias, y se agregan las variantes nuevas. Se puede volver a subir: no se duplica nada.
          </p>
          <div className="acciones izquierda">
            <button className="btn" onClick={descargarMachote}>Descargar machote (Excel)</button>
          </div>
          <label className="campo">
            <span>Machote lleno (.xlsx o .csv)</span>
            <input type="file" accept=".xlsx,.csv,text/csv" disabled={enviando} onChange={e => void leer(e.target.files?.[0])} />
          </label>
        </>
      )}
      {catalogo.estado === 'cargando' && <p className="muted">Cargando catálogo…</p>}

      {productos && !resultado && errores.length > 0 && (
        <div className="error" role="alert">
          <p><strong>Corrige el archivo y vuelve a subirlo</strong> (no se guardó nada):</p>
          <ul>{errores.slice(0, 50).map((e, i) => <li key={i}>{e}</li>)}</ul>
          {errores.length > 50 && <p>…y {errores.length - 50} más.</p>}
        </div>
      )}

      {pendientePrecio && !resultado && (
        <div className="tarjeta parecido">
          <p><strong>Las tallas de este anillo traen precios distintos.</strong> <span className="muted small">({porElegir.length} por revisar)</span></p>
          <p><strong>{pendientePrecio.nombre}</strong> · <code>{pendientePrecio.codigo}</code> · tallas {pendientePrecio.variantes.map(v => v.talla).join(', ')}</p>
          {pendientePrecio.precios!.map(pr => (
            <div key={pr} className="fila-parecido">
              <span>${pr.toLocaleString('es-MX')}</span>
              <button className="btn primario" onClick={() => setPrecios(x => ({ ...x, [pendientePrecio.codigo]: pr }))}>Usar ${pr.toLocaleString('es-MX')}</button>
            </div>
          ))}
          <p className="muted small">Un anillo tiene un solo precio para todas sus tallas. No se guarda nada hasta que elijas.</p>
        </div>
      )}

      {plan && !resultado && !errores.length && (
        <>
          <ul className="resumen-importacion">
            <li><strong>{cuenta.nuevo.toLocaleString('es-MX')}</strong> nuevos</li>
            <li><strong>{cuenta.actualizar.toLocaleString('es-MX')}</strong> se actualizan</li>
            <li><strong>{cuenta.igual.toLocaleString('es-MX')}</strong> ya están igual</li>
          </ul>
          <p className="muted small">{archivo} · {plural(productos!.length, 'producto', 'productos')} · {plural(variantes, 'variante', 'variantes')}</p>
          {plan.avisos.map((a, i) => <p key={i} className="aviso-sin-stock small">{a}</p>)}
          {cuenta.nuevo > 0 && (
            <details>
              <summary>Ver los productos nuevos</summary>
              <ul className="lista-cambios">
                {plan.acciones.flatMap(a => (a.tipo === 'nuevo' ? [a] : [])).slice(0, 200).map(a => (
                  <li key={a.p.codigo}><strong>{a.p.nombre}</strong> <span className="muted small">({a.p.codigo}) · ${a.p.precio} · {plural(a.variantes.length, 'variante', 'variantes')}, {plural(a.variantes.reduce((s, v) => s + v.stock, 0), 'pieza', 'piezas')}</span></li>
                ))}
              </ul>
            </details>
          )}
          {cuenta.actualizar > 0 && (
            <details>
              <summary>Ver lo que se actualiza</summary>
              <ul className="lista-cambios">
                {plan.acciones.flatMap(a => (a.tipo === 'actualizar' ? [a] : [])).slice(0, 200).map(a => (
                  <li key={a.p.codigo}><strong>{a.producto.nombre}</strong> <span className="muted small">({a.p.codigo}): {a.cambios.join(', ')}</span></li>
                ))}
              </ul>
            </details>
          )}
        </>
      )}

      {avance && !resultado && !error && <p role="status">Guardando… {avance.hechos.toLocaleString('es-MX')} de {avance.total.toLocaleString('es-MX')}</p>}
      {resultado && <p className="aviso-ok" role="status" style={{ whiteSpace: 'pre-line' }}>{resultado}</p>}
      {error && <p className="error" role="alert">{error}</p>}
      <AccionesModal>
        <button className="btn" onClick={onCerrar} disabled={enviando}>{resultado ? 'Cerrar' : 'Cancelar'}</button>
        {plan && !resultado && (
          <button className="btn primario" disabled={enviando || errores.length > 0} onClick={() => void importar()}>
            {enviando ? 'Guardando…' : errores.length ? 'Corrige el archivo' : 'Importar'}
          </button>
        )}
      </AccionesModal>
    </MarcoModal>
  );
}
