// Teléfono (WhatsApp) único por persona. Una sola forma de comparar: 10
// dígitos de México, sin espacios, signos ni +52 / 52 / 521. Si dos cuentas
// tienen el mismo número, los tickets y avisos le llegan a la otra.

export interface ConTelefono {
  id: string;
  telefono: string;
  usuario?: string;
  nombre?: string;
  apellidos?: string;
  fechaAlta?: string;
  estado?: string;
}

/** 10 dígitos de México. Si no se puede (muy corto, extranjero), regresa solo los dígitos. */
export function normalTelefono(texto: string | null | undefined): string {
  let d = String(texto ?? '').replace(/\D/g, '');
  if (d.length === 13 && d.startsWith('521')) d = d.slice(3);
  else if (d.length === 12 && d.startsWith('52')) d = d.slice(2);
  return d;
}

/** ¿Son el mismo número? (vacíos nunca coinciden) */
export function mismoTelefono(a: string | null | undefined, b: string | null | undefined): boolean {
  const x = normalTelefono(a);
  return !!x && x === normalTelefono(b);
}

/** La otra persona que ya tiene ese número (sin contar a `exceptoId`). */
export function quienTieneTelefono<P extends ConTelefono>(personas: P[], telefono: string, exceptoId?: string | null): P | undefined {
  const t = normalTelefono(telefono);
  if (!t) return undefined;
  return personas.find(p => p.id !== exceptoId && normalTelefono(p.telefono) === t);
}

const nombreDe = (p: ConTelefono) => [p.nombre, p.apellidos].filter(Boolean).join(' ').trim();

/** "Ese teléfono ya lo tiene MW0123 · Ana Demo." */
export function mensajeTelefonoRepetido(p: ConTelefono): string {
  const quien = [p.usuario || 'sin usuario', nombreDe(p)].filter(Boolean).join(' · ');
  return `Ese teléfono ya lo tiene otra cuenta: ${quien}. Corrige el número o revisa esa cuenta.`;
}

/** Revisión completa: regresa el mensaje de error o null si el número está libre. */
export function problemaTelefono(personas: ConTelefono[], telefono: string, exceptoId?: string | null): string | null {
  const otra = quienTieneTelefono(personas, telefono, exceptoId);
  return otra ? mensajeTelefonoRepetido(otra) : null;
}

/** Grupos de personas con el mismo número (2 o más), para corregir a mano. */
export function gruposTelefonoRepetido<P extends ConTelefono>(personas: P[]): { telefono: string; personas: P[] }[] {
  const mapa = new Map<string, P[]>();
  for (const p of personas) {
    const t = normalTelefono(p.telefono);
    if (!t) continue;
    mapa.set(t, [...(mapa.get(t) ?? []), p]);
  }
  return [...mapa.entries()]
    .filter(([, ps]) => ps.length > 1)
    .map(([telefono, ps]) => ({ telefono, personas: [...ps].sort((a, b) => String(a.fechaAlta ?? '').localeCompare(String(b.fechaAlta ?? ''))) }))
    .sort((a, b) => a.telefono.localeCompare(b.telefono));
}
