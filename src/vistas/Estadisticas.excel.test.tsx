// Estadísticas: el botón "Descargar Excel" solo lo ve Administración. Datos de prueba.
import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';

vi.mock('../datos/firestore', async () => ({ ...(await import('../pagina/firestoreFalsa')), onSnapshot: () => () => {} }));
vi.mock('../firebase', () => ({ app: {}, db: {}, auth: {} }));
vi.mock('../piloto', () => ({ PILOTO: false }));

const { Estadisticas } = await import('./Estadisticas');
import type { PerfilUsuario } from '../sesion/perfil';

const perfil = (rol: PerfilUsuario['rol']): PerfilUsuario => ({ uid: `claude-${rol}`, usuario: rol, nombre: `${rol} Demo`, rol });

describe('Estadísticas → Descargar Excel', () => {
  it('Administración ve el botón; Encargado y Staff no', () => {
    expect(renderToStaticMarkup(<Estadisticas perfil={perfil('admin')} />)).toContain('Descargar Excel');
    expect(renderToStaticMarkup(<Estadisticas perfil={perfil('encargado')} />)).not.toContain('Descargar Excel');
    expect(renderToStaticMarkup(<Estadisticas perfil={perfil('staff')} />)).not.toContain('Descargar Excel');
  });
});
