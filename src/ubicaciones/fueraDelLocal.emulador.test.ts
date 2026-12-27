// Lugar fuera del local (Oficina) contra el EMULADOR con las reglas del portal.
// Nunca contra la base real: proyecto "claude-prueba-reglas" y solo 127.0.0.1.
// Datos inventados "claude_prueba". La existencia NO cambia: la oficina es
// parte de la misma existencia, solo otro lugar.
//
//   FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 REGLAS_PORTAL=../-mw-joyeria-portal/firestore.rules npx vitest run src/ubicaciones/fueraDelLocal.emulador.test.ts
import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { deleteApp, initializeApp } from 'firebase/app';
import { connectFirestoreEmulator, doc, getDoc, getFirestore, setDoc, type Firestore } from 'firebase/firestore';
import type { PerfilUsuario } from '../sesion/perfil';
import { borrarLugarFuera, guardarLugarFuera, moverPiezas, ubicacionesDeProducto, leerPlanoCompleto } from './acciones';
import { COL_PLANO, COL_UBICACION, DOC_PLANO, buscarEspacio, esFueraDelLocal, idUbicacion, planoInicial, type Plano } from './modelo';
import { iniciarRevision, leerConteos, registrarConteo, terminarMueble } from '../revision/acciones';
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
const PIEZA = { productoId: 'claude_prueba_anillo', varianteId: 'u', codigo: 'MWOFI01', nombre: 'Anillo Oficina Demo', variante: '' };
// Distribución + piezas por espacio (el conteo vive en brilloPlanoConteo/{mueble}).
const leerPlano = async (db: Firestore) => (await leerPlanoCompleto(db))!;
const stock = async (db: Firestore) => (await getDoc(doc(db, 'productos', PIEZA.productoId))).data()!.variantes[0].stock;
const lugares = async (db: Firestore) => (await getDoc(doc(db, COL_UBICACION, idUbicacion(PIEZA.productoId, PIEZA.varianteId)))).data()?.lugares ?? {};

describe.skipIf(!correr)('lugar fuera del local (emulador, reglas del portal)', () => {
  beforeAll(async () => {
    const r = await fetch(`http://${HOST}/emulator/v1/projects/${PROYECTO}:securityRules`, { method: 'PUT', body: JSON.stringify({ rules: { files: [{ name: 'firestore.rules', content: readFileSync(REGLAS!, 'utf8') }] } }) });
    expect(r.ok).toBe(true);
    await fetch(`http://${HOST}/emulator/v1/projects/${PROYECTO}/databases/(default)/documents`, { method: 'DELETE' });
    await sembrar('/users/claude-uid-admin', { rol: 'admin', usuario: 'admin.demo', nombre: 'Admin Demo', activa: true });
    await sembrar('/users/claude-uid-staff', { rol: 'staff', usuario: 'staff.demo', nombre: 'Staff Demo', activa: true });
    await sembrar(`/productos/${PIEZA.productoId}`, { nombre: PIEZA.nombre, codigo: PIEZA.codigo, categoria: 'Anillos', material: 'oro-laminado', precioEtiqueta: 650, mostrarEnCatalogo: true, variantes: [{ id: 'u', stock: 5 }], claude_prueba: true });
    await setDoc(doc(como('claude-uid-admin'), COL_PLANO, DOC_PLANO), JSON.parse(JSON.stringify(planoInicial())));
    return async () => { await Promise.all(apps.map(a => deleteApp(a))); };
  });

  let revId = '';
  let oficinaId = '';

  it('con una revisión ya abierta, Admin agrega la Oficina con 2 espacios (Staff no puede)', async () => {
    const db = como('claude-uid-admin');
    const rev = await iniciarRevision(db, await leerPlano(db), admin, 'claude_prueba');
    if ('error' in rev) throw new Error(rev.error);
    revId = rev.id;
    const datos = { nombre: 'Oficina', espacios: [{ nombre: 'Caja 1', tipo: 'caja' as const }, { nombre: 'Estante A', tipo: 'zona' as const }] };
    expect(await guardarLugarFuera(como('claude-uid-staff'), datos, staff, 'claude_prueba', await leerPlano(db))).toMatch(/Solo Administración/);
    expect(await guardarLugarFuera(db, datos, admin, 'claude_prueba', await leerPlano(db))).toBeNull();
    const plano = await leerPlano(db);
    const of = plano.muebles.find(m => m.nombre === 'Oficina')!;
    expect(of).toMatchObject({ lugar: 'extra', fueraDelLocal: true });
    expect(of.espacios.map(e => e.nombre)).toEqual(['Caja 1', 'Estante A']);
    expect(plano.muebles.filter(m => !esFueraDelLocal(m))).toHaveLength(11); // Vitrina 1–10 y Mueble Morado, igual
    oficinaId = of.id;
  });

  it('se cuenta en la revisión abierta (mueble nuevo en muebles.{id}) y "Terminar" la ubica', async () => {
    const db = como('claude-uid-admin');
    const plano = await leerPlano(db);
    const of = plano.muebles.find(m => m.id === oficinaId)!;
    const caja1 = of.espacios[0].id;
    // Staff cuenta 3 piezas en Caja 1 (el mueble no existía al abrir la revisión).
    for (let i = 0; i < 3; i++) {
      const r = await registrarConteo(como('claude-uid-staff'), revId, PIEZA, caja1, { sumar: 1 }, of.id, staff);
      expect(r.error).toBeNull();
    }
    const rev = normalizarRevision(revId, (await getDoc(doc(db, 'brilloRevisionesInventario', revId))).data()!);
    expect(rev!.muebles[of.id]?.estado).toBe('contando');
    expect((await leerConteos(db, revId)).find(c => c.productoId === PIEZA.productoId)?.porEspacio[caja1]).toBe(3);
    expect(await terminarMueble(como('claude-uid-staff'), revId, of, staff, 'claude_prueba')).toBeNull();
    const fin = normalizarRevision(revId, (await getDoc(doc(db, 'brilloRevisionesInventario', revId))).data()!);
    expect(fin!.muebles[of.id]?.estado).toBe('terminada');
    expect(await lugares(db)).toEqual({ [caja1]: 3 });
    expect((await leerPlano(db)).conteo[caja1]).toBe(3);
    expect(await stock(db)).toBe(5); // la existencia no cambia
  });

  it('"¿Dónde está?" la encuentra en Oficina › Caja 1', async () => {
    const db = como('claude-uid-staff');
    const plano = await leerPlano(db);
    const us = await ubicacionesDeProducto(db, PIEZA.productoId);
    const donde = us.flatMap(u => Object.entries(u.lugares).map(([e, n]) => { const x = buscarEspacio(plano, e)!; return `${x.mueble.nombre} › ${x.espacio.nombre}: ${n}`; }));
    expect(donde).toEqual(['Oficina › Caja 1: 3']);
  });

  it('se mueve de la oficina a una vitrina; un espacio con piezas no se quita', async () => {
    const db = como('claude-uid-staff');
    let plano: Plano = await leerPlano(db);
    const of = plano.muebles.find(m => m.id === oficinaId)!;
    const [caja1, estante] = of.espacios.map(e => e.id);
    const charola = plano.muebles.find(m => m.id === 'v1')!.espacios.find(e => e.tipo === 'charola')!.id;
    expect(await moverPiezas(db, { productoId: PIEZA.productoId, varianteId: 'u', de: caja1, a: charola, cantidad: 2, nombre: PIEZA.nombre }, staff, 'claude_prueba')).toBeNull();
    expect(await lugares(db)).toEqual({ [caja1]: 1, [charola]: 2 });
    plano = await leerPlano(db);
    expect([plano.conteo[caja1], plano.conteo[charola]]).toEqual([1, 2]);
    expect(await stock(db)).toBe(5);
    // Caja 1 todavía tiene 1 pieza: no se puede quitar; Estante A (vacío) sí.
    const adminDb = como('claude-uid-admin');
    expect(await guardarLugarFuera(adminDb, { id: oficinaId, nombre: 'Oficina', espacios: [{ id: estante, nombre: 'Estante A', tipo: 'zona' }] }, admin, 'claude_prueba', plano)).toMatch(/Caja 1: tiene piezas/);
    expect(await borrarLugarFuera(adminDb, oficinaId, admin, 'claude_prueba', plano)).toMatch(/tiene piezas/);
    expect(await guardarLugarFuera(adminDb, { id: oficinaId, nombre: 'Oficina', espacios: [{ id: caja1, nombre: 'Caja 1', tipo: 'caja' }] }, admin, 'claude_prueba', plano)).toBeNull();
    expect((await leerPlano(adminDb)).muebles.find(m => m.id === oficinaId)!.espacios.map(e => e.nombre)).toEqual(['Caja 1']);
  });
});
