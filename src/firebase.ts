import { connectStorageEmulator, getStorage } from 'firebase/storage';
// Conexión al MISMO proyecto de Firebase que la página web (moonwolf-portal):
// mismas cuentas, mismo catálogo, mismas emprendedoras y líderes.
// Valores copiados de js/firebase-config.js de la página. La configuración web
// de Firebase no es secreta; la seguridad la dan las reglas de Firestore.
import { initializeApp } from 'firebase/app';
import { connectAuthEmulator, getAuth, inMemoryPersistence, initializeAuth, type Auth } from 'firebase/auth';
import {
  type Firestore,
  connectFirestoreEmulator,
  initializeFirestore,
  memoryLocalCache,
  persistentLocalCache,
  persistentSingleTabManager
} from 'firebase/firestore';
import { PILOTO } from './piloto';

const FIREBASE_CONFIG = {
  apiKey: 'AIzaSyBLHJwoZlplK8keaf0vtwNjr9k_ziF1PpM',
  authDomain: 'moonwolf-portal.firebaseapp.com',
  projectId: 'moonwolf-portal',
  storageBucket: 'moonwolf-portal.firebasestorage.app',
  messagingSenderId: '363198695967',
  appId: '1:363198695967:web:4a908de0bc23822b05632a'
};

export const app = initializeApp(FIREBASE_CONFIG);

/** Borra lo que dejó en localStorage el modo de varias pestañas (ya no se usa). La página no usa estas llaves. */
function limpiarEstadoVariasPestanas() {
  try {
    const viejas: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && /^firestore_(clients|targets|mutations|online_state|sequence_number|bundle_loaded|zombie)/.test(k)) viejas.push(k);
    }
    viejas.forEach(k => localStorage.removeItem(k));
  } catch {
    // Sin localStorage (modo privado): no hay nada que limpiar.
  }
}
export const auth = getAuth(app);

// Caché local persistente: la caja sigue mostrando datos (y más adelante
// podrá registrar ventas) aunque se caiga el internet; se sincroniza al volver.
// BRILLO PILOTO solo lee: usa una caché en memoria aparte, para no mezclar
// nada con la caché de la app normal en el mismo equipo.
//
// Una sola pestaña (no "varias"): el modo de varias pestañas guarda su estado
// en localStorage, y ese espacio (~5 MB) lo comparte BRILLO con la página
// (mismo dominio moonwolfjoyerias.github.io). Cuando la página lo llenaba,
// Firestore tronaba con QuotaExceededError y BRILLO se quedaba en
// "Cargando BRILLO…". Con una pestaña, la caché vive solo en IndexedDB; si
// se abre una segunda pestaña, esa usa caché en memoria (funciona igual).
limpiarEstadoVariasPestanas();
export const db = initializeFirestore(app, {
  localCache: PILOTO ? memoryLocalCache() : persistentLocalCache({ tabManager: persistentSingleTabManager(undefined) })
});

// Solo en desarrollo y si se pide (VITE_EMULADOR=puerto): datos de prueba en
// el emulador local de Firebase, nunca los reales. No entra en la app final.
if (import.meta.env.DEV && import.meta.env.VITE_EMULADOR) {
  connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
  connectFirestoreEmulator(db, '127.0.0.1', Number(import.meta.env.VITE_EMULADOR));
}

/** Archivos (PDF de tickets). Con el emulador, también va al emulador de Storage. */
export const storage = getStorage(app);
if (import.meta.env.DEV && import.meta.env.VITE_EMULADOR) connectStorageEmulator(storage, '127.0.0.1', 9199);

/**
 * Segunda conexión, SOLO para comprobar usuario y contraseña de quien hace
 * una acción con la cuenta compartida de Staff (sesion/verificarStaff.ts):
 * su propio Auth en memoria (no guarda nada en el equipo) y nunca toca la
 * sesión de la caja. Se crea la primera vez que se usa.
 */
let verificacion: { auth: Auth; db: Firestore } | null = null;
export function conexionVerificar(): { auth: Auth; db: Firestore } {
  if (!verificacion) {
    const a = initializeApp(FIREBASE_CONFIG, 'verificar');
    const au = initializeAuth(a, { persistence: inMemoryPersistence });
    const d = initializeFirestore(a, { localCache: memoryLocalCache() });
    if (import.meta.env.DEV && import.meta.env.VITE_EMULADOR) {
      connectAuthEmulator(au, 'http://127.0.0.1:9099', { disableWarnings: true });
      connectFirestoreEmulator(d, '127.0.0.1', Number(import.meta.env.VITE_EMULADOR));
    }
    verificacion = { auth: au, db: d };
  }
  return verificacion;
}
