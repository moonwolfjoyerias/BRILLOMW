const TIEMPO_SIN_VER_MS = 1000;
export const TIEMPO_ERROR_SEGUIDO_MS = 1500;

export function validarExistenciaCorregida(valor: number): string | null {
  return Number.isInteger(valor) && valor >= 0 ? null : 'Escribe una existencia entera, 0 o más.';
}

/** Controla la pausa de confirmación y evita volver a contar etiquetas sostenidas frente a la cámara. */
export class ControlEscaneoSeguido {
  private pendiente: string | null = null;
  private bloqueados = new Map<string, number | null>();
  private terminado = false;
  private cantidad = 0;
  private reanudarErrorEn: number | null = null;

  get escaneadas() { return this.cantidad; }

  detectar(texto: string | null, ahora: number): string | null {
    this.actualizarBloqueos(texto, ahora);
    if (this.terminado || this.pendiente || !texto || this.bloqueados.has(texto)) return null;
    this.pendiente = texto;
    return texto;
  }

  confirmar(texto: string): boolean {
    if (this.terminado || this.pendiente !== texto) return false;
    this.bloquear(texto);
    this.pendiente = null;
    this.reanudarErrorEn = null;
    this.cantidad++;
    return true;
  }

  rechazar(texto: string): boolean {
    if (this.terminado || this.pendiente !== texto) return false;
    this.bloquear(texto);
    this.pendiente = null;
    this.reanudarErrorEn = null;
    return true;
  }

  esperarError(texto: string, ahora: number) {
    if (this.pendiente === texto) this.reanudarErrorEn = ahora + TIEMPO_ERROR_SEGUIDO_MS;
  }

  reanudarError(ahora: number): string | null {
    if (!this.pendiente || this.reanudarErrorEn === null || ahora < this.reanudarErrorEn) return null;
    const texto = this.pendiente;
    this.rechazar(texto);
    return texto;
  }

  terminar() {
    this.terminado = true;
    this.pendiente = null;
    this.reanudarErrorEn = null;
  }

  private bloquear(texto: string) {
    this.bloqueados.set(texto, null);
  }

  private actualizarBloqueos(texto: string | null, ahora: number) {
    for (const [bloqueado, fueraDesde] of this.bloqueados) {
      if (texto === bloqueado) {
        this.bloqueados.set(bloqueado, null);
      } else if (fueraDesde === null) {
        this.bloqueados.set(bloqueado, ahora);
      } else if (ahora - fueraDesde >= TIEMPO_SIN_VER_MS) {
        this.bloqueados.delete(bloqueado);
      }
    }
  }
}
