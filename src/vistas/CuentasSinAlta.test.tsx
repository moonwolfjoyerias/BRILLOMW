// Emprendedoras y Líderes: ya no está "Importar de Aronium"; está "Crear
// cuentas de Mayoreo sin alta (N)" (solo Administración).
import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { VentaRegistrada } from '../venta/registrarVenta';
import type { PerfilUsuario } from '../sesion/perfil';
import type { PersonaAdmin } from '../personas/modelo';

vi.mock('../firebase', () => ({ app: {}, db: {} }));
vi.mock('../sesion/crearAcceso', async o => ({ ...(await o<Record<string, unknown>>()), crearAccesoCon: () => async () => 'uid' }));
const VENTA = {
  folio: 'A1', fechaDia: '2026-12-03', fechaLocal: '2026-12-03T18:00:00.000Z', estado: 'completada',
  cliente: { tipo: 'emprendedora', personaId: null, nombre: 'Rosa Pérez', membresia: null, sinAlta: { telefono: '4441234567' } },
  lineas: [], totales: { total: 700, piezas: 2 }, pagos: []
} as unknown as VentaRegistrada;
vi.mock('../personas/accionesSinAlta', async o => ({ ...(await o<Record<string, unknown>>()), useVentasSinAlta: () => [VENTA] }));

const { BotonesImportarClientes } = await import('./ImportarClientes');
const ADMIN: PerfilUsuario = { uid: 'u', usuario: 'admin', nombre: 'Administración', rol: 'admin' };
const personas: PersonaAdmin[] = [];

describe('botones de Emprendedoras y Líderes', () => {
  it('ya no aparece "Importar de Aronium" y sí el de Mayoreo sin alta', () => {
    const html = renderToStaticMarkup(<BotonesImportarClientes perfil={ADMIN} personas={personas} miembros={[]} />);
    expect(html).not.toMatch(/Aronium/);
    expect(html).toContain('Crear cuentas de Mayoreo sin alta (1)');
  });
  it('Staff no ve el botón de Mayoreo sin alta', () => {
    const html = renderToStaticMarkup(<BotonesImportarClientes perfil={{ ...ADMIN, rol: 'staff' } as PerfilUsuario} personas={personas} miembros={[]} />);
    expect(html).not.toContain('Mayoreo sin alta');
  });
});
