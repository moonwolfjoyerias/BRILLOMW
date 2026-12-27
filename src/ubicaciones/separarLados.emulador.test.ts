// Mueble Morado viejo (sin lados) contra el EMULADOR con las reglas del portal. Nunca
// contra la base real: proyecto "claude-prueba-reglas" y solo 127.0.0.1. Datos "claude_prueba".
//
//   FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 REGLAS_PORTAL=../-mw-joyeria-portal/firestore.rules npx vitest run src/ubicaciones/separarLados.emulador.test.ts
import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { deleteApp, initializeApp } from 'firebase/app';
import { connectFirestoreEmulator, collection, doc, getDoc, getDocs, getFirestore, setDoc, type Firestore } from 'firebase/firestore';
import type { PerfilUsuario } from '../sesion/perfil';
import { moverPiezas, separarLadosMueble, leerPlanoCompleto } from './acciones';
import { COL_PLANO, COL_UBICACION, DOC_PLANO, FILA_ARRIBA, conLados, idUbicacion, planoInicial, type Espacio, type Plano } from './modelo';
import { iniciarRevision, registrarConteo, terminarMueble } from '../revision/acciones';
import { normalizarRevision } from '../revision/modelo';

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
const ANILLO = { productoId: 'claude_prueba_anillo_morado', varianteId: 'u', codigo: 'MWMOR01', nombre: 'Anillo Morado Demo', variante: '' };
// Distribución + piezas por espacio (el conteo vive en brilloPlanoConteo/{mueble}).
const leerPlano = async (db: Firestore) => (await leerPlanoCompleto(db))!;
const lugares = async (db: Firestore) => (await getDoc(doc(db, COL_UBICACION, idUbicacion(ANILLO.productoId, 'u')))).data()?.lugares ?? {};
const stock = async (db: Firestore) => (await getDoc(doc(db, 'productos', ANILLO.productoId))).data()!.variantes[0].stock;

/** El plano como se guardó antes de los dos lados: Mueble Morado con arriba + 9 "Espacio N" sin lado. */
function planoViejo(): Plano {
  const p = planoInicial();
  const espacios: Espacio[] = [{ id: 'morado-arriba', nombre: 'Parte de arriba', tipo: 'zona', fila: FILA_ARRIBA }];
  for (let f = 0; f < 3; f++) for (let c = 0; c < 3; c++) espacios.push({ id: `morado-e${f * 3 + c + 1}`, nombre: `Espacio ${f * 3 + c + 1}`, tipo: 'compartimento', fila: f });
  return { ...p, muebles: p.muebles.map(m => (m.id === 'morado' ? { ...m, espacios } : m)) };
}

describe.skipIf(!correr)('Mueble Morado: separar lados (emulador, reglas del portal)', () => {
  beforeAll(async () => {
    const r = await fetch(`http://${HOST}/emulator/v1/projects/${PROYECTO}:securityRules`, { method: 'PUT', body: JSON.stringify({ rules: { files: [{ name: 'firestore.rules', content: readFileSync(REGLAS!, 'utf8') }] } }) });
    expect(r.ok).toBe(true);
    await fetch(`http://${HOST}/emulator/v1/projects/${PROYECTO}/databases/(default)/documents`, { method: 'DELETE' });
    await sembrar('/users/claude-uid-admin', { rol: 'admin', usuario: 'admin.demo', nombre: 'Admin Demo', activa: true });
    await sembrar('/users/claude-uid-staff', { rol: 'staff', usuario: 'staff.demo', nombre: 'Staff Demo', activa: true });
    await sembrar(`/productos/${ANILLO.productoId}`, { nombre: ANILLO.nombre, codigo: ANILLO.codigo, categoria: 'Anillos', material: 'oro-laminado', precioEtiqueta: 650, mostrarEnCatalogo: true, variantes: [{ id: 'u', stock: 8 }], claude_prueba: true });
    await setDoc(doc(como('claude-uid-admin'), COL_PLANO, DOC_PLANO), JSON.parse(JSON.stringify(planoViejo())));
    return async () => { await Promise.all(apps.map(a => deleteApp(a))); };
  });

  let revId = '';

  it('piezas en el mueble viejo y una revisión abierta con conteos; Staff no puede separar', async () => {
    const db = como('claude-uid-staff');
    expect(await moverPiezas(db, { productoId: ANILLO.productoId, varianteId: 'u', de: null, a: 'morado-e2', cantidad: 3, nombre: ANILLO.nombre }, staff, 'claude_prueba')).toBeNull();
    const rev = await iniciarRevision(db, await leerPlano(db), staff, 'claude_prueba');
    if ('error' in rev) throw new Error(rev.error);
    revId = rev.id;
    expect((await registrarConteo(db, revId, ANILLO, 'morado-e2', { fijar: 2 }, 'morado', staff)).error).toBeNull();
    const antes = await leerPlano(db);
    expect(await separarLadosMueble(db, 'morado', staff, 'claude_prueba', 'prueba')).toMatch(/Solo Administración/);
    expect(await leerPlano(db)).toEqual(antes);
  });

  it('Admin separa: arriba compartida, izquierda con los ids y piezas de siempre, derecha nueva vacía; queda en auditoría', async () => {
    const db = como('claude-uid-admin');
    const antes = await leerPlano(db);
    expect(await separarLadosMueble(db, 'morado', admin, 'claude_prueba', 'Mueble Morado: se separó en dos lados')).toBeNull();
    const p = await leerPlano(db);
    const m = p.muebles.find(x => x.id === 'morado')!;
    expect(conLados(m)).toBe(true);
    expect(m.espacios.find(e => e.id === 'morado-arriba')!.lado).toBeUndefined();
    expect(m.espacios.filter(e => e.lado === 'izq').map(e => e.id)).toEqual(Array.from({ length: 9 }, (_, i) => `morado-e${i + 1}`));
    expect(m.espacios.filter(e => e.lado === 'der')).toHaveLength(9);
    expect(p.conteo).toEqual(antes.conteo);
    expect(p.conteo['morado-e2']).toBe(3);
    expect(await lugares(db)).toEqual({ 'morado-e2': 3 });
    expect(await stock(db)).toBe(8);
    const aud = (await getDocs(collection(db, 'auditoria'))).docs.map(d => d.data());
    expect(aud.some(a => a.accion === 'editar_plano' && String(a.descripcion ?? a.detalle ?? JSON.stringify(a)).includes('se separó'))).toBe(true);
    // Otra vez: no se repite.
    expect(await separarLadosMueble(db, 'morado', admin, 'claude_prueba', 'otra vez')).toMatch(/ya tiene/);
  });

  it('la revisión abierta sigue: se cuenta del lado derecho y Terminar ubica cada pieza en su lado', async () => {
    const db = como('claude-uid-staff');
    const m = (await leerPlano(db)).muebles.find(x => x.id === 'morado')!;
    const der1 = m.espacios.find(e => e.lado === 'der' && e.nombre === 'Derecha 1')!;
    expect((await registrarConteo(db, revId, ANILLO, der1.id, { fijar: 1 }, 'morado', staff)).error).toBeNull();
    expect(await terminarMueble(db, revId, m, staff, 'claude_prueba')).toBeNull();
    const rev = normalizarRevision(revId, (await getDoc(doc(db, 'brilloRevisionesInventario', revId))).data()!)!;
    expect(rev.muebles.morado?.estado).toBe('terminada');
    // Lo contado antes de separar sigue del lado izquierdo; lo nuevo, del derecho.
    expect(await lugares(db)).toEqual({ 'morado-e2': 2, [der1.id]: 1 });
    expect(await stock(db)).toBe(8);
  });
});
