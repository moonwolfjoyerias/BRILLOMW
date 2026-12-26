// "Otra talla o medida" (talla por revisar) contra el EMULADOR con las reglas del
// portal. Nunca contra la base real: proyecto "claude-prueba-reglas" y solo
// 127.0.0.1. Datos "claude_prueba".
//
//   FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 REGLAS_PORTAL=../-mw-joyeria-portal/firestore.rules npx vitest run src/revision/tallaNueva.emulador.test.ts
import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { deleteApp, initializeApp } from 'firebase/app';
import { collection, connectFirestoreEmulator, doc, getDoc, getDocs, getFirestore, setDoc, type Firestore } from 'firebase/firestore';
import type { PerfilUsuario } from '../sesion/perfil';
import { normalizarProducto } from '../pagina/producto';
import { destinoTalla, idTallaNueva } from '../pagina/tallaNueva';
import { resolverCodigoConteo } from '../apartados/escanear';
import { COL_MOVIMIENTOS_STOCK } from '../stock/modelo';
import { COL_PLANO, COL_UBICACION, DOC_PLANO, idUbicacion, planoInicial } from '../ubicaciones/modelo';
import { COL_DE_MAS, idDeMasTalla, normalizarDeMas } from '../ubicaciones/deMas';
import { resolverTallaVitrina, ubicarTallaNueva } from '../ubicaciones/acciones';
import { cerrarRevision, iniciarRevision, leerConteos, registrarConteo, resolverTallaRevision, terminarMueble } from './acciones';
import { espacioTodo, type DatosPieza } from './modelo';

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
const ANILLO = 'claude_prueba_anillo_tallas';
const CRUDO = { nombre: 'Anillo Tallas Demo', codigo: 'ANIX900000001XP', categoria: 'Anillos', material: 'oro-laminado', precioEtiqueta: 450, mostrarEnCatalogo: true, claude_prueba: true,
  variantes: [{ id: 't7', color: '', talla: '7', stock: 1, codigo: 'ANIX900000001#7XP' }, { id: 't9', color: '', talla: '9', stock: 2, codigo: 'ANIX900000001#9XP' }] };
const producto = async (db: Firestore) => normalizarProducto(ANILLO, (await getDoc(doc(db, 'productos', ANILLO))).data()!);
const conteo = async (db: Firestore, rev: string, v: string) => (await leerConteos(db, rev)).find(c => c.productoId === ANILLO && c.varianteId === v);
const lugares = async (db: Firestore, v: string) => (await getDoc(doc(db, COL_UBICACION, idUbicacion(ANILLO, v)))).data()?.lugares ?? {};

describe.skipIf(!correr)('Otra talla o medida (emulador, reglas del portal)', () => {
  beforeAll(async () => {
    const r = await fetch(`http://${HOST}/emulator/v1/projects/${PROYECTO}:securityRules`, { method: 'PUT', body: JSON.stringify({ rules: { files: [{ name: 'firestore.rules', content: readFileSync(REGLAS!, 'utf8') }] } }) });
    expect(r.ok).toBe(true);
    await fetch(`http://${HOST}/emulator/v1/projects/${PROYECTO}/databases/(default)/documents`, { method: 'DELETE' });
    await sembrar('/users/claude-uid-admin', { rol: 'admin', usuario: 'admin.demo', nombre: 'Admin Demo', activa: true });
    await sembrar('/users/claude-uid-staff', { rol: 'staff', usuario: 'staff.demo', nombre: 'Staff Demo', activa: true });
    await sembrar(`/productos/${ANILLO}`, CRUDO);
    await setDoc(doc(como('claude-uid-admin'), COL_PLANO, DOC_PLANO), JSON.parse(JSON.stringify(planoInicial())));
    return async () => { await Promise.all(apps.map(a => deleteApp(a))); };
  });

  let rev = '';
  const pieza = (talla: string, codigo = CRUDO.codigo): DatosPieza => ({ productoId: ANILLO, varianteId: idTallaNueva(talla), codigo, nombre: CRUDO.nombre, variante: talla, tallaNueva: { texto: talla, por: 'Staff Demo', en: new Date().toISOString() } });

  it('revisión: talla escrita y código con talla inexistente se cuentan como talla por revisar; el mismo código dos veces suma', async () => {
    const db = como('claude-uid-staff');
    const r = await iniciarRevision(db, planoInicial(), staff, 'claude_prueba');
    if ('error' in r) throw new Error(r.error);
    rev = r.id;
    // Escrita: "45 cm" (no existe) → provisional.
    const p = await producto(db);
    expect(destinoTalla(p, 'Talla 7')).toEqual({ varianteId: 't7', nueva: false, talla: '7' }); // la que ya existe cuenta normal
    expect(destinoTalla(p, '45 cm')!.varianteId).toBe('nueva__45-cm');
    expect((await registrarConteo(db, rev, pieza('45 cm'), 'v1-ch1', { sumar: 1 }, 'v1', staff)).error).toBeNull();
    // Código con talla 8 (el anillo tiene 7 y 9): falta_talla → talla por revisar "8", dos veces.
    const leido = resolverCodigoConteo([p], 'ANIX900000001#8XP');
    expect(leido.tipo).toBe('falta_talla');
    if (leido.tipo !== 'falta_talla') return;
    for (let i = 0; i < 2; i++) expect((await registrarConteo(db, rev, pieza(leido.falta.talla, leido.falta.codigo), 'v1-ch1', { sumar: 1 }, 'v1', staff)).error).toBeNull();
    const c8 = (await conteo(db, rev, 'nueva__8'))!;
    expect([c8.total, c8.variante, c8.tallaNueva?.texto, c8.codigo]).toEqual([2, '8', '8', 'ANIX900000001#8XP']);
    expect((await conteo(db, rev, 'nueva__45-cm'))!.total).toBe(1);
    // El catálogo no cambia.
    expect((await producto(db)).variantes.map(v => v.id)).toEqual(['t7', 't9']);
    // Terminar el mueble no ubica las tallas por revisar.
    expect(await terminarMueble(db, rev, planoInicial().muebles[0], staff, 'claude_prueba')).toBeNull();
    expect(await lugares(db, 'nueva__8')).toEqual({});
  });

  it('Staff no resuelve; no se cierra con tallas pendientes; Admin crea la talla y el conteo pasa a ella (y queda ubicado)', async () => {
    expect(await resolverTallaRevision(como('claude-uid-staff'), rev, ANILLO, 'nueva__8', { tipo: 'crear' }, staff, 'claude_prueba')).toMatch(/Solo Administración/);
    const db = como('claude-uid-admin');
    expect(await cerrarRevision(db, rev, 'cerrada', admin, 'claude_prueba')).toMatch(/tallas por revisar/);
    expect(await resolverTallaRevision(db, rev, ANILLO, 'nueva__8', { tipo: 'crear' }, admin, 'claude_prueba')).toBeNull();
    const p = await producto(db);
    const v8 = p.variantes.find(v => v.talla === '8')!;
    expect([v8.stock, v8.codigo]).toEqual([2, 'ANIX900000001#8XP']);
    const c = (await conteo(db, rev, v8.id))!;
    expect([c.total, c.porEspacio['v1-ch1'], c.existenciaAlContar, c.tallaNueva]).toEqual([2, 2, 2, undefined]);
    expect((await conteo(db, rev, 'nueva__8'))!.total).toBe(0);
    expect(await lugares(db, v8.id)).toEqual({ 'v1-ch1': 2 }); // Vitrina 1 ya estaba terminada
    const movs = (await getDocs(collection(db, COL_MOVIMIENTOS_STOCK))).docs.map(d => d.data()).filter(m => m.productoId === ANILLO);
    expect(movs.some(m => m.motivo === 'Talla encontrada en revisión' && m.cantidad === 2)).toBe(true);
    expect(await resolverTallaRevision(db, rev, ANILLO, 'nueva__8', { tipo: 'crear' }, admin, 'claude_prueba')).toMatch(/ya se resolvió/);
  });

  it('Admin pasa una talla por revisar a una talla que ya existe; se suma a su conteo', async () => {
    const db = como('claude-uid-admin');
    expect((await registrarConteo(como('claude-uid-staff'), rev, { productoId: ANILLO, varianteId: 't9', codigo: 'ANIX900000001#9XP', nombre: CRUDO.nombre, variante: '9' }, espacioTodo('v2'), { sumar: 1 }, 'v2', staff)).error).toBeNull();
    expect(await resolverTallaRevision(db, rev, ANILLO, 'nueva__45-cm', { tipo: 'existente', varianteId: 't9' }, admin, 'claude_prueba')).toBeNull();
    const c = (await conteo(db, rev, 't9'))!;
    expect(c.porEspacio).toEqual({ [espacioTodo('v2')]: 1, 'v1-ch1': 1 });
    expect(c.total).toBe(2);
    expect((await producto(db)).variantes.find(v => v.id === 't9')!.stock).toBe(2); // la existencia no cambia
    expect(await lugares(db, 't9')).toEqual({ 'v1-ch1': 1 });
    expect(await cerrarRevision(db, rev, 'cerrada', admin, 'claude_prueba')).toBeNull();
  });

  it('Vitrinas: la misma talla nueva en el mismo lugar suma a un renglón por revisar; Admin crea, pasa o descarta', async () => {
    const sdb = como('claude-uid-staff');
    for (let i = 0; i < 2; i++) expect(await ubicarTallaNueva(sdb, { productoId: ANILLO, talla: '10', cantidad: 1, espacioId: 'v3-ch1', nombre: CRUDO.nombre, codigo: 'ANIX900000001#10XP' }, staff, 'claude_prueba')).toBeNull();
    expect(await ubicarTallaNueva(sdb, { productoId: ANILLO, talla: '12', cantidad: 3, espacioId: 'v3-ch2', nombre: CRUDO.nombre }, staff, 'claude_prueba')).toBeNull();
    expect(await ubicarTallaNueva(sdb, { productoId: ANILLO, talla: '13', cantidad: 1, espacioId: 'v3-ch2', nombre: CRUDO.nombre }, staff, 'claude_prueba')).toBeNull();
    const leer = async (db: Firestore) => (await getDocs(collection(db, COL_DE_MAS))).docs.map(d => normalizarDeMas(d.id, d.data()));
    const r10 = (await leer(sdb)).find(d => d.id === idDeMasTalla(ANILLO, 'nueva__10', 'v3-ch1'))!;
    expect([r10.cantidad, r10.tallaNueva?.texto, r10.lugar, r10.estado]).toEqual([2, '10', 'Vitrina 3 › Charola 1', 'pendiente']);
    expect(await lugares(sdb, 'nueva__10')).toEqual({}); // no se ubica en ninguna variante
    expect(await resolverTallaVitrina(sdb, r10.id, { tipo: 'crear' }, staff, 'claude_prueba')).toMatch(/Solo Administración/);
    const db = como('claude-uid-admin');
    // Crear: variante 10 con existencia 2 y ubicada en Vitrina 3 › Charola 1.
    expect(await resolverTallaVitrina(db, r10.id, { tipo: 'crear' }, admin, 'claude_prueba')).toBeNull();
    const v10 = (await producto(db)).variantes.find(v => v.talla === '10')!;
    expect([v10.stock, v10.codigo]).toEqual([2, 'ANIX900000001#10XP']);
    expect(await lugares(db, v10.id)).toEqual({ 'v3-ch1': 2 });
    // Pasar a la 7 (existencia 1): 3 ubicadas, 2 quedan como "ubicadas de más" normal.
    const r12 = (await leer(db)).find(d => d.tallaNueva?.texto === '12')!;
    expect(await resolverTallaVitrina(db, r12.id, { tipo: 'existente', varianteId: 't7' }, admin, 'claude_prueba')).toBeNull();
    expect(await lugares(db, 't7')).toEqual({ 'v3-ch2': 3 });
    expect((await leer(db)).filter(d => d.varianteId === 't7' && d.estado === 'pendiente').map(d => d.cantidad)).toEqual([2]);
    expect((await producto(db)).variantes.find(v => v.id === 't7')!.stock).toBe(1);
    // Descartar con motivo.
    const r13 = (await leer(db)).find(d => d.tallaNueva?.texto === '13')!;
    expect(await resolverTallaVitrina(db, r13.id, { tipo: 'descartar', motivo: '' }, admin, 'claude_prueba')).toMatch(/motivo/);
    expect(await resolverTallaVitrina(db, r13.id, { tipo: 'descartar', motivo: 'Era otra pieza' }, admin, 'claude_prueba')).toBeNull();
    const fin = (await leer(db)).find(d => d.id === r13.id)!;
    expect([fin.estado, fin.motivo]).toEqual(['descartada', 'Era otra pieza']);
    const aud = (await getDocs(collection(db, 'auditoria'))).docs.map(d => d.data().accion);
    expect(aud).toEqual(expect.arrayContaining(['crear_talla_revision', 'pasar_talla_revision', 'crear_talla_vitrina', 'pasar_talla_vitrina', 'descartar_talla_vitrina']));
  });
});
