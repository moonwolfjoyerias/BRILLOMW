// El "motor" de búsqueda: huella de una imagen + índice en memoria + comparar.
// No sabe de qué modelo sale la huella (se le pasa `extraer`), así se prueba
// sin bajar el modelo. En BRILLO corre dentro del Web Worker (worker.ts).
import { armarIndice, buscarParecidas, cuantizar, cumpleFiltros, hayFiltros, normalizar, type EntradaHuella, type FiltrosFoto, type PiezaIndice, type ResultadoBusqueda } from './modelo';

export interface ImagenPlana { data: Uint8ClampedArray; width: number; height: number }
export type Extractor = (img: ImagenPlana) => Promise<ArrayLike<number>>;

export class MotorFoto {
  private indice: PiezaIndice[] = [];
  constructor(private extraer: Extractor, private version: string) {}

  async huella(img: ImagenPlana): Promise<string> {
    return cuantizar(normalizar(await this.extraer(img)));
  }

  ponerIndice(entradas: EntradaHuella[]) {
    this.indice = armarIndice(entradas, this.version);
  }

  /** Agrega o reemplaza una pieza (al generar su huella). */
  ponerPieza(e: EntradaHuella) {
    this.indice = [...this.indice.filter(p => p.productoId !== e.productoId), ...armarIndice([e], this.version)];
  }

  quitarPieza(productoId: string) {
    this.indice = this.indice.filter(p => p.productoId !== productoId);
  }

  get tamano() { return this.indice.length; }

  /** Cuántas piezas con huella cumplen los filtros. */
  contar(filtros: FiltrosFoto): number {
    return hayFiltros(filtros) ? this.indice.filter(p => cumpleFiltros(p.meta, filtros)).length : this.indice.length;
  }

  async buscar(img: ImagenPlana, filtros: FiltrosFoto, n?: number, umbral?: number): Promise<ResultadoBusqueda> {
    if (!this.indice.length) return { tipo: 'sin-huellas' };
    if (hayFiltros(filtros) && !this.contar(filtros)) return { tipo: 'sin-piezas-filtro' };
    return buscarParecidas(normalizar(await this.extraer(img)), this.indice, filtros, n, umbral);
  }
}
