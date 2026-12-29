// Respaldo de punta a punta contra el EMULADOR de Firestore, con las reglas
// del portal. Nunca contra la base real: proyecto propio
// "claude-prueba-reglas", solo 127.0.0.1 y datos inventados "claude_prueba".
//
//   FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 REGLAS_PORTAL=../-mw-joyeria-portal/firestore.rules npx vitest run src/respaldo/emulador.test.ts
//
// Sin esas dos variables se salta.
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { deleteApp, initializeApp } from 'firebase/app';
import { collection, connectFirestoreEmulator, getDocs, getFirestore, query, where, type Firestore } from 'firebase/firestore';
import type { PerfilUsuario } from '../sesion/perfil';
import { armarRespaldo, registrarRespaldo, TAMANO_PAGINA, type Avance } from './armar';
import { abrir, empaquetar, resumir } from './formato';
import { COLECCIONES_DATOS } from './colecciones';

const HOST = process.env.FIRESTORE_EMULATOR_HOST;
const REGLAS = process.env.REGLAS_PORTAL;
const PROYECTO = 'claude-prueba-reglas';
const correr = Boolean(HOST && REGLAS);
const CONTRASENA = 'claude-prueba-respaldo';
const N_PRODUCTOS = TAMANO_PAGINA * 2 + 41; // más de dos páginas

const apps: ReturnType<typeof initializeApp>[] = [];
function como(uid: string): Firestore {
  const app = initializeApp({ projectId: PROYECTO, apiKey: 'claude-prueba' }, `claude-respaldo-${uid}-${apps.length}`);
  apps.push(app);
  const db = getFirestore(app);
  const [h, p] = HOST!.split(':');
  connectFirestoreEmulator(db, h, Number(p), { mockUserToken: { sub: uid, user_id: uid } as never });
  return db;
}

const BASE = () => `http://${HOST}/v1/projects/${PROYECTO}/databases/(default)/documents`;
const valor = (v: unknown): unknown =>
  v === null ? { nullValue: null } : typeof v === 'boolean' ? { booleanValue: v } : typeof v === 'number' ? (Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v })
    : typeof v === 'string' ? { stringValue: v } : Array.isArray(v) ? { arrayValue: { values: v.map(valor) } } : { mapValue: { fields: Object.fromEntries(Object.entries(v as object).map(([k, x]) => [k, valor(x)])) } };
async function sembrar(docs: [string, object][]) {
  for (let i = 0; i < docs.length; i += 400) {
    const writes = docs.slice(i, i + 400).map(([ruta, datos]) => ({
      update: { name: `projects/${PROYECTO}/databases/(default)/documents/${ruta}`, fields: Object.fromEntries(Object.entries(datos).map(([k, v]) => [k, valor(v)])) }
    }));
    const r = await fetch(`${BASE()}:commit`, { method: 'POST', headers: { Authorization: 'Bearer owner', 'Content-Type': 'application/json' }, body: JSON.stringify({ writes }) });
    if (!r.ok) throw new Error(await r.text());
  }
}

const perfil = (rol: 'admin' | 'staff'): PerfilUsuario => ({ uid: `claude-uid-${rol}`, usuario: `${rol}.demo`, nombre: `${rol === 'admin' ? 'Admin' : 'Staff'} Demo`, rol }) as PerfilUsuario;
const opciones = (p: PerfilUsuario, incluirFotos: boolean, alAvanzar?: (a: Avance) => void) => ({ incluirFotos, perfil: p, versionBrillo: '0.1.0-prueba', proyecto: PROYECTO, alAvanzar });

describe.skipIf(!correr)('respaldo en el emulador (reglas del portal)', () => {
  beforeAll(async () => {
    const r = await fetch(`http://${HOST}/emulator/v1/projects/${PROYECTO}:securityRules`, { method: 'PUT', body: JSON.stringify({ rules: { files: [{ name: 'firestore.rules', content: readFileSync(REGLAS!, 'utf8') }] } }) });
    expect(r.ok).toBe(true);
    await fetch(`${BASE()}`, { method: 'DELETE' });
    await sembrar([
      ['users/claude-uid-admin', { rol: 'admin', usuario: 'admin.demo', nombre: 'Admin Demo', activa: true }],
      ['users/claude-uid-staff', { rol: 'staff', usuario: 'staff.demo', nombre: 'Staff Demo', activa: true }],
      ...Array.from({ length: N_PRODUCTOS }, (_, i): [string, object] => [`productos/claude_prueba_p${String(i).padStart(4, '0')}`, { nombre: `Pieza Demo ${i}`, precioEtiqueta: 500 + i, claude_prueba: true }]),
      ['personas/claude_prueba_ana', { nombre: 'Ana Demo', telefono: '4440000000', claude_prueba: true }],
      ['brilloVentas/claude_prueba_v1', { folio: 'V-DEMO-1', total: 650, claude_prueba: true }],
      ['brilloRevisionesInventario/claude_prueba_r1', { fecha: '2026-12-23', claude_prueba: true }],
      ['brilloRevisionesInventario/claude_prueba_r1/conteos/c1', { productoId: 'claude_prueba_p0000', cantidad: 3 }],
      ['brilloRevisionesInventario/claude_prueba_r1/conteos/c2', { productoId: 'claude_prueba_p0001', cantidad: 1 }],
      ['brilloCortesInventario/CORTE-claude_prueba', { estado: 'aplicado', claude_prueba: true }],
      ['brilloCortesInventario/CORTE-claude_prueba/partes/000', { filas: [{ productoId: 'claude_prueba_p0000', varianteId: 'u', antes: 2, nueva: 3, delta: 1 }] }],
      ['brilloArbol/arbol', { value: '[]' }],
      ['comisionesPagos/claude_prueba_cp1', { monto: 120 }],
      ['productosFotos/claude_prueba_p0000', { dataUrl: 'data:image/webp;base64,AAAA' }]
    ]);
  }, 60_000);
  afterAll(async () => { await Promise.all(apps.map(a => deleteApp(a))); });

  it('Admin arma el respaldo completo, por páginas y con avance; sin fotos no trae fotos', async () => {
    const avances: Avance[] = [];
    const r = await armarRespaldo(como('claude-uid-admin'), opciones(perfil('admin'), false, a => avances.push(a)));
    expect(r.meta.errores).toEqual({});
    expect(r.meta.conteos.productos).toBe(N_PRODUCTOS);
    expect(new Set(r.colecciones.productos.map(d => d.id)).size).toBe(N_PRODUCTOS); // sin repetidos entre páginas
    expect(r.meta.conteos.users).toBe(2);
    expect(r.meta.conteos.brilloArbol).toBe(1);
    expect(r.meta.conteos['brilloRevisionesInventario/*/conteos']).toBe(2);
    expect(r.meta.conteos['brilloCortesInventario/*/partes']).toBe(1);
    expect(r.colecciones['brilloRevisionesInventario/*/conteos'][0].id).toBe('claude_prueba_r1/c1');
    expect(r.colecciones.productosFotos).toBeUndefined();
    expect(Object.keys(r.colecciones)).toEqual(expect.arrayContaining(COLECCIONES_DATOS.map(c => c.nombre)));
    // Avance "Leyendo productos… 600 de 641"
    const prod = avances.filter(a => a.etiqueta === 'productos');
    expect(prod.map(a => a.leidos)).toEqual(expect.arrayContaining([TAMANO_PAGINA, TAMANO_PAGINA * 2, N_PRODUCTOS]));
    expect(prod.at(-1)!.deTotal).toBe(N_PRODUCTOS);
  }, 60_000);

  it('con la casilla de fotos, las trae; cifrado y revisado, el resumen cuadra', async () => {
    const r = await armarRespaldo(como('claude-uid-admin'), opciones(perfil('admin'), true));
    expect(r.meta.conteos.productosFotos).toBe(1);
    const archivo = await empaquetar(r, CONTRASENA);
    const s = resumir(await abrir(archivo, CONTRASENA));
    expect(s.cuadra).toBe(true);
    expect(s.incluyeFotos).toBe(true);
    expect(s.totalDocumentos).toBe(Object.values(r.meta.conteos).reduce((t, n) => t + n, 0));
    await expect(abrir(archivo, 'no-es-la-contrasena')).rejects.toThrow();
  }, 60_000);

  it('queda en auditoria quién bajó el respaldo, sin la contraseña', async () => {
    const admin = como('claude-uid-admin');
    const r = await armarRespaldo(admin, opciones(perfil('admin'), false));
    await registrarRespaldo(admin, perfil('admin'), 'claude_prueba', r);
    const s = await getDocs(query(collection(admin, 'auditoria'), where('accion', '==', 'descargar_respaldo')));
    expect(s.size).toBe(1);
    const reg = s.docs[0].data();
    expect(reg).toMatchObject({ modulo: 'respaldo', usuarioId: 'admin.demo', rol: 'admin' });
    expect(JSON.stringify(reg)).not.toContain(CONTRASENA);
  }, 60_000);

  it('una cuenta sin permiso no obtiene lo que no le toca (queda anotado como error)', async () => {
    const r = await armarRespaldo(como('claude-uid-staff'), opciones(perfil('staff'), false));
    expect(r.meta.errores.comisionesPagos).toMatch(/Sin permiso/);
    expect(r.colecciones.comisionesPagos).toBeUndefined();
  }, 60_000);
});
