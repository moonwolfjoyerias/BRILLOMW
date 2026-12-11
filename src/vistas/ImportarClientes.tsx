// Emprendedoras y Líderes (solo Administración):
//  - "Crear cuentas (N)": da usuario y contraseña a quien todavía no tiene.
//  - "Crear cuentas de Mayoreo sin alta (N)": ver CuentasSinAlta.tsx.
import { useMemo, useRef, useState } from 'react';
import { app, db } from '../firebase';
import { equipoActual } from '../plataforma';
import type { PerfilUsuario } from '../sesion/perfil';
import type { PersonaAdmin } from '../personas/modelo';
import type { Miembro } from '../arbol/modelo';
import { crearAccesoCon } from '../sesion/crearAcceso';
import { crearCuentasFaltantes, type CuentaCreada } from '../importar/aplicarClientes';
import { descargarXlsx } from '../exportar/xlsx';
import { AccionesModal, MarcoModal } from './Modal';
import { BotonCuentasSinAlta } from './CuentasSinAlta';

const crearAcceso = crearAccesoCon(app);
const n = (x: number) => x.toLocaleString('es-MX');

function ModalCuentas({ perfil, personas, onCerrar }: { perfil: PerfilUsuario; personas: PersonaAdmin[]; onCerrar: () => void }) {
  const sinCuenta = useMemo(() => personas.filter(p => !p.usuario && !p.firebaseUid && p.estado !== 'baja'), [personas]);
  const [creadas, setCreadas] = useState<CuentaCreada[]>([]);
  const [trabajando, setTrabajando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [arbol, setArbol] = useState<string | null>(null);
  const parar = useRef(false);

  async function crear() {
    parar.current = false;
    setTrabajando(true); setError(null);
    const r = await crearCuentasFaltantes(db, crearAcceso, sinCuenta, personas, perfil, equipoActual(), c => setCreadas(x => [...x, c]), () => parar.current);
    setTrabajando(false);
    setArbol(r.arbol || null);
    if (r.error) setError(r.error);
  }
  const descargar = () =>
    descargarXlsx({ nombre: 'Cuentas', columnas: [{ titulo: 'Nombre', ancho: 34 }, { titulo: 'Usuario', ancho: 12 }, { titulo: 'Contraseña', ancho: 16 }], filas: creadas.map(c => [c.nombre, c.usuario, c.password]) }, 'cuentas-nuevas-mw');

  return (
    <MarcoModal titulo="Crear cuentas que faltan" onCerrar={onCerrar} enviando={trabajando} clase="modal-amplio">
      <p className="muted small">
        {n(sinCuenta.length)} emprendedoras/líderes no tienen cuenta para entrar a la página. A cada una se le da el usuario automático (MW####) y la contraseña
        como al aprobar una solicitud. Firebase permite crear unas 100 cuentas por hora desde un mismo equipo: si llega al límite se detiene y puedes continuar después.
        Descarga la lista para entregarles su usuario y contraseña.
      </p>
      {trabajando && <p role="status">Creando… {n(creadas.length)} de {n(sinCuenta.length + creadas.length)}</p>}
      {error && <p className="error" role="alert">{error}</p>}
      {arbol && <p className="aviso-ok" role="status">{arbol}</p>}
      {creadas.length > 0 && (
        <ul className="lista-cambios">
          {creadas.map(c => <li key={c.personaId}>{c.nombre}: <strong>{c.usuario}</strong> · {c.password}</li>)}
        </ul>
      )}
      <AccionesModal>
        <button className="btn" onClick={() => (trabajando ? (parar.current = true) : onCerrar())}>{trabajando ? 'Detener' : 'Cerrar'}</button>
        {creadas.length > 0 && <button className="btn" onClick={descargar}>Descargar lista (Excel)</button>}
        {!trabajando && sinCuenta.length > 0 && <button className="btn primario" onClick={() => void crear()}>Crear {n(sinCuenta.length)} cuenta{sinCuenta.length === 1 ? '' : 's'}</button>}
      </AccionesModal>
    </MarcoModal>
  );
}

export function BotonesImportarClientes({ perfil, personas, miembros }: { perfil: PerfilUsuario; personas: PersonaAdmin[]; miembros: Miembro[] | null }) {
  const [abierto, setAbierto] = useState<'cuentas' | null>(null);
  const faltan = personas.filter(p => !p.usuario && !p.firebaseUid && p.estado !== 'baja').length;
  return (
    <>
      <BotonCuentasSinAlta perfil={perfil} personas={personas} miembros={miembros} />
      {faltan > 0 && <button className="btn primario" onClick={() => setAbierto('cuentas')}>Crear cuentas ({n(faltan)})</button>}
      {abierto === 'cuentas' && <ModalCuentas perfil={perfil} personas={personas} onCerrar={() => setAbierto(null)} />}
    </>
  );
}
