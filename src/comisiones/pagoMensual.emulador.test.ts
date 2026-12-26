// Registro de pago de comisiones contra el EMULADOR con las reglas del portal.
// Nunca contra la base real: proyecto "claude-prueba-reglas" y solo 127.0.0.1.
// Datos inventados "claude_prueba".
//
// - 2026-12 Periodo 2 (se paga el 5 de enero 2027): se registra EXACTAMENTE
//   como hoy (misma clave, mismo `periodo`, mismo aviso y misma Actividad).
// - 2027-01: un solo pago por mes (periodo "2027-01").
//
//   FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 REGLAS_PORTAL=../-mw-joyeria-portal/firestore.rules npx vitest run src/comisiones/pagoMensual.emulador.test.ts
import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { deleteApp, initializeApp } from 'firebase/app';
import { connectFirestoreEmulator, doc, getDoc, getFirestore, type Firestore } from 'firebase/firestore';
import type { PerfilUsuario } from '../sesion/perfil';
import { registrarPago } from './acciones';

const HOST = process.env.FIRESTORE_EMULATOR_HOST;
const REGLAS = process.env.REGLAS_PORTAL;
const PROYECTO = 'claude-prueba-reglas';
const correr = Boolean(HOST && REGLAS);
const ADMIN = { uid: 'claude-uid-admin', usuario: 'admin.demo', nombre: 'Admin Demo', rol: 'admin' } as PerfilUsuario;
const LIDER = 'claude_prueba_lider_pago';

const apps: ReturnType<typeof initializeApp>[] = [];
function como(uid: string): Firestore {
  const app = initializeApp({ projectId: PROYECTO, apiKey: 'claude-prueba' }, `claude-${uid}-${apps.length}`);
  apps.push(app);
  const db = getFirestore(app);
  const [h, p] = HOST!.split(':');
  connectFirestoreEmulator(db, h, Number(p), { mockUserToken: { sub: uid, user_id: uid } as never });
  return db;
}
const base = () => `http://${HOST}/v1/projects/${PROYECTO}/databases/(default)/documents`;
async function rest(metodo: string, ruta: string, cuerpo?: unknown) {
  const r = await fetch(`${base()}${ruta}`, { method: metodo, headers: { Authorization: 'Bearer owner', 'Content-Type': 'application/json' }, body: cuerpo ? JSON.stringify(cuerpo) : undefined });
  if (!r.ok) throw new Error(`${metodo} ${ruta}: ${await r.text()}`);
  return r.json();
}
const valor = (v: unknown): unknown =>
  v === null ? { nullValue: null } : typeof v === 'boolean' ? { booleanValue: v } : typeof v === 'number' ? (Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v })
    : typeof v === 'string' ? { stringValue: v } : { mapValue: { fields: Object.fromEntries(Object.entries(v as object).map(([k, x]) => [k, valor(x)])) } };
const sembrar = (ruta: string, datos: object) => rest('PATCH', ruta, { fields: Object.fromEntries(Object.entries(datos).map(([k, v]) => [k, valor(v)])) });
/** Textos de una colección (como dueño del emulador), para revisar avisos y Actividad. */
async function textos(col: string, campo: string): Promise<string[]> {
  const r = (await rest('GET', `/${col}?pageSize=300`)) as { documents?: { fields: Record<string, { stringValue?: string }> }[] };
  return (r.documents ?? []).map(d => d.fields[campo]?.stringValue ?? '');
}

describe.skipIf(!correr)('pago de comisiones: 2026-12 P2 igual que hoy; 2027-01 un solo pago (emulador)', () => {
  beforeAll(async () => {
    const r = await fetch(`http://${HOST}/emulator/v1/projects/${PROYECTO}:securityRules`, { method: 'PUT', body: JSON.stringify({ rules: { files: [{ name: 'firestore.rules', content: readFileSync(REGLAS!, 'utf8') }] } }) });
    expect(r.ok).toBe(true);
    await fetch(`http://${HOST}/emulator/v1/projects/${PROYECTO}/databases/(default)/documents`, { method: 'DELETE' });
    await sembrar('/users/claude-uid-admin', { rol: 'admin', usuario: 'admin.demo', nombre: 'Admin Demo', activa: true });
    return async () => { await Promise.all(apps.map(a => deleteApp(a))); };
  });

  it('2026-12 Periodo 2 (pagado en enero 2027): misma clave, mismo periodo, mismo aviso', async () => {
    const db = como('claude-uid-admin');
    expect(await registrarPago(db, LIDER, '2026-12', 'p2', 500, ADMIN, 'Caja Prueba', 0, 'Claude Prueba Líder')).toBeNull();
    const pago = (await getDoc(doc(db, 'comisionesPagos', `${LIDER}__2026-12__p2`))).data()!;
    expect(typeof pago.fechaPago).toBe('string');
    const { fechaPago: _f, ...resto } = pago;
    expect(resto).toEqual({ estado: 'pagada', registradoPor: 'Admin Demo', montoPagado: 500, montoDinero: 500, montoSaldo: 0, periodo: '2026-12-p2' });
    expect(await textos('notificaciones', 'texto')).toContain('Se pagó tu comisión del periodo Diciembre 2026 (Periodo 2): $500.00 MXN.');
    expect((await textos('auditoria', 'descripcion')).some(t => t.startsWith('Pago de comisión registrado (2026-12-p2) por $500.00: $500.00 en dinero'))).toBe(true);
    // No se paga dos veces.
    expect(await registrarPago(db, LIDER, '2026-12', 'p2', 500, ADMIN, 'Caja Prueba')).toBe('Ese periodo ya estaba registrado como pagado.');
  });

  it('2027-01: un solo pago del mes (periodo "2027-01"); no acepta P1/P2', async () => {
    const db = como('claude-uid-admin');
    expect(await registrarPago(db, LIDER, '2027-01', 'p1', 100, ADMIN, 'Caja Prueba')).toBe('Desde enero 2027 se paga un solo periodo por mes (mes completo).');
    expect(await registrarPago(db, LIDER, '2026-12', 'mes', 100, ADMIN, 'Caja Prueba')).toBe('Ese mes se paga por quincenas (Periodo 1 y Periodo 2).');
    expect((await getDoc(doc(db, 'comisionesPagos', `${LIDER}__2027-01__p1`))).exists()).toBe(false);
    expect(await registrarPago(db, LIDER, '2027-01', 'mes', 600, ADMIN, 'Caja Prueba', 150.5, 'Claude Prueba Líder')).toBeNull();
    const pago = (await getDoc(doc(db, 'comisionesPagos', `${LIDER}__2027-01__mes`))).data()!;
    expect(pago).toMatchObject({ estado: 'pagada', montoPagado: 750.5, montoDinero: 600, montoSaldo: 150.5, periodo: '2027-01' });
    expect(await textos('notificaciones', 'texto')).toContain('Se pagó tu comisión del mes de Enero 2027: $600.00 MXN en dinero y $150.50 MXN se guardaron como saldo a favor.');
    const mov = (await getDoc(doc(db, 'brilloSaldoMovimientos', `comision__${LIDER}__2027-01`))).data();
    expect(mov).toMatchObject({ monto: 150.5, referencia: 'Comisión 2027-01', origen: 'comision' });
    expect(await registrarPago(db, LIDER, '2027-01', 'mes', 1, ADMIN, 'Caja Prueba')).toBe('Ese periodo ya estaba registrado como pagado.');
  });
});
