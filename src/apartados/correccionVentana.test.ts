// Compras de la ficha: piezas de apartado agrupadas por ventana, y "No cuenta /
// Volver a contar (toda la ventana)". Lo puro siempre corre; lo del EMULADOR de
// Firestore (reglas del portal, proyecto propio "claude-prueba-reglas", nunca la
// base real) solo con
//   FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 REGLAS_PORTAL=../-mw-joyeria-portal/firestore.rules
// Datos inventados "claude_prueba".
import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { deleteApp, initializeApp } from 'firebase/app';
import { collection, connectFirestoreEmulator, getDocs, getFirestore, type Firestore } from 'firebase/firestore';
import type { PerfilUsuario } from '../sesion/perfil';
import { marcarVentanaNoCuenta, planMWVariasAntesDespues, textoCambioPlanMes, volverAContarVentana } from './correcciones';
import { agruparPorVentana, botonesVentana, estadoVentana } from '../vistas/HistorialComprasPersona';
import { etiquetaMes } from '../arbol/modelo';
import type { DocCompra } from '../compras/modelo';

const HOST = process.env.FIRESTORE_EMULATOR_HOST;
const REGLAS = process.env.REGLAS_PORTAL;
const PROYECTO = 'claude-prueba-reglas';
const correr = Boolean(HOST && REGLAS);

const apps: ReturnType<typeof initializeApp>[] = [];
function como(uid: string): Firestore {
  const app = initializeApp({ projectId: PROYECTO, apiKey: 'claude-prueba' }, `claude-${uid}-${apps.length}`);
  apps.push(app);
  const db = getFirestore(app);
  const [h, p] = HOST!.split(':');
  connectFirestoreEmulator(db, h, Number(p), { mockUserToken: { sub: uid, user_id: uid } as never });
  return db;
}

async function rest(metodo: string, ruta: string, cuerpo?: unknown) {
  const r = await fetch(`http://${HOST}/v1/projects/${PROYECTO}/databases/(default)/documents${ruta}`, {
    method: metodo, headers: { Authorization: 'Bearer owner', 'Content-Type': 'application/json' }, body: cuerpo ? JSON.stringify(cuerpo) : undefined
  });
  if (!r.ok) throw new Error(`${metodo} ${ruta}: ${await r.text()}`);
}
const valor = (v: unknown): unknown =>
  v === null ? { nullValue: null } : typeof v === 'boolean' ? { booleanValue: v } : typeof v === 'number' ? (Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v })
    : typeof v === 'string' ? { stringValue: v } : Array.isArray(v) ? { arrayValue: { values: v.map(valor) } } : { mapValue: { fields: Object.fromEntries(Object.entries(v as object).map(([k, x]) => [k, valor(x)])) } };
const sembrar = (ruta: string, datos: object) => rest('PATCH', ruta, { fields: Object.fromEntries(Object.entries(datos).map(([k, v]) => [k, valor(v)])) });

const admin: PerfilUsuario = { uid: 'claude-uid-admin', usuario: 'admin.demo', nombre: 'Admin Demo', rol: 'admin' } as PerfilUsuario;
const pieza = (ventanaId: string, piezaId: string, monto: number, fecha: string, extra: Record<string, unknown> = {}) => ({
  tipo: 'apartado', ventanaId, piezaId, personaId: 'claude-prueba-ana', personaNombre: 'Ana Demo', producto: `Pieza ${piezaId}`, monto,
  estado: 'confirmada', fechaCuenta: fecha, fechaLiquidacion: fecha, origen: 'brillo', por: 'Admin Demo', porRol: 'admin', en: `${fecha}T18:00:00.000Z`, claude_prueba: true, ...extra
});
const p = (clave: string, ventanaId: string, total: number, estado: 'confirmada' | 'rechazada' | 'pendiente', dia: string, noCuenta?: string) =>
  ({ clave, producto: `Pieza ${clave}`, total, fecha: `${dia}T18:00:00.000Z`, estado, ventanaId, ...(noCuenta ? { noCuenta } : {}), dia });

describe('agrupar por ventana', () => {
  it('un renglón por ventana con fecha, piezas, total y estado (cuenta / no cuenta / mixto)', () => {
    const vs = agruparPorVentana([
      p('a1', 'V-CLAUDE-A', 300, 'confirmada', '2026-12-05'),
      p('a2', 'V-CLAUDE-A', 200, 'confirmada', '2026-12-09'),
      p('b1', 'V-CLAUDE-B', 150, 'confirmada', '2026-11-20'),
      p('b2', 'V-CLAUDE-B', 50, 'rechazada', '2026-11-20', 'Se capturó dos veces'),
      p('c1', 'V-CLAUDE-C', 80, 'rechazada', '2026-12-01', 'Prueba')
    ]);
    expect(vs.map(v => [v.ventanaId, v.dia, v.piezas.length, v.total, v.estado])).toEqual([
      ['V-CLAUDE-A', '2026-12-09', 2, 500, 'cuenta'],
      ['V-CLAUDE-C', '2026-12-01', 1, 80, 'no_cuenta'],
      ['V-CLAUDE-B', '2026-11-20', 2, 200, 'mixto']
    ]);
    expect(estadoVentana([{ estado: 'pendiente' }])).toBe('no_cuenta');
    const mixta = vs[2];
    expect(botonesVentana(admin, false, true, mixta)).toEqual({ noCuenta: true, volver: true });
    expect(botonesVentana({ rol: 'encargado' }, false, true, mixta)).toEqual({ noCuenta: false, volver: false });
    expect(botonesVentana(admin, true, true, mixta)).toEqual({ noCuenta: false, volver: false });
  });

  it('"Plan MW de {mes} baja $X" antes de confirmar', () => {
    const docs: [string, DocCompra][] = [
      ['pz__a1', pieza('V-CLAUDE-A', 'a1', 300, '2026-12-05') as DocCompra],
      ['pz__a2', pieza('V-CLAUDE-A', 'a2', 200, '2026-12-09') as DocCompra],
      ['pz__x1', pieza('V-CLAUDE-X', 'x1', 1000, '2026-12-03') as DocCompra]
    ];
    const cambio = planMWVariasAntesDespues(docs, ['pz__a1', 'pz__a2'], false);
    expect(cambio).toEqual([{ mk: '2026-12', antes: 1500, despues: 1000 }]);
    expect(textoCambioPlanMes(cambio[0], etiquetaMes)).toMatch(/^Plan MW de .+ baja \$500\.00$/);
  });
});

describe.skipIf(!correr)('toda la ventana en el emulador (reglas del portal)', () => {
  const leer = async (db: Firestore) => new Map((await getDocs(collection(db, 'comprasBrillo'))).docs.map(d => [d.id, d.data()]));
  const actividad = async (db: Firestore) => (await getDocs(collection(db, 'auditoria'))).docs.map(d => d.data());
  beforeAll(async () => {
    const r = await fetch(`http://${HOST}/emulator/v1/projects/${PROYECTO}:securityRules`, { method: 'PUT', body: JSON.stringify({ rules: { files: [{ name: 'firestore.rules', content: readFileSync(REGLAS!, 'utf8') }] } }) });
    expect(r.ok).toBe(true);
    await fetch(`http://${HOST}/emulator/v1/projects/${PROYECTO}/databases/(default)/documents`, { method: 'DELETE' });
    await sembrar('/users/claude-uid-admin', { rol: 'admin', usuario: 'admin.demo', nombre: 'Admin Demo', activa: true });
    await sembrar('/users/claude-uid-enc', { rol: 'encargado', usuario: 'enc.demo', nombre: 'Encargado Demo', activa: true });
    await sembrar('/comprasBrillo/pz__a1', pieza('V-CLAUDE-A', 'a1', 300, '2026-12-05'));
    await sembrar('/comprasBrillo/pz__a2', pieza('V-CLAUDE-A', 'a2', 200, '2026-12-09'));
    await sembrar('/comprasBrillo/pz__b1', pieza('V-CLAUDE-B', 'b1', 150, '2026-11-20'));
    await sembrar('/comprasBrillo/pz__b2', pieza('V-CLAUDE-B', 'b2', 50, '2026-11-20', { estado: 'rechazada', fechaCuenta: null, motivo: 'Previa', noCuenta: { motivo: 'Previa', por: 'Admin Demo', porRol: 'admin', en: '2026-11-21T00:00:00.000Z', fechaCuentaAntes: '2026-11-20' } }));
    return async () => { await Promise.all(apps.map(a => deleteApp(a))); };
  });

  it('marcar la ventana completa: todas sus piezas pasan a "No cuenta" con la misma marca, y queda UN registro con la lista', async () => {
    const db = como('claude-uid-admin');
    expect(await marcarVentanaNoCuenta(db, 'V-CLAUDE-A', ['pz__a1', 'pz__a2'], 'Ventana duplicada', admin, 'claude_prueba')).toBeNull();
    const c = await leer(db);
    for (const id of ['pz__a1', 'pz__a2']) {
      expect(c.get(id)!.estado).toBe('rechazada');
      expect(c.get(id)!.fechaCuenta).toBeNull();
      expect(c.get(id)!.noCuenta.motivo).toBe('Ventana duplicada');
    }
    expect(c.get('pz__a1')!.noCuenta.fechaCuentaAntes).toBe('2026-12-05');
    expect(c.get('pz__b1')!.estado).toBe('confirmada'); // otra ventana: igual
    const regs = (await actividad(db)).filter(r => r.accion === 'ventana_no_cuenta');
    expect(regs).toHaveLength(1);
    expect(regs[0].descripcion).toMatch(/V-CLAUDE-A.*2 piezas.*Pieza a1.*Pieza a2.*Ventana duplicada/);
  });

  it('volver a contar la ventana: regresan con su fecha original', async () => {
    const db = como('claude-uid-admin');
    expect(await volverAContarVentana(db, 'V-CLAUDE-A', ['pz__a1', 'pz__a2'], admin, 'claude_prueba')).toBeNull();
    const c = await leer(db);
    expect([c.get('pz__a1')!.estado, c.get('pz__a1')!.fechaCuenta, c.get('pz__a1')!.noCuenta]).toEqual(['confirmada', '2026-12-05', undefined]);
    expect([c.get('pz__a2')!.estado, c.get('pz__a2')!.fechaCuenta]).toEqual(['confirmada', '2026-12-09']);
    expect((await actividad(db)).filter(r => r.accion === 'ventana_vuelve_a_contar')).toHaveLength(1);
  });

  it('ventana mixta: "No cuenta" solo toca las que contaban y "Volver a contar" solo las marcadas', async () => {
    const db = como('claude-uid-admin');
    expect(await marcarVentanaNoCuenta(db, 'V-CLAUDE-B', ['pz__b1', 'pz__b2'], 'Error de captura', admin, 'claude_prueba')).toBeNull();
    let c = await leer(db);
    expect(c.get('pz__b1')!.noCuenta.motivo).toBe('Error de captura');
    expect(c.get('pz__b2')!.noCuenta.motivo).toBe('Previa'); // ya no contaba: no se toca
    expect(await volverAContarVentana(db, 'V-CLAUDE-B', ['pz__b1', 'pz__b2'], admin, 'claude_prueba')).toBeNull();
    c = await leer(db);
    expect([c.get('pz__b1')!.estado, c.get('pz__b2')!.estado]).toEqual(['confirmada', 'confirmada']);
    expect(await volverAContarVentana(db, 'V-CLAUDE-B', ['pz__b1', 'pz__b2'], admin, 'claude_prueba')).toBe('Ninguna pieza de esta ventana está marcada como "No cuenta".');
  });

  it('solo Administración y con motivo', async () => {
    const enc = { ...admin, uid: 'claude-uid-enc', rol: 'encargado' } as PerfilUsuario;
    expect(await marcarVentanaNoCuenta(como('claude-uid-enc'), 'V-CLAUDE-A', ['pz__a1'], 'x', enc, 'claude_prueba')).toMatch(/Solo Administración/);
    expect(await marcarVentanaNoCuenta(como('claude-uid-admin'), 'V-CLAUDE-A', ['pz__a1'], '  ', admin, 'claude_prueba')).toMatch(/Escribe por qué/);
  });
});
