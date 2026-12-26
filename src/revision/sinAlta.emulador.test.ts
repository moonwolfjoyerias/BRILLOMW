// Códigos sin alta contra el EMULADOR con las reglas del portal. Nunca contra la
// base real: proyecto "claude-prueba-reglas" y solo 127.0.0.1. Datos "claude_prueba".
//
//   FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 REGLAS_PORTAL=../-mw-joyeria-portal/firestore.rules npx vitest run src/revision/sinAlta.emulador.test.ts
import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { deleteApp, initializeApp } from 'firebase/app';
import { collection, connectFirestoreEmulator, doc, getDoc, getDocs, getFirestore, setDoc, type Firestore } from 'firebase/firestore';
import type { PerfilUsuario } from '../sesion/perfil';
import { normalizarProducto } from '../pagina/producto';
import { idConteoSinAlta } from '../pagina/codigoSinAlta';
import { COL_PLANO, COL_UBICACION, DOC_PLANO, idUbicacion, planoInicial } from '../ubicaciones/modelo';
import { COL_DE_MAS, normalizarDeMas } from '../ubicaciones/deMas';
import { registrarSinAltaVitrina, resolverSinAltaVitrina } from '../ubicaciones/acciones';
import { cerrarRevision, iniciarRevision, leerConteos, leerSinAltaRevision, registrarConteo, registrarSinAlta, resolverSinAltaRevision, terminarMueble } from './acciones';
import { armarReporte } from './reporte';
import { COL_REVISIONES, SUB_CONTEOS } from './modelo';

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
const PULSERA = 'claude_prueba_pulsera_sinalta';
const CRUDO = { nombre: 'Pulsera Demo', codigo: 'MWPUL100', codigosExtra: [], categoria: 'Pulseras', material: 'oro-laminado', precioEtiqueta: 380, mostrarEnCatalogo: true, claude_prueba: true,
  variantes: [{ id: 'chica', color: 'Dorado', talla: '18 cm', stock: 2, codigo: '' }, { id: 'grande', color: 'Dorado', talla: '21 cm', stock: 1, codigo: '' }] };
const producto = async (db: Firestore, id = PULSERA) => normalizarProducto(id, (await getDoc(doc(db, 'productos', id))).data()!);
const lugares = async (db: Firestore, p: string, v: string) => (await getDoc(doc(db, COL_UBICACION, idUbicacion(p, v)))).data()?.lugares ?? {};

describe.skipIf(!correr)('Códigos sin alta (emulador, reglas del portal)', () => {
  beforeAll(async () => {
    const r = await fetch(`http://${HOST}/emulator/v1/projects/${PROYECTO}:securityRules`, { method: 'PUT', body: JSON.stringify({ rules: { files: [{ name: 'firestore.rules', content: readFileSync(REGLAS!, 'utf8') }] } }) });
    expect(r.ok).toBe(true);
    await fetch(`http://${HOST}/emulator/v1/projects/${PROYECTO}/databases/(default)/documents`, { method: 'DELETE' });
    await sembrar('/users/claude-uid-admin', { rol: 'admin', usuario: 'admin.demo', nombre: 'Admin Demo', activa: true });
    await sembrar('/users/claude-uid-staff', { rol: 'staff', usuario: 'staff.demo', nombre: 'Staff Demo', activa: true });
    await sembrar(`/productos/${PULSERA}`, CRUDO);
    await setDoc(doc(como('claude-uid-admin'), COL_PLANO, DOC_PLANO), JSON.parse(JSON.stringify(planoInicial())));
    return async () => { await Promise.all(apps.map(a => deleteApp(a))); };
  });

  let rev = '';

  it('revisión: el código desconocido se guarda (id sinalta__…, tipo sin_alta), suma al escanearlo otra vez y no entra a los totales', async () => {
    const db = como('claude-uid-staff');
    const r = await iniciarRevision(db, planoInicial(), staff, 'claude_prueba');
    if ('error' in r) throw new Error(r.error);
    rev = r.id;
    expect((await registrarConteo(db, rev, { productoId: PULSERA, varianteId: 'chica', codigo: 'MWPUL100', nombre: 'Pulsera Demo', variante: '18 cm' }, 'v1-ch1', { sumar: 1 }, 'v1', staff)).error).toBeNull();
    expect(await registrarSinAlta(db, rev, 'mwzz900', 'v1-ch1', 'v1', staff)).toBeNull();
    expect(await registrarSinAlta(db, rev, 'MWZZ900', 'v1-ch1', 'v1', staff)).toBeNull();
    expect(await registrarSinAlta(db, rev, 'MWZZ900', 'v1-ch2', 'v1', staff)).toBeNull();
    expect(await registrarSinAlta(db, rev, 'XQ-777', 'v1-ch2', 'v1', staff)).toBeNull();
    expect(await registrarSinAlta(db, rev, 'ZZ0001', 'v2-ch1', 'v2', staff)).toBeNull();
    const crudo = (await getDoc(doc(db, COL_REVISIONES, rev, SUB_CONTEOS, idConteoSinAlta('MWZZ900')))).data()!;
    expect(idConteoSinAlta('MWZZ900')).toBe('sinalta__MWZZ900');
    expect([crudo.tipo, crudo.codigo, crudo.total, crudo.porEspacio, crudo.primeraVez.por]).toEqual(['sin_alta', 'MWZZ900', 3, { 'v1-ch1': 2, 'v1-ch2': 1 }, 'Staff Demo']);
    // Los conteos de producto no lo traen; el reporte no lo cuenta.
    const conteos = await leerConteos(db, rev);
    expect(conteos.map(c => c.productoId)).toEqual([PULSERA]);
    const rep = armarReporte([await producto(db)], conteos);
    expect(rep.resumen.piezasContadas).toBe(1);
    expect(rep.diferencias.every(d => d.productoId === PULSERA)).toBe(true);
    expect((await leerSinAltaRevision(db, rev)).map(s => s.codigo).sort()).toEqual(['MWZZ900', 'XQ-777', 'ZZ0001']);
    // Terminar el mueble no ubica nada de los códigos sin alta.
    expect(await terminarMueble(db, rev, planoInicial().muebles[0], staff, 'claude_prueba')).toBeNull();
  });

  it('Staff no resuelve; no se cierra con códigos pendientes; Admin liga (código de la variante) y las piezas pasan a contarse ahí', async () => {
    expect(await resolverSinAltaRevision(como('claude-uid-staff'), rev, 'MWZZ900', { tipo: 'ligar', productoId: PULSERA, varianteId: 'grande', donde: 'variante' }, staff, 'claude_prueba')).toMatch(/Solo Administración/);
    const db = como('claude-uid-admin');
    expect(await cerrarRevision(db, rev, 'cerrada', admin, 'claude_prueba')).toMatch(/códigos sin alta/);
    expect(await resolverSinAltaRevision(db, rev, 'MWZZ900', { tipo: 'ligar', productoId: PULSERA, varianteId: 'grande', donde: 'variante' }, admin, 'claude_prueba')).toBeNull();
    expect((await producto(db)).variantes.find(v => v.id === 'grande')!.codigo).toBe('MWZZ900');
    const c = (await leerConteos(db, rev)).find(x => x.varianteId === 'grande')!;
    expect([c.total, c.porEspacio, c.existenciaAlContar]).toEqual([3, { 'v1-ch1': 2, 'v1-ch2': 1 }, 1]);
    expect(await lugares(db, PULSERA, 'grande')).toEqual({ 'v1-ch1': 2, 'v1-ch2': 1 }); // Vitrina 1 ya estaba terminada
    expect(await resolverSinAltaRevision(db, rev, 'MWZZ900', { tipo: 'descartar', motivo: 'x' }, admin, 'claude_prueba')).toMatch(/ya se resolvió/);
    // Ligar en códigos extra.
    expect(await resolverSinAltaRevision(db, rev, 'XQ-777', { tipo: 'ligar', productoId: PULSERA, varianteId: 'chica', donde: 'extra' }, admin, 'claude_prueba')).toBeNull();
    expect((await producto(db)).codigosExtra).toEqual(['XQ-777']);
    expect((await leerConteos(db, rev)).find(x => x.varianteId === 'chica')!.porEspacio).toEqual({ 'v1-ch1': 1, 'v1-ch2': 1 });
  });

  it('Admin da de alta (producto nuevo con ese código) y las piezas pasan a contarse en él; luego se puede cerrar', async () => {
    const db = como('claude-uid-admin');
    const NUEVO = 'claude_prueba_dije_nuevo';
    await setDoc(doc(db, 'productos', NUEVO), { nombre: 'Dije Nuevo Demo', codigo: 'ZZ0001', codigosExtra: [], categoria: 'Dijes', material: 'oro-laminado', precioEtiqueta: 200, mostrarEnCatalogo: true, claude_prueba: true, variantes: [{ id: 'u', color: '', talla: '', stock: 1, codigo: '' }] });
    expect(await resolverSinAltaRevision(db, rev, 'ZZ0001', { tipo: 'alta', productoId: NUEVO }, admin, 'claude_prueba')).toBeNull();
    const c = (await leerConteos(db, rev)).find(x => x.productoId === NUEVO)!;
    expect([c.varianteId, c.total, c.porEspacio]).toEqual(['u', 1, { 'v2-ch1': 1 }]);
    expect(await lugares(db, NUEVO, 'u')).toEqual({}); // Vitrina 2 no estaba terminada: se ubica al terminarla
    const aud = (await getDocs(collection(db, 'auditoria'))).docs.map(d => d.data().accion);
    expect(aud).toEqual(expect.arrayContaining(['ligar_codigo_sin_alta', 'alta_codigo_sin_alta']));
    expect(await cerrarRevision(db, rev, 'cerrada', admin, 'claude_prueba')).toBeNull();
  });

  it('Vitrinas: el código desconocido suma en un renglón; Admin liga (piezas ubicadas) o descarta', async () => {
    const sdb = como('claude-uid-staff');
    for (let i = 0; i < 2; i++) expect(await registrarSinAltaVitrina(sdb, ' mwqq55 ', 'v3-ch1', staff, 'claude_prueba')).toBeNull();
    expect(await registrarSinAltaVitrina(sdb, 'MWQQ56', 'v3-ch1', staff, 'claude_prueba')).toBeNull();
    const leer = async (db: Firestore) => (await getDocs(collection(db, COL_DE_MAS))).docs.map(d => normalizarDeMas(d.id, d.data())).filter(d => d.tipo === 'sin_alta');
    const r55 = (await leer(sdb)).find(d => d.codigo === 'MWQQ55')!;
    expect([r55.cantidad, r55.lugar, r55.por, r55.estado]).toEqual([2, 'Vitrina 3 › Charola 1', 'Staff Demo', 'pendiente']);
    expect(await resolverSinAltaVitrina(sdb, r55.id, { tipo: 'descartar', motivo: 'x' }, staff, 'claude_prueba')).toMatch(/Solo Administración/);
    const db = como('claude-uid-admin');
    expect(await resolverSinAltaVitrina(db, r55.id, { tipo: 'ligar', productoId: PULSERA, varianteId: 'chica', donde: 'extra' }, admin, 'claude_prueba')).toBeNull();
    expect((await producto(db)).codigosExtra).toEqual(['XQ-777', 'MWQQ55']);
    expect((await lugares(db, PULSERA, 'chica'))['v3-ch1']).toBe(2);
    const r56 = (await leer(db)).find(d => d.codigo === 'MWQQ56')!;
    expect(await resolverSinAltaVitrina(db, r56.id, { tipo: 'descartar', motivo: 'Etiqueta de otra tienda' }, admin, 'claude_prueba')).toBeNull();
    const fin = await leer(db);
    expect(fin.map(d => [d.codigo, d.estado])).toEqual(expect.arrayContaining([['MWQQ55', 'sumada'], ['MWQQ56', 'descartada']]));
  });
});
