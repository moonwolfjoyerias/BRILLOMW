// Depósito de efectivo en la caja: la ventana sin selector y lo que se guarda.
// registrarMovimiento es de mentira: nada sale a Firebase.
import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';

vi.mock('../piloto', () => ({ PILOTO: false }));
vi.mock('../firebase', () => ({ db: {}, auth: {}, storage: {} }));

import { guardarMovimientoCaja, Movimiento } from './Corte';
import type { PerfilUsuario } from '../sesion/perfil';

const perfil = { uid: 'u1', nombre: 'Camila Prueba', rol: 'encargado' } as unknown as PerfilUsuario;
const nada = () => {};

describe('Depósito de efectivo', () => {
  it('la ventana de depósito no tiene selector y dice Depósito', () => {
    const html = renderToStaticMarkup(<Movimiento caja="caja1" fecha="2026-12-16" perfil={perfil} solo="ingreso" onCerrar={nada} onListo={nada} />);
    expect(html).not.toContain('<select');
    expect(html).toContain('Depósito de efectivo · ');
    expect(html).toContain('Ej. Más cambio / dinero que dejó Juan para guardar');
    expect(html).toContain('Queda registrado a nombre de Camila Prueba y entra en el corte de esta caja.');
  });

  it('el retiro sigue igual (con solo="retiro" o soloRetiro) y la general conserva el selector', () => {
    for (const props of [{ solo: 'retiro' as const }, { soloRetiro: true }]) {
      const html = renderToStaticMarkup(<Movimiento caja="caja1" fecha="2026-12-16" perfil={perfil} {...props} onCerrar={nada} onListo={nada} />);
      expect(html).not.toContain('<select');
      expect(html).toContain('Retiro de efectivo · ');
    }
    const general = renderToStaticMarkup(<Movimiento caja="caja1" fecha="2026-12-16" perfil={perfil} onCerrar={nada} onListo={nada} />);
    expect(general).toContain('<select');
    expect(general).toContain('Entrada de efectivo (depósito, más cambio)');
  });

  it('registrar 500 con motivo llama a registrarMovimiento con tipo ingreso y monto 500', async () => {
    const registrar = vi.fn(async () => null);
    const r = await guardarMovimientoCaja(registrar, { caja: 'caja1', fecha: '2026-12-16', perfil, tipo: 'ingreso', monto: '500', motivo: 'Más cambio', deposito: true });
    expect(registrar).toHaveBeenCalledWith(expect.anything(), 'caja1', '2026-12-16', { tipo: 'ingreso', monto: 500, motivo: 'Más cambio' }, perfil);
    expect(r).toEqual({ mensaje: expect.stringMatching(/^Depósito de \$500\.00 registrado en /) });
  });

  it('si la caja no está abierta (o no hay permiso) se muestra el mismo error de hoy', async () => {
    const registrar = vi.fn(async () => 'La caja no está abierta.');
    const r = await guardarMovimientoCaja(registrar, { caja: 'caja1', fecha: '2026-12-16', perfil, tipo: 'ingreso', monto: '500', motivo: 'x', deposito: true });
    expect(r).toEqual({ error: 'La caja no está abierta.' });
  });

  it('la caja tiene el botón "Depósito de efectivo" después del retiro y abre la ventana de depósito', () => {
    const src = readFileSync(new URL('./Vender.tsx', import.meta.url), 'utf8');
    const iRetiro = src.indexOf('<span>Retiro de efectivo</span>');
    const iDeposito = src.indexOf('<span>Depósito de efectivo</span>');
    expect(iRetiro).toBeGreaterThan(0);
    expect(iDeposito).toBeGreaterThan(iRetiro);
    expect(src).toContain("setExtra('deposito')");
    expect(src).toMatch(/extra === 'deposito'[\s\S]{0,80}<Movimiento[^>]*solo="ingreso"/);
  });

  it('los apartados de la e/l salen abajo del botón "Depósito de efectivo"', () => {
    const src = readFileSync(new URL('./Vender.tsx', import.meta.url), 'utf8');
    const iDeposito = src.indexOf('<span>Depósito de efectivo</span>');
    const iApartados = src.indexOf('<ApartadosDeClienta ');
    expect(iApartados).toBeGreaterThan(iDeposito);
    expect(src.indexOf('<ApartadosDeClienta ', iApartados + 1)).toBe(-1);
  });
});
