// Fotos del sitio (Configuración → Fotos del sitio, solo Administración):
// las fotos fijas de la página pública (carruseles, galerías y fotos de
// secciones). Mismos espacios, colección (`fotosSitio`) y campos que la
// página (js/fotos-sitio-modelo.js y js/fotos-sitio-firestore-sync.js):
// cada foto es un documento con la imagen JPEG embebida (`imagenDataUrl`).
// Nunca se borra una foto: "Quitar" la desactiva (activa: false) y se
// puede volver a activar.
import { useEffect, useState } from 'react';
import { collection, doc, onSnapshot, writeBatch, type Firestore } from '../datos/firestore';
import type { PerfilUsuario } from '../sesion/perfil';
import { conOrigen, nuevoRegistroActividad } from '../pagina/actividad';

export const COL_FOTOS_SITIO = 'fotosSitio';
export const TAMANO_MAXIMO = 5 * 1024 * 1024; // archivo original, antes de comprimir
export const LADO_MAX = 1600;
export const CALIDAD = 0.75;

export interface EspacioFoto {
  seccion: string;
  seccionLabel: string;
  ubicacion: string;
  ubicacionLabel: string;
  /** 'unica': una sola foto (se reemplaza); 'multiple': carrusel o galería con orden. */
  tipo: 'unica' | 'multiple';
  dondeAparece: string;
}

/** Los mismos espacios que ESPACIOS_FOTOS_SITIO de la página. */
export const ESPACIOS_FOTOS_SITIO: EspacioFoto[] = [
  { seccion: 'inicio', seccionLabel: 'Inicio', ubicacion: 'hero-carousel', ubicacionLabel: 'Carrusel principal', tipo: 'multiple', dondeAparece: 'index.html — banner grande junto al encabezado' },
  { seccion: 'colecciones', seccionLabel: 'Colecciones', ubicacion: 'hero-carousel', ubicacionLabel: 'Carrusel de portada', tipo: 'multiple', dondeAparece: 'colecciones.html — banner del encabezado' },
  { seccion: 'nosotros', seccionLabel: 'Nosotros', ubicacion: 'fachada-interior', ubicacionLabel: 'Fachada o interior del local', tipo: 'unica', dondeAparece: 'nosotros.html — junto al texto de introducción' },
  { seccion: 'nosotros', seccionLabel: 'Nosotros', ubicacion: 'fundadoras', ubicacionLabel: 'Fundadoras / inicios de MW (1 de 2)', tipo: 'unica', dondeAparece: 'nosotros.html — sección "Nuestra historia"' },
  { seccion: 'nosotros', seccionLabel: 'Nosotros', ubicacion: 'fundadoras-2', ubicacionLabel: 'Fundadoras / inicios de MW (2 de 2)', tipo: 'unica', dondeAparece: 'nosotros.html — sección "Nuestra historia"' },
  { seccion: 'nosotros', seccionLabel: 'Nosotros', ubicacion: 'galeria-equipo', ubicacionLabel: 'Galería — Equipo MW', tipo: 'unica', dondeAparece: 'nosotros.html — galería de fotos' },
  { seccion: 'nosotros', seccionLabel: 'Nosotros', ubicacion: 'galeria-taller', ubicacionLabel: 'Galería — Taller / proceso de las piezas', tipo: 'unica', dondeAparece: 'nosotros.html — galería de fotos' },
  { seccion: 'nosotros', seccionLabel: 'Nosotros', ubicacion: 'galeria-eventos', ubicacionLabel: 'Galería — Familia MW en eventos', tipo: 'unica', dondeAparece: 'nosotros.html — galería de fotos' },
  { seccion: 'nosotros', seccionLabel: 'Nosotros', ubicacion: 'galeria-emprendedoras', ubicacionLabel: 'Galería — Emprendedoras y líderes MW', tipo: 'unica', dondeAparece: 'nosotros.html — galería de fotos' },
  { seccion: 'plan-mw', seccionLabel: 'Plan MW', ubicacion: 'hero-carousel', ubicacionLabel: 'Carrusel de portada', tipo: 'multiple', dondeAparece: 'ventajas-plan.html — banner del encabezado' },
  { seccion: 'plan-mw', seccionLabel: 'Plan MW', ubicacion: 'recompensa-viaje', ubicacionLabel: 'Foto del viaje de recompensa', tipo: 'unica', dondeAparece: 'ventajas-plan.html — sección "Recompensamos tu esfuerzo"' },
  { seccion: 'contacto', seccionLabel: 'Contacto', ubicacion: 'fachada', ubicacionLabel: 'Fachada del local', tipo: 'unica', dondeAparece: 'contacto.html — galería de 4 fotos' },
  { seccion: 'contacto', seccionLabel: 'Contacto', ubicacion: 'interior', ubicacionLabel: 'Interior / showroom', tipo: 'unica', dondeAparece: 'contacto.html — galería de 4 fotos' },
  { seccion: 'contacto', seccionLabel: 'Contacto', ubicacion: 'exhibidores', ubicacionLabel: 'Exhibidores', tipo: 'unica', dondeAparece: 'contacto.html — galería de 4 fotos' },
  { seccion: 'contacto', seccionLabel: 'Contacto', ubicacion: 'detalle-piezas', ubicacionLabel: 'Detalle de piezas', tipo: 'unica', dondeAparece: 'contacto.html — galería de 4 fotos' }
];

export interface FotoSitio {
  id: string;
  seccion: string;
  ubicacion: string;
  nombre: string;
  imagenDataUrl: string;
  orden: number;
  activa: boolean;
  fechaCreacion: string;
  fechaActualizacion: string;
  actualizadoPor: string | null;
}

/** Secciones en el orden de los espacios. */
export function seccionesFotos(): { seccion: string; seccionLabel: string }[] {
  const vistas = new Set<string>();
  return ESPACIOS_FOTOS_SITIO.filter(e => !vistas.has(e.seccion) && vistas.add(e.seccion)).map(e => ({ seccion: e.seccion, seccionLabel: e.seccionLabel }));
}

export const espacioDe = (seccion: string, ubicacion: string) => ESPACIOS_FOTOS_SITIO.find(e => e.seccion === seccion && e.ubicacion === ubicacion) ?? null;

/** Fotos de un espacio en orden; por omisión solo las activas. */
export function fotosDeEspacio(fotos: FotoSitio[], seccion: string, ubicacion: string, soloActivas = true): FotoSitio[] {
  return fotos
    .filter(f => f.seccion === seccion && f.ubicacion === ubicacion && (!soloActivas || f.activa))
    .sort((a, b) => (a.orden || 0) - (b.orden || 0));
}

export function validarArchivo(archivo: { type?: string; size: number } | null): string | null {
  if (!archivo) return 'Selecciona una imagen.';
  if (!archivo.type || !archivo.type.startsWith('image/')) return 'El archivo debe ser una imagen (JPG, PNG, WEBP, etc.).';
  if (archivo.size > TAMANO_MAXIMO) return `La imagen pesa demasiado (máximo ${Math.round(TAMANO_MAXIMO / 1024 / 1024)} MB). Comprímela e inténtalo de nuevo.`;
  return null;
}

/** Todas las fotos del sitio, al momento. */
export function useFotosSitio(db: Firestore): FotoSitio[] | null | 'error' {
  const [f, setF] = useState<FotoSitio[] | null | 'error'>(null);
  useEffect(
    () => onSnapshot(collection(db, COL_FOTOS_SITIO), s => setF(s.docs.map(d => ({ ...(d.data() as FotoSitio), id: d.id }))), () => setF('error')),
    [db]
  );
  return f;
}

type Cambios = Record<string, Partial<FotoSitio>>;
export type PlanFotos = { nueva?: FotoSitio; cambios: Cambios; descripcion: string } | { error: string };

const etiqueta = (e: EspacioFoto | null, ubicacion: string) => (e ? `${e.seccionLabel} / ${e.ubicacionLabel}` : ubicacion);

/** Qué escribir al subir una foto (en un espacio 'unica' se desactiva la anterior, sin borrarla). */
export function planSubir(fotos: FotoSitio[], seccion: string, ubicacion: string, nombre: string, imagenDataUrl: string, quien: string | null, ahora: Date, id: string): PlanFotos {
  const espacio = espacioDe(seccion, ubicacion);
  if (!espacio) return { error: 'Espacio no reconocido.' };
  const iso = ahora.toISOString();
  const cambios: Cambios = {};
  if (espacio.tipo === 'unica') fotosDeEspacio(fotos, seccion, ubicacion).forEach(f => { cambios[f.id] = { activa: false, fechaActualizacion: iso }; });
  const ordenMax = fotosDeEspacio(fotos, seccion, ubicacion, false).reduce((m, f) => Math.max(m, f.orden || 0), -1);
  const nueva: FotoSitio = {
    id, seccion, ubicacion, nombre: nombre || 'fotografía', imagenDataUrl,
    orden: espacio.tipo === 'multiple' ? ordenMax + 1 : 0,
    activa: true, fechaCreacion: iso, fechaActualizacion: iso, actualizadoPor: quien
  };
  return { nueva, cambios, descripcion: `Fotografía guardada — ${etiqueta(espacio, ubicacion)}` };
}

/** Activar o desactivar una foto. Al activar una de un espacio 'unica', la que estaba activa se desactiva. */
export function planActivar(fotos: FotoSitio[], id: string, activa: boolean, quien: string | null, ahora: Date): PlanFotos {
  const f = fotos.find(x => x.id === id);
  if (!f) return { error: 'Fotografía no encontrada.' };
  const espacio = espacioDe(f.seccion, f.ubicacion);
  const iso = ahora.toISOString();
  const cambios: Cambios = {};
  if (activa) {
    if (espacio?.tipo === 'unica') fotosDeEspacio(fotos, f.seccion, f.ubicacion).filter(x => x.id !== id).forEach(x => { cambios[x.id] = { activa: false, fechaActualizacion: iso }; });
    // En un carrusel, la reactivada va al final.
    const ordenMax = fotosDeEspacio(fotos, f.seccion, f.ubicacion).reduce((m, x) => Math.max(m, x.orden || 0), -1);
    cambios[id] = { activa: true, fechaActualizacion: iso, actualizadoPor: quien ?? f.actualizadoPor, ...(espacio?.tipo === 'multiple' ? { orden: ordenMax + 1 } : {}) };
  } else {
    cambios[id] = { activa: false, fechaActualizacion: iso, actualizadoPor: quien ?? f.actualizadoPor };
  }
  return { cambios, descripcion: `Fotografía ${activa ? 'activada' : 'eliminada'} — ${etiqueta(espacio, f.ubicacion)}` };
}

/** Mueve una foto activa un lugar arriba (-1) o abajo (+1) en su carrusel o galería. */
export function planMover(fotos: FotoSitio[], id: string, direccion: -1 | 1, quien: string | null, ahora: Date): PlanFotos {
  const f = fotos.find(x => x.id === id);
  if (!f) return { error: 'Fotografía no encontrada.' };
  const lista = fotosDeEspacio(fotos, f.seccion, f.ubicacion);
  const i = lista.findIndex(x => x.id === id);
  const vecino = lista[i + direccion];
  if (i === -1 || !vecino) return { error: 'No se puede mover más en esa dirección.' };
  const iso = ahora.toISOString();
  return {
    cambios: {
      [f.id]: { orden: vecino.orden, fechaActualizacion: iso, actualizadoPor: quien ?? f.actualizadoPor },
      [vecino.id]: { orden: f.orden, fechaActualizacion: iso }
    },
    descripcion: `Fotografía movida — ${etiqueta(espacioDe(f.seccion, f.ubicacion), f.ubicacion)}`
  };
}

/** Escribe un plan en un solo lote, con su registro en Actividad. Regresa el error o null. */
export async function aplicarPlanFotos(db: Firestore, plan: PlanFotos, perfil: PerfilUsuario, equipo: string, ahora = new Date()): Promise<string | null> {
  if (perfil.rol !== 'admin') return 'Solo Administración puede cambiar las fotos del sitio.';
  if ('error' in plan) return plan.error;
  try {
    const lote = writeBatch(db);
    Object.entries(plan.cambios).forEach(([id, c]) => lote.update(doc(db, COL_FOTOS_SITIO, id), c));
    if (plan.nueva) lote.set(doc(db, COL_FOTOS_SITIO, plan.nueva.id), plan.nueva);
    const r = nuevoRegistroActividad(perfil, 'fotos-sitio', plan.nueva ? 'subir_foto' : 'cambiar_foto', conOrigen(plan.descripcion, equipo), equipo, ahora);
    lote.set(doc(db, 'auditoria', r.id), r);
    await lote.commit();
    return null;
  } catch (e) {
    const code = (e as { code?: string })?.code ?? '';
    if (code === 'permission-denied') return 'Solo Administración puede cambiar las fotos del sitio.';
    if (code === 'unavailable') return 'Sin conexión. No se guardó nada; inténtalo de nuevo.';
    return 'No se pudo guardar la fotografía. No se cambió nada; inténtalo de nuevo.';
  }
}

export const nuevoIdFoto = (ahora = new Date()) => `foto-${ahora.getTime()}-${Math.round(Math.random() * 1e6)}`;
