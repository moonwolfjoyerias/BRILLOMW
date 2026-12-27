// Quitar mueble/espacio con respaldo y Deshacer, contra el EMULADOR con las reglas del portal.
// Nunca contra la base real: proyecto "claude-prueba-reglas" y solo 127.0.0.1. Datos "claude_prueba".
//
//   FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 REGLAS_PORTAL=../-mw-joyeria-portal/firestore.rules npx vitest run src/ubicaciones/respaldoVaciado.emulador.test.ts
import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { deleteApp, initializeApp } from 'firebase/app';
import { collection, connectFirestoreEmulator, doc, getDoc, getDocs, getFirestore, setDoc, type Firestore } from 'firebase/firestore';
import type { PerfilUsuario } from '../sesion/perfil';
import { deshacerVaciado, editarPlano, leerPlanoCompleto, vaciarEspacios } from './acciones';
import { COL_PLANO, COL_UBICACION, DOC_PLANO, idUbicacion, planoInicial } from './modelo';
import { COL_RESPALDOS_VACIADO, type RespaldoVaciado } from './respaldoVaciado';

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

const admin = { uid: 'claude-uid-admin', usuario: 'admin.demo', nombre: 'Admin Demo', rol: 'admin' } as PerfilUsuario;
const staff = { uid: 'claude-uid-staff', usuario: 'staff.demo', nombre: 'Staff Demo', rol: 'staff' } as PerfilUsuario;
const A = 'claude_prueba_qa', B = 'claude_prueba_qb';
const lugares = async (db: Firestore, p: string) => (await getDoc(doc(db, COL_UBICACION, idUbicacion(p, 'u')))).data()?.lugares ?? {};

describe.skipIf(!correr)('Quitar con respaldo y Deshacer (emulador, reglas del portal)', () => {
  beforeAll(async () => {
    const r = await fetch(`http://${HOST}/emulator/v1/projects/${PROYECTO}:securityRules`, { method: 'PUT', body: JSON.stringify({ rules: { files: [{ name: 'firestore.rules', content: readFileSync(REGLAS!, 'utf8') }] } }) });
    expect(r.ok).toBe(true);
    await fetch(`http://${HOST}/emulator/v1/projects/${PROYECTO}/databases/(default)/documents`, { method: 'DELETE' });
    await sembrar('/users/claude-uid-admin', { rol: 'admin', usuario: 'admin.demo', nombre: 'Admin Demo', activa: true });
    await sembrar('/users/claude-uid-staff', { rol: 'staff', usuario: 'staff.demo', nombre: 'Staff Demo', activa: true });
    for (const [p, l] of [[A, { 'v1-ch1': 4, 'v1-ch2': 2, 'v5-ch1': 1 }], [B, { 'v1-cj1': 3 }]] as const) {
      await sembrar(`/productos/${p}`, { nombre: p, codigo: p, categoria: 'Anillos', precioEtiqueta: 500, variantes: [{ id: 'u', stock: 10 }], claude_prueba: true });
      await sembrar(`/${COL_UBICACION}/${idUbicacion(p, 'u')}`, { productoId: p, varianteId: 'u', lugares: l, espacios: Object.keys(l) });
    }
    await setDoc(doc(como('claude-uid-admin'), COL_PLANO, DOC_PLANO), JSON.parse(JSON.stringify({ ...planoInicial(), conteo: { 'v1-ch1': 4, 'v1-ch2': 2, 'v5-ch1': 1, 'v1-cj1': 3 } })));
    return async () => { await Promise.all(apps.map(a => deleteApp(a))); };
  });

  it('Staff no puede quitar espacios', async () => {
    expect(await vaciarEspacios(como('claude-uid-staff'), ['v1-ch1'], null, staff, 'claude_prueba')).toMatch(/Solo Administración/);
    expect(await lugares(como('claude-uid-staff'), A)).toEqual({ 'v1-ch1': 4, 'v1-ch2': 2, 'v5-ch1': 1 });
  });

  it('Admin quita la Vitrina 1 dejando todo sin ubicar: queda el respaldo exacto', async () => {
    const db = como('claude-uid-admin');
    const v1 = (await leerPlanoCompleto(db))!.muebles.find(m => m.id === 'v1')!;
    expect(await vaciarEspacios(db, v1.espacios.map(e => e.id), null, admin, 'claude_prueba', 'antes de quitar Vitrina 1')).toBeNull();
    expect(await editarPlano(db, p => ({ ...p, muebles: p.muebles.filter(m => m.id !== 'v1') }), admin, 'claude_prueba', 'se quitó Vitrina 1')).toBeNull();
    expect(await lugares(db, A)).toEqual({ 'v5-ch1': 1 });
    expect(await lugares(db, B)).toEqual({});
    const resp = (await getDocs(collection(db, COL_RESPALDOS_VACIADO))).docs.map(d => d.data() as RespaldoVaciado);
    expect(resp).toHaveLength(1);
    expect(resp[0]).toMatchObject({ por: 'Admin Demo', muebleId: 'v1', destino: null, total: 9 });
    expect(resp[0].piezas).toEqual(expect.arrayContaining([
      { productoId: A, varianteId: 'u', lugares: { 'v1-ch1': 4, 'v1-ch2': 2 } },
      { productoId: B, varianteId: 'u', lugares: { 'v1-cj1': 3 } }
    ]));
  });

  it('Deshacer: la Vitrina 1 ya no existe, se elige la Vitrina 2 y regresan las piezas exactas; queda en auditoría', async () => {
    const db = como('claude-uid-admin');
    const [r] = (await getDocs(collection(db, COL_RESPALDOS_VACIADO))).docs;
    expect(await deshacerVaciado(db, r.id, {}, admin, 'claude_prueba')).toMatch(/ya no existe: elige/);
    expect(await deshacerVaciado(como('claude-uid-staff'), r.id, {}, staff, 'claude_prueba')).toMatch(/Solo Administración/);
    const cambio = { 'v1-ch1': 'v2-ch1', 'v1-ch2': 'v2-ch2', 'v1-cj1': 'v2-cj1' };
    const v1Espacios = (r.data() as RespaldoVaciado).espacios.map(e => e.id);
    const todo = Object.fromEntries(v1Espacios.map(e => [e, cambio[e as keyof typeof cambio] ?? 'v2-ch3']));
    expect(await deshacerVaciado(db, r.id, todo, admin, 'claude_prueba')).toBeNull();
    expect(await lugares(db, A)).toEqual({ 'v5-ch1': 1, 'v2-ch1': 4, 'v2-ch2': 2 });
    expect(await lugares(db, B)).toEqual({ 'v2-cj1': 3 });
    const conteo = (await leerPlanoCompleto(db))!.conteo;
    expect([conteo['v2-ch1'], conteo['v2-ch2'], conteo['v2-cj1'], conteo['v5-ch1']]).toEqual([4, 2, 3, 1]);
    expect((await getDoc(doc(db, COL_RESPALDOS_VACIADO, r.id))).data()).toMatchObject({ deshechoPor: 'Admin Demo' });
    expect(await deshacerVaciado(db, r.id, todo, admin, 'claude_prueba')).toMatch(/ya se deshizo/);
    const aud = (await getDocs(collection(db, 'auditoria'))).docs.map(d => d.data());
    expect(aud.some(a => a.accion === 'deshacer_quitar_espacio')).toBe(true);
  });

  it('pasar a otro lugar y deshacer en el mismo plano: regresan y se quitan del destino', async () => {
    const db = como('claude-uid-admin');
    expect(await vaciarEspacios(db, ['v2-ch1'], 'v3-ch1', admin, 'claude_prueba')).toBeNull();
    expect(await lugares(db, A)).toEqual({ 'v5-ch1': 1, 'v3-ch1': 4, 'v2-ch2': 2 });
    const r = (await getDocs(collection(db, COL_RESPALDOS_VACIADO))).docs.find(d => !(d.data() as RespaldoVaciado).deshechoEn)!;
    expect(await deshacerVaciado(db, r.id, {}, admin, 'claude_prueba')).toBeNull();
    expect(await lugares(db, A)).toEqual({ 'v5-ch1': 1, 'v2-ch1': 4, 'v2-ch2': 2 });
  });
});
