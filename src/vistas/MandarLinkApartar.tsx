// "Mandar link para apartar" (Catálogo y Productos): a una persona que pidió
// una pieza por WhatsApp se le manda el link para apartarla ella misma y el
// tutorial. Se abre WhatsApp desde el aparato (wa.me), no desde el bot; o se
// copia el mensaje para pegarlo en el grupo.
import { useState } from 'react';
import type { Producto } from '../pagina/producto';
import { buscarPersonas, usePersonas, type Persona } from '../pagina/persona';
import { enlaceWhatsapp, mensajeLinkApartar, telefonoMexico } from '../piezasNuevas/modelo';
import { MarcoModal } from './Modal';

/** Copia al portapapeles; si el aparato no deja, lo muestra para copiarlo a mano. */
export async function copiarTexto(texto: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(texto);
    return true;
  } catch {
    window.prompt('Copia el mensaje:', texto);
    return false;
  }
}

/** Abre WhatsApp en otra ventana (computadora o tablet). */
export function abrirWhatsapp(url: string) {
  window.open(url, '_blank', 'noopener');
}

export function MandarLinkApartar({ producto, onCerrar }: { producto: Producto; onCerrar: () => void }) {
  const personas = usePersonas();
  const [q, setQ] = useState('');
  const [elegida, setElegida] = useState<Persona | null>(null);
  const [telefono, setTelefono] = useState('');
  const [copiado, setCopiado] = useState(false);
  const resultados = personas.estado === 'listo' && !elegida ? buscarPersonas(personas.personas, q) : [];
  const mensaje = mensajeLinkApartar(elegida?.nombre ?? '', producto.id);
  const tel = elegida ? elegida.telefono : telefono;
  const url = enlaceWhatsapp(tel, mensaje);

  return (
    <MarcoModal titulo="Mandar link para apartar" onCerrar={onCerrar} sinConfirmar clase="modal-amplio">
      <p className="muted">
        <strong>{producto.nombre || 'Sin nombre'}</strong> {producto.codigo ? `· ${producto.codigo}` : ''}
      </p>

      {elegida ? (
        <div className="link-apartar-persona">
          <span>
            <strong>{`${elegida.nombre} ${elegida.apellidos}`.trim()}</strong>
            <span className="muted"> · {elegida.usuario || 'sin usuario'} · {telefonoMexico(elegida.telefono) || 'sin teléfono'}</span>
          </span>
          <button type="button" className="btn mini" onClick={() => { setElegida(null); setQ(''); }}>Cambiar</button>
        </div>
      ) : (
        <>
          <label className="campo">
            <span>Buscar a la persona (nombre, usuario o teléfono)</span>
            <input value={q} onChange={e => setQ(e.target.value)} placeholder="Ej. Valeria o 444 123 4567" autoFocus />
          </label>
          {personas.estado === 'cargando' && q && <p className="muted">Buscando…</p>}
          {resultados.length > 0 && (
            <ul className="link-apartar-resultados">
              {resultados.map(p => (
                <li key={p.id}>
                  <button type="button" onClick={() => { setElegida(p); setQ(''); }}>
                    <strong>{`${p.nombre} ${p.apellidos}`.trim()}</strong>
                    <span className="muted">{p.usuario} · {p.tipo === 'lider' ? 'Líder' : 'Emprendedora'}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          <label className="campo">
            <span>O escribe su teléfono</span>
            <input inputMode="tel" value={telefono} onChange={e => setTelefono(e.target.value)} placeholder="10 dígitos" />
          </label>
        </>
      )}

      <div className="link-apartar-mensaje" aria-label="Mensaje que se va a mandar">{mensaje}</div>
      {!url && (elegida || telefono.trim()) && <p className="error" role="alert">Ese teléfono no sirve: escribe 10 dígitos de México.</p>}

      <div className="link-apartar-botones">
        <button type="button" className="btn" onClick={async () => { setCopiado(await copiarTexto(mensaje)); }}>
          {copiado ? 'Mensaje copiado ✓' : 'Copiar mensaje'}
        </button>
        <button type="button" className="btn primario" disabled={!url} onClick={() => abrirWhatsapp(url)}>
          Abrir WhatsApp
        </button>
      </div>
    </MarcoModal>
  );
}
