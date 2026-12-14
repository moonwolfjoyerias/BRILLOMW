// Correcciones de Administración en apartados: crédito y compras que no
// cuentan. Antes de guardar, una ventana muestra exactamente qué cambia.
import { useMemo, useState } from 'react';
import { db } from '../firebase';
import { equipoActual } from '../plataforma';
import type { PerfilUsuario } from '../sesion/perfil';
import type { Ventana } from '../apartados/modelo';
import { corregirCredito, pesos, puedeCorregirApartados, revisarCredito, textoCambioCredito } from '../apartados/correcciones';
import { AccionesModal, MarcoModal } from './Modal';

/** Ventana de confirmación: qué cambia, motivo (si se pide) y Guardar. */
export function ConfirmarCambio({ titulo, cambios, nota, pedirMotivo, motivoInicial = '', boton, onCerrar, onGuardar }: {
  titulo: string; cambios: string[]; nota?: string; pedirMotivo: boolean; motivoInicial?: string; boton: string;
  onCerrar: () => void; onGuardar: (motivo: string) => Promise<string | null>;
}) {
  const [motivo, setMotivo] = useState(motivoInicial);
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const guardar = async () => {
    if (pedirMotivo && !motivo.trim()) return setError('Escribe el motivo: queda en la bitácora.');
    setEnviando(true);
    const err = await onGuardar(motivo.trim());
    setEnviando(false);
    if (err) setError(err);
  };
  return (
    <MarcoModal titulo={titulo} onCerrar={onCerrar} enviando={enviando} sinConfirmar>
      <p className="muted small">Esto es exactamente lo que cambia:</p>
      <ul className="cambios-correccion">{cambios.map(c => <li key={c}><strong>{c}</strong></li>)}</ul>
      {nota && <p className="muted small">{nota}</p>}
      {pedirMotivo && (
        <label className="campo">Motivo (obligatorio, queda en la bitácora)
          <input value={motivo} onChange={e => setMotivo(e.target.value)} maxLength={200} placeholder="Ej. Se capturó dos veces" autoFocus />
        </label>
      )}
      {error && <p className="error" role="alert">{error}</p>}
      <AccionesModal>
        <button className="btn" onClick={onCerrar} disabled={enviando}>Regresar</button>
        <button className="btn primario" onClick={() => void guardar()} disabled={enviando || (pedirMotivo && !motivo.trim())}>{enviando ? 'Guardando…' : boton}</button>
      </AccionesModal>
    </MarcoModal>
  );
}

/** Créditos de apartados por persona, con "Corregir crédito" (solo Administración). */
export function CreditosApartados({ creditos, ventanas, perfil, onAviso }: { creditos: Record<string, number>; ventanas: Ventana[]; perfil: PerfilUsuario; onAviso: (t: string) => void }) {
  const [corrigiendo, setCorrigiendo] = useState<{ id: string; nombre: string; antes: number } | null>(null);
  const lista = useMemo(() => {
    const nombres = new Map<string, string>();
    for (const v of ventanas) if (v.usuarioId && !nombres.has(v.usuarioId)) nombres.set(v.usuarioId, v.usuarioNombre);
    return Object.entries(creditos)
      .filter(([, m]) => Number(m) > 0)
      .map(([id, m]) => ({ id, nombre: nombres.get(id) || id, monto: Number(m) }))
      .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
  }, [creditos, ventanas]);
  if (!puedeCorregirApartados(perfil)) return null;
  return (
    <details className="creditos-apartados">
      <summary>Créditos de apartados ({lista.length})</summary>
      {!lista.length ? <p className="muted small">Nadie tiene crédito guardado.</p> : (
        <ul>
          {lista.map(c => (
            <li key={c.id}>
              <span><strong>{c.nombre}</strong></span>
              <span className="monto">{pesos(c.monto)}</span>
              <button className="btn mini" onClick={() => setCorrigiendo({ id: c.id, nombre: c.nombre, antes: c.monto })}>Corregir crédito</button>
            </li>
          ))}
        </ul>
      )}
      {corrigiendo && <CorregirCredito c={corrigiendo} perfil={perfil} onCerrar={() => setCorrigiendo(null)} onListo={t => { setCorrigiendo(null); onAviso(t); }} />}
    </details>
  );
}

export function CorregirCredito({ c, perfil, onCerrar, onListo }: { c: { id: string; nombre: string; antes: number }; perfil: PerfilUsuario; onCerrar: () => void; onListo: (t: string) => void }) {
  const [monto, setMonto] = useState('');
  const [motivo, setMotivo] = useState('');
  const [revisar, setRevisar] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const nuevo = Number(monto);
  if (revisar) {
    return (
      <ConfirmarCambio
        titulo={`Corregir crédito de ${c.nombre}`}
        cambios={[textoCambioCredito(c.antes, nuevo)]}
        nota="Solo cambia el crédito de apartados. No toca saldo a favor, tickets ni existencias."
        pedirMotivo motivoInicial={motivo} boton="Guardar corrección"
        onCerrar={() => setRevisar(false)}
        onGuardar={async m => {
          const err = await corregirCredito(db, { id: c.id, nombre: c.nombre }, nuevo, m, perfil, equipoActual());
          if (!err) onListo(`Crédito de ${c.nombre} corregido: ${pesos(c.antes)} → ${pesos(nuevo)}.`);
          return err;
        }}
      />
    );
  }
  return (
    <MarcoModal titulo={`Corregir crédito de ${c.nombre}`} onCerrar={onCerrar} sinConfirmar>
      <p>Crédito de apartados ahora: <strong>{pesos(c.antes)}</strong></p>
      <label className="campo">Crédito correcto (puede ser 0)
        <input type="number" inputMode="decimal" min={0} step="0.01" value={monto} onChange={e => setMonto(e.target.value)} placeholder="0.00" autoFocus />
      </label>
      <label className="campo">Motivo (obligatorio)
        <input value={motivo} onChange={e => setMotivo(e.target.value)} maxLength={200} placeholder="Ej. El depósito ya se usó en otra ventana" />
      </label>
      {error && <p className="error" role="alert">{error}</p>}
      <AccionesModal>
        <button className="btn" onClick={onCerrar}>Cancelar</button>
        <button className="btn primario" disabled={monto === '' || !motivo.trim()} onClick={() => {
          const err = revisarCredito(perfil, c.antes, nuevo, motivo);
          if (err) return setError(err);
          setRevisar(true);
        }}>Revisar cambio</button>
      </AccionesModal>
    </MarcoModal>
  );
}
