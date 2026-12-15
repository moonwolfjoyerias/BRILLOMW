// Corre calcularResumenes en un Web Worker (resumenEquipo.worker.ts) para no
// trabar la pantalla. Si no hay Worker (pruebas, aparatos viejos) o falla al
// crearse o al calcular, lo hace como siempre en el hilo principal: el
// resultado es el mismo, solo cambia dónde se calcula.
import type { VersionConfig } from '../comisiones/modelo';
import { versionesConfig } from '../config/configuracion';
import type { Miembro } from './modelo';
import { calcularResumenes, type CuentaResumen, type ResumenCalculado } from './resumenEquipoCalculo';

export interface PedidoResumenes { id: number; miembros: Miembro[]; cuentas: CuentaResumen[]; fecha: string; versiones: VersionConfig[] }
export type RespuestaResumenes = { id: number; ok: true; filas: ResumenCalculado[] } | { id: number; ok: false; error: string };

let worker: Worker | null | undefined; // undefined: no se ha intentado; null: no se pudo
let siguiente = 0;
const esperando = new Map<number, { listo: (f: ResumenCalculado[]) => void; falla: (e: Error) => void }>();

function obtenerWorker(): Worker | null {
  if (worker !== undefined) return worker;
  worker = null;
  if (typeof Worker === 'undefined') return null;
  try {
    const w = new Worker(new URL('./resumenEquipo.worker.ts', import.meta.url), { type: 'module' });
    w.onmessage = (e: MessageEvent<RespuestaResumenes>) => {
      const p = esperando.get(e.data.id);
      if (!p) return;
      esperando.delete(e.data.id);
      if (e.data.ok) p.listo(e.data.filas); else p.falla(new Error(e.data.error));
    };
    // Si el worker se cae (por ejemplo, no se pudo cargar el archivo), lo pendiente se hace en la pantalla.
    w.onerror = ev => {
      ev.preventDefault?.();
      worker = null;
      const pendientes = [...esperando.values()];
      esperando.clear();
      pendientes.forEach(p => p.falla(new Error('El worker de resúmenes falló')));
    };
    worker = w;
  } catch (e) {
    console.warn('Resúmenes de equipo: sin Worker, se calcula en la pantalla', e);
    worker = null;
  }
  return worker;
}

/** Igual que calcularResumenes, pero fuera de la pantalla cuando se puede. */
export async function calcularEnSegundoPlano(miembros: Miembro[], cuentas: CuentaResumen[], hoy: Date): Promise<ResumenCalculado[]> {
  const w = obtenerWorker();
  if (w) {
    try {
      return await new Promise<ResumenCalculado[]>((listo, falla) => {
        const id = ++siguiente;
        esperando.set(id, { listo, falla });
        w.postMessage({ id, miembros, cuentas, fecha: hoy.toISOString(), versiones: versionesConfig() } satisfies PedidoResumenes);
      });
    } catch (e) {
      console.warn('Resúmenes de equipo: el worker falló, se calcula en la pantalla', e);
    }
  }
  return calcularResumenes(miembros, cuentas, hoy);
}

/** Para pruebas: olvida el worker (la siguiente vez se vuelve a intentar crear). */
export function reiniciarWorkerResumenes(): void {
  worker?.terminate();
  worker = undefined;
  esperando.clear();
}
