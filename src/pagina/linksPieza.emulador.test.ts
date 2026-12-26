// "Link para apartar" contra el EMULADOR de Firestore con las reglas del portal
// (con la regla nueva de linksPieza). Nunca contra la base real: proyecto
// "claude-prueba-reglas" y solo 127.0.0.1. Datos inventados "claude_prueba".
//
//   FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 REGLAS_PORTAL=../-mw-joyeria-portal/firestore.rules npx vitest run src/pagina/linksPieza.emulador.test.ts
import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { deleteApp, initializeApp } from 'firebase/app';
import { connectFirestoreEmulator, doc, getDoc, getFirestore, type Firestore } from 'firebase/firestore';
import { setDoc } from 'firebase/firestore';
import { apagarLink, apagarLinksDe, crearOReutilizarLink, linkActivoDe } from './linksPieza';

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


describe.skipIf(!correr)('link para apartar (emulador, reglas del portal)', () => {
  beforeAll(async () => {
    const r = await fetch(`http://${HOST}/emulator/v1/projects/${PROYECTO}:securityRules`, { method: 'PUT', body: JSON.stringify({ rules: { files: [{ name: 'firestore.rules', content: readFileSync(REGLAS!, 'utf8') }] } }) });
    expect(r.ok).toBe(true);
    await fetch(`http://${HOST}/emulator/v1/projects/${PROYECTO}/databases/(default)/documents`, { method: 'DELETE' });
    await sembrar('/users/claude-uid-staff', { rol: 'staff', usuario: 'staff.demo', nombre: 'Staff Demo', activa: true });
    await sembrar('/users/claude-uid-enc', { rol: 'encargado', usuario: 'enc.demo', nombre: 'Encargado Demo', activa: true });
    await sembrar('/users/claude-uid-ana', { rol: 'emprendedora', personaId: 'claude-prueba-ana', usuario: 'ana.demo', activa: true });
    await sembrar('/productos/claude_prueba_oculta', { nombre: 'Anillo Oculto Demo', mostrarEnCatalogo: false, variantes: [{ id: 'v7', stock: 2 }], claude_prueba: true });
    return async () => { await Promise.all(apps.map(a => deleteApp(a))); };
  });

  it('Staff crea; la segunda vez reutiliza el mismo link activo', async () => {
    const db = como('claude-uid-staff');
    const uno = await crearOReutilizarLink(db, 'claude_prueba_oculta', { nombre: 'Staff Demo' });
    expect(uno.ok && uno.nuevo).toBe(true);
    if (!uno.ok) return;
    expect(uno.token).toMatch(/^[A-Za-z0-9]{22}$/);
    expect((await getDoc(doc(db, 'linksPieza', uno.token))).data()).toMatchObject({ productoId: 'claude_prueba_oculta', activo: true, creadoPor: 'Staff Demo' });
    const dos = await crearOReutilizarLink(db, 'claude_prueba_oculta', { nombre: 'Staff Demo' });
    expect(dos).toEqual({ ok: true, token: uno.token, nuevo: false });
    // La pieza sigue fuera del catálogo.
    expect((await getDoc(doc(db, 'productos', 'claude_prueba_oculta'))).data()!.mostrarEnCatalogo).toBe(false);
  });

  it('Encargado lo apaga; después se crea uno nuevo (distinto)', async () => {
    const db = como('claude-uid-enc');
    const activo = await linkActivoDe(db, 'claude_prueba_oculta');
    expect(activo).not.toBeNull();
    expect(await apagarLink(db, activo!.token, { nombre: 'Encargado Demo' })).toBeNull();
    expect((await getDoc(doc(db, 'linksPieza', activo!.token))).data()).toMatchObject({ activo: false, apagadoPor: 'Encargado Demo' });
    expect(await linkActivoDe(db, 'claude_prueba_oculta')).toBeNull();
    const nuevo = await crearOReutilizarLink(db, 'claude_prueba_oculta', { nombre: 'Encargado Demo' });
    expect(nuevo.ok && nuevo.nuevo && nuevo.token !== activo!.token).toBe(true);
  });

  it('dos pedidos a la vez dan el mismo link; "Apagar link" apaga todos los activos de la pieza', async () => {
    const db = como('claude-uid-staff');
    const [a, b] = await Promise.all([crearOReutilizarLink(db, 'claude_prueba_oculta', { nombre: 'Staff Demo' }), crearOReutilizarLink(db, 'claude_prueba_oculta', { nombre: 'Staff Demo' })]);
    expect(a.ok && b.ok && a.token === b.token).toBe(true);
    // Un link de más (de antes): también se apaga.
    await setDoc(doc(db, 'linksPieza', 'claudePruebaLinkExtra01'), { productoId: 'claude_prueba_oculta', activo: true, creadoPor: 'Staff Demo', creadoEn: '2026-12-01T10:00:00.000Z' });
    expect(await apagarLinksDe(db, 'claude_prueba_oculta', { nombre: 'Staff Demo' })).toBeNull();
    expect(await linkActivoDe(db, 'claude_prueba_oculta')).toBeNull();
    expect((await getDoc(doc(db, 'linksPieza', 'claudePruebaLinkExtra01'))).data()).toMatchObject({ activo: false, apagadoPor: 'Staff Demo' });
  });

  it('la e/l no puede crear ni leer links directo', async () => {
    const db = como('claude-uid-ana');
    const r = await crearOReutilizarLink(db, 'claude_prueba_oculta', { nombre: 'Ana Demo' });
    expect(r.ok).toBe(false);
  });
});
