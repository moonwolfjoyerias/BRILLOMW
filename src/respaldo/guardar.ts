// "Guardar archivo": separado de armar el respaldo. En el navegador lo baja
// como descarga; el programa de escritorio (respaldo nocturno) podrá usar su
// propia forma de guardar con los mismos bytes de empaquetar().
// Ojo: Uint8Array → Blob copia los bytes; se suelta la URL en cuanto se usa.
import type { Bytes } from './formato';

export function descargarArchivo(bytes: Bytes, nombre: string): void {
  const url = URL.createObjectURL(new Blob([bytes], { type: 'application/octet-stream' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = nombre;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
