// "Ver diferencias con las cuentas" (solo Administración): dónde la líder
// del árbol del Plan MW no es la de la cuenta, qué cambiaría al igualar, y
// "Igualar marcadas" (con respaldo para deshacer). Manda la cuenta; sin
// líder en la cuenta = líder por omisión. Ver arbol/igualarConCuentas.ts.
import { useEffect, useMemo, useState } from 'react';
import { db } from '../firebase';
import { equipoActual } from '../plataforma';
import type { PerfilUsuario } from '../sesion/perfil';
import { AccionesModal, MarcoModal, useEnvio } from './Modal';
import { descargarXlsx } from '../exportar/xlsx';
import { etiquetaMes, mesAnterior, type Miembro } from '../arbol/modelo';
import { mesTiendaHoy } from '../compras/sincronizar';
import { diferenciasArbolCuentas, efectoIgualar, hojaDiferencias, lideresParaElegir, planIgualar, ponerATodas, textoLiderElegible, TEXTO_MOTIVO, type CuentaParaIgualar, type Ediciones, type FilaPlan, type MotivoDiferencia } from '../arbol/igualarConCuentas';
import { deshacerIgualado, igualarConRespaldo, type CambioCuenta } from '../arbol/igualarGuardar';
import { mxn } from './ArbolDetalle';
import { contenidoRespaldo, descargarArchivo, nombreRespaldo } from '../arbol/soloCuentas';

const n = (x: number) => x.toLocaleString('es-MX');

/** Aviso arriba de Personas del árbol: "Hay N diferencias con las cuentas · Ver diferencias". */
export function AvisoDiferencias({ miembros, personas, liderPorOmisionId, perfil }: { miembros: Miembro[]; personas: CuentaParaIgualar[]; liderPorOmisionId: string | null; perfil: PerfilUsuario }) {
  const [abierta, setAbierta] = useState(false);
  const r = useMemo(() => diferenciasArbolCuentas(miembros, personas, liderPorOmisionId), [miembros, personas, liderPorOmisionId]);
  if (perfil.rol !== 'admin') return null;
  const total = r.diferencias.length;
  return (
    <>
      <div className={total ? 'aviso-pendiente diferencias-cuentas' : 'muted small diferencias-cuentas'}>
        {total ? <><strong>Hay {n(total)} {total === 1 ? 'diferencia' : 'diferencias'} con las cuentas</strong> · </> : 'El árbol y las cuentas coinciden · '}
        <button type="button" className="link" onClick={() => setAbierta(true)}>Ver diferencias con las cuentas</button>
      </div>
      {abierta && <DiferenciasCuentas miembros={miembros} personas={personas} liderPorOmisionId={liderPorOmisionId} perfil={perfil} onCerrar={() => setAbierta(false)} />}
    </>
  );
}

type Filtro = '' | MotivoDiferencia;

/** Buscador de líder (nombre o código): escribe y elige de la lista. */
export function ElegirLider({ lideres, valor, onElegir, etiqueta, id }: { lideres: Miembro[]; valor: Miembro | null; onElegir: (m: Miembro) => void; etiqueta: string; id: string }) {
  const [texto, setTexto] = useState(valor ? textoLiderElegible(valor) : '');
  useEffect(() => { setTexto(valor ? textoLiderElegible(valor) : ''); }, [valor]);
  const lista = `lideres-${id}`;
  return (
    <>
      <input className="elegir-lider" type="search" list={lista} aria-label={etiqueta} placeholder="Busca líder por nombre o código" value={texto}
        onChange={e => {
          setTexto(e.target.value);
          const m = lideres.find(l => textoLiderElegible(l) === e.target.value);
          if (m) onElegir(m);
        }} />
      <datalist id={lista}>{lideres.map(l => <option key={l.id} value={textoLiderElegible(l)} />)}</datalist>
    </>
  );
}

export function DiferenciasCuentas({ miembros, personas, liderPorOmisionId, perfil, onCerrar }: { miembros: Miembro[]; personas: CuentaParaIgualar[]; liderPorOmisionId: string | null; perfil: PerfilUsuario; onCerrar: () => void }) {
  const [ediciones, setEdiciones] = useState<Ediciones>(() => new Map());
  const plan = useMemo(() => planIgualar(miembros, personas, liderPorOmisionId, ediciones), [miembros, personas, liderPorOmisionId, ediciones]);
  const lideres = useMemo(() => lideresParaElegir(miembros, personas, liderPorOmisionId), [miembros, personas, liderPorOmisionId]);
  const [marcadas, setMarcadas] = useState<Set<string>>(() => new Set(planIgualar(miembros, personas, liderPorOmisionId).filter(d => d.movible).map(d => d.miembro.id)));
  const [filtro, setFiltro] = useState<Filtro>('');
  const [grupo, setGrupo] = useState<Miembro | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [respaldo, setRespaldo] = useState<string | null>(null);
  const { enviando, error, setError, enviar } = useEnvio();
  const mk = mesTiendaHoy();
  const meses = [mk, mesAnterior(mk)];
  const elegidas = useMemo(() => plan.filter(d => d.movible && marcadas.has(d.miembro.id)), [plan, marcadas]);
  const ids = useMemo(() => elegidas.map(d => d.miembro.id), [elegidas]);
  const edicionesMarcadas = useMemo(() => new Map([...ediciones].filter(([id]) => ids.includes(id))), [ediciones, ids]);
  const efecto = useMemo(() => efectoIgualar(miembros, personas, liderPorOmisionId, ids, meses, edicionesMarcadas), [miembros, personas, liderPorOmisionId, ids, mk, edicionesMarcadas]); // eslint-disable-line react-hooks/exhaustive-deps
  const nombrePersona = (id: string | null) => (id ? personas.find(x => x.id === id)?.nombre || miembros.find(m => m.portalPersonaId === id)?.fullName || id : 'sin líder');
  const nombreCuenta = (id: string | null) => {
    const p = id ? personas.find(x => x.id === id) : null;
    return p?.nombre ? `${p.nombre} (no está en el árbol)` : id ? 'Su líder no está en el árbol' : 'Sin líder';
  };
  const omision = liderPorOmisionId ? miembros.find(m => m.portalPersonaId === liderPorOmisionId) : undefined;
  const sinLider = plan.filter(d => d.movible && !d.liderArbolHoy);
  const distinta = plan.filter(d => d.movible && d.liderArbolHoy);
  const noSe = plan.filter(d => !d.movible);
  const vista = filtro ? plan.filter(d => d.motivo === filtro) : plan;
  const alternar = (id: string) => setMarcadas(s => { const x = new Set(s); if (x.has(id)) x.delete(id); else x.add(id); return x; });
  const editar = (id: string, lider: Miembro) => {
    const nuevas = new Map(ediciones).set(id, lider.id);
    setEdiciones(nuevas);
    // Si con esa líder ya se puede mover, queda marcada.
    if (planIgualar(miembros, personas, liderPorOmisionId, nuevas).find(d => d.miembro.id === id)?.movible) setMarcadas(s => new Set(s).add(id));
  };
  const regresar = (id: string) => { const x = new Map(ediciones); x.delete(id); setEdiciones(x); };
  const cambiosCuenta: CambioCuenta[] = elegidas.filter(d => d.cuentaCambia).map(d => ({
    ...d.cuentaCambia!, nombre: d.miembro.fullName, antesNombre: nombrePersona(d.cuentaCambia!.antes), despuesNombre: d.liderElegido?.fullName ?? nombrePersona(d.cuentaCambia!.despues)
  }));
  const seMueven = elegidas.filter(d => (d.liderElegido?.id ?? null) !== (d.liderArbolHoy?.id ?? null)).length;

  const igualar = () => {
    if (!window.confirm(`Se moverán ${n(seMueven)} ${seMueven === 1 ? 'persona' : 'personas'} en el árbol y se cambiará la líder de ${n(cambiosCuenta.length)} ${cambiosCuenta.length === 1 ? 'cuenta' : 'cuentas'}. Se guarda un respaldo para poder deshacer. No cambia puntos ni compras. ¿Seguir?`)) return;
    void enviar(async () => {
      // Como los otros respaldos del árbol: también se baja el archivo (si no se puede, no se mueve a nadie).
      try { descargarArchivo(nombreRespaldo(), contenidoRespaldo(miembros)); } catch { return 'No se pudo descargar el respaldo del árbol. No se movió a nadie.'; }
      const res = await igualarConRespaldo({ db, miembros, personas, liderPorOmisionId, ids, perfil, equipo: equipoActual(), ediciones: edicionesMarcadas, cuentas: cambiosCuenta });
      if (!res.ok) return res.error;
      setRespaldo(res.respaldoId);
      setEdiciones(new Map());
      setAviso(`Listo: ${n(res.resultado.movidas.length)} movidas en el árbol${res.cuentas ? ` y ${n(res.cuentas)} cuenta(s) con líder cambiada` : ''}.${res.resultado.saltadas.length ? ` Se saltaron ${res.resultado.saltadas.length}: ${res.resultado.saltadas.map(s => `${s.nombre} (${s.motivo})`).join(', ')}.` : ''}`);
      return null;
    });
  };
  const deshacer = () => {
    if (!respaldo || !window.confirm('¿Deshacer? Cada persona movida regresa a la líder que tenía antes, en el árbol y en su cuenta.')) return;
    void enviar(async () => {
      const res = await deshacerIgualado(db, respaldo, perfil, equipoActual());
      if (!res.ok) return res.error;
      setRespaldo(null);
      setAviso(`Se deshizo: ${n(res.regresadas)} regresaron a su líder anterior en el árbol${res.cuentas ? ` y ${n(res.cuentas)} cuenta(s) a su líder de antes` : ''}.`);
      return null;
    });
  };

  return (
    <MarcoModal titulo="Diferencias con las cuentas" onCerrar={onCerrar} clase="modal-amplio diferencias-cuentas-modal" sinConfirmar>
      <p className="muted small">Cuenta y árbol quedan con la MISMA líder. Por omisión va la de su cuenta (o la líder por omisión{omision ? `, ${omision.fullName}` : ''}, si la cuenta no tiene); si eliges otra, también cambia la líder de su cuenta. No se tocan puntos ni compras; las personas sin cuenta y las de baja no se mueven.</p>
      {aviso && <p className="aviso-ok" role="status">{aviso} {respaldo && <button type="button" className="btn mini" disabled={enviando} onClick={deshacer}>Deshacer</button>}</p>}
      {!plan.length ? (
        <p className="aviso-ok">El árbol y las cuentas ya coinciden.</p>
      ) : (
        <>
          <dl className="resumen-mudanza contadores-personas">
            <div><dt>Sin líder en el árbol</dt><dd>{n(sinLider.length)}</dd><span className="muted small">pasan a su líder de la cuenta{omision ? ` / a ${omision.fullName}` : ''}</span></div>
            <div><dt>Con líder distinta</dt><dd>{n(distinta.length)}</dd></div>
            <div><dt>No se pueden mover</dt><dd className="texto-alerta">{n(noSe.length)}</dd><span className="muted small">líder fuera del árbol o ciclo</span></div>
          </dl>
          <div className="filtros-estadisticas no-fija">
            <label className="campo"><span>Motivo</span>
              <select value={filtro} onChange={e => setFiltro(e.target.value as Filtro)}>
                <option value="">Todos ({n(plan.length)})</option>
                {(Object.keys(TEXTO_MOTIVO) as MotivoDiferencia[]).map(k => {
                  const c = plan.filter(d => d.motivo === k).length;
                  return c ? <option key={k} value={k}>{TEXTO_MOTIVO[k]} ({n(c)})</option> : null;
                })}
              </select>
            </label>
            <div className="muted small arbol-meta"><span>{n(ids.length)} marcadas</span></div>
          </div>
          <div className="poner-a-todas">
              <span className="small">Poner a todas las marcadas con:</span>
              <div className="acciones izquierda sin-margen">
                <ElegirLider id="grupo" lideres={lideres} valor={grupo} onElegir={setGrupo} etiqueta="Líder para todas las marcadas" />
                <button type="button" className="btn" disabled={!grupo || !marcadas.size} onClick={() => {
                  if (!grupo) return;
                  const marcadasIds = plan.filter(d => marcadas.has(d.miembro.id)).map(d => d.miembro.id);
                  setEdiciones(ponerATodas(ediciones, marcadasIds, grupo.id));
                  setError(null);
                }}>Poner</button>
              </div>
            </div>
          <div className="tabla-desplazable">
            <table className="tabla">
              <thead><tr><th></th><th>Persona</th><th>Líder en el árbol hoy</th><th>Líder que va a quedar</th><th>Nivel</th><th>Equipo que se mueve con ella</th></tr></thead>
              <tbody>
                {vista.map((d: FilaPlan) => (
                  <tr key={d.miembro.id} className={d.movible ? (d.editada ? 'fila-editada' : '') : 'fila-sin-coincidir'}>
                    <td><input type="checkbox" aria-label={`Igualar a ${d.miembro.fullName}`} disabled={!d.movible} checked={d.movible && marcadas.has(d.miembro.id)} onChange={() => alternar(d.miembro.id)} /></td>
                    <td><strong>{d.miembro.fullName}</strong>{d.miembro.clientCode ? <span className="mono muted small"> {d.miembro.clientCode}</span> : null}<span className="muted small bloque">{TEXTO_MOTIVO[d.motivo]}</span></td>
                    <td>{d.liderArbolHoy?.fullName ?? <span className="muted">Sin líder</span>}</td>
                    <td className="lider-que-queda">
                      <ElegirLider id={d.miembro.id} lideres={lideres} valor={d.liderElegido} onElegir={m => editar(d.miembro.id, m)} etiqueta={`Líder que va a quedar para ${d.miembro.fullName}`} />
                      {!d.editada && !d.liderElegido && <span className="muted small bloque">{nombreCuenta(d.liderCuentaId)}</span>}
                      {d.editada && (
                        <span className="bloque small">
                          <span className="chip pendiente">Editada</span>{' '}
                          {d.cuentaCambia && <span className="muted">su cuenta también cambia · </span>}
                          <button type="button" className="btn-texto enlace-mw" onClick={() => regresar(d.miembro.id)}>Regresar a la de su cuenta</button>
                        </span>
                      )}
                      {d.problema && d.editada && <span className="error small bloque">{d.problema}</span>}
                    </td>
                    <td>{d.nivel}</td>
                    <td>{d.equipo ? `${n(d.equipo)} ${d.equipo === 1 ? 'persona' : 'personas'}` : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <h3>Qué cambia al igualar las marcadas</h3>
          <p className="muted small">Con los mismos cálculos del Plan MW, sobre una copia del árbol: rango y comisión de {etiquetaMes(meses[0])} y {etiquetaMes(meses[1])}.</p>
          {!efecto.length ? <p className="muted small">Ninguna líder cambia de rango ni de comisión en esos meses.</p> : (
            <div className="tabla-desplazable">
              <table className="tabla">
                <thead><tr><th>Líder</th><th>Mes</th><th>Rango</th><th>Comisión</th></tr></thead>
                <tbody>
                  {efecto.map(e => (
                    <tr key={`${e.lider.id}-${e.mk}`}>
                      <td><strong>{e.lider.fullName}</strong>{e.porOmision && <span className="chip">Líder por omisión</span>}</td>
                      <td>{etiquetaMes(e.mk)}</td>
                      <td>{e.rangoAntes.key === e.rangoDespues.key ? e.rangoAntes.label : <>{e.rangoAntes.label} → <b>{e.rangoDespues.label}</b></>}</td>
                      <td>{mxn(e.comisionAntes)} → <b>{mxn(e.comisionDespues)}</b></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
      {error && <p className="error" role="alert">{error}</p>}
      <AccionesModal>
        {plan.length > 0 && <button type="button" className="btn" onClick={() => descargarXlsx(hojaDiferencias(plan, nombreCuenta), 'diferencias-arbol-cuentas.xlsx')}>Descargar Excel</button>}
        {plan.length > 0 && <button type="button" className="btn primario" disabled={enviando || !ids.length} onClick={igualar}>{enviando ? 'Igualando…' : `Igualar marcadas (${n(ids.length)})`}</button>}
      </AccionesModal>
    </MarcoModal>
  );
}
