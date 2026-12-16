// Avisar piezas nuevas y mandar el link para apartar: mensajes, selección,
// permisos y llamadas a la función (simuladas: nada sale a Meta ni a Firebase).
import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';

vi.mock('../piloto', () => ({ PILOTO: false }));
vi.mock('../firebase', () => ({ db: {}, auth: { currentUser: null, app: { options: { projectId: 'x' } } }, storage: {} }));
vi.mock('firebase/firestore', async importOriginal => ({
  ...(await importOriginal<Record<string, unknown>>()),
  collection: () => ({}), doc: () => ({}), query: () => ({}), orderBy: () => ({}), limit: () => ({}),
  onSnapshot: () => () => undefined
}));

const M = await import('./modelo');
const A = await import('./acciones');
const { menuPara } = await import('../vistas/Principal');
const { PantallaAvisar } = await import('../vistas/AvisarPiezasNuevas');
import type { PerfilUsuario } from '../sesion/perfil';
import type { Producto } from '../pagina/producto';

const prod = (i: number, extra: Partial<Producto> = {}): Producto => ({
  id: `prod-${1700000000000 + i}`, nombre: `Arete ${i}`, codigosExtra: [], nombreNoem: '', nombrePublicoPendiente: false, descripcion: '',
  material: 'oro-laminado', categoria: 'Aretes', calidad: 'premium', codigo: `MW${i}`, colorOro: 'Dorado',
  variantes: [{ id: 'v', color: '', talla: '', stock: 2, fotoId: null }], precioEtiqueta: 520, descuento: 30, disponible: true,
  mostrarEnCatalogo: true, galeria: [], fotosIds: ['f1'], imagen: '', ...extra
});

describe('mensaje con el link para apartar', () => {
  it('con nombre: nombre de pila, link con el productoId y el tutorial', () => {
    expect(M.mensajeLinkApartar('valeria lópez', 'prod-123')).toBe(
      '¡Hola, Valeria! 💜✨\nEsa pieza ya la puedes apartar tú misma desde el catálogo, en un minuto 🙌\n👉 Toca aquí y apártala: https://mwjoyeriayaccesorios.com/apartar?p=prod-123\n📌 Así queda a tu nombre al instante y nadie te la gana.\n📲 ¿Primera vez? Aquí te enseñamos paso a paso: https://mwjoyeriayaccesorios.com/como-apartar\n¿Alguna duda? Aquí estamos 💬'
    );
  });
  it('sin nombre: "¡Hola! 💜✨"', () => {
    expect(M.mensajeLinkApartar('', 'p1').split('\n')[0]).toBe('¡Hola! 💜✨');
    expect(M.mensajeLinkApartar(null, 'p1').split('\n')[0]).toBe('¡Hola! 💜✨');
  });
  it('WhatsApp se abre desde el aparato con 52 + 10 dígitos', () => {
    const url = M.enlaceWhatsapp('+52 1 (444) 123-4567', 'Hola 💜\nlinea');
    expect(url).toBe(`https://wa.me/524441234567?text=${encodeURIComponent('Hola 💜\nlinea')}`);
    expect(M.enlaceWhatsapp('123', 'x')).toBe('');
  });
  it('mensaje del tutorial (sin pieza)', () => {
    expect(M.MENSAJE_TUTORIAL).toBe('¡Hola! 💜✨ Ya puedes apartar tus piezas tú misma desde la página, sin esperar respuesta 🙌\n📲 Aquí te enseñamos paso a paso: https://mwjoyeriayaccesorios.com/como-apartar\n💍 Y aquí está el catálogo: https://mwjoyeriayaccesorios.com/login\n¿Alguna duda? Aquí estamos 💬');
  });
});

describe('selección de piezas', () => {
  const cinco = ['a', 'b', 'c', 'd', 'e'];
  it('el botón solo se activa con exactamente 5 o 10', () => {
    expect(M.puedeEnviarSeleccion(cinco, 5)).toBe(true);
    expect(M.puedeEnviarSeleccion(cinco.slice(0, 4), 5)).toBe(false);
    expect(M.puedeEnviarSeleccion(cinco, 10)).toBe(false);
    expect(M.puedeEnviarSeleccion([...cinco, 'f', 'g', 'h', 'i', 'j'], 10)).toBe(true);
  });
  it('no deja elegir más de la cantidad y se pueden reordenar', () => {
    expect(M.alternarEleccion(cinco, 'z', 5)).toEqual(cinco);
    expect(M.alternarEleccion(cinco, 'c', 5)).toEqual(['a', 'b', 'd', 'e']);
    expect(M.mover(cinco, 'c', -1)).toEqual(['a', 'c', 'b', 'd', 'e']);
    expect(M.mover(cinco, 'a', -1)).toEqual(cinco);
  });
  it('candidatas: en catálogo, con existencia, más nuevas primero; buscador', () => {
    const lista = M.candidatas([
      prod(1), prod(3), prod(2),
      prod(4, { mostrarEnCatalogo: false }),
      prod(5, { variantes: [{ id: 'v', color: '', talla: '', stock: 0, fotoId: null }] })
    ]);
    expect(lista.map(p => p.nombre)).toEqual(['Arete 3', 'Arete 2', 'Arete 1']);
    expect(M.candidatas([prod(1), prod(2)], 'mw2').map(p => p.nombre)).toEqual(['Arete 2']);
    expect(M.tieneFoto(prod(1, { fotosIds: [] }))).toBe(false);
  });
  it('tarjeta: nombre, etiqueta y precio para ti con 2 decimales', () => {
    expect(M.textoTarjeta(prod(1))).toBe('💍 Arete 1\n🏷️ Etiqueta $520.00 · 💜 Para ti $364.00 ✨');
  });
});

describe('permisos', () => {
  const ids = (rol: PerfilUsuario['rol']) => menuPara({ uid: 'u', usuario: 'u', nombre: 'U', rol } as PerfilUsuario).flatMap(g => g.items.map(i => i.id));
  it('Staff, Encargado y Admin ven "Avisar piezas nuevas"; e/l no', () => {
    for (const rol of ['staff', 'encargado', 'admin'] as const) expect(ids(rol)).toContain('avisarPiezas');
    for (const rol of ['emprendedora', 'lider'] as const) expect(M.puedeAvisarPiezas(rol)).toBe(false);
  });
});

describe('llamadas a la función', () => {
  it('la vista previa llama con soloContar: true y no manda nada', async () => {
    const llamar = vi.fn(async () => ({ destinatarios: 42 }));
    expect(await A.contarDestinatarios(['a', 'b', 'c', 'd', 'e'], 'lideres', llamar)).toBe(42);
    expect(llamar).toHaveBeenCalledWith({ productoIds: ['a', 'b', 'c', 'd', 'e'], audiencia: 'lideres', soloContar: true });
  });
  it('mandar llama sin soloContar y regresa el resumen', async () => {
    const llamar = vi.fn(async () => ({ id: 'R1', enviados: 3, destinatarios: 4, fallidos: [{ personaId: 'x', motivo: 'sin WhatsApp' }] }));
    const r = await A.mandarPiezasNuevas(['a'], 'todas', llamar);
    expect(llamar).toHaveBeenCalledWith({ productoIds: ['a'], audiencia: 'todas' });
    expect(r).toEqual({ id: 'R1', enviados: 3, destinatarios: 4, fallidos: [{ personaId: 'x', motivo: 'sin WhatsApp' }] });
  });
});

describe('pantalla', () => {
  const perfil = { uid: 'u', usuario: 'aria', nombre: 'Aria', rol: 'staff' } as PerfilUsuario;
  const productos = [1, 2, 3, 4, 5, 6].map(i => prod(i));
  const render = (inicial: Parameters<typeof PantallaAvisar>[0]['inicial']) =>
    renderToStaticMarkup(<PantallaAvisar perfil={perfil} productos={productos} llamar={async () => ({})} inicial={inicial} />);
  const botonMandar = (html: string) => /<button[^>]*>Mandar a las e\/l<\/button>/.exec(html)?.[0] ?? '';

  it('con 4 de 5 el botón de mandar está apagado; con 5, encendido', () => {
    expect(botonMandar(render({ cantidad: 5, elegidas: productos.slice(0, 4).map(p => p.id) }))).toContain('disabled');
    expect(botonMandar(render({ cantidad: 5, elegidas: productos.slice(0, 5).map(p => p.id) }))).not.toContain('disabled');
  });
  it('vista previa: cuántas personas, aviso de costo y tarjetas con "Apartar 💜"', () => {
    const html = render({ cantidad: 5, elegidas: productos.slice(0, 5).map(p => p.id), destinatarios: 37 });
    expect(html).toContain('Se mandará a 37 personas.');
    expect(html).toContain('Son mensajes de marketing: cada uno tiene costo en Meta.');
    expect(html.match(/class="wa-boton">Apartar 💜/g)?.length).toBe(5);
  });
  it('una pieza sin foto no se puede elegir', () => {
    const html = renderToStaticMarkup(<PantallaAvisar perfil={perfil} productos={[prod(9, { fotosIds: [] })]} llamar={async () => ({})} />);
    expect(html).toContain('Sin foto: agrégala para poder mandarla');
    expect(html).toMatch(/<button[^>]*avisar-pieza[^>]*disabled/);
  });
});
