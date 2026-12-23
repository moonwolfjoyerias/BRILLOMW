// Versión de BRILLO (package.json), puesta por vite.config.ts al compilar.
declare const __BRILLO_VERSION__: string | undefined;
export const VERSION_BRILLO: string = typeof __BRILLO_VERSION__ === 'string' ? __BRILLO_VERSION__ : 'desconocida';
