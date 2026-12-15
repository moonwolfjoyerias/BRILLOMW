// Web Worker de los resúmenes de equipo: arma, recorta y calcula el hash de
// cada resumen FUERA del hilo de la pantalla (con 641 personas el cálculo
// tardaba más de 1 s y trababa BRILLO). No lee ni escribe Firebase: recibe el
// árbol, las cuentas, la fecha y la Configuración vigente, y regresa
// { personaId, resumen, hash, recortado } por persona.
import { usarConfiguracionPlan } from './modelo';
import { calcularResumenes } from './resumenEquipoCalculo';
import { numeroVigente } from '../config/vigente';
import type { PedidoResumenes, RespuestaResumenes } from './resumenEquipoSegundoPlano';

self.onmessage = (e: MessageEvent<PedidoResumenes>) => {
  const { id, miembros, cuentas, fecha, versiones } = e.data;
  try {
    // Las reglas del plan (rangos, % de comisión) son las mismas que usa la pantalla.
    usarConfiguracionPlan((tipo, parametro, porOmision, f) => numeroVigente(versiones, tipo, parametro, porOmision, f));
    const filas = calcularResumenes(miembros, cuentas, new Date(fecha));
    (self as unknown as Worker).postMessage({ id, ok: true, filas } satisfies RespuestaResumenes);
  } catch (err) {
    (self as unknown as Worker).postMessage({ id, ok: false, error: String((err as Error)?.message ?? err) } satisfies RespuestaResumenes);
  }
};
