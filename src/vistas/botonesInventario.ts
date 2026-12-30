// Botones a la vista en Inventario, en orden, según el permiso de cada uno
// (los mismos de antes). Las herramientas del índice van juntas en
// "Resolver problemas de inventario" (solo si puede usar alguna).
import type { PerfilUsuario } from '../sesion/perfil';
import { puedeContar } from '../revision/acciones';
import { puedeMoverStock } from '../stock/acciones';

export type BotonInventario = 'revision' | 'regresar' | 'carga' | 'hoja' | 'problemas';

export function botonesInventario(perfil: PerfilUsuario, hayHerramientas: boolean): BotonInventario[] {
  const out: BotonInventario[] = [];
  if (puedeContar(perfil)) out.push('revision');
  if (perfil.rol !== 'staff') out.push('regresar');
  if (puedeMoverStock(perfil)) out.push('carga');
  // Hoja por categoría (Excel): solo Administración.
  if (perfil.rol === 'admin') out.push('hoja');
  if (hayHerramientas) out.push('problemas');
  return out;
}
