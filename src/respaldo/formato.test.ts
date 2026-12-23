import { readFileSync, existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { Timestamp } from 'firebase/firestore';
import { abrir, aPlano, cifrar, descifrar, empaquetar, ErrorRespaldo, nombreArchivo, resumir, validarContrasena, VERSION_FORMATO, type Respaldo } from './formato';
import { COLECCIONES_DATOS, COLECCIONES_FOTOS, coleccionesDelRespaldo } from './colecciones';

const CONTRASENA = 'claude-prueba-123';

const ejemplo = (): Respaldo => ({
  meta: {
    formato: VERSION_FORMATO,
    fecha: '2026-12-23T18:05:00.000Z',
    proyecto: 'claude-prueba-reglas',
    versionBrillo: '0.1.0',
    hechoPor: { usuario: 'admin.demo', nombre: 'Admin Demo', rol: 'admin' },
    incluyeFotos: false,
    conteos: { productos: 2, personas: 1 },
    errores: {}
  },
  colecciones: {
    productos: [{ id: 'claude_prueba_p1', datos: { nombre: 'Anillo Demo', precio: 650 } }, { id: 'claude_prueba_p2', datos: { nombre: 'Arete Demo' } }],
    personas: [{ id: 'claude_prueba_ana', datos: { nombre: 'Ana Demo', telefono: '4440000000' } }]
  }
});

describe('cifrado del respaldo', () => {
  it('cifra y descifra los mismos bytes', async () => {
    const datos = new Uint8Array(new TextEncoder().encode('hola respaldo'));
    const archivo = await cifrar(datos, CONTRASENA);
    expect(new TextDecoder().decode(archivo.slice(0, 4))).toBe('MWR1');
    expect(new TextDecoder().decode(await descifrar(archivo, CONTRASENA))).toBe('hola respaldo');
  });

  it('dos respaldos con la misma contraseña no salen iguales (sal e iv al azar)', async () => {
    const datos = new Uint8Array([1, 2, 3]);
    const [a, b] = await Promise.all([cifrar(datos, CONTRASENA), cifrar(datos, CONTRASENA)]);
    expect(Buffer.from(a).equals(Buffer.from(b))).toBe(false);
  });

  it('con contraseña incorrecta falla', async () => {
    const archivo = await empaquetar(ejemplo(), CONTRASENA);
    await expect(abrir(archivo, 'otra-contrasena-mala')).rejects.toThrow(ErrorRespaldo);
    await expect(abrir(archivo, 'otra-contrasena-mala')).rejects.toThrow('La contraseña no es correcta');
  });

  it('un archivo que no es respaldo se rechaza', async () => {
    await expect(abrir(new Uint8Array(new TextEncoder().encode('no soy un respaldo de nada, solo texto')), CONTRASENA)).rejects.toThrow('no es un respaldo');
  });

  it('un archivo alterado no abre', async () => {
    const archivo = await empaquetar(ejemplo(), CONTRASENA);
    archivo[archivo.length - 5] ^= 0xff;
    await expect(abrir(archivo, CONTRASENA)).rejects.toThrow(ErrorRespaldo);
  });

  it('la contraseña no queda dentro del archivo', async () => {
    const r = await abrir(await empaquetar(ejemplo(), CONTRASENA), CONTRASENA);
    expect(JSON.stringify(r)).not.toContain(CONTRASENA);
  });
});

describe('resumen del respaldo', () => {
  it('ida y vuelta: el resumen cuadra con lo guardado', async () => {
    const r = await abrir(await empaquetar(ejemplo(), CONTRASENA), CONTRASENA);
    const s = resumir(r);
    expect(s.cuadra).toBe(true);
    expect(s.totalDocumentos).toBe(3);
    expect(s.colecciones).toEqual([{ nombre: 'productos', documentos: 2 }, { nombre: 'personas', documentos: 1 }]);
    expect(s.hechoPor.nombre).toBe('Admin Demo');
  });

  it('si los conteos no coinciden, lo dice', () => {
    const r = ejemplo();
    r.meta.conteos.productos = 5;
    expect(resumir(r).cuadra).toBe(false);
  });
});

describe('detalles', () => {
  it('nombre del archivo', () => {
    expect(nombreArchivo(new Date(2026, 11, 3, 9, 7))).toBe('respaldo-MW-2026-12-03-0907.mwrespaldo');
  });

  it('contraseña: mínimo 10 y las dos iguales', () => {
    expect(validarContrasena('corta', 'corta')).toMatch(/10 caracteres/);
    expect(validarContrasena('una-larga-123', 'otra-larga-123')).toMatch(/no son iguales/);
    expect(validarContrasena('una-larga-123', 'una-larga-123')).toBeNull();
  });

  it('las fechas de Firestore se guardan sin perderse', () => {
    expect(aPlano({ cuando: new Timestamp(1798000000, 5), lista: [1, 'a'], nada: undefined })).toEqual({
      cuando: { __mw: 'timestamp', s: 1798000000, ns: 5 }, lista: [1, 'a'], nada: null
    });
  });

  it('las fotos solo entran con la casilla', () => {
    const sin = coleccionesDelRespaldo(false).map(c => c.nombre);
    expect(sin).not.toContain('productosFotos');
    expect(coleccionesDelRespaldo(true).map(c => c.nombre)).toEqual(expect.arrayContaining(['productosFotos', 'productosFotosGaleria', 'productosFotosVariantes', 'productosMiniaturas', 'fotosSitio']));
  });

  // Con las reglas del portal a la mano: ninguna colección de las reglas se queda fuera.
  const REGLAS = process.env.REGLAS_PORTAL ?? '../-mw-joyeria-portal/firestore.rules';
  it.skipIf(!existsSync(REGLAS))('la lista cubre todas las colecciones de las reglas del portal', () => {
    const reglas = readFileSync(REGLAS, 'utf8');
    const enReglas = [...reglas.matchAll(/^ {4}match \/([a-zA-Z]+)\/\{/gm)].map(m => m[1]);
    const nuestras = new Set([...COLECCIONES_DATOS, ...COLECCIONES_FOTOS].map(c => c.nombre));
    expect(enReglas.filter(n => !nuestras.has(n))).toEqual([]);
  });
});
