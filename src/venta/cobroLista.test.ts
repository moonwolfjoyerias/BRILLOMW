// Ventana Cobrar con lista desplegable: empieza en "Elige cómo paga…" (nunca en efectivo),
// elegir método llena lo que falta, y una fila sin método no esconde lo que falta. Datos de prueba.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ELIGE_COMO_PAGA, elegirMetodo, filaVacia, resumenCobro, textoResumenCobro, todasConMetodo, type FilaCobro } from './cobroMetodo';

const $ = (n: number) => `$${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

describe('Cobrar con lista desplegable', () => {
  it('la fila nueva (también la de "+ Otro método de pago") empieza sin método y sin monto', () => {
    expect(filaVacia()).toEqual({ metodo: '', monto: '', referencia: '' });
    expect(ELIGE_COMO_PAGA).toBe('Elige cómo paga…');
  });

  it('elegir método llena lo que falta', () => {
    let f: FilaCobro[] = [filaVacia()];
    f = elegirMetodo(f, 0, 'efectivo', 225);
    expect(f[0]).toMatchObject({ metodo: 'efectivo', monto: '225' });
    f = [{ ...f[0], monto: '50' }, filaVacia()];
    f = elegirMetodo(f, 1, 'transferencia', 225);
    expect(f[1]).toMatchObject({ metodo: 'transferencia', monto: '175' });
  });

  it('efectivo $50 + fila sin método en un cobro de $225: "Faltan $175.00 · elige cómo paga la fila 2"', () => {
    const filas: FilaCobro[] = [{ metodo: 'efectivo', monto: '50', referencia: '' }, filaVacia()];
    const r = resumenCobro(225, filas);
    expect(r).toMatchObject({ recibido: 50, montosValidos: true, sinMetodo: [2], diferencia: -175 });
    expect(textoResumenCobro(r, $)).toBe('Faltan $175.00 · elige cómo paga la fila 2');
    // Todas con método: solo "Faltan $X".
    expect(textoResumenCobro(resumenCobro(225, [{ metodo: 'efectivo', monto: '50', referencia: '' }]), $)).toBe('Faltan $175.00');
    // Montos mal escritos: "Revisa los montos."
    expect(textoResumenCobro(resumenCobro(225, [{ metodo: 'efectivo', monto: '5o', referencia: '' }, filaVacia()]), $)).toBe('Revisa los montos.');
    // Ya está cubierto pero falta elegir el método de una fila.
    expect(textoResumenCobro(resumenCobro(225, [{ metodo: 'efectivo', monto: '225', referencia: '' }, filaVacia()]), $)).toBe('Elige cómo paga la fila 2');
    expect(textoResumenCobro(resumenCobro(225, [filaVacia(), { metodo: 'efectivo', monto: '25', referencia: '' }, filaVacia()]), $)).toBe('Faltan $200.00 · elige cómo paga las filas 1 y 3');
  });

  it('no deja cobrar si alguna fila sigue en "Elige cómo paga…"', () => {
    expect(todasConMetodo([{ metodo: 'efectivo', monto: '50', referencia: '' }, filaVacia()])).toBe(false);
    expect(todasConMetodo([{ metodo: 'efectivo', monto: '50', referencia: '' }, { metodo: 'tarjeta_debito' as never, monto: '175', referencia: '' }])).toBe(true);
  });

  it('la ventana usa la lista (sin la cuadrícula de botones "¿Cómo paga?") y no empieza en efectivo', () => {
    const v = readFileSync('src/vistas/Vender.tsx', 'utf8');
    expect(v).not.toContain('metodo-cobro');
    expect(v).not.toContain('¿Cómo paga?');
    expect(v).toContain('<option value="" disabled>{ELIGE_COMO_PAGA}</option>');
    expect(v).toContain('useState<FilaCobro[]>([filaVacia()])');
  });
});
