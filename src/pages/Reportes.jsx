import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { reportesService, clientesService, tecnicosService, tiposServicioService, ascensoresService, cuentasBancariasService } from '../services';
import PageHeader from '../components/common/PageHeader.jsx';
import Loader from '../components/common/Loader.jsx';
import EmptyState from '../components/common/EmptyState.jsx';
import Pagination from '../components/common/Pagination.jsx';
import RangeCalendar from '../components/common/RangeCalendar.jsx';
import DateRangePicker from '../components/common/DateRangePicker.jsx';
import ThOrden from '../components/common/ThOrden.jsx';
import { useOrdenLocal } from '../hooks/useOrdenTabla.js';
import { accesorDe, ordenarFilas, siguienteOrden } from '../utils/ordenTabla.js';
import { useToast } from '../components/common/Toast.jsx';
import { useAuth } from '../features/auth/AuthContext.jsx';
import { formatFecha, formatFechaHora, formatMonto, badgeEstado, codigosAscensores, resumenAscensores, hoyISO } from '../utils/formatters.js';
import { prepararTablaExcel, insertarColumnaMoneda, celdaNumerica, etiquetaMoneda, FORMATO_EXCEL } from '../utils/excelNumeros.js';
import { generarReportePDF } from '../utils/pdfReport.js';
import { esFacturado } from '../utils/estadoFactura.js';
import { ESTADOS_EMERGENCIA, ESTADOS_CORRECTIVO } from '../utils/estadoServicio.js';
import { opcionesUrgencia, etiquetaUrgencia, badgeUrgencia } from '../utils/urgenciaAtencion.js';

import { usePersistentState } from '../utils/usePersistentState.js';
// Categoría agrupa los reportes operativos por entidad del negocio. El selector
// superior actúa como filtro de la lista de tabs. "todos" muestra todos.
const CATEGORIAS = [
  { codigo: 'todos',           label: 'Todos' },
  { codigo: 'mantenimientos',  label: 'Mantenimientos' },
  { codigo: 'emergencias',     label: 'Emergencias' },
  { codigo: 'correctivos',     label: 'Correctivos' },
  { codigo: 'leads',           label: 'Leads' },
  { codigo: 'atencion_rapida', label: 'Atención rápida' }
];

const ESTADOS_ATENCION = ['nueva', 'en_proceso', 'convertida', 'descartada'];

// `ocultarPara: [rol…]` retira un reporte de la lista para esos roles. A
// diferencia de `finanzas`, no es por el tipo de dato sino por decisión de
// negocio sobre quién consulta qué.
//
// `finanzas: true` marca los reportes cuyo CONTENIDO es económico (cobranza,
// mora, facturación, ingresos): no se pueden mostrar "sin la columna de importe"
// porque el importe es el reporte. Se ocultan a los roles sin visibilidad
// financiera —Coordinador incluido—; el backend además cierra sus endpoints.
const TABS = [
  { key: 'Operativos', codigo: 'operativos', filtros: ['desde', 'hasta', 'id_cliente', 'id_tecnico', 'id_ascensor', 'id_tipo_servicio', 'estado_servicio'] },
  { key: 'Servicios finalizados', codigo: 'servicios_finalizados', filtros: ['desde', 'hasta', 'id_cliente', 'id_tecnico', 'id_tipo_servicio'] },
  { key: 'Emergencias atendidas', codigo: 'emergencias_atendidas', categoria: 'emergencias', filtros: ['desde', 'hasta', 'id_cliente', 'estado_emergencia', 'nivel_urgencia'] },
  { key: 'Correctivos', codigo: 'correctivos', categoria: 'correctivos', filtros: ['desde', 'hasta', 'id_cliente', 'estado_correctivo', 'nivel_urgencia'] },
  { key: 'Mant. cumplidos', codigo: 'mantenimientos_cumplidos', categoria: 'mantenimientos', filtros: ['desde', 'hasta', 'id_cliente', 'id_ascensor'] },
  { key: 'Mant. vencidos', codigo: 'mantenimientos_vencidos', categoria: 'mantenimientos', filtros: [] },
  { key: 'Mant. por cliente', codigo: 'mantenimientos_por_cliente', categoria: 'mantenimientos', filtros: [] },
  { key: 'Mant. sin servicio', codigo: 'mantenimientos_sin_servicio', categoria: 'mantenimientos', filtros: ['desde', 'hasta'] },
  { key: 'Pendientes de cobro', codigo: 'pendientes_cobro', filtros: ['id_cliente'], finanzas: true },
  { key: 'Cobros vencidos', codigo: 'cobros_vencidos', filtros: ['id_cliente'], finanzas: true },
  { key: 'Mora por cliente', codigo: 'mora_cliente', filtros: [], finanzas: true },
  { key: 'Abonos', codigo: 'abonos', filtros: ['desde', 'hasta'], finanzas: true },
  { key: 'Ingresos por banco', codigo: 'ingresos_por_banco', filtros: ['desde', 'hasta', 'id_cuenta_bancaria', 'banco', 'moneda'], finanzas: true },
  { key: 'Facturados', codigo: 'facturados', filtros: [], finanzas: true },
  { key: 'No facturados', codigo: 'no_facturados', filtros: [], finanzas: true },
  { key: 'Cobros (general)', codigo: 'cobros', filtros: [], finanzas: true },
  { key: 'Productividad técnicos', codigo: 'tecnicos', filtros: [] },
  // El Coordinador gestiona leads en su módulo, pero no accede a su reporte.
  { key: 'Leads', codigo: 'leads', categoria: 'leads', filtros: ['desde', 'hasta'], ocultarPara: ['coordinador'] },
  { key: 'Atención rápida', codigo: 'atenciones_rapidas', categoria: 'atencion_rapida', filtros: ['desde', 'hasta', 'id_cliente', 'estado_atencion', 'nivel_urgencia'] },
  { key: 'Ascensores', codigo: 'ascensores', filtros: [] },
  { key: 'Hist. téc. ascensor', codigo: 'historial_tecnico_ascensor', filtros: ['id_ascensor'] },
  // Exclusivo del Super Admin: estado de los edificios por cliente (activos vs inactivos).
  { key: 'Edificios por cliente', codigo: 'clientes_estado_edificios', filtros: [], soloSA: true }
];

const ESTADOS_SERVICIO = [
  'Borrador', 'Pendiente', 'Asignado', 'En curso', 'Finalizado', 'En revisión administrativa',
  'A gestión de cobro', 'En cobro', 'Cobrado parcial', 'Cobrado total', 'Facturado', 'Cerrado', 'Cancelado'
];

function fetcher(codigo, params) {
  switch (codigo) {
    case 'operativos': return reportesService.operativos(params);
    case 'servicios_finalizados': return reportesService.serviciosFinalizados(params);
    case 'emergencias_atendidas': return reportesService.emergenciasAtendidas(params);
    case 'correctivos': return reportesService.correctivos(params);
    case 'atenciones_rapidas': return reportesService.atencionesRapidas(params);
    case 'mantenimientos_cumplidos': return reportesService.mantenimientosCumplidos(params);
    case 'mantenimientos_vencidos': return reportesService.mantenimientosVencidos(params);
    case 'mantenimientos_por_cliente': return reportesService.mantenimientosPorCliente(params);
    case 'mantenimientos_sin_servicio': return reportesService.mantenimientosProgramadosSinServicio(params);
    case 'pendientes_cobro': return reportesService.pendientesDeCobro(params);
    case 'cobros_vencidos': return reportesService.cobrosVencidos(params);
    case 'mora_cliente': return reportesService.moraPorCliente();
    case 'abonos': return reportesService.abonosRegistrados(params);
    case 'ingresos_por_banco': return reportesService.ingresosPorBanco(params);
    case 'facturados': return reportesService.facturados({ facturados: 1 });
    case 'no_facturados': return reportesService.facturados({ facturados: 0 });
    case 'cobros': return reportesService.cobros();
    case 'tecnicos': return reportesService.tecnicos();
    case 'leads': return reportesService.leads(params);
    case 'ascensores': return reportesService.ascensores();
    case 'historial_tecnico_ascensor': return params.id_ascensor ? reportesService.historialTecnicoAscensor(params) : Promise.resolve(null);
    case 'clientes_estado_edificios': return reportesService.clientesEstadoEdificios();
    default: return Promise.resolve([]);
  }
}

export default function Reportes() {
  // Categoría, reporte, filtros, página y orden se recuerdan al salir y volver
  // (usePersistentState). Del reporte se guarda solo su código.
  const [categoria, setCategoria] = usePersistentState('reportes:categoria', 'todos');
  const [tabCodigo, setTabCodigo] = usePersistentState('reportes:tab', TABS[0].codigo);
  const tab = TABS.find(t => t.codigo === tabCodigo) || TABS[0];
  const setTab = (t) => setTabCodigo(t.codigo);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [filtros, setFiltros] = usePersistentState('reportes:filtros', {});
  const [clientes, setClientes] = useState([]);
  const [tecnicos, setTecnicos] = useState([]);
  const [tipos, setTipos] = useState([]);
  const [ascensores, setAscensores] = useState([]);
  const [cuentasBancarias, setCuentasBancarias] = useState([]);
  const toast = useToast();
  const { puedeVerPrecio, esSuperAdmin, rol } = useAuth();
  // Pestañas visibles según rol: SA-only, financieras y las vetadas a ciertos
  // roles se filtran aquí.
  const tabsVisibles = useMemo(
    () => TABS.filter(t =>
      (!t.soloSA || esSuperAdmin)
      && (!t.finanzas || puedeVerPrecio)
      && !(t.ocultarPara || []).includes(rol)
    ),
    [esSuperAdmin, puedeVerPrecio, rol]
  );
  // Una categoría sin reportes visibles no se ofrece: sería un filtro que deja
  // la pantalla en blanco.
  const categoriasVisibles = useMemo(
    () => CATEGORIAS.filter(c => c.codigo === 'todos' || tabsVisibles.some(t => t.categoria === c.codigo)),
    [tabsVisibles]
  );

  useEffect(() => {
    Promise.all([
      clientesService.list().catch(() => []),
      // Con los ELIMINADOS: su historial sigue en los reportes y se debe poder
      // filtrar por ellos (van rotulados en el selector).
      tecnicosService.list({ incluir_eliminados: 1 }).catch(() => []),
      tiposServicioService.list().catch(() => []),
      ascensoresService.list().catch(() => []),
      cuentasBancariasService.list().catch(() => [])
    ]).then(([c, t, ts, a, cb]) => { setClientes(c); setTecnicos(t); setTipos(ts); setAscensores(a); setCuentasBancarias(cb); });
  }, []);

  const bancosUnicos = useMemo(
    () => Array.from(new Set((cuentasBancarias || []).map(c => c.banco).filter(Boolean))).sort(),
    [cuentasBancarias]
  );
  const monedasUnicas = useMemo(
    () => Array.from(new Set((cuentasBancarias || []).map(c => c.moneda).filter(Boolean))).sort(),
    [cuentasBancarias]
  );

  useEffect(() => {
    setLoading(true);
    setData(null);
    fetcher(tab.codigo, filtros).then(setData).catch(() => setData([])).finally(() => setLoading(false));
  }, [tab, JSON.stringify(filtros)]);

  const limpiarFiltros = () => setFiltros({});
  // Cambiar de reporte limpia los filtros; al montar no (se respetan los
  // recordados de la visita anterior).
  const tabPrevioRef = useRef(tab.codigo);
  useEffect(() => {
    if (tabPrevioRef.current === tab.codigo) return;
    tabPrevioRef.current = tab.codigo;
    limpiarFiltros();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab.codigo]);

  // Cambiar de tab limpia los datos de inmediato para evitar un render
  // transitorio con la data del tab anterior (cada reporte tiene otro shape).
  const seleccionarTab = (t) => { setData(null); setTab(t); };

  // Paginación de la tabla. Es de cliente a propósito: la analítica y las
  // exportaciones necesitan el dataset completo (totales, top-N, series por
  // mes), así que el reporte se sigue trayendo entero y lo que se recorta es
  // solo lo que se pinta. Evita montar miles de <tr> de golpe.
  const [page, setPage] = usePersistentState('reportes:pagina', 1);
  const [pageSize, setPageSize] = usePersistentState('reportes:tamano', 50);
  const clavePagina = JSON.stringify([tab.codigo, filtros, pageSize]);
  const clavePaginaPreviaRef = useRef(clavePagina);
  useEffect(() => {
    if (clavePaginaPreviaRef.current === clavePagina) return;
    clavePaginaPreviaRef.current = clavePagina;
    setPage(1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clavePagina]);

  // Orden por columna (pulsando la cabecera). Cada reporte guarda el suyo, así
  // que cambiar de pestaña no arrastra el orden de otra. Se aplica al dataset
  // COMPLETO antes de cortar la página —y cambiarlo vuelve a la página 1—; la
  // analítica sigue leyendo `data` tal cual y las exportaciones salen en el
  // mismo orden que la pantalla.
  const [ordenes, setOrdenes] = usePersistentState('reportes:ordenes', {});
  const estadoOrden = ordenes[tab.codigo] || SIN_ORDEN;
  const orden = useMemo(() => ({
    ...estadoOrden,
    alternar: (campo) => {
      setOrdenes(prev => ({ ...prev, [tab.codigo]: siguienteOrden(prev[tab.codigo], campo) }));
      setPage(1);
    }
  }), [estadoOrden, tab.codigo]);
  const datosOrdenados = useMemo(
    () => ordenarReporte(tab.codigo, data, estadoOrden),
    [tab.codigo, data, estadoOrden]
  );

  // Mientras se exporta, la tabla se renderiza completa: tanto el Excel como el
  // PDF se construyen leyendo el <table> del DOM, y una tabla paginada haría
  // que se exportara únicamente la página visible.
  const [exportandoTabla, setExportandoTabla] = useState(false);

  const esListaPaginable = Array.isArray(data);
  const totalFilas = esListaPaginable ? data.length : 0;
  const totalPages = Math.max(1, Math.ceil(totalFilas / pageSize));
  // Página recordada que ya no existe con los datos actuales: la última.
  useEffect(() => {
    if (esListaPaginable && page > totalPages) setPage(totalPages);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [esListaPaginable, totalPages]);
  const datosTabla = useMemo(() => {
    if (!esListaPaginable || exportandoTabla) return datosOrdenados;
    return datosOrdenados.slice((page - 1) * pageSize, page * pageSize);
  }, [datosOrdenados, esListaPaginable, exportandoTabla, page, pageSize]);

  const printRef = useRef(null);

  /**
   * Ejecuta `fn` con la tabla completa montada en el DOM. `flushSync` fuerza el
   * re-render antes de leerla, porque `fn` inspecciona el DOM de forma síncrona.
   */
  const conTablaCompleta = async (fn) => {
    flushSync(() => setExportandoTabla(true));
    try {
      return await fn();
    } finally {
      setExportandoTabla(false);
    }
  };

  const hayDatos = () => {
    if (tab.codigo === 'leads') return !!data?.leads?.length;
    if (tab.codigo === 'historial_tecnico_ascensor') return !!data;
    if (tab.codigo === 'ingresos_por_banco') return Array.isArray(data?.grupos) && data.grupos.length > 0;
    return Array.isArray(data) && data.length > 0;
  };

  const tablaHTMLDeDOM = () => {
    const tabla = printRef.current?.querySelector('table');
    if (!tabla) return null;
    const clon = tabla.cloneNode(true);
    // Las cabeceras ordenables llevan un botón con flecha: a Excel va solo el título.
    clon.querySelectorAll('th button').forEach(b => b.replaceWith(b.textContent));
    clon.querySelectorAll('th[aria-sort]').forEach(th => th.removeAttribute('aria-sort'));
    clon.querySelectorAll('.row-vencido').forEach(tr => tr.setAttribute('style', 'background:#fef2f2'));
    clon.querySelectorAll('[class*="badge-"]').forEach(el => el.setAttribute('style', 'padding:1px 6px;border-radius:4px;font-size:10px;border:1px solid #cbd5e1'));
    // Importes y cantidades salen como celdas NUMÉRICAS (sumables en Excel), no
    // como el texto formateado que se ve en pantalla. Se aplica sobre el clon
    // para no alterar la tabla que sigue en el DOM (ni la que usa el PDF).
    // Columna "Moneda" derivada del símbolo de los importes: en Excel el número
    // ya no lo lleva, y así se pueden filtrar y sumar soles y dólares aparte.
    insertarColumnaMoneda(clon);
    prepararTablaExcel(clon);
    return clon.outerHTML;
  };

  const resumenAnaliticoTexto = () => {
    if (!Array.isArray(data) && tab.codigo !== 'leads' && tab.codigo !== 'ingresos_por_banco') return [];
    const cfg = buildAnalitica(tab.codigo, data, puedeVerPrecio);
    return cfg?.analisis || [];
  };

  const fechaHora = () => new Date().toLocaleString('es-PE', { timeZone: 'America/Lima' });

  const filtrosLegibles = () => {
    const partes = [];
    if (filtros.desde) partes.push(`Desde: ${filtros.desde}`);
    if (filtros.hasta) partes.push(`Hasta: ${filtros.hasta}`);
    if (filtros.id_cliente) partes.push(`Cliente: ${clientes.find(c => String(c.id) === String(filtros.id_cliente))?.nombre || filtros.id_cliente}`);
    if (filtros.id_tecnico) partes.push(`Técnico: ${tecnicos.find(t => String(t.id) === String(filtros.id_tecnico))?.nombre || filtros.id_tecnico}`);
    if (filtros.id_ascensor) partes.push(`Ascensor: ${ascensores.find(a => String(a.id) === String(filtros.id_ascensor))?.codigo || filtros.id_ascensor}`);
    if (filtros.id_tipo_servicio) partes.push(`Tipo: ${tipos.find(t => String(t.id) === String(filtros.id_tipo_servicio))?.nombre || filtros.id_tipo_servicio}`);
    if (filtros.estado_servicio) partes.push(`Estado: ${filtros.estado_servicio}`);
    if (filtros.estado_emergencia) partes.push(`Estado emerg.: ${filtros.estado_emergencia}`);
    if (filtros.nivel_urgencia) partes.push(`${tab.codigo === 'atenciones_rapidas' ? 'Urgencia' : 'Estado interno'}: ${etiquetaUrgencia(filtros.nivel_urgencia)}`);
    if (filtros.id_cuenta_bancaria) {
      const cb = cuentasBancarias.find(c => String(c.id) === String(filtros.id_cuenta_bancaria));
      partes.push(`Cuenta: ${cb ? `${cb.banco} · ${cb.nombre}` : filtros.id_cuenta_bancaria}`);
    }
    if (filtros.banco) partes.push(`Banco: ${filtros.banco}`);
    if (filtros.moneda) partes.push(`Moneda: ${filtros.moneda}`);
    return partes;
  };

  const exportarExcel = () => {
    if (!hayDatos()) return toast.error('No hay datos para exportar');
    return conTablaCompleta(() => {
    const tablaHTML = tablaHTMLDeDOM();
    if (!tablaHTML) return toast.error('No se encontró la tabla');
    const analisis = resumenAnaliticoTexto();
    const filtrosTxt = filtrosLegibles();
    const html = `
<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel" xmlns="http://www.w3.org/TR/REC-html40">
<head>
<meta charset="UTF-8">
<style>
  table{border-collapse:collapse;font-family:Arial,sans-serif;font-size:11px}
  th{background:#1e293b;color:#fff;padding:6px 8px;text-align:left;border:1px solid #475569}
  td{padding:5px 8px;border:1px solid #cbd5e1}
  .titulo{font-size:16px;font-weight:bold;color:#0f172a}
  .meta{font-size:11px;color:#475569}
  .h{font-weight:bold;background:#f1f5f9}
</style>
</head>
<body>
<div class="titulo">${tab.key}</div>
<div class="meta">Generado: ${fechaHora()}</div>
${filtrosTxt.length ? `<div class="meta">Filtros: ${filtrosTxt.join(' · ')}</div>` : ''}
<br/>
${tablaHTML}
${analisis.length ? `<br/><div class="h">Resumen analítico</div><ul>${analisis.map(a => `<li>${a}</li>`).join('')}</ul>` : ''}
</body>
</html>`.trim();
    const blob = new Blob([new Uint8Array([0xEF, 0xBB, 0xBF]), html], { type: 'application/vnd.ms-excel;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `reporte_${tab.codigo}_${hoyISO()}.xls`;
    a.click();
    URL.revokeObjectURL(url);
    toast.success('Excel descargado');
    });
  };

  const exportarPDF = async () => {
    if (!hayDatos()) return toast.error('No hay datos para exportar');
    return conTablaCompleta(async () => {
    const tablaEl = printRef.current?.querySelector('table');
    if (!tablaEl) return toast.error('No se encontró la tabla');
    const analitica = Array.isArray(data) || tab.codigo === 'leads' || tab.codigo === 'ingresos_por_banco'
      ? buildAnalitica(tab.codigo, data, puedeVerPrecio)
      : null;
    try {
      await generarReportePDF({
        titulo: tab.key,
        subtitulo: 'Análisis operativo y financiero',
        fechaHora: fechaHora(),
        filtros: filtrosLegibles(),
        analitica,
        tablaEl,
        nombreArchivo: `Reporte_${tab.codigo}_${hoyISO()}.pdf`
      });
      toast.success('PDF descargado');
    } catch (err) {
      console.error(err);
      toast.error('Error al generar el PDF');
    }
    });
  };

  const setF = (k, v) => setFiltros(p => ({ ...p, [k]: v || undefined }));

  return (
    <>
      <PageHeader title="Reportes" subtitle="Análisis operativo y financiero"
        actions={
          <>
            <button onClick={exportarExcel} className="btn-secondary" disabled={!hayDatos()}>Exportar Excel</button>
            <button onClick={exportarPDF} className="btn-primary" disabled={!hayDatos()}>Exportar PDF</button>
          </>
        } />

      <div className="card mb-2">
        <div className="px-2 py-2 flex gap-1 overflow-x-auto scroll-thin">
          {categoriasVisibles.map(c => (
            <button
              key={c.codigo}
              onClick={() => {
                setCategoria(c.codigo);
                const visibles = c.codigo === 'todos' ? tabsVisibles : tabsVisibles.filter(t => t.categoria === c.codigo);
                if (visibles.length > 0 && !visibles.some(t => t.codigo === tab.codigo)) {
                  seleccionarTab(visibles[0]);
                }
              }}
              className={`px-3 py-1.5 text-xs uppercase tracking-wide font-semibold rounded-md whitespace-nowrap ${categoria === c.codigo ? 'bg-brand-600 text-white' : 'text-slate-500 hover:bg-slate-100'}`}>
              {c.label}
            </button>
          ))}
        </div>
      </div>

      <div className="card mb-4">
        <div className="px-2 py-2 flex gap-1 overflow-x-auto scroll-thin">
          {tabsVisibles
            .filter(t => categoria === 'todos' || t.categoria === categoria)
            .map(t => (
              <button key={t.codigo} onClick={() => seleccionarTab(t)}
                className={`px-3 py-1.5 text-sm rounded-md whitespace-nowrap ${tab.codigo === t.codigo ? 'bg-brand-50 text-brand-700 font-medium' : 'text-slate-600 hover:bg-slate-100'}`}>
                {t.key}
              </button>
            ))}
        </div>
      </div>

      {tab.filtros.length > 0 && (
        <div className="card mb-4">
          <div className="p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {/* Rango en UN solo calendario (con selección de mes completo), en
                vez de dos inputs de fecha sueltos: el periodo es un dato único
                y elegirlo por partes obliga a acertar el último día del mes.
                Mismo control que usan Contabilidad, Cobros y Facturas. */}
            {(tab.filtros.includes('desde') || tab.filtros.includes('hasta')) && (
              <div>
                <label className="label">Periodo</label>
                <DateRangePicker
                  desde={filtros.desde || ''}
                  hasta={filtros.hasta || ''}
                  onChange={({ desde, hasta }) => setFiltros(f => ({ ...f, desde: desde || undefined, hasta: hasta || undefined }))}
                  placeholder="Rango de fechas o mes"
                />
              </div>
            )}
            {tab.filtros.includes('id_cliente') && (
              <div>
                <label className="label">Cliente</label>
                <select className="select" value={filtros.id_cliente || ''} onChange={e => setF('id_cliente', e.target.value)}>
                  <option value="">Todos</option>
                  {clientes.map(c => <option key={c.id} value={c.id}>{c.nombre}</option>)}
                </select>
              </div>
            )}
            {tab.filtros.includes('id_tecnico') && (
              <div>
                <label className="label">Técnico</label>
                <select className="select" value={filtros.id_tecnico || ''} onChange={e => setF('id_tecnico', e.target.value)}>
                  <option value="">Todos</option>
                  {tecnicos.map(t => <option key={t.id} value={t.id}>{t.nombre}{t.fecha_eliminacion ? ' (eliminado)' : ''}</option>)}
                </select>
              </div>
            )}
            {tab.filtros.includes('id_ascensor') && (
              <div>
                <label className="label">Ascensor {tab.codigo === 'historial_tecnico_ascensor' ? '*' : ''}</label>
                <select className="select" value={filtros.id_ascensor || ''} onChange={e => setF('id_ascensor', e.target.value)}>
                  <option value="">Todos</option>
                  {ascensores.map(a => <option key={a.id} value={a.id}>{a.codigo}</option>)}
                </select>
              </div>
            )}
            {tab.filtros.includes('id_tipo_servicio') && (
              <div>
                <label className="label">Tipo de servicio</label>
                <select className="select" value={filtros.id_tipo_servicio || ''} onChange={e => setF('id_tipo_servicio', e.target.value)}>
                  <option value="">Todos</option>
                  {tipos.map(t => <option key={t.id} value={t.id}>{t.nombre}</option>)}
                </select>
              </div>
            )}
            {tab.filtros.includes('estado_servicio') && (
              <div>
                <label className="label">Estado</label>
                <select className="select" value={filtros.estado_servicio || ''} onChange={e => setF('estado_servicio', e.target.value)}>
                  <option value="">Todos</option>
                  {ESTADOS_SERVICIO.map(s => <option key={s}>{s}</option>)}
                </select>
              </div>
            )}
            {tab.filtros.includes('estado_emergencia') && (
              <div>
                <label className="label">Estado emergencia</label>
                <select className="select" value={filtros.estado_emergencia || ''} onChange={e => setF('estado_emergencia', e.target.value)}>
                  <option value="">Todos</option>
                  {ESTADOS_EMERGENCIA.map(s => <option key={s}>{s}</option>)}
                </select>
              </div>
            )}
            {tab.filtros.includes('estado_correctivo') && (
              <div>
                <label className="label">Estado correctivo</label>
                <select className="select" value={filtros.estado_correctivo || ''} onChange={e => setF('estado_correctivo', e.target.value)}>
                  <option value="">Todos</option>
                  {ESTADOS_CORRECTIVO.map(s => <option key={s}>{s}</option>)}
                </select>
              </div>
            )}
            {tab.filtros.includes('estado_atencion') && (
              <div>
                <label className="label">Estado atención</label>
                <select className="select" value={filtros.estado_atencion || ''} onChange={e => setF('estado_atencion', e.target.value)}>
                  <option value="">Todos</option>
                  {ESTADOS_ATENCION.map(s => <option key={s} value={s}>{s}</option>)}
                </select>
              </div>
            )}
            {tab.filtros.includes('nivel_urgencia') && (
              <div>
                {/* Emergencias y correctivos: «Estado interno»; atención rápida: urgencia. */}
                <label className="label">{tab.codigo === 'atenciones_rapidas' ? 'Urgencia' : 'Estado interno'}</label>
                <select className="select" value={filtros.nivel_urgencia || ''} onChange={e => setF('nivel_urgencia', e.target.value)}>
                  <option value="">Todas</option>
                  {(OPCIONES_URGENCIA_REPORTE[tab.codigo] || []).map(u => <option key={u.codigo} value={u.codigo}>{u.etiqueta}</option>)}
                </select>
              </div>
            )}
            {tab.filtros.includes('id_cuenta_bancaria') && (
              <div>
                <label className="label">Cuenta bancaria</label>
                <select className="select" value={filtros.id_cuenta_bancaria || ''} onChange={e => setF('id_cuenta_bancaria', e.target.value)}>
                  <option value="">Todas</option>
                  {cuentasBancarias.map(c => (
                    <option key={c.id} value={c.id}>{c.banco} · {c.nombre} ({c.moneda})</option>
                  ))}
                </select>
              </div>
            )}
            {tab.filtros.includes('banco') && (
              <div>
                <label className="label">Banco</label>
                <select className="select" value={filtros.banco || ''} onChange={e => setF('banco', e.target.value)} disabled={!!filtros.id_cuenta_bancaria}>
                  <option value="">Todos</option>
                  {bancosUnicos.map(b => <option key={b} value={b}>{b}</option>)}
                </select>
              </div>
            )}
            {tab.filtros.includes('moneda') && (
              <div>
                <label className="label">Moneda</label>
                <select className="select" value={filtros.moneda || ''} onChange={e => setF('moneda', e.target.value)} disabled={!!filtros.id_cuenta_bancaria}>
                  <option value="">Todas</option>
                  {monedasUnicas.map(m => <option key={m} value={m}>{m}</option>)}
                </select>
              </div>
            )}
            <div className="flex items-end"><button onClick={limpiarFiltros} className="btn-secondary w-full">Limpiar filtros</button></div>
          </div>
        </div>
      )}

      {tab.codigo === 'mantenimientos_vencidos' && (
        // Rango de fechas (inicio y fin en un mismo calendario) para acotar los
        // vencidos por su fecha programada. z-20 por el popover (ver nota abajo).
        <div className="card mb-4 relative z-20">
          <div className="p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="lg:col-span-2">
              <label className="label">Rango de fechas (programadas)</label>
              <RangeCalendar
                desde={filtros.desde || ''}
                hasta={filtros.hasta || ''}
                onChange={({ desde, hasta }) => setFiltros(p => ({ ...p, desde: desde || undefined, hasta: hasta || undefined }))}
              />
            </div>
            <div className="flex items-end"><button onClick={limpiarFiltros} className="btn-secondary w-full">Limpiar filtros</button></div>
          </div>
        </div>
      )}

      {tab.codigo === 'mantenimientos_por_cliente' && (
        // z-20: cada .card crea su propio contexto de apilado (backdrop-blur),
        // así que elevamos el de filtros para que el popover del calendario
        // quede por encima de la tabla (card hermana posterior).
        <div className="card mb-4 relative z-20">
          <div className="p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div>
              <label className="label">Cliente</label>
              <select className="select" value={filtros.id_cliente || ''} onChange={e => setF('id_cliente', e.target.value)}>
                <option value="">Todos</option>
                {clientes.map(c => <option key={c.id} value={c.id}>{c.nombre}</option>)}
              </select>
            </div>
            <div>
              <label className="label">Rango de fechas (programadas)</label>
              <RangeCalendar
                desde={filtros.desde || ''}
                hasta={filtros.hasta || ''}
                onChange={({ desde, hasta }) => setFiltros(p => ({ ...p, desde: desde || undefined, hasta: hasta || undefined }))}
              />
            </div>
            <div className="flex items-end"><button onClick={limpiarFiltros} className="btn-secondary w-full">Limpiar filtros</button></div>
          </div>
        </div>
      )}

      <div ref={printRef}>
      {!loading && tab.codigo !== 'historial_tecnico_ascensor' && (
        (Array.isArray(data) && data.length > 0)
        || (tab.codigo === 'leads' && data?.leads?.length > 0)
        || (tab.codigo === 'ingresos_por_banco' && data?.grupos?.length > 0)
      ) && (
        <div className="card mb-4">
          <BloqueAnalitica codigo={tab.codigo} data={data} puedeVerPrecio={puedeVerPrecio} />
        </div>
      )}

      <div className="card">
        {loading ? <Loader /> : (
          <div className="overflow-x-auto scroll-thin">
            {tab.codigo === 'operativos' && Array.isArray(data) && <TablaOperativos data={datosTabla} orden={orden} puedeVerPrecio={puedeVerPrecio} />}
            {tab.codigo === 'servicios_finalizados' && Array.isArray(data) && <TablaServiciosFinalizados data={datosTabla} orden={orden} puedeVerPrecio={puedeVerPrecio} />}
            {tab.codigo === 'emergencias_atendidas' && Array.isArray(data) && <TablaEmergencias data={datosTabla} orden={orden} />}
            {tab.codigo === 'correctivos' && Array.isArray(data) && <TablaCorrectivos data={datosTabla} orden={orden} />}
            {tab.codigo === 'atenciones_rapidas' && Array.isArray(data) && <TablaAtencionesRapidas data={datosTabla} orden={orden} />}
            {tab.codigo === 'mantenimientos_cumplidos' && Array.isArray(data) && <TablaMantenimientosCumplidos data={datosTabla} orden={orden} puedeVerPrecio={puedeVerPrecio} />}
            {tab.codigo === 'mantenimientos_vencidos' && Array.isArray(data) && <TablaMantVencidos data={datosTabla} orden={orden} />}
            {tab.codigo === 'mantenimientos_por_cliente' && Array.isArray(data) && <TablaMantPorCliente data={datosTabla} orden={orden} />}
            {tab.codigo === 'mantenimientos_sin_servicio' && Array.isArray(data) && <TablaMantSinServicio data={datosTabla} orden={orden} puedeVerPrecio={puedeVerPrecio} />}
            {tab.codigo === 'pendientes_cobro' && Array.isArray(data) && <TablaPendientesCobro data={datosTabla} orden={orden} />}
            {tab.codigo === 'cobros_vencidos' && Array.isArray(data) && <TablaCobrosVencidos data={datosTabla} orden={orden} />}
            {tab.codigo === 'mora_cliente' && Array.isArray(data) && <TablaMora data={datosTabla} orden={orden} />}
            {tab.codigo === 'abonos' && Array.isArray(data) && <TablaAbonos data={datosTabla} orden={orden} />}
            {tab.codigo === 'ingresos_por_banco' && data?.grupos && <TablaIngresosPorBanco data={datosOrdenados} orden={orden} />}
            {(tab.codigo === 'facturados' || tab.codigo === 'no_facturados') && Array.isArray(data) && <TablaFact data={datosTabla} orden={orden} puedeVerPrecio={puedeVerPrecio} />}
            {tab.codigo === 'cobros' && Array.isArray(data) && <TablaCobros data={datosTabla} orden={orden} />}
            {tab.codigo === 'tecnicos' && Array.isArray(data) && <TablaTecnicos data={datosTabla} orden={orden} />}
            {tab.codigo === 'leads' && data?.leads && <BloqueLeads data={datosOrdenados} orden={orden} />}
            {tab.codigo === 'ascensores' && Array.isArray(data) && <TablaAscensores data={datosTabla} orden={orden} />}
            {tab.codigo === 'clientes_estado_edificios' && Array.isArray(data) && <TablaClientesEstadoEdificios data={datosTabla} orden={orden} />}
            {tab.codigo === 'historial_tecnico_ascensor' && (
              !filtros.id_ascensor
                ? <EmptyState title="Seleccione un ascensor" subtitle="Use el filtro para ver el historial técnico" />
                : data ? <HistorialAscensor data={datosOrdenados} orden={orden} puedeVerPrecio={puedeVerPrecio} /> : <EmptyState title="Sin datos" />
            )}
          </div>
        )}
        {/* Oculto durante la exportación: ahí la tabla se pinta completa. */}
        {!loading && esListaPaginable && !exportandoTabla && (
          <Pagination page={page} pageSize={pageSize} total={totalFilas} totalPages={totalPages}
            onPage={setPage} onPageSize={setPageSize} />
        )}
      </div>
      </div>

    </>
  );
}

/* ---------- Orden por columna de los reportes ----------
 * Cada reporte declara sus columnas ordenables (campo → accesor, ver
 * utils/ordenTabla.js) junto a su tabla, y columnasOrdenReporte() las reúne
 * por código. El orden se resuelve en Reportes, sobre el dataset completo y
 * antes de paginar; las tablas solo pintan <ThOrden>. */

const SIN_ORDEN = { campo: null, dir: 'asc' };

/** Técnicos asignados tal como los muestra la celda. */
const tecnicosDe = (servicio) => servicio?.asignaciones?.map(a => a.tecnico?.nombre).join(', ');

// Urgencia de Atención rápida por gravedad y no alfabética: ascendente va de
// baja a alta.
const RANGO_URGENCIA = { baja: 1, media: 2, alta: 3 };
const rangoUrgencia = (fila) => RANGO_URGENCIA[fila?.nivel_urgencia] ?? null;

// Emergencias y correctivos tienen su propio «estado interno» informativo
// (utils/urgenciaAtencion.js): se ordena por el orden de sus opciones y los
// valores anteriores (alta/media/baja) van detrás.
const rangoUrgenciaDe = (modulo) => (fila) => {
  if (!fila?.nivel_urgencia) return null;
  const i = opcionesUrgencia(modulo).findIndex(u => u.codigo === fila.nivel_urgencia);
  return i >= 0 ? i : opcionesUrgencia(modulo).length;
};

// Opciones del filtro «Urgencia» según el reporte.
const OPCIONES_URGENCIA_REPORTE = {
  emergencias_atendidas: opcionesUrgencia('emergencia'),
  correctivos: opcionesUrgencia('correctivo'),
  atenciones_rapidas: ['alta', 'media', 'baja'].map(codigo => ({ codigo, etiqueta: etiquetaUrgencia(codigo) }))
};

// Reportes que no son una lista: lo que se ordena es su listado interno.
const LISTA_INTERNA_REPORTE = {
  leads: 'leads',
  ingresos_por_banco: 'grupos',
  historial_tecnico_ascensor: 'servicios'
};

/**
 * `data` ordenado por la columna activa del reporte. Un campo que el reporte
 * no declara no ordena; en los reportes-objeto se conserva el resto del objeto
 * (totales, desgloses) y solo se reordena su listado.
 */
function ordenarReporte(codigo, data, { campo, dir }) {
  if (!campo || !data) return data;
  const columnas = columnasOrdenReporte(codigo);
  if (!columnas || !Object.prototype.hasOwnProperty.call(columnas, campo)) return data;
  const valor = accesorDe(columnas[campo], campo);
  if (Array.isArray(data)) return ordenarFilas(data, valor, dir);
  const lista = LISTA_INTERNA_REPORTE[codigo];
  if (!lista || !Array.isArray(data[lista])) return data;
  return { ...data, [lista]: ordenarFilas(data[lista], valor, dir) };
}

function columnasOrdenReporte(codigo) {
  switch (codigo) {
    case 'operativos': return COLUMNAS_OPERATIVOS;
    case 'servicios_finalizados': return COLUMNAS_SERVICIOS_FINALIZADOS;
    case 'emergencias_atendidas': return COLUMNAS_EMERGENCIAS;
    case 'correctivos': return COLUMNAS_CORRECTIVOS;
    case 'atenciones_rapidas': return COLUMNAS_ATENCIONES_RAPIDAS;
    case 'mantenimientos_cumplidos': return COLUMNAS_MANT_CUMPLIDOS;
    case 'mantenimientos_vencidos': return COLUMNAS_SERVICIO;
    case 'mantenimientos_por_cliente': return COLUMNAS_MANT_POR_CLIENTE;
    case 'mantenimientos_sin_servicio': return COLUMNAS_MANT_SIN_SERVICIO;
    case 'pendientes_cobro': return COLUMNAS_PENDIENTES_COBRO;
    case 'cobros_vencidos': return COLUMNAS_COBROS_VENCIDOS;
    case 'mora_cliente': return COLUMNAS_MORA;
    case 'abonos': return COLUMNAS_ABONOS;
    case 'ingresos_por_banco': return COLUMNAS_INGRESOS_POR_BANCO;
    case 'facturados':
    case 'no_facturados': return COLUMNAS_FACT;
    case 'cobros': return COLUMNAS_COBROS;
    case 'tecnicos': return COLUMNAS_TECNICOS;
    case 'leads': return COLUMNAS_LEADS;
    case 'ascensores': return COLUMNAS_ASCENSORES;
    case 'clientes_estado_edificios': return COLUMNAS_EDIFICIOS;
    case 'historial_tecnico_ascensor': return COLUMNAS_HISTORIAL_SERVICIOS;
    default: return null;
  }
}

// Columnas comunes de los listados de servicios. «Ascensor» ordena por el
// primer código, el que encabeza la celda («ASC-1 (+2)»).
const COLUMNAS_SERVICIO = {
  codigo: 'codigo',
  cliente: 'cliente.nombre',
  ascensor: s => codigosAscensores(s)[0],
  tipo: 'tipo_servicio.nombre',
  fecha: 'fecha_programada',
  tecnicos: tecnicosDe,
  estado: 'estado_servicio',
  precio: 'precio_interno'
};

const COLUMNAS_OPERATIVOS = {
  ...COLUMNAS_SERVICIO,
  cobrado: 'cobro.total_abonado',
  falta: 'cobro.saldo_pendiente'
};

function TablaOperativos({ data, orden, puedeVerPrecio }) {
  if (data.length === 0) return <EmptyState title="Sin registros" />;
  return (
    <table className="table-base">
      <thead><tr>
        <ThOrden campo="codigo" orden={orden}>Código</ThOrden><ThOrden campo="cliente" orden={orden}>Cliente</ThOrden>
        <ThOrden campo="ascensor" orden={orden}>Ascensor</ThOrden><ThOrden campo="tipo" orden={orden}>Tipo</ThOrden>
        <ThOrden campo="fecha" orden={orden}>Fecha</ThOrden><ThOrden campo="tecnicos" orden={orden}>Técnicos</ThOrden>
        <ThOrden campo="estado" orden={orden}>Estado</ThOrden>
        {puedeVerPrecio && <ThOrden campo="precio" orden={orden} className="text-right">Precio</ThOrden>}
        {puedeVerPrecio && <ThOrden campo="cobrado" orden={orden} className="text-right">Cobrado</ThOrden>}
        {puedeVerPrecio && <ThOrden campo="falta" orden={orden} className="text-right">Falta pagar</ThOrden>}
      </tr></thead>
      <tbody className="divide-y divide-slate-100">
        {data.map((s, idx) => (
          <tr key={s.id ?? `row-${idx}`}>
            <td className="table-td font-mono text-xs">{s.codigo}</td>
            <td className="table-td text-xs">{s.cliente?.nombre}</td>
            <td className="table-td font-mono text-xs" title={codigosAscensores(s).join(', ')}>{resumenAscensores(s)}</td>
            <td className="table-td text-xs">{s.tipo_servicio?.nombre}</td>
            <td className="table-td text-xs">{formatFecha(s.fecha_programada)}</td>
            <td className="table-td text-xs">{tecnicosDe(s) || '—'}</td>
            <td className="table-td"><span className={badgeEstado(s.estado_servicio)}>{s.estado_servicio}</span></td>
            {puedeVerPrecio && <td className="table-td text-right font-mono">{formatMonto(s.precio_interno, s.moneda)}</td>}
            {puedeVerPrecio && <td className="table-td text-right font-mono">{s.cobro ? formatMonto(s.cobro.total_abonado, s.cobro.moneda || s.moneda) : '—'}</td>}
            {puedeVerPrecio && <td className="table-td text-right font-mono">{s.cobro ? formatMonto(s.cobro.saldo_pendiente, s.cobro.moneda || s.moneda) : '—'}</td>}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

// «Cliente / Ascensor» ordena por el cliente, el dato de arriba.
const COLUMNAS_SERVICIOS_FINALIZADOS = {
  realizacion: 'fecha_realizacion',
  codigo: 'servicio.codigo',
  cliente: 'servicio.cliente.nombre',
  tipo: 'servicio.tipo_servicio.nombre',
  tecnicos: r => tecnicosDe(r.servicio),
  estado_admin: 'estado_administrativo',
  cobro: 'estado_cobro',
  factura: 'estado_facturacion',
  precio: 'servicio.precio_interno'
};

function TablaServiciosFinalizados({ data, orden, puedeVerPrecio }) {
  if (data.length === 0) return <EmptyState title="Sin servicios finalizados" />;
  return (
    <table className="table-base">
      <thead><tr>
        <ThOrden campo="realizacion" orden={orden}>Realización</ThOrden><ThOrden campo="codigo" orden={orden}>Código</ThOrden>
        <ThOrden campo="cliente" orden={orden}>Cliente / Ascensor</ThOrden><ThOrden campo="tipo" orden={orden}>Tipo</ThOrden>
        <ThOrden campo="tecnicos" orden={orden}>Técnicos</ThOrden><ThOrden campo="estado_admin" orden={orden}>Estado admin</ThOrden>
        <ThOrden campo="cobro" orden={orden}>Cobro</ThOrden><ThOrden campo="factura" orden={orden}>Factura</ThOrden>
        {puedeVerPrecio && <ThOrden campo="precio" orden={orden} className="text-right">Precio</ThOrden>}
      </tr></thead>
      <tbody className="divide-y divide-slate-100">
        {data.map((r, idx) => (
          <tr key={r.id ?? `row-${idx}`}>
            <td className="table-td text-xs">{formatFecha(r.fecha_realizacion)}</td>
            <td className="table-td font-mono text-xs">{r.servicio?.codigo}</td>
            <td className="table-td text-xs"><div>{r.servicio?.cliente?.nombre}</div><div className="font-mono text-slate-500" title={codigosAscensores(r.servicio).join(', ')}>{resumenAscensores(r.servicio)}</div></td>
            <td className="table-td text-xs">{r.servicio?.tipo_servicio?.nombre}</td>
            <td className="table-td text-xs">{tecnicosDe(r.servicio) || '—'}</td>
            <td className="table-td"><span className={badgeEstado(r.estado_administrativo)}>{r.estado_administrativo}</span></td>
            <td className="table-td"><span className={badgeEstado(r.estado_cobro)}>{r.estado_cobro}</span></td>
            <td className="table-td"><span className={badgeEstado(r.estado_facturacion)}>{r.estado_facturacion}</span></td>
            {puedeVerPrecio && <td className="table-td text-right font-mono">{formatMonto(r.servicio?.precio_interno, r.servicio?.moneda)}</td>}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

const COLUMNAS_EMERGENCIAS = {
  reportada: 'fecha_reporte',
  cliente: 'cliente.nombre',
  ascensor: 'ascensor.codigo',
  motivo: 'motivo',
  urgencia: rangoUrgenciaDe('emergencia'),
  estado: 'estado_emergencia',
  servicio: 'servicio.codigo',
  tecnicos: e => tecnicosDe(e.servicio)
};

function TablaEmergencias({ data, orden }) {
  if (data.length === 0) return <EmptyState title="Sin emergencias" />;
  return (
    <table className="table-base">
      <thead><tr>
        <ThOrden campo="reportada" orden={orden}>Reportada</ThOrden><ThOrden campo="cliente" orden={orden}>Cliente</ThOrden>
        <ThOrden campo="ascensor" orden={orden}>Ascensor</ThOrden><ThOrden campo="motivo" orden={orden}>Motivo</ThOrden>
        <ThOrden campo="urgencia" orden={orden}>Estado interno</ThOrden><ThOrden campo="estado" orden={orden}>Estado</ThOrden>
        <ThOrden campo="servicio" orden={orden}>Servicio</ThOrden><ThOrden campo="tecnicos" orden={orden}>Técnicos</ThOrden>
      </tr></thead>
      <tbody className="divide-y divide-slate-100">
        {data.map((e, idx) => (
          <tr key={e.id ?? `row-${idx}`}>
            <td className="table-td text-xs">{formatFechaHora(e.fecha_reporte)}</td>
            <td className="table-td text-xs">{e.cliente?.nombre}</td>
            <td className="table-td font-mono text-xs">{e.ascensor?.codigo}</td>
            <td className="table-td text-xs max-w-xs truncate">{e.motivo}</td>
            <td className="table-td">{e.nivel_urgencia ? <span className={badgeUrgencia(e.nivel_urgencia)}>{etiquetaUrgencia(e.nivel_urgencia)}</span> : '—'}</td>
            <td className="table-td"><span className={badgeEstado(e.estado_emergencia)}>{e.estado_emergencia}</span></td>
            <td className="table-td font-mono text-xs">{e.servicio?.codigo || '—'}</td>
            <td className="table-td text-xs">{tecnicosDe(e.servicio) || '—'}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

const COLUMNAS_CORRECTIVOS = {
  ...COLUMNAS_EMERGENCIAS,
  motivo: 'falla',
  urgencia: rangoUrgenciaDe('correctivo'),
  estado: 'estado_correctivo'
};

function TablaCorrectivos({ data, orden }) {
  if (data.length === 0) return <EmptyState title="Sin correctivos" />;
  return (
    <table className="table-base">
      <thead><tr>
        <ThOrden campo="reportada" orden={orden}>Reportado</ThOrden><ThOrden campo="cliente" orden={orden}>Cliente</ThOrden>
        <ThOrden campo="ascensor" orden={orden}>Ascensor</ThOrden><ThOrden campo="motivo" orden={orden}>Motivo</ThOrden>
        <ThOrden campo="urgencia" orden={orden}>Estado interno</ThOrden><ThOrden campo="estado" orden={orden}>Estado</ThOrden>
        <ThOrden campo="servicio" orden={orden}>Servicio</ThOrden><ThOrden campo="tecnicos" orden={orden}>Técnicos</ThOrden>
      </tr></thead>
      <tbody className="divide-y divide-slate-100">
        {data.map((c, idx) => (
          <tr key={c.id ?? `row-${idx}`}>
            <td className="table-td text-xs">{formatFechaHora(c.fecha_reporte)}</td>
            <td className="table-td text-xs">{c.cliente?.nombre}</td>
            <td className="table-td font-mono text-xs">{c.ascensor?.codigo}</td>
            <td className="table-td text-xs max-w-xs truncate" title={c.falla}>{c.falla}</td>
            <td className="table-td">{c.nivel_urgencia ? <span className={badgeUrgencia(c.nivel_urgencia)}>{etiquetaUrgencia(c.nivel_urgencia)}</span> : '—'}</td>
            <td className="table-td"><span className={badgeEstado(c.estado_correctivo)}>{c.estado_correctivo}</span></td>
            <td className="table-td font-mono text-xs">{c.servicio?.codigo || '—'}</td>
            <td className="table-td text-xs">{tecnicosDe(c.servicio) || '—'}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

const COLUMNAS_ATENCIONES_RAPIDAS = {
  recibida: 'date_time_registration',
  contacto: 'nombre_contacto',
  telefono: 'telefono',
  cliente: 'cliente.nombre',
  ascensor: 'ascensor.codigo',
  tipo_solicitud: 'tipo_solicitud',
  urgencia: rangoUrgencia,
  estado: 'estado_atencion',
  servicio: 'id_servicio_convertido'
};

function TablaAtencionesRapidas({ data, orden }) {
  if (data.length === 0) return <EmptyState title="Sin atenciones rápidas" />;
  return (
    <table className="table-base">
      <thead><tr>
        <ThOrden campo="recibida" orden={orden}>Recibida</ThOrden><ThOrden campo="contacto" orden={orden}>Contacto</ThOrden>
        <ThOrden campo="telefono" orden={orden}>Teléfono</ThOrden><ThOrden campo="cliente" orden={orden}>Cliente</ThOrden>
        <ThOrden campo="ascensor" orden={orden}>Ascensor</ThOrden><ThOrden campo="tipo_solicitud" orden={orden}>Tipo solicitud</ThOrden>
        <ThOrden campo="urgencia" orden={orden}>Urgencia</ThOrden><ThOrden campo="estado" orden={orden}>Estado</ThOrden>
        <ThOrden campo="servicio" orden={orden}>Servicio</ThOrden>
      </tr></thead>
      <tbody className="divide-y divide-slate-100">
        {data.map((a, idx) => (
          <tr key={a.id ?? `row-${idx}`}>
            <td className="table-td text-xs">{formatFechaHora(a.date_time_registration)}</td>
            <td className="table-td text-xs">{a.nombre_contacto}</td>
            <td className="table-td font-mono text-xs">{a.telefono}</td>
            <td className="table-td text-xs">{a.cliente?.nombre || '—'}</td>
            <td className="table-td font-mono text-xs">{a.ascensor?.codigo || '—'}</td>
            <td className="table-td text-xs">{a.tipo_solicitud || '—'}</td>
            <td className="table-td"><span className={a.nivel_urgencia === 'alta' ? 'badge-red' : 'badge-amber'}>{a.nivel_urgencia}</span></td>
            <td className="table-td"><span className={badgeEstado(a.estado_atencion)}>{a.estado_atencion}</span></td>
            <td className="table-td font-mono text-xs">{a.id_servicio_convertido ? `#${a.id_servicio_convertido}` : '—'}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** Frecuencia del plan tal como la muestra la celda. */
const frecuenciaDe = (s) => (s.mantenimiento_plan?.tipo_plan === 'eventual' ? 'Eventual' : s.mantenimiento_plan?.frecuencia);

const COLUMNAS_MANT_CUMPLIDOS = { ...COLUMNAS_SERVICIO, frecuencia: frecuenciaDe };

function TablaMantenimientosCumplidos({ data, orden, puedeVerPrecio }) {
  if (data.length === 0) return <EmptyState title="Sin mantenimientos cumplidos" />;
  return (
    <table className="table-base">
      <thead><tr>
        <ThOrden campo="codigo" orden={orden}>Código</ThOrden><ThOrden campo="cliente" orden={orden}>Cliente</ThOrden>
        <ThOrden campo="ascensor" orden={orden}>Ascensor</ThOrden><ThOrden campo="tipo" orden={orden}>Tipo</ThOrden>
        <ThOrden campo="fecha" orden={orden}>Fecha programada</ThOrden><ThOrden campo="frecuencia" orden={orden}>Frecuencia</ThOrden>
        <ThOrden campo="estado" orden={orden}>Estado</ThOrden>{puedeVerPrecio && <ThOrden campo="precio" orden={orden} className="text-right">Precio</ThOrden>}
      </tr></thead>
      <tbody className="divide-y divide-slate-100">
        {data.map((s, idx) => (
          <tr key={s.id ?? `row-${idx}`}>
            <td className="table-td font-mono text-xs">{s.codigo}</td>
            <td className="table-td text-xs">{s.cliente?.nombre}</td>
            <td className="table-td font-mono text-xs" title={codigosAscensores(s).join(', ')}>{resumenAscensores(s)}</td>
            <td className="table-td text-xs">{s.tipo_servicio?.nombre}</td>
            <td className="table-td text-xs">{formatFecha(s.fecha_programada)}</td>
            <td className="table-td text-xs">{frecuenciaDe(s) || '—'}</td>
            <td className="table-td"><span className={badgeEstado(s.estado_servicio)}>{s.estado_servicio}</span></td>
            {puedeVerPrecio && <td className="table-td text-right font-mono">{formatMonto(s.precio_interno, s.moneda)}</td>}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function TablaMantVencidos({ data, orden }) {
  if (data.length === 0) return <EmptyState title="Sin mantenimientos vencidos" />;
  return (
    <table className="table-base">
      <thead><tr>
        <ThOrden campo="codigo" orden={orden}>Código</ThOrden><ThOrden campo="cliente" orden={orden}>Cliente</ThOrden>
        <ThOrden campo="ascensor" orden={orden}>Ascensor</ThOrden><ThOrden campo="fecha" orden={orden}>Fecha programada</ThOrden>
        <ThOrden campo="estado" orden={orden}>Estado</ThOrden>
      </tr></thead>
      <tbody className="divide-y divide-slate-100">
        {data.map((s, idx) => (
          <tr key={s.id ?? `row-${idx}`} className="row-vencido">
            <td className="table-td font-mono text-xs">{s.codigo}</td>
            <td className="table-td text-xs">{s.cliente?.nombre}</td>
            <td className="table-td font-mono text-xs" title={codigosAscensores(s).join(', ')}>{resumenAscensores(s)}</td>
            <td className="table-td text-xs">{formatFecha(s.fecha_programada)}</td>
            <td className="table-td"><span className={badgeEstado(s.estado_servicio)}>{s.estado_servicio}</span></td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

// Filas de cliente. «Gratuitos» no tiene valor en la fila del cliente (pinta
// «—»), así que con esa columna solo se reordenan los planes de cada cliente.
const COLUMNAS_MANT_POR_CLIENTE = {
  cliente: 'cliente_nombre',
  programados: 'programados',
  realizados: 'realizados',
  faltan: 'faltan',
  en_curso: 'en_curso',
  cancelados: 'cancelados',
  gratuitos: () => null
};

// Subfilas de plan, ordenadas dentro de su cliente por la misma columna:
// la primera columna por el ascensor (el dato de arriba) y «Gratuitos» por
// los ejecutados («ejecutados/cupo»).
const COLUMNAS_PLAN_DE_CLIENTE = {
  ...COLUMNAS_MANT_POR_CLIENTE,
  cliente: 'ascensor_codigo',
  gratuitos: 'gratuitos_ejecutados'
};

function TablaMantPorCliente({ data, orden }) {
  const [expandido, setExpandido] = useState(() => new Set());

  // Al cambiar el dataset (p. ej. al filtrar por cliente): si queda un solo
  // cliente se expande automáticamente; si hay varios, todos colapsados.
  // Depende del CONJUNTO de clientes y no del arreglo: reordenar por columna
  // no debe plegar lo que el usuario ya abrió.
  const claveClientes = data.map(c => c.id_cliente).sort().join('|');
  useEffect(() => {
    setExpandido(data.length === 1 ? new Set([data[0].id_cliente]) : new Set());
  }, [claveClientes]); // eslint-disable-line react-hooks/exhaustive-deps

  const planesDe = (cli) => {
    const planes = cli.planes || [];
    if (!orden.campo || !Object.prototype.hasOwnProperty.call(COLUMNAS_PLAN_DE_CLIENTE, orden.campo)) return planes;
    return ordenarFilas(planes, accesorDe(COLUMNAS_PLAN_DE_CLIENTE[orden.campo], orden.campo), orden.dir);
  };

  if (data.length === 0) return <EmptyState title="Sin planes de mantenimiento" subtitle="Ajuste el cliente o el rango de fechas." />;

  const toggle = (id) => setExpandido(prev => {
    const n = new Set(prev);
    if (n.has(id)) n.delete(id); else n.add(id);
    return n;
  });

  const etiquetaPlan = (plan) => plan.tipo_plan === 'eventual'
    ? 'Eventual'
    : `${plan.frecuencia || '—'} (continuo)`;

  return (
    <table className="table-base">
      <thead><tr>
        <ThOrden campo="cliente" orden={orden}>Cliente / Plan</ThOrden>
        <ThOrden campo="programados" orden={orden} className="text-center">Programados</ThOrden>
        <ThOrden campo="realizados" orden={orden} className="text-center">Realizados</ThOrden>
        <ThOrden campo="faltan" orden={orden} className="text-center">Faltan</ThOrden>
        <ThOrden campo="en_curso" orden={orden} className="text-center">En curso</ThOrden>
        <ThOrden campo="cancelados" orden={orden} className="text-center">Cancelados</ThOrden>
        <ThOrden campo="gratuitos" orden={orden} className="text-center">Gratuitos</ThOrden>
      </tr></thead>
      <tbody className="divide-y divide-slate-100">
        {data.map((cli, idx) => {
          const abierto = expandido.has(cli.id_cliente);
          return (
            <Fragment key={`${cli.id_cliente ?? cli.cliente_nombre}-${idx}`}>
              <tr className="bg-slate-50 cursor-pointer table-row-hover" onClick={() => toggle(cli.id_cliente)}>
                <td className="table-td text-xs font-medium text-slate-800">
                  <span className="inline-block w-4 text-slate-400">{abierto ? '▾' : '▸'}</span>
                  {cli.cliente_nombre}
                  <span className="ml-2 font-normal text-slate-400">{cli.planes_total} plan(es)</span>
                </td>
                <td className="table-td text-center font-mono text-xs" {...celdaNumerica(cli.programados, FORMATO_EXCEL.entero)}>{cli.programados}</td>
                <td className="table-td text-center font-mono text-xs text-emerald-700" {...celdaNumerica(cli.realizados, FORMATO_EXCEL.entero)}>{cli.realizados}</td>
                <td className="table-td text-center font-mono text-xs text-amber-700" {...celdaNumerica(cli.faltan, FORMATO_EXCEL.entero)}>{cli.faltan}</td>
                <td className="table-td text-center font-mono text-xs" {...celdaNumerica(cli.en_curso, FORMATO_EXCEL.entero)}>{cli.en_curso}</td>
                <td className="table-td text-center font-mono text-xs text-slate-500" {...celdaNumerica(cli.cancelados, FORMATO_EXCEL.entero)}>{cli.cancelados}</td>
                <td className="table-td text-center text-xs text-slate-400">—</td>
              </tr>
              {planesDe(cli).map(plan => (
                <tr key={`${cli.id_cliente}-${plan.id_plan}`} className={abierto ? '' : 'hidden'}>
                  <td className="table-td text-xs pl-8">
                    <div className="font-mono text-slate-700">{plan.ascensor_codigo || '—'}</div>
                    <div className="text-slate-500">
                      {plan.tipo_servicio || '—'} · {etiquetaPlan(plan)}
                      {plan.ascensor_ubicacion ? ` · ${plan.ascensor_ubicacion}` : ''}
                    </div>
                  </td>
                  <td className="table-td text-center font-mono text-xs" {...celdaNumerica(plan.programados, FORMATO_EXCEL.entero)}>{plan.programados}</td>
                  <td className="table-td text-center font-mono text-xs text-emerald-700" {...celdaNumerica(plan.realizados, FORMATO_EXCEL.entero)}>{plan.realizados}</td>
                  <td className="table-td text-center font-mono text-xs text-amber-700" {...celdaNumerica(plan.faltan, FORMATO_EXCEL.entero)}>{plan.faltan}</td>
                  <td className="table-td text-center font-mono text-xs" {...celdaNumerica(plan.en_curso, FORMATO_EXCEL.entero)}>{plan.en_curso}</td>
                  <td className="table-td text-center font-mono text-xs text-slate-500" {...celdaNumerica(plan.cancelados, FORMATO_EXCEL.entero)}>{plan.cancelados}</td>
                  <td className="table-td text-center font-mono text-xs">{plan.gratuitos_ejecutados}/{plan.gratuitos_cupo}</td>
                </tr>
              ))}
            </Fragment>
          );
        })}
      </tbody>
    </table>
  );
}

// «Ascensor» por el código (la ubicación va debajo); «Plan» por tipo y
// frecuencia, como se lee en la celda.
const COLUMNAS_MANT_SIN_SERVICIO = {
  fecha: 'fecha_programada',
  cliente: 'cliente.nombre',
  ascensor: 'ascensor.codigo',
  tipo: 'tipo_servicio.nombre',
  plan: e => [e.tipo_plan, e.frecuencia].filter(Boolean).join(' · '),
  precio: 'precio',
  estado: e => (e.vencido ? 'Vencido sin crear' : 'Programado')
};

function TablaMantSinServicio({ data, orden, puedeVerPrecio }) {
  if (data.length === 0) return <EmptyState title="Sin mantenimientos programados sin servicio" subtitle="Todos los eventos programados ya tienen servicio creado." />;
  return (
    <table className="table-base">
      <thead><tr>
        <ThOrden campo="fecha" orden={orden}>Fecha programada</ThOrden>
        <ThOrden campo="cliente" orden={orden}>Cliente</ThOrden>
        <ThOrden campo="ascensor" orden={orden}>Ascensor</ThOrden>
        <ThOrden campo="tipo" orden={orden}>Tipo de servicio</ThOrden>
        <ThOrden campo="plan" orden={orden}>Plan</ThOrden>
        {puedeVerPrecio && <ThOrden campo="precio" orden={orden} className="text-right">Precio</ThOrden>}
        <ThOrden campo="estado" orden={orden} className="text-center">Estado</ThOrden>
      </tr></thead>
      <tbody className="divide-y divide-slate-100">
        {data.map((e, idx) => (
          <tr key={`${e.id_evento ?? 'sin'}-${idx}`} className={e.vencido ? 'row-vencido' : ''}>
            <td className="table-td text-xs">{formatFecha(e.fecha_programada)}</td>
            <td className="table-td text-xs">{e.cliente?.nombre || '—'}</td>
            <td className="table-td text-xs">
              <div className="font-mono">{e.ascensor?.codigo || '—'}</div>
              {e.ascensor?.ubicacion && <div className="text-slate-500">{e.ascensor.ubicacion}</div>}
            </td>
            <td className="table-td text-xs">{e.tipo_servicio?.nombre || '—'}</td>
            <td className="table-td text-xs capitalize">{e.tipo_plan || '—'}{e.frecuencia ? ` · ${e.frecuencia}` : ''}</td>
            {puedeVerPrecio && <td className="table-td text-right font-mono text-xs">{formatMonto(e.precio, e.moneda)}</td>}
            <td className="table-td text-center text-xs">
              {e.vencido
                ? <span className="badge-red text-[10px]">Vencido sin crear</span>
                : <span className="badge-amber text-[10px]">Programado</span>}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

// Columnas comunes de los listados de cobros.
const COLUMNAS_COBRO = {
  cliente: 'cliente.nombre',
  servicio: 'servicio.codigo',
  saldo: 'saldo_pendiente'
};

const COLUMNAS_PENDIENTES_COBRO = {
  ...COLUMNAS_COBRO,
  tipo: 'servicio.tipo_servicio.nombre',
  monto: 'monto_total',
  estado: 'estado_cobro'
};

function TablaPendientesCobro({ data, orden }) {
  if (data.length === 0) return <EmptyState title="Sin pendientes de cobro" />;
  return (
    <table className="table-base">
      <thead><tr>
        <ThOrden campo="cliente" orden={orden}>Cliente</ThOrden><ThOrden campo="servicio" orden={orden}>Servicio</ThOrden>
        <ThOrden campo="tipo" orden={orden}>Tipo</ThOrden><ThOrden campo="monto" orden={orden} className="text-right">Monto</ThOrden>
        <ThOrden campo="saldo" orden={orden} className="text-right">Saldo</ThOrden><ThOrden campo="estado" orden={orden}>Estado cobro</ThOrden>
      </tr></thead>
      <tbody className="divide-y divide-slate-100">
        {data.map((c, idx) => (
          <tr key={c.id ?? `row-${idx}`}>
            <td className="table-td text-xs">{c.cliente?.nombre}</td>
            <td className="table-td font-mono text-xs">{c.servicio?.codigo}</td>
            <td className="table-td text-xs">{c.servicio?.tipo_servicio?.nombre || '—'}</td>
            <td className="table-td text-right font-mono">{formatMonto(c.monto_total, c.moneda)}</td>
            <td className="table-td text-right font-mono text-rose-700">{formatMonto(c.saldo_pendiente, c.moneda)}</td>
            <td className="table-td"><span className={badgeEstado(c.estado_cobro)}>{c.estado_cobro}</span></td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

const COLUMNAS_COBROS_VENCIDOS = {
  ...COLUMNAS_COBRO,
  vencimiento: 'fecha_proximo_abono',
  dias: 'dias_vencido',
  estado: c => (c.en_mora ? 'En mora' : 'Vencido')
};

function TablaCobrosVencidos({ data, orden }) {
  if (data.length === 0) return <EmptyState title="Sin cobros vencidos" />;
  return (
    <table className="table-base">
      <thead><tr>
        <ThOrden campo="cliente" orden={orden}>Cliente</ThOrden><ThOrden campo="servicio" orden={orden}>Servicio</ThOrden>
        <ThOrden campo="vencimiento" orden={orden}>Vencimiento</ThOrden><ThOrden campo="dias" orden={orden} className="text-center">Días vencido</ThOrden>
        <ThOrden campo="saldo" orden={orden} className="text-right">Saldo</ThOrden><ThOrden campo="estado" orden={orden}>Estado</ThOrden>
      </tr></thead>
      <tbody className="divide-y divide-slate-100">
        {data.map((c, idx) => (
          <tr key={c.id ?? `row-${idx}`} className={c.en_mora ? 'row-vencido' : ''}>
            <td className="table-td text-xs">{c.cliente?.nombre}</td>
            <td className="table-td font-mono text-xs">{c.servicio?.codigo}</td>
            <td className="table-td text-xs">{formatFecha(c.fecha_proximo_abono)}</td>
            <td className="table-td text-center" {...celdaNumerica(c.dias_vencido, FORMATO_EXCEL.entero)}><span className={c.en_mora ? 'text-rose-700 font-semibold' : 'text-amber-700'}>{c.dias_vencido}</span></td>
            <td className="table-td text-right font-mono text-rose-700">{formatMonto(c.saldo_pendiente, c.moneda)}</td>
            <td className="table-td">{c.en_mora ? <span className="badge-red">En mora</span> : <span className="badge-amber">Vencido</span>}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

const COLUMNAS_COBROS = {
  ...COLUMNAS_COBRO,
  total: 'monto_total',
  abonado: 'total_abonado',
  estado: 'estado_cobro'
};

function TablaCobros({ data, orden }) {
  if (data.length === 0) return <EmptyState title="Sin cobros" />;
  return (
    <table className="table-base">
      <thead><tr>
        <ThOrden campo="cliente" orden={orden}>Cliente</ThOrden><ThOrden campo="servicio" orden={orden}>Servicio</ThOrden>
        <ThOrden campo="total" orden={orden} className="text-right">Total</ThOrden><ThOrden campo="abonado" orden={orden} className="text-right">Abonado</ThOrden>
        <ThOrden campo="saldo" orden={orden} className="text-right">Saldo</ThOrden><ThOrden campo="estado" orden={orden}>Estado</ThOrden>
      </tr></thead>
      <tbody className="divide-y divide-slate-100">
        {data.map((c, idx) => (
          <tr key={c.id ?? `row-${idx}`}>
            <td className="table-td text-xs">{c.cliente?.nombre}</td>
            <td className="table-td font-mono text-xs">{c.servicio?.codigo}</td>
            <td className="table-td text-right font-mono">{formatMonto(c.monto_total, c.moneda)}</td>
            <td className="table-td text-right font-mono text-emerald-700">{formatMonto(c.total_abonado, c.moneda)}</td>
            <td className="table-td text-right font-mono text-rose-700">{formatMonto(c.saldo_pendiente, c.moneda)}</td>
            <td className="table-td"><span className={badgeEstado(c.estado_cobro)}>{c.estado_cobro}</span></td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** Texto de la columna «Detalle» de la mora: servicios con su saldo. */
const detalleMora = (g) => (g.servicios || []).map(s => `${s.codigo} (${formatMonto(s.saldo)})`).join(' · ');

// «Detalle» ordena por su texto, es decir, por el primer servicio listado.
const COLUMNAS_MORA = {
  cliente: 'cliente.nombre',
  casos: 'casos',
  saldo: 'total_saldo',
  detalle: detalleMora
};

function TablaMora({ data, orden }) {
  if (data.length === 0) return <EmptyState title="Sin clientes en mora" />;
  return (
    <table className="table-base">
      <thead><tr>
        <ThOrden campo="cliente" orden={orden}>Cliente</ThOrden><ThOrden campo="casos" orden={orden} className="text-center">Casos</ThOrden>
        <ThOrden campo="saldo" orden={orden} className="text-right">Saldo total</ThOrden><ThOrden campo="detalle" orden={orden}>Detalle</ThOrden>
      </tr></thead>
      <tbody className="divide-y divide-slate-100">
        {data.map((g, idx) => (
          <tr key={idx}>
            <td className="table-td">{g.cliente?.nombre}</td>
            <td className="table-td text-center" {...celdaNumerica(g.casos, FORMATO_EXCEL.entero)}>{g.casos}</td>
            <td className="table-td text-right font-mono font-medium text-rose-700">{formatMonto(g.total_saldo)}</td>
            <td className="table-td text-xs">{detalleMora(g)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

const COLUMNAS_FACT = {
  codigo: 'servicio.codigo',
  cliente: 'servicio.cliente.nombre',
  fecha: 'fecha_realizacion',
  precio: 'servicio.precio_interno',
  estado: 'estado_facturacion'
};

function TablaFact({ data, orden, puedeVerPrecio }) {
  if (data.length === 0) return <EmptyState title="Sin registros" />;
  return (
    <table className="table-base">
      <thead><tr>
        <ThOrden campo="codigo" orden={orden}>Código</ThOrden><ThOrden campo="cliente" orden={orden}>Cliente</ThOrden>
        <ThOrden campo="fecha" orden={orden}>Fecha</ThOrden>
        {puedeVerPrecio && <ThOrden campo="precio" orden={orden} className="text-right">Precio</ThOrden>}
        <ThOrden campo="estado" orden={orden}>Estado factura</ThOrden>
      </tr></thead>
      <tbody className="divide-y divide-slate-100">
        {data.map((r, i) => (
          <tr key={r.id != null ? `r-${r.id}-${i}` : `idx-${i}`}>
            <td className="table-td font-mono text-xs">{r.servicio?.codigo}</td>
            <td className="table-td text-xs">{r.servicio?.cliente?.nombre}</td>
            <td className="table-td text-xs">{formatFecha(r.fecha_realizacion)}</td>
            {puedeVerPrecio && <td className="table-td text-right font-mono">{formatMonto(r.servicio?.precio_interno, r.servicio?.moneda)}</td>}
            <td className="table-td"><span className={badgeEstado(r.estado_facturacion)}>{r.estado_facturacion}</span></td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

const COLUMNAS_ABONOS = {
  fecha: 'fecha_pago',
  cliente: 'cobro.cliente.nombre',
  servicio: 'cobro.servicio.codigo',
  metodo: 'metodo_pago',
  monto: 'monto'
};

function TablaAbonos({ data, orden }) {
  if (data.length === 0) return <EmptyState title="Sin abonos" />;
  return (
    <table className="table-base">
      <thead><tr>
        <ThOrden campo="fecha" orden={orden}>Fecha</ThOrden><ThOrden campo="cliente" orden={orden}>Cliente</ThOrden>
        <ThOrden campo="servicio" orden={orden}>Servicio</ThOrden><ThOrden campo="metodo" orden={orden}>Método</ThOrden>
        <ThOrden campo="monto" orden={orden} className="text-right">Monto</ThOrden>
      </tr></thead>
      <tbody className="divide-y divide-slate-100">
        {data.map((p, idx) => (
          <tr key={p.id ?? `row-${idx}`}>
            <td className="table-td text-xs">{formatFecha(p.fecha_pago)}</td>
            <td className="table-td text-xs">{p.cobro?.cliente?.nombre}</td>
            <td className="table-td font-mono text-xs">{p.cobro?.servicio?.codigo}</td>
            <td className="table-td text-xs">{p.metodo_pago}</td>
            <td className="table-td text-right font-mono text-emerald-700">{formatMonto(p.monto)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

// «N° Cuenta» por el número (el CCI va debajo). «Detalle» no ordena: es el
// desplegable de pagos y su cantidad ya es la columna «Pagos».
const COLUMNAS_INGRESOS_POR_BANCO = {
  banco: 'etiqueta',
  tipo: 'tipo_cuenta',
  numero: 'numero_cuenta',
  titular: 'titular',
  moneda: g => etiquetaMoneda(g.moneda),
  pagos: 'cantidad_pagos',
  total: 'total'
};

function TablaIngresosPorBanco({ data, orden }) {
  const grupos = data?.grupos || [];
  if (grupos.length === 0) return <EmptyState title="Sin ingresos en el rango seleccionado" />;
  return (
    <table className="table-base">
      <thead><tr>
        <ThOrden campo="banco" orden={orden}>Banco / Cuenta</ThOrden>
        <ThOrden campo="tipo" orden={orden}>Tipo</ThOrden>
        <ThOrden campo="numero" orden={orden}>N° Cuenta</ThOrden>
        <ThOrden campo="titular" orden={orden}>Titular</ThOrden>
        <ThOrden campo="moneda" orden={orden} className="text-center">Moneda</ThOrden>
        <ThOrden campo="pagos" orden={orden} className="text-center">Pagos</ThOrden>
        <ThOrden campo="total" orden={orden} className="text-right">Total recibido</ThOrden>
        <th className="table-th">Detalle</th>
      </tr></thead>
      <tbody className="divide-y divide-slate-100">
        {grupos.map((g, idx) => (
          <tr key={g.id_cuenta != null ? `c-${g.id_cuenta}` : `s-${g.metodo_pago}-${idx}`} className={g.id_cuenta == null ? 'bg-slate-50/60' : ''}>
            <td className="table-td text-xs">
              <div className="font-medium text-slate-800">{g.etiqueta}</div>
            </td>
            <td className="table-td text-xs">{g.tipo_cuenta || '—'}</td>
            <td className="table-td font-mono text-xs">{g.numero_cuenta || '—'}{g.cci ? <div className="text-slate-400 text-[10px]">CCI: {g.cci}</div> : null}</td>
            <td className="table-td text-xs">{g.titular || '—'}</td>
            <td className="table-td text-center text-xs">{etiquetaMoneda(g.moneda) || '—'}</td>
            <td className="table-td text-center font-mono text-xs" {...celdaNumerica(g.cantidad_pagos, FORMATO_EXCEL.entero)}>{g.cantidad_pagos}</td>
            <td className="table-td text-right font-mono font-semibold text-emerald-700">{formatMonto(g.total, g.moneda || 'PEN')}</td>
            <td className="table-td text-xs">
              <details>
                <summary className="cursor-pointer text-brand-600 hover:underline">Ver pagos ({g.pagos.length})</summary>
                <PagosDeCuenta pagos={g.pagos} moneda={g.moneda} />
              </details>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

// Subtabla compacta: anula el estilo de cabecera de .table-th que añade ThOrden.
const TH_SUBTABLA = 'px-0 py-1 text-[10px] normal-case tracking-normal text-slate-500 bg-transparent backdrop-blur-none border-0';

/** Pagos de una cuenta (desplegable de «Ingresos por banco»), con su propio orden. */
function PagosDeCuenta({ pagos, moneda }) {
  const { filas, orden } = useOrdenLocal(pagos, {
    fecha: 'fecha_pago',
    cliente: 'cliente.nombre',
    servicio: 'servicio.codigo',
    metodo: 'metodo_pago',
    monto: 'monto'
  });
  return (
    <table className="mt-2 w-full">
      <thead><tr>
        <ThOrden campo="fecha" orden={orden} className={TH_SUBTABLA}>Fecha</ThOrden>
        <ThOrden campo="cliente" orden={orden} className={TH_SUBTABLA}>Cliente</ThOrden>
        <ThOrden campo="servicio" orden={orden} className={TH_SUBTABLA}>Servicio</ThOrden>
        <ThOrden campo="metodo" orden={orden} className={TH_SUBTABLA}>Método</ThOrden>
        <ThOrden campo="monto" orden={orden} className={`${TH_SUBTABLA} text-right`}>Monto</ThOrden>
      </tr></thead>
      <tbody>
        {filas.map(p => (
          <tr key={p.id} className="border-t border-slate-100">
            <td className="py-1 text-[11px]">{formatFecha(p.fecha_pago)}</td>
            <td className="py-1 text-[11px]">{p.cliente?.nombre || '—'}</td>
            <td className="py-1 font-mono text-[11px]">{p.servicio?.codigo || '—'}</td>
            <td className="py-1 text-[11px]">{p.metodo_pago}</td>
            <td className="py-1 text-right font-mono text-[11px] text-emerald-700">{formatMonto(p.monto, moneda || 'PEN')}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

const COLUMNAS_TECNICOS = {
  tecnico: 'nombre',
  estado: 'estado_operativo',
  asignados: 'asignados',
  en_curso: 'enCurso',
  finalizados: 'finalizados'
};

function TablaTecnicos({ data, orden }) {
  if (data.length === 0) return <EmptyState title="Sin técnicos" />;
  return (
    <table className="table-base">
      <thead><tr>
        <ThOrden campo="tecnico" orden={orden}>Técnico</ThOrden><ThOrden campo="estado" orden={orden}>Estado</ThOrden>
        <ThOrden campo="asignados" orden={orden} className="text-center">Asignados</ThOrden>
        <ThOrden campo="en_curso" orden={orden} className="text-center">En curso</ThOrden>
        <ThOrden campo="finalizados" orden={orden} className="text-center">Finalizados</ThOrden>
      </tr></thead>
      <tbody className="divide-y divide-slate-100">
        {data.map((t, idx) => (
          <tr key={t.id ?? `row-${idx}`}>
            <td className="table-td">
              {t.nombre}
              {/* Técnico eliminado: su historial se conserva en el reporte. */}
              {t.eliminado && <span className="ml-1.5 text-xs text-slate-400">(eliminado)</span>}
            </td>
            <td className="table-td"><span className={badgeEstado(t.estado_operativo)}>{t.estado_operativo}</span></td>
            <td className="table-td text-center" {...celdaNumerica(t.asignados, FORMATO_EXCEL.entero)}>{t.asignados}</td>
            <td className="table-td text-center" {...celdaNumerica(t.enCurso, FORMATO_EXCEL.entero)}>{t.enCurso}</td>
            <td className="table-td text-center" {...celdaNumerica(t.finalizados, FORMATO_EXCEL.entero)}>{t.finalizados}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/**
 * Un corte del embudo de leads (por canal, vendedora, provincia…). Cada fila
 * lleva el volumen, los convertidos y la tasa, con una barra proporcional al
 * mayor del corte para comparar de un vistazo.
 *
 * No usa <table> a propósito: la exportación a Excel/PDF toma la PRIMERA tabla
 * del reporte, que debe seguir siendo el listado de leads. Estos cortes viajan
 * al export por el resumen analítico.
 */
const MAX_FILAS_DESGLOSE = 8;

function DesgloseLeads({ titulo, filas = [], conConversion = true, ayuda }) {
  if (filas.length === 0) return null;
  const maximo = Math.max(...filas.map(f => f.total), 1);
  // Las filas vienen ordenadas de mayor a menor: se pintan las primeras y la
  // cola se resume en una línea, para que un corte con muchas categorías (18
  // provincias) no descuadre la altura de la grilla.
  const visibles = filas.slice(0, MAX_FILAS_DESGLOSE);
  const resto = filas.slice(MAX_FILAS_DESGLOSE);
  const totalResto = resto.reduce((acc, f) => acc + f.total, 0);
  return (
    <div className="rounded-lg ring-1 ring-slate-200 p-3">
      <div className="text-[10px] uppercase tracking-wider text-slate-500 font-semibold" title={ayuda}>{titulo}</div>
      <div className="mt-2 space-y-1.5">
        {visibles.map(f => (
          <div key={f.label}>
            <div className="flex items-baseline justify-between gap-2 text-xs">
              <span className="truncate text-slate-700" title={f.label}>{f.label}</span>
              <span className="shrink-0 tabular-nums text-slate-500">
                <span className="font-semibold text-slate-800">{f.total}</span>
                {conConversion && f.convertidos > 0 && (
                  <span className="text-emerald-700"> · {f.convertidos} conv. ({f.tasa_conversion}%)</span>
                )}
              </span>
            </div>
            <div className="mt-0.5 h-1.5 rounded bg-slate-100 overflow-hidden">
              <div className="h-full bg-brand-400" style={{ width: `${(f.total / maximo) * 100}%` }} />
              {conConversion && f.convertidos > 0 && (
                <div className="h-full bg-emerald-500 -mt-1.5" style={{ width: `${(f.convertidos / maximo) * 100}%` }} />
              )}
            </div>
          </div>
        ))}
      </div>
      {resto.length > 0 && (
        <div className="mt-2 text-[11px] text-slate-500" title={resto.map(f => `${f.label}: ${f.total}`).join(' · ')}>
          y {resto.length} más · {totalResto} lead{totalResto === 1 ? '' : 's'}
        </div>
      )}
    </div>
  );
}

const COLUMNAS_LEADS = {
  contacto: 'nombre_contacto',
  canal: 'canal',
  vendedora: 'vendedor.nombres',
  provincia: 'ubigeo.provincia',
  tipo_ascensor: 'tipo_ascensor.nombre',
  estado: 'estado_lead',
  motivo: 'motivo_descarte'
};

function BloqueLeads({ data, orden }) {
  const total = data.total || 0;
  return (
    <>
      <div className="p-4 grid grid-cols-2 sm:grid-cols-5 gap-3 border-b border-slate-100">
        <Card label="Total de leads" value={total} />
        <Card label="Convertidos" value={data.convertidos || 0} />
        <Card label="En seguimiento" value={data.en_seguimiento ?? 0} />
        <Card label="Descartados" value={`${data.descartados || 0} · ${data.tasa_descarte ?? 0}%`} />
        <Card label="Tasa de conversión" value={`${data.tasa_conversion ?? 0}%`} />
      </div>

      <div className="p-4 grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3 border-b border-slate-100">
        <DesgloseLeads
          titulo="Ingreso por canal"
          ayuda="De dónde entró el lead y cuántos de esos se cerraron."
          filas={data.por_canal} />
        <DesgloseLeads
          titulo="Por vendedora"
          ayuda="Leads asignados a cada vendedora y cuántos convirtió."
          filas={data.por_vendedor} />
        <DesgloseLeads
          titulo="Estados del lead"
          conConversion={false}
          ayuda="Situación actual de los leads del periodo."
          filas={data.por_estado} />
        <DesgloseLeads
          titulo="Por provincia"
          ayuda="Procedencia geográfica del lead (provincia y departamento)."
          filas={data.por_provincia} />
        <DesgloseLeads
          titulo="Por tipo de ascensor"
          ayuda="Equipo por el que consulta el lead."
          filas={data.por_tipo_ascensor} />
        <DesgloseLeads
          titulo="Motivos de descarte"
          conConversion={false}
          ayuda="Por qué se descartaron los leads del periodo."
          filas={data.motivos_descarte} />
      </div>

      <table className="table-base">
        <thead><tr>
          <ThOrden campo="contacto" orden={orden}>Contacto</ThOrden>
          <ThOrden campo="canal" orden={orden}>Canal</ThOrden>
          <ThOrden campo="vendedora" orden={orden}>Vendedora</ThOrden>
          <ThOrden campo="provincia" orden={orden}>Provincia</ThOrden>
          <ThOrden campo="tipo_ascensor" orden={orden}>Tipo de ascensor</ThOrden>
          <ThOrden campo="estado" orden={orden}>Estado</ThOrden>
          <ThOrden campo="motivo" orden={orden}>Motivo de descarte</ThOrden>
        </tr></thead>
        <tbody className="divide-y divide-slate-100">
          {data.leads.map((l, idx) => (
            <tr key={l.id ?? `row-${idx}`}>
              <td className="table-td text-xs">{l.nombre_contacto}</td>
              <td className="table-td text-xs">{l.canal || '—'}</td>
              <td className="table-td text-xs">{l.vendedor?.nombres || '—'}</td>
              <td className="table-td text-xs">{l.ubigeo?.provincia || '—'}</td>
              <td className="table-td text-xs">{l.tipo_ascensor?.nombre || '—'}</td>
              <td className="table-td"><span className={badgeEstado(l.estado_lead)}>{l.estado_lead}</span></td>
              <td className="table-td text-xs">{l.motivo_descarte || '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}

const COLUMNAS_ASCENSORES = {
  codigo: 'codigo',
  cliente: 'cliente.nombre',
  estado: 'estado_operativo',
  servicios: a => a._count?.servicios || 0,
  emergencias: a => a._count?.emergencias || 0
};

function TablaAscensores({ data, orden }) {
  if (data.length === 0) return <EmptyState title="Sin ascensores" />;
  return (
    <table className="table-base">
      <thead><tr>
        <ThOrden campo="codigo" orden={orden}>Código</ThOrden><ThOrden campo="cliente" orden={orden}>Cliente</ThOrden>
        <ThOrden campo="estado" orden={orden}>Estado</ThOrden>
        <ThOrden campo="servicios" orden={orden} className="text-center">Servicios</ThOrden>
        <ThOrden campo="emergencias" orden={orden} className="text-center">Emergencias</ThOrden>
      </tr></thead>
      <tbody className="divide-y divide-slate-100">
        {data.map((a, idx) => (
          <tr key={a.id ?? `row-${idx}`}>
            <td className="table-td font-mono text-xs">{a.codigo}</td>
            <td className="table-td text-xs">{a.cliente?.nombre}</td>
            <td className="table-td"><span className={badgeEstado(a.estado_operativo)}>{a.estado_operativo}</span></td>
            <td className="table-td text-center" {...celdaNumerica(a._count?.servicios || 0, FORMATO_EXCEL.entero)}>{a._count?.servicios || 0}</td>
            <td className="table-td text-center" {...celdaNumerica(a._count?.emergencias || 0, FORMATO_EXCEL.entero)}>{a._count?.emergencias || 0}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

// Etiqueta + color por grupo de estado de edificios (alineado con el backend).
const GRUPO_EDIFICIOS_META = {
  activos: { label: 'Con edificios activos', clase: 'bg-emerald-100 text-emerald-700' },
  inactivos: { label: 'Con edificios inactivos', clase: 'bg-rose-100 text-rose-700' },
  mixto: { label: 'Mixto', clase: 'bg-amber-100 text-amber-700' },
  sin_edificios: { label: 'Sin edificios', clase: 'bg-slate-100 text-slate-600' }
};

const metaGrupoEdificios = (r) => GRUPO_EDIFICIOS_META[r.grupo] || GRUPO_EDIFICIOS_META.sin_edificios;

const COLUMNAS_EDIFICIOS = {
  cliente: 'cliente.nombre',
  estado: r => metaGrupoEdificios(r).label,
  activos: 'activos',
  inactivos: 'inactivos',
  total: 'total'
};

function TablaClientesEstadoEdificios({ data, orden }) {
  if (data.length === 0) return <EmptyState title="Sin clientes" />;
  return (
    <table className="table-base">
      <thead><tr>
        <ThOrden campo="cliente" orden={orden}>Cliente</ThOrden>
        <ThOrden campo="estado" orden={orden}>Estado</ThOrden>
        <ThOrden campo="activos" orden={orden} className="text-center">Activos</ThOrden>
        <ThOrden campo="inactivos" orden={orden} className="text-center">Inactivos</ThOrden>
        <ThOrden campo="total" orden={orden} className="text-center">Total</ThOrden>
      </tr></thead>
      <tbody className="divide-y divide-slate-100">
        {data.map((r, idx) => {
          const meta = metaGrupoEdificios(r);
          return (
            <tr key={r.cliente?.id ?? `row-${idx}`}>
              <td className="table-td">{r.cliente?.nombre}</td>
              <td className="table-td"><span className={`badge ${meta.clase}`}>{meta.label}</span></td>
              <td className="table-td text-center text-emerald-700" {...celdaNumerica(r.activos, FORMATO_EXCEL.entero)}>{r.activos}</td>
              <td className="table-td text-center text-rose-700" {...celdaNumerica(r.inactivos, FORMATO_EXCEL.entero)}>{r.inactivos}</td>
              <td className="table-td text-center font-medium" {...celdaNumerica(r.total, FORMATO_EXCEL.entero)}>{r.total}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

const COLUMNAS_HISTORIAL_SERVICIOS = {
  ...COLUMNAS_SERVICIO,
  guias: s => s.guias?.length || 0,
  evidencias: s => s.evidencias?.length || 0
};

function HistorialAscensor({ data, orden, puedeVerPrecio }) {
  const { ascensor, servicios, emergencias, mantenimientos, eventos } = data;
  return (
    <div className="p-4 space-y-5">
      <div className="grid sm:grid-cols-2 gap-3">
        <Card label="Ascensor" value={ascensor.codigo} />
        <Card label="Cliente" value={ascensor.cliente?.nombre} />
        <Card label="Tipo" value={`${ascensor.tipo || '—'} · ${ascensor.marca || ''} ${ascensor.modelo || ''}`} />
        <Card label="Estado" value={ascensor.estado_operativo} />
      </div>

      <div>
        <h4 className="font-medium text-slate-800 mb-2">Servicios ({servicios.length})</h4>
        <table className="table-base">
          <thead><tr>
            <ThOrden campo="codigo" orden={orden}>Código</ThOrden><ThOrden campo="tipo" orden={orden}>Tipo</ThOrden>
            <ThOrden campo="fecha" orden={orden}>Fecha</ThOrden><ThOrden campo="tecnicos" orden={orden}>Técnicos</ThOrden>
            <ThOrden campo="estado" orden={orden}>Estado</ThOrden>
            <ThOrden campo="guias" orden={orden} className="text-center">Guías</ThOrden>
            <ThOrden campo="evidencias" orden={orden} className="text-center">Evid.</ThOrden>
            {puedeVerPrecio && <ThOrden campo="precio" orden={orden} className="text-right">Precio</ThOrden>}
          </tr></thead>
          <tbody className="divide-y divide-slate-100">
            {servicios.length === 0 && <tr><td colSpan="8" className="table-td text-center text-slate-400 py-4">Sin servicios</td></tr>}
            {servicios.map((s, idx) => (
              <tr key={s.id ?? `row-${idx}`}>
                <td className="table-td font-mono text-xs">{s.codigo}</td>
                <td className="table-td text-xs">{s.tipo_servicio?.nombre}</td>
                <td className="table-td text-xs">{formatFecha(s.fecha_programada)}</td>
                <td className="table-td text-xs">{tecnicosDe(s) || '—'}</td>
                <td className="table-td"><span className={badgeEstado(s.estado_servicio)}>{s.estado_servicio}</span></td>
                <td className="table-td text-center" {...celdaNumerica(s.guias?.length || 0, FORMATO_EXCEL.entero)}>{s.guias?.length || 0}</td>
                <td className="table-td text-center" {...celdaNumerica(s.evidencias?.length || 0, FORMATO_EXCEL.entero)}>{s.evidencias?.length || 0}</td>
                {puedeVerPrecio && <td className="table-td text-right font-mono">{formatMonto(s.precio_interno, s.moneda)}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div>
        <h4 className="font-medium text-slate-800 mb-2">Emergencias ({emergencias.length})</h4>
        {emergencias.length === 0 ? <p className="text-sm text-slate-500">Sin emergencias</p> : (
          <ul className="space-y-1 text-sm">
            {emergencias.map((e, idx) => <li key={e.id ?? `row-${idx}`} className="text-xs text-slate-600">{formatFechaHora(e.fecha_reporte)} · {e.motivo} <span className={badgeEstado(e.estado_emergencia)}>{e.estado_emergencia}</span></li>)}
          </ul>
        )}
      </div>

      <div>
        <h4 className="font-medium text-slate-800 mb-2">Mantenimientos ({mantenimientos.length})</h4>
        {mantenimientos.length === 0 ? <p className="text-sm text-slate-500">Sin planes</p> : (
          <ul className="space-y-1 text-sm">
            {mantenimientos.map((m, idx) => <li key={m.id ?? `row-${idx}`} className="text-xs text-slate-600">{m.tipo_plan === 'eventual' ? 'Eventual' : `${m.frecuencia} (${m.tipo_plan})`} · Próximo: {formatFecha(m.fecha_inicio)} · <span className={badgeEstado(m.estado_plan)}>{m.estado_plan}</span></li>)}
          </ul>
        )}
      </div>

      <div>
        <h4 className="font-medium text-slate-800 mb-2">Línea de tiempo ({eventos.length})</h4>
        <ol className="space-y-1 max-h-72 overflow-y-auto scroll-thin">
          {eventos.map((h, idx) => (
            <li key={h.id ?? `row-${idx}`} className="flex gap-3 text-xs">
              <span className="h-2 w-2 rounded-full bg-brand-400 mt-1.5 shrink-0" />
              <div>
                <div className="text-slate-700">{h.descripcion}</div>
                <div className="text-slate-400">{formatFechaHora(h.fecha_evento)} · {h.tipo_evento}</div>
              </div>
            </li>
          ))}
        </ol>
      </div>
    </div>
  );
}

function Card({ label, value }) {
  return (
    <div className="rounded-lg bg-slate-50 p-3">
      <div className="text-[10px] uppercase tracking-wider text-slate-500">{label}</div>
      <div className="text-xl font-semibold text-slate-800">{value}</div>
    </div>
  );
}

// Paleta de marca (teal + ember + carbon) — alineada 1:1 con la exportación PDF
const CHART_COLORS = ['#4d8093', '#e8853a', '#365867', '#ad5826', '#94b8c5', '#f0b357', '#564f3f', '#283e49'];
const MESES = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];

function groupCount(arr, keyFn) {
  const m = new Map();
  arr.forEach(it => {
    const k = keyFn(it);
    if (k === null || k === undefined || k === '') return;
    m.set(k, (m.get(k) || 0) + 1);
  });
  return [...m.entries()].map(([label, value]) => ({ label: String(label), value }));
}

function groupSum(arr, keyFn, valFn) {
  const m = new Map();
  arr.forEach(it => {
    const k = keyFn(it);
    if (k === null || k === undefined || k === '') return;
    const v = Number(valFn(it)) || 0;
    m.set(k, (m.get(k) || 0) + v);
  });
  return [...m.entries()].map(([label, value]) => ({ label: String(label), value }));
}

function topN(items, n = 5) {
  return [...items].sort((a, b) => b.value - a.value).slice(0, n);
}

function ultimosMeses(arr, dateFn, valFn, n = 6) {
  const now = new Date();
  const buckets = [];
  for (let i = n - 1; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    buckets.push({ key: `${d.getFullYear()}-${d.getMonth()}`, label: `${MESES[d.getMonth()]} ${String(d.getFullYear()).slice(-2)}`, value: 0 });
  }
  const idx = new Map(buckets.map((b, i) => [b.key, i]));
  arr.forEach(it => {
    const raw = dateFn(it);
    if (!raw) return;
    const d = new Date(raw);
    if (isNaN(d)) return;
    const k = `${d.getFullYear()}-${d.getMonth()}`;
    if (idx.has(k)) buckets[idx.get(k)].value += valFn ? Number(valFn(it)) || 0 : 1;
  });
  return buckets.map(b => ({ label: b.label, value: b.value }));
}

function PieChart({ data, title, formatValue }) {
  const total = data.reduce((s, d) => s + d.value, 0);
  const fmt = formatValue || (v => v);
  if (total === 0) return (
    <div>
      <h5 className="text-sm font-medium text-slate-700 mb-2">{title}</h5>
      <p className="text-xs text-slate-400">Sin datos suficientes</p>
    </div>
  );
  let acc = 0;
  const cx = 90, cy = 90, r = 80;
  return (
    <div>
      <h5 className="text-sm font-medium text-slate-700 mb-3">{title}</h5>
      <div className="flex items-center gap-4 flex-wrap">
        <svg viewBox="0 0 180 180" width="180" height="180" className="shrink-0">
          {data.length === 1 ? (
            <circle cx={cx} cy={cy} r={r} fill={CHART_COLORS[0]} />
          ) : data.map((d, i) => {
            if (d.value === 0) return null;
            const start = (acc / total) * Math.PI * 2;
            acc += d.value;
            const end = (acc / total) * Math.PI * 2;
            const x1 = cx + r * Math.sin(start);
            const y1 = cy - r * Math.cos(start);
            const x2 = cx + r * Math.sin(end);
            const y2 = cy - r * Math.cos(end);
            const large = (end - start) > Math.PI ? 1 : 0;
            const color = CHART_COLORS[i % CHART_COLORS.length];
            return <path key={i} d={`M${cx},${cy} L${x1},${y1} A${r},${r} 0 ${large},1 ${x2},${y2} Z`} fill={color} />;
          })}
          <circle cx={cx} cy={cy} r={32} fill="white" />
          <text x={cx} y={cy - 2} textAnchor="middle" className="fill-slate-700" style={{ fontSize: 14, fontWeight: 600 }}>{data.length}</text>
          <text x={cx} y={cy + 12} textAnchor="middle" className="fill-slate-400" style={{ fontSize: 9 }}>categorías</text>
        </svg>
        <ul className="text-xs space-y-1 min-w-0 flex-1">
          {data.map((d, i) => (
            <li key={i} className="flex items-center gap-2">
              <span className="inline-block w-3 h-3 rounded shrink-0" style={{ background: CHART_COLORS[i % CHART_COLORS.length] }} />
              <span className="text-slate-700 truncate">{d.label}</span>
              <span className="text-slate-500 font-mono ml-auto whitespace-nowrap">{fmt(d.value)} · {Math.round(d.value / total * 100)}%</span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

function BarChart({ data, title, formatValue }) {
  const max = Math.max(...data.map(d => d.value), 0);
  const fmt = formatValue || (v => v);
  if (max === 0) return (
    <div>
      <h5 className="text-sm font-medium text-slate-700 mb-2">{title}</h5>
      <p className="text-xs text-slate-400">Sin datos suficientes</p>
    </div>
  );
  return (
    <div>
      <h5 className="text-sm font-medium text-slate-700 mb-3">{title}</h5>
      <ul className="space-y-2">
        {data.map((d, i) => (
          <li key={i}>
            <div className="flex justify-between text-xs mb-0.5">
              <span className="text-slate-700 truncate max-w-[60%]" title={d.label}>{d.label}</span>
              <span className="text-slate-600 font-mono">{fmt(d.value)}</span>
            </div>
            <div className="h-2.5 bg-slate-100 rounded overflow-hidden">
              <div className="h-full rounded transition-all" style={{ width: `${(d.value / max) * 100}%`, background: CHART_COLORS[i % CHART_COLORS.length] }} />
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

function AnalisisLista({ items, title = 'Análisis' }) {
  if (!items || items.length === 0) return null;
  return (
    <div>
      <h5 className="text-sm font-medium text-slate-700 mb-3">{title}</h5>
      <ul className="text-xs space-y-1.5">
        {items.map((it, i) => (
          <li key={i} className="flex gap-2">
            <span className="text-brand-500 shrink-0">▸</span>
            <span className="text-slate-700">{it}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function BloqueAnalitica({ codigo, data, puedeVerPrecio }) {
  const cfg = useMemo(() => buildAnalitica(codigo, data, puedeVerPrecio), [codigo, data, puedeVerPrecio]);
  if (!cfg) return null;
  return (
    <div className="p-4">
      <div className="text-xs uppercase tracking-wider text-slate-500 mb-3">Resumen analítico</div>
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {cfg.pie ? <PieChart {...cfg.pie} /> : <div />}
        {cfg.bar ? <BarChart {...cfg.bar} /> : <div />}
        <AnalisisLista items={cfg.analisis} />
      </div>
    </div>
  );
}

function pct(n, total) {
  return total > 0 ? Math.round((n / total) * 100) : 0;
}

function buildAnalitica(codigo, data, puedeVerPrecio) {
  if (codigo === 'operativos') {
    const total = data.length;
    const porEstado = topN(groupCount(data, s => s.estado_servicio || 'Sin estado'), 8);
    const porCliente = topN(groupCount(data, s => s.cliente?.nombre || 'Sin cliente'), 5);
    const porTipo = topN(groupCount(data, s => s.tipo_servicio?.nombre || 'Sin tipo'), 1);
    const finalizados = data.filter(s => /finaliz|cerrad|cobrad|facturad/i.test(s.estado_servicio || '')).length;
    const cancelados = data.filter(s => /cancel/i.test(s.estado_servicio || '')).length;
    const monto = puedeVerPrecio ? data.reduce((s, x) => s + (Number(x.precio_interno) || 0), 0) : null;
    // Totales financieros desde el cobro (misma fuente que Gestión de cobros).
    const cobrado = puedeVerPrecio ? data.reduce((s, x) => s + (Number(x.cobro?.total_abonado) || 0), 0) : null;
    const porCobrar = puedeVerPrecio ? data.reduce((s, x) => s + (Number(x.cobro?.saldo_pendiente) || 0), 0) : null;
    return {
      pie: { title: 'Servicios por estado', data: porEstado },
      bar: { title: 'Top 5 clientes (cantidad)', data: porCliente },
      analisis: [
        `Total de servicios: ${total}`,
        porTipo[0] ? `Tipo más frecuente: ${porTipo[0].label} (${porTipo[0].value})` : null,
        porCliente[0] ? `Cliente con más servicios: ${porCliente[0].label} (${porCliente[0].value})` : null,
        `Finalizados: ${finalizados} (${pct(finalizados, total)}%)`,
        cancelados > 0 ? `Cancelados: ${cancelados} (${pct(cancelados, total)}%)` : null,
        monto !== null ? `Monto acumulado: ${formatMonto(monto)}` : null,
        cobrado !== null ? `Total cobrado: ${formatMonto(cobrado)}` : null,
        porCobrar !== null ? `Total por cobrar: ${formatMonto(porCobrar)}` : null
      ].filter(Boolean)
    };
  }

  if (codigo === 'servicios_finalizados') {
    const total = data.length;
    const porFact = groupCount(data, r => r.estado_facturacion || 'Sin estado');
    const porMes = ultimosMeses(data, r => r.fecha_realizacion);
    const facturados = data.filter(r => esFacturado(r.estado_facturacion)).length;
    const monto = puedeVerPrecio ? data.reduce((s, r) => s + (Number(r.servicio?.precio_interno) || 0), 0) : null;
    const mesPico = [...porMes].sort((a, b) => b.value - a.value)[0];
    const porTipo = topN(groupCount(data, r => r.servicio?.tipo_servicio?.nombre || 'Sin tipo'), 1);
    return {
      pie: { title: 'Estado de facturación', data: porFact },
      bar: { title: 'Servicios por mes (últimos 6)', data: porMes },
      analisis: [
        `Total finalizados: ${total}`,
        `Facturados: ${facturados} (${pct(facturados, total)}%)`,
        mesPico && mesPico.value > 0 ? `Mes pico: ${mesPico.label} (${mesPico.value} servicios)` : null,
        porTipo[0] ? `Tipo predominante: ${porTipo[0].label}` : null,
        monto !== null ? `Monto total: ${formatMonto(monto)}` : null
      ].filter(Boolean)
    };
  }

  if (codigo === 'emergencias_atendidas') {
    const total = data.length;
    const porEstado = groupCount(data, e => e.estado_emergencia || 'Sin estado');
    const porUrg = groupCount(data, e => (e.nivel_urgencia ? etiquetaUrgencia(e.nivel_urgencia) : 'Sin estado interno'));
    const cotizadas = data.filter(e => e.nivel_urgencia === 'cotizado').length;
    const aceptadas = data.filter(e => e.nivel_urgencia === 'aceptado').length;
    const atendidas = data.filter(e => /atend|cerrad/i.test(e.estado_emergencia || '')).length;
    const porCliente = topN(groupCount(data, e => e.cliente?.nombre || 'Sin cliente'), 1);
    return {
      pie: { title: 'Emergencias por estado', data: porEstado },
      bar: { title: 'Por estado interno', data: porUrg },
      analisis: [
        `Total emergencias: ${total}`,
        `Cotizadas: ${cotizadas} (${pct(cotizadas, total)}%) · Aceptadas: ${aceptadas} (${pct(aceptadas, total)}%)`,
        `Atendidas/cerradas: ${atendidas} (${pct(atendidas, total)}%)`,
        porCliente[0] ? `Cliente con más reportes: ${porCliente[0].label} (${porCliente[0].value})` : null
      ].filter(Boolean)
    };
  }

  if (codigo === 'mantenimientos_cumplidos') {
    const total = data.length;
    const keyFrec = s => s.mantenimiento_plan?.tipo_plan === 'eventual'
      ? 'Eventual'
      : (s.mantenimiento_plan?.frecuencia || 'Sin frecuencia');
    const porFrec = groupCount(data, keyFrec);
    const porCliente = topN(groupCount(data, s => s.cliente?.nombre || 'Sin cliente'), 5);
    const monto = puedeVerPrecio ? data.reduce((s, x) => s + (Number(x.precio_interno) || 0), 0) : null;
    // Cuánto se facturó por cada frecuencia de mantenimiento (suma del monto de
    // los mantenimientos cumplidos, agrupados por su frecuencia de plan).
    const facturadoPorFrec = puedeVerPrecio
      ? topN(groupSum(data, keyFrec, s => s.precio_interno), 12)
      : null;
    return {
      pie: { title: 'Por frecuencia de plan (cantidad)', data: porFrec },
      bar: facturadoPorFrec
        ? { title: 'Facturado por frecuencia', data: facturadoPorFrec, formatValue: v => formatMonto(v) }
        : { title: 'Top 5 clientes', data: porCliente },
      analisis: [
        `Total mantenimientos: ${total}`,
        porCliente[0] ? `Cliente líder: ${porCliente[0].label} (${porCliente[0].value})` : null,
        porFrec[0] ? `Frecuencia más común: ${porFrec[0].label}` : null,
        monto !== null ? `Monto facturado total: ${formatMonto(monto)}` : null,
        // Desglose explícito del facturado por cada frecuencia.
        ...(facturadoPorFrec || []).map(f => `Facturado ${f.label}: ${formatMonto(f.value)}`)
      ].filter(Boolean)
    };
  }

  if (codigo === 'mantenimientos_vencidos') {
    const total = data.length;
    const porCliente = topN(groupCount(data, s => s.cliente?.nombre || 'Sin cliente'), 6);
    const porAscensor = topN(groupCount(data, s => codigosAscensores(s).join(', ') || 'Sin ascensor'), 5);
    return {
      pie: { title: 'Vencidos por cliente', data: porCliente },
      bar: { title: 'Top ascensores con más vencidos', data: porAscensor },
      analisis: [
        `Total vencidos: ${total}`,
        porCliente[0] ? `Cliente con mayor pendiente: ${porCliente[0].label} (${porCliente[0].value} vencidos)` : null,
        porAscensor[0] ? `Ascensor crítico: ${porAscensor[0].label} (${porAscensor[0].value})` : null,
        total > 10 ? 'Alerta: nivel alto de mantenimientos vencidos' : null
      ].filter(Boolean)
    };
  }

  if (codigo === 'pendientes_cobro') {
    const total = data.length;
    const porEstado = groupCount(data, c => c.estado_cobro || 'Sin estado');
    const porCliente = topN(groupSum(data, c => c.cliente?.nombre || 'Sin cliente', c => c.saldo_pendiente), 5);
    const saldoTotal = data.reduce((s, c) => s + (Number(c.saldo_pendiente) || 0), 0);
    const monto = data.reduce((s, c) => s + (Number(c.monto_total) || 0), 0);
    return {
      pie: { title: 'Por estado de cobro', data: porEstado },
      bar: { title: 'Top 5 clientes por saldo', data: porCliente, formatValue: v => formatMonto(v) },
      analisis: [
        `Total cobros pendientes: ${total}`,
        `Saldo pendiente total: ${formatMonto(saldoTotal)}`,
        `Monto facturado total: ${formatMonto(monto)}`,
        porCliente[0] ? `Mayor deudor: ${porCliente[0].label} (${formatMonto(porCliente[0].value)})` : null,
        `Cobrado: ${formatMonto(monto - saldoTotal)} (${pct(monto - saldoTotal, monto)}%)`
      ].filter(Boolean)
    };
  }

  if (codigo === 'cobros_vencidos') {
    const total = data.length;
    const enMora = data.filter(c => c.en_mora).length;
    const distribucion = [
      { label: 'En mora', value: enMora },
      { label: 'Vencido', value: total - enMora }
    ];
    const porCliente = topN(groupSum(data, c => c.cliente?.nombre || 'Sin cliente', c => c.saldo_pendiente), 5);
    const saldoTotal = data.reduce((s, c) => s + (Number(c.saldo_pendiente) || 0), 0);
    const promedioDias = total > 0 ? Math.round(data.reduce((s, c) => s + (Number(c.dias_vencido) || 0), 0) / total) : 0;
    const maxDias = data.reduce((mx, c) => Math.max(mx, Number(c.dias_vencido) || 0), 0);
    return {
      pie: { title: 'Mora vs vencidos', data: distribucion },
      bar: { title: 'Top 5 clientes por saldo vencido', data: porCliente, formatValue: v => formatMonto(v) },
      analisis: [
        `Total cobros vencidos: ${total}`,
        `En mora: ${enMora} (${pct(enMora, total)}%)`,
        `Saldo vencido total: ${formatMonto(saldoTotal)}`,
        `Días promedio de atraso: ${promedioDias}`,
        `Atraso máximo: ${maxDias} días`,
        porCliente[0] ? `Mayor saldo vencido: ${porCliente[0].label} (${formatMonto(porCliente[0].value)})` : null
      ].filter(Boolean)
    };
  }

  if (codigo === 'mora_cliente') {
    const total = data.length;
    const saldoTotal = data.reduce((s, g) => s + (Number(g.total_saldo) || 0), 0);
    const casosTotal = data.reduce((s, g) => s + (Number(g.casos) || 0), 0);
    const top = topN(data.map(g => ({ label: g.cliente?.nombre || 'Sin nombre', value: Number(g.total_saldo) || 0 })), 5);
    const casosPie = topN(data.map(g => ({ label: g.cliente?.nombre || 'Sin nombre', value: Number(g.casos) || 0 })), 6);
    return {
      pie: { title: 'Casos por cliente', data: casosPie },
      bar: { title: 'Top 5 clientes por saldo en mora', data: top, formatValue: v => formatMonto(v) },
      analisis: [
        `Clientes en mora: ${total}`,
        `Saldo total en mora: ${formatMonto(saldoTotal)}`,
        `Casos acumulados: ${casosTotal}`,
        top[0] ? `Cliente crítico: ${top[0].label} (${formatMonto(top[0].value)})` : null,
        total > 0 ? `Saldo promedio por cliente: ${formatMonto(saldoTotal / total)}` : null
      ].filter(Boolean)
    };
  }

  if (codigo === 'abonos') {
    const total = data.length;
    const porMetodo = groupCount(data, p => p.metodo_pago || 'Sin método');
    const porMes = ultimosMeses(data, p => p.fecha_pago, p => p.monto);
    const montoTotal = data.reduce((s, p) => s + (Number(p.monto) || 0), 0);
    const metodoPrincipal = [...porMetodo].sort((a, b) => b.value - a.value)[0];
    return {
      pie: { title: 'Abonos por método de pago', data: porMetodo },
      bar: { title: 'Monto cobrado por mes (S/)', data: porMes, formatValue: v => formatMonto(v) },
      analisis: [
        `Total de abonos: ${total}`,
        `Monto cobrado total: ${formatMonto(montoTotal)}`,
        metodoPrincipal ? `Método principal: ${metodoPrincipal.label} (${metodoPrincipal.value} pagos)` : null,
        total > 0 ? `Ticket promedio: ${formatMonto(montoTotal / total)}` : null
      ].filter(Boolean)
    };
  }

  if (codigo === 'facturados' || codigo === 'no_facturados') {
    const total = data.length;
    const porEstado = groupCount(data, r => r.estado_facturacion || 'Sin estado');
    const porCliente = topN(groupCount(data, r => r.servicio?.cliente?.nombre || 'Sin cliente'), 5);
    const monto = puedeVerPrecio ? data.reduce((s, r) => s + (Number(r.servicio?.precio_interno) || 0), 0) : null;
    return {
      pie: { title: 'Por estado de facturación', data: porEstado },
      bar: { title: 'Top 5 clientes', data: porCliente },
      analisis: [
        `Total registros: ${total}`,
        porCliente[0] ? `Cliente principal: ${porCliente[0].label} (${porCliente[0].value})` : null,
        monto !== null ? `Monto total: ${formatMonto(monto)}` : null
      ].filter(Boolean)
    };
  }

  if (codigo === 'cobros') {
    const total = data.length;
    const porEstado = groupCount(data, c => c.estado_cobro || 'Sin estado');
    const porCliente = topN(groupSum(data, c => c.cliente?.nombre || 'Sin cliente', c => c.saldo_pendiente), 5);
    const montoTotal = data.reduce((s, c) => s + (Number(c.monto_total) || 0), 0);
    const abonadoTotal = data.reduce((s, c) => s + (Number(c.total_abonado) || 0), 0);
    const saldoTotal = data.reduce((s, c) => s + (Number(c.saldo_pendiente) || 0), 0);
    return {
      pie: { title: 'Por estado de cobro', data: porEstado },
      bar: { title: 'Top 5 clientes por saldo', data: porCliente, formatValue: v => formatMonto(v) },
      analisis: [
        `Total cobros: ${total}`,
        `Monto total: ${formatMonto(montoTotal)}`,
        `Total abonado: ${formatMonto(abonadoTotal)} (${pct(abonadoTotal, montoTotal)}%)`,
        `Saldo pendiente: ${formatMonto(saldoTotal)}`,
        porCliente[0] ? `Mayor saldo: ${porCliente[0].label} (${formatMonto(porCliente[0].value)})` : null
      ].filter(Boolean)
    };
  }

  if (codigo === 'tecnicos') {
    const total = data.length;
    const porEstado = groupCount(data, t => t.estado_operativo || 'Sin estado');
    const topProd = topN(data.map(t => ({ label: t.nombre, value: Number(t.finalizados) || 0 })), 5);
    const totalFin = data.reduce((s, t) => s + (Number(t.finalizados) || 0), 0);
    const totalCurso = data.reduce((s, t) => s + (Number(t.enCurso) || 0), 0);
    const totalAsig = data.reduce((s, t) => s + (Number(t.asignados) || 0), 0);
    return {
      pie: { title: 'Técnicos por estado operativo', data: porEstado },
      bar: { title: 'Top 5 técnicos por finalizados', data: topProd },
      analisis: [
        `Total técnicos: ${total}`,
        `Servicios finalizados (acumulado): ${totalFin}`,
        `En curso ahora: ${totalCurso}`,
        `Asignados pendientes: ${totalAsig}`,
        topProd[0] && topProd[0].value > 0 ? `Más productivo: ${topProd[0].label} (${topProd[0].value} finalizados)` : null
      ].filter(Boolean)
    };
  }

  if (codigo === 'leads') {
    const total = data.total || data.leads?.length || 0;
    const convertidos = data.convertidos || 0;
    const descartados = data.descartados || 0;
    const enSeguimiento = data.en_seguimiento ?? (total - convertidos - descartados);
    const aSerie = (filas) => (filas || []).map(f => ({ label: f.label, value: f.total }));
    const primero = (filas) => (filas || [])[0];
    // El corte más útil de cada dimensión no es el de más volumen sino el que
    // más cierra: se destaca aparte del principal por cantidad.
    const mejorConversion = (filas, minimo = 3) => [...(filas || [])]
      .filter(f => f.total >= minimo && f.convertidos > 0)
      .sort((a, b) => b.tasa_conversion - a.tasa_conversion)[0];

    const topCanal = primero(data.por_canal);
    const canalQueCierra = mejorConversion(data.por_canal);
    const topVendedor = [...(data.por_vendedor || [])]
      .filter(v => v.label !== 'Sin asignar')
      .sort((a, b) => b.convertidos - a.convertidos)[0];
    const topProvincia = primero(data.por_provincia);
    const topTipo = primero(data.por_tipo_ascensor);
    const topMotivo = primero(data.motivos_descarte);
    const sinAsignar = (data.por_vendedor || []).find(v => v.label === 'Sin asignar');

    return {
      pie: { title: 'Leads por estado', data: aSerie(data.por_estado) },
      bar: { title: 'Leads por canal', data: topN(aSerie(data.por_canal), 6) },
      analisis: [
        `Total de leads: ${total}`,
        `Tasa de conversión: ${data.tasa_conversion ?? pct(convertidos, total)}% (${convertidos} de ${total})`,
        enSeguimiento > 0 ? `En seguimiento: ${enSeguimiento}` : null,
        descartados > 0 ? `Descartados: ${descartados} (${data.tasa_descarte ?? pct(descartados, total)}%)` : null,
        topMotivo ? `Motivo de descarte más frecuente: ${topMotivo.label} (${topMotivo.total})` : null,
        topCanal ? `Canal con más ingreso: ${topCanal.label} (${topCanal.total}, ${topCanal.tasa_conversion}% de conversión)` : null,
        canalQueCierra && canalQueCierra.label !== topCanal?.label
          ? `Canal que mejor convierte: ${canalQueCierra.label} (${canalQueCierra.tasa_conversion}% sobre ${canalQueCierra.total})`
          : null,
        topVendedor ? `Vendedora con más conversiones: ${topVendedor.label} (${topVendedor.convertidos} de ${topVendedor.total}, ${topVendedor.tasa_conversion}%)` : null,
        sinAsignar ? `Leads sin vendedora asignada: ${sinAsignar.total}` : null,
        topProvincia ? `Provincia con más leads: ${topProvincia.label} (${topProvincia.total})` : null,
        topTipo ? `Tipo de ascensor más consultado: ${topTipo.label} (${topTipo.total})` : null
      ].filter(Boolean)
    };
  }

  if (codigo === 'ingresos_por_banco') {
    const grupos = data?.grupos || [];
    const totalesPorMoneda = data?.totales_por_moneda || {};
    const cuentasReales = grupos.filter(g => g.id_cuenta != null);
    const sinCuenta = grupos.filter(g => g.id_cuenta == null);
    const cantidadPagos = grupos.reduce((s, g) => s + (g.cantidad_pagos || 0), 0);
    const monedaPrincipal = Object.entries(totalesPorMoneda).sort((a, b) => b[1] - a[1])[0]?.[0] || 'PEN';
    const pieData = grupos.map(g => ({ label: g.etiqueta, value: Number(g.total) || 0 }));
    const porBanco = groupSum(cuentasReales, g => g.banco || 'Sin banco', g => g.total);
    const top = topN([...cuentasReales].map(g => ({ label: g.etiqueta, value: Number(g.total) || 0 })), 1)[0];
    const analisisMonedas = Object.entries(totalesPorMoneda).map(([m, v]) => `Total ${m === 'SIN_MONEDA' ? 'sin moneda' : m}: ${formatMonto(v, m === 'SIN_MONEDA' ? 'PEN' : m)}`);
    return {
      pie: { title: 'Distribución por cuenta', data: pieData, formatValue: v => formatMonto(v, monedaPrincipal) },
      bar: { title: 'Ingresos por banco', data: topN(porBanco, 6), formatValue: v => formatMonto(v, monedaPrincipal) },
      analisis: [
        `Cuentas con movimiento: ${cuentasReales.length}`,
        sinCuenta.length > 0 ? `Grupos sin cuenta (efectivo/otro): ${sinCuenta.length}` : null,
        `Pagos registrados: ${cantidadPagos}`,
        ...analisisMonedas,
        top ? `Cuenta líder: ${top.label} (${formatMonto(top.value, monedaPrincipal)})` : null
      ].filter(Boolean)
    };
  }

  if (codigo === 'ascensores') {
    const total = data.length;
    const porEstado = groupCount(data, a => a.estado_operativo || 'Sin estado');
    const topServ = topN(data.map(a => ({ label: a.codigo, value: a._count?.servicios || 0 })), 5);
    const operativos = data.filter(a => /operativo|activo/i.test(a.estado_operativo || '')).length;
    const totalEmerg = data.reduce((s, a) => s + (a._count?.emergencias || 0), 0);
    return {
      pie: { title: 'Ascensores por estado', data: porEstado },
      bar: { title: 'Top 5 ascensores por servicios', data: topServ },
      analisis: [
        `Total ascensores: ${total}`,
        `Operativos: ${operativos} (${pct(operativos, total)}%)`,
        topServ[0] && topServ[0].value > 0 ? `Más atendido: ${topServ[0].label} (${topServ[0].value} servicios)` : null,
        `Emergencias acumuladas: ${totalEmerg}`
      ].filter(Boolean)
    };
  }

  if (codigo === 'clientes_estado_edificios') {
    const total = data.length;
    const cuenta = (g) => data.filter(r => r.grupo === g).length;
    const distribucion = Object.entries(GRUPO_EDIFICIOS_META)
      .map(([g, meta]) => ({ label: meta.label, value: cuenta(g) }))
      .filter(x => x.value > 0);
    const conActivos = cuenta('activos');
    const conInactivos = cuenta('inactivos');
    const mixto = cuenta('mixto');
    const sinEdificios = cuenta('sin_edificios');
    return {
      pie: { title: 'Clientes por estado de edificios', data: distribucion },
      bar: { title: 'Clientes por estado de edificios', data: distribucion },
      analisis: [
        `Total de clientes: ${total}`,
        `Con edificios activos: ${conActivos} (${pct(conActivos, total)}%)`,
        `Con edificios inactivos: ${conInactivos} (${pct(conInactivos, total)}%)`,
        mixto > 0 ? `Mixto (activos e inactivos): ${mixto} (${pct(mixto, total)}%)` : null,
        sinEdificios > 0 ? `Sin edificios: ${sinEdificios} (${pct(sinEdificios, total)}%)` : null
      ].filter(Boolean)
    };
  }

  return null;
}
