export interface CompraActivaDesde {
  personaId: string;
  tipo: 'venta' | 'apartado';
  estado: string;
  fechaCuenta: string | null;
  normal?: number;
  monto?: number;
}

export interface ResumenCompraDesde {
  compras: number;
  monto: number;
  ultimaCompra: string;
}

export function fechaMexico(ahora = new Date()): string {
  const partes = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Mexico_City',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).formatToParts(ahora);
  const parte = (tipo: string) => partes.find(p => p.type === tipo)?.value ?? '';
  return `${parte('year')}-${parte('month')}-${parte('day')}`;
}

export function rangoFechaMexico(desde: string, ahora = new Date()) {
  const hoy = fechaMexico(ahora);
  return {
    hoy,
    desde: new Date(`${desde}T00:00:00-06:00`).toISOString(),
    hasta: new Date(`${hoy}T23:59:59.999-06:00`).toISOString()
  };
}

export function fechaCortaMexico(fecha: string): string {
  const instante = /^\d{4}-\d{2}-\d{2}$/.test(fecha)
    ? new Date(`${fecha}T12:00:00-06:00`)
    : new Date(fecha);
  return instante.toLocaleDateString('es-MX', {
    timeZone: 'America/Mexico_City',
    day: 'numeric',
    month: 'short',
    year: 'numeric'
  });
}

export function resumirComprasDesde(
  compras: readonly CompraActivaDesde[],
  desde: string,
  hasta: string
): Map<string, ResumenCompraDesde> {
  const resumen = new Map<string, ResumenCompraDesde>();
  compras.forEach(compra => {
    const fecha = compra.fechaCuenta;
    if (compra.estado !== 'confirmada' || !fecha || fecha < desde || fecha > hasta) return;
    const actual = resumen.get(compra.personaId) ?? { compras: 0, monto: 0, ultimaCompra: '' };
    actual.compras += 1;
    actual.monto += compra.tipo === 'venta' ? Number(compra.normal) || 0 : Number(compra.monto) || 0;
    if (fecha > actual.ultimaCompra) actual.ultimaCompra = fecha;
    resumen.set(compra.personaId, actual);
  });
  resumen.forEach(r => { r.monto = Math.round(r.monto * 100) / 100; });
  return resumen;
}
