// "Ubicadas de más" contra el EMULADOR con las reglas del portal. Nunca contra la
// base real: proyecto "claude-prueba-reglas" y solo 127.0.0.1. Datos "claude_prueba".
//
//   FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 REGLAS_PORTAL=../-mw-joyeria-portal/firestore.rules npx vitest run src/ubicaciones/deMas.emulador.test.ts
import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { deleteApp, initializeApp } from 'firebase/app';
import { collection, connectFirestoreEmulator, doc, getDoc, getDocs, getFirestore, setDoc, type Firestore } from 'firebase/firestore';
import type { PerfilUsuario } from '../sesion/perfil';
import { descartarDeMas, moverPiezas, sumarDeMas, leerPlanoCompleto } from './acciones';
import { COL_PLANO, COL_UBICACION, DOC_PLANO, idUbicacion, planoInicial } from './modelo';
import { COL_DE_MAS, MOTIVO_ENCONTRADAS, excesoAlUbicar, normalizarDeMas } from './deMas';
import { COL_MOVIMIENTOS_STOCK } from '../stock/modelo';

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
const ANILLO = { productoId: 'claude_prueba_anillo_demas', varianteId: 'u', nombre: 'Anillo De Más Demo' };
// Distribución + piezas por espacio (el conteo vive en brilloPlanoConteo/{mueble}).
const leerPlano = async (db: Firestore) => (await leerPlanoCompleto(db))!;
const lugares = async (db: Firestore) => (await getDoc(doc(db, COL_UBICACION, idUbicacion(ANILLO.productoId, 'u')))).data()?.lugares ?? {};
const stock = async (db: Firestore) => (await getDoc(doc(db, 'productos', ANILLO.productoId))).data()!.variantes[0].stock;
const deMas = async (db: Firestore) => (await getDocs(collection(db, COL_DE_MAS))).docs.map(d => normalizarDeMas(d.id, d.data())).sort((a, b) => a.en.localeCompare(b.en));

describe('excesoAlUbicar', () => {
  it('solo lo que pasa de lo sin ubicar', () => {
    expect(excesoAlUbicar(3, 0, 2)).toBe(0);
    expect(excesoAlUbicar(3, 2, 3)).toBe(2);
    expect(excesoAlUbicar(3, 3, 1)).toBe(1);
    expect(excesoAlUbicar(2, 5, 1)).toBe(1); // ya había de más: todo lo nuevo pasa
  });
});

describe.skipIf(!correr)('Ubicadas de más (emulador, reglas del portal)', () => {
  beforeAll(async () => {
    const r = await fetch(`http://${HOST}/emulator/v1/projects/${PROYECTO}:securityRules`, { method: 'PUT', body: JSON.stringify({ rules: { files: [{ name: 'firestore.rules', content: readFileSync(REGLAS!, 'utf8') }] } }) });
    expect(r.ok).toBe(true);
    await fetch(`http://${HOST}/emulator/v1/projects/${PROYECTO}/databases/(default)/documents`, { method: 'DELETE' });
    await sembrar('/users/claude-uid-admin', { rol: 'admin', usuario: 'admin.demo', nombre: 'Admin Demo', activa: true });
    await sembrar('/users/claude-uid-staff', { rol: 'staff', usuario: 'staff.demo', nombre: 'Staff Demo', activa: true });
    await sembrar(`/productos/${ANILLO.productoId}`, { nombre: ANILLO.nombre, codigo: 'MWDEMAS1', categoria: 'Anillos', material: 'oro-laminado', precioEtiqueta: 450, mostrarEnCatalogo: true, variantes: [{ id: 'u', stock: 2 }], claude_prueba: true });
    await setDoc(doc(como('claude-uid-admin'), COL_PLANO, DOC_PLANO), JSON.parse(JSON.stringify(planoInicial())));
    return async () => { await Promise.all(apps.map(a => deleteApp(a))); };
  });

  it('Staff ubica más piezas de las que hay sin ubicar: se guardan igual y quedan anotadas; la existencia no cambia', async () => {
    const db = como('claude-uid-staff');
    expect(await moverPiezas(db, { ...ANILLO, de: null, a: 'v1-ch1', cantidad: 1 }, staff, 'claude_prueba')).toBeNull();
    // Existencia 2, ya 1 ubicada: se ponen 3 en la Charola 2 → 2 de más.
    expect(await moverPiezas(db, { ...ANILLO, de: null, a: 'v1-ch2', cantidad: 3 }, staff, 'claude_prueba')).toBeNull();
    // Sin existencia libre: otra más en la Charola 1 → 1 de más.
    expect(await moverPiezas(db, { ...ANILLO, de: null, a: 'v1-ch1', cantidad: 1 }, staff, 'claude_prueba')).toBeNull();
    expect(await lugares(db)).toEqual({ 'v1-ch1': 2, 'v1-ch2': 3 });
    expect(await stock(db)).toBe(2);
    const l = await deMas(db);
    expect(l.map(x => [x.cantidad, x.espacioId, x.lugar, x.por, x.estado])).toEqual([
      [2, 'v1-ch2', 'Vitrina 1 › Charola 2', 'Staff Demo', 'pendiente'],
      [1, 'v1-ch1', 'Vitrina 1 › Charola 1', 'Staff Demo', 'pendiente']
    ]);
    expect(l.every(x => x.productoId === ANILLO.productoId && x.varianteId === 'u' && x.en)).toBe(true);
    // Mover entre espacios no anota nada (el total no cambia).
    expect(await moverPiezas(db, { ...ANILLO, de: 'v1-ch2', a: 'v1-ch3', cantidad: 1 }, staff, 'claude_prueba')).toBeNull();
    expect(await deMas(db)).toHaveLength(2);
    expect(await moverPiezas(db, { ...ANILLO, de: 'v1-ch3', a: 'v1-ch2', cantidad: 1 }, staff, 'claude_prueba')).toBeNull();
  });

  it('Staff no puede sumar ni descartar; Admin suma con motivo: entrada "Encontradas al ubicar" y auditoría', async () => {
    const sdb = como('claude-uid-staff');
    const [primero] = await deMas(sdb);
    expect(await sumarDeMas(sdb, primero.id, 'x', staff, 'claude_prueba')).toMatch(/Solo Administración/);
    expect(await descartarDeMas(sdb, primero.id, 'x', staff, 'claude_prueba')).toMatch(/Solo Administración/);
    const db = como('claude-uid-admin');
    expect(await sumarDeMas(db, primero.id, '  ', admin, 'claude_prueba')).toMatch(/motivo/);
    expect(await sumarDeMas(db, primero.id, 'Estaban en la bodega sin capturar', admin, 'claude_prueba')).toBeNull();
    expect(await stock(db)).toBe(4);
    expect(await lugares(db)).toEqual({ 'v1-ch1': 2, 'v1-ch2': 3 }); // las piezas se quedan donde están
    const x = (await deMas(db)).find(d => d.id === primero.id)!;
    expect([x.estado, x.resueltaPor, x.motivo]).toEqual(['sumada', 'Admin Demo', 'Estaban en la bodega sin capturar']);
    expect(await sumarDeMas(db, primero.id, 'otra vez', admin, 'claude_prueba')).toMatch(/ya se resolvió/);
    expect(await stock(db)).toBe(4);
    const movs = (await getDocs(collection(db, COL_MOVIMIENTOS_STOCK))).docs.map(d => d.data()).filter(m => m.productoId === ANILLO.productoId);
    expect(movs.some(m => m.motivo === MOTIVO_ENCONTRADAS && m.cantidad === 2)).toBe(true);
    const aud = (await getDocs(collection(db, 'auditoria'))).docs.map(d => d.data());
    expect(aud.some(a => a.accion === 'sumar_ubicadas_de_mas')).toBe(true);
  });

  it('Admin descarta con motivo: se quitan de esa ubicación, la existencia no cambia y queda en auditoría', async () => {
    const db = como('claude-uid-admin');
    const pendiente = (await deMas(db)).find(d => d.estado === 'pendiente')!;
    expect(pendiente.espacioId).toBe('v1-ch1');
    expect(await descartarDeMas(db, pendiente.id, 'Se contó dos veces', admin, 'claude_prueba')).toBeNull();
    expect(await lugares(db)).toEqual({ 'v1-ch1': 1, 'v1-ch2': 3 });
    expect((await leerPlano(db)).conteo['v1-ch1']).toBe(1);
    expect(await stock(db)).toBe(4);
    const x = (await deMas(db)).find(d => d.id === pendiente.id)!;
    expect([x.estado, x.motivo]).toEqual(['descartada', 'Se contó dos veces']);
    const aud = (await getDocs(collection(db, 'auditoria'))).docs.map(d => d.data());
    expect(aud.some(a => a.accion === 'descartar_ubicadas_de_mas')).toBe(true);
  });
});
