// Emprendedoras y Líderes → "Crear cuentas de Mayoreo sin alta" (solo
// Administración). Quien compró como "Mayoreo sin alta" recibe su cuenta,
// debajo de la líder que se elija (obligatoria), y sus compras se ligan a la
// cuenta y cuentan para el Plan MW en su fecha original. Antes de crear o
// ligar hay una vista previa obligatoria con el rango y la comisión antes y
// después, de ella y de su línea hacia arriba. Nunca cambia pagos ya
// registrados: si un mes pagado cambia, solo se muestra la diferencia.
import { useMemo, useRef, useState } from 'react';
import { app, db } from '../firebase';
import { equipoActual } from '../plataforma';
import type { PerfilUsuario } from '../sesion/perfil';
import { nombreCompletoPersona, type PersonaAdmin } from '../personas/modelo';
import { etiquetaMes, type Miembro } from '../arbol/modelo';
import { crearAccesoCon } from '../sesion/crearAcceso';
import { descargarXlsx } from '../exportar/xlsx';
import { agruparSinAlta, resumenPorMes, simularPlan, type GrupoSinAlta, type MesLigado, type MesPlan } from '../personas/sinAlta';
import { crearCuentaSinAlta, ligarVentas, useVentasSinAlta, type CuentaSinAltaCreada } from '../personas/accionesSinAlta';
import { AccionesModal, MarcoModal } from './Modal';

const crearAcceso = crearAccesoCon(app);
const MXN = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' });
const $ = (n: number) => MXN.format(n);
const fecha = (f: string) => (f ? new Date(`${f}T12:00:00Z`).toLocaleDateString('es-MX', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) : '—');
const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
const hoyMes = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Mexico_City' }).slice(0, 7);

/** Lo elegido por persona. */
interface Eleccion { incluir: boolean; nombre: string; liderId: string }

/** Botón (solo Administración) y su ventana. */
export function BotonCuentasSinAlta({ perfil, personas, miembros }: { perfil: PerfilUsuario; personas: PersonaAdmin[]; miembros: Miembro[] | null }) {
  const [abierto, setAbierto] = useState(false);
  const ventas = useVentasSinAlta(db, perfil.rol === 'admin');
  const grupos = useMemo(() => (Array.isArray(ventas) ? agruparSinAlta(ventas, personas.map(p => ({ id: p.id, nombre: nombreCompletoPersona(p), usuario: p.usuario, telefono: p.telefono, tipo: p.tipo, estado: p.estado }))) : []), [ventas, personas]);
  if (perfil.rol !== 'admin' || !grupos.length) return null;
  return (
    <>
      <button className="btn" onClick={() => setAbierto(true)}>Crear cuentas de Mayoreo sin alta ({grupos.length})</button>
      {abierto && <ModalSinAlta perfil={perfil} personas={personas} miembros={miembros} grupos={grupos} onCerrar={() => setAbierto(false)} />}
    </>
  );
}

export function ModalSinAlta({ perfil, personas, miembros, grupos, onCerrar }: { perfil: PerfilUsuario; personas: PersonaAdmin[]; miembros: Miembro[] | null; grupos: GrupoSinAlta[]; onCerrar: () => void }) {
  const [eleccion, setEleccion] = useState<Record<string, Eleccion>>(() =>
    Object.fromEntries(grupos.map(g => [g.clave, { incluir: !g.revisar && !g.cuenta, nombre: g.nombre, liderId: '' }])));
  const [paso, setPaso] = useState<'lista' | 'vista' | 'trabajando' | 'listo'>('lista');
  const [avance, setAvance] = useState('');
  const [creadas, setCreadas] = useState<CuentaSinAltaCreada[]>([]);
  const [informe, setInforme] = useState<string[]>([]);
  const parar = useRef(false);
  const lideres = useMemo(() => personas.filter(p => p.tipo === 'lider' && p.estado !== 'baja'), [personas]);
  const enArbol = (personaId: string) => !!miembros?.some(m => m.portalPersonaId === personaId);
  const cambiar = (clave: string, c: Partial<Eleccion>) => setEleccion(e => ({ ...e, [clave]: { ...e[clave], ...c } }));

  const incluidas = grupos.filter(g => eleccion[g.clave]?.incluir);
  const faltan = incluidas.filter(g => !g.cuenta && (!eleccion[g.clave].liderId || !eleccion[g.clave].nombre.trim() || !enArbol(eleccion[g.clave].liderId)));
  const nuevas = incluidas.filter(g => !g.cuenta).length;
  const comprasALigar = incluidas.reduce((s, g) => s + g.compras, 0);

  async function confirmar() {
    setPaso('trabajando');
    parar.current = false;
    const lista = [...personas];
    const notas: string[] = [];
    let i = 0;
    for (const g of incluidas) {
      if (parar.current) { notas.push('Se detuvo: las demás no se tocaron.'); break; }
      i++;
      const e = eleccion[g.clave];
      setAvance(`${g.cuenta ? 'Ligando' : 'Creando'} ${i} de ${incluidas.length}: ${e.nombre}`);
      if (g.cuenta) {
        const r = await ligarVentas(db, g.folios, { id: g.cuenta.id, nombre: g.cuenta.nombre, usuario: g.cuenta.usuario, tipo: g.cuenta.tipo }, perfil, equipoActual());
        notas.push(`${g.cuenta.nombre}: ${r.ligadas.length} compra${r.ligadas.length === 1 ? '' : 's'} ligada${r.ligadas.length === 1 ? '' : 's'}.${r.errores.length ? ` Errores: ${r.errores.join('; ')}` : ''}`);
        continue;
      }
      const r = await crearCuentaSinAlta(db, crearAcceso, { nombre: e.nombre, telefono: g.telefono, liderId: e.liderId, folios: g.folios }, lista, perfil, equipoActual());
      if (!r.ok) { notas.push(`${e.nombre}: no se creó. ${r.error}`); continue; }
      lista.push({ ...lista[0], id: `nueva-${i}`, usuario: r.cuenta.usuario, telefono: g.telefono, correo: '' } as PersonaAdmin);
      setCreadas(c => [...c, r.cuenta]);
      notas.push(`${r.cuenta.nombre}: cuenta ${r.cuenta.usuario}, debajo de ${r.cuenta.lider}; ${r.ligar.ligadas.length} compra${r.ligar.ligadas.length === 1 ? '' : 's'} ligada${r.ligar.ligadas.length === 1 ? '' : 's'}.${r.ligar.errores.length ? ` Errores: ${r.ligar.errores.join('; ')}` : ''}`);
    }
    setInforme(notas);
    setAvance('');
    setPaso('listo');
  }

  const descargar = () =>
    descargarXlsx({
      nombre: 'Cuentas',
      columnas: [{ titulo: 'Nombre', ancho: 34 }, { titulo: 'Teléfono', ancho: 14 }, { titulo: 'Usuario', ancho: 12 }, { titulo: 'Contraseña', ancho: 16 }, { titulo: 'Líder', ancho: 34 }],
      filas: creadas.map(c => [c.nombre, c.telefono, c.usuario, c.password, c.lider])
    }, 'cuentas-mayoreo-sin-alta');

  return (
    <MarcoModal titulo="Crear cuentas de Mayoreo sin alta" onCerrar={() => (paso === 'trabajando' ? (parar.current = true) : onCerrar())} sinConfirmar clase="modal-amplio">
      {paso === 'lista' && (
        <>
          <p className="muted">
            Quien compró como "Mayoreo sin alta" (mismo teléfono = misma persona). Elige a su <strong>líder</strong> (obligatoria): la cuenta nueva queda en el árbol directamente debajo de ella.
            Sus compras se ligan a la cuenta y cuentan para el Plan MW en su fecha original (las de noviembre se ligan, pero no cuentan).
          </p>
          <div className="tabla-scroll">
            <table className="tabla tabla-sin-alta">
              <thead><tr><th /><th>Nombre</th><th>Teléfono</th><th className="num">Compras</th><th className="num">Total</th><th>Última</th><th>Líder</th></tr></thead>
              <tbody>
                {grupos.map(g => {
                  const e = eleccion[g.clave];
                  return (
                    <tr key={g.clave} className={g.revisar ? 'fila-revisar' : ''}>
                      <td>{!g.cuenta && <input type="checkbox" aria-label={`Incluir a ${g.nombre}`} checked={e.incluir} onChange={x => cambiar(g.clave, { incluir: x.target.checked })} />}</td>
                      <td>
                        {g.cuenta ? <strong>{g.nombre}</strong> : <input value={e.nombre} onChange={x => cambiar(g.clave, { nombre: x.target.value })} aria-label="Nombre" />}
                        <span className="muted small bloque">Tickets: {g.folios.join(', ')}</span>
                        {g.revisar && <span className="chip pendiente bloque">Revisar: {g.revisar}</span>}
                      </td>
                      <td className="mono">{g.telefono || '—'}</td>
                      <td className="num">{g.compras}</td>
                      <td className="num">{$(g.total)}</td>
                      <td>{fecha(g.ultima)}</td>
                      <td>
                        {g.cuenta ? (
                          <span className="small">Ya tiene cuenta: <strong>{g.cuenta.nombre}</strong> ({g.cuenta.usuario || 'sin usuario'}). No se crea otra.
                            <label className="bloque"><input type="checkbox" checked={e.incluir} onChange={x => cambiar(g.clave, { incluir: x.target.checked })} /> Ligar sus compras a esa cuenta</label>
                          </span>
                        ) : (
                          <ElegirLider lideres={lideres} valor={e.liderId} enArbol={enArbol} onElegir={id => cambiar(g.clave, { liderId: id })} />
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {faltan.length > 0 && <p className="error" role="alert">Falta elegir líder (o el nombre) de: {faltan.map(g => eleccion[g.clave].nombre || g.telefono).join(', ')}. Sin líder no se crea la cuenta; la líder debe estar en el árbol.</p>}
          <AccionesModal>
            <button className="btn" onClick={onCerrar}>Cerrar</button>
            <button className="btn primario" disabled={!incluidas.length || faltan.length > 0 || !miembros} onClick={() => setPaso('vista')}>Ver vista previa ({incluidas.length})</button>
          </AccionesModal>
        </>
      )}

      {paso === 'vista' && miembros && (
        <VistaPrevia grupos={incluidas} eleccion={eleccion} personas={personas} miembros={miembros} perfil={perfil}
          pie={(
            <AccionesModal>
              <button className="btn" onClick={() => setPaso('lista')}>Regresar</button>
              <button className="btn primario" onClick={() => void confirmar()}>
                Confirmar: {nuevas ? `crear ${nuevas} cuenta${nuevas === 1 ? '' : 's'} y ` : ''}ligar {comprasALigar} compra{comprasALigar === 1 ? '' : 's'}
              </button>
            </AccionesModal>
          )}
        />
      )}

      {paso === 'trabajando' && (
        <>
          <p role="status"><strong>{avance}</strong></p>
          <p className="muted small">Si una persona falla, se sigue con las demás y se avisa al final.</p>
          <AccionesModal><button className="btn" onClick={() => (parar.current = true)}>Detener</button></AccionesModal>
        </>
      )}

      {paso === 'listo' && (
        <>
          <ul className="lineas">{informe.map((t, k) => <li key={k} className="linea">{t}</li>)}</ul>
          <AccionesModal>
            <button className="btn" onClick={onCerrar}>Cerrar</button>
            {creadas.length > 0 && <button className="btn primario" onClick={descargar}>Descargar Excel ({creadas.length})</button>}
          </AccionesModal>
        </>
      )}
    </MarcoModal>
  );
}

function ElegirLider({ lideres, valor, enArbol, onElegir }: { lideres: PersonaAdmin[]; valor: string; enArbol: (id: string) => boolean; onElegir: (id: string) => void }) {
  const [q, setQ] = useState('');
  const elegida = lideres.find(l => l.id === valor);
  if (elegida) {
    return (
      <span className="en-linea">
        <span className="small"><strong>{nombreCompletoPersona(elegida)}</strong> {elegida.usuario}{!enArbol(elegida.id) && <span className="error bloque">No está en el árbol: elige otra o agrégala primero.</span>}</span>
        <button type="button" className="btn mini" onClick={() => onElegir('')}>Cambiar</button>
      </span>
    );
  }
  const t = norm(q);
  const opciones = t ? lideres.filter(l => norm(`${nombreCompletoPersona(l)} ${l.usuario}`).includes(t)).slice(0, 6) : [];
  return (
    <div className="elegir-lider">
      <input type="search" value={q} onChange={e => setQ(e.target.value)} placeholder="Buscar líder por nombre o usuario" aria-label="Buscar líder" />
      {opciones.map(l => <button type="button" key={l.id} className="btn mini" onClick={() => { onElegir(l.id); setQ(''); }}>{nombreCompletoPersona(l)} · {l.usuario}</button>)}
      {t && !opciones.length && <span className="muted small">Ninguna líder activa con ese nombre o usuario.</span>}
    </div>
  );
}

/** Vista previa: por persona, lo que se liga por mes y el Plan MW antes y después de ella y su línea. */
export function VistaPrevia({ grupos, eleccion, personas, miembros, perfil, pie }: {
  grupos: GrupoSinAlta[]; eleccion: Record<string, Eleccion>; personas: PersonaAdmin[]; miembros: Miembro[]; perfil: PerfilUsuario; pie: React.ReactNode;
}) {
  const tarjetas = useMemo(() => {
    let arbol = miembros;
    const ahora = new Date().toISOString();
    const hasta = hoyMes();
    return grupos.map(g => {
      const e = eleccion[g.clave];
      const lider = personas.find(p => p.id === e.liderId);
      const destinoCuenta = g.cuenta
        ? { id: g.cuenta.id, nombre: g.cuenta.nombre, usuario: g.cuenta.usuario, tipo: g.cuenta.tipo }
        : { id: `vista-${g.clave}`, nombre: e.nombre.trim(), usuario: '', tipo: 'emprendedora' as const };
      const meses: MesLigado[] = resumenPorMes(g.ventas, destinoCuenta, perfil, ahora);
      const yaEnArbol = g.cuenta ? arbol.find(m => m.portalPersonaId === g.cuenta!.id) : null;
      const liderMiembro = lider ? arbol.find(m => m.portalPersonaId === lider.id) : null;
      const sim = yaEnArbol
        ? simularPlan(arbol, { miembroId: yaEnArbol.id }, meses, hasta)
        : liderMiembro
          ? simularPlan(arbol, { liderMiembroId: liderMiembro.id, personaId: destinoCuenta.id, nombre: destinoCuenta.nombre, usuario: '' }, meses, hasta)
          : { meses: [] as MesPlan[], despues: arbol };
      arbol = sim.despues; // la siguiente persona parte de cómo quedó esta
      return { g, e, lider, meses, plan: sim.meses, sinArbol: !!g.cuenta && !yaEnArbol };
    });
  }, [grupos, eleccion, personas, miembros, perfil]);
  const pagados = tarjetas.some(t => t.plan.some(m => m.personas.some(p => p.pagado && (p.comisionAntes !== p.comisionDespues || p.rangoAntes !== p.rangoDespues))));

  return (
    <div className="vista-sin-alta">
      <p className="muted">Revisa antes de confirmar. Nada se guarda hasta que presiones <strong>Confirmar</strong>.</p>
      {pagados && <p className="error" role="alert">Hay meses ya pagados que cambian (en rojo). No se modifica ningún pago registrado: solo se muestra la diferencia.</p>}
      {tarjetas.map(({ g, e, lider, meses, plan, sinArbol }) => (
        <section key={g.clave} className="tarjeta-caja vista-persona">
          <h3>{g.cuenta ? g.cuenta.nombre : e.nombre} <span className="muted small">{g.telefono}</span></h3>
          <p className="small">{g.cuenta ? `Ya tiene cuenta (${g.cuenta.usuario || 'sin usuario'}): se ligan sus compras.` : `Cuenta nueva, Emprendedora, directamente debajo de ${lider ? nombreCompletoPersona(lider) : '—'}.`}</p>
          {sinArbol && <p className="aviso-pendiente small">Su cuenta no está en el árbol: sus compras se ligan, pero el Plan MW no cambia hasta que esté en el árbol.</p>}
          <table className="tabla">
            <thead><tr><th>Mes</th><th className="num">Compras</th><th className="num">Total de tickets</th><th className="num">Cuenta para Plan MW</th></tr></thead>
            <tbody>
              {meses.map(m => (
                <tr key={m.mk}>
                  <td>{etiquetaMes(m.mk)}</td>
                  <td className="num">{m.compras}</td>
                  <td className="num">{$(m.total)}</td>
                  <td className="num">{m.cuentaEnPlan ? $(m.cuenta) : <span className="muted small">Se liga, no cuenta (mes antes de BRILLO)</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {plan.length > 0 && (
            <div className="tabla-scroll">
              <table className="tabla tabla-plan-previa">
                <thead><tr><th>Mes</th><th>Persona</th><th>Rango antes → después</th><th className="num">Comisión antes → después</th></tr></thead>
                <tbody>
                  {plan.flatMap(m => m.personas.map((p, k) => {
                    const cambia = p.rangoAntes !== p.rangoDespues || p.comisionAntes !== p.comisionDespues;
                    return (
                      <tr key={`${m.mk}-${p.miembroId}`} className={[p.pagado && cambia ? 'mes-pagado' : '', cambia ? 'cambia' : ''].join(' ')}>
                        <td>{k === 0 ? etiquetaMes(m.mk) : ''}</td>
                        <td>{p.nombre}{p.esElla ? ' (ella)' : ''}</td>
                        <td>{p.rangoAntes}{p.rangoAntes !== p.rangoDespues ? <> → <strong>{p.rangoDespues}</strong></> : ''}</td>
                        <td className="num">
                          {$(p.comisionAntes)}{p.comisionAntes !== p.comisionDespues ? <> → <strong>{$(p.comisionDespues)}</strong></> : ''}
                          {p.pagado && cambia && <span className="bloque small">Ya pagado: diferencia {$(p.comisionDespues - p.comisionAntes)} (no se cambia el pago)</span>}
                        </td>
                      </tr>
                    );
                  }))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      ))}
      {pie}
    </div>
  );
}
