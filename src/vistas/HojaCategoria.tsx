// "Hoja por categoría (Excel)": solo Administración. Se elige una categoría
// (o Todas) y se descarga la hoja de conteo para imprimir y llenar a mano.
// Solo lee el catálogo; no escribe nada en Firebase salvo la nota en
// Actividad de que se descargó. Ver stock/hojaCategoria.ts.
import { useState, type FormEvent } from 'react';
import { db } from '../firebase';
import { PILOTO } from '../piloto';
import { doc, setDoc } from '../datos/firestore';
import { equipoActual } from '../plataforma';
import type { PerfilUsuario } from '../sesion/perfil';
import { conOrigen, nuevoRegistroActividad } from '../pagina/actividad';
import { CATEGORIAS } from '../pagina/opciones';
import { useCatalogo } from '../pagina/useCatalogo';
import { descargarXlsx } from '../exportar/xlsx';
import { fechaLocal } from '../caja/turno';
import { TODAS, libroHoja, nombreArchivoHoja, productosDe } from '../stock/hojaCategoria';
import { MarcoModal } from './Modal';

/** Solo Administración ve el botón. */
export const puedeHojaCategoria = (perfil: Pick<PerfilUsuario, 'rol'>) => perfil.rol === 'admin';

export function BotonHojaCategoria({ perfil }: { perfil: PerfilUsuario }) {
  const [abierto, setAbierto] = useState(false);
  if (!puedeHojaCategoria(perfil)) return null;
  return (
    <>
      <button className="btn" onClick={() => setAbierto(true)}>Hoja por categoría (Excel)</button>
      {abierto && <HojaCategoriaModal perfil={perfil} onCerrar={() => setAbierto(false)} />}
    </>
  );
}

function HojaCategoriaModal({ perfil, onCerrar }: { perfil: PerfilUsuario; onCerrar: () => void }) {
  const catalogo = useCatalogo();
  const [categoria, setCategoria] = useState<string>(CATEGORIAS[0]);
  const [aviso, setAviso] = useState<string | null>(null);
  const productos = catalogo.estado === 'listo' ? catalogo.productos : [];
  const cuantos = categoria === TODAS ? productos.filter(p => !p.servicio).length : productosDe(productos, categoria).length;

  async function descargar(e: FormEvent) {
    e.preventDefault();
    const fecha = fechaLocal();
    descargarXlsx(libroHoja(categoria, productos, fecha), nombreArchivoHoja(categoria, fecha));
    setAviso(`Se descargó la hoja de ${categoria} (${cuantos} producto${cuantos === 1 ? '' : 's'}).`);
    if (PILOTO) return;
    const equipo = equipoActual();
    const r = nuevoRegistroActividad(perfil, 'inventario', 'hoja_por_categoria', conOrigen(`Descargó la hoja de conteo de ${categoria} (${cuantos} productos)`, equipo), equipo);
    await setDoc(doc(db, 'auditoria', r.id), r).catch(() => {});
  }

  return (
    <MarcoModal titulo="Hoja por categoría (Excel)" onCerrar={onCerrar} onEnviar={descargar} sinConfirmar sinConfirmarGuardar>
      <p className="muted small">Una hoja para imprimir y llenar a mano: código de barras, nombre, cantidad del sistema, ¿dónde está? (V1–V10, MM, Caja) y un cuadrito por talla. No cambia nada del inventario.</p>
      <label className="campo">
        <span>Categoría</span>
        <select value={categoria} onChange={ev => { setCategoria(ev.target.value); setAviso(null); }} aria-label="Categoría">
          {CATEGORIAS.map(c => <option key={c} value={c}>{c}</option>)}
          <option value={TODAS}>Todas (una hoja por categoría)</option>
        </select>
      </label>
      {catalogo.estado === 'cargando' ? <p className="muted small">Cargando productos…</p> : <p className="small">{cuantos} producto{cuantos === 1 ? '' : 's'}</p>}
      {aviso && <p className="aviso-ok small" role="status">{aviso}</p>}
      <button type="submit" className="btn primario ancho" disabled={catalogo.estado !== 'listo'}>Descargar Excel</button>
    </MarcoModal>
  );
}
