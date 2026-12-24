// Escanear en Vitrinas y agregar contra el EMULADOR de Firestore con las reglas
// del portal. Nunca contra la base real: proyecto "claude-prueba-reglas" y solo
// 127.0.0.1. Comprueba que guardar sigue igual (moverPiezas, sin tocar existencias).
//
//   FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 REGLAS_PORTAL=../-mw-joyeria-portal/firestore.rules npx vitest run src/ubicaciones/escanear.emulador.test.ts
import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { deleteApp, initializeApp } from 'firebase/app';
import { connectFirestoreEmulator, doc, getDoc, getFirestore, setDoc, type Firestore } from 'firebase/firestore';
import type { PerfilUsuario } from '../sesion/perfil';
import { normalizarProducto } from '../pagina/producto';
import { moverPiezas } from './acciones';
import { COL_PLANO, COL_UBICACION, DOC_PLANO, idUbicacion, planoInicial } from './modelo';
import { escanearParaAgregar, sumarUna } from './escanear';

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

const staff = { uid: 'claude-uid-staff', usuario: 'staff.demo', nombre: 'Staff Demo', rol: 'staff' } as PerfilUsuario;
const crudo = { nombre: 'Aretes Demo', categoria: 'Aretes', material: 'oro-laminado', precioEtiqueta: 650, descuento: 40, mostrarEnCatalogo: true, codigo: 'MWARE01',
  variantes: [{ id: 'blanca', color: 'Blanca', stock: 2, codigo: 'MWARE01-BL' }, { id: 'roja', color: 'Roja', stock: 3, codigo: 'MWARE01-RO' }], claude_prueba: true };

describe.skipIf(!correr)('escanear y agregar a una vitrina (emulador, reglas del portal)', () => {
  let espacio = '';
  beforeAll(async () => {
    const r = await fetch(`http://${HOST}/emulator/v1/projects/${PROYECTO}:securityRules`, { method: 'PUT', body: JSON.stringify({ rules: { files: [{ name: 'firestore.rules', content: readFileSync(REGLAS!, 'utf8') }] } }) });
    expect(r.ok).toBe(true);
    await fetch(`http://${HOST}/emulator/v1/projects/${PROYECTO}/databases/(default)/documents`, { method: 'DELETE' });
    await sembrar('/users/claude-uid-staff', { rol: 'staff', usuario: 'staff.demo', nombre: 'Staff Demo', activa: true });
    await sembrar('/productos/claude_prueba_aretes', crudo);
    const plano = planoInicial();
    espacio = plano.muebles.flatMap(m => m.espacios)[0].id;
    await setDoc(doc(como('claude-uid-staff'), COL_PLANO, DOC_PLANO), JSON.parse(JSON.stringify(plano)));
    return async () => { await Promise.all(apps.map(a => deleteApp(a))); };
  });

  it('escanea la variante dos veces (2 piezas) y se guarda igual que antes; existencias sin cambio', async () => {
    const productos = [normalizarProducto('claude_prueba_aretes', crudo)];
    const uno = escanearParaAgregar(productos, 'MWARE01-RO', null);
    expect(uno).toMatchObject({ tipo: 'elegida', varianteId: 'roja' });
    const dos = escanearParaAgregar(productos, 'MWARE01-RO', { productoId: 'claude_prueba_aretes', varianteId: 'roja' });
    expect(dos.tipo).toBe('sumar');
    const cantidad = Number(sumarUna('1'));
    const db = como('claude-uid-staff');
    const err = await moverPiezas(db, { productoId: 'claude_prueba_aretes', varianteId: 'roja', de: null, a: espacio, cantidad, nombre: 'Aretes Demo' }, staff, 'claude_prueba');
    expect(err).toBeNull();
    expect((await getDoc(doc(db, COL_UBICACION, idUbicacion('claude_prueba_aretes', 'roja')))).data()).toMatchObject({ lugares: { [espacio]: 2 } });
    const prod = (await getDoc(doc(db, 'productos', 'claude_prueba_aretes'))).data()!;
    expect(prod.variantes.find((v: { id: string }) => v.id === 'roja').stock).toBe(3);
  });
});
