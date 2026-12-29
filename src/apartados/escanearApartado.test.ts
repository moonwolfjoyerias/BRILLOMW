// Escanear una pieza que está en los apartados de la e/l elegida, y "Buscar en la cuenta".
// Datos de prueba "claude_prueba" (nunca la base real).
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { normalizarVentana } from './modelo';
import { apartadosDeCliente, lineaDeApartado, piezaApartadaPorEscaneo } from './cobroEnCaja';
import { calcularTotales, PUBLICO_GENERAL, type LineaCarrito } from '../venta/carrito';
import { filtrarCuenta, PIEZAS_PARA_BUSCAR } from '../venta/buscarEnCuenta';

const pz = (id: string, productoId: string, varianteId: string, saldo: number, fechaSolicitud: string) => ({
  id, productoId, varianteId, producto: productoId === 'claude_prueba_ojo' ? 'Ojo turco celeste' : 'Anillo Luna Demo', variante: 'Celeste',
  colorOro: '', material: null, precio: saldo, total: saldo, pagos: [], saldo, estado: 'activa', fechaSolicitud
});
// Ventana A vence después que B; las dos tienen un "Ojo turco celeste".
const A = normalizarVentana('claude_prueba_A', { usuarioId: 'claude_prueba_ana', usuarioNombre: 'Ana Demo', estado: 'activa', fechaInicio: '2026-12-01', fechaVencimiento: '2027-01-20T00:00:00.000Z', depositoApartadoDisponible: 0,
  apartados: [pz('a1', 'claude_prueba_ojo', 'v-cel', 225, '2026-12-01T10:00:00.000Z'), pz('a2', 'claude_prueba_anillo', 'v1', 400, '2026-12-01T10:00:00.000Z')] });
const B = normalizarVentana('claude_prueba_B', { usuarioId: 'claude_prueba_ana', usuarioNombre: 'Ana Demo', estado: 'activa', fechaInicio: '2026-12-05', fechaVencimiento: '2027-01-10T00:00:00.000Z', depositoApartadoDisponible: 0,
  apartados: [pz('b1', 'claude_prueba_ojo', 'v-cel', 180, '2026-12-05T10:00:00.000Z')] });
const grupos = apartadosDeCliente([A, B], 'claude_prueba_ana');

/** Lo que hace la caja al escanear: si es de su apartado entra como apartado; si no, venta normal. */
function escanear(carrito: LineaCarrito[], productoId: string, varianteId: string | null, personaId: string | null): { carrito: LineaCarrito[]; comoApartado: boolean } {
  const x = personaId ? piezaApartadaPorEscaneo(apartadosDeCliente([A, B], personaId), carrito, productoId, varianteId) : null;
  if (x) return { carrito: [...carrito, lineaDeApartado(x.ventana, x.pieza)], comoApartado: true };
  return { carrito: [...carrito, { clave: `venta-${carrito.length}`, productoId, varianteId, nombre: 'venta normal' } as LineaCarrito], comoApartado: false };
}

describe('escanear una pieza apartada', () => {
  it('con su e/l elegida entra como apartado, con lo que falta (precio = saldo) y su depósito', () => {
    const r = escanear([], 'claude_prueba_anillo', 'v1', 'claude_prueba_ana');
    expect(r.comoApartado).toBe(true);
    expect(r.carrito[0]).toMatchObject({ precioEtiqueta: 400, productoId: null, apartado: { ventanaId: 'claude_prueba_A', piezaId: 'a2' } });
    expect(r.carrito[0]).toEqual(lineaDeApartado(A, A.apartados[1]));
  });
  it('dos iguales: dos escaneos (primero la que vence antes); el tercero es venta normal', () => {
    let c: LineaCarrito[] = [];
    let r = escanear(c, 'claude_prueba_ojo', 'v-cel', 'claude_prueba_ana'); c = r.carrito;
    expect(r.comoApartado).toBe(true);
    expect(c[0].apartado).toMatchObject({ ventanaId: 'claude_prueba_B', piezaId: 'b1' });
    expect(c[0].precioEtiqueta).toBe(180);
    r = escanear(c, 'claude_prueba_ojo', 'v-cel', 'claude_prueba_ana'); c = r.carrito;
    expect(r.comoApartado).toBe(true);
    expect(c[1].apartado).toMatchObject({ ventanaId: 'claude_prueba_A', piezaId: 'a1' });
    r = escanear(c, 'claude_prueba_ojo', 'v-cel', 'claude_prueba_ana');
    expect(r.comoApartado).toBe(false);
  });
  it('si vencen igual, primero la más vieja', () => {
    const C = normalizarVentana('claude_prueba_C', { usuarioId: 'claude_prueba_bea', usuarioNombre: 'Bea Demo', estado: 'activa', fechaInicio: '2026-12-01', fechaVencimiento: '2027-01-10T00:00:00.000Z', depositoApartadoDisponible: 0,
      apartados: [pz('n', 'claude_prueba_ojo', 'v-cel', 100, '2026-12-09T00:00:00.000Z'), pz('v', 'claude_prueba_ojo', 'v-cel', 100, '2026-12-02T00:00:00.000Z')] });
    expect(piezaApartadaPorEscaneo(apartadosDeCliente([C], 'claude_prueba_bea'), [], 'claude_prueba_ojo', 'v-cel')?.pieza.id).toBe('v');
  });
  it('otra variante o pieza que no apartó: venta normal', () => {
    expect(piezaApartadaPorEscaneo(grupos, [], 'claude_prueba_ojo', 'v-rojo')).toBeNull();
    expect(piezaApartadaPorEscaneo(grupos, [], 'claude_prueba_otra', null)).toBeNull();
  });
  it('Público general: como hoy (venta normal, el bloqueo al cobrar no cambia)', () => {
    expect(escanear([], 'claude_prueba_ojo', 'v-cel', null).comoApartado).toBe(false);
    const fuente = readFileSync('src/vistas/Vender.tsx', 'utf8');
    expect(fuente).toContain("if (cliente.tipo === 'publico') return false;");
    expect(fuente).toContain('if (!onApartado?.(exacto.producto.id, exacto.varianteId)) tomar(exacto.producto, exacto.varianteId);');
  });
});

describe('Buscar en la cuenta', () => {
  const linea = (i: number, nombre: string, codigo: string, variante = ''): LineaCarrito => ({
    clave: `l${i}`, productoId: `p${i}`, varianteId: 'v', descripcion: nombre, nombre, categoria: 'Anillos', colorOro: '', variante, codigo,
    material: 'oro-laminado', cantidad: 1, precioEtiqueta: 100 + i, descuentoMayoreo: 0, esServicio: false, disponible: 5
  });
  const carrito = [linea(1, 'Anillo Corazón', 'MWA001', '7'), linea(2, 'Arete Luna', 'MWB002'), linea(3, 'Collar Sol', 'MWC003', 'Dorado'), ...Array.from({ length: 25 }, (_, i) => linea(10 + i, `Pulsera Demo ${i}`, `MWP${100 + i}`))];

  it('filtra por nombre, código o variante, sin acentos ni mayúsculas', () => {
    expect(filtrarCuenta(carrito, 'corazon').map(l => l.clave)).toEqual(['l1']);
    expect(filtrarCuenta(carrito, 'mwb002').map(l => l.clave)).toEqual(['l2']);
    expect(filtrarCuenta(carrito, 'DORADO').map(l => l.clave)).toEqual(['l3']);
    expect(filtrarCuenta(carrito, 'pulsera').length).toBe(25);
    expect(filtrarCuenta(carrito, '  ')).toHaveLength(28);
    expect(PIEZAS_PARA_BUSCAR).toBe(5);
  });
  it('no cambia el total ni lo que se cobra (los totales usan todas las piezas)', () => {
    const antes = calcularTotales(carrito, PUBLICO_GENERAL);
    filtrarCuenta(carrito, 'corazon');
    expect(calcularTotales(carrito, PUBLICO_GENERAL)).toEqual(antes);
    const fuente = readFileSync('src/vistas/Vender.tsx', 'utf8');
    expect(fuente).toContain('const totales = calcularTotales(carrito, cliente, promos);');
    expect(fuente.match(/filtrarCuenta\(/g)?.length).toBe(3);
  });
});
