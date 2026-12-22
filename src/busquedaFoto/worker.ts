/// <reference lib="webworker" />
// Web Worker de la búsqueda por foto: aquí se carga el modelo (transformers.js,
// en el aparato, sin mandar fotos fuera) y se compara contra el índice, así
// BRILLO no se traba. El modelo se baja una vez y queda en el caché del
// navegador (Cache API).
import { env, pipeline, RawImage, type ImageFeatureExtractionPipeline } from '@huggingface/transformers';
import { MODELO_ID, MODELO_VERSION } from './modelo';
import { MotorFoto, type ImagenPlana } from './motor';
import type { Entrada, Salida } from './mensajes';

env.allowLocalModels = false;
env.useBrowserCache = true;

let extractor: Promise<ImageFeatureExtractionPipeline> | null = null;

function cargarModelo(): Promise<ImageFeatureExtractionPipeline> {
  if (!extractor) {
    const avance = new Map<string, { cargado: number; total: number }>();
    extractor = pipeline('image-feature-extraction', MODELO_ID, {
      dtype: 'q8',
      progress_callback: (p: { status: string; file?: string; loaded?: number; total?: number }) => {
        if (p.status === 'progress' && p.file && p.total) {
          avance.set(p.file, { cargado: p.loaded ?? 0, total: p.total });
          const t = [...avance.values()].reduce((s, x) => ({ c: s.c + x.cargado, t: s.t + x.total }), { c: 0, t: 0 });
          responder({ tipo: 'avance', porcentaje: t.t ? Math.round((t.c / t.t) * 100) : 0 });
        }
      }
    }) as Promise<ImageFeatureExtractionPipeline>;
    extractor.catch(() => { extractor = null; });
  }
  return extractor;
}

/** Huella de una imagen: el token CLS de DINOv2 (384 números). */
async function extraer(img: ImagenPlana): Promise<Float32Array> {
  const modelo = await cargarModelo();
  const salida = await modelo(new RawImage(img.data, img.width, img.height, 4));
  const datos = salida.data as Float32Array;
  const dims = salida.dims as number[];
  const ancho = dims[dims.length - 1];
  // [1, tokens, 384] → el primero (CLS); [1, 384] → tal cual.
  return dims.length === 3 ? datos.slice(0, ancho) : datos.slice(0, ancho);
}

const motor = new MotorFoto(extraer, MODELO_VERSION);
const responder = (m: Salida) => (self as unknown as DedicatedWorkerGlobalScope).postMessage(m);

self.onmessage = async (e: MessageEvent<Entrada>) => {
  const m = e.data;
  try {
    switch (m.tipo) {
      case 'cargar': await cargarModelo(); responder({ id: m.id, tipo: 'listo' }); break;
      case 'indice': motor.ponerIndice(m.entradas); responder({ id: m.id, tipo: 'listo', tamano: motor.tamano }); break;
      case 'poner': motor.ponerPieza(m.entrada); responder({ id: m.id, tipo: 'listo', tamano: motor.tamano }); break;
      case 'quitar': motor.quitarPieza(m.productoId); responder({ id: m.id, tipo: 'listo', tamano: motor.tamano }); break;
      case 'contar': responder({ id: m.id, tipo: 'cuenta', cuenta: motor.contar(m.filtros) }); break;
      case 'huella': responder({ id: m.id, tipo: 'huella', huella: await motor.huella(m.imagen) }); break;
      case 'buscar': responder({ id: m.id, tipo: 'resultado', resultado: await motor.buscar(m.imagen, m.filtros) }); break;
    }
  } catch (err) {
    responder({ id: m.id, tipo: 'error', error: String((err as Error)?.message ?? err) });
  }
};
