import { describe, expect, it } from 'vitest';
import { estadoCertificado, vistaCertificado, type CertificadoGuardado } from './certificadoVista';

const pz = (nombre: string, valor: number, codigo = 'CLAUDE_PRUEBA') => ({ nombre, valor, codigo, variante: 'Única' });

const uno: CertificadoGuardado = {
  folio: 'PRUEBA1', cliente: { nombre: 'claude_prueba clienta' }, valorOriginal: 189, estado: 'abierta',
  cambios: [{ numero: 1, fecha: '2026-12-29T18:00:00.000Z', folioVenta: '26-200-PRUEBA', regresada: pz('Huggie prueba', 189), nueva: pz('Cadena prueba', 189), diferencia: 0, por: 'claude_prueba staff' }]
};

describe('certificado de garantía (vista)', () => {
  it('con 1 cambio: le queda 1 y muestra quién atendió solo en BRILLO', () => {
    const v = vistaCertificado(uno);
    expect(v.titulo).toBe('Certificado PRUEBA1');
    expect(v.estado).toBe('Le queda 1 cambio');
    expect(v.terminado).toBe(false);
    expect(v.valorCubre).toBe(189);
    expect(v.cambios).toHaveLength(1);
    expect(v.cambios[0].titulo).toBe('1er cambio');
    expect(v.cambios[0].regreso[0]).toEqual({ nombre: 'Huggie prueba', detalle: 'Única · CLAUDE_PRUEBA', valor: 189 });
    expect(v.cambios[0].atendio).toBe('claude_prueba staff');
    expect(vistaCertificado(uno, false).cambios[0].atendio).toBeNull();
    expect(v.ultimoCambio).toBe('2026-12-29T18:00:00.000Z');
  });

  it('con 2 cambios: ya usó sus 2 cambios, en orden', () => {
    const dos: CertificadoGuardado = {
      ...uno, estado: 'terminada',
      cambios: [
        { numero: 2, fecha: '2026-12-30T18:00:00.000Z', folioVenta: '26-200-PRUEBA2', regresada: pz('Cadena prueba', 189), nueva: pz('Anillo prueba', 250), diferencia: 61, por: 'x' },
        uno.cambios[0]
      ]
    };
    const v = vistaCertificado(dos);
    expect(v.estado).toBe('Ya usó sus 2 cambios');
    expect(v.cambios.map(c => c.titulo)).toEqual(['1er cambio', '2o cambio']);
    expect(v.cambios[1].diferencia).toBe(61);
    expect(v.ultimoCambio).toBe('2026-12-30T18:00:00.000Z');
    expect(estadoCertificado({ estado: 'abierta', cambios: dos.cambios })).toBe('Ya usó sus 2 cambios');
  });

  it('con varias piezas: lista todas las que regresó y se llevó', () => {
    const varias: CertificadoGuardado = {
      ...uno,
      cambios: [{ ...uno.cambios[0], numero: 1, nuevas: [pz('Arete A', 100), pz('Arete B', 120)], regresadas: [pz('Huggie prueba', 189)] }]
    };
    const v = vistaCertificado(varias);
    expect(v.cambios[0].sellevo.map(p => p.nombre)).toEqual(['Arete A', 'Arete B']);
    expect(v.cambios[0].regreso).toHaveLength(1);
  });
});
