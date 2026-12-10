// Checador: siguiente movimiento, retardos, faltas, horas sin comida, "lejos
// de la tienda", quién puede checar, foto solo en vivo y correcciones con
// motivo. Firestore y Storage de mentira: nada sale a Firebase.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';

const escritas: { ruta: string; datos: Record<string, unknown> }[] = [];
vi.mock('../piloto', () => ({ PILOTO: false }));
vi.mock('firebase/storage', () => ({
  getStorage: () => ({}), connectStorageEmulator: () => undefined,
  ref: (_s: unknown, ruta: string) => ({ ruta }),
  uploadBytes: vi.fn(async () => ({})), getDownloadURL: async () => '', deleteObject: async () => undefined
}));
vi.mock('firebase/firestore', async importOriginal => {
  const original = await importOriginal<Record<string, unknown>>();
  let n = 0;
  const guardar = (r: { path: string }, d: Record<string, unknown>) => { escritas.push({ ruta: r.path, datos: d }); return Promise.resolve(); };
  return {
    ...original,
    collection: (_db: unknown, c: string) => ({ path: c }),
    doc: (a: { path?: string }, c?: string, id?: string) => (c ? { path: `${c}/${id}`, id } : { path: `${a.path}/auto${++n}`, id: `auto${n}` }),
    setDoc: guardar,
    updateDoc: guardar,
    getDoc: async () => ({ exists: () => false, data: () => undefined }),
    runTransaction: async (_db: unknown, fn: (tx: unknown) => Promise<unknown>) => fn({ get: async () => ({ exists: () => false }), set: (r: { path: string }, d: Record<string, unknown>) => { escritas.push({ ruta: r.path, datos: d }); }, update: () => undefined, delete: () => undefined }),
    serverTimestamp: () => 'HORA-SERVIDOR'
  };
});

const M = await import('./modelo');
const { personaDeChecador, NO_EN_NOMINA, CUENTA_INACTIVA } = await import('./verificar');
const { esFotoEnVivo, medidasFoto } = await import('./camara');
const { agregarMovimiento, anularChecada, registrarChecada } = await import('./acciones');
const { Checar } = await import('../vistas/Checar');
import type { Checada, DiaSemana, HorarioDia, HorarioSemana } from './modelo';
import type { PerfilUsuario } from '../sesion/perfil';

const ADMIN: PerfilUsuario = { uid: 'uid-admin', usuario: 'admin', nombre: 'Administración', rol: 'admin' };
const db = {} as never;
const enTienda = (fecha: string, hhmm: string) => Date.parse(`${fecha}T${hhmm.padStart(5, '0')}:00-06:00`);
const checada = (tipo: Checada['tipo'], fecha: string, hhmm: string, extra: Partial<Checada> = {}): Checada => ({
  id: `${tipo}-${hhmm}`, personaUid: 'aria', nombre: 'Aria López', tipo, fechaLocal: fecha, horaMs: enTienda(fecha, hhmm),
  ubicacion: null, lejosDeTienda: false, fotoRuta: null, fotoBorrada: false, cuentaEnSesion: 'tienda', dispositivo: '',
  marcas: [], agregadoPor: null, motivo: '', anulada: null, ...extra
});
const HORARIO: HorarioDia = { descanso: false, entrada: '10:00', salidaComida: '15:00', regresoComida: '16:00', salida: '19:00' };
const LUNES = '2026-12-07';

beforeEach(() => { escritas.length = 0; });

describe('semana de horarios: de jueves a miércoles', () => {
  it('empieza en jueves y el miércoles todavía es de la misma semana', () => {
    expect(M.inicioSemana('2026-12-10')).toBe('2026-12-10'); // jueves
    expect(M.inicioSemana('2026-12-13')).toBe('2026-12-10'); // domingo
    expect(M.inicioSemana('2026-12-16')).toBe('2026-12-10'); // miércoles
    expect(M.inicioSemana('2026-12-17')).toBe('2026-12-17'); // jueves siguiente
    expect(M.DIAS_SEMANA[0]).toBe('jue');
    expect(M.DIAS_SEMANA[6]).toBe('mie');
    expect(M.diaDeFecha('2026-12-16')).toBe('mie');
  });
});

describe('siguiente movimiento propuesto', () => {
  it('va en orden: entrada → salida a comer → regreso → salida, y nada después', () => {
    expect(M.siguienteMovimiento(null)).toBe('entrada');
    expect(M.siguienteMovimiento('entrada')).toBe('salida_comida');
    expect(M.siguienteMovimiento('salida_comida')).toBe('regreso_comida');
    expect(M.siguienteMovimiento('regreso_comida')).toBe('salida');
    expect(M.siguienteMovimiento('salida')).toBeNull();
  });
  it('no permite dos entradas seguidas ni salida sin entrada; lo fuera de orden pide confirmación', () => {
    expect(M.revisarMovimiento('entrada', 'entrada')).toEqual({ ok: false, error: 'Ya checaste tu entrada.' });
    expect(M.revisarMovimiento(null, 'salida')).toEqual({ ok: false, error: 'Primero checa tu entrada.' });
    expect(M.revisarMovimiento('salida', 'salida_comida').ok).toBe(false);
    expect(M.revisarMovimiento('entrada', 'salida_comida')).toEqual({ ok: true, fueraDeOrden: false });
    const r = M.revisarMovimiento('entrada', 'salida');
    expect(r.ok && r.fueraDeOrden).toBe(true);
  });
});

describe('retardos, faltas y horas', () => {
  const ev = (movs: Checada[], ahoraMin: number | null = null, toleranciaMin = 10, horario: HorarioDia | null = HORARIO) =>
    M.evaluarDia({ fecha: LUNES, personaUid: 'aria', nombre: 'Aria López', horario, movimientos: movs }, { toleranciaMin, ahoraMin });

  it('retardo solo si pasa la tolerancia (y cuenta los minutos completos)', () => {
    expect(ev([checada('entrada', LUNES, '10:10')]).retardoMin).toBe(0);
    expect(ev([checada('entrada', LUNES, '10:11')]).retardoMin).toBe(11);
    expect(ev([checada('entrada', LUNES, '10:11')], null, 15).retardoMin).toBe(0);
    expect(ev([checada('entrada', LUNES, '9:55')]).retardoMin).toBe(0);
  });

  it('falta: sin entrada cuando el día ya terminó (hoy, después de la hora de salida); descanso no es falta', () => {
    expect(ev([]).falta).toBe(true);
    expect(ev([], 12 * 60).falta).toBe(false); // hoy, todavía es temprano
    expect(ev([], 10 * 60 + 5).sinEntradaAun).toBe(false); // dentro de la tolerancia
    expect(ev([], 12 * 60).sinEntradaAun).toBe(true);
    expect(ev([], 19 * 60 + 1).falta).toBe(true);
    expect(ev([], null, 10, { ...HORARIO, descanso: true }).falta).toBe(false);
    expect(ev([], null, 10, null)).toMatchObject({ sinHorario: true, falta: false });
  });

  it('horas trabajadas sin contar la comida; comida más larga y salida no checada', () => {
    const dia = ev([checada('entrada', LUNES, '10:00'), checada('salida_comida', LUNES, '15:00'), checada('regreso_comida', LUNES, '16:30'), checada('salida', LUNES, '19:00')]);
    expect(dia.trabajadoMin).toBe(5 * 60 + 2 * 60 + 30); // 10–15 y 16:30–19
    expect(dia.comidaExtraMin).toBe(30);
    expect(dia.salidaNoChecada).toBe(false);
    expect(ev([checada('entrada', LUNES, '10:00')]).salidaNoChecada).toBe(true);
    expect(ev([checada('entrada', LUNES, '10:00')], 19 * 60 + 20).salidaNoChecada).toBe(false); // aún dentro de los 30 min
    // Lo anulado no cuenta.
    expect(ev([checada('entrada', LUNES, '10:00', { anulada: { uid: 'x', nombre: 'X', motivo: 'error', en: '' } })]).falta).toBe(true);
  });
});

describe('ubicación', () => {
  const tienda = { lat: 22.1510, lng: -100.9760 };
  it('marca "lejos" si la distancia pasa el radio; sin tienda configurada o sin ubicación, no', () => {
    const cerca = { lat: 22.1515, lng: -100.9760, precision: 20 }; // ~55 m
    const lejos = { lat: 22.1560, lng: -100.9760, precision: 20 }; // ~555 m
    expect(Math.round(M.distanciaMetros(tienda, cerca))).toBeGreaterThan(45);
    expect(M.estaLejos(cerca, { tienda, radioMetros: 150 })).toBe(false);
    expect(M.estaLejos(lejos, { tienda, radioMetros: 150 })).toBe(true);
    expect(M.estaLejos(lejos, { tienda: null, radioMetros: 150 })).toBe(false);
    expect(M.estaLejos(null, { tienda, radioMetros: 150 })).toBe(false);
    expect(M.marcasDeChecada({ fueraDeOrden: false, ubicacion: null, lejos: false })).toEqual(['sin_ubicacion']);
  });
});

describe('quién puede checar', () => {
  it('solo cuentas activas de Nómina (Staff, Encargado, Administración)', () => {
    expect(personaDeChecador('u1', { rol: 'staff', usuario: 'aria', nombre: 'Aria López' })).toEqual({ ok: true, persona: { uid: 'u1', usuario: 'aria', nombre: 'Aria López', rol: 'staff' } });
    expect(personaDeChecador('u2', { rol: 'emprendedora', usuario: 'ana' })).toEqual({ ok: false, error: NO_EN_NOMINA });
    expect(personaDeChecador('u3', { rol: 'staff', usuario: 'beto', sinNomina: true })).toEqual({ ok: false, error: NO_EN_NOMINA });
    expect(personaDeChecador('u4', { rol: 'encargado', usuario: 'eli', activa: false })).toEqual({ ok: false, error: CUENTA_INACTIVA });
    expect(personaDeChecador('u5', undefined)).toEqual({ ok: false, error: NO_EN_NOMINA });
  });
});

describe('foto', () => {
  it('no se puede usar una foto de archivo: solo la que sale de la cámara en vivo', async () => {
    const archivo = new File([new Uint8Array(10)], 'selfie.jpg', { type: 'image/jpeg' });
    expect(esFotoEnVivo(archivo)).toBe(false);
    expect(esFotoEnVivo({ blob: archivo, tomadaEn: Date.now() })).toBe(false);
    await expect(registrarChecada(db, {
      persona: { uid: 'aria', usuario: 'aria', nombre: 'Aria', rol: 'staff' }, tipo: 'entrada', foto: { blob: archivo } as never,
      ubicacion: null, fueraDeOrden: false, config: M.CONFIG_CHECADOR_INICIAL, sesion: ADMIN
    })).rejects.toThrow(/cámara/);
    expect(escritas).toEqual([]);
    // La pantalla no ofrece subir archivos.
    expect(renderToStaticMarkup(<Checar perfil={ADMIN} />)).not.toMatch(/type="file"/);
  });
  it('la foto queda de máximo 480 px por lado', () => {
    expect(medidasFoto(1280, 720)).toEqual({ ancho: 480, alto: 270 });
    expect(medidasFoto(300, 400)).toEqual({ ancho: 300, alto: 400 });
  });
});

describe('correcciones', () => {
  const datos = { personaUid: 'aria', nombre: 'Aria López', fecha: '2026-12-01', hora: '10:02', tipo: 'entrada' as const };
  it('agregar un movimiento olvidado pide motivo; queda marcado como agregado por quién y en la bitácora', async () => {
    expect(await agregarMovimiento(db, { ...datos, motivo: '  ' }, ADMIN)).toMatch(/motivo/);
    expect(escritas).toEqual([]);
    expect(await agregarMovimiento(db, { ...datos, motivo: 'Se le olvidó checar; avisó por WhatsApp' }, ADMIN)).toBeNull();
    const mov = escritas.find(e => e.ruta.startsWith('checadas/'))!.datos;
    expect(mov).toMatchObject({ personaUid: 'aria', tipo: 'entrada', fechaLocal: '2026-12-01', agregadoPor: { uid: 'uid-admin', nombre: 'Administración' }, motivo: 'Se le olvidó checar; avisó por WhatsApp', marcas: ['agregado'] });
    expect((mov.hora as { toMillis: () => number }).toMillis()).toBe(enTienda('2026-12-01', '10:02'));
    expect(escritas.some(e => e.ruta.startsWith('auditoria/') && String(e.datos.descripcion).includes('Motivo'))).toBe(true);
  });
  it('anular también pide motivo y nunca borra: solo agrega quién, cuándo y por qué', async () => {
    const c = checada('entrada', '2026-12-01', '10:00');
    expect(await anularChecada(db, c, 'no', ADMIN)).toMatch(/motivo/);
    expect(await anularChecada(db, c, 'Checó por error dos veces', ADMIN)).toBeNull();
    expect(escritas[0]).toMatchObject({ ruta: `checadas/${c.id}`, datos: { anulada: { uid: 'uid-admin', motivo: 'Checó por error dos veces' } } });
  });
});

describe('avisos "no ha checado"', () => {
  const semana: HorarioSemana = { personaUid: 'aria', nombre: 'Aria López', inicio: LUNES, dias: { ...Object.fromEntries(M.DIAS_SEMANA.map(k => [k, HORARIO])) } as Record<DiaSemana, HorarioDia> };
  it('avisa la entrada pasados N minutos y se quita en cuanto checa', () => {
    expect(M.avisosPendientes([semana], {}, LUNES, 10 * 60 + 9, { avisoMin: 10 })).toEqual([]);
    const a = M.avisosPendientes([semana], {}, LUNES, 10 * 60 + 10, { avisoMin: 10 });
    expect(a.map(x => x.texto)).toEqual(['Aria entraba a las 10:00 y no ha checado.']);
    expect(M.avisosPendientes([semana], { aria: { nombre: 'Aria López', tipos: ['entrada'] } }, LUNES, 10 * 60 + 10, { avisoMin: 10 })).toEqual([]);
  });
  it('regreso de comida pasado el tiempo y salida 30 min después', () => {
    expect(M.avisosPendientes([semana], { aria: { nombre: 'Aria', tipos: ['entrada', 'salida_comida'] } }, LUNES, 16 * 60 + 10, { avisoMin: 10 })[0].tipo).toBe('regreso_comida');
    expect(M.avisosPendientes([semana], { aria: { nombre: 'Aria', tipos: ['entrada', 'salida_comida', 'regreso_comida'] } }, LUNES, 19 * 60 + 30, { avisoMin: 10 })[0].tipo).toBe('salida');
  });
});
