// Tallas por revisar en Vitrinas: "Es una talla que ya existe" y Deshacer, contra el EMULADOR con las reglas del
// portal. Nunca la base real: proyecto "claude-prueba-reglas" y solo 127.0.0.1. Datos "claude_prueba".
import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { deleteApp, initializeApp } from 'firebase/app';
import { collection, connectFirestoreEmulator, doc, getDoc, getDocs, getFirestore, setDoc, type Firestore } from 'firebase/firestore';
import type { PerfilUsuario } from '../sesion/perfil';
import { normalizarProducto } from '../pagina/producto';
import { COL_PLANO, COL_UBICACION, DOC_PLANO, idUbicacion, planoInicial } from './modelo';
import { COL_DE_MAS, normalizarDeMas } from './deMas';
import { deshacerTallaVitrina, resolverTallaVitrina, sumarDeMas, ubicarTallaNueva } from './acciones';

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
const ANILLO = 'claude_prueba_anillo_deshacer';
const CRUDO = { nombre: 'Anillo Deshacer Demo', codigo: 'ANIX900000002XP', categoria: 'Anillos', material: 'oro-laminado', precioEtiqueta: 450, claude_prueba: true,
  variantes: [{ id: 't7', color: '', talla: '7', stock: 1, codigo: 'ANIX900000002#7XP' }] };
const lugares = async (db: Firestore, v: string) => (await getDoc(doc(db, COL_UBICACION, idUbicacion(ANILLO, v)))).data()?.lugares ?? {};
const leer = async (db: Firestore) => (await getDocs(collection(db, COL_DE_MAS))).docs.map(d => normalizarDeMas(d.id, d.data()));

describe.skipIf(!correr)('Tallas por revisar: pasar a una talla existente y Deshacer (emulador)', () => {
  let db: Firestore;
  beforeAll(async () => {
    const r = await fetch(`http://${HOST}/emulator/v1/projects/${PROYECTO}:securityRules`, { method: 'PUT', body: JSON.stringify({ rules: { files: [{ name: 'firestore.rules', content: readFileSync(REGLAS!, 'utf8') }] } }) });
    expect(r.ok).toBe(true);
    await fetch(`http://${HOST}/emulator/v1/projects/${PROYECTO}/databases/(default)/documents`, { method: 'DELETE' });
    await sembrar('/users/claude-uid-admin', { rol: 'admin', usuario: 'admin.demo', nombre: 'Admin Demo', activa: true });
    await sembrar('/users/claude-uid-staff', { rol: 'staff', usuario: 'staff.demo', nombre: 'Staff Demo', activa: true });
    await sembrar(`/productos/${ANILLO}`, CRUDO);
    await setDoc(doc(como('claude-uid-admin'), COL_PLANO, DOC_PLANO), JSON.parse(JSON.stringify(planoInicial())));
    db = como('claude-uid-admin');
    return async () => { await Promise.all(apps.map(a => deleteApp(a))); };
  });

  it('pasar: "La ubicó X · La resolvió Y"; Staff no deshace; Admin deshace y la talla vuelve a la lista', async () => {
    expect(await ubicarTallaNueva(como('claude-uid-staff'), { productoId: ANILLO, talla: '8', cantidad: 3, espacioId: 'v3-ch2', nombre: CRUDO.nombre }, staff, 'claude_prueba')).toBeNull();
    const r8 = (await leer(db)).find(d => d.tallaNueva?.texto === '8')!;
    expect(await resolverTallaVitrina(db, r8.id, { tipo: 'existente', varianteId: 't7' }, admin, 'claude_prueba')).toBeNull();
    expect(await lugares(db, 't7')).toEqual({ 'v3-ch2': 3 });
    const exc = (await leer(db)).find(d => d.varianteId === 't7' && d.estado === 'pendiente')!;
    expect([exc.cantidad, exc.por, exc.resolvioTalla]).toEqual([2, 'Staff Demo', 'Admin Demo']);
    expect(await deshacerTallaVitrina(como('claude-uid-staff'), r8.id, staff, 'claude_prueba')).toMatch(/Solo Administración/);
    expect(await deshacerTallaVitrina(db, r8.id, admin, 'claude_prueba')).toBeNull();
    expect(await lugares(db, 't7')).toEqual({});
    const despues = await leer(db);
    expect(despues.find(d => d.id === r8.id)).toMatchObject({ estado: 'pendiente', tallaNueva: { texto: '8' } });
    expect(despues.find(d => d.id === exc.id)!.estado).toBe('descartada');
    expect((await getDoc(doc(db, 'productos', ANILLO))).data()!.variantes[0].stock).toBe(1); // la existencia no cambia
    expect((await getDocs(collection(db, 'auditoria'))).docs.map(d => d.data().accion)).toContain('deshacer_talla_vitrina');
  });

  it('si las piezas de más ya se sumaron a la existencia, lo dice y no deshace', async () => {
    const r8 = (await leer(db)).find(d => d.tallaNueva?.texto === '8' && d.estado === 'pendiente')!;
    expect(await resolverTallaVitrina(db, r8.id, { tipo: 'existente', varianteId: 't7' }, admin, 'claude_prueba')).toBeNull();
    const exc = (await leer(db)).find(d => d.varianteId === 't7' && d.estado === 'pendiente')!;
    expect(await sumarDeMas(db, exc.id, 'Sí estaban', admin, 'claude_prueba')).toBeNull();
    expect(await deshacerTallaVitrina(db, r8.id, admin, 'claude_prueba')).toMatch(/ya se sumaron a la existencia/);
    expect(await lugares(db, 't7')).toEqual({ 'v3-ch2': 3 });
  });

  it('una talla creada ya cambió la existencia: no se deshace', async () => {
    expect(await ubicarTallaNueva(como('claude-uid-staff'), { productoId: ANILLO, talla: '11', cantidad: 1, espacioId: 'v3-ch1', nombre: CRUDO.nombre }, staff, 'claude_prueba')).toBeNull();
    const r11 = (await leer(db)).find(d => d.tallaNueva?.texto === '11')!;
    expect(await resolverTallaVitrina(db, r11.id, { tipo: 'crear' }, admin, 'claude_prueba')).toBeNull();
    expect(await deshacerTallaVitrina(db, r11.id, admin, 'claude_prueba')).toMatch(/se sumó a la existencia/);
    expect(normalizarProducto(ANILLO, (await getDoc(doc(db, 'productos', ANILLO))).data()!).variantes.some(v => v.talla === '11')).toBe(true);
  });
});
