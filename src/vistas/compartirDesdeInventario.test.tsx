// Productos → "Compartir" (también piezas "Solo tienda"): el botón sale en
// las dos pestañas; una pieza sin foto guarda la foto por el camino de la
// galería sin cambiar mostrarEnCatalogo; sin permiso no se guarda.
// Firestore de mentira: nada sale a Firebase.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import * as F from '../pagina/firestoreFalsa';
import type { PerfilUsuario } from '../sesion/perfil';

vi.mock('../datos/firestore', () => import('../pagina/firestoreFalsa'));
vi.mock('../firebase', () => ({ app: {}, db: {}, auth: {} }));
vi.mock('../piloto', () => ({ PILOTO: false }));

const pieza = (id: string, extra: Record<string, unknown> = {}) => ({
  id, nombre: `Pieza ${id}`, nombreNoem: `NOEM ${id}`, codigo: `C-${id}`, precioEtiqueta: 350, descuento: 60, material: 'oro-laminado', categoria: 'Anillos',
  descripcion: 'Anillo', variantes: [{ id: 'v1', color: '', talla: '', stock: 2, fotoId: null }], ...extra
});
let catalogo: unknown[] = [];
vi.mock('../pagina/useCatalogo', () => ({ useCatalogo: () => ({ estado: 'listo', productos: catalogo, desdeCache: false }) }));

const { normalizarProducto } = await import('../pagina/producto');
const { parteResumen } = await import('../pagina/resumenCatalogo');
const { agregarFotoAlCompartir } = await import('../pagina/guardarProducto');
const { Productos } = await import('./Productos');
const { PanelSinFoto } = await import('./CompartirPieza');

const STAFF: PerfilUsuario = { uid: 'u-staff', usuario: 'staff', nombre: 'Staff Tienda', rol: 'staff' };
const STAFF_SIN_PERMISO: PerfilUsuario = { ...STAFF, permisosBrillo: { acciones: { editarProductos: false } } } as PerfilUsuario;
const FOTO = 'data:image/jpeg;base64,FOTO';
const PARTES = 3;

beforeEach(() => {
  F.reiniciar();
  F.datos.set('catalogoMeta/resumen', { partes: PARTES });
});

describe('botón Compartir en Productos', () => {
  catalogo = [
    normalizarProducto('en-cat', pieza('en-cat', { mostrarEnCatalogo: true, galeria: [{ id: 'f', src: FOTO }] })),
    normalizarProducto('solo-tienda', pieza('solo-tienda', { mostrarEnCatalogo: false, fotosIds: [] }))
  ];
  const filas = (html: string) => (html.match(/<tr>/g) ?? []).length - 1; // menos el encabezado
  const compartir = (html: string) => (html.match(/>Compartir<\/button>/g) ?? []).length;

  it('sale en "Catálogo" y en "Inventario e incompletos", una vez por fila, aunque no pueda editar', () => {
    for (const perfil of [STAFF, STAFF_SIN_PERMISO]) {
      const cat = renderToStaticMarkup(<Productos perfil={perfil} />);
      const inv = renderToStaticMarkup(<Productos perfil={perfil} vistaInicial="inventario" />);
      expect(cat).toContain('Pieza en-cat');
      expect(inv).toContain('Pieza solo-tienda');
      expect([filas(cat), compartir(cat)]).toEqual([1, 1]);
      expect([filas(inv), compartir(inv)]).toEqual([1, 1]);
    }
  });
});

describe('pieza sin foto al compartir', () => {
  it('guarda la foto (productosFotos, miniatura, fotosIds, resumen y Actividad) y NO cambia mostrarEnCatalogo', async () => {
    F.datos.set('productos/solo-tienda', pieza('solo-tienda', { mostrarEnCatalogo: false, fotosIds: [] }));
    const p = normalizarProducto('solo-tienda', F.datos.get('productos/solo-tienda')!);
    const r = await agregarFotoAlCompartir({} as never, p, FOTO, STAFF, 'Tablet');
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const ids = r.galeria.map(f => f.id);
    const guardado = F.datos.get('productos/solo-tienda')!;
    expect(guardado).toMatchObject({ mostrarEnCatalogo: false, fotosIds: ids, galeria: [], imagen: '', precioEtiqueta: 350 });
    expect(guardado.variantes).toEqual(pieza('solo-tienda').variantes);
    expect(F.datos.get('productosFotos/solo-tienda')).toEqual({ galeria: [{ id: ids[0], src: FOTO }] });
    expect(F.datos.get('productosMiniaturas/solo-tienda')).toEqual({ src: FOTO });
    const resumen = (F.datos.get(`catalogoResumen/${parteResumen('solo-tienda', PARTES)}`)!.productos as Record<string, Record<string, unknown>>)['solo-tienda'];
    expect(resumen).toMatchObject({ fotosIds: ids, mostrarEnCatalogo: false });
    const actividad = [...F.datos.entries()].filter(([k]) => k.startsWith('auditoria/')).map(([, v]) => String(v.descripcion));
    expect(actividad).toEqual([expect.stringMatching(/^Foto agregada al compartir: Pieza solo-tienda \(C-solo-tienda\)/)]);
  });

  it('si mientras tanto alguien le puso foto, no la reemplaza', async () => {
    F.datos.set('productos/x', pieza('x', { mostrarEnCatalogo: false, fotosIds: ['otra'] }));
    F.datos.set('productosFotos/x', { galeria: [{ id: 'otra', src: 'data:otra' }] });
    const p = normalizarProducto('x', pieza('x', { fotosIds: [] }));
    const r = await agregarFotoAlCompartir({} as never, p, FOTO, STAFF, 'PC');
    expect(r).toEqual({ ok: false, error: expect.stringMatching(/ya tiene foto/) });
    expect(F.datos.get('productosFotos/x')).toEqual({ galeria: [{ id: 'otra', src: 'data:otra' }] });
    expect(F.datos.get('productos/x')!.fotosIds).toEqual(['otra']);
  });

  it('sin el permiso editarProductos no guarda nada y la pantalla dice a quién pedirla', async () => {
    F.datos.set('productos/solo-tienda', pieza('solo-tienda', { mostrarEnCatalogo: false, fotosIds: [] }));
    const antes = structuredClone([...F.datos.entries()]);
    const p = normalizarProducto('solo-tienda', F.datos.get('productos/solo-tienda')!);
    const r = await agregarFotoAlCompartir({} as never, p, FOTO, STAFF_SIN_PERMISO, 'Tablet');
    expect(r).toEqual({ ok: false, error: 'Pide a Encargado o Staff que le agregue foto.' });
    expect([...F.datos.entries()]).toEqual(antes);

    const sin = renderToStaticMarkup(<PanelSinFoto puedeFoto={false} soloTienda onTomar={() => {}} onSubir={() => {}} />);
    expect(sin).toContain('Esta pieza no tiene foto');
    expect(sin).toContain('Pide a Encargado o Staff que le agregue foto');
    expect(sin).not.toMatch(/Tomar foto|Subir foto/);
    const con = renderToStaticMarkup(<PanelSinFoto puedeFoto soloTienda onTomar={() => {}} onSubir={() => {}} />);
    expect(con).toMatch(/>Tomar foto<\/button>/);
    expect(con).toMatch(/>Subir foto<\/button>/);
    expect(con).not.toContain('Pide a Encargado');
  });
});
