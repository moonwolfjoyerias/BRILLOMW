// "Cuentas del equipo que no salen aquí (N)": para saber por qué falta alguien
// en Nómina u Horarios sin abrir la base de datos. Solo Administración (es
// quien puede leer las cuentas).
import { useMemo } from 'react';
import { db } from '../firebase';
import { useUsuariosEquipo } from '../nomina/acciones';
import { cuentasQueNoSalen, rolVisible, type CuentaFuera } from '../nomina/cuentas';
import type { Empleado } from '../nomina/modelo';
import type { PerfilUsuario } from '../sesion/perfil';

export function ListaCuentasFuera({ fuera }: { fuera: CuentaFuera[] }) {
  if (!fuera.length) return null;
  return (
    <details className="cuentas-fuera">
      <summary>Cuentas del equipo que no salen aquí ({fuera.length})</summary>
      <ul>
        {fuera.map(c => (
          <li key={c.uid} className={`motivo-${c.motivo}`}>
            <span className="cf-nombre"><strong>{c.nombre}</strong> <span className="muted small">{c.usuario}{c.usuario && c.rol ? ' · ' : ''}{rolVisible(c.rol)}</span></span>
            <span className="cf-motivo">{c.texto}</span>
          </li>
        ))}
      </ul>
    </details>
  );
}

/** En Horarios: `empleados` se omite. En Nómina se pasan para ver también por qué no tiene empleado. */
export function CuentasFuera({ perfil, empleados }: { perfil: PerfilUsuario; empleados?: Empleado[] }) {
  const admin = perfil.rol === 'admin';
  const usuarios = useUsuariosEquipo(db, admin);
  const fuera = useMemo(() => (usuarios ? cuentasQueNoSalen(usuarios, empleados) : []), [usuarios, empleados]);
  if (!admin) return null;
  return <ListaCuentasFuera fuera={fuera} />;
}
