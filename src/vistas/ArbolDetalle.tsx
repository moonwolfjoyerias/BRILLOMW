// Ventanas de detalle del árbol: auditoría de rango, resumen por línea y
// comisiones de una líder. Mismos textos y números que mi-equipo.
import { useEffect, useState } from 'react';
import { rangoSiguiente } from '../arbol/planmw';
import { AccionesModal, MarcoModal } from './Modal';
import { excelComisiones, excelEquipo } from '../arbol/excel';
import { BotonPaseRango, RangoConPase } from './PaseRango';
import type { Guardar } from './ArbolEditar';
import type { PerfilUsuario } from '../sesion/perfil';
import {
  comisionesDelMes,
  esMesMensual,
  etiquetaMes,
  mesAnterior,
  mesSiguiente,
  nivelesQueCobra,
  rangoDelMes,
  rangoHistorico,
  resumenPorLinea,
  tasasTexto,
  personasDeLinea,
  reglasPlan,
  type EstadoPersonaLinea,
  type ComisionPeriodo,
  type Miembro
} from '../arbol/modelo';

export const pts = (n: number) => Math.round(n).toLocaleString('es-MX');
export const mxn = (n: number) => '$' + (Math.round(n * 100) / 100).toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const Ok = ({ si }: { si: boolean }) => <span className={si ? 'ra-ok' : 'ra-no'}>{si ? '✓' : '✗'}</span>;
const Dato = ({ t, children }: { t: string; children: React.ReactNode }) => (
  <div className="arbol-dato"><span className="muted small">{t}</span><strong>{children}</strong></div>
);

/** "tiene / necesita": contra el siguiente rango (Corona se compara consigo misma). */
function metaSiguiente(info: ReturnType<typeof rangoDelMes>, campo: 'activas' | 'calificadas') {
  const r = rangoSiguiente(info.rango.key) ?? info.rango;
  return <>{r[campo]} <span className="muted small">para {r.label}</span></>;
}

const ESTADO_LINEA: Record<EstadoPersonaLinea, string> = {
  calificada: 'Calificada P1 y P2',
  calificada_un_periodo: 'Calificada en un periodo',
  activa: 'Activa',
  sin_actividad: 'Sin actividad'
};

function LineaAuditoria({ l, i, miembros, mk, topeLinea, mensual = false }: { l: ReturnType<typeof rangoDelMes>['lines'][number]; i: number; miembros: Miembro[]; mk: string; topeLinea: number; mensual?: boolean }) {
  const [abierta, setAbierta] = useState(false);
  const personas = personasDeLinea(miembros, l.id, mk);
  const cabeza = personas[0];
  const act = personas.filter(x => x.activa).length;
  const c1 = personas.filter(x => x.calificadaP1).length;
  const c2 = personas.filter(x => x.calificadaP2).length;
  const propia = l.total - l.totalSinLider;
  return (
    <>
      <tr className={`fila-linea estado-${cabeza?.estado ?? 'sin_actividad'}`} onClick={() => setAbierta(!abierta)} aria-expanded={abierta}>
        <td>
          <button type="button" className="btn-desplegar" aria-label={abierta ? 'Ocultar personas' : 'Ver personas'}>{abierta ? '▾' : '▸'}</button>{' '}
          <strong>{l.nombre}</strong>{i === 0 && <span className="muted small"> (más fuerte)</span>}
          {cabeza && <span className={`chip-estado estado-${cabeza.estado}`}>{ESTADO_LINEA[cabeza.estado]}</span>}
          <div className="muted small">{mensual ? `Activas: ${act} · Calificadas (mes): ${c1}` : `Activas: ${act} · Calificadas P1: ${c1} · P2: ${c2}`}</div>
        </td>
        <td className="num">{l.personas}</td>
        {!mensual && <td className="num">{pts(l.p1)}</td>}
        {!mensual && <td className="num">{pts(l.p2)}</td>}
        <td className="num"><strong>{pts(l.total)}</strong></td>
        <td className="num">{pts(i === 0 ? propia + l.totalSinLider * topeLinea : l.total)}{i === 0 && <div className="muted small">100% compra propia ({pts(propia)}) + {Math.round(topeLinea * 100)}% equipo ({pts(l.totalSinLider)})</div>}</td>
      </tr>
      {abierta && personas.map(x => (
        <tr key={x.id} className={`fila-persona-linea estado-${x.estado}`}>
          <td style={{ paddingLeft: `${12 + x.nivel * 14}px` }}>
            {x.nombre}{x.codigo ? <span className="muted small"> · {x.codigo}</span> : null}
            <span className={`chip-estado estado-${x.estado}`}>{mensual && x.estado === 'calificada' ? 'Calificada (mes)' : x.estado === 'calificada_un_periodo' ? `Calificada ${x.calificadaP1 ? 'P1' : 'P2'}` : ESTADO_LINEA[x.estado]}</span>
          </td>
          <td className="num muted small">nivel {x.nivel}</td>
          {!mensual && <td className={`num ${x.calificadaP1 ? 'pt-calificada' : ''}`}>{pts(x.p1)}</td>}
          {!mensual && <td className={`num ${x.calificadaP2 ? 'pt-calificada' : ''}`}>{pts(x.p2)}</td>}
          <td className={`num ${mensual ? (x.calificadaP1 ? 'pt-calificada' : x.activa ? 'pt-activa' : '') : x.activa ? 'pt-activa' : ''}`}>{pts(x.p1 + x.p2)}</td>
          <td />
        </tr>
      ))}
    </>
  );
}

/** Auditoría de rango en pantalla completa (dentro de Plan MW, con "Regresar"). */
export function AuditoriaRango({ miembros, id, mk, onCerrar, perfil, guardar }: { miembros: Miembro[]; id: string; mk: string; onCerrar: () => void; perfil?: PerfilUsuario; guardar?: Guardar }) {
  useEffect(() => { window.scrollTo({ top: 0 }); document.querySelector('.contenido')?.scrollTo({ top: 0 }); }, [id]);
  const lider = miembros.find(m => m.id === id);
  if (!lider) return null;
  const info = rangoDelMes(miembros, id, mk);
  const historico = rangoHistorico(miembros, id, mk);
  const vig = comisionesDelMes(miembros, id, mk)!;
  const sig = mesSiguiente(mk);
  const R = reglasPlan(mk);
  return (
    <section className="auditoria-pantalla">
      <div className="auditoria-cabeza">
        <button className="btn" onClick={onCerrar}>← Regresar a Plan MW</button>
        <div>
          <h2>Auditoría de rango</h2>
          <p className="muted">{lider.fullName}{lider.clientCode ? ` · ${lider.clientCode}` : ''} · {etiquetaMes(mk)}</p>
        </div>
      </div>

      <div className="auditoria-resumen">
        <div className="auditoria-rango"><span className="muted small">Rango recalificado este mes</span><strong><RangoConPase info={info} /></strong><span className="muted small">{info.mensual ? (info.consolidaEn ? 'alcanza la producción en el mes' : 'no alcanza la producción en el mes') : info.consolidaEn ? `consolida en P${info.consolidaEn}` : 'no consolida'} · histórico: {historico.label}</span>{info.pase && <span className="small bloque">Calculado: {info.pase.calculado.label} · Pase de {info.pase.por}: {info.pase.motivo}</span>}{perfil && <span className="acciones izquierda sin-margen"><BotonPaseRango miembros={miembros} liderId={id} mk={mk} perfil={perfil} guardar={guardar} /></span>}</div>
        <div className="auditoria-rango"><span className="muted small">Comisión de {etiquetaMes(mk)} (neto sin IVA)</span><strong>{mxn(vig.total)}</strong><span className="muted small">Rango vigente: <RangoConPase info={vig.rangoInfo} />{vig.esManual ? ' (manual)' : ` (recalificado en ${etiquetaMes(mesAnterior(mk))})`}{vig.sinAcompanamiento ? ` · No hizo acompañamiento: ${vig.sinAcompanamiento.motivo}` : ''}</span></div>
      </div>

      {info.mensual ? (
      <div className="arbol-datos auditoria-datos">
        <Dato t="Producción del mes">{pts(info.produccion)} pts</Dato>
        <Dato t="Puntos válidos para rango">{pts(info.validaMes)} pts</Dato>
        <Dato t={`Activas del mes (≥${pts(R.activaMes)} pts en el mes)`}>{info.activas} / {metaSiguiente(info, 'activas')}</Dato>
        <Dato t={`Calificadas del mes (≥${pts(R.calificadaMes)} pts en el mes)`}>{info.calificadas} / {metaSiguiente(info, 'calificadas')}</Dato>
        <Dato t="Compra personal del mes">{mxn(info.compraMes)}</Dato>
        <Dato t="Línea más fuerte (solo su equipo)">{info.lineaMasFuerte ? `${pts(info.lineaMasFuerte.totalSinLider)} pts · ${info.lineaMasFuerte.nombre}` : '—'}</Dato>
        <Dato t={`Niveles que puede cobrar (desde ${etiquetaMes(sig)})`}>{nivelesQueCobra(info.rango.key, sig)} · {tasasTexto(info.rango.key, sig)}</Dato>
      </div>
      ) : (
      <div className="arbol-datos auditoria-datos">
        <Dato t="Producción P1">{pts(info.produccionP1)} pts</Dato>
        <Dato t="Producción P2">{pts(info.produccionP2)} pts</Dato>
        <Dato t="Producción mensual">{pts(info.produccion)} pts</Dato>
        <Dato t="Puntos válidos para rango">{pts(info.validaMes)} pts</Dato>
        <Dato t={`Activas del mes (≥${pts(R.activaMes)} pts sumando P1 + P2)`}>{info.activas} / {metaSiguiente(info, 'activas')}<span className="muted small bloque">De ellas compraron en P1: {info.activasP1} · en P2: {info.activasP2}</span></Dato>
        <Dato t={`Calificadas (≥${pts(R.calificadaP1)} en P1 · ≥${pts(R.calificadaP2)} en P2, cada periodo)`}>{info.calificadas} / {metaSiguiente(info, 'calificadas')}<span className="muted small bloque">P1: {info.calificadasP1} · P2: {info.calificadasP2}</span></Dato>
        <Dato t="Compra personal P1">{mxn(info.compraP1)}</Dato>
        <Dato t="Compra personal P2">{mxn(info.compraP2)}</Dato>
        <Dato t="Línea más fuerte (solo su equipo)">{info.lineaMasFuerte ? `${pts(info.lineaMasFuerte.totalSinLider)} pts · ${info.lineaMasFuerte.nombre}` : '—'}</Dato>
        <Dato t={`Niveles que puede cobrar (desde ${etiquetaMes(sig)})`}>{nivelesQueCobra(info.rango.key, sig)} · {tasasTexto(info.rango.key, sig)}</Dato>
      </div>
      )}
      <p className="muted small">El rango recalificado en {etiquetaMes(mk)} se aplica a las comisiones de {etiquetaMes(sig)}. Las comisiones de {etiquetaMes(mk)} se pagan con el rango vigente de este mes.</p>

      <h3>Prueba de rangos (de mayor a menor)</h3>
      <div className="tabla-desplazable">
        <table className="tabla tabla-auditoria">
          <thead><tr><th>Rango</th><th>Producción válida</th><th>Activas (al mes)</th><th>{info.mensual ? 'Calificadas (al mes)' : 'Calificadas (cada periodo)'}</th><th>{info.mensual ? 'Compra personal (mes)' : 'Compra personal'}</th><th>Resultado</th></tr></thead>
          <tbody>
            {info.evaluaciones.map(e => (
              <tr key={e.rango.key} className={e.rango.key === info.rango.key ? 'fila-ganadora' : ''}>
                <td><strong>{e.rango.label}</strong></td>
                <td><Ok si={e.okProduccion} /> {pts(e.validaMes)} / {pts(e.rango.produccion)}{!info.mensual && e.consolidaEn && <div className="muted small">consolida en P{e.consolidaEn}</div>}</td>
                <td><Ok si={e.okActivas} /> {info.activas} / {e.rango.activas}{!info.mensual && <div className="muted small">P1: {info.activasP1} · P2: {info.activasP2}</div>}</td>
                <td><Ok si={e.okCalificadas} /> {info.calificadas} / {e.rango.calificadas}{!info.mensual && <div className="muted small">P1: {info.calificadasP1} · P2: {info.calificadasP2}</div>}</td>
                <td><Ok si={e.okCompra} /> {mxn(e.valorCompra)} / {mxn(e.rango.compraLider)}<div className="muted small">{info.mensual ? 'compra del mes completo' : e.soloUnPeriodo ? 'el mayor de P1 o P2' : 'el menor de P1 y P2'}</div></td>
                <td>{e.rango.key === info.rango.key ? <strong className="ra-ok">Recalifica</strong> : e.califica ? <span className="muted small">También cumple</span> : <span className="ra-no">No</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <h3>Producción por líneas <span className="muted small">({info.lines.length} patrocinada(s) directa(s) · toca una línea para ver a todas sus personas)</span></h3>
      <ul className="leyenda-estados small">
        {info.mensual ? <li><span className="chip-estado estado-calificada">Calificada (≥{pts(R.calificadaMes)} en el mes)</span></li> : <>
        <li><span className="chip-estado estado-calificada">Calificada P1 y P2</span></li>
        <li><span className="chip-estado estado-calificada_un_periodo">Calificada en un periodo</span></li></>}
        <li><span className="chip-estado estado-activa">Activa (≥{pts(R.activaMes)} en el mes)</span></li>
        <li><span className="chip-estado estado-sin_actividad">Sin actividad</span></li>
      </ul>
      {info.lines.length ? (
        <div className="tabla-desplazable">
          <table className="tabla tabla-lineas">
            <thead><tr><th>Patrocinada directa</th><th className="num">Personas</th>{!info.mensual && <><th className="num">P1</th><th className="num">P2</th></>}<th className="num">{info.mensual ? 'Producción del mes' : 'Producción'}</th><th className="num">Válidos para rango</th></tr></thead>
            <tbody>
              {info.lines.map((l, i) => <LineaAuditoria key={l.id} l={l} i={i} miembros={miembros} mk={mk} topeLinea={R.topeLinea} mensual={info.mensual} />)}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="muted small">No tiene patrocinadas directas.</p>
      )}
    </section>
  );
}

export function ResumenLineas({ miembros, id, mk, onCerrar }: { miembros: Miembro[]; id: string; mk: string; onCerrar: () => void }) {
  const p = miembros.find(m => m.id === id);
  if (!p) return null;
  const niveles = resumenPorLinea(miembros, id, mk);
  return (
    <MarcoModal titulo={`Resumen por línea — ${p.fullName} (${etiquetaMes(mk)})`} onCerrar={onCerrar}>
      {!niveles.length && <p className="muted">Todavía no hay nadie en líneas debajo de esta persona.</p>}
      {niveles.map(n => (
        <details key={n.linea} className={`nivel-arbol color-${((n.linea - 1) % 6) + 1}`} open={n.linea === 1}>
          <summary><strong>Línea {n.linea}</strong> <span className="muted small">{n.personas.length} persona(s) · {pts(n.total)} pts total</span></summary>
          <ul className="personas-nivel">
            {n.personas.map(x => (
              <li key={x.miembro.id}>
                <span>{x.miembro.fullName}</span>
                <span className="muted small">{esMesMensual(mk) ? <>Mes <b>{pts(x.p1 + x.p2)}</b></> : <>P1 <b>{pts(x.p1)}</b> · P2 <b>{pts(x.p2)}</b> · Total <b>{pts(x.p1 + x.p2)}</b></>}</span>
              </li>
            ))}
          </ul>
        </details>
      ))}
      <AccionesModal><button className="btn" onClick={() => excelEquipo(miembros, id, mk)}>Descargar Excel del equipo</button></AccionesModal>
    </MarcoModal>
  );
}

function BloquePeriodo({ n, p, rango }: { n: 1 | 2; p: ComisionPeriodo; rango: string }) {
  return (
    <>
      <h3>Periodo {n}</h3>
      {p.gated && <p className="error small">No se le calculará comisión en el Periodo {n}: su compra personal fue {mxn(p.compraLiderPeriodo)}, no alcanzó el mínimo de {mxn(p.minRequerido)} que pide su rango ({rango}) en este periodo.</p>}
      <div className="tabla-desplazable">
        <table className="tabla">
          <thead><tr><th>Línea</th><th className="num">Personas</th><th className="num">Puntos</th><th className="num">Tasa</th><th className="num">Comisión neta</th></tr></thead>
          <tbody>
            {p.resumenLineas.map(r => <tr key={r.linea}><td>{r.linea}</td><td className="num">{r.personas}</td><td className="num">{pts(r.puntos)}</td><td className="num">{r.rate}%</td><td className="num">{mxn(r.comision)}</td></tr>)}
            <tr><td colSpan={4}>Bruto</td><td className="num">{mxn(p.totalBruta)}</td></tr>
            <tr><td colSpan={4}>IVA (16%)</td><td className="num">−{mxn(p.totalIva)}</td></tr>
            <tr><td colSpan={4}><strong>Neto Periodo {n}</strong></td><td className="num"><strong>{mxn(p.totalComision)}</strong></td></tr>
          </tbody>
        </table>
      </div>
    </>
  );
}

/** Plan 2027: una sola comisión por mes. */
function BloqueMes({ p, rango }: { p: ComisionPeriodo; rango: string }) {
  return (
    <>
      <h3>Mes completo</h3>
      {p.gated && <p className="error small">No cobra comisión este mes: su compra del mes fue {mxn(p.compraLiderPeriodo)}, no alcanzó el mínimo de {mxn(p.minRequerido)} que pide su rango ({rango}).</p>}
      <div className="tabla-desplazable">
        <table className="tabla">
          <thead><tr><th>Línea</th><th className="num">Personas</th><th className="num">Puntos del mes</th><th className="num">Tasa</th><th className="num">Comisión neta</th></tr></thead>
          <tbody>
            {p.resumenLineas.map(r => <tr key={r.linea}><td>{r.linea}</td><td className="num">{r.personas}</td><td className="num">{pts(r.puntos)}</td><td className="num">{r.rate}%</td><td className="num">{mxn(r.comision)}</td></tr>)}
            <tr><td colSpan={4}>Bruto</td><td className="num">{mxn(p.totalBruta)}</td></tr>
            <tr><td colSpan={4}>IVA (16%)</td><td className="num">−{mxn(p.totalIva)}</td></tr>
            <tr><td colSpan={4}><strong>Neto del mes</strong></td><td className="num"><strong>{mxn(p.totalComision)}</strong></td></tr>
          </tbody>
        </table>
      </div>
    </>
  );
}

export function ComisionesLider({ miembros, id, mk, onCerrar }: { miembros: Miembro[]; id: string; mk: string; onCerrar: () => void }) {
  const d = comisionesDelMes(miembros, id, mk);
  if (!d) return null;
  return (
    <MarcoModal titulo={`Comisiones de ${d.lider.fullName} — ${etiquetaMes(mk)}`} onCerrar={onCerrar}>
      <div className="arbol-datos">
        <Dato t="Rango vigente"><RangoConPase info={d.rangoInfo} />{d.esManual ? ' (capturado a mano)' : ''}</Dato>
        <Dato t={d.esManual ? 'Rango base' : 'Logrado en'}>{d.esManual ? 'Manual' : etiquetaMes(d.mesBase)}</Dato>
        <Dato t="Personas en el equipo">{d.equipo.length}</Dato>
        <Dato t="Tasas">{tasasTexto(d.rangoInfo.rango.key)}</Dato>
      </div>
      {d.mensual ? (
        <>
          <BloqueMes p={d.mes!} rango={d.rangoInfo.rango.label} />
          {d.sinAcompanamiento && <p className="error small">No hizo acompañamiento en {etiquetaMes(mk)}: su comisión de este mes es $0 (calculada {mxn(d.totalCalculado)}). Motivo: {d.sinAcompanamiento.motivo}</p>}
        </>
      ) : (
        <>
          <BloquePeriodo n={1} p={d.periodo1} rango={d.rangoInfo.rango.label} />
          <BloquePeriodo n={2} p={d.periodo2} rango={d.rangoInfo.rango.label} />
        </>
      )}
      <p className="total-arbol">Total neto a pagar: <strong>{mxn(d.total)}</strong></p>
      <AccionesModal><button className="btn" onClick={() => excelComisiones(miembros, id, mk)}>Descargar Excel de comisiones</button></AccionesModal>
    </MarcoModal>
  );
}
