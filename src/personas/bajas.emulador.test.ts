// Cuentas dadas de baja contra el EMULADOR de Firestore, con las reglas del
// portal. Nunca contra la base real: proyecto propio "claude-prueba-reglas" y
// solo 127.0.0.1.
//
//   FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 REGLAS_PORTAL=../-mw-joyeria-portal/firestore.rules npx vitest run src/personas/bajas.emulador.test.ts
//
// Sin esas dos variables se salta. Datos inventados "claude_prueba".
import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { deleteApp, initializeApp } from 'firebase/app';
import { collection, connectFirestoreEmulator, doc, getDoc, getDocs, getFirestore, type Firestore } from 'firebase/firestore';
import type { PerfilUsuario } from '../sesion/perfil';
import { normalizarProducto } from '../pagina/producto';
import { calcularTotales, lineaDeProducto, type ClienteVenta } from '../venta/carrito';
import { registrarVenta } from '../venta/registrarVenta';
import { idCompraVenta } from '../compras/modelo';
import { guardarPersonas } from './acciones';
import { devolverAcceso, normalizarPersonaAdmin, personasVisibles, reactivarBaja } from './modelo';
import { buscarPersonas, normalizarPersona } from '../pagina/persona';

const HOST = process.env.FIRESTORE_EMULATOR_HOST;
const REGLAS = process.env.REGLAS_PORTAL;
const PROYECTO = 'claude-prueba-reglas';
const correr = Boolean(HOST && REGLAS);
const HOY = '2026-12-22';
const CAJA = 'caja1';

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

const admin: PerfilUsuario = { uid: 'claude-uid-admin', usuario: 'admin.demo', nombre: 'Admin Demo', rol: 'admin' } as PerfilUsuario;
const ANA: ClienteVenta = { tipo: 'emprendedora', personaId: 'claude-prueba-ana', nombre: 'Ana Demo', membresia: 'MW9001' };
const crudoProducto = { nombre: 'Cadena Prueba', material: 'oro-laminado', precioEtiqueta: 1000, descuento: 0, mostrarEnCatalogo: true, variantes: [{ id: 'v1', stock: 5 }], claude_prueba: true };
const carrito = [{ ...lineaDeProducto(normalizarProducto('claude-prueba-p1', crudoProducto), 'v1'), cantidad: 1 }];
const cambio = (aplicar: (c: Record<string, unknown>) => Record<string, unknown>) => ({ personas: [{ id: 'claude-prueba-ana', aplicar }], actividad: [{ accion: 'claude_prueba', descripcion: 'claude_prueba' }] });
const leerPersonas = async (db: Firestore) => (await getDocs(collection(db, 'personas'))).docs;

describe.skipIf(!correr)('dadas de baja en el emulador (reglas del portal)', () => {
  let folio = '';
  beforeAll(async () => {
    const r = await fetch(`http://${HOST}/emulator/v1/projects/${PROYECTO}:securityRules`, { method: 'PUT', body: JSON.stringify({ rules: { files: [{ name: 'firestore.rules', content: readFileSync(REGLAS!, 'utf8') }] } }) });
    expect(r.ok).toBe(true);
    await fetch(`http://${HOST}/emulator/v1/projects/${PROYECTO}/databases/(default)/documents`, { method: 'DELETE' });
    await sembrar('/users/claude-uid-admin', { rol: 'admin', usuario: 'admin.demo', nombre: 'Admin Demo', activa: true });
    await sembrar('/users/claude-uid-ana', { rol: 'emprendedora', usuario: 'MW9001', nombre: 'Ana Demo', personaId: 'claude-prueba-ana', activa: true });
    await sembrar('/personas/claude-prueba-ana', { nombre: 'Ana', apellidos: 'Demo', usuario: 'MW9001', telefono: '4440000001', tipo: 'emprendedora', categoria: 'normal', estado: 'activa', liderId: null, firebaseUid: 'claude-uid-ana', claude_prueba: true });
    await sembrar('/personas/claude-prueba-bea', { nombre: 'Bea', apellidos: 'Demo', usuario: 'MW9002', telefono: '4440000002', tipo: 'emprendedora', categoria: 'normal', estado: 'activa', liderId: null, claude_prueba: true });
    await sembrar('/productos/claude-prueba-p1', crudoProducto);
    await sembrar(`/brilloTurnosCaja/${HOY}_${CAJA}`, { fecha: HOY, caja: CAJA, estado: 'abierta', fondoInicial: 0, abiertaPor: { uid: 'claude-uid-admin', nombre: 'Admin Demo', rol: 'admin' }, abiertaEn: `${HOY}T15:00:00.000Z`, numVentas: 0, movimientos: [], cierre: null });
    // Un ticket viejo de Ana (antes de darla de baja).
    const total = calcularTotales(carrito, ANA).total;
    const v = await registrarVenta(como('claude-uid-admin'), { caja: CAJA, fechaDia: HOY, cliente: ANA, carrito, pagos: [{ metodo: 'efectivo', monto: total, referencia: null }], recibido: total, cambio: 0, perfil: admin, equipo: 'claude_prueba' });
    expect(v.ok).toBe(true);
    folio = v.ok ? v.venta.id : '';
    return async () => { await Promise.all(apps.map(a => deleteApp(a))); };
  });

  it('dada de baja: no sale en buscadores ni en la lista; con "Ver dadas de baja" sí; su ticket viejo conserva el nombre', async () => {
    const db = como('claude-uid-admin');
    const compraAntes = (await getDoc(doc(db, 'comprasBrillo', idCompraVenta(folio)))).data();
    expect(await guardarPersonas(db, cambio(c => ({ ...c, estado: 'baja' })), admin, 'claude_prueba')).toBeNull();

    const docs = await leerPersonas(db);
    const paraCaja = docs.map(d => normalizarPersona(d.id, d.data()));
    const paraAdmin = docs.map(d => normalizarPersonaAdmin(d.id, d.data()));
    expect(buscarPersonas(paraCaja, 'Demo').map(p => p.usuario)).toEqual(['MW9002']);
    expect(personasVisibles(paraAdmin, false, 'admin').map(p => p.usuario)).toEqual(['MW9002']);
    expect(personasVisibles(paraAdmin, true, 'admin').map(p => p.usuario).sort()).toEqual(['MW9001', 'MW9002']);

    // El ticket, la venta y su compra de Plan MW no cambian.
    const venta = (await getDoc(doc(db, 'brilloVentas', folio))).data()!;
    expect(venta.cliente.nombre).toBe('Ana Demo');
    expect(venta.cliente.personaId).toBe('claude-prueba-ana');
    expect((await getDoc(doc(db, 'comprasBrillo', idCompraVenta(folio)))).data()).toEqual(compraAntes);
    // Al darla de baja pierde el acceso.
    expect((await getDoc(doc(db, 'users', 'claude-uid-ana'))).data()!.activa).toBe(false);
  });

  it('Reactivar: vuelve a la lista, pero sin acceso a la página hasta "Devolver acceso"', async () => {
    const db = como('claude-uid-admin');
    expect(await guardarPersonas(db, cambio(reactivarBaja), admin, 'claude_prueba')).toBeNull();
    const ana = normalizarPersonaAdmin('claude-prueba-ana', (await getDoc(doc(db, 'personas', 'claude-prueba-ana'))).data()!);
    expect(ana.estado).toBe('activa');
    expect(buscarPersonas([normalizarPersona(ana.id, ana.crudo)], 'Ana')).toHaveLength(1);
    expect((await getDoc(doc(db, 'users', 'claude-uid-ana'))).data()!.activa).toBe(false);
    expect(await guardarPersonas(db, cambio(devolverAcceso), admin, 'claude_prueba')).toBeNull();
    expect((await getDoc(doc(db, 'users', 'claude-uid-ana'))).data()!.activa).toBe(true);
  });
});
