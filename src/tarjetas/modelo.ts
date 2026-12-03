// Tarjetas de regalo de MW Joyería: 100% digitales. Administración las crea
// con un crédito; la persona (público general o e/l) recibe un enlace a una
// página bonita con su QR y su balance. En la caja se escanea el QR (o se
// escribe el código) y se paga con ella, una o varias veces hasta que se acabe.
//
//   tarjetasRegalo/{CODIGO}            la tarjeta (lectura pública por código)
//   tarjetasRegaloMovimientos/{id}     carga, uso, devolución o ajuste
//
// Pagar con tarjeta de regalo no es dinero que entra (el dinero entró cuando
// se vendió la tarjeta), igual que el saldo a favor.

export const COL_TARJETAS = 'tarjetasRegalo';
export const COL_MOV_TARJETAS = 'tarjetasRegaloMovimientos';
export const METODO_TARJETA = 'tarjeta_regalo';
/** Página pública de la tarjeta (en la página de MW). */
export const URL_TARJETA = 'https://mwjoyeriayaccesorios.com/tarjeta-regalo.html';

export interface TarjetaRegalo {
  codigo: string;
  para: string;
  /** Si es de una e/l (opcional). */
  personaId: string | null;
  saldoInicial: number;
  saldo: number;
  /** AAAA-MM-DD, o null si no vence. */
  venceEl: string | null;
  activa: boolean;
  creadaEn: string;
  creadaPor: string;
  actualizadoEn: string;
}

export interface MovimientoTarjeta {
  id: string;
  codigo: string;
  tipo: 'carga' | 'uso' | 'devolucion' | 'ajuste';
  monto: number;
  folio: string | null;
  nota: string;
  fecha: string;
  por: string;
}

// Sin letras que se confunden (0/O, 1/I/L).
const LETRAS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

/** Código nuevo, difícil de adivinar: MW + 10 caracteres. */
export function nuevoCodigo(azar: (n: number) => number = n => Math.floor(Math.random() * n)): string {
  let c = 'MW';
  for (let i = 0; i < 10; i++) c += LETRAS[azar(LETRAS.length)];
  return c;
}

/** Para mostrar: MW-XXXXX-XXXXX. */
export const codigoBonito = (c: string) => (c.length === 12 ? `${c.slice(0, 2)}-${c.slice(2, 7)}-${c.slice(7)}` : c);

/** El código de lo que se escaneó o escribió (el enlace del QR, el código con guiones o espacios…). */
export function leerCodigo(texto: string): string {
  const t = String(texto || '').trim();
  const enUrl = /[?&]c=([A-Za-z0-9-]+)/.exec(t);
  return (enUrl ? enUrl[1] : t).toUpperCase().replace(/[^A-Z0-9]/g, '');
}

export const enlaceTarjeta = (codigo: string) => `${URL_TARJETA}?c=${encodeURIComponent(codigo)}`;

/** ¿Se puede usar hoy? null si sí; si no, por qué. */
export function problemaTarjeta(t: Pick<TarjetaRegalo, 'activa' | 'venceEl' | 'saldo'> | null, monto: number, hoy: string): string | null {
  if (!t) return 'No existe una tarjeta de regalo con ese código.';
  if (!t.activa) return 'Esa tarjeta de regalo está desactivada.';
  if (t.venceEl && t.venceEl < hoy) return `Esa tarjeta de regalo venció el ${t.venceEl}.`;
  if (monto > t.saldo + 0.001) return `Esa tarjeta solo tiene $${t.saldo.toFixed(2)}.`;
  return null;
}

export function normalizarTarjeta(id: string, d: Record<string, unknown>): TarjetaRegalo {
  return {
    codigo: id,
    para: String(d.para ?? ''),
    personaId: d.personaId ? String(d.personaId) : null,
    saldoInicial: Number(d.saldoInicial) || 0,
    saldo: Number(d.saldo) || 0,
    venceEl: d.venceEl ? String(d.venceEl) : null,
    activa: d.activa !== false,
    creadaEn: String(d.creadaEn ?? ''),
    creadaPor: String(d.creadaPor ?? ''),
    actualizadoEn: String(d.actualizadoEn ?? '')
  };
}
