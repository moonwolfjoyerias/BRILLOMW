// Ticket de verificación con la etiqueta del producto, depósito del apartado en
// Cobrar y miniaturas de la foto de cada variante. Solo cálculos y HTML: nada
// sale a Firebase. Datos inventados "claude_prueba".
import { readFileSync } from 'node:fs';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';

vi.mock('../piloto', () => ({ PILOTO: false }));
vi.mock('../firebase', () => ({ db: {}, auth: {}, storage: {} }));

import { TicketPresupuesto, TicketVerificacion, etiquetaVerificacion } from './CajaExtras';
import { Cobro } from './Vender';
import { DepositosEnCaja } from './ApartadosEnCaja';
import { ElegirFotoVariante, fotoElegidaVariante } from './ProductoForm';
import { normalizarVentana } from '../apartados/modelo';
import { conDeposito, conEtiquetaOriginal, depositosDelCarrito, etiquetaDeProducto, lineaDeApartado, totalDepositoAplicado } from '../apartados/cobroEnCaja';
import { calcularTotales, type ClienteVenta } from '../venta/carrito';
import { lineasVendidas } from '../venta/registrarVenta';
import { FOTO_PROPIA } from '../pagina/fotosVariante';

const ANA: ClienteVenta = { tipo: 'emprendedora', personaId: 'claude-prueba-ana', nombre: 'Ana Demo', membresia: 'MW-DEMO-1' };
const pz = (id: string, productoId: string, saldo: number) => ({ id, productoId, varianteId: 'v0', producto: `Anillo ${id}`, variante: 'Dorado', colorOro: '', material: null, precio: saldo, total: saldo, pagos: [], saldo, estado: 'activa', fechaSolicitud: '2026-12-20T00:00:00.000Z' });
const ventana = normalizarVentana('V-CLAUDE', { usuarioId: 'claude-prueba-ana', usuarioNombre: 'Ana Demo', estado: 'activa', fechaInicio: '2026-12-20', depositoApartadoDisponible: 150, apartados: [pz('a', 'claude-prueba-p1', 450), pz('b', 'claude-prueba-borrado', 300)] });
const catalogo = [{ id: 'claude-prueba-p1', precioEtiqueta: 1000 }];

describe('ticket de verificación: siempre la etiqueta', () => {
  const conEtiqueta = lineaDeApartado(ventana, ventana.apartados[0], true, etiquetaDeProducto(catalogo, 'claude-prueba-p1'));
  const sinProducto = lineaDeApartado(ventana, ventana.apartados[1], true, etiquetaDeProducto(catalogo, 'claude-prueba-borrado'));

  it('la pieza de apartado muestra la etiqueta del producto; si no está, vacío', () => {
    expect(conEtiqueta.precioEtiqueta).toBe(450); // lo que se cobra NO cambia
    expect(conEtiqueta.etiquetaOriginal).toBe(1000);
    expect(sinProducto.etiquetaOriginal).toBeNull();
    const html = renderToStaticMarkup(<TicketVerificacion cliente={ANA} carrito={[conEtiqueta, sinProducto]} ancho={80} />);
    expect(html).toContain('$1,000.00');
    expect(html).not.toContain('$450.00');
    expect(html).not.toContain('$300.00');
    expect(etiquetaVerificacion(sinProducto)).toBeNull();
  });

  it('si el catálogo cargó después, se llena al imprimir', () => {
    const vieja = lineaDeApartado(ventana, ventana.apartados[0]);
    expect(vieja.etiquetaOriginal).toBeUndefined();
    expect(conEtiquetaOriginal([vieja], catalogo)[0].etiquetaOriginal).toBe(1000);
  });

  it('una pieza normal sigue con su precio de etiqueta', () => {
    expect(etiquetaVerificacion({ precioEtiqueta: 650 })).toBe(650);
  });

  it('ticket de venta, presupuesto y totales NO cambian', () => {
    // El presupuesto imprime la hora con segundos: reloj fijo para que los dos salgan con la misma.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-27T12:00:00'));
    onTestFinished(() => { vi.useRealTimers(); });
    const sin = lineaDeApartado(ventana, ventana.apartados[0]);
    expect(lineasVendidas([conEtiqueta], ANA)).toEqual(lineasVendidas([sin], ANA));
    expect(calcularTotales([conEtiqueta, sinProducto], ANA)).toEqual(calcularTotales([sin, lineaDeApartado(ventana, ventana.apartados[1])], ANA));
    const pres = (c: typeof sin[]) => renderToStaticMarkup(<TicketPresupuesto cliente={ANA} carrito={c} cambio={[]} saldo={0} ancho={80} />);
    expect(pres([conEtiqueta])).toBe(pres([sin]));
  });
});

describe('depósito del apartado: solo en Cobrar', () => {
  const todas = ventana.apartados.map(p => lineaDeApartado(ventana, p));
  const deps = depositosDelCarrito(todas, [ventana]);

  it('va arriba de los métodos de pago, con la misma pregunta', () => {
    const html = renderToStaticMarkup(
      <Cobro total={600} aFavor={0} saldo={0} puedeGuardarSaldo deposito={<DepositosEnCaja depositos={deps} onUsar={() => undefined} />}
        onVerificacion={() => undefined} onCancelar={() => undefined} onConfirmar={async () => null} />
    );
    expect(html).toContain('Depósito disponible');
    expect(html).toContain('No (queda como crédito)');
    expect(html.indexOf('Depósito disponible')).toBeLessThan(html.indexOf('Método de pago'));
  });

  it('el total por pagar cambia igual que antes', () => {
    const total = calcularTotales(todas, ANA).total;
    expect(totalDepositoAplicado(deps)).toBe(150);
    expect(total - totalDepositoAplicado(deps)).toBe(600);
    const sinUsar = conDeposito(todas, 'V-CLAUDE', false);
    expect(totalDepositoAplicado(depositosDelCarrito(sinUsar, [ventana]))).toBe(0);
  });

  it('si no paga todas sus piezas, solo el aviso', () => {
    const una = depositosDelCarrito([todas[0]], [ventana]);
    const html = renderToStaticMarkup(<DepositosEnCaja depositos={una} onUsar={() => undefined} />);
    expect(html).toContain('solo se usa si paga todas sus piezas apartadas');
    expect(html).not.toContain('¿usarlo?');
  });

  it('ya no está en el panel de la venta (solo dentro de Cobrar)', () => {
    const src = readFileSync(new URL('./Vender.tsx', import.meta.url), 'utf8');
    const usos = src.split('<DepositosEnCaja').length - 1;
    expect(usos).toBe(1);
    expect(src).toMatch(/deposito=\{depositos\.some\(d => d\.disponible > 0\) \? <DepositosEnCaja/);
  });
});

describe('foto de cada variante', () => {
  const galeria = [{ id: 'f1', src: 'data:image/webp;base64,UNO' }, { id: 'f2', src: 'data:image/webp;base64,DOS' }];
  it('la elegida: Principal, Foto N o propia', () => {
    expect(fotoElegidaVariante(null, galeria, null)).toBe('data:image/webp;base64,UNO');
    expect(fotoElegidaVariante('f2', galeria, null)).toBe('data:image/webp;base64,DOS');
    expect(fotoElegidaVariante(FOTO_PROPIA, galeria, 'data:image/webp;base64,PROPIA')).toBe('data:image/webp;base64,PROPIA');
    expect(fotoElegidaVariante(null, [], null)).toBeNull();
  });
  it('botones con miniatura y la elegida marcada', () => {
    const html = renderToStaticMarkup(<ElegirFotoVariante fotoId="f2" galeria={galeria} propia="data:image/webp;base64,PROPIA" tienePropia onElegir={() => undefined} />);
    for (const t of ['Principal', 'Foto 1', 'Foto 2', 'Foto propia']) expect(html).toContain(t);
    expect(html).toMatch(/class="opcion-foto activa" aria-pressed="true" title="Foto 2"/);
    expect(html).toMatch(/<img src="data:image\/webp;base64,DOS" alt="Foto de la variante"\/>/);
    expect(html).not.toContain('<select');
  });
});
