// Promedio de dinero por día leyendo del EMULADOR (mismas consultas que
// Documentos → Reportes) con las reglas del portal. Nunca la base real:
// proyecto "claude-prueba-reglas", datos inventados "claude_prueba".
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { deleteApp, initializeApp } from 'firebase/app';
import { collection, connectFirestoreEmulator, getDocs, getFirestore, query, where, type Firestore } from 'firebase/firestore';
import { calcularReporte } from './reportes';
import { COLECCION_TURNOS, type TurnoCaja } from '../caja/turno';
import { COLECCION_VENTAS, type VentaRegistrada } from '../venta/registrarVenta';

const HOST = process.env.FIRESTORE_EMULATOR_HOST;
const REGLAS = process.env.REGLAS_PORTAL;
const PROYECTO = 'claude-prueba-reglas';
const apps: ReturnType<typeof initializeApp>[] = [];
function como(uid: string): Firestore {
  const app = initializeApp({ projectId: PROYECTO, apiKey: 'claude-prueba' }, `claude-promedio-${uid}-${apps.length}`);
  apps.push(app);
  const db = getFirestore(app);
  const [h, p] = HOST!.split(':');
  connectFirestoreEmulator(db, h, Number(p), { mockUserToken: { sub: uid, user_id: uid } as never });
  return db;
}
const valor = (x: unknown): unknown =>
  x === null ? { nullValue: null } : typeof x === 'boolean' ? { booleanValue: x } : typeof x === 'number' ? (Number.isInteger(x) ? { integerValue: String(x) } : { doubleValue: x })
    : typeof x === 'string' ? { stringValue: x } : Array.isArray(x) ? { arrayValue: { values: x.map(valor) } } : { mapValue: { fields: Object.fromEntries(Object.entries(x as object).map(([k, y]) => [k, valor(y)])) } };
const sembrar = async (ruta: string, datos: object) => {
  const res = await fetch(`http://${HOST}/v1/projects/${PROYECTO}/databases/(default)/documents/${ruta}`, { method: 'PATCH', headers: { Authorization: 'Bearer owner', 'Content-Type': 'application/json' }, body: JSON.stringify({ fields: Object.fromEntries(Object.entries(datos).map(([k, y]) => [k, valor(y)])) }) });
  if (!res.ok) throw new Error(await res.text());
};
const venta = (folio: string, fechaDia: string, pagos: [string, number][], estado = 'completada') => ({
  folio, fechaDia, caja: 'caja1', estado, claude_prueba: true, cliente: { tipo: 'publico', personaId: null, nombre: 'Público general', membresia: null },
  cobradoPor: { uid: 'claude-uid-staff', nombre: 'Staff Demo', rol: 'staff' }, lineas: [],
  pagos: pagos.map(([metodo, monto]) => ({ metodo, monto, referencia: null })), totales: { total: pagos.reduce((s, p) => s + p[1], 0), piezas: 1 }
});

describe.skipIf(!(HOST && REGLAS))('promedio por día en el emulador', () => {
  beforeAll(async () => {
    const res = await fetch(`http://${HOST}/emulator/v1/projects/${PROYECTO}:securityRules`, { method: 'PUT', body: JSON.stringify({ rules: { files: [{ name: 'firestore.rules', content: readFileSync(REGLAS!, 'utf8') }] } }) });
    expect(res.ok).toBe(true);
    await fetch(`http://${HOST}/emulator/v1/projects/${PROYECTO}/databases/(default)/documents`, { method: 'DELETE' });
    await sembrar('users/claude-uid-admin', { rol: 'admin', usuario: 'admin.demo', nombre: 'Admin Demo', activa: true });
    // Semana del 1 al 7: caja abierta solo el 1, el 2 (dos cajas) y el 5.
    await sembrar(`${COLECCION_VENTAS}/claude_prueba_1`, venta('V1', '2026-12-01', [['efectivo', 600], ['tarjeta', 400]]));
    await sembrar(`${COLECCION_VENTAS}/claude_prueba_2`, venta('V2', '2026-12-02', [['transferencia', 300], ['saldo_favor', 700]]));
    await sembrar(`${COLECCION_VENTAS}/claude_prueba_3`, venta('V3', '2026-12-05', [['efectivo', 200], ['concesion', 900]]));
    await sembrar(`${COLECCION_VENTAS}/claude_prueba_4`, venta('V4', '2026-12-05', [['efectivo', 5000]], 'cancelada'));
    const t = (fecha: string, caja: string, abonos: object[] = []) => ({ fecha, caja, estado: 'cerrada', fondoInicial: 0, movimientos: [], abonosConcesion: abonos, cierre: null, claude_prueba: true });
    await sembrar(`${COLECCION_TURNOS}/2026-12-01_caja1`, t('2026-12-01', 'caja1'));
    await sembrar(`${COLECCION_TURNOS}/2026-12-02_caja1`, t('2026-12-02', 'caja1'));
    await sembrar(`${COLECCION_TURNOS}/2026-12-02_caja2`, t('2026-12-02', 'caja2'));
    await sembrar(`${COLECCION_TURNOS}/2026-12-05_caja1`, t('2026-12-05', 'caja1', [{ folioAbono: 'AB-1', concesionId: 'c1', personaNombre: 'Ana Demo', monto: 500, metodo: 'efectivo', saldoQueda: 400, por: 'Staff Demo', fecha: '2026-12-05T18:00:00.000Z' }]));
  });
  afterAll(async () => { await Promise.all(apps.map(a => deleteApp(a))); });

  it('dinero que entró (con abonos a concesión, sin saldo a favor ni concesión) entre 3 días con caja', async () => {
    const db = como('claude-uid-admin');
    const [desde, hasta] = ['2026-12-01', '2026-12-07'];
    const [sv, st] = await Promise.all([
      getDocs(query(collection(db, COLECCION_VENTAS), where('fechaDia', '>=', desde), where('fechaDia', '<=', hasta))),
      getDocs(query(collection(db, COLECCION_TURNOS), where('fecha', '>=', desde), where('fecha', '<=', hasta)))
    ]);
    const r = calcularReporte(sv.docs.map(d => d.data() as VentaRegistrada), st.docs.map(d => ({ ...(d.data() as TurnoCaja), id: d.id })));
    // 600 + 400 + 300 + 200 + abono 500 = 2000; entre 3 días.
    expect(r.promedioDia).toEqual({ dias: 3, total: 2000, porDia: 666.67, efectivo: 433.33, terminal: 133.33, transferencia: 100, otros: 0 });
  });
});
