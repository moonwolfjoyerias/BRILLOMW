// Quitar pieza: motivos en lista, mensaje exacto, "No avisar", "ya se lo llevó" y Corregir motivo. Datos de prueba.
import { describe, expect, it } from 'vitest';
import { abrirVentana, agregarPieza, confirmarDeposito, corregirMotivoQuitada, mensajeQuitarPieza, MOTIVOS_QUITAR, pareceEntregada, quitarPieza, type DatosPieza, type Resultado, type Ventana } from './modelo';

const T0 = new Date('2026-12-28T15:00:00Z');
const T1 = new Date('2026-12-29T15:00:00Z');
const pieza = (total: number, n = 1): DatosPieza => ({ productoId: `claude_prueba_p${n}`, varianteId: 'v1', producto: `Anillo claude_prueba ${n}`, variante: '6', colorOro: 'Dorado', material: 'oro-laminado', total });
const ok = (r: Resultado) => { if (!r.ok) throw new Error(r.error); return r; };
function ventana(): Ventana {
  let v = ok(abrirVentana({ usuarioId: 'claude-ana', usuarioNombre: 'Ana Demo', telefono: '4440000000', categoria: 'normal' }, pieza(200), 0, 'V', T0)).ventana;
  v = ok(agregarPieza(v, pieza(300, 2), 'V', T0)).ventana;
  return ok(confirmarDeposito(v, { monto: 100, metodo: 'transferencia', referencia: 'R' }, 'V', T0)).ventana;
}

describe('Quitar pieza', () => {
  it('lista de motivos y el mensaje que se manda es exactamente el que se muestra', () => {
    expect(MOTIVOS_QUITAR).toEqual(['No hay pieza física', 'Error al capturar el apartado', 'La clienta ya no la quiere', 'Otro']);
    const v = ventana();
    const r = ok(quitarPieza(v, v.apartados[0].id, 'No hay pieza física', 'Encargada Demo', T0));
    expect(r.efectos.avisos).toEqual([expect.objectContaining({ texto: mensajeQuitarPieza('Anillo claude_prueba 1', 'No hay pieza física'), paraId: 'claude-ana' })]);
    expect(r.efectos.avisos![0].texto).toBe('Quitamos "Anillo claude_prueba 1" de tu pedido. Motivo: No hay pieza física.');
    // Quitar NO regresa existencia.
    expect(r.efectos.restaurarStock).toBeUndefined();
  });

  it('"No avisar a la clienta": sin aviso y queda anotado', () => {
    const v = ventana();
    const r = ok(quitarPieza(v, v.apartados[0].id, 'Error al capturar el apartado', 'Admin Demo', T0, { avisar: false }));
    expect(r.efectos.avisos).toEqual([]);
    expect(r.ventana.apartados[0].retiro).toMatchObject({ motivo: 'Error al capturar el apartado', sinAviso: true });
    expect(r.ventana.auditoria.at(-1)!.texto).toContain('no se avisó a la clienta');
  });

  it('"ya se lo llevó", "se la entregué", "se la di" no se pueden usar para quitar', () => {
    for (const t of ['Ya se lo llevó', 'se la entregué ayer', 'Se la di en mano', 'ya se lo llevo']) expect(pareceEntregada(t)).toBe(true);
    expect(pareceEntregada('La pieza llegó dañada')).toBe(false);
    const v = ventana();
    const r = quitarPieza(v, v.apartados[0].id, 'Ya se lo llevó', 'V', T0);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toContain('Mandar a caja o Liquidar');
  });

  it('Corregir motivo: cambia el motivo, guarda el anterior y quién, y no vuelve a avisar', () => {
    const v = ventana();
    const q = ok(quitarPieza(v, v.apartados[0].id, 'Ya no hay', 'Encargada Demo', T0)).ventana;
    const r = ok(corregirMotivoQuitada(q, q.apartados[0].id, 'Error al capturar el apartado', 'Admin Demo', T1));
    expect(r.ventana.apartados[0].retiro).toMatchObject({ motivo: 'Error al capturar el apartado', motivoOriginal: 'Ya no hay', corregido: { usuario: 'Admin Demo', fecha: T1.toISOString() } });
    expect(r.efectos.avisos).toBeUndefined();
    expect(r.ventana.auditoria.at(-1)).toMatchObject({ usuario: 'Admin Demo' });
    expect(r.ventana.auditoria.at(-1)!.texto).toContain('"Ya no hay" → "Error al capturar el apartado"');
    // Solo piezas quitadas.
    expect(corregirMotivoQuitada(q, q.apartados[1].id, 'Otro motivo', 'Admin Demo', T1).ok).toBe(false);
  });
});
