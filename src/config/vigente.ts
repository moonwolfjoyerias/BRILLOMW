// Valor vigente de un parámetro de Configuración, PURO (sin Firebase ni React):
// lo usan config/configuracion.ts en la pantalla y el worker de resúmenes de
// equipo, para que los dos calculen con las mismas reglas.
import type { VersionConfig } from '../comisiones/modelo';

export const hoyISO = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/** Valor vigente de un parámetro en una fecha (por omisión hoy), como obtenerValorVigente(). */
export function valorVigente(versiones: VersionConfig[], tipo: string, parametro: string, fecha = hoyISO()): unknown {
  const v = versiones
    .filter(x => x.tipo === tipo && x.parametro === parametro)
    .sort((a, b) => a.vigenteDesde.localeCompare(b.vigenteDesde))
    .find(x => x.vigenteDesde <= fecha && (!x.vigenteHasta || fecha < x.vigenteHasta));
  return v?.valor;
}

export function numeroVigente(versiones: VersionConfig[], tipo: string, parametro: string, porOmision: number, fecha?: string): number {
  const v = valorVigente(versiones, tipo, parametro, fecha);
  return typeof v === 'number' && Number.isFinite(v) ? v : porOmision;
}
