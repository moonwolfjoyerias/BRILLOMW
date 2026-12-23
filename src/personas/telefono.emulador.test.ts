// Teléfono único contra el EMULADOR de Firestore, con las reglas del portal
// (firestore.rules de -mw-joyeria-portal). Nunca contra la base real:
// proyecto propio "claude-prueba-reglas" y solo 127.0.0.1.
//
//   FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 REGLAS_PORTAL=../-mw-joyeria-portal/firestore.rules npx vitest run src/personas/telefono.emulador.test.ts
//
// Sin esas dos variables se salta. Datos inventados "claude_prueba".
import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { deleteApp, initializeApp } from 'firebase/app';
import { connectFirestoreEmulator, doc, getDoc, getFirestore, type Firestore } from 'firebase/firestore';
import type { PerfilUsuario } from '../sesion/perfil';
import { guardarPersonas } from './acciones';
import { aplicarInfo, normalizarPersonaAdmin, type PersonaAdmin } from './modelo';
import { crearCuentaEL } from '../cuentas/acciones';
import { aprobarInscripcion } from '../solicitudes/acciones';
import { normalizarInscripcion } from '../solicitudes/modelo';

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

const admin: PerfilUsuario = { uid: 'claude-uid-admin', usuario: 'admin.demo', nombre: 'Admin Demo', rol: 'admin' } as PerfilUsuario;
const base = { tipo: 'emprendedora', categoria: 'normal', estado: 'activa', correo: '', liderId: null, fechaAlta: '2026-01-01T00:00:00.000Z', claude_prueba: true };
const ANA = { ...base, nombre: 'Ana', apellidos: 'Demo', usuario: 'MW9001', telefono: '444 000 0001' };
const LIA = { ...base, nombre: 'Líder', apellidos: 'Demo', usuario: 'MW9002', tipo: 'lider', telefono: '4440000002' };
const leerPersona = async (db: Firestore, id: string) => normalizarPersonaAdmin(id, (await getDoc(doc(db, 'personas', id))).data()!);
const cambiarTel = (id: string, p: PersonaAdmin, telefono: string) => ({
  personas: [{ id, aplicar: (c: Record<string, unknown>) => aplicarInfo(c, { nombre: p.nombre, apellidos: p.apellidos, telefono, correo: p.correo, usuario: p.usuario, categoria: p.categoria, estado: p.estado, liderId: p.liderId }) }],
  actividad: [{ accion: 'editar_persona', descripcion: 'claude_prueba' }]
});

describe.skipIf(!correr)('teléfono único en el emulador (reglas del portal)', () => {
  beforeAll(async () => {
    const r = await fetch(`http://${HOST}/emulator/v1/projects/${PROYECTO}:securityRules`, { method: 'PUT', body: JSON.stringify({ rules: { files: [{ name: 'firestore.rules', content: readFileSync(REGLAS!, 'utf8') }] } }) });
    expect(r.ok).toBe(true);
    await fetch(`http://${HOST}/emulator/v1/projects/${PROYECTO}/databases/(default)/documents`, { method: 'DELETE' });
    await sembrar('/users/claude-uid-admin', { rol: 'admin', usuario: 'admin.demo', nombre: 'Admin Demo', activa: true });
    await sembrar('/personas/claude-prueba-ana', ANA);
    await sembrar('/personas/claude-prueba-lia', LIA);
    return async () => { await Promise.all(apps.map(a => deleteApp(a))); };
  });

  it('editar persona: no deja poner el número de otra cuenta (otro formato) y dice con quién', async () => {
    const db = como('claude-uid-admin');
    const lia = await leerPersona(db, 'claude-prueba-lia');
    const err = await guardarPersonas(db, cambiarTel('claude-prueba-lia', lia, '+52 444 000 0001'), admin, 'claude_prueba');
    expect(err).toBe('Ese teléfono ya lo tiene otra cuenta: MW9001 · Ana Demo. Corrige el número o revisa esa cuenta.');
    expect((await leerPersona(db, 'claude-prueba-lia')).telefono).toBe('4440000002');
  });

  it('editar persona: su mismo número en otro formato sí, y se guarda en 10 dígitos', async () => {
    const db = como('claude-uid-admin');
    const ana = await leerPersona(db, 'claude-prueba-ana');
    expect(await guardarPersonas(db, cambiarTel('claude-prueba-ana', ana, '+52 1 444 000 0001'), admin, 'claude_prueba')).toBeNull();
    expect((await leerPersona(db, 'claude-prueba-ana')).telefono).toBe('4440000001');
    expect(await guardarPersonas(db, cambiarTel('claude-prueba-ana', ana, '(444) 000-0005'), admin, 'claude_prueba')).toBeNull();
    expect((await leerPersona(db, 'claude-prueba-ana')).telefono).toBe('4440000005');
  });

  it('crear cuenta e/l con un número repetido: no la crea (ni el acceso)', async () => {
    const db = como('claude-uid-admin');
    const personas = [await leerPersona(db, 'claude-prueba-ana'), await leerPersona(db, 'claude-prueba-lia')];
    const crearAcceso = vi.fn(async () => 'claude-uid-nueva');
    const r = await crearCuentaEL(db, crearAcceso, { nombre: 'Nueva', apellidos: 'Demo', telefono: '521 444 000 0002', correo: '', tipo: 'emprendedora', categoria: 'normal', viveEnSLP: true, liderId: null, password: '' }, personas, admin, 'claude_prueba');
    expect(r.ok).toBe(false);
    expect(!r.ok && r.error).toMatch(/MW9002 · Líder Demo/);
    expect(crearAcceso).not.toHaveBeenCalled();
  });

  it('aprobar solicitud con un número repetido: no se aprueba', async () => {
    const db = como('claude-uid-admin');
    const personas = [await leerPersona(db, 'claude-prueba-ana'), await leerPersona(db, 'claude-prueba-lia')];
    const s = normalizarInscripcion('claude-sol-1', { nombreCompleto: 'Nueva Demo', telefono: '+52 444 000 0002', correo: 'nueva@ejemplo.invalid', viveEnSLP: true, estado: 'pendiente', fechaSolicitud: '2026-12-20T00:00:00.000Z', solicitanteId: 'claude-prueba-lia' });
    const crearAcceso = vi.fn(async () => 'claude-uid-nueva');
    const r = await aprobarInscripcion(db, s, personas, [s], crearAcceso, admin, 'claude_prueba');
    expect(r.ok).toBe(false);
    expect(!r.ok && r.error).toMatch(/MW9002 · Líder Demo/);
    expect(crearAcceso).not.toHaveBeenCalled();
  });
});
