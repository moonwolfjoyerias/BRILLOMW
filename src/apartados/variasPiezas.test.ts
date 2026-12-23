// Nueva ventana con VARIAS piezas: lista (puro) y transacción contra el
// EMULADOR con las reglas del portal (se salta sin FIRESTORE_EMULATOR_HOST y
// REGLAS_PORTAL). Nunca la base real: proyecto "claude-prueba-reglas", datos
// inventados "claude_prueba".
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { deleteApp, initializeApp } from 'firebase/app';
import { collection, connectFirestoreEmulator, doc, getDoc, getDocs, getFirestore, query, where, type Firestore } from 'firebase/firestore';
import type { Producto, VarianteProducto } from '../pagina/producto';
import type { PerfilUsuario } from '../sesion/perfil';
import { piezasParaGuardar, puedeAgregar, totalLista, type RenglonPieza } from './listaPiezas';
import { abrirVentana, agregarPieza, type DatosPieza } from './modelo';
import { ejecutarAccion, COL_VENTANAS } from './acciones';

const monto = (t: string) => { const n = Number(t.replace(/[$,\s]/g, '')); return Number.isFinite(n) ? n : null; };
const v = (id: string, stock: number, talla = ''): VarianteProducto => ({ id, color: 'Dorado', talla, stock, fotoId: null });
const prod = (id: string, nombre: string, variantes: VarianteProducto[]): Producto =>
  ({ id, nombre, codigo: id.toUpperCase(), codigosExtra: [], variantes, galeria: [], precioEtiqueta: 650, colorOro: 'Dorado', material: 'oro-laminado' }) as unknown as Producto;
const anillo = prod('claude_prueba_anillo', 'Anillo Demo', [v('a7', 2, '7'), v('a8', 1, '8')]);
const arete = prod('claude_prueba_arete', 'Arete Demo', [v('u', 3)]);
const r = (productoId: string, varianteId: string, precio = '500'): RenglonPieza => ({ clave: `${productoId}${varianteId}${Math.random()}`, productoId, varianteId, precio });

describe('lista de piezas (puro)', () => {
  it('3 piezas de 2 modelos: total y datos de cada una', () => {
    const lista = [r(anillo.id, 'a7', '520'), r(anillo.id, 'a7', '520'), r(arete.id, 'u', '300')];
    const g = piezasParaGuardar(lista, [anillo, arete], monto);
    expect(g.ok && g.piezas.map(p => [p.producto, p.variante, p.total])).toEqual([['Anillo Demo', 'Dorado · 7', 520], ['Anillo Demo', 'Dorado · 7', 520], ['Arete Demo', 'Dorado', 300]]);
    expect(totalLista(lista, monto)).toBe(1340);
  });
  it('misma variante 2 veces con existencia 1: no deja', () => {
    const lista = [r(anillo.id, 'a8')];
    expect(puedeAgregar(lista, anillo, 'a8')).toMatch(/Solo hay 1/);
    expect(piezasParaGuardar([...lista, r(anillo.id, 'a8')], [anillo], monto)).toMatchObject({ ok: false, error: expect.stringMatching(/Solo hay 1/) });
  });
  it('sin piezas o precio inválido: no deja', () => {
    expect(piezasParaGuardar([], [anillo], monto).ok).toBe(false);
    expect(piezasParaGuardar([r(arete.id, 'u', '0')], [arete], monto).ok).toBe(false);
  });
  it('la ventana se abre con todas las piezas (y se pueden sumar varias a una abierta)', () => {
    const d = (p: Producto, vid: string, total: number): DatosPieza => ({ productoId: p.id, varianteId: vid, producto: p.nombre, variante: vid, colorOro: '', material: null, total });
    const a = abrirVentana({ usuarioId: 'ana', usuarioNombre: 'Ana Demo', telefono: '', categoria: 'normal' }, [d(anillo, 'a7', 520), d(arete, 'u', 300)], 0, 'V');
    expect(a.ok && a.ventana.apartados.map(p => p.producto)).toEqual(['Anillo Demo', 'Arete Demo']);
    if (!a.ok) return;
    const b = agregarPieza(a.ventana, [d(arete, 'u', 300), d(arete, 'u', 300)], 'V');
    expect(b.ok && b.ventana.apartados).toHaveLength(4);
  });
});

const HOST = process.env.FIRESTORE_EMULATOR_HOST;
const REGLAS = process.env.REGLAS_PORTAL;
const PROYECTO = 'claude-prueba-reglas';
const apps: ReturnType<typeof initializeApp>[] = [];
function como(uid: string): Firestore {
  const app = initializeApp({ projectId: PROYECTO, apiKey: 'claude-prueba' }, `claude-varias-${uid}-${apps.length}`);
  apps.push(app);
  const db = getFirestore(app);
  const [h, p] = HOST!.split(':');
  connectFirestoreEmulator(db, h, Number(p), { mockUserToken: { sub: uid, user_id: uid } as never });
  return db;
}
const valor = (x: unknown): unknown =>
  x === null ? { nullValue: null } : typeof x === 'boolean' ? { booleanValue: x } : typeof x === 'number' ? (Number.isInteger(x) ? { integerValue: String(x) } : { doubleValue: x })
    : typeof x === 'string' ? { stringValue: x } : Array.isArray(x) ? { arrayValue: { values: x.map(valor) } } : { mapValue: { fields: Object.fromEntries(Object.entries(x as object).map(([k, y]) => [k, valor(y)])) } };
const sembrar = async (ruta: string, datos: object) => {
  const res = await fetch(`http://${HOST}/v1/projects/${PROYECTO}/databases/(default)/documents/${ruta}`, { method: 'PATCH', headers: { Authorization: 'Bearer owner', 'Content-Type': 'application/json' }, body: JSON.stringify({ fields: Object.fromEntries(Object.entries(datos).map(([k, y]) => [k, valor(y)])) }) });
  if (!res.ok) throw new Error(await res.text());
};
const STAFF = { uid: 'claude-uid-staff', usuario: 'staff.demo', nombre: 'Staff Demo', rol: 'staff' } as PerfilUsuario;
const crudo = (p: Producto) => ({ nombre: p.nombre, codigo: p.codigo, precioEtiqueta: 650, claude_prueba: true, variantes: p.variantes.map(x => ({ ...x })) });
const stock = async (db: Firestore, id: string) => Object.fromEntries(((await getDoc(doc(db, 'productos', id))).data()!.variantes as VarianteProducto[]).map(x => [x.id, x.stock]));
const abrir = (db: Firestore, usuarioId: string, piezas: DatosPieza[]) => ejecutarAccion(db, {
  ventanaId: null,
  descontar: piezas.map(x => ({ productoId: x.productoId, varianteId: x.varianteId })),
  accion: (_a, creditoDe) => abrirVentana({ usuarioId, usuarioNombre: `${usuarioId} Demo`, telefono: '4440000000', categoria: 'normal' }, piezas, creditoDe(usuarioId), STAFF.nombre)
}, STAFF, 'claude_prueba');
const dp = (p: Producto, vid: string, total: number): DatosPieza => ({ productoId: p.id, varianteId: vid, producto: p.nombre, variante: vid, colorOro: '', material: null, total });

describe.skipIf(!(HOST && REGLAS))('ventana con varias piezas en el emulador (reglas del portal)', () => {
  beforeAll(async () => {
    const res = await fetch(`http://${HOST}/emulator/v1/projects/${PROYECTO}:securityRules`, { method: 'PUT', body: JSON.stringify({ rules: { files: [{ name: 'firestore.rules', content: readFileSync(REGLAS!, 'utf8') }] } }) });
    expect(res.ok).toBe(true);
    await fetch(`http://${HOST}/emulator/v1/projects/${PROYECTO}/databases/(default)/documents`, { method: 'DELETE' });
    await sembrar('users/claude-uid-staff', { rol: 'staff', usuario: 'staff.demo', nombre: 'Staff Demo', activa: true });
    await sembrar(`productos/${anillo.id}`, crudo(anillo));
    await sembrar(`productos/${arete.id}`, crudo(arete));
  });
  afterAll(async () => { await Promise.all(apps.map(a => deleteApp(a))); });

  it('1 pieza: igual que hoy (descuenta 1)', async () => {
    const db = como(STAFF.uid);
    const res = await abrir(db, 'claude_prueba_uno', [dp(arete, 'u', 300)]);
    expect(res.ok, !res.ok ? res.error : '').toBe(true);
    expect(await stock(db, arete.id)).toEqual({ u: 2 });
    if (res.ok) expect((await getDoc(doc(db, COL_VENTANAS, res.ventana.id))).data()!.apartados).toHaveLength(1);
  });

  it('3 piezas de 2 modelos: una ventana, descuenta las 3 en una transacción', async () => {
    const db = como(STAFF.uid);
    const res = await abrir(db, 'claude_prueba_tres', [dp(anillo, 'a7', 520), dp(anillo, 'a7', 520), dp(arete, 'u', 300)]);
    expect(res.ok, !res.ok ? res.error : '').toBe(true);
    expect(await stock(db, anillo.id)).toEqual({ a7: 0, a8: 1 });
    expect(await stock(db, arete.id)).toEqual({ u: 1 });
    if (!res.ok) return;
    const ventana = (await getDoc(doc(db, COL_VENTANAS, res.ventana.id))).data()!;
    expect(ventana.apartados.map((p: { producto: string; total: number }) => [p.producto, p.total])).toEqual([['Anillo Demo', 520], ['Anillo Demo', 520], ['Arete Demo', 300]]);
    const movs = await getDocs(query(collection(db, 'brilloMovimientosStock'), where('referencia', '==', res.ventana.id)));
    expect(movs.size).toBe(3);
  });

  it('misma variante 2 veces con existencia 1: no deja y no se guarda nada', async () => {
    const db = como(STAFF.uid);
    const res = await abrir(db, 'claude_prueba_dos', [dp(anillo, 'a8', 500), dp(anillo, 'a8', 500)]);
    expect(res.ok).toBe(false);
    expect(!res.ok && res.error).toMatch(/alcanza la existencia/);
    expect(await stock(db, anillo.id)).toEqual({ a7: 0, a8: 1 });
    const ventanas = await getDocs(query(collection(db, COL_VENTANAS), where('usuarioId', '==', 'claude_prueba_dos')));
    expect(ventanas.size).toBe(0);
  });
});
