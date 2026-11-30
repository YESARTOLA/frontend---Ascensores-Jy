import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { historialAscensoresService } from '../../services';
import PageHeader from '../common/PageHeader.jsx';
import Loader from '../common/Loader.jsx';
import EmptyState from '../common/EmptyState.jsx';
import PanelFiltros from '../common/PanelFiltros.jsx';
import DateRangePicker from '../common/DateRangePicker.jsx';
import ThOrden from '../common/ThOrden.jsx';
import Pagination, { usePaginatedList } from '../common/Pagination.jsx';
import { FileLink } from '../common/FilePreview.jsx';
import FiltroAscensor from './FiltroAscensor.jsx';
import { useAuth } from '../../features/auth/AuthContext.jsx';
import { usePersistentState } from '../../utils/usePersistentState.js';
import { formatFecha, formatFechaHora, badgeEstado } from '../../utils/formatters.js';
import { etiquetaUrgencia } from '../../utils/urgenciaAtencion.js';
import {
  TIPOS_HISTORIAL, AYUDA_TIPO, ROLES_FICHA_ASCENSOR, tipoHistorial, tiposAMostrar
} from '../../utils/historialAscensores.js';

/**
 * Historial · pestaña «Por ascensor». Cuántos mantenimientos, correctivos,
 * emergencias, atenciones rápidas, proyectos, observaciones y alertas tiene cada
 * ascensor y el detalle de cada registro: fechas, quién lo registró, técnicos y
 * estado. Lo que cada rol ve lo decide el backend
 * (utils/historialAscensores.js); esta vista pinta lo que llega.
 *
 * Dos modos sobre los mismos filtros:
 *   - Resumen: una fila por ascensor con sus conteos (pulsar un conteo abre el
 *     detalle de ese ascensor y tipo).
 *   - Detalle: un registro por fila.
 */
const FILTROS_INICIALES = { id_ascensor: '', tipo: '', desde: '', hasta: '', q: '' };
const MODOS = [
  { value: 'resumen', label: 'Resumen por ascensor' },
  { value: 'detalle', label: 'Detalle de registros' }
];
const RUTA_HISTORIAL = '/recordatorios?vista=ascensores';

// Fecha de un registro: los servicios se programan por día (sin hora).
const fechaRegistro = (fecha, esDia) => (esDia ? formatFecha(fecha) : formatFechaHora(fecha));
const capitalizar = (s) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);

function BadgeTipo({ tipo, alerta }) {
  const t = tipoHistorial(tipo);
  const color = t?.color || '#64748b';
  return (
    <span className="inline-flex flex-wrap gap-1">
      <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold whitespace-nowrap" style={{ background: `${color}1f`, color }}>
        {t?.singular || tipo}
      </span>
      {alerta && (
        <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold whitespace-nowrap bg-rose-100 text-rose-700">Alerta</span>
      )}
    </span>
  );
}

/** Tarjetas de conteo por tipo; pulsar una filtra por ese tipo (y otra vez lo quita). */
function TarjetasConteo({ totales = {}, tipos = [], tipoActivo, onTipo, nota }) {
  const visibles = tiposAMostrar(tipos, totales);
  if (visibles.length === 0) return null;
  return (
    <div className="mb-4">
      <div className="grid grid-cols-2 sm:grid-cols-4 xl:grid-cols-7 gap-2.5">
        {visibles.map(t => {
          const activo = tipoActivo === t.codigo;
          return (
            <button
              key={t.codigo}
              type="button"
              onClick={() => onTipo(activo ? '' : t.codigo)}
              title={`${AYUDA_TIPO[t.codigo] || t.etiqueta}. Pulsa para ${activo ? 'quitar el filtro' : 'filtrar por este tipo'}.`}
              aria-pressed={activo}
              className={`text-left rounded-xl p-3 ring-1 transition bg-white/80 hover:bg-white ${activo ? 'ring-2' : 'ring-carbon-200/80'}`}
              style={activo ? { '--tw-ring-color': t.color } : undefined}
            >
              <div className="flex items-center gap-1.5 text-[10px] uppercase tracking-[0.14em] font-bold text-carbon-500">
                <span className="h-2 w-2 rounded-full shrink-0" style={{ background: t.color }} />
                <span className="truncate">{t.etiqueta}</span>
              </div>
              <div className="mt-1 text-2xl font-bold tabular-nums text-carbon-900">
                {Number(totales[t.codigo] || 0).toLocaleString('es-PE')}
              </div>
            </button>
          );
        })}
      </div>
      {nota && <p className="mt-2 text-[11px] text-carbon-500">{nota}</p>}
    </div>
  );
}

/** Tarjeta del ascensor elegido en el filtro. */
function AscensorElegido({ ascensor, puedeAbrirFicha, onQuitar }) {
  if (!ascensor) return null;
  return (
    <div className="card mb-4">
      <div className="card-body flex flex-col sm:flex-row sm:items-center gap-3">
        <div className="min-w-0 flex-1">
          <div className="text-[10px] uppercase tracking-[0.18em] font-bold text-carbon-400">Ascensor</div>
          <div className="font-display text-lg font-bold text-carbon-900 flex items-center gap-2 flex-wrap">
            {ascensor.codigo}
            {ascensor.inactivo && <span className="badge-gray">Inactivo</span>}
            {ascensor.estado_operativo && !ascensor.inactivo && <span className={badgeEstado(ascensor.estado_operativo)}>{ascensor.estado_operativo}</span>}
          </div>
          <div className="text-xs text-carbon-500">
            {[ascensor.ubicacion, ascensor.tipo, ascensor.edificio?.nombre, ascensor.cliente?.nombre].filter(Boolean).join(' · ') || '—'}
          </div>
        </div>
        <div className="flex gap-2 shrink-0">
          {puedeAbrirFicha && (
            <Link to={`/ascensores/${ascensor.id}`} state={{ from: RUTA_HISTORIAL, fromLabel: 'Historial' }} className="btn-secondary">
              Ver ficha
            </Link>
          )}
          <button type="button" onClick={onQuitar} className="btn-secondary">Ver todos los ascensores</button>
        </div>
      </div>
    </div>
  );
}

function CeldaAscensor({ a, puedeAbrirFicha }) {
  if (!a) return <span className="text-slate-400">—</span>;
  return (
    <div className="min-w-[140px]">
      {puedeAbrirFicha ? (
        <Link to={`/ascensores/${a.id}`} state={{ from: RUTA_HISTORIAL, fromLabel: 'Historial' }}
              className="font-mono text-xs font-semibold text-brand-700 hover:underline">{a.codigo}</Link>
      ) : (
        <span className="font-mono text-xs font-semibold text-slate-800">{a.codigo}</span>
      )}
      {a.inactivo && <span className="ml-1.5 badge-gray">Inactivo</span>}
      {a.ubicacion && <div className="text-[11px] text-slate-500">{a.ubicacion}</div>}
      <div className="text-[11px] text-slate-500">{[a.edificio?.nombre, a.cliente?.nombre].filter(Boolean).join(' · ')}</div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Resumen: una fila por ascensor
// ---------------------------------------------------------------------------
function ResumenPorAscensor({ filtros, onTipo, onVer, puedeAbrirFicha }) {
  const { data, loading, total, page, pageSize, totalPages, setPage, setPageSize, orden, meta } =
    usePaginatedList(historialAscensoresService.resumen, filtros, { initialPageSize: 25, persistKey: 'historial:ascensores:resumen' });
  const tipos = meta.tipos || [];
  const columnas = tiposAMostrar(tipos, meta.totales);

  return (
    <>
      <TarjetasConteo totales={meta.totales} tipos={tipos} tipoActivo={filtros.tipo} onTipo={onTipo}
        nota={meta.ascensores_con_registros != null
          ? `${meta.ascensores_con_registros.toLocaleString('es-PE')} ascensor(es) con registros. Un servicio que cubre varios ascensores cuenta en cada uno.`
          : null} />
      {loading ? <Loader /> : data.length === 0 ? (
        <div className="card"><EmptyState title="Sin registros" subtitle="Ningún ascensor tiene registros con los filtros aplicados" /></div>
      ) : (
        <div className="card">
          <div className="overflow-x-auto scroll-thin">
            <table className="table-base">
              <thead><tr>
                <ThOrden campo="ascensor" orden={orden}>Ascensor</ThOrden>
                {columnas.map(t => (
                  <ThOrden key={t.codigo} campo={t.codigo} orden={orden} title={AYUDA_TIPO[t.codigo]}
                           className={`text-right ${filtros.tipo === t.codigo ? 'bg-carbon-50/80' : ''}`}>
                    {t.etiqueta}
                  </ThOrden>
                ))}
                <ThOrden campo="total" orden={orden} className="text-right" title="Total de registros (las alertas ya están dentro de las observaciones)">Total</ThOrden>
                <ThOrden campo="ultimo" orden={orden} title="Fecha en que se registró lo último del ascensor">Último registro</ThOrden>
                <th className="table-th text-right">Acciones</th>
              </tr></thead>
              <tbody className="divide-y divide-slate-100">
                {data.map(f => (
                  <tr key={f.ascensor.id} className="table-row-hover align-top">
                    <td className="table-td"><CeldaAscensor a={f.ascensor} puedeAbrirFicha={puedeAbrirFicha} /></td>
                    {columnas.map(t => {
                      const n = f.conteos[t.codigo] || 0;
                      return (
                        <td key={t.codigo} className={`table-td text-right tabular-nums ${filtros.tipo === t.codigo ? 'bg-carbon-50/80' : ''}`}>
                          {n > 0 ? (
                            <button type="button" onClick={() => onVer(f.ascensor.id, t.codigo)}
                                    title={`Ver ${t.etiqueta.toLowerCase()} de ${f.ascensor.codigo}`}
                                    className="font-semibold hover:underline" style={{ color: t.color }}>
                              {n}
                            </button>
                          ) : <span className="text-slate-300">0</span>}
                        </td>
                      );
                    })}
                    <td className="table-td text-right tabular-nums font-bold text-slate-800">{f.conteos.total}</td>
                    <td className="table-td text-xs whitespace-nowrap">
                      {f.ultimo_registro ? (
                        <>
                          <div>{formatFechaHora(f.ultimo_registro.fecha)}</div>
                          <div className="mt-0.5"><BadgeTipo tipo={f.ultimo_registro.tipo} alerta={f.ultimo_registro.alerta} /></div>
                          {f.ultimo_registro.registrado_por && (
                            <div className="text-[11px] text-slate-500 mt-0.5">por {f.ultimo_registro.registrado_por}</div>
                          )}
                        </>
                      ) : <span className="text-slate-400">—</span>}
                    </td>
                    <td className="table-td text-right">
                      <button type="button" onClick={() => onVer(f.ascensor.id)} className="text-xs font-semibold text-brand-700 hover:underline whitespace-nowrap">
                        Ver registros
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pagination page={page} pageSize={pageSize} total={total} totalPages={totalPages}
            onPage={setPage} onPageSize={setPageSize} />
        </div>
      )}
    </>
  );
}

// ---------------------------------------------------------------------------
// Detalle: un registro por fila
// ---------------------------------------------------------------------------
function DetalleRegistros({ filtros, onTipo, puedeAbrirFicha }) {
  const { data, loading, total, page, pageSize, totalPages, setPage, setPageSize, orden, meta } =
    usePaginatedList(historialAscensoresService.paginate, filtros, { initialPageSize: 25, persistKey: 'historial:ascensores:detalle' });
  // Con un ascensor elegido la columna «Ascensor» se repetiría en cada fila.
  const conColumnaAscensor = !filtros.id_ascensor;

  return (
    <>
      <TarjetasConteo totales={meta.totales} tipos={meta.tipos || []} tipoActivo={filtros.tipo} onTipo={onTipo}
        nota={`Lo último registrado, arriba.${conColumnaAscensor ? ' Un servicio que cubre varios ascensores figura una vez por cada ascensor.' : ''}`} />
      {loading ? <Loader /> : data.length === 0 ? (
        <div className="card"><EmptyState title="Sin registros" subtitle="No hay registros con los filtros aplicados" /></div>
      ) : (
        <div className="card">
          <div className="overflow-x-auto scroll-thin">
            <table className="table-base">
              <thead><tr>
                <ThOrden campo="fecha" orden={orden}>Fecha</ThOrden>
                {conColumnaAscensor && <ThOrden campo="ascensor" orden={orden}>Ascensor</ThOrden>}
                <ThOrden campo="tipo" orden={orden}>Tipo</ThOrden>
                <ThOrden campo="registro" orden={orden}>Registro</ThOrden>
                <ThOrden campo="servicio" orden={orden}>Servicio</ThOrden>
                <ThOrden campo="tecnicos" orden={orden}>Técnicos</ThOrden>
                <ThOrden campo="registrado" orden={orden} title="Ordenar por la fecha en que se registró">Registrado por</ThOrden>
                <ThOrden campo="estado" orden={orden}>Estado</ThOrden>
              </tr></thead>
              <tbody className="divide-y divide-slate-100">
                {data.map(r => <FilaRegistro key={r.clave} r={r} conColumnaAscensor={conColumnaAscensor} puedeAbrirFicha={puedeAbrirFicha} />)}
              </tbody>
            </table>
          </div>
          <Pagination page={page} pageSize={pageSize} total={total} totalPages={totalPages}
            onPage={setPage} onPageSize={setPageSize} />
        </div>
      )}
    </>
  );
}

function FilaRegistro({ r, conColumnaAscensor, puedeAbrirFicha }) {
  const etiquetaFecha = {
    emergencia: 'Reportada', correctivo: 'Reportado', atencion_rapida: 'Recibida', observacion: 'Registrada'
  }[r.tipo] || 'Programado';
  return (
    <tr className="table-row-hover align-top">
      <td className="table-td text-xs whitespace-nowrap">
        <div className="text-[10px] uppercase tracking-wider text-slate-400">{etiquetaFecha}</div>
        <div className="text-slate-800">{fechaRegistro(r.fecha, r.fecha_es_dia)}</div>
        {r.ejecucion?.inicio && (
          <div className="mt-1 text-[11px] text-slate-500" title="Inicio real de la ejecución (primer paso a «En curso»)">
            Ejecutado {formatFechaHora(r.ejecucion.inicio)}
          </div>
        )}
        {r.ejecucion?.fin && (
          <div className="text-[11px] text-slate-500" title="Fin real de la ejecución">Finalizado {formatFechaHora(r.ejecucion.fin)}</div>
        )}
      </td>
      {conColumnaAscensor && <td className="table-td"><CeldaAscensor a={r.ascensor} puedeAbrirFicha={puedeAbrirFicha} /></td>}
      <td className="table-td"><BadgeTipo tipo={r.tipo} alerta={r.alerta} /></td>
      <td className="table-td min-w-[240px] max-w-[420px]">
        <div className="text-sm text-slate-800 whitespace-pre-line line-clamp-3" title={r.titulo}>{r.titulo || '—'}</div>
        {r.detalle && <div className="text-xs text-slate-500 mt-0.5 line-clamp-2" title={r.detalle}>{r.detalle}</div>}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 mt-1 text-[11px] text-slate-500">
          {/* En emergencias y correctivos es el «estado interno»; en atención rápida, la urgencia. */}
          {r.urgencia && <span>{r.tipo === 'atencion_rapida' ? 'Urgencia' : 'Estado interno'}: <span className="font-medium text-slate-700">{etiquetaUrgencia(r.urgencia)}</span></span>}
          {r.responsable && <span>Responsable: <span className="font-medium text-slate-700">{r.responsable}</span></span>}
          {r.alerta && r.destinatarios_alerta?.length > 0 && (
            <span>Alerta a: <span className="font-medium text-rose-700">{r.destinatarios_alerta.join(', ')}</span></span>
          )}
          {r.archivo && <FileLink archivo={r.archivo} className="text-brand-700 hover:underline">Ver foto</FileLink>}
        </div>
      </td>
      <td className="table-td text-xs">
        {r.servicio ? (
          <>
            <Link to={`/servicios/${r.servicio.id}`} className="font-mono text-brand-700 hover:underline whitespace-nowrap">{r.servicio.codigo}</Link>
            {r.servicio.subtipo && <div className="text-[11px] text-slate-500">{r.servicio.subtipo}</div>}
            {r.servicio.numero_ot && <div className="text-[11px] text-slate-500">OT {r.servicio.numero_ot}</div>}
          </>
        ) : <span className="text-slate-400">—</span>}
      </td>
      <td className="table-td text-xs">{r.tecnicos || <span className="text-slate-400">—</span>}</td>
      <td className="table-td text-xs whitespace-nowrap">
        <div className="text-slate-800">{r.registrado_por?.nombres || <span className="text-slate-400">—</span>}</div>
        {r.registrado_por?.rol && <div className="text-[11px] text-slate-500">{r.registrado_por.rol}</div>}
        {r.fecha_registro && <div className="text-[11px] text-slate-500">{formatFechaHora(r.fecha_registro)}</div>}
      </td>
      <td className="table-td text-xs">
        {r.estado ? <span className={badgeEstado(r.estado)}>{capitalizar(r.estado)}</span> : <span className="text-slate-400">—</span>}
        {r.atendida && (
          <div className="mt-1 text-[11px] text-slate-500 whitespace-nowrap">
            {r.atendida.por?.nombres ? `por ${r.atendida.por.nombres}` : ''}
            {r.atendida.fecha && <div>{formatFechaHora(r.atendida.fecha)}</div>}
          </div>
        )}
      </td>
    </tr>
  );
}

// ---------------------------------------------------------------------------
// Vista
// ---------------------------------------------------------------------------
export default function HistorialPorAscensor({ pestanas, ascensores = [], tipos = [] }) {
  const { rol } = useAuth();
  const puedeAbrirFicha = ROLES_FICHA_ASCENSOR.includes(rol);
  const [filtros, setFiltros] = usePersistentState('historial:ascensores:filtros', FILTROS_INICIALES);
  const [modo, setModo] = usePersistentState('historial:ascensores:modo', 'resumen');
  // El buscador consulta al dejar de teclear, no en cada tecla.
  const [texto, setTexto] = useState(filtros.q);
  useEffect(() => {
    const t = setTimeout(() => setFiltros(f => (f.q === texto ? f : { ...f, q: texto })), 350);
    return () => clearTimeout(t);
  }, [texto, setFiltros]);

  const setF = (k, v) => setFiltros(f => ({ ...f, [k]: v }));
  // Elegir un ascensor lleva a sus registros: es lo que se busca al filtrarlo.
  const elegirAscensor = (id) => { setF('id_ascensor', id); if (id) setModo('detalle'); };
  const verRegistros = (idAscensor, tipo) => {
    setFiltros(f => ({ ...f, id_ascensor: String(idAscensor), ...(tipo ? { tipo } : {}) }));
    setModo('detalle');
  };
  const limpiar = () => { setFiltros(FILTROS_INICIALES); setTexto(''); };

  const ascensorElegido = filtros.id_ascensor
    ? ascensores.find(a => String(a.id) === String(filtros.id_ascensor)) || null
    : null;
  const opcionesTipo = TIPOS_HISTORIAL.filter(t => tipos.includes(t.codigo));
  const activos = Object.entries(filtros).filter(([k, v]) => v !== FILTROS_INICIALES[k] && k !== 'hasta').length;

  return (
    <>
      <PageHeader title="Historial" subtitle="Registros de cada ascensor: mantenimientos, correctivos, emergencias, observaciones, alertas y más"
        actions={
          <div className="inline-flex rounded-lg ring-1 ring-carbon-200 bg-white p-0.5">
            {MODOS.map(m => (
              <button key={m.value} type="button" onClick={() => setModo(m.value)} aria-pressed={modo === m.value}
                      className={`px-3 py-1.5 text-xs sm:text-sm font-semibold rounded-md whitespace-nowrap transition ${modo === m.value ? 'bg-brand-600 text-white' : 'text-carbon-600 hover:bg-carbon-50'}`}>
                {m.label}
              </button>
            ))}
          </div>
        } />
      {pestanas}

      <PanelFiltros activos={activos} onLimpiar={limpiar}>
        <div className="p-3 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div>
            <label className="label">Ascensor</label>
            <FiltroAscensor ascensores={ascensores} value={filtros.id_ascensor} onChange={elegirAscensor} />
          </div>
          <div>
            <label className="label">Buscar</label>
            <input className="input" placeholder="Código, edificio, técnico, quién registró…" value={texto} onChange={e => setTexto(e.target.value)} />
          </div>
          <div>
            <label className="label">Tipo</label>
            <select className="select" value={filtros.tipo} onChange={e => setF('tipo', e.target.value)}>
              <option value="">Todos</option>
              {opcionesTipo.map(t => <option key={t.codigo} value={t.codigo}>{t.etiqueta}</option>)}
            </select>
          </div>
          <div>
            <label className="label">Fechas</label>
            <DateRangePicker
              desde={filtros.desde}
              hasta={filtros.hasta}
              onChange={({ desde, hasta }) => setFiltros(f => ({ ...f, desde, hasta }))}
              placeholder="Desde – hasta"
            />
          </div>
        </div>
      </PanelFiltros>

      <AscensorElegido ascensor={ascensorElegido} puedeAbrirFicha={puedeAbrirFicha} onQuitar={() => setF('id_ascensor', '')} />

      {modo === 'detalle'
        ? <DetalleRegistros filtros={filtros} onTipo={v => setF('tipo', v)} puedeAbrirFicha={puedeAbrirFicha} />
        : <ResumenPorAscensor filtros={filtros} onTipo={v => setF('tipo', v)} onVer={verRegistros} puedeAbrirFicha={puedeAbrirFicha} />}
    </>
  );
}
