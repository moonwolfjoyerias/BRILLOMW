// Cuenta compartida de Staff: quién queda registrado, quién puede
// identificarse, que la identificación no se reutiliza y que Admin y
// Encargado siguen igual. La puerta (datos/firestore.ts) se prueba con un
// Firestore de mentira: nada sale a Firebase.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';

const escritas: { ruta: string; datos: unknown }[] = [];
vi.mock('../piloto', () => ({ PILOTO: false }));
vi.mock('firebase/firestore', async importOriginal => {
  const original = await importOriginal<Record<string, unknown>>();
  const ref = (path: string) => ({ path });
  const guardar = (r: { path: string }, d: unknown) => { escritas.push({ ruta: r.path, datos: d }); return Promise.resolve(); };
  return {
    ...original,
    doc: (_db: unknown, c: string, id: string) => ref(`${c}/${id}`),
    setDoc: guardar,
    updateDoc: guardar,
    deleteDoc: (r: { path: string }) => { escritas.push({ ruta: r.path, datos: null }); return Promise.resolve(); },
    addDoc: (c: { path: string }, d: unknown) => guardar({ path: `${c.path}/nuevo` }, d),
    writeBatch: () => {
      const ops: (() => void)[] = [];
      const b = { set: (r: { path: string }, d: unknown) => { ops.push(() => escritas.push({ ruta: r.path, datos: d })); return b; }, update: (r: { path: string }, d: unknown) => { ops.push(() => escritas.push({ ruta: r.path, datos: d })); return b; }, delete: (r: { path: string }) => { ops.push(() => escritas.push({ ruta: r.path, datos: null })); return b; }, commit: async () => ops.forEach(f => f()) };
      return b;
    },
    runTransaction: async (_db: unknown, fn: (tx: unknown) => Promise<unknown>) => {
      // Como Firestore: lo escrito solo se guarda si la transacción termina bien.
      const ops: (() => void)[] = [];
      const tx = {
        get: async () => ({ exists: () => false }),
        set: (r: { path: string }, d: unknown) => { ops.push(() => escritas.push({ ruta: r.path, datos: d })); return tx; },
        update: (r: { path: string }, d: unknown) => { ops.push(() => escritas.push({ ruta: r.path, datos: d })); return tx; },
        delete: (r: { path: string }) => { ops.push(() => escritas.push({ ruta: r.path, datos: null })); return tx; }
      };
      const res = await fn(tx);
      ops.forEach(f => f());
      return res;
    },
    onSnapshot: () => () => undefined, getDoc: async () => ({}), getDocs: async () => ({ docs: [] }),
    deleteField: () => 'BORRAR', serverTimestamp: () => 'HORA'
  };
});

const F = await import('../datos/firestore');
const I = await import('../datos/identidad');
const { actorDe, conActor, esCuentaCompartida } = await import('./actor');
const { actorDeStaff, NO_ES_STAFF, mensajeVerificar } = await import('./verificarStaff');
const { nuevoRegistroActividad } = await import('../pagina/actividad');
const { nuevoMovimiento } = await import('../stock/modelo');
const { saludoInicio } = await import('../vistas/Inicio');
const { PantallaPersonal, QuienHace, empiezaAccion } = await import('../vistas/QuienHace');
const { correrEnvio } = await import('../vistas/Modal');
import type { PerfilUsuario } from './perfil';
import type { Actor } from './actor';

const db = {} as never;
const STAFF: PerfilUsuario = { uid: 'uid-tienda', usuario: 'tienda', nombre: 'Aria', rol: 'staff', cuentaId: 'int-tienda', permisosBrillo: { acciones: { moverStock: true } } };
const ADMIN: PerfilUsuario = { uid: 'uid-admin', usuario: 'claudia', nombre: 'María Camila Calles', rol: 'admin' };
const ENCARGADO: PerfilUsuario = { uid: 'uid-enc', usuario: 'emma', nombre: 'Emmanuel Isidro', rol: 'encargado' };
const LUPE = { uid: 'uid-lupe', usuario: 'lupe', nombre: 'Guadalupe Ríos', empleadoNominaId: 'emp-7' };
const BETO = { uid: 'uid-beto', usuario: 'beto', nombre: 'Alberto Díaz' };

/** Registra la cuenta compartida como lo hace QuienHace, con un modal de mentira. */
function compartida(respuestas: (Actor | null)[]) {
  const pedir = vi.fn(async () => respuestas.shift() ?? null);
  I.fijarSesionCompartida({ uid: STAFF.uid, usuario: STAFF.usuario, nombre: STAFF.nombre });
  I.fijarPedirIdentidad(pedir);
  return pedir;
}

beforeEach(() => { escritas.length = 0; I.reiniciarIdentidad(); });
afterEach(() => I.reiniciarIdentidad());

describe('quién queda registrado (cuenta compartida)', () => {
  it('el actor reemplaza al perfil de la sesión en la bitácora, el stock y ultimaAccion', async () => {
    compartida([LUPE]);
    const ahora = new Date('2026-12-09T18:00:00Z');
    const reg = nuevoRegistroActividad(STAFF, 'stock', 'entrada', 'Entrada de 3 piezas', 'PC', ahora);
    const mov = nuevoMovimiento({ productoId: 'p1', varianteId: 'v1', producto: 'Anillo', variante: '', codigo: 'A1', tipo: 'entrada', cantidad: 3, antes: 1, despues: 4, por: STAFF.nombre, fecha: ahora.toISOString() });
    const producto = { nombre: 'Anillo Aria de Plata', precioEtiqueta: 259, variantes: [{ id: 'v1', stock: 4 }], ultimaAccion: { tipo: 'Editado', empleado: STAFF.nombre, fecha: ahora.toISOString() } };
    await I.enAccion(async () => {
      const b = F.writeBatch(db);
      b.set(F.doc(db, 'productos', 'p1'), producto);
      b.set(F.doc(db, 'brilloMovimientosStock', 'm1'), mov);
      b.set(F.doc(db, 'auditoria', reg.id), reg);
      await b.commit();
    });
    const de = (r: string) => escritas.find(e => e.ruta.startsWith(r))!.datos as Record<string, any>;
    expect(de('productos/').ultimaAccion.empleado).toBe('Guadalupe Ríos');
    expect(de('productos/').nombre).toBe('Anillo Aria de Plata'); // el nombre de la sesión dentro de otro texto no se toca
    expect(de('productos/').precioEtiqueta).toBe(259); // los números no cambian
    expect(de('brilloMovimientosStock/')).toMatchObject({ por: 'Guadalupe Ríos', cantidad: 3, antes: 1, despues: 4 });
    expect(de('auditoria/')).toMatchObject({ usuarioId: 'lupe', usuarioNombre: 'Guadalupe Ríos', rol: 'staff', cuentaCompartida: 'tienda' });
    expect(de('auditoria/').descripcion).toBe('Entrada de 3 piezas · desde la cuenta compartida tienda');
  });

  it('el nombre de la sesión solo se cambia cuando es el valor completo', () => {
    const s = { uid: 'u', usuario: 'tienda', nombre: 'Aria' };
    expect(conActor({ por: 'Aria', t: 'Pulsera Aria', u: 'Ariadna', n: 5 }, s, LUPE)).toEqual({ por: 'Guadalupe Ríos', t: 'Pulsera Aria', u: 'Ariadna', n: 5 });
  });

  it('solo cambia campos de "quién lo hizo": nunca un estado, un producto o una clienta que se llamen igual', () => {
    const s = { uid: 'uid-tienda', usuario: 'tienda', nombre: 'Aria', cuentaId: 'int-tienda' };
    const datos = {
      nombre: 'Aria', origen: 'tienda', canal: 'tienda', cliente: { nombre: 'Aria' }, precio: 300,
      por: 'Aria', usuarioId: 'tienda', firmaEmpleado: { usuarioId: 'int-tienda', usuarioNombre: 'Aria' }, abiertaPor: { uid: 'uid-tienda', nombre: 'Aria' },
      confirmo: { nombre: 'Aria', rol: 'staff' }, clienta: { nombre: 'Aria', rol: 'clienta' }
    };
    expect(conActor(datos, s, { ...LUPE, cuentaId: 'int-lupe' })).toEqual({
      nombre: 'Aria', origen: 'tienda', canal: 'tienda', cliente: { nombre: 'Aria' }, precio: 300,
      por: 'Guadalupe Ríos', usuarioId: 'lupe', firmaEmpleado: { usuarioId: 'int-lupe', usuarioNombre: 'Guadalupe Ríos' }, abiertaPor: { uid: 'uid-lupe', nombre: 'Guadalupe Ríos' },
      confirmo: { nombre: 'Guadalupe Ríos', rol: 'staff' }, clienta: { nombre: 'Aria', rol: 'clienta' }
    });
  });

  it('actorDe: nombre y uid de la persona; rol y permisos de la cuenta en sesión', () => {
    const p = actorDe(STAFF, { ...LUPE, cuentaId: 'int-lupe' });
    expect(p).toMatchObject({ uid: 'uid-lupe', usuario: 'lupe', nombre: 'Guadalupe Ríos', rol: 'staff', cuentaId: 'int-lupe', empleadoNominaId: 'emp-7', cuentaCompartida: 'tienda', permisosBrillo: STAFF.permisosBrillo });
    expect(actorDe(STAFF, LUPE).cuentaId).toBeUndefined(); // la cuentaId de la sesión no es de ella
    expect(actorDe(ADMIN, LUPE)).toBe(ADMIN);
    expect(actorDe(ENCARGADO, LUPE)).toBe(ENCARGADO);
  });
});

describe('¿quién hace esto?', () => {
  it('solo acepta cuentas de Staff activas', () => {
    expect(actorDeStaff('u1', { rol: 'staff', usuario: 'lupe', nombre: 'Lupe' })).toMatchObject({ ok: true, actor: { uid: 'u1', nombre: 'Lupe' } });
    for (const d of [{ rol: 'admin' }, { rol: 'encargado' }, { rol: 'emprendedora' }, { rol: 'lider' }, { rol: 'staff', activa: false }, undefined]) {
      expect(actorDeStaff('u1', d as never)).toEqual({ ok: false, error: NO_ES_STAFF });
    }
    expect(NO_ES_STAFF).toBe('Esta cuenta no es de Staff.');
    expect(mensajeVerificar({ code: 'auth/too-many-requests' })).toMatch(/Demasiados intentos/);
    expect(mensajeVerificar({ code: 'auth/invalid-credential' })).toBe('Usuario o contraseña incorrectos.');
    expect(mensajeVerificar({ code: 'auth/network-request-failed' })).toMatch(/Sin conexión/);
  });

  it('se pregunta una vez por acción y no se reutiliza en la siguiente', async () => {
    const pedir = compartida([LUPE, BETO]);
    await I.enAccion(async () => {
      await F.setDoc(F.doc(db, 'eventos', 'e1'), { por: 'Aria' });
      await F.updateDoc(F.doc(db, 'eventos', 'e1'), { editadoPor: 'Aria' } as never);
    });
    await I.enAccion(async () => { await F.setDoc(F.doc(db, 'eventos', 'e2'), { por: 'Aria' }); });
    expect(pedir).toHaveBeenCalledTimes(2);
    expect(escritas.map(e => (e.datos as Record<string, string>).por ?? (e.datos as Record<string, string>).editadoPor)).toEqual(['Guadalupe Ríos', 'Guadalupe Ríos', 'Alberto Díaz']);
  });

  it('fuera de useEnvio: las escrituras del mismo clic van juntas; el siguiente clic vuelve a preguntar', async () => {
    const pedir = compartida([LUPE, BETO]);
    I.nuevoGesto();
    await F.setDoc(F.doc(db, 'productos', 'p1'), { ultimaAccion: { empleado: 'Aria' } });
    await F.addDoc({ path: 'brilloMovimientosStock' } as never, { por: 'Aria' });
    I.nuevoGesto();
    await F.setDoc(F.doc(db, 'productos', 'p2'), { ultimaAccion: { empleado: 'Aria' } });
    expect(pedir).toHaveBeenCalledTimes(2);
    expect(escritas.map(e => JSON.stringify(e.datos))).toEqual([
      JSON.stringify({ ultimaAccion: { empleado: 'Guadalupe Ríos' } }),
      JSON.stringify({ por: 'Guadalupe Ríos' }),
      JSON.stringify({ ultimaAccion: { empleado: 'Alberto Díaz' } })
    ]);
  });

  it('una escritura fuera de una acción también pregunta (red de seguridad), y si se cancela no se guarda', async () => {
    const pedir = compartida([null]);
    await expect(F.setDoc(F.doc(db, 'listaDeseos', 'd1'), { por: 'Aria' })).rejects.toBeInstanceOf(I.SinIdentificar);
    expect(pedir).toHaveBeenCalledTimes(1);
    expect(escritas).toEqual([]);
  });

  it('varias escrituras al mismo tiempo: una sola pregunta', async () => {
    const pedir = compartida([LUPE, BETO]);
    I.nuevoGesto();
    await Promise.all([F.setDoc(F.doc(db, 'a', '1'), { por: 'Aria' }), F.setDoc(F.doc(db, 'a', '2'), { por: 'Aria' }), F.setDoc(F.doc(db, 'a', '3'), { por: 'Aria' })]);
    expect(pedir).toHaveBeenCalledTimes(1);
    expect(escritas.map(e => (e.datos as { por: string }).por)).toEqual(['Guadalupe Ríos', 'Guadalupe Ríos', 'Guadalupe Ríos']);
  });

  it('un lote vacío no pregunta', async () => {
    const pedir = compartida([LUPE]);
    await F.writeBatch(db).commit();
    expect(pedir).not.toHaveBeenCalled();
  });

  it('lo automático (avisos leídos, puntos, resúmenes, vencimientos) no pregunta', async () => {
    const pedir = compartida([]);
    await F.sistema.updateDoc(F.doc(db, 'notificaciones', 'n1'), { leida: true } as never);
    await F.sistema.runTransaction(db, async tx => { tx.set(F.doc(db, 'pedidos', 'p1'), { estado: 'vencido' }); });
    expect(pedir).not.toHaveBeenCalled();
    expect(escritas).toHaveLength(2);
  });

  it('lo automático corriendo al mismo tiempo no deja pasar sin identificarse lo que guarda una persona', async () => {
    const pedir = compartida([LUPE]);
    let soltar!: () => void;
    const automatico = F.sistema.runTransaction(db, async tx => { await new Promise<void>(r => (soltar = r)); tx.set(F.doc(db, 'resumen', 'r1'), { n: 1 }); });
    await I.enAccion(() => F.setDoc(F.doc(db, 'productos', 'p1'), { ultimaAccion: { empleado: 'Aria' } }));
    soltar();
    await automatico;
    expect(pedir).toHaveBeenCalledTimes(1);
    expect(escritas).toContainEqual({ ruta: 'productos/p1', datos: { ultimaAccion: { empleado: 'Guadalupe Ríos' } } });
  });

  it('una transacción que solo lee no pregunta; si escribe, pregunta una vez', async () => {
    const pedir = compartida([LUPE]);
    const leido = await I.enAccion(() => F.runTransaction(db, async tx => (await tx.get(F.doc(db, 'productos', 'p1'))).exists()));
    expect(leido).toBe(false);
    expect(pedir).not.toHaveBeenCalled();
    await I.enAccion(() => F.runTransaction(db, async tx => { tx.set(F.doc(db, 'eventos', 'e1'), { por: 'Aria' }); }));
    expect(pedir).toHaveBeenCalledTimes(1);
    expect(escritas).toEqual([{ ruta: 'eventos/e1', datos: { por: 'Guadalupe Ríos' } }]);
  });

  it('si en la transacción se cancela "¿Quién hace esto?", no se guarda nada', async () => {
    compartida([null]);
    await expect(I.enAccion(() => F.runTransaction(db, async tx => { tx.set(F.doc(db, 'eventos', 'e1'), { por: 'Aria' }); }))).rejects.toBeInstanceOf(I.SinIdentificar);
    expect(escritas).toEqual([]);
  });

  it('lo que solo se borra queda en la bitácora a nombre de la persona', async () => {
    compartida([LUPE, BETO, LUPE]);
    await I.enAccion(() => F.deleteDoc(F.doc(db, 'fotos', 'f1')));
    await I.enAccion(() => F.runTransaction(db, async tx => { tx.delete(F.doc(db, 'eventos', 'e1')); }));
    await I.enAccion(async () => { const b = F.writeBatch(db); b.delete(F.doc(db, 'conceptos', 'c1')); await b.commit(); });
    const bitacora = escritas.filter(e => e.ruta.startsWith('auditoria/')).map(e => e.datos as Record<string, string>);
    expect(bitacora.map(b => [b.usuarioNombre, b.rol, b.accion])).toEqual([
      ['Guadalupe Ríos', 'staff', 'eliminar'], ['Alberto Díaz', 'staff', 'eliminar'], ['Guadalupe Ríos', 'staff', 'eliminar']
    ]);
    expect(bitacora[0].descripcion).toContain('fotos/f1 · desde la cuenta compartida tienda');
  });

  it('si además de borrar se guarda algo (su propio registro), no se agrega otro', async () => {
    compartida([LUPE]);
    await I.enAccion(() => F.runTransaction(db, async tx => { tx.delete(F.doc(db, 'eventos', 'e1')); tx.set(F.doc(db, 'auditoria', 'a1'), { usuarioNombre: 'Aria', rol: 'staff' }); }));
    expect(escritas.filter(e => e.ruta.startsWith('auditoria/'))).toHaveLength(1);
  });

  it('identificarse con la MISMA cuenta de la sesión sí funciona y la acción queda a su nombre', async () => {
    // Alberto abre BRILLO con su propia cuenta de Staff en su celular y se identifica con esa misma cuenta.
    const ALBERTO: PerfilUsuario = { uid: 'uid-alberto', usuario: 'Alberto', nombre: 'JESUS ALBERTO BLANCO OVIEDO', rol: 'staff', cuentaId: 'int-alberto' };
    const mismo = { uid: ALBERTO.uid, usuario: ALBERTO.usuario, nombre: ALBERTO.nombre, cuentaId: 'int-alberto' };
    const pedir = vi.fn(async () => mismo);
    I.fijarSesionCompartida({ uid: ALBERTO.uid, usuario: ALBERTO.usuario, nombre: ALBERTO.nombre, cuentaId: 'int-alberto' });
    I.fijarPedirIdentidad(pedir);
    const reg = nuevoRegistroActividad(ALBERTO, 'catalogo', 'editar', 'Editó Anillo Luna', 'PC', new Date('2026-12-15T18:00:00Z'));
    await I.enAccion(async () => {
      await F.setDoc(F.doc(db, 'productos', 'p1'), { nombre: 'Anillo Luna', ultimaAccion: { tipo: 'Editado', empleado: ALBERTO.nombre } });
      await F.setDoc(F.doc(db, 'auditoria', reg.id), reg);
    });
    expect(pedir).toHaveBeenCalledTimes(1); // sí se pide identificarse
    const de = (r: string) => escritas.find(e => e.ruta.startsWith(r))!.datos as Record<string, any>;
    expect(de('productos/').ultimaAccion.empleado).toBe('JESUS ALBERTO BLANCO OVIEDO');
    expect(de('auditoria/')).toMatchObject({ usuarioId: 'Alberto', usuarioNombre: 'JESUS ALBERTO BLANCO OVIEDO', rol: 'staff' });
  });

  it('el modal de "¿Quién hace esto?" ya no rechaza la cuenta de la sesión', async () => {
    // La verificación es la misma de siempre: solo Staff activo (actorDeStaff); ya no hay un filtro aparte.
    expect(actorDeStaff('uid-tienda', { rol: 'staff', usuario: 'tienda', nombre: 'Aria' })).toEqual({ ok: true, actor: expect.objectContaining({ uid: 'uid-tienda', usuario: 'tienda' }) });
    expect(actorDeStaff('uid-tienda', { rol: 'staff', usuario: 'tienda', activa: false })).toEqual({ ok: false, error: NO_ES_STAFF });
  });

  it('en una pantalla personal (Mi cuenta) lo que se guarda va a nombre de esa persona, sin volver a preguntar', async () => {
    const pedir = compartida([BETO]);
    const err = await correrEnvio(LUPE, async () => { await F.setDoc(F.doc(db, 'firmas', 'f1'), { usuarioNombre: 'Aria' }); return null; });
    expect(err).toBeNull();
    expect(pedir).not.toHaveBeenCalled();
    expect(escritas).toEqual([{ ruta: 'firmas/f1', datos: { usuarioNombre: 'Guadalupe Ríos' } }]);
  });

  it('escribir en un campo o tocar una zona vacía no empieza otra acción; un botón sí', () => {
    const el = (dentro: string[]) => ({ closest: (sel: string) => (sel.split(',').some(x => dentro.includes(x.trim())) ? {} : null) });
    expect(empiezaAccion(el(['button']))).toBe(true);
    expect(empiezaAccion(el(['select']))).toBe(true);
    expect(empiezaAccion(el([]))).toBe(false); // un campo de texto o el fondo
    expect(empiezaAccion(el(['button', '.quien-modal']))).toBe(false); // el propio modal
    expect(empiezaAccion(null)).toBe(false);
  });
});

describe('Admin y Encargado: sin cambios', () => {
  for (const perfil of [ADMIN, ENCARGADO]) {
    it(`${perfil.rol}: no hay modal, se guarda tal cual y el saludo lleva su nombre`, async () => {
      expect(esCuentaCompartida(perfil)).toBe(false);
      // QuienHace no registra nada para ellos (ni se pinta).
      expect(renderToStaticMarkup(<QuienHace perfil={perfil} />)).toBe('');
      expect(I.haySesionCompartida()).toBe(false);
      const pedir = vi.fn();
      I.fijarPedirIdentidad(pedir);
      await I.enAccion(() => F.setDoc(F.doc(db, 'productos', 'p1'), { ultimaAccion: { empleado: perfil.nombre } }));
      expect(pedir).not.toHaveBeenCalled();
      expect(escritas).toEqual([{ ruta: 'productos/p1', datos: { ultimaAccion: { empleado: perfil.nombre } } }]);
      // Sus pantallas personales se ven directo, con sus datos.
      expect(renderToStaticMarkup(<PantallaPersonal perfil={perfil} titulo="Mi cuenta">{p => <p>Hola {p.nombre}</p>}</PantallaPersonal>)).toBe(`<p>Hola ${perfil.nombre}</p>`);
      expect(saludoInicio(perfil, 15)).toBe(`Buenas tardes, ${perfil.nombre.split(' ')[0]}`);
    });
  }
});

describe('pantallas de la cuenta compartida', () => {
  it('el saludo de Staff no lleva nombre', () => {
    expect(saludoInicio(STAFF, 15)).toBe('Buenas tardes');
    expect(saludoInicio(STAFF, 9)).toBe('Buenos días');
  });
  it('Mi cuenta pide usuario y contraseña antes de mostrar algo', () => {
    const html = renderToStaticMarkup(<PantallaPersonal perfil={STAFF} titulo="Mi cuenta">{p => <p>Datos de {p.nombre}</p>}</PantallaPersonal>);
    expect(html).toContain('Mi cuenta');
    expect(html).toContain('type="password"');
    expect(html).not.toContain('Datos de');
  });
});
