// Ayuda dentro de BRILLO: cada botón de Caja, Corte, Pedidos, Vitrinas y Stock tiene su texto,
// y cada rol ve solo los botones que puede usar.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { botonesDeVista } from './botonesDeVista';
import { ayudaDe, buscarAyuda, etiquetasCubiertas, normalAyuda, PANTALLAS, POR_CONFIRMAR } from './textos';

/** "Agotado ()" → "agotado"; "Regresar al inventario ( pieza…)" → "regresar al inventario". */
const base = (t: string) => normalAyuda(t.replace(/\(.*$/, '').replace(/[:▾]+\s*$/, ''));
/** Textos sueltos del plano o de contadores, no son botones de acción. */
const NO_SON_BOTONES = new Set(['+ cambio', 'espacio ·', 'vacio']);

describe('Ayuda', () => {
  const cubiertas = new Set([...etiquetasCubiertas()].map(base));
  for (const archivo of ['Vender.tsx', 'Corte.tsx', 'Apartados.tsx', 'Vitrinas.tsx', 'Stock.tsx']) {
    it(`cada botón de ${archivo} tiene texto de ayuda (o está en "Por confirmar")`, () => {
      const botones = botonesDeVista(readFileSync(`src/vistas/${archivo}`, 'utf8'))
        .filter(b => !/\$\{|^[:}]|`/.test(b) && !NO_SON_BOTONES.has(normalAyuda(b)));
      expect(botones.length).toBeGreaterThan(5);
      const faltan = botones.filter(b => !cubiertas.has(base(b)));
      expect(faltan).toEqual([]);
    });
  }

  it('no hay botones inventados: cada botón de la ayuda aparece en su vista', () => {
    for (const p of PANTALLAS) {
      const fuente = (p.archivos ?? []).map(a => readFileSync(`src/vistas/${a}`, 'utf8')).join('\n');
      const reales = new Set(botonesDeVista(fuente).map(base));
      for (const b of p.botones) expect([p.id, b.boton, reales.has(base(b.boton)) || fuente.includes(b.boton)]).toEqual([p.id, b.boton, true]);
    }
  });

  it('cada rol ve solo lo que puede usar', () => {
    const staff = ayudaDe('inventario', { rol: 'staff' })!.botones.map(b => b.boton);
    const admin = ayudaDe('inventario', { rol: 'admin' })!.botones.map(b => b.boton);
    expect(staff).toContain('Retirar');
    expect(staff).not.toContain('Existencia');       // solo Admin
    expect(staff).not.toContain('Dar de baja');      // solo Admin
    expect(staff).not.toContain('+ Entrada de mercancía'); // moverStock: Staff no lo tiene por omisión
    expect(ayudaDe('inventario', { rol: 'staff', permisosBrillo: { acciones: { moverStock: true } } })!.botones.map(b => b.boton)).toContain('+ Entrada de mercancía');
    expect(admin).toEqual(expect.arrayContaining(['Existencia', 'Dar de baja', 'Deshacer']));
    const pedidosStaff = ayudaDe('apartados', { rol: 'staff' })!.botones.map(b => b.boton);
    expect(pedidosStaff).not.toContain('Corregir motivo');
    expect(ayudaDe('apartados', { rol: 'admin' })!.botones.map(b => b.boton)).toContain('Corregir motivo');
    expect(ayudaDe('vender', { rol: 'encargado' })!.botones.map(b => b.boton)).not.toContain('Cobrar de todos modos');
    expect(ayudaDe('estadisticas', { rol: 'staff' })).toBeNull();
    // Staff no cobra: no ve la ayuda de Caja (ni en el buscador).
    expect(ayudaDe('vender', { rol: 'staff' })).toBeNull();
    expect(buscarAyuda('', { rol: 'staff' }).map(s => s.titulo)).not.toContain('Caja');
    expect(ayudaDe('vender', { rol: 'encargado' })).not.toBeNull();
  });

  it('buscador sin acentos y "Por confirmar" fuera de la ayuda', () => {
    const r = buscarAyuda('existencia', { rol: 'staff' });
    expect(r.flatMap(s => s.botones).some(b => b.boton === 'Retirar')).toBe(true);
    expect(buscarAyuda('cobro', { rol: 'encargado' }).some(s => s.titulo === 'Caja')).toBe(true);
    const todo = buscarAyuda('', { rol: 'admin' }).flatMap(s => s.botones.map(b => b.boton));
    for (const d of POR_CONFIRMAR) expect(todo).not.toContain(d.boton);
  });
});
