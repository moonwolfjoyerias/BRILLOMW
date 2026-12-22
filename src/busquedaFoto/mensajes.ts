// Mensajes entre BRILLO y el Web Worker de la búsqueda por foto.
import type { EntradaHuella, FiltrosFoto, ResultadoBusqueda } from './modelo';
import type { ImagenPlana } from './motor';

export type Entrada =
  | { id: number; tipo: 'cargar' }
  | { id: number; tipo: 'indice'; entradas: EntradaHuella[] }
  | { id: number; tipo: 'poner'; entrada: EntradaHuella }
  | { id: number; tipo: 'quitar'; productoId: string }
  | { id: number; tipo: 'contar'; filtros: FiltrosFoto }
  | { id: number; tipo: 'huella'; imagen: ImagenPlana }
  | { id: number; tipo: 'buscar'; imagen: ImagenPlana; filtros: FiltrosFoto };

export type Salida =
  | { tipo: 'avance'; porcentaje: number }
  | { id: number; tipo: 'listo'; tamano?: number }
  | { id: number; tipo: 'cuenta'; cuenta: number }
  | { id: number; tipo: 'huella'; huella: string }
  | { id: number; tipo: 'resultado'; resultado: ResultadoBusqueda }
  | { id: number; tipo: 'error'; error: string };
