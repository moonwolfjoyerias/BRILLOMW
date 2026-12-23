import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import { readFileSync } from 'node:fs';

const paquete = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version: string };

// base './' para que el mismo build funcione servido en web y empaquetado
// dentro de Tauri (escritorio) y Capacitor (tablet), que cargan archivos locales.
export default defineConfig({
  base: './',
  plugins: [react()],
  // Versión que se anota dentro de cada respaldo (src/respaldo/version.ts).
  define: { __BRILLO_VERSION__: JSON.stringify(paquete.version) },
  // El SDK de Firebase ocupa la mayor parte; en caja y tablet el archivo es local.
  build: { chunkSizeWarningLimit: 1200 },
  test: {
    environment: 'node'
  }
});
