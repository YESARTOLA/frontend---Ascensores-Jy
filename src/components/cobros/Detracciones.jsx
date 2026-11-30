import { Fragment, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { cobrosService } from '../../services';
import Loader from '../common/Loader.jsx';
import EmptyState from '../common/EmptyState.jsx';
import Combobox from '../common/Combobox.jsx';
import DateRangePicker from '../common/DateRangePicker.jsx';
import FiltroMoneda, { etiquetaDeMoneda } from '../common/FiltroMoneda.jsx';
import Pagination, { usePaginatedList } from '../common/Pagination.jsx';
import ThOrden from '../common/ThOrden.jsx';
import CardMetrica from '../common/CardMetrica.jsx';
import { useToast } from '../common/Toast.jsx';
import { ChipsDocumentos } from '../facturas/DocumentosFactura.jsx';
import PagoDetraccionModal from './PagoDetraccionModal.jsx';
import { useAuth } from '../../features/auth/AuthContext.jsx';
import { useMonedas } from '../../hooks/useMonedas.js';
import { usePersistentState } from '../../utils/usePersistentState.js';
import { formatFecha, formatMonto, hoyISO } from '../../utils/formatters.js';
import { exportarExcelTabla, exportarPDFTabla } from '../../utils/exportTabla.js';
import { etiquetaMoneda } from '../../utils/excelNumeros.js';
import { badgeDetraccion, formatPorcentaje } from '../../utils/detraccion.js';

// Filtro de estado (el value viaja al backend: detraccionesController.FILTROS_ESTADO).
const ESTADOS = [
  { value: 'por_pagar', label: 'Por pagar (pendiente o parcial)' },
  { value: 'pendiente', label: 'Pendiente (sin pagos)' },
  { value: 'parcial', label: 'Parcial' },
  { value: 'pagada', label: 'Pagada' }
];

const FILTROS_INIT = { q: '', id_cliente: '', estado: '', moneda: '', fecha_desde: '', fecha_hasta: '' };

const docCliente = (f) => (f.cliente?.numero_documento ? `${f.cliente.tipo_documento || ''} ${f.cliente.numero_documento}`.trim() : '—');
const servicioLabel = (f) => (f.servicio ? f.servicio.codigo : `Plan de mantenimiento${f.mantenimiento_plan ? ` #${f.mantenimiento_plan.id}` : ''}`);
const constancias = (f) => f.pagos_detraccion.map(d => d.numero_constancia).filter(Boolean).join(', ');

// Columnas del export (espejo de la tabla). Importes con `num` → celdas numéricas.
const COLUMNAS_EXPORT = [
  { header: 'Fecha del abono', get: f => formatFecha(f.fecha_abono) },
  { header: 'Razón social', get: f => f.cliente?.nombre },
  { header: 'RUC / DNI', get: f => (docCliente(f) === '—' ? '' : docCliente(f)) },
  { header: 'Edificio', get: f => f.edificio || '' },
  { header: 'Servicio', get: f => servicioLabel(f) },
  { header: 'Factura', get: f => f.facturas.join(', ') },
  { header: 'Abono N°', get: f => f.numero_abono },
  { header: 'Moneda', get: f => etiquetaMoneda(f.moneda) },
  { header: 'Monto del abono', align: 'right', get: f => formatMonto(f.monto_abono, f.moneda), num: f => Number(f.monto_abono) },
  { header: '% detracción', align: 'right', get: f => formatPorcentaje(f.porcentaje), num: f => Number(f.porcentaje) },
  { header: 'Detracción', align: 'right', get: f => formatMonto(f.monto_detraccion, f.moneda), num: f => Number(f.monto_detraccion) },
  { header: 'Pagado', align: 'right', get: f => formatMonto(f.pagado, f.moneda), num: f => Number(f.pagado) },
  { header: 'Por pagar', align: 'right', get: f => formatMonto(f.pendiente, f.moneda), num: f => Number(f.pendiente) },
  { header: 'Estado', badge: true, get: f => f.estado_detraccion },
  { header: 'Último pago', get: f => (f.fecha_ultimo_pago ? formatFecha(f.fecha_ultimo_pago) : '') },
  { header: 'N° de constancia', get: f => constancias(f) }
];

/**
 * Control de DETRACCIONES (Gestión de cobros → Detracciones): cada abono con
 * detracción, cuánto es, cuánto se depositó y cuánto falta, con el registro de
 * sus depósitos. Los totales describen todo el recorte filtrado, por moneda.
 */
export default function Detracciones({ clientes = [], cuentas = [] }) {
  // Filtros, página y orden se recuerdan al ir a un cobro y volver
  // (utils/usePersistentState.js).
  const [filtros, setFiltros] = usePersistentState('cobros:detracciones:filtros', FILTROS_INIT);
  const [abiertos, setAbiertos] = useState(() => new Set());
  const [modal, setModal] = useState(null); // { abono, deposito }
  const [exportando, setExportando] = useState(false);
  const toast = useToast();
  const monedas = useMonedas();
  const { esSuperAdmin, esContabilidad } = useAuth();
  const puedeCorregir = esSuperAdmin || esContabilidad;

  const { data, loading, total, page, pageSize, totalPages, setPage, setPageSize, recargar, meta, orden } =
    usePaginatedList(cobrosService.detracciones, filtros, { initialPageSize: 25, persistKey: 'cobros:detracciones' });
  const resumen = meta?.resumen;
  const porPagarActivo = filtros.estado === 'por_pagar';

  const setF = (k, v) => setFiltros(f => ({ ...f, [k]: v }));
  const alternarFila = (idFila) => setAbiertos(s => {
    const n = new Set(s);
    if (n.has(idFila)) n.delete(idFila); else n.add(idFila);
    return n;
  });

  const opcionesClientes = useMemo(() => clientes.map(c => ({
    value: c.id,
    label: c.nombre,
    sublabel: [c.tipo_documento, c.numero_documento].filter(Boolean).join(' ')
  })), [clientes]);

  const filtrosLegibles = () => {
    const p = [];
    if (filtros.q) p.push(`Búsqueda: ${filtros.q}`);
    if (filtros.id_cliente) p.push(`Cliente: ${clientes.find(c => String(c.id) === String(filtros.id_cliente))?.nombre || filtros.id_cliente}`);
    if (filtros.estado) p.push(`Estado: ${ESTADOS.find(e => e.value === filtros.estado)?.label || filtros.estado}`);
    if (filtros.moneda) p.push(`Moneda: ${etiquetaDeMoneda(monedas, filtros.moneda)}`);
    if (filtros.fecha_desde) p.push(`Abono desde: ${filtros.fecha_desde}`);
    if (filtros.fecha_hasta) p.push(`Abono hasta: ${filtros.fecha_hasta}`);
    return p;
  };

  const exportar = async (formato) => {
    try {
      setExportando(true);
      const resp = await cobrosService.detracciones({ ...filtros, ...(orden.campo ? { sort: orden.campo, dir: orden.dir } : {}) });
      const filas = Array.isArray(resp) ? resp : (resp?.data || []);
      if (!filas.length) { toast.error('No hay datos para exportar'); return; }
      const opts = {
        titulo: 'Control de detracciones',
        subtitulo: 'Detracción de los abonos: registrada, pagada y por pagar',
        columnas: COLUMNAS_EXPORT,
        filas,
        filtros: filtrosLegibles(),
        archivo: `detracciones_${hoyISO()}.${formato === 'pdf' ? 'pdf' : 'xls'}`
      };
      if (formato === 'pdf') await exportarPDFTabla(opts);
      else exportarExcelTabla(opts);
      toast.success(formato === 'pdf' ? 'PDF descargado' : 'Excel descargado');
    } catch {
      toast.error('Error al exportar');
    } finally {
      setExportando(false);
    }
  };

  const quitarPago = async (f, d) => {
    if (!confirm(`¿Quitar el pago de detracción de ${formatMonto(d.monto, f.moneda)} del ${formatFecha(d.fecha_pago)}? Ese monto volverá a quedar pendiente.`)) return;
    try {
      await cobrosService.eliminarPagoDetraccion(f.id_cobro, f.id_pago, d.id);
      toast.success('Pago de detracción quitado');
      recargar();
    } catch (err) {
      toast.error(err.response?.data?.error || 'Error al quitar el pago de la detracción');
    }
  };

  const listaPagos = (f) => (
    f.pagos_detraccion.length === 0 ? (
      <p className="text-xs text-slate-500">Aún no se registra ningún pago de esta detracción.</p>
    ) : (
      <ul className="space-y-1.5">
        {f.pagos_detraccion.map(d => (
          <li key={d.id} className="text-xs flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="font-mono text-emerald-700">{formatMonto(d.monto, f.moneda)}</span>
            <span className="text-slate-600">{formatFecha(d.fecha_pago)}</span>
            {d.numero_constancia && <span className="font-mono text-slate-600">N° {d.numero_constancia}</span>}
            {d.cuenta_bancaria && <span className="text-slate-500">{d.cuenta_bancaria.nombre} · {d.cuenta_bancaria.banco}</span>}
            {d.archivo && <ChipsDocumentos comprobante={d.archivo} rotuloComprobante="Constancia" />}
            {d.observaciones && <span className="text-slate-500 italic">{d.observaciones}</span>}
            {puedeCorregir && (
              <>
                <button type="button" onClick={() => setModal({ abono: f, deposito: d })} className="text-brand-700 hover:underline">Editar</button>
                <button type="button" onClick={() => quitarPago(f, d)} className="text-rose-600 hover:underline">Quitar</button>
              </>
            )}
          </li>
        ))}
      </ul>
    )
  );

  return (
    <>
      {resumen && (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 sm:gap-4 mb-4">
          <CardMetrica
            titulo="En detracción"
            ayuda="Todo lo que los abonos del filtro dejaron en detracción (porcentaje descontado al registrar cada abono)."
            cantidad={resumen.total?.cantidad}
            montos={resumen.total?.montos}
            unidad="abono(s) con detracción"
            tono="brand"
          />
          <CardMetrica
            titulo="Pagado"
            ayuda="Lo ya depositado de esas detracciones, incluidos los pagos parciales. La cantidad son los abonos con la detracción completamente pagada."
            cantidad={resumen.pagado?.cantidad}
            montos={resumen.pagado?.montos}
            unidad="detracción(es) pagada(s)"
            tono="green"
            nota="Incluye pagos parciales."
          />
          <CardMetrica
            titulo="Por pagar"
            ayuda="Lo que falta depositar de las detracciones del filtro, y cuántos abonos lo deben."
            cantidad={resumen.pendiente?.cantidad}
            montos={resumen.pendiente?.montos}
            unidad="abono(s) por pagar"
            tono="amber"
            nota="Junto a lo pagado suma lo que hay en detracción."
          />
        </div>
      )}

      <div className="card mb-4 relative z-20">
        <div className="p-4 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2">
          <input
            className="input col-span-2 sm:col-span-3 lg:col-span-2"
            placeholder="Buscar cliente, RUC/DNI, edificio, servicio, factura o N° de constancia…"
            value={filtros.q}
            onChange={e => setF('q', e.target.value)}
          />
          <Combobox
            options={opcionesClientes}
            value={filtros.id_cliente || null}
            onChange={v => setF('id_cliente', v ?? '')}
            placeholder="Todos los clientes"
            emptyLabel="Sin clientes que coincidan"
          />
          <select className="select" value={filtros.estado} onChange={e => setF('estado', e.target.value)}>
            <option value="">Estado (todos)</option>
            {ESTADOS.map(s => <option key={s.value} value={s.value}>{s.label}</option>)}
          </select>
          <DateRangePicker
            desde={filtros.fecha_desde}
            hasta={filtros.fecha_hasta}
            onChange={({ desde, hasta }) => setFiltros(f => ({ ...f, fecha_desde: desde, fecha_hasta: hasta }))}
            placeholder="Fecha del abono (rango)"
          />
          <FiltroMoneda monedas={monedas} value={filtros.moneda} onChange={v => setF('moneda', v)} />
          {/* Interruptor «Por pagar»: deja solo las detracciones que aún deben
              algo. El contador dice cuántas hay con el resto de filtros. */}
          <button
            type="button"
            aria-pressed={porPagarActivo}
            onClick={() => setF('estado', porPagarActivo ? '' : 'por_pagar')}
            title={porPagarActivo ? 'Quitar el filtro «Por pagar»' : 'Ver solo las detracciones que faltan pagar (pendientes o parciales)'}
            className={`inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-sm font-medium ring-1 transition ${porPagarActivo ? 'bg-amber-100 text-amber-900 ring-amber-300' : 'bg-white text-amber-700 ring-amber-200 hover:bg-amber-50'}`}
          >
            Por pagar
            {meta?.por_pagar != null && <span className="rounded-full bg-amber-500/15 px-1.5 text-xs tabular-nums">{meta.por_pagar}</span>}
            {porPagarActivo && <span aria-hidden="true" className="text-xs opacity-70">✕</span>}
          </button>
          <div className="col-span-2 sm:col-span-3 lg:col-span-4 flex flex-wrap justify-end gap-2">
            <button onClick={() => setFiltros(FILTROS_INIT)} className="btn-secondary">Limpiar</button>
            <button onClick={() => exportar('excel')} className="btn-secondary" disabled={exportando || data.length === 0}>Exportar Excel</button>
            <button onClick={() => exportar('pdf')} className="btn-primary" disabled={exportando || data.length === 0}>Exportar PDF</button>
          </div>
        </div>
      </div>

      {loading ? (
        <div className="card"><Loader /></div>
      ) : data.length === 0 ? (
        <div className="card">
          <EmptyState
            title="Sin detracciones"
            subtitle="Ningún abono que coincida con los filtros tiene detracción. Se registra con el porcentaje al registrar (o corregir) un abono."
          />
        </div>
      ) : (
        <>
          <div className="card hidden md:block">
            <div className="overflow-x-auto scroll-thin">
              <table className="table-base">
                <thead><tr>
                  <ThOrden campo="fecha_abono" orden={orden}>Fecha del abono</ThOrden>
                  <ThOrden campo="cliente" orden={orden}>Cliente</ThOrden>
                  <ThOrden campo="edificio" orden={orden}>Edificio</ThOrden>
                  <ThOrden campo="servicio" orden={orden}>Servicio</ThOrden>
                  <ThOrden campo="factura" orden={orden}>Factura</ThOrden>
                  <ThOrden campo="abono" orden={orden} className="text-right">Abono</ThOrden>
                  <ThOrden campo="porcentaje" orden={orden} className="text-right">%</ThOrden>
                  <ThOrden campo="detraccion" orden={orden} className="text-right">Detracción</ThOrden>
                  <ThOrden campo="pagado" orden={orden} className="text-right">Pagado</ThOrden>
                  <ThOrden campo="pendiente" orden={orden} className="text-right">Por pagar</ThOrden>
                  <ThOrden campo="estado" orden={orden}>Estado</ThOrden>
                  <ThOrden campo="ultimo_pago" orden={orden}>Último pago</ThOrden>
                  <th className="table-th text-right">Acciones</th>
                </tr></thead>
                <tbody className="divide-y divide-slate-100">
                  {data.map(f => {
                    const abierto = abiertos.has(f.id);
                    return (
                      <Fragment key={f.id}>
                        <tr className="table-row-hover">
                          <td className="table-td text-xs whitespace-nowrap">{formatFecha(f.fecha_abono)}</td>
                          <td className="table-td text-sm">
                            <div>{f.cliente?.nombre}</div>
                            <div className="text-[11px] text-slate-500 font-mono">{docCliente(f)}</div>
                          </td>
                          <td className="table-td text-xs">{f.edificio || <span className="text-slate-400">—</span>}</td>
                          <td className="table-td whitespace-nowrap">
                            {f.servicio
                              ? <Link to={`/servicios/${f.servicio.id}`} className="font-mono text-xs text-brand-700 hover:underline">{f.servicio.codigo}</Link>
                              : <span className="badge-blue text-[10px]">{servicioLabel(f)}</span>}
                          </td>
                          <td className="table-td text-xs font-mono whitespace-nowrap">
                            {f.facturas.length > 0
                              ? <span title={f.facturas.join(', ')}>{f.facturas[0]}{f.facturas.length > 1 ? ` +${f.facturas.length - 1}` : ''}</span>
                              : <span className="text-slate-400">—</span>}
                          </td>
                          <td className="table-td text-right whitespace-nowrap">
                            <div className="font-mono text-xs">{formatMonto(f.monto_abono, f.moneda)}</div>
                            <div className="text-[10px] text-slate-500">Abono #{f.numero_abono}</div>
                          </td>
                          <td className="table-td text-right text-xs">{formatPorcentaje(f.porcentaje)}</td>
                          <td className="table-td text-right font-mono">{formatMonto(f.monto_detraccion, f.moneda)}</td>
                          <td className="table-td text-right font-mono text-emerald-700">{f.pagado > 0 ? formatMonto(f.pagado, f.moneda) : <span className="text-slate-400">—</span>}</td>
                          <td className="table-td text-right font-mono font-medium text-amber-700">{f.pendiente > 0 ? formatMonto(f.pendiente, f.moneda) : <span className="text-slate-400">—</span>}</td>
                          <td className="table-td"><span className={badgeDetraccion(f.estado_detraccion)}>{f.estado_detraccion}</span></td>
                          <td className="table-td text-xs whitespace-nowrap">
                            {f.pagos_detraccion.length > 0 ? (
                              <button type="button" onClick={() => alternarFila(f.id)} className="text-brand-700 hover:underline" aria-expanded={abierto}>
                                {abierto ? '▾' : '▸'} {formatFecha(f.fecha_ultimo_pago)} · {f.pagos_detraccion.length} pago(s)
                              </button>
                            ) : <span className="text-slate-400">—</span>}
                          </td>
                          <td className="table-td text-right whitespace-nowrap space-x-2">
                            {f.pendiente > 0 && (
                              <button type="button" onClick={() => setModal({ abono: f, deposito: null })} className="btn-primary text-xs !py-1 !px-2.5">Registrar pago</button>
                            )}
                            <Link to={`/cobros/${f.id_cobro}`} state={{ from: '/cobros', fromLabel: 'Cobros' }} className="text-brand-700 text-xs hover:underline">Ver cobro</Link>
                          </td>
                        </tr>
                        {abierto && (
                          <tr className="bg-slate-50/70">
                            <td className="table-td" colSpan={13}>
                              <div className="text-[10px] uppercase tracking-wide text-slate-500 mb-1">Pagos de la detracción · abono #{f.numero_abono}</div>
                              {listaPagos(f)}
                            </td>
                          </tr>
                        )}
                      </Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* Cards (móvil) */}
          <div className="md:hidden grid gap-3">
            {data.map(f => (
              <div key={f.id} className="card p-4">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-[11px] text-slate-500">Abono #{f.numero_abono} · {formatFecha(f.fecha_abono)}</div>
                    <div className="font-medium text-sm truncate">{f.cliente?.nombre}</div>
                    <div className="text-[11px] text-slate-500 truncate">{[f.edificio, servicioLabel(f)].filter(Boolean).join(' · ')}</div>
                  </div>
                  <span className={`${badgeDetraccion(f.estado_detraccion)} shrink-0`}>{f.estado_detraccion}</span>
                </div>
                <div className="grid grid-cols-3 gap-2 mt-3 text-xs">
                  <Mini label={`Detracción ${formatPorcentaje(f.porcentaje)}`} value={formatMonto(f.monto_detraccion, f.moneda)} />
                  <Mini label="Pagado" value={formatMonto(f.pagado, f.moneda)} cls="text-emerald-700" />
                  <Mini label="Por pagar" value={formatMonto(f.pendiente, f.moneda)} cls="text-amber-700" />
                </div>
                {f.pagos_detraccion.length > 0 && <div className="mt-3">{listaPagos(f)}</div>}
                <div className="mt-3 flex gap-2">
                  {f.pendiente > 0 && (
                    <button type="button" onClick={() => setModal({ abono: f, deposito: null })} className="btn-primary text-xs flex-1">Registrar pago</button>
                  )}
                  <Link to={`/cobros/${f.id_cobro}`} className="btn-secondary text-xs flex-1 text-center">Ver cobro</Link>
                </div>
              </div>
            ))}
          </div>

          <div className="card mt-0 -mt-px">
            <Pagination page={page} pageSize={pageSize} total={total} totalPages={totalPages}
              onPage={setPage} onPageSize={setPageSize} />
          </div>
        </>
      )}

      <PagoDetraccionModal
        open={!!modal}
        onClose={() => setModal(null)}
        abono={modal?.abono}
        deposito={modal?.deposito}
        cuentas={cuentas}
        onGuardado={recargar}
      />
    </>
  );
}

function Mini({ label, value, cls = '' }) {
  return (
    <div>
      <div className="text-[10px] uppercase tracking-wider text-slate-400">{label}</div>
      <div className={`font-mono ${cls}`}>{value}</div>
    </div>
  );
}
