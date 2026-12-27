// Recuperar ubicaciones desde la bitácora contra el EMULADOR con las reglas del portal.
// Nunca contra la base real: proyecto "claude-prueba-reglas" y solo 127.0.0.1. Datos "claude_prueba".
//
//   FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 REGLAS_PORTAL=../-mw-joyeria-portal/firestore.rules npx vitest run src/ubicaciones/recuperar.emulador.test.ts
import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { initializeApp } from 'firebase/app';
import { collection, connectFirestoreEmulator, doc, getDoc, getDocs, getFirestore, setDoc, type Firestore } from 'firebase/firestore';
import type { PerfilUsuario } from '../sesion/perfil';
import { aplicarRecuperacion, leerBitacoraInventario, leerPlanoCompleto } from './acciones';
import { COL_PLANO, COL_UBICACION, DOC_PLANO, idUbicacion, planoInicial } from './modelo';
import { reconstruir, renglonesDe } from './recuperar';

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
const base = Date.parse('2026-12-20T10:00:00Z');
const productos = [
  { id: 'claude_prueba_luna', nombre: 'Anillo Luna claude_prueba', codigo: 'MWR1', variantes: [{ id: 'u', stock: 5 }] },
  { id: 'claude_prueba_sol_a', nombre: 'Arracadas Sol claude_prueba', codigo: 'MWR2', variantes: [{ id: 'u', stock: 3 }] },
  { id: 'claude_prueba_sol_b', nombre: 'Arracadas Sol claude_prueba', codigo: 'MWR3', variantes: [{ id: 'u', stock: 3 }] }
];
const lugares = async (db: Firestore, id: string) => (await getDoc(doc(db, COL_UBICACION, idUbicacion(id, 'u')))).data()?.lugares ?? {};

describe.skipIf(!correr)('Recuperar ubicaciones desde la bitácora (emulador)', () => {
  let db: Firestore;
  beforeAll(async () => {
    const r = await fetch(`http://${HOST}/emulator/v1/projects/${PROYECTO}:securityRules`, { method: 'PUT', body: JSON.stringify({ rules: { files: [{ name: 'firestore.rules', content: readFileSync(REGLAS!, 'utf8') }] } }) });
    expect(r.ok).toBe(true);
    await fetch(`http://${HOST}/emulator/v1/projects/${PROYECTO}/databases/(default)/documents`, { method: 'DELETE' });
    await sembrar('/users/claude-uid-admin', { rol: 'admin', usuario: 'admin.demo', nombre: 'Admin Demo', activa: true });
    await sembrar('/users/claude-uid-staff', { rol: 'staff', usuario: 'staff.demo', nombre: 'Staff Demo', activa: true });
    for (const p of productos) await sembrar(`/productos/${p.id}`, { nombre: p.nombre, codigo: p.codigo, categoria: 'Anillos', precioEtiqueta: 500, variantes: p.variantes, claude_prueba: true });
    await setDoc(doc(como('claude-uid-admin'), COL_PLANO, DOC_PLANO), JSON.parse(JSON.stringify(planoInicial())));
    // Registros de ejemplo (como los deja moverPiezas), con fecha de tipos mezclados.
    const r_ = (n: number, descripcion: string, extra: Record<string, unknown> = {}) =>
      sembrar(`/auditoria/AUD-${base + n * 60000}-${n}`, { modulo: 'inventario', accion: 'ubicar_piezas', descripcion, rol: 'staff', usuarioNombre: 'Staff Demo', ...extra });
    await r_(1, '4 × Anillo Luna claude_prueba: sin ubicar → Vitrina 4 › Charola 2 · desde BRILLO (Tablet)', { fecha: new Date(base + 60000).toISOString() });
    await r_(2, '1 × Anillo Luna claude_prueba: Vitrina 4 › Charola 2 → Vitrina 4 › Charola 3 · desde BRILLO (Tablet)');
    await r_(3, '2 × Arracadas Sol claude_prueba: sin ubicar → Vitrina 4 › Charola 3 · desde BRILLO (PC)');
    await r_(4, '1 × Anillo Luna claude_prueba: Vitrina 4 › Charola 3 → sin ubicar · desde BRILLO (PC)');
    await r_(5, '3 × Anillo Luna claude_prueba: sin ubicar → Vitrina 4 › Charola 77 · desde BRILLO (PC)');
    await r_(6, '5 × Anillo Luna claude_prueba: sin ubicar → Vitrina 1 › Charola 1 · desde BRILLO (PC)');
    await r_(7, 'revisión X: Vitrina 4 contado (0 piezas ubicadas)', { accion: 'ubicar_por_revision' });
    // Fuera del rango y de otro módulo: no cuentan.
    await sembrar(`/auditoria/AUD-${base - 86400000 * 30}-9`, { modulo: 'inventario', descripcion: '9 × Anillo Luna claude_prueba: sin ubicar → Vitrina 4 › Charola 1' });
    await sembrar(`/auditoria/AUD-${base + 120000}-8`, { modulo: 'catalogo', descripcion: '9 × Anillo Luna claude_prueba: sin ubicar → Vitrina 4 › Charola 1' });
    db = como('claude-uid-admin');
  });

  it('lee por rango de id (en partes), arma la vista previa y avisa lo dudoso', async () => {
    const regs = await leerBitacoraInventario(db, base, base + 3600000, 2);
    expect(regs.map(r => r.id).every(id => id.startsWith('AUD-'))).toBe(true);
    expect(regs).toHaveLength(7);
    const plano = (await leerPlanoCompleto(db))!;
    const v4 = plano.muebles.find(m => m.nombre === 'Vitrina 4')!;
    const r = reconstruir(regs, plano, v4);
    const rs = renglonesDe(r, productos);
    const ch = (n: number) => v4.espacios.find(e => e.nombre === `Charola ${n}`)!.id;
    expect(rs.map(x => [x.espacioId, x.nombre, x.cantidad, x.productoId])).toEqual([
      [ch(2), 'Anillo Luna claude_prueba', 3, 'claude_prueba_luna'],
      [ch(3), 'Arracadas Sol claude_prueba', 2, ''],
      ['', 'Anillo Luna claude_prueba', 3, 'claude_prueba_luna'] // Charola 77 ya no existe: Admin elige espacio
    ]);
    expect(rs[2].rutaVieja).toBe('Vitrina 4 › Charola 77');
    expect(rs[1].candidatos).toEqual(['claude_prueba_sol_a', 'claude_prueba_sol_b']);
    expect(r.espaciosQueNoExisten).toMatchObject([{ ruta: 'Vitrina 4 › Charola 77', piezas: 3 }]);
    expect(r.avisos).toHaveLength(1);
  });

  it('aplicar: Staff no; Admin coloca desde "sin ubicar", no cambia existencias y queda en auditoría', async () => {
    const plano = (await leerPlanoCompleto(db))!;
    const v4 = plano.muebles.find(m => m.nombre === 'Vitrina 4')!;
    const ch = (n: number) => v4.espacios.find(e => e.nombre === `Charola ${n}`)!.id;
    const renglones = [
      { espacioId: ch(2), productoId: 'claude_prueba_luna', varianteId: 'u', cantidad: 3, nombre: 'Anillo Luna claude_prueba' },
      { espacioId: ch(3), productoId: 'claude_prueba_sol_b', varianteId: 'u', cantidad: 2, nombre: 'Arracadas Sol claude_prueba' }
    ];
    expect((await aplicarRecuperacion(como('claude-uid-staff'), v4, renglones, staff, 'claude_prueba', 'x')).errores).toEqual(['Solo Administración recupera ubicaciones.']);
    const r = await aplicarRecuperacion(db, v4, renglones, admin, 'claude_prueba', '20-dic a 21-dic');
    expect(r).toEqual({ hechos: 5, errores: [] });
    expect(await lugares(db, 'claude_prueba_luna')).toEqual({ [ch(2)]: 3 });
    expect(await lugares(db, 'claude_prueba_sol_b')).toEqual({ [ch(3)]: 2 });
    for (const p of productos) expect((await getDoc(doc(db, 'productos', p.id))).data()!.variantes[0].stock).toBe(p.variantes[0].stock);
    const aud = (await getDocs(collection(db, 'auditoria'))).docs.map(d => d.data());
    expect(aud.some(a => a.accion === 'recuperar_ubicaciones' && String(a.descripcion).includes('Recuperación de ubicaciones de Vitrina 4'))).toBe(true);
    const plano2 = (await leerPlanoCompleto(db))!;
    expect([plano2.conteo[ch(2)], plano2.conteo[ch(3)]]).toEqual([3, 2]);
  });
});
