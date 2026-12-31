// Emprendedoras y Líderes: "Sin compras desde…" y "Descargar Excel" (solo
// Admin). Datos inventados "claude_prueba".
import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
vi.mock('../piloto', () => ({ PILOTO: false }));
const persona = (id: string, nombre: string, extra: Record<string, unknown> = {}) => ({
  id, nombre, apellidos: 'Demo', tipo: 'emprendedora', categoria: 'normal', estado: 'activa', usuario: `MW-DEMO-${id}`, telefono: '4440000000', correo: '', liderId: null, fechaAlta: '2026-10-01', crudo: {}, ...extra
});
vi.mock('../personas/acciones', () => ({
  usePersonasAdmin: () => ({ estado: 'listo', personas: [persona('1', 'Ana'), persona('2', 'Bea')], financiero: new Map() }),
  guardarPersonas: async () => null
}));
import { filtrarPersonas, type PersonaAdmin } from '../personas/modelo';
import { hojaPersonas, nombreArchivoPersonas, sinComprasDesde, textoUltimaCompra, ultimaCompraPorPersona } from '../personas/excelPersonas';
import { resumirComprasDesde, rangoFechaMexico } from '../personas/activasDesde';
import type { PerfilUsuario } from '../sesion/perfil';
const { Emprendedoras } = await import('./Emprendedoras');

const P = (id: string, nombre: string, extra: Partial<PersonaAdmin> = {}) => persona(id, nombre, extra) as unknown as PersonaAdmin;
const ANA = P('a', 'Ana');
const BEA = P('b', 'Bea', { estado: 'inactiva' });
const CAR = P('c', 'Carla', { estado: 'inactiva', tipo: 'lider' });
const DIA = P('d', 'Diana');
const todas = [ANA, BEA, CAR, DIA];
const compras = [
  { personaId: 'a', estado: 'confirmada', tipo: 'venta', normal: 500, fechaCuenta: '2027-01-10T18:00:00.000Z' }, // compró desde la fecha
  { personaId: 'b', estado: 'confirmada', tipo: 'venta', normal: 300, fechaCuenta: '2026-11-03T18:00:00.000Z' }, // compró antes
  { personaId: 'c', estado: 'rechazada', tipo: 'venta', normal: 900, fechaCuenta: '2027-01-12T18:00:00.000Z' } // no cuenta
];
const { desde, hasta } = rangoFechaMexico('2027-01-01', new Date('2027-01-20T12:00:00Z'));
const resumen = resumirComprasDesde(compras as never, desde, hasta);

describe('Sin compras desde…', () => {
  it('excluye a quien sí compró desde la fecha y muestra a quien nunca compró', () => {
    expect(sinComprasDesde(todas, resumen).map(p => p.id)).toEqual(['b', 'c', 'd']);
    const ultima = ultimaCompraPorPersona(compras);
    expect(textoUltimaCompra(ultima.get('b'))).toMatch(/^Última compra: /);
    expect(textoUltimaCompra(ultima.get('d'))).toBe('Nunca ha comprado');
    expect(ultima.has('c')).toBe(false); // la rechazada no cuenta
  });
  it('se combina con Estado (Inactiva) y tipo', () => {
    const inactivas = filtrarPersonas(todas, { texto: '', tipo: '', estado: 'inactiva', categoria: '', liderId: '', rango: '' });
    expect(sinComprasDesde(inactivas, resumen).map(p => p.id)).toEqual(['b', 'c']);
    const lideres = filtrarPersonas(todas, { texto: '', tipo: 'lider', estado: 'inactiva', categoria: '', liderId: '', rango: '' });
    expect(sinComprasDesde(lideres, resumen).map(p => p.id)).toEqual(['c']);
  });
});

describe('Descargar Excel', () => {
  it('trae exactamente las filas de la lista filtrada (en el mismo orden), con "Compras desde" si hay fecha', () => {
    const lista = sinComprasDesde(todas, resumen).reverse();
    const h = hojaPersonas({ lista, personas: todas, rangos: new Map(), totales: new Map([['b', 1200]]), saldos: { b: 50 }, ultimaCompra: ultimaCompraPorPersona(compras), desde: { fecha: '2027-01-01', resumen }, filtros: ['Sin compras desde 2027-01-01'], hoy: '2027-01-20' });
    const encabezado = h.filas[4] as { valor: string }[];
    expect(encabezado.map(c => c.valor)).toEqual(['Código MW', 'Nombre', 'Tipo', 'Estado', 'Categoría', 'Líder', 'Rango', 'Teléfono', 'Fecha de alta', 'Última compra', 'Total invertido', 'Saldo a favor', 'Compras desde 1 ene 2027'].map((t, i) => (i === 12 ? encabezado[12].valor : t)));
    expect(encabezado[12].valor).toMatch(/^Compras desde /);
    const filas = h.filas.slice(5);
    expect(filas.map(f => f[1])).toEqual(lista.map(p => `${p.nombre} Demo`));
    expect(filas.find(f => f[1] === 'Bea Demo')!.slice(10)).toEqual([{ dinero: 1200 }, { dinero: 50 }, 0]);
    expect(filas.find(f => f[1] === 'Diana Demo')![9]).toBe('Nunca ha comprado');
    expect(String((h.filas[1][0] as { valor: string }).valor)).toContain('Sin compras desde 2027-01-01');
    expect(nombreArchivoPersonas(['Inactiva', 'Sin compras desde 2027-01-01'], '2027-01-20')).toBe('Emprendedoras y lideres - Inactiva, Sin compras desde 2027-01-01 - 2027-01-20.xlsx');
  });
  it('solo Administración ve el botón', () => {
    const perfil = (rol: PerfilUsuario['rol']) => ({ uid: rol, usuario: rol, nombre: `${rol} demo`, rol }) as PerfilUsuario;
    expect(renderToStaticMarkup(<Emprendedoras perfil={perfil('admin')} />)).toContain('Descargar Excel');
    expect(renderToStaticMarkup(<Emprendedoras perfil={perfil('encargado')} />)).not.toContain('Descargar Excel');
    expect(renderToStaticMarkup(<Emprendedoras perfil={perfil('staff')} />)).not.toContain('Descargar Excel');
    expect(renderToStaticMarkup(<Emprendedoras perfil={perfil('admin')} />)).toContain('Sin compras desde…');
  });
});
