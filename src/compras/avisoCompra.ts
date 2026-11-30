// Aviso de que cambió una compra de una e/l (venta, cancelación, pedido
// confirmado, apartado liquidado o confirmado). La app lo conecta al
// arrancar con la sincronización de puntos (compras/sincronizar.ts); en las
// pruebas no hace nada.
type Receptor = (personaId: string, fechaCuenta?: string) => void;
let receptor: Receptor | null = null;

export function alCambiarCompra(f: Receptor | null) {
  receptor = f;
}

export function avisarCompra(personaId: string | null | undefined, fechaCuenta?: string | null) {
  if (!personaId || !receptor) return;
  try { receptor(personaId, fechaCuenta ?? undefined); } catch { /* no detiene la venta */ }
}
