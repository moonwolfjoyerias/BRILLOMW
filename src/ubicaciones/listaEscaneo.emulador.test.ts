// Lista de escaneo en "Agregar a {espacio}" contra el EMULADOR de Firestore con
// las reglas del portal. Nunca contra la base real: proyecto "claude-prueba-reglas"
// y solo 127.0.0.1. Guardar sigue siendo moverPiezas (y moverStock si es entrada).
//
//   FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 REGLAS_PORTAL=../-mw-joyeria-portal/firestore.rules npx vitest run src/ubicaciones/listaEscaneo.emulador.test.ts
import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { deleteApp, initializeApp } from 'firebase/app';
import { connectFirestoreEmulator, doc, getDoc, getFirestore, setDoc, type Firestore } from 'firebase/firestore';
import type { PerfilUsuario } from '../sesion/perfil';
import { normalizarProducto } from '../pagina/producto';
import { moverStock } from '../stock/acciones';
import { moverPiezas } from './acciones';
import { COL_PLANO, COL_UBICACION, DOC_PLANO, idUbicacion, planoInicial } from './modelo';
import { escanearParaAgregar } from './escanear';
import { agregarALista, cambiarCantidad, guardarLista, totalesLista, type RenglonLista } from './listaEscaneo';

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
const base = { categoria: 'Anillos', material: 'oro-laminado', precioEtiqueta: 650, descuento: 40, mostrarEnCatalogo: true, claude_prueba: true };
const crudos: Record<string, object> = {
  claude_prueba_cadena: { ...base, nombre: 'Cadena Demo', codigo: 'MWCAD01', variantes: [{ id: 'u', stock: 4 }] },
  claude_prueba_aretes: { ...base, nombre: 'Aretes Demo', codigo: 'MWARE01', variantes: [{ id: 'blanca', color: 'Blanca', stock: 2, codigo: 'MWARE01-BL' }, { id: 'roja', color: 'Roja', stock: 3, codigo: 'MWARE01-RO' }] },
  claude_prueba_dije: { ...base, nombre: 'Dije Demo', codigo: 'MWDIJ01', variantes: [{ id: 'u', stock: 1 }] }
};
const productos = Object.entries(crudos).map(([id, c]) => normalizarProducto(id, c as Record<string, unknown>));
function escanear(lista: RenglonLista[], codigo: string) {
  const r = escanearParaAgregar(productos, codigo, null);
  if (r.tipo === 'no_encontrado') throw new Error(codigo);
  return agregarALista(lista, { productoId: r.producto.id, varianteId: r.varianteId, nombre: r.producto.nombre }).lista;
}
const stock = async (db: Firestore, id: string, v: string) => (await getDoc(doc(db, 'productos', id))).data()!.variantes.find((x: { id: string }) => x.id === v).stock;
const aqui = async (db: Firestore, id: string, v: string, esp: string) => (await getDoc(doc(db, COL_UBICACION, idUbicacion(id, v)))).data()?.lugares?.[esp] ?? 0;

describe.skipIf(!correr)('lista de escaneo: guardar todo (emulador, reglas del portal)', () => {
  let espacio = '';
  beforeAll(async () => {
    const r = await fetch(`http://${HOST}/emulator/v1/projects/${PROYECTO}:securityRules`, { method: 'PUT', body: JSON.stringify({ rules: { files: [{ name: 'firestore.rules', content: readFileSync(REGLAS!, 'utf8') }] } }) });
    expect(r.ok).toBe(true);
    await fetch(`http://${HOST}/emulator/v1/projects/${PROYECTO}/databases/(default)/documents`, { method: 'DELETE' });
    await sembrar('/users/claude-uid-admin', { rol: 'admin', usuario: 'admin.demo', nombre: 'Admin Demo', activa: true });
    for (const [id, c] of Object.entries(crudos)) await sembrar(`/productos/${id}`, c);
    const plano = planoInicial();
    espacio = plano.muebles.flatMap(m => m.espacios)[0].id;
    await setDoc(doc(como('claude-uid-admin'), COL_PLANO, DOC_PLANO), JSON.parse(JSON.stringify(plano)));
    return async () => { await Promise.all(apps.map(a => deleteApp(a))); };
  });

  const guardarUno = (db: Firestore, entrada: boolean) => async (x: RenglonLista) => {
    const prod = productos.find(p => p.id === x.productoId)!;
    if (entrada && !x.entradaHecha) {
      const err = await moverStock(db, { productoId: prod.id, varianteId: x.varianteId, tipo: 'entrada', cambio: { sumar: x.cantidad }, nota: 'claude_prueba' }, admin, 'claude_prueba');
      if (err) return { error: err };
    }
    const err = await moverPiezas(db, { productoId: prod.id, varianteId: x.varianteId, de: null, a: espacio, cantidad: x.cantidad, nombre: prod.nombre }, admin, 'claude_prueba');
    return { error: err, entradaHecha: entrada };
  };

  it('3 productos, uno repetido; el que pide de más falla y se queda; los demás se guardan', async () => {
    const db = como('claude-uid-admin');
    let l: RenglonLista[] = [];
    for (const c of ['MWCAD01', 'MWARE01-RO', 'MWDIJ01', 'MWCAD01']) l = escanear(l, c);
    l = cambiarCantidad(l, l.find(r => r.productoId === 'claude_prueba_dije')!.clave, +1); // 2 dijes, solo hay 1
    expect(totalesLista(l)).toEqual({ piezas: 5, productos: 3 });
    const r = await guardarLista(l, guardarUno(db, false));
    expect(r.guardados.map(x => x.nombre).sort()).toEqual(['Aretes Demo', 'Cadena Demo']);
    expect(r.fallidos.map(f => f.renglon.nombre)).toEqual(['Dije Demo']);
    expect(r.fallidos[0].error).toBeTruthy();
    expect(r.restantes).toHaveLength(1);
    expect(await aqui(db, 'claude_prueba_cadena', 'u', espacio)).toBe(2);
    expect(await aqui(db, 'claude_prueba_aretes', 'roja', espacio)).toBe(1);
    expect(await aqui(db, 'claude_prueba_dije', 'u', espacio)).toBe(0);
    // Reintento con la cantidad corregida: ya se guarda (y lo guardado antes no se repite).
    const ok = await guardarLista(cambiarCantidad(r.restantes, r.restantes[0].clave, -1), guardarUno(db, false));
    expect(ok.fallidos).toEqual([]);
    expect(await aqui(db, 'claude_prueba_dije', 'u', espacio)).toBe(1);
    expect(await aqui(db, 'claude_prueba_cadena', 'u', espacio)).toBe(2);
  });

  it('piezas nuevas que llegaron: la entrada no se repite al reintentar un renglón que falló después', async () => {
    const db = como('claude-uid-admin');
    const antes = await stock(db, 'claude_prueba_aretes', 'blanca');
    const l = escanear(escanear([], 'MWARE01-BL'), 'MWARE01-BL'); // 2 blancas que llegaron
    // Primer intento: la entrada sí, pero ubicar "falla" (simulado) → queda marcada entradaHecha.
    const r = await guardarLista(l, async x => { const res = await guardarUno(db, true)({ ...x }); return res.error ? res : { error: 'Se cayó la conexión (simulado)', entradaHecha: true }; });
    expect(r.restantes[0].entradaHecha).toBe(true);
    expect(await stock(db, 'claude_prueba_aretes', 'blanca')).toBe(antes + 2 + 0); // entró una vez
    // Al reintentar no vuelve a sumar la entrada.
    const ok = await guardarLista(r.restantes, guardarUno(db, true));
    expect(ok.fallidos).toEqual([]);
    expect(await stock(db, 'claude_prueba_aretes', 'blanca')).toBe(antes + 2);
  });
});
