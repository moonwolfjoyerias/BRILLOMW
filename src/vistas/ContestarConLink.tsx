// "Contestar con link de búsqueda" (Catálogo; Staff, Encargado y Admin):
// para las preguntas del grupo de WhatsApp ("¿tienen pulseras premium para
// niño?"). BRILLO limpia la pregunta igual que la página, enseña cuántas
// piezas ve la e/l (visibles en catálogo y con existencia) con sus fotos, y
// arma el mensaje con el link /buscar?q=… Staff revisa y puede corregir las
// palabras antes de mandarlo. Solo lectura del catálogo.
import { useMemo, useRef, useState } from 'react';
import { doc, setDoc } from '../datos/firestore';
import { db } from '../firebase';
import { equipoActual } from '../plataforma';
import { PILOTO } from '../piloto';
import type { PerfilUsuario } from '../sesion/perfil';
import type { Producto } from '../pagina/producto';
import { conOrigen, nuevoRegistroActividad } from '../pagina/actividad';
import { interpretarBusqueda } from '../pagina/busquedaSinonimos';
import { MAX_BUSQUEDA, linkBusqueda, mensajeContestar, piezasQueCoinciden, textoBitacora, textoParaLink, whatsappSinNumero } from '../pagina/linkBusqueda';
import { abrirWhatsapp, copiarTexto } from './MandarLinkApartar';
import { MarcoModal } from './Modal';
import { Miniatura } from './Miniatura';

const MAX_FOTOS = 12;

export const puedeContestarConLink = (perfil: Pick<PerfilUsuario, 'rol'>) => ['staff', 'encargado', 'admin'].includes(perfil.rol);

/** Bitácora: quién contestó, con qué palabras y cuántas piezas. Nunca detiene el envío. */
async function anotarEnBitacora(perfil: PerfilUsuario, palabras: string, n: number) {
  if (PILOTO) return;
  const equipo = equipoActual();
  const r = nuevoRegistroActividad(perfil, 'catalogo', 'contestar_link_busqueda', conOrigen(textoBitacora(palabras, n), equipo), equipo);
  await setDoc(doc(db, 'auditoria', r.id), r).catch(() => undefined);
}

export function ContestarConLink({ productos, perfil, onCerrar }: { productos: Producto[]; perfil: PerfilUsuario; onCerrar: () => void }) {
  const [pregunta, setPregunta] = useState('');
  // Las palabras salen de la pregunta; si Staff las corrige, se quedan como las dejó.
  const [corregidas, setCorregidas] = useState<string | null>(null);
  const [copiado, setCopiado] = useState(false);
  const anotado = useRef<string | null>(null);

  const palabras = textoParaLink(corregidas ?? interpretarBusqueda(pregunta).texto);
  const busqueda = useMemo(() => interpretarBusqueda(palabras), [palabras]);
  const piezas = useMemo(() => piezasQueCoinciden(productos, busqueda), [productos, busqueda]);
  const n = piezas.length;
  const mensaje = palabras ? mensajeContestar(palabras, n) : '';

  async function anotar() {
    if (!palabras || anotado.current === mensaje) return;
    anotado.current = mensaje;
    await anotarEnBitacora(perfil, palabras, n);
  }

  return (
    <MarcoModal titulo="Contestar con link de búsqueda" onCerrar={onCerrar} sinConfirmar clase="modal-amplio">
      <label className="campo">
        <span>Pregunta del grupo (pégala tal cual)</span>
        <textarea
          rows={2}
          value={pregunta}
          onChange={e => { setPregunta(e.target.value); setCorregidas(null); setCopiado(false); }}
          placeholder="Ej. Pulseras premium para niño, ¿tendrán?"
          autoFocus
        />
      </label>
      <label className="campo">
        <span>Palabras que se buscan (puedes corregirlas)</span>
        <input
          value={palabras}
          maxLength={MAX_BUSQUEDA}
          onChange={e => { setCorregidas(e.target.value); setCopiado(false); }}
          placeholder="Se llenan solas con la pregunta"
        />
        <span className="muted small">Se ignoran saludos y palabras como "tienen", "hay" o "para"; cuentan los sinónimos (niño = infantil, hombre = caballero…). "y" separa piezas distintas.</span>
      </label>

      {palabras && (
        <>
          <p className={n ? 'aviso-ok' : 'aviso-sin-stock'} role="status">
            {n
              ? <><strong>{n} {n === 1 ? 'pieza' : 'piezas'}</strong> {n === 1 ? 'visible' : 'visibles'} en catálogo y con existencia. {n === 1 ? 'Revísala' : 'Revísalas'} antes de mandar.</>
              : <>Ninguna pieza visible en catálogo y con existencia coincide. El link las lleva a pedirlo en su lista de deseos.</>}
          </p>
          {n > 0 && (
            <ul className="contestar-piezas">
              {piezas.slice(0, MAX_FOTOS).map(p => (
                <li key={p.id}>
                  <Miniatura producto={p} className="contestar-foto" alt={p.nombre} />
                  <span className="small">{p.nombre}</span>
                </li>
              ))}
              {n > MAX_FOTOS && <li className="contestar-mas muted small">y {n - MAX_FOTOS} más</li>}
            </ul>
          )}
          <div className="link-apartar-mensaje" aria-label="Mensaje que se va a mandar">{mensaje}</div>
          <p className="muted small">Link: <a href={linkBusqueda(palabras)} target="_blank" rel="noreferrer">{linkBusqueda(palabras)}</a></p>
          <div className="link-apartar-botones">
            <button type="button" className="btn" onClick={async () => { setCopiado(await copiarTexto(mensaje)); void anotar(); }}>
              {copiado ? 'Mensaje copiado ✓' : 'Copiar mensaje'}
            </button>
            <button type="button" className="btn primario" onClick={() => { abrirWhatsapp(whatsappSinNumero(mensaje)); void anotar(); }}>
              Abrir WhatsApp
            </button>
          </div>
        </>
      )}
    </MarcoModal>
  );
}
