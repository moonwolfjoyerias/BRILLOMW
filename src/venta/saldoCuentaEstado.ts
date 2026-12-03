// Estado de "¿el saldo a favor cuenta para comisiones?" (sin dependencias,
// para que lo lean los modelos de compras sin ciclos). Ver saldoCuenta.ts.
let global = true;

/** Lo general: ¿el saldo a favor cuenta? (por omisión sí) */
export const saldoCuentaGlobal = () => global;
export const fijarGlobalLocal = (v: boolean) => { global = v; };
/** En un ticket: lo que diga el ticket o, si no dice nada, lo general. */
export const saldoCuentaEn = (v: { saldoCuenta?: boolean | null }) => (typeof v.saldoCuenta === 'boolean' ? v.saldoCuenta : global);
