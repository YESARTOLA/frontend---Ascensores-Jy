import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { cobrosService, facturasService } from '../../services';
import Loader from '../common/Loader.jsx';
import EmptyState from '../common/EmptyState.jsx';
import Combobox from '../common/Combobox.jsx';
import FiltroMoneda, { etiquetaDeMoneda } from '../common/FiltroMoneda.jsx';
import Modal from '../common/Modal.jsx';
import Pagination from '../common/Pagination.jsx';
import ThOrden from '../common/ThOrden.jsx';
import { useToast } from '../common/Toast.jsx';
import { ArchivosFacturaBorrador, DocumentosAdicionalesBorrador, aPayloadDocumentos, idsArchivosFactura } from '../facturas/DocumentosFactura.jsx';
import { CampoNumerosOperacion, limpiarNumerosOperacion } from '../facturas/NumerosOperacion.jsx';
import useCargaArchivos from '../../hooks/useCargaArchivos.js';
import { useMonedas } from '../../hooks/useMonedas.js';
import { useEstadoOrden } from '../../hooks/useOrdenTabla.js';
import { formatFecha, formatFechaHora, formatMonto, hoyISO } from '../../utils/formatters.js';
import { TIPOS_COMPROBANTE, ejemploNumeroComprobante, tipoComprobanteSugerido } from '../../utils/catalogosComprobante.js';
import { exportarExcelTabla, exportarPDFTabla } from '../../utils/exportTabla.js';
import { etiquetaMoneda } from '../../utils/excelNumeros.js';

import { usePersistentState } from '../../utils/usePersistentState.js';
// Espejo de las opciones del filtro por tipo de servicio de Cobros.jsx.
const TIPOS_CATEGORIA = [
  { value: 'correctivo', label: 'Correctivo' },
  { value: 'preventivo', label: 'Preventivo (mantenimiento)' },
  { value: 'proyecto', label: 'Proyecto' }
];

const TZ = 'America/Lima';

// Estado visual de la cuota respecto de hoy (pagada / vencida / próxima /
// pendiente). Mismo criterio de colores que el calendario de cobros.
// «Vencida» la decide el backend (cobrosController.cuotaVencida, campo
// `vencida`): es la misma regla del filtro «Vencidas», así la etiqueta y el
// filtro nunca discrepan. El orden de la columna «Estado» lo da el backend con
// un espejo de esta función (etiquetaEstadoCuotaPorFacturar): si cambia una,
// cambiar la otra.
function estadoCuota(cu, hoyKey) {
  if (cu.estado_cuota === 'Pagada' || Number(cu.monto_pagado) >= Number(cu.monto)) {
    return { texto: 'Pagada', color: '#22c55e' };
  }
  if (cu.vencida) return { texto: 'Vencida', color: '#ef4444' };
  const diasDif = Math.floor((new Date(cu.fecha_vencimiento) - new Date(hoyKey)) / 86400000);
  if (diasDif <= 7) return { texto: 'Próxima', color: '#f59e0b' };
  if (Number(cu.monto_pagado) > 0) return { texto: 'Parcial', color: '#3b82f6' };
  return { texto: 'Pendiente', color: '#3b82f6' };
}

const docCliente = (f) => {
  if (!f.cliente?.numero_documento) return '—';
  return `${f.cliente.tipo_documento || ''} ${f.cliente.numero_documento}`.trim();
};

// Las cuotas de un plan de mantenimiento son MESES del plan; el resto son
// cuotas correlativas del cobro. La etiqueta refleja cuál es cuál.
const etiquetaCuota = (f) =>
  f.detalle_mensual?.etiqueta || `${f.numero_cuota}/${f.cobro?.numero_cuotas ?? '?'}`;

const proyectoTitulo = (f) =>
  f.servicio?.titulo || (f.mantenimiento_plan ? 'Plan de mantenimiento' : '—');

const FILTROS_INIT = {
  q: '', id_cliente: '', id_proyecto: '', tipo_categoria: '', moneda: '',
  fecha_desde: '', fecha_hasta: '', vencidas: ''
};

// Columnas del export (espejo de la tabla).
// Moneda de la cuota: la del cobro al que pertenece (soles por defecto).
const monedaDe = (f) => f.cobro?.moneda || 'PEN';

// Columnas del export. Los importes van con `num` (celdas numéricas en Excel) y
// "Moneda" permite filtrar soles / dólares por separado.
const COLUMNAS_EXPORT = [
  { header: 'Cliente', get: f => f.cliente?.nombre },
  { header: 'DNI / RUC', get: f => (docCliente(f) === '—' ? '' : docCliente(f)) },
  { header: 'Edificio', get: f => f.edificio || '' },
  { header: 'Proyecto', get: f => (proyectoTitulo(f) === '—' ? '' : proyectoTitulo(f)) },
  { header: 'Servicio', get: f => f.servicio?.codigo || '' },
  { header: 'Tipo de servicio', get: f => f.tipo_servicio || '' },
  { header: 'Cuota', get: f => etiquetaCuota(f) },
  { header: 'Fecha de vencimiento', get: f => (f.fecha_vencimiento ? formatFecha(f.fecha_vencimiento) : '') },
  { header: 'Fecha de registro', get: f => (f.fecha_registro ? formatFecha(f.fecha_registro) : '') },
  { header: 'Moneda', get: f => etiquetaMoneda(monedaDe(f)) },
  { header: 'Monto cuota', align: 'right', get: f => formatMonto(f.monto, monedaDe(f)), num: f => Number(f.monto) },
  { header: 'Pagado', align: 'right', get: f => (Number(f.monto_pagado) > 0 ? formatMonto(f.monto_pagado, monedaDe(f)) : ''), num: f => (Number(f.monto_pagado) > 0 ? Number(f.monto_pagado) : null) },
  { header: 'Estado', badge: true, get: f => estadoCuota(f, hoyISO()).texto }
];

// Bandeja de cuotas pendientes de facturar. Es el MISMO componente que montan
// "Gestión de cobros → Por facturar" y "Contabilidad → Cuotas por facturar": una sola
// tabla, un solo modal y un solo endpoint de emisión (POST /facturas), para que
// facturar desde un módulo u otro sea literalmente la misma operación.
//
// Props opcionales de integración:
//   · filtrosIniciales — filtros precargados al montar (p. ej. saltar desde una
//     fila de Contabilidad directamente a las cuotas de ese cliente);
//   · focoKey — cambia para volver a aplicar `filtrosIniciales` sin remontar;
//   · onFacturaEmitida — aviso al contenedor tras emitir, para que refresque sus
//     propias listas (en Contabilidad, la tabla de servicios y sus contadores);
//   · persistKey — clave con la que se recuerdan filtros, página y orden al
//     abrir un cobro y volver (cada módulo que la usa tiene la suya).
export default function CuotasNoFacturadas({
  clientes = [], proyectos = [], filtrosIniciales = null, focoKey = null, onFacturaEmitida, persistKey = null
}) {
  const clave = (sufijo) => (persistKey ? `${persistKey}:${sufijo}` : null);
  const [filtros, setFiltros] = usePersistentState(clave('filtros'), () => ({ ...FILTROS_INIT, ...(filtrosIniciales || {}) }));
  const [data, setData] = useState([]);
  const [resumen, setResumen] = useState(null);
  const [loading, setLoading] = useState(true);
  const [exportando, setExportando] = useState(false);
  const [page, setPage] = usePersistentState(clave('pagina'), 1);
  const [pageSize, setPageSize] = usePersistentState(clave('tamano'), 25);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [version, setVersion] = useState(0);
  // Facturación directa desde la fila: cuota en curso + estado del formulario.
  const [facturarCuota, setFacturarCuota] = useState(null);
  const [factura, setFactura] = useState({ numero_factura: '', fecha_emision: hoyISO(), archivos: [], numeros_operacion: [''], documentos: [] });
  const [guardandoFactura, setGuardandoFactura] = useState(false);
  const toast = useToast();
  const cargaFactura = useCargaArchivos();     // archivos de la factura (comprobante)
  const cargaDocsFactura = useCargaArchivos(); // documentos adicionales de la factura
  // Catálogo de monedas: alimenta el filtro y nombra la divisa elegida en la
  // cabecera del export.
  const monedas = useMonedas();

  const filtrosKey = JSON.stringify(filtros);
  const hoyKey = new Date().toLocaleDateString('en-CA', { timeZone: TZ });

  // Orden por columna: lo resuelve el backend sobre TODAS las cuotas filtradas
  // (cobrosController → ordenesCuotasPorFacturar) antes de cortar la página.
  // Cambiar de columna vuelve a la página 1.
  const ordenBase = useEstadoOrden(null, clave('orden'));
  const orden = useMemo(() => ({
    ...ordenBase,
    alternar: (campo) => { ordenBase.alternar(campo); setPage(1); }
  }), [ordenBase]);
  const paramsOrden = orden.campo ? { sort: orden.campo, dir: orden.dir } : {};

  useEffect(() => {
    let cancel = false;
    setLoading(true);
    cobrosService.cuotasNoFacturadas({ page, pageSize, ...filtros, ...paramsOrden })
      .then(res => {
        if (cancel) return;
        setData(Array.isArray(res?.data) ? res.data : []);
        setTotal(res?.total ?? res?.data?.length ?? 0);
        setTotalPages(res?.totalPages ?? 1);
        setResumen(res?.resumen ?? null);
        // Página recordada que ya no existe: la última disponible.
        if (res?.totalPages >= 1 && page > res.totalPages) setPage(res.totalPages);
      })
      .catch(() => { if (!cancel) { setData([]); setTotal(0); setTotalPages(1); setResumen(null); } })
      .finally(() => { if (!cancel) setLoading(false); });
    return () => { cancel = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page, pageSize, filtrosKey, version, orden.campo, orden.dir]);

  // Al cambiar filtros, volver a la primera página (al montar no: se respeta
  // la página recordada).
  const filtrosPreviosRef = useRef(filtrosKey);
  useEffect(() => {
    if (filtrosPreviosRef.current === filtrosKey) return;
    filtrosPreviosRef.current = filtrosKey;
    setPage(1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filtrosKey]);

  // Foco pedido por el contenedor: reaplica `filtrosIniciales` cada vez que
  // cambia `focoKey`. Así, pulsar "Facturar mes" en una fila de Contabilidad
  // deja la bandeja mostrando las cuotas de ese cliente, incluso si el usuario
  // ya había tocado los filtros o repite el salto sobre otra fila.
  const filtrosInicialesKey = JSON.stringify(filtrosIniciales || {});
  useEffect(() => {
    if (focoKey === null || focoKey === undefined) return;
    setFiltros({ ...FILTROS_INIT, ...JSON.parse(filtrosInicialesKey) });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focoKey]);

  const setF = (k, v) => setFiltros(f => ({ ...f, [k]: v }));
  const limpiar = () => setFiltros(FILTROS_INIT);

  const opcionesProyectos = useMemo(() => proyectos.map(p => ({
    value: p.id,
    label: p.titulo || `Proyecto #${p.id}`,
    sublabel: [p.codigo, p.cliente_nombre, p.cantidad_ascensores > 1 ? `${p.cantidad_ascensores} ascensores` : null]
      .filter(Boolean).join(' · ')
  })), [proyectos]);

  const filtrosLegibles = () => {
    const p = [];
    if (filtros.q) p.push(`Búsqueda: ${filtros.q}`);
    if (filtros.id_cliente) p.push(`Cliente: ${clientes.find(c => String(c.id) === String(filtros.id_cliente))?.nombre || filtros.id_cliente}`);
    if (filtros.id_proyecto) p.push(`Proyecto: ${proyectos.find(pr => String(pr.id) === String(filtros.id_proyecto))?.titulo || filtros.id_proyecto}`);
    if (filtros.tipo_categoria) p.push(`Tipo de servicio: ${TIPOS_CATEGORIA.find(t => t.value === filtros.tipo_categoria)?.label || filtros.tipo_categoria}`);
    if (filtros.moneda) p.push(`Moneda: ${etiquetaDeMoneda(monedas, filtros.moneda)}`);
    if (filtros.fecha_desde) p.push(`Venc. desde: ${filtros.fecha_desde}`);
    if (filtros.fecha_hasta) p.push(`Venc. hasta: ${filtros.fecha_hasta}`);
    if (filtros.vencidas) p.push('Solo vencidas');
    return p;
  };

  // Trae el set COMPLETO (sin page) según filtros activos y exporta, en el mismo
  // orden que la tabla.
  const exportar = async (formato) => {
    try {
      setExportando(true);
      const resp = await cobrosService.cuotasNoFacturadas({ ...filtros, ...paramsOrden });
      const filas = Array.isArray(resp) ? resp : (resp?.data || []);
      if (!filas.length) { toast.error('No hay datos para exportar'); return; }
      const opts = {
        titulo: 'Cuotas por facturar',
        subtitulo: 'Cuotas pendientes de facturación',
        columnas: COLUMNAS_EXPORT,
        filas,
        filtros: filtrosLegibles(),
        archivo: `cuotas_por_facturar_${hoyISO()}.${formato === 'pdf' ? 'pdf' : 'xls'}`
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

  const recargar = () => setVersion(v => v + 1);

  // Abre el modal de factura por-cuota precargado para la cuota de la fila.
  const abrirFacturar = (f) => {
    setFactura({
      numero_factura: '',
      // Sugerencia por el documento del cliente (RUC → Factura, DNI → Boleta).
      tipo_comprobante: tipoComprobanteSugerido(f.cliente?.tipo_documento),
      fecha_emision: hoyISO(),
      archivos: [],
      numeros_operacion: [''],
      documentos: []
    });
    setFacturarCuota(f);
  };

  // Emite una factura POR CUOTA directamente. El monto lo fija el backend =
  // monto de la cuota; se envía id_servicio o id_mantenimiento_plan según el
  // origen del cobro. Al terminar, refresca la lista (la cuota desaparece).
  const guardarFactura = async () => {
    if (guardandoFactura || !facturarCuota) return;
    if (!factura.numero_factura.trim()) return toast.error('Número de comprobante obligatorio');
    const cu = facturarCuota;
    const payload = {
      numero_factura: factura.numero_factura.trim(),
      tipo_comprobante: factura.tipo_comprobante,
      fecha_emision: factura.fecha_emision,
      monto: Number(cu.monto),
      id_cuota: cu.id,
      archivos: idsArchivosFactura(factura.archivos),
      numeros_operacion: limpiarNumerosOperacion(factura.numeros_operacion),
      documentos: aPayloadDocumentos(factura.documentos)
    };
    if (cu.servicio?.id) payload.id_servicio = cu.servicio.id;
    else if (cu.mantenimiento_plan?.id) payload.id_mantenimiento_plan = cu.mantenimiento_plan.id;
    else return toast.error('La cuota no tiene servicio ni plan asociado');

    setGuardandoFactura(true);
    try {
      await facturasService.create(payload);
      toast.success(`Cuota N° ${cu.numero_cuota} facturada`);
      setFacturarCuota(null);
      recargar();
      // El comprobante recién emitido cambia el estado de facturación del cobro
      // y de los servicios que cubre: se avisa al contenedor para que refresque
      // sus tablas y contadores en el mismo gesto (sin recargar la página).
      onFacturaEmitida?.(cu);
    } catch (err) {
      toast.error(err.response?.data?.error || 'Error al facturar la cuota');
    } finally {
      setGuardandoFactura(false);
    }
  };

  return (
    <>
      {/* Resumen */}
      {resumen && (
        <div className="card mb-4">
          <div className="p-4 grid grid-cols-2 sm:grid-cols-4 gap-4">
            <Resumen label="Cuotas por facturar" value={resumen.total_cuotas} />
            <Resumen label="Monto a facturar" value={formatMonto(resumen.total_monto)} cls="text-brand-700" />
            <Resumen label="Saldo por cobrar" value={formatMonto(resumen.total_por_cobrar)} cls="text-rose-700" />
            <div className="col-span-2 sm:col-span-1 flex items-end justify-end gap-2">
              <button onClick={() => exportar('excel')} className="btn-secondary text-xs" disabled={exportando || data.length === 0}>Excel</button>
              <button onClick={() => exportar('pdf')} className="btn-primary text-xs" disabled={exportando || data.length === 0}>PDF</button>
            </div>
          </div>
        </div>
      )}

      {/* Filtros — z-20 para que el desplegable del combobox de proyectos no
          quede tapado por la tarjeta de la tabla (cada .card crea su propio
          contexto de apilamiento por el backdrop-blur). */}
      <div className="card mb-4 relative z-20">
        <div className="p-4 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2">
          <input className="input col-span-2 sm:col-span-3 lg:col-span-2" placeholder="Buscar cliente, servicio o RUC/DNI…" value={filtros.q} onChange={e => setF('q', e.target.value)} />
          <select className="select" value={filtros.id_cliente} onChange={e => setF('id_cliente', e.target.value)}>
            <option value="">Todos los clientes</option>
            {clientes.map(c => <option key={c.id} value={c.id}>{c.nombre}</option>)}
          </select>
          <select className="select" value={filtros.tipo_categoria} onChange={e => setF('tipo_categoria', e.target.value)}>
            <option value="">Tipo de servicio (todos)</option>
            {TIPOS_CATEGORIA.map(t => <option key={t.value} value={t.value}>{t.label}</option>)}
          </select>
          <Combobox
            className="col-span-2 sm:col-span-2 lg:col-span-2"
            options={opcionesProyectos}
            value={filtros.id_proyecto || null}
            onChange={v => setF('id_proyecto', v ?? '')}
            placeholder="Todos los proyectos"
            emptyLabel="Sin proyectos que coincidan"
          />
          {/* La cuota hereda la moneda de su cobro: filtrar por ella deja la
              tabla y los totales del pie en una sola divisa. */}
          <FiltroMoneda monedas={monedas} value={filtros.moneda} onChange={v => setF('moneda', v)} />
          <input type="date" className="input" title="Vencimiento desde" value={filtros.fecha_desde} onChange={e => setF('fecha_desde', e.target.value)} />
          <input type="date" className="input" title="Vencimiento hasta" value={filtros.fecha_hasta} onChange={e => setF('fecha_hasta', e.target.value)} />
          {/* Interruptor «Vencidas»: deja solo las cuotas con la etiqueta
              «Vencida» (impagas y con el vencimiento cumplido). El contador
              dice cuántas hay con el resto de filtros activos. */}
          <button
            type="button"
            aria-pressed={!!filtros.vencidas}
            onClick={() => setF('vencidas', filtros.vencidas ? '' : '1')}
            title={filtros.vencidas ? 'Quitar el filtro «Vencidas»' : 'Mostrar solo las cuotas vencidas: impagas y con la fecha de vencimiento cumplida'}
            className={`inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-sm font-medium ring-1 transition ${filtros.vencidas ? 'bg-rose-100 text-rose-900 ring-rose-300' : 'bg-white text-rose-700 ring-rose-200 hover:bg-rose-50'}`}
          >
            Vencidas
            {resumen?.cuotas_vencidas != null && (
              <span className="rounded-full bg-rose-500/15 px-1.5 text-xs tabular-nums">{resumen.cuotas_vencidas}</span>
            )}
            {filtros.vencidas && <span aria-hidden="true" className="text-xs opacity-70">✕</span>}
          </button>
          <button onClick={limpiar} className="btn-secondary col-span-2 sm:col-span-1">Limpiar</button>
        </div>
      </div>

      {loading ? (
        <div className="card"><Loader /></div>
      ) : data.length === 0 ? (
        <div className="card"><EmptyState title="Sin cuotas por facturar" subtitle="Todas las cuotas de los cobros activos ya tienen factura, o no hay cuotas que coincidan con los filtros." /></div>
      ) : (
        <>
          {/* Tabla (desktop) */}
          <div className="card hidden md:block">
            <div className="overflow-x-auto scroll-thin">
              <table className="table-base">
                <thead><tr>
                  <ThOrden campo="cliente" orden={orden}>Cliente</ThOrden>
                  <ThOrden campo="documento" orden={orden}>DNI / RUC</ThOrden>
                  <ThOrden campo="edificio" orden={orden}>Edificio</ThOrden>
                  <ThOrden campo="proyecto" orden={orden}>Proyecto</ThOrden>
                  <ThOrden campo="servicio" orden={orden}>Servicio</ThOrden>
                  <ThOrden campo="tipo_servicio" orden={orden}>Tipo de servicio</ThOrden>
                  <ThOrden campo="cuota" orden={orden} className="text-center">Cuota</ThOrden>
                  <ThOrden campo="vencimiento" orden={orden}>Fecha de vencimiento</ThOrden>
                  <ThOrden campo="registro" orden={orden}>Fecha de registro</ThOrden>
                  <ThOrden campo="monto" orden={orden} className="text-right">Monto cuota</ThOrden>
                  <ThOrden campo="pagado" orden={orden} className="text-right">Pagado</ThOrden>
                  <ThOrden campo="estado" orden={orden}>Estado</ThOrden>
                  <th className="table-th text-right">Acciones</th>
                </tr></thead>
                <tbody className="divide-y divide-slate-100">
                  {data.map(f => {
                    const est = estadoCuota(f, hoyKey);
                    return (
                      <tr key={f.id} className="table-row-hover">
                        <td className="table-td text-sm">{f.cliente?.nombre}</td>
                        <td className="table-td text-xs font-mono whitespace-nowrap">{docCliente(f)}</td>
                        <td className="table-td text-xs">{f.edificio || <span className="text-slate-400">—</span>}</td>
                        <td className="table-td text-sm">
                          <div className="truncate max-w-[220px]" title={proyectoTitulo(f)}>{proyectoTitulo(f)}</div>
                          {f.facturacion_parcial && (
                            <div className="text-[10px] text-amber-600">Facturación por cuota en curso</div>
                          )}
                        </td>
                        <td className="table-td whitespace-nowrap">
                          {f.servicio ? (
                            <Link to={`/servicios/${f.servicio.id}`} className="font-mono text-xs text-brand-700 hover:underline">{f.servicio.codigo}</Link>
                          ) : (
                            <span className="badge-blue text-[10px]">Plan de mantenimiento{f.mantenimiento_plan ? ` #${f.mantenimiento_plan.id}` : ''}</span>
                          )}
                        </td>
                        <td className="table-td text-xs">{f.tipo_servicio || <span className="text-slate-400">—</span>}</td>
                        <td className="table-td text-center text-xs whitespace-nowrap">{etiquetaCuota(f)}</td>
                        <td className="table-td text-xs whitespace-nowrap">{formatFecha(f.fecha_vencimiento)}</td>
                        <td className="table-td text-xs whitespace-nowrap text-slate-500">{f.fecha_registro ? formatFechaHora(f.fecha_registro) : '—'}</td>
                        <td className="table-td text-right font-mono">{formatMonto(f.monto, f.cobro?.moneda)}</td>
                        <td className="table-td text-right font-mono text-emerald-700">{Number(f.monto_pagado) > 0 ? formatMonto(f.monto_pagado, f.cobro?.moneda) : <span className="text-slate-400">—</span>}</td>
                        <td className="table-td">
                          <span className="text-xs px-2 py-0.5 rounded-full whitespace-nowrap" style={{ backgroundColor: `${est.color}22`, color: est.color }}>{est.texto}</span>
                        </td>
                        <td className="table-td text-right whitespace-nowrap space-x-2">
                          <button type="button" onClick={() => abrirFacturar(f)} className="btn-primary text-xs !py-1 !px-2.5">Facturar</button>
                          <Link to={`/cobros/${f.cobro?.id}`} className="text-brand-700 text-xs hover:underline">Ver cobro</Link>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* Cards (móvil) */}
          <div className="md:hidden grid gap-3">
            {data.map(f => {
              const est = estadoCuota(f, hoyKey);
              return (
                <div key={f.id} className="card p-4">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-medium text-sm truncate">{f.cliente?.nombre}</div>
                      <div className="text-[11px] text-slate-500 font-mono">{docCliente(f)}</div>
                      {f.edificio && <div className="text-[11px] text-slate-500 truncate">{f.edificio}</div>}
                      <div className="text-xs text-slate-700 truncate">{proyectoTitulo(f)}</div>
                      {f.servicio ? (
                        <Link to={`/servicios/${f.servicio.id}`} className="font-mono text-xs text-brand-700 hover:underline">{f.servicio.codigo}</Link>
                      ) : (
                        <span className="badge-blue text-[10px]">Plan de mantenimiento{f.mantenimiento_plan ? ` #${f.mantenimiento_plan.id}` : ''}</span>
                      )}
                    </div>
                    <span className="text-xs px-2 py-0.5 rounded-full shrink-0" style={{ backgroundColor: `${est.color}22`, color: est.color }}>{est.texto}</span>
                  </div>
                  <div className="grid grid-cols-3 gap-2 mt-3 text-xs">
                    <Mini label={f.detalle_mensual ? "Mes" : "Cuota"} value={etiquetaCuota(f)} />
                    <Mini label="Vencimiento" value={formatFecha(f.fecha_vencimiento)} />
                    <Mini label="Monto" value={formatMonto(f.monto, f.cobro?.moneda)} />
                    <Mini label="Registrada" value={f.fecha_registro ? formatFecha(f.fecha_registro) : '—'} />
                    {Number(f.monto_pagado) > 0 && <Mini label="Pagado" value={formatMonto(f.monto_pagado, f.cobro?.moneda)} cls="text-emerald-700" />}
                    {f.tipo_servicio && <Mini label="Tipo" value={f.tipo_servicio} />}
                  </div>
                  <div className="mt-3 flex gap-2">
                    <button type="button" onClick={() => abrirFacturar(f)} className="btn-primary text-xs flex-1">Facturar</button>
                    <Link to={`/cobros/${f.cobro?.id}`} className="btn-secondary text-xs flex-1 text-center">Ver cobro</Link>
                  </div>
                </div>
              );
            })}
          </div>

          <div className="card mt-0 -mt-px">
            <Pagination page={page} pageSize={pageSize} total={total} totalPages={totalPages}
              onPage={setPage} onPageSize={setPageSize} />
          </div>
        </>
      )}

      {/* Modal facturar cuota (factura por cuota, directa desde la fila) */}
      <Modal
        open={facturarCuota !== null}
        onClose={() => !guardandoFactura && setFacturarCuota(null)}
        title={facturarCuota ? `Facturar cuota N° ${facturarCuota.numero_cuota}` : 'Facturar cuota'}
        footer={
          <>
            <button className="btn-secondary" onClick={() => setFacturarCuota(null)} disabled={guardandoFactura}>Cancelar</button>
            <button className="btn-primary" onClick={guardarFactura} disabled={guardandoFactura || cargaFactura.subiendo || cargaDocsFactura.subiendo}>{guardandoFactura ? 'Facturando…' : 'Facturar'}</button>
          </>
        }
      >
        {facturarCuota && (
          <div className="space-y-4">
            <div className="rounded-md bg-slate-50 ring-1 ring-slate-200 px-3 py-2 text-xs text-slate-600 space-y-0.5">
              <div><span className="text-slate-400">Cliente:</span> <span className="text-slate-800 font-medium">{facturarCuota.cliente?.nombre}</span></div>
              <div>
                <span className="text-slate-400">{facturarCuota.servicio ? 'Servicio' : 'Plan'}:</span>{' '}
                <span className="font-mono text-slate-800">{facturarCuota.servicio?.codigo || `Plan de mantenimiento${facturarCuota.mantenimiento_plan ? ` #${facturarCuota.mantenimiento_plan.id}` : ''}`}</span>
              </div>
              <div>
                <span className="text-slate-400">{facturarCuota.detalle_mensual ? 'Mes:' : 'Cuota:'}</span>{' '}
                {etiquetaCuota(facturarCuota)} · vence {formatFecha(facturarCuota.fecha_vencimiento)}
              </div>
              {facturarCuota.detalle_mensual && (
                <div className="mt-2 rounded-md ring-1 ring-slate-200 bg-white p-2">
                  <div className="text-[10px] uppercase tracking-wide text-slate-500 mb-1">
                    Mantenimientos del mes ({facturarCuota.detalle_mensual.total_visitas})
                  </div>
                  {facturarCuota.detalle_mensual.detalle.length === 0 ? (
                    <p className="text-slate-500">Sin mantenimientos programados este mes.</p>
                  ) : (
                    <ul className="space-y-0.5">
                      {facturarCuota.detalle_mensual.detalle.map(d => (
                        <li key={d.id_ascensor} className="flex items-start justify-between gap-2">
                          <span className="font-mono">{d.codigo} <span className="font-sans text-slate-500">× {d.visitas}</span></span>
                          <span className="text-slate-500 text-right">{d.fechas.map(x => formatFecha(x.fecha)).join(', ')}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                  <p className="text-[10px] text-slate-500 mt-1">El importe del mes es fijo y no varía con estos mantenimientos.</p>
                </div>
              )}
              {facturarCuota.facturacion_parcial && (
                <div className="text-amber-600">Este cobro ya factura por cuota.</div>
              )}
            </div>
            <div>
              <label className="label">Tipo de comprobante *</label>
              <select className="select" value={factura.tipo_comprobante}
                onChange={e => setFactura(f => ({ ...f, tipo_comprobante: e.target.value }))}>
                {TIPOS_COMPROBANTE.map(t => <option key={t.codigo} value={t.codigo}>{t.etiqueta}</option>)}
              </select>
            </div>
            <div>
              <label className="label">Número de comprobante *</label>
              <input className="input" value={factura.numero_factura} onChange={e => setFactura(f => ({ ...f, numero_factura: e.target.value }))} placeholder={ejemploNumeroComprobante(factura.tipo_comprobante)} />
            </div>
            <div>
              <label className="label">Fecha de emisión *</label>
              <input type="date" className="input" value={factura.fecha_emision} onChange={e => setFactura(f => ({ ...f, fecha_emision: e.target.value }))} />
            </div>
            <div>
              <label className="label">Monto</label>
              <input className="input bg-slate-100 cursor-not-allowed" value={formatMonto(facturarCuota.monto, facturarCuota.cobro?.moneda)} readOnly />
              <p className="text-xs text-slate-500 mt-1">Fijado por el monto de la cuota.</p>
            </div>
            <CampoNumerosOperacion
              value={factura.numeros_operacion}
              onChange={numeros_operacion => setFactura(f => ({ ...f, numeros_operacion }))}
            />
            <ArchivosFacturaBorrador
              value={factura.archivos}
              setValue={fn => setFactura(f => ({ ...f, archivos: fn(f.archivos) }))}
              carga={cargaFactura}
            />
            <DocumentosAdicionalesBorrador
              value={factura.documentos}
              onChange={documentos => setFactura(f => ({ ...f, documentos }))}
              carga={cargaDocsFactura}
            />
          </div>
        )}
      </Modal>
    </>
  );
}

function Resumen({ label, value, cls = '' }) {
  return (
    <div>
      <div className="text-[10px] uppercase tracking-wider text-slate-400">{label}</div>
      <div className={`text-lg font-semibold ${cls}`}>{value}</div>
    </div>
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
