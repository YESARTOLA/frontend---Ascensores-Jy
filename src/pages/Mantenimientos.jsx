import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { mantenimientosService, clientesService, ascensoresService, tiposServicioService, tecnicosService } from '../services';
import PageHeader from '../components/common/PageHeader.jsx';
import Loader from '../components/common/Loader.jsx';
import Modal from '../components/common/Modal.jsx';
import ConfirmarEliminacion from '../components/common/ConfirmarEliminacion.jsx';
import EmptyState from '../components/common/EmptyState.jsx';
import Pagination, { usePaginatedList } from '../components/common/Pagination.jsx';
import ThOrden from '../components/common/ThOrden.jsx';
import { useOrdenLocal } from '../hooks/useOrdenTabla.js';
import { usePersistentState } from '../utils/usePersistentState.js';
import { ListaMovil, FilaMovil, AccionFila } from '../components/common/ListaMovil.jsx';
import PanelFiltros from '../components/common/PanelFiltros.jsx';
import SeccionColapsable from '../components/common/SeccionColapsable.jsx';
import DateRangePicker from '../components/common/DateRangePicker.jsx';
import { useToast } from '../components/common/Toast.jsx';
import { useMonedas } from '../hooks/useMonedas.js';
import ClienteAutocomplete from '../components/common/ClienteAutocomplete.jsx';
import AscensoresFrecuenciaChecklist from '../components/common/AscensoresFrecuenciaChecklist.jsx';
import CronogramaPlan from '../components/mantenimientos/CronogramaPlan.jsx';
import { esAscensorServiciable } from '../utils/ascensoresSeleccion.js';
import { visitasEnMeses, etiquetaVisitas, mesesConVisita } from '../utils/frecuenciaPlan.js';
import { totalesDelPlan, montoDelMes, montosPorMesPorAscensor, MODO_PRECIO_MENSUAL, MODO_PRECIO_POR_ASCENSOR } from '../utils/planMantenimiento.js';
import { badgeEstado, formatFecha, formatFechaHora, formatMonto, formatDiasEjecucion, hoyISO, toYMDLima, nombreCliente, nombreEdificio } from '../utils/formatters.js';
import { useAuth } from '../features/auth/AuthContext.jsx';
import { generarReportePorClientePDF } from '../utils/pdfReport.js';
import { etiquetaProgramacion, tramoDeUnDia, fechasDesdeTramos, payloadDias, errorDeTramos } from '../utils/programacion.js';
import ProgramacionDias from '../components/common/ProgramacionDias.jsx';

const FORM_ID = 'form-nuevo-plan-mantenimiento';

// Un plan se define por: sus ascensores (cada uno con SU frecuencia), la
// duración en MESES y su forma de cobro: un monto global MENSUAL (la de
// siempre) o un PRECIO POR ASCENSOR, donde cada mes cobra la suma de los
// ascensores que se atienden en él (`ascensores_seleccion[id].monto`).
const inicial = {
  id_cliente: '', ascensores_seleccion: {}, id_tipo_servicio: '', tipo_plan: 'continuo',
  duracion_meses: '12',
  modo_precio: MODO_PRECIO_MENSUAL,
  // Moneda vacía = la primera del catálogo (ver `monedaForm`).
  monto_mensual: '', moneda: '', cantidad_mantenimientos_gratuitos: '0',
  fecha_inicio: hoyISO(), hora_programada: '09:00',
  // Técnico del plan: se asigna a todos sus servicios (cada uno se puede
  // cambiar a mano desde el servicio).
  id_tecnico: '',
  observaciones: ''
};

// Frecuencia con la que entra un ascensor al marcarlo; luego se cambia en su fila.
const FRECUENCIA_INICIAL = 'mensual';

// Resume los ascensores de un plan (junction) para listas/detalle: nombre del
// edificio/obra (del primero con dato, cae a la razón social) y los ascensores.
function resumenAscensoresPlan(plan) {
  const ascs = (plan?.ascensores || []).map(a => a.ascensor).filter(Boolean);
  const edificio = ascs.map(a => nombreEdificio(a.edificio)).find(Boolean) || nombreCliente(plan?.cliente) || '—';
  return { edificio, ascensores: ascs };
}

// Filtros de la pestaña "Mantenimientos" (instancias). `numero_ot` es el N.º de
// orden de trabajo del servicio (la sube el técnico durante la ejecución); el
// backend busca por coincidencia parcial y deja fuera las visitas sin servicio.
const FILTRO_INST_VACIO = { q: '', numero_ot: '', id_cliente: '', id_ascensor: '', estado_ejecucion: '', desde: '', hasta: '' };

// Orden lógico de los estados al ordenar las tablas del detalle del plan
// (el listado de la pestaña usa el mismo en el backend).
const RANGO_ESTADO_EJECUCION = { Pendiente: 1, 'En curso': 2, Realizado: 3, Cancelado: 4 };
const RANGO_ESTADO_PERIODO = { pendiente: 1, completo: 2, aprobado: 3, facturado: 4, pagado: 5 };

export default function Mantenimientos() {
  // Pestaña, filtros, página y orden se recuerdan al abrir un detalle y volver
  // (usePersistentState / persistKey).
  const [tabActiva, setTabActiva] = usePersistentState('mantenimientos:tab', 'mantenimientos'); // 'mantenimientos' | 'planes'
  const [clientes, setClientes] = useState([]);
  const [ascensores, setAscensores] = useState([]);
  const [tipos, setTipos] = useState([]);
  const [frecuencias, setFrecuencias] = useState([]);
  const [open, setOpen] = useState(false);
  const [editando, setEditando] = useState(null);
  const [form, setForm] = useState(inicial);
  const [guardando, setGuardando] = useState(false);
  const guardandoRef = useRef(false);
  const [filtroInst, setFiltroInst] = usePersistentState('mantenimientos:instancias:filtros', FILTRO_INST_VACIO);
  const [filtroPlanes, setFiltroPlanes] = usePersistentState('mantenimientos:planes:filtros', { q: '' });
  const [planDetalle, setPlanDetalle] = useState(null);
  const [instanciasPlan, setInstanciasPlan] = useState([]);
  const [cargandoInstanciasPlan, setCargandoInstanciasPlan] = useState(false);
  // Facturación MES A MES del plan: una factura y un pago por mes, por el monto
  // mensual pactado. `periodos` = { id_cobro, monto_mensual, meses: [...] } | null.
  const [periodos, setPeriodos] = useState(null);
  const [cargandoPeriodos, setCargandoPeriodos] = useState(false);
  const [aprobandoPeriodo, setAprobandoPeriodo] = useState(false);
  const [mesExpandido, setMesExpandido] = useState(null); // numero_mes con detalle abierto
  // Mes cobrable a aprobar (confirmación): fila de `periodos.meses` | null. El
  // plan solo APRUEBA el mes; la factura la emite Contabilidad → "Cuotas por facturar".
  const [mesAAprobar, setMesAAprobar] = useState(null);
  // Ascensores del mes que se facturan al aprobarlo (ids). Por defecto, todos;
  // desmarcar uno baja el importe (ver utils/planMantenimiento.js#montoDelMes).
  const [ascensoresAprobar, setAscensoresAprobar] = useState([]);
  // Mes aprobado cuya aprobación se deshace (aprobado por error): { ...fila, motivo } | null.
  const [mesARevertir, setMesARevertir] = useState(null);
  const [revirtiendoPeriodo, setRevirtiendoPeriodo] = useState(false);
  const [editandoGratuitos, setEditandoGratuitos] = useState(false);
  const [nuevoCupoGratuitos, setNuevoCupoGratuitos] = useState('');
  const [guardandoGratuitos, setGuardandoGratuitos] = useState(false);
  // Cronograma del plan: todas las fechas de cada ascensor, con las que se
  // pueden omitir (desactivar) las que no se ejecutarán.
  const [programacion, setProgramacion] = useState(null);
  const [cargandoProgramacion, setCargandoProgramacion] = useState(false);
  const [guardandoProgramacion, setGuardandoProgramacion] = useState(false);
  const [reconstruyendo, setReconstruyendo] = useState(false);
  const [visitasSel, setVisitasSel] = useState({});   // id_visita → true
  const [omitiendo, setOmitiendo] = useState(null);   // { ids, motivo } en el modal
  // Edición del monto mensual: el único precio del plan.
  const [editandoMonto, setEditandoMonto] = useState(false);
  const [montoMensualForm, setMontoMensualForm] = useState('');
  const [guardandoMonto, setGuardandoMonto] = useState(false);
  const [openExportar, setOpenExportar] = useState(false);
  const [exportForm, setExportForm] = useState({ ids_cliente: [], ids_ascensor: [], estado_ejecucion: '', desde: '', hasta: '', formato: 'excel' });
  const [exportando, setExportando] = useState(false);
  const toast = useToast();
  const { esSuperAdmin, esAdmin, esCoordinador, esContabilidad, puedeVerPrecio } = useAuth();
  const monedas = useMonedas();
  const monedaForm = form.moneda || monedas[0]?.codigo || '';
  const puedeCrear = esSuperAdmin || esAdmin || esCoordinador;
  const puedeExportar = esSuperAdmin || esAdmin || esCoordinador || esContabilidad;
  const puedeEditarPlan = esSuperAdmin || esAdmin;
  const puedeEliminarPlan = esSuperAdmin;
  const [planAEliminar, setPlanAEliminar] = useState(null);
  // Técnicos para el técnico del plan (solo quien crea o edita planes).
  const [tecnicos, setTecnicos] = useState([]);
  // Visita del cronograma cuyo servicio se está creando: { visita, tramos, hora }.
  const [creandoServicio, setCreandoServicio] = useState(null);
  const [guardandoServicioVisita, setGuardandoServicioVisita] = useState(false);
  // Impacto del borrado en cascada, consultado al abrir el modal de confirmación.
  // null = aún cargando; el objeto trae los conteos reales que se van a dar de baja.
  const [impactoEliminacion, setImpactoEliminacion] = useState(null);

  useEffect(() => {
    if (!planAEliminar) { setImpactoEliminacion(null); return; }
    let vigente = true;
    mantenimientosService.impactoEliminacion(planAEliminar.id)
      .then(r => { if (vigente) setImpactoEliminacion(r); })
      // Si el preview falla se sigue permitiendo borrar: el DELETE es la fuente
      // de verdad y el modal cae al aviso genérico.
      .catch(() => { if (vigente) setImpactoEliminacion({ error: true }); });
    return () => { vigente = false; };
  }, [planAEliminar]);

  const { data, loading, total, page, pageSize, totalPages, setPage, setPageSize, recargar, orden: ordenPlanes } =
    usePaginatedList(mantenimientosService.paginate, filtroPlanes, { initialPageSize: 25, persistKey: 'mantenimientos:planes' });
  const cargar = recargar;
  useEffect(() => {
    Promise.all([
      clientesService.list(),
      ascensoresService.list(),
      tiposServicioService.list(),
      mantenimientosService.frecuencias()
    ]).then(([c, a, t, f]) => { setClientes(c); setAscensores(a); setTipos(t); setFrecuencias(f); });
  }, []);
  useEffect(() => {
    if (puedeCrear) tecnicosService.list().then(setTecnicos).catch(() => setTecnicos([]));
  }, [puedeCrear]);

  // Solo los filtros con valor viajan al backend: un filtro vacío no debe
  // formar parte de la clave que dispara la recarga ni llegar como `?q=`.
  const filtrosInstServidor = useMemo(() => {
    const params = {};
    if (filtroInst.q) params.q = filtroInst.q;
    if (filtroInst.numero_ot) params.numero_ot = filtroInst.numero_ot;
    if (filtroInst.id_cliente) params.id_cliente = filtroInst.id_cliente;
    if (filtroInst.id_ascensor) params.id_ascensor = filtroInst.id_ascensor;
    if (filtroInst.estado_ejecucion) params.estado_ejecucion = filtroInst.estado_ejecucion;
    if (filtroInst.desde) params.desde = filtroInst.desde;
    if (filtroInst.hasta) params.hasta = filtroInst.hasta;
    return params;
  }, [filtroInst]);

  const {
    data: instancias, loading: cargandoInstancias, total: totalInstancias,
    page: pageInst, pageSize: pageSizeInst, totalPages: totalPagesInst,
    setPage: setPageInst, setPageSize: setPageSizeInst, recargar: recargarInstancias, orden: ordenInst
  } = usePaginatedList(mantenimientosService.instanciasPaginate, filtrosInstServidor, { initialPageSize: 25, persistKey: 'mantenimientos:instancias' });

  const ascensoresFiltroInst = filtroInst.id_cliente
    ? ascensores.filter(a => String(a.edificio?.cliente?.id) === String(filtroInst.id_cliente))
    : ascensores;

  const ascensoresF = (form.id_cliente ? ascensores.filter(a => String(a.edificio?.cliente?.id) === String(form.id_cliente)) : ascensores).filter(esAscensorServiciable);
  const labelCampoCliente = 'Cliente';
  // Solo subtipos vinculados al módulo Mantenimientos pueden tener plan.
  const tiposF = tipos.filter(t => !t.es_padre && t.modulo_asociado === 'mantenimiento');
  const esContinuo = form.tipo_plan === 'continuo';
  const tipoSeleccionado = tipos.find(t => String(t.id) === String(form.id_tipo_servicio));
  const esTipoPreventivo = !!tipoSeleccionado?.es_preventivo;
  // El cupo gratuito cuenta MESES del plan, no visitas sueltas: la unidad de
  // cobro es el mes.
  const cupoMaximoGratuitos = esContinuo ? Number(form.duracion_meses || 0) : 1;

  // El plan NO tiene precio por ascensor: se cobra un monto global mensual. De
  // cada ascensor solo interesa su frecuencia, que define cuántas visitas
  // recibirá a lo largo de la duración del plan.
  const ascensoresSeleccionados = ascensoresF.filter(a => form.ascensores_seleccion[a.id]);
  const seleccionOk = ascensoresSeleccionados.length > 0;
  // Economía prevista del plan: se cobran los meses en que cae algún
  // mantenimiento de alguno de los ascensores, salvo los gratuitos
  // (trimestral × 12 meses a S/ 200 → 4 meses → S/ 800).
  const mesesConMantForm = new Set(ascensoresSeleccionados.flatMap(a => {
    const sel = form.ascensores_seleccion[a.id];
    const fr = frecuencias.find(f => f.codigo === sel?.frecuencia);
    return [...mesesConVisita(fr, esContinuo ? form.duracion_meses : 1, sel?.frecuencia_dias_custom)];
  }));
  // Precio por ascensor: cada mes vale la suma de los ascensores a los que les
  // toca visita en él (bimestral a S/ 200 + trimestral a S/ 300 → mes 1 S/ 500,
  // mes 3 S/ 200, mes 4 S/ 300…). Elegir esta forma de cobro exige ver precios.
  const esPorAscensorForm = puedeVerPrecio && form.modo_precio === MODO_PRECIO_POR_ASCENSOR;
  const sumaPreciosForm = ascensoresSeleccionados.reduce(
    (acc, a) => acc + Number(form.ascensores_seleccion[a.id]?.monto || 0), 0
  );
  const montosPorMesForm = esPorAscensorForm
    ? montosPorMesPorAscensor(ascensoresSeleccionados.map(a => {
        const sel = form.ascensores_seleccion[a.id];
        const fr = frecuencias.find(f => f.codigo === sel?.frecuencia);
        return {
          precio: Number(sel?.monto || 0),
          meses: mesesConVisita(fr, esContinuo ? form.duracion_meses : 1, sel?.frecuencia_dias_custom)
        };
      }))
    : null;
  const totalesForm = totalesDelPlan({
    monto_mensual: esPorAscensorForm ? sumaPreciosForm : form.monto_mensual,
    duracion_meses: form.duracion_meses,
    cantidad_mantenimientos_gratuitos: esTipoPreventivo ? form.cantidad_mantenimientos_gratuitos : 0,
    tipo_plan: form.tipo_plan,
    modo_precio: esPorAscensorForm ? MODO_PRECIO_POR_ASCENSOR : MODO_PRECIO_MENSUAL
  }, mesesConMantForm, montosPorMesForm);
  // Meses con cobro y su importe, para la vista previa del plan por ascensor.
  const mesesCobroForm = esPorAscensorForm
    ? [...montosPorMesForm.entries()]
        .filter(([m]) => m > totalesForm.meses_gratuitos && m <= totalesForm.meses)
        .sort((a, b) => a[0] - b[0])
    : [];
  const simboloMonedaForm = monedas.find(m => m.codigo === monedaForm)?.simbolo || monedaForm;

  // Total de visitas previsto del plan (suma de todos los ascensores). Es una
  // anticipación para el usuario: el cronograma real lo calcula el backend.
  const totalVisitasPrevistas = ascensoresSeleccionados.reduce((acc, a) => {
    const sel = form.ascensores_seleccion[a.id];
    const fr = frecuencias.find(f => f.codigo === sel?.frecuencia);
    return acc + (visitasEnMeses(fr, esContinuo ? form.duracion_meses : 1, sel?.frecuencia_dias_custom) || 0);
  }, 0);

  // Fechas del cronograma marcadas para omitir/reactivar en bloque.
  const idsVisitasSel = useMemo(
    () => Object.keys(visitasSel).filter(k => visitasSel[k]).map(Number),
    [visitasSel]
  );

  // Al cambiar el subtipo se limpia la selección: el subtipo define de qué
  // módulo es el plan y con él los ascensores elegibles.
  const cambiarSubtipoPlan = (id_tipo_servicio) =>
    setForm(f => ({ ...f, id_tipo_servicio, ascensores_seleccion: {} }));

  // Selecciona/deselecciona un ascensor del plan. Un plan puede cubrir VARIOS
  // ascensores (incluso de distintos edificios), cada uno con su propia
  // frecuencia: entra como mensual y se ajusta en su fila.
  const toggleAscensorPlan = (idAsc) =>
    setForm(f => {
      const sel = { ...f.ascensores_seleccion };
      if (sel[idAsc]) { delete sel[idAsc]; return { ...f, ascensores_seleccion: sel }; }
      sel[idAsc] = { frecuencia: FRECUENCIA_INICIAL, frecuencia_dias_custom: '', monto: '' };
      return { ...f, ascensores_seleccion: sel };
    });

  // Precio de UN ascensor (plan con precio por ascensor).
  const cambiarPrecioAscensor = (idAsc, monto) =>
    setForm(f => ({
      ...f,
      ascensores_seleccion: {
        ...f.ascensores_seleccion,
        [idAsc]: { ...f.ascensores_seleccion[idAsc], monto }
      }
    }));

  // Cambia la frecuencia (o los días de la personalizada) de UN ascensor.
  const cambiarFrecuenciaAscensor = (idAsc, parcial) =>
    setForm(f => ({
      ...f,
      ascensores_seleccion: {
        ...f.ascensores_seleccion,
        [idAsc]: { ...f.ascensores_seleccion[idAsc], ...parcial }
      }
    }));

  const abrirNuevo = () => {
    setEditando(null);
    setForm(inicial);
    setOpen(true);
  };

  const abrirEditar = (plan) => {
    setEditando(plan.id);
    // Se precarga el plan completo: sus ascensores marcados con la frecuencia
    // vigente de cada uno (o la del plan, en planes antiguos). Todo es editable.
    const seleccion = {};
    (plan.ascensores || []).forEach(pa => {
      if (!pa.ascensor) return;
      seleccion[pa.ascensor.id] = {
        frecuencia: pa.frecuencia || plan.frecuencia || 'mensual',
        frecuencia_dias_custom: (pa.frecuencia_dias_custom ?? plan.frecuencia_dias_custom) != null
          ? String(pa.frecuencia_dias_custom ?? plan.frecuencia_dias_custom)
          : '',
        // En los planes 'mensual' el monto por ascensor es legado: no se precarga.
        monto: plan.modo_precio === MODO_PRECIO_POR_ASCENSOR && pa.monto != null ? String(Number(pa.monto)) : ''
      };
    });
    setForm({
      id_cliente: String(plan.id_cliente || ''),
      ascensores_seleccion: seleccion,
      id_tipo_servicio: String(plan.id_tipo_servicio || ''),
      tipo_plan: plan.tipo_plan || 'continuo',
      duracion_meses: plan.duracion_meses != null ? String(plan.duracion_meses) : '12',
      modo_precio: plan.modo_precio || MODO_PRECIO_MENSUAL,
      // Para avisar si se cambia la forma de cobro al editar.
      _modo_precio_original: plan.modo_precio || MODO_PRECIO_MENSUAL,
      monto_mensual: plan.monto_mensual != null ? String(Number(plan.monto_mensual)) : '',
      moneda: plan.moneda || '',
      cantidad_mantenimientos_gratuitos: plan.cantidad_mantenimientos_gratuitos != null ? String(plan.cantidad_mantenimientos_gratuitos) : '0',
      fecha_inicio: toYMDLima(plan.fecha_inicio) || hoyISO(),
      hora_programada: plan.hora_programada || '09:00',
      id_tecnico: plan.id_tecnico ? String(plan.id_tecnico) : '',
      observaciones: plan.observaciones || ''
    });
    setOpen(true);
  };

  const cerrarModal = () => {
    if (guardandoRef.current) return;
    setOpen(false);
    setEditando(null);
    setForm(inicial);
  };

  const guardar = async (e) => {
    e.preventDefault();
    if (guardandoRef.current) return;
    // Mismas exigencias al crear y al editar: un plan siempre necesita subtipo,
    // al menos un ascensor y, si es continuo, su duración.
    if (!form.id_tipo_servicio) return toast.error('Seleccione el subtipo de servicio');
    if (ascensoresSeleccionados.length === 0) return toast.error('Seleccione al menos un ascensor');
    if (esContinuo && !(Number(form.duracion_meses) >= 1)) {
      return toast.error('Indique la duración del plan en meses');
    }
    if (esPorAscensorForm) {
      const sinPrecio = ascensoresSeleccionados.find(a => {
        const v = form.ascensores_seleccion[a.id]?.monto;
        return v === '' || v == null || !(Number(v) >= 0);
      });
      if (sinPrecio) return toast.error(`Indique el precio del ascensor ${sinPrecio.codigo}`);
    }
    guardandoRef.current = true;
    setGuardando(true);
    try {
      const payload = {
        id_tipo_servicio: form.id_tipo_servicio,
        tipo_plan: form.tipo_plan,
        fecha_inicio: form.fecha_inicio,
        hora_programada: form.hora_programada,
        id_tecnico: form.id_tecnico ? Number(form.id_tecnico) : null,
        observaciones: form.observaciones,
        // Monto mensual (forma de cobro 'mensual'): se cobra una vez en cada mes
        // con mantenimiento, sin importar cuántos caigan en él. Con precio por
        // ascensor lo calcula el backend (suma de precios).
        ...(esPorAscensorForm ? {} : { monto_mensual: Number(form.monto_mensual || 0) }),
        cantidad_mantenimientos_gratuitos: esTipoPreventivo
          ? Number(form.cantidad_mantenimientos_gratuitos || 0)
          : 0
      };
      // Solo quien ve precios elige la moneda; sin ese permiso el backend
      // conserva la del plan (o usa la por defecto al crear).
      if (puedeVerPrecio && monedaForm) payload.moneda = monedaForm;
      // Forma de cobro: solo quien ve precios la elige (el resto crea planes
      // 'mensual', como siempre).
      if (puedeVerPrecio) payload.modo_precio = esPorAscensorForm ? MODO_PRECIO_POR_ASCENSOR : MODO_PRECIO_MENSUAL;
      // Ascensores del plan con la frecuencia de cada uno. Viaja igual al crear
      // y al editar: es el conjunto FINAL, así que el backend deduce qué entra y
      // qué sale (y rechaza quitar uno con mantenimientos ya ejecutados).
      const frecuenciasAsc = ascensoresSeleccionados.map(a => {
        const sel = form.ascensores_seleccion[a.id] || {};
        const fr = frecuencias.find(f => f.codigo === sel.frecuencia);
        return {
          id_ascensor: a.id,
          frecuencia: sel.frecuencia || FRECUENCIA_INICIAL,
          ...(fr?.unidad === 'custom' ? { frecuencia_dias_custom: Number(sel.frecuencia_dias_custom) } : {}),
          ...(esPorAscensorForm ? { monto: Number(sel.monto) } : {})
        };
      });
      payload.id_cliente = form.id_cliente;
      payload.ascensores = frecuenciasAsc;
      // La frecuencia del plan la deriva el backend de sus ascensores.
      if (esContinuo) payload.duracion_meses = Number(form.duracion_meses);
      if (editando) {
        const r = await mantenimientosService.update(editando, payload);
        const conTecnico = Number(r?.servicios_con_tecnico_del_plan || 0);
        toast.success(conTecnico > 0
          ? `Plan actualizado · técnico asignado a ${conTecnico} servicio(s) pendiente(s)`
          : 'Plan actualizado');
        recargarInstancias();
      } else {
        await mantenimientosService.create(payload);
        toast.success('Plan creado');
      }
      guardandoRef.current = false;
      cerrarModal();
      cargar();
    } catch (err) {
      toast.error(err.response?.data?.error || 'Error');
    } finally {
      setGuardando(false);
      guardandoRef.current = false;
    }
  };

  // Frecuencias del plan: cada ascensor tiene la suya, así que la columna
  // resume las distintas ("Mensual, Trimestral") en vez de una sola.
  const labelFrecuencia = (m) => {
    if (m.tipo_plan === 'eventual') return '—';
    const etiqueta = (cod) => frecuencias.find(f => f.codigo === cod)?.etiqueta || cod;
    const propias = [...new Set(
      (m.ascensores || []).map(pa => pa.frecuencia).filter(Boolean)
    )];
    if (propias.length > 0) return propias.map(etiqueta).join(', ');
    return m.frecuencia ? etiqueta(m.frecuencia) : '';
  };

  // Soporte ?plan=ID en la URL: lo usan las notificaciones de un plan de
  // mantenimiento, que antes solo llevaban al listado y obligaban a buscarlo.
  // El plan se pide por id (no se busca en la página cargada, que puede no
  // contenerlo) y se abre su detalle; luego se limpia el parámetro para que
  // recargar la página no lo reabra.
  const [searchParams, setSearchParams] = useSearchParams();
  const planUrlAbiertoRef = useRef(null);
  useEffect(() => {
    const idPlan = searchParams.get('plan');
    if (!idPlan || planUrlAbiertoRef.current === idPlan) return;
    planUrlAbiertoRef.current = idPlan;
    mantenimientosService.list({ id: idPlan })
      .then(lista => {
        const plan = (Array.isArray(lista) ? lista : [])[0];
        if (plan) abrirDetallePlan(plan);
        else toast.error('El plan de la notificación ya no existe');
      })
      .catch(() => toast.error('No se pudo abrir el plan'))
      .finally(() => {
        const next = new URLSearchParams(searchParams);
        next.delete('plan');
        setSearchParams(next, { replace: true });
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams]);

  const abrirDetallePlan = (plan) => {
    setPlanDetalle(plan);
    setInstanciasPlan([]);
    setEditandoGratuitos(false);
    setCargandoInstanciasPlan(true);
    mantenimientosService.instancias({ id_plan: plan.id })
      .then(setInstanciasPlan)
      .catch(() => setInstanciasPlan([]))
      .finally(() => setCargandoInstanciasPlan(false));
    setPeriodos(null);
    setCargandoPeriodos(true);
    mantenimientosService.periodos(plan.id)
      .then(setPeriodos)
      .catch(() => setPeriodos(null))
      .finally(() => setCargandoPeriodos(false));
    setProgramacion(null);
    setCargandoProgramacion(true);
    mantenimientosService.programacion(plan.id)
      .then(setProgramacion)
      .catch(() => setProgramacion(null))
      .finally(() => setCargandoProgramacion(false));
  };

  const recargarPeriodos = () => {
    if (!planDetalle) return;
    setCargandoPeriodos(true);
    mantenimientosService.periodos(planDetalle.id)
      .then(setPeriodos)
      .catch(() => {})
      .finally(() => setCargandoPeriodos(false));
  };

  const recargarProgramacion = () => {
    if (!planDetalle) return;
    setCargandoProgramacion(true);
    mantenimientosService.programacion(planDetalle.id)
      .then(setProgramacion)
      .catch(() => {})
      .finally(() => setCargandoProgramacion(false));
  };

  // Aprueba un MES del plan: crea su cuota por el monto mensual pactado en el
  // cobro único del plan. Aquí NO se factura: la cuota aprobada queda
  // habilitada en Contabilidad → "Cuotas por facturar", que emite el comprobante.
  // No espera a que se realicen los mantenimientos del mes: el importe es fijo
  // (no varía con lo ejecutado). Por eso va siempre `forzar`; el backend deja
  // constancia en la auditoría de cuántos mantenimientos faltaban.
  // Mes gratuito ("Registrar mes"): su cuota nace en 0 y saldada.
  // Se facturan los ascensores marcados en el modal (`ascensoresAprobar`).
  const abrirAprobarMes = (p) => {
    setAscensoresAprobar((p.ascensores_mes || []).map(a => a.id_ascensor));
    setMesAAprobar(p);
  };

  const aprobarPeriodoUI = async (p) => {
    if (aprobandoPeriodo || !planDetalle) return;
    setAprobandoPeriodo(true);
    try {
      await mantenimientosService.aprobarPeriodo(planDetalle.id, {
        numero_mes: p.numero_mes,
        forzar: true,
        ...(!p.es_gratuito && (p.ascensores_mes || []).length > 0 ? { ascensores: ascensoresAprobar } : {})
      });
      toast.success(p.es_gratuito ? `${p.etiqueta} registrado` : `${p.etiqueta} aprobado; habilitado en Contabilidad para facturar`);
      setMesAAprobar(null);
      recargarPeriodos();
    } catch (err) {
      toast.error(err.response?.data?.error || 'Error al aprobar el mes');
    } finally {
      setAprobandoPeriodo(false);
    }
  };

  // Deshace la aprobación: la cuota se da de baja, sale de Contabilidad →
  // "Por facturar" y el mes queda listo para aprobarse de nuevo. El backend
  // lo rechaza si el mes ya tiene factura vigente o abonos.
  const revertirPeriodoUI = async () => {
    if (revirtiendoPeriodo || !planDetalle || !mesARevertir) return;
    setRevirtiendoPeriodo(true);
    try {
      await mantenimientosService.revertirPeriodo(planDetalle.id, {
        numero_mes: mesARevertir.numero_mes,
        motivo: mesARevertir.motivo?.trim() || null
      });
      toast.success(`Aprobación de ${mesARevertir.etiqueta} revertida`);
      setMesARevertir(null);
      recargarPeriodos();
    } catch (err) {
      toast.error(err.response?.data?.error || 'Error al revertir la aprobación del mes');
    } finally {
      setRevirtiendoPeriodo(false);
    }
  };

  // Repara el cronograma de un plan que se quedó sin programación (planes
  // creados antes del modelo mensual). Engancha los servicios ya existentes, así
  // que el avance por mes y las visitas pendientes aparecen de inmediato.
  const reconstruirProgramacionUI = async () => {
    if (!planDetalle || reconstruyendo) return;
    setReconstruyendo(true);
    try {
      const r = await mantenimientosService.reconstruirProgramacion(planDetalle.id);
      toast.success(
        r.creadas > 0
          ? `Programación generada: ${r.creadas} fecha(s)${r.enganchadas ? ` · ${r.enganchadas} con mantenimiento ya realizado` : ''}`
          : 'La programación ya estaba completa'
      );
      recargarProgramacion();
      recargarPeriodos();
      recargarInstanciasPlan();
      recargarInstancias();
      cargar();
    } catch (err) {
      toast.error(err.response?.data?.error || 'Error al generar la programación');
    } finally {
      setReconstruyendo(false);
    }
  };

  // Omite (o reactiva) fechas del cronograma. Omitir no cambia el monto mensual.
  const cambiarActivoVisitas = async (ids, activo, motivo) => {
    if (!planDetalle || guardandoProgramacion || ids.length === 0) return;
    setGuardandoProgramacion(true);
    try {
      const r = await mantenimientosService.cambiarActivoProgramacion(planDetalle.id, { ids, activo, motivo });
      toast.success(
        activo === 1
          ? `${r.actualizadas} fecha(s) reactivada(s)`
          : `${r.actualizadas} fecha(s) omitida(s)${r.servicios_dados_de_baja ? ` · ${r.servicios_dados_de_baja} mantenimiento(s) pendiente(s) dado(s) de baja` : ''}`
      );
      setOmitiendo(null);
      setVisitasSel({});
      recargarProgramacion();
      recargarPeriodos();
      recargarInstanciasPlan();
      recargarInstancias();
    } catch (err) {
      toast.error(err.response?.data?.error || 'Error al actualizar la programación');
    } finally {
      setGuardandoProgramacion(false);
    }
  };

  const cerrarDetallePlan = () => {
    setPlanDetalle(null);
    setInstanciasPlan([]);
    setEditandoGratuitos(false);
    setEditandoMonto(false);
    setPeriodos(null);
    setProgramacion(null);
    setOmitiendo(null);
    setVisitasSel({});
    setMesExpandido(null);
  };

  const recargarInstanciasPlan = () => {
    if (!planDetalle) return;
    setCargandoInstanciasPlan(true);
    mantenimientosService.instancias({ id_plan: planDetalle.id })
      .then(setInstanciasPlan)
      .catch(() => {})
      .finally(() => setCargandoInstanciasPlan(false));
  };

  // --- Crear el servicio de una visita del cronograma ----------------------
  // Desde el detalle del plan o desde la lista de mantenimientos, sin pasar por
  // el calendario. El servicio nace con el técnico del plan; luego se puede
  // cambiar a mano desde el propio servicio.

  const abrirCrearServicio = (visita) => setCreandoServicio({
    visita,
    tramos: [tramoDeUnDia(toYMDLima(visita.fecha_programada))],
    // Vacía = la hora del plan (el backend la toma de ahí).
    hora: planDetalle?.id === visita.id_plan ? (planDetalle.hora_programada || '') : ''
  });

  const confirmarCrearServicio = async (e) => {
    e.preventDefault();
    if (!creandoServicio || guardandoServicioVisita) return;
    const { visita, tramos, hora } = creandoServicio;
    const errorProgramacion = errorDeTramos(tramos);
    if (errorProgramacion) return toast.error(errorProgramacion);
    setGuardandoServicioVisita(true);
    try {
      const r = await mantenimientosService.crearServicioDeVisita(visita.id_plan, visita.id_programacion, {
        dias: payloadDias(tramos),
        fecha_programada: fechasDesdeTramos(tramos)[0],
        ...(hora ? { hora_programada: hora } : {})
      });
      toast.success(r?.servicio?.codigo ? `Servicio ${r.servicio.codigo} creado` : 'Servicio creado');
      setCreandoServicio(null);
      recargarInstancias();
      if (planDetalle?.id === visita.id_plan) {
        recargarInstanciasPlan();
        recargarPeriodos();
        recargarProgramacion();
      }
    } catch (err) {
      toast.error(err.response?.data?.error || 'No se pudo crear el servicio');
    } finally {
      setGuardandoServicioVisita(false);
    }
  };

  // Técnico de una fila de mantenimiento: el del servicio o, si aún no se creó,
  // el del plan (que recibirá al crearse).
  const tecnicoDeInstancia = (it) => {
    if (it.id_servicio) return it.tecnicos || <span className="text-slate-400">Sin asignar</span>;
    if (it.tecnico_plan) return <span className="text-slate-500" title="Técnico del plan: se asigna al crear el servicio">{it.tecnico_plan} <span className="text-slate-400">(del plan)</span></span>;
    return <span className="text-slate-400">—</span>;
  };

  // Ascensor(es) de una fila del plan: código y ubicación, como en la cabecera
  // del detalle. Una visita es de un ascensor; un servicio puede cubrir varios.
  const ascensoresDeInstancia = (it) => {
    if (!it.ascensores?.length) return <span className="text-slate-400">—</span>;
    return it.ascensores.map(a => (
      <div key={a.id} className="whitespace-nowrap">
        <span className="font-mono">{a.codigo}</span>
        {a.ubicacion && <span className="text-slate-500"> · {a.ubicacion}</span>}
      </div>
    ));
  };

  // «Fecha servicio» de una fila del plan: la fecha en que se REALIZÓ (inicio
  // real, el primer paso a «En curso»), la misma regla que Contabilidad
  // (backend utils/fechaServicioContable.js). Mientras no arranca, la fecha
  // programada. La programada de un servicio ya hecho queda en el title.
  const fechaServicioDeInstancia = (it) => {
    if (it.fecha_inicio_real) {
      return {
        texto: formatFecha(it.fecha_inicio_real),
        title: it.fecha_programada ? `Programada para el ${formatFecha(it.fecha_programada)}` : undefined
      };
    }
    return {
      texto: formatFecha(it.fecha_programada),
      title: it.fecha_programada ? 'Fecha programada: el servicio aún no se inicia' : undefined
    };
  };

  // Tablas del detalle del plan: todas sus filas ya están cargadas, se ordenan
  // en el navegador. Los hooks van aquí (y no dentro del modal) porque el
  // detalle se pinta en una función que no puede llamar hooks.
  const { filas: instanciasPlanOrdenadas, orden: ordenInstPlan } = useOrdenLocal(instanciasPlan, {
    servicio: 'codigo_servicio',
    // Misma regla que fechaServicioDeInstancia: inicio real o, si no, la programada.
    fecha_servicio: it => toYMDLima(it.fecha_inicio_real || it.fecha_programada),
    ascensor: it => it.ascensores?.[0]?.codigo,
    tecnico: it => (it.id_servicio ? it.tecnicos : it.tecnico_plan),
    inicio: 'fecha_inicio_real',
    termino: 'fecha_fin_real',
    dias: 'dias_ejecucion',
    estado: it => RANGO_ESTADO_EJECUCION[it.estado_ejecucion]
  });
  const { filas: mesesPlan, orden: ordenMeses } = useOrdenLocal(periodos?.meses, {
    mes: 'numero_mes',
    periodo: 'desde',
    realizados: 'realizadas',
    // Gratuito = 0; el mes sin mantenimiento («No se cobra») no tiene importe.
    monto: p => (p.con_mantenimiento === false ? null : p.es_gratuito ? 0 : (p.cuota ? p.cuota.monto : p.monto)),
    estado: p => (p.con_mantenimiento === false ? null : RANGO_ESTADO_PERIODO[p.estado_periodo])
  });
  const { filas: cobrosServicioPlan, orden: ordenCobrosServicio } = useOrdenLocal(periodos?.cobros_por_servicio, {
    servicio: 'codigo',
    fecha: 'fecha_programada',
    monto: c => (c.gratuito ? 0 : c.cobro?.monto_total),
    saldo: c => c.cobro?.saldo_pendiente,
    cobro: c => (c.cobro ? c.cobro.estado_cobro : 'Sin cobro'),
    factura: c => (c.facturas.length > 0
      ? c.facturas.map(f => f.numero_factura).join(', ')
      : c.cobro && c.cobro.monto_total > 0 ? 'Por facturar' : null)
  });

  // --- Monto mensual: el único precio del plan -----------------------------

  const iniciarEdicionMonto = () => {
    setMontoMensualForm(planDetalle?.monto_mensual != null ? String(Number(planDetalle.monto_mensual)) : '');
    setEditandoMonto(true);
  };

  const guardarMontoMensual = async () => {
    if (!planDetalle || guardandoMonto) return;
    const monto = Number(montoMensualForm);
    if (!Number.isFinite(monto) || monto < 0) return toast.error('El monto mensual debe ser un número mayor o igual a 0');
    setGuardandoMonto(true);
    try {
      const r = await mantenimientosService.actualizarMontoMensual(planDetalle.id, { monto_mensual: monto });
      setPlanDetalle(p => (p ? { ...p, monto_mensual: r.monto_mensual, moneda: r.moneda } : p));
      setEditandoMonto(false);
      toast.success(
        r.cuotas_ajustadas > 0
          ? `Monto mensual actualizado (${r.cuotas_ajustadas} mes(es) pendiente(s) al nuevo importe)`
          : 'Monto mensual actualizado'
      );
      if (r.cuotas_bloqueadas > 0) {
        toast.info(`${r.cuotas_bloqueadas} mes(es) ya facturado(s) conservan su importe`);
      }
      recargarPeriodos();
      cargar();
    } catch (err) {
      toast.error(err.response?.data?.error || 'Error al actualizar el monto mensual');
    } finally {
      setGuardandoMonto(false);
    }
  };
  const iniciarEdicionGratuitos = () => {
    setNuevoCupoGratuitos(String(planDetalle?.cantidad_mantenimientos_gratuitos ?? 0));
    setEditandoGratuitos(true);
  };

  const guardarCupoGratuitos = async () => {
    if (!planDetalle || guardandoGratuitos) return;
    const valor = Number(nuevoCupoGratuitos);
    const ejecutados = Number(planDetalle.mantenimientos_gratuitos_ejecutados || 0);
    const cantTotal = Number(planDetalle.duracion_meses || 1);
    if (!Number.isInteger(valor) || valor < 0) {
      return toast.error('Debe ser un entero mayor o igual a 0');
    }
    if (valor < ejecutados) {
      return toast.error(`No puede ser menor que los ${ejecutados} mantenimientos gratuitos ya ejecutados`);
    }
    if (planDetalle.tipo_plan === 'continuo' && valor > cantTotal) {
      return toast.error(`No puede ser mayor que la cantidad total (${cantTotal})`);
    }
    if (planDetalle.tipo_plan === 'eventual' && valor > 1) {
      return toast.error('Un plan eventual admite máximo 1 mantenimiento gratuito');
    }
    setGuardandoGratuitos(true);
    try {
      const actualizado = await mantenimientosService.update(planDetalle.id, {
        cantidad_mantenimientos_gratuitos: valor
      });
      toast.success('Cupo gratuito actualizado');
      setPlanDetalle(p => p ? { ...p, ...actualizado, tipo_servicio: p.tipo_servicio, cliente: p.cliente, ascensor: p.ascensor } : p);
      setEditandoGratuitos(false);
      cargar();
    } catch (err) {
      toast.error(err.response?.data?.error || 'Error al actualizar');
    } finally {
      setGuardandoGratuitos(false);
    }
  };

  const subtitle = tabActiva === 'planes'
    ? `${total} plan(es)`
    : `${totalInstancias} mantenimiento(s)`;

  const ascensoresExportFiltrados = exportForm.ids_cliente.length > 0
    ? ascensores.filter(a => exportForm.ids_cliente.includes(String(a.edificio?.cliente?.id)))
    : ascensores;

  const abrirExportar = () => {
    setExportForm({
      // Prefill con el filtro de la pestaña activa
      ids_cliente: filtroInst.id_cliente ? [String(filtroInst.id_cliente)] : [],
      ids_ascensor: filtroInst.id_ascensor ? [String(filtroInst.id_ascensor)] : [],
      estado_ejecucion: filtroInst.estado_ejecucion || '',
      desde: '', hasta: '',
      formato: 'excel'
    });
    setOpenExportar(true);
  };

  const cerrarExportar = () => {
    if (exportando) return;
    setOpenExportar(false);
  };

  const toggleExportCliente = (id) => {
    const idStr = String(id);
    setExportForm(f => {
      const ids_cliente = f.ids_cliente.includes(idStr)
        ? f.ids_cliente.filter(x => x !== idStr)
        : [...f.ids_cliente, idStr];
      // Si saca un cliente, quitar ascensores que ya no aplican
      const ascValidos = ids_cliente.length === 0
        ? f.ids_ascensor
        : f.ids_ascensor.filter(a => ascensores.find(x => String(x.id) === a && ids_cliente.includes(String(x.id_cliente))));
      return { ...f, ids_cliente, ids_ascensor: ascValidos };
    });
  };

  const toggleExportAscensor = (id) => {
    const idStr = String(id);
    setExportForm(f => ({
      ...f,
      ids_ascensor: f.ids_ascensor.includes(idStr)
        ? f.ids_ascensor.filter(x => x !== idStr)
        : [...f.ids_ascensor, idStr]
    }));
  };

  const ejecutarExport = async (e) => {
    if (e?.preventDefault) e.preventDefault();
    if (exportando) return;
    setExportando(true);
    try {
      const params = {};
      if (exportForm.ids_cliente.length > 0) params.ids_cliente = exportForm.ids_cliente.join(',');
      if (exportForm.ids_ascensor.length > 0) params.ids_ascensor = exportForm.ids_ascensor.join(',');
      if (exportForm.estado_ejecucion) params.estado_ejecucion = exportForm.estado_ejecucion;
      if (exportForm.desde) params.desde = exportForm.desde;
      if (exportForm.hasta) params.hasta = exportForm.hasta;
      const stamp = new Date().toISOString().slice(0, 10);

      if (exportForm.formato === 'pdf') {
        // El PDF se genera en el cliente con la portada corporativa
        const datos = await mantenimientosService.exportarDatos(params);
        const filtrosTxt = [];
        if (exportForm.ids_cliente.length > 0) {
          const nombres = exportForm.ids_cliente.map(id => nombreCliente(clientes.find(c => String(c.id) === id))).filter(Boolean);
          filtrosTxt.push(`Clientes: ${nombres.length <= 3 ? nombres.join(', ') : `${nombres.length} seleccionados`}`);
        } else filtrosTxt.push('Todos los clientes');
        if (exportForm.ids_ascensor.length > 0) {
          const codigos = exportForm.ids_ascensor.map(id => ascensores.find(a => String(a.id) === id)?.codigo).filter(Boolean);
          filtrosTxt.push(`Ascensores: ${codigos.length <= 4 ? codigos.join(', ') : `${codigos.length} seleccionados`}`);
        }
        if (exportForm.estado_ejecucion) filtrosTxt.push(`Estado: ${exportForm.estado_ejecucion}`);
        if (exportForm.desde || exportForm.hasta) filtrosTxt.push(`Periodo: ${exportForm.desde || '—'} → ${exportForm.hasta || '—'}`);

        await generarReportePorClientePDF({
          titulo: 'Programaciones de mantenimiento',
          subtitulo: 'Reporte agrupado por cliente',
          fechaHora: new Date().toLocaleString('es-PE', { dateStyle: 'long', timeStyle: 'short' }),
          filtros: filtrosTxt,
          grupos: datos.grupos || [],
          nombreArchivo: `mantenimientos-${stamp}.pdf`
        });
      } else {
        const resp = await mantenimientosService.exportar(params, exportForm.formato);
        const url = URL.createObjectURL(resp.data);
        const a = document.createElement('a');
        a.href = url;
        a.download = `mantenimientos-${stamp}.xlsx`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        URL.revokeObjectURL(url);
      }
      setOpenExportar(false);
      toast.success('Reporte generado');
    } catch (err) {
      // Si el backend devolvió error JSON pero estamos en modo blob, parsearlo
      let msg = 'Error al exportar';
      if (err.response?.data instanceof Blob) {
        try { msg = JSON.parse(await err.response.data.text()).error || msg; } catch { /* binario corrupto */ }
      } else {
        msg = err.response?.data?.error || msg;
      }
      toast.error(msg);
    } finally {
      setExportando(false);
    }
  };

  return (
    <>
      <PageHeader
        title="Mantenimientos"
        subtitle={subtitle}
        actions={
          <div className="flex flex-wrap gap-2">
            <button
              onClick={() => setTabActiva('mantenimientos')}
              className={tabActiva === 'mantenimientos' ? 'btn-primary' : 'btn-secondary'}
            >Mantenimientos</button>
            <button
              onClick={() => setTabActiva('planes')}
              className={tabActiva === 'planes' ? 'btn-primary' : 'btn-secondary'}
            >Planes</button>
            {puedeExportar && <button onClick={abrirExportar} className="btn-secondary">Exportar</button>}
            {puedeCrear && <button onClick={abrirNuevo} className="btn-primary">+ Nuevo plan</button>}
          </div>
        }
      />

      {tabActiva === 'mantenimientos' ? (
        <>
          <PanelFiltros
            activos={Object.values(filtroInst).filter(Boolean).length}
            onLimpiar={() => setFiltroInst(FILTRO_INST_VACIO)}>
            <div className="p-3 sm:p-4 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2">
              <input className="input col-span-2"
                placeholder="Buscar por cliente, código o tipo de ascensor o código de servicio…"
                value={filtroInst.q}
                onChange={e => setFiltroInst(f => ({ ...f, q: e.target.value }))} />
              <input className="input col-span-2 sm:col-span-1 lg:col-span-2"
                placeholder="Buscar por N.º de orden de trabajo (OT)…"
                title="Número de orden de trabajo del servicio"
                value={filtroInst.numero_ot}
                onChange={e => setFiltroInst(f => ({ ...f, numero_ot: e.target.value }))} />
              <select className="select" value={filtroInst.id_cliente}
                onChange={e => setFiltroInst(f => ({ ...f, id_cliente: e.target.value, id_ascensor: '' }))}>
                <option value="">Todos los clientes</option>
                {clientes.map(c => <option key={c.id} value={c.id}>{nombreCliente(c)}</option>)}
              </select>
              <select className="select" value={filtroInst.id_ascensor}
                onChange={e => setFiltroInst(f => ({ ...f, id_ascensor: e.target.value }))}>
                <option value="">Todos los ascensores</option>
                {ascensoresFiltroInst.map(a => <option key={a.id} value={a.id}>{a.codigo} {a.ubicacion ? `· ${a.ubicacion}` : ''}</option>)}
              </select>
              <select className="select" value={filtroInst.estado_ejecucion}
                onChange={e => setFiltroInst(f => ({ ...f, estado_ejecucion: e.target.value }))}>
                <option value="">Todos los estados</option>
                <option value="Pendiente">Pendiente</option>
                <option value="En curso">En curso</option>
                <option value="Realizado">Realizado</option>
                <option value="Cancelado">Cancelado</option>
              </select>
              <DateRangePicker
                desde={filtroInst.desde}
                hasta={filtroInst.hasta}
                onChange={({ desde, hasta }) => setFiltroInst(f => ({ ...f, desde, hasta }))}
                placeholder="Rango de fechas (programada)"
              />
              <button
                onClick={() => setFiltroInst(FILTRO_INST_VACIO)}
                className="btn-secondary col-span-2 sm:col-span-3 lg:col-span-4"
              >Limpiar filtros</button>
            </div>
          </PanelFiltros>

          <div className="card">
            {cargandoInstancias ? <Loader /> : instancias.length === 0 ? <EmptyState title="Sin mantenimientos" subtitle="Crea un plan o ajusta los filtros." /> : (
              <>
              <div className="hidden md:block overflow-x-auto scroll-thin">
                <table className="table-base">
                  <thead><tr>
                    <ThOrden campo="edificio" orden={ordenInst}>Edificio-Obra / Ascensor</ThOrden>
                    <ThOrden campo="tipo" orden={ordenInst}>Tipo</ThOrden>
                    <ThOrden campo="servicio" orden={ordenInst}>Servicio</ThOrden>
                    <ThOrden campo="tecnico" orden={ordenInst}>Técnico</ThOrden>
                    <ThOrden campo="programada" orden={ordenInst}>Programada</ThOrden>
                    <ThOrden campo="inicio" orden={ordenInst}>Inicio</ThOrden>
                    <ThOrden campo="termino" orden={ordenInst}>Término</ThOrden>
                    <ThOrden campo="dias" orden={ordenInst} className="text-center">Días</ThOrden>
                    <ThOrden campo="estado" orden={ordenInst}>Estado</ThOrden>
                    <th className="table-th text-right">Acciones</th>
                  </tr></thead>
                  <tbody className="divide-y divide-slate-100">
                    {instancias.map(it => (
                      <tr key={`${it.tipo_instancia}-${it.id_servicio || it.id_evento}`} className="table-row-hover">
                        <td className="table-td text-xs">
                          <div>{it.cliente_nombre || '—'}</div>
                          <div className="font-mono text-slate-500">{it.ascensor_codigo || '—'}</div>
                        </td>
                        <td className="table-td text-xs">
                          {it.tipo_servicio || '—'}
                          {it.es_mantenimiento_gratuito && <span className="ml-1 badge-green text-[10px]">Gratis</span>}
                        </td>
                        <td className="table-td text-xs">
                          {it.codigo_servicio ? (
                            <>
                              <Link to={`/servicios/${it.id_servicio}`} className="font-mono text-brand-700 hover:underline">{it.codigo_servicio}</Link>
                              {it.numero_ot && (
                                <div className="text-[10px] text-slate-500 whitespace-nowrap" title="N.º de orden de trabajo">OT {it.numero_ot}</div>
                              )}
                            </>
                          ) : <span className="text-slate-400">no creado</span>}
                        </td>
                        <td className="table-td text-xs">{tecnicoDeInstancia(it)}</td>
                        <td className="table-td text-xs" title={etiquetaProgramacion(it).detalle}>{etiquetaProgramacion(it).texto}</td>
                        <td className="table-td text-xs">{formatFechaHora(it.fecha_inicio_real)}</td>
                        <td className="table-td text-xs">{formatFechaHora(it.fecha_fin_real)}</td>
                        <td className="table-td text-xs text-center font-mono">{formatDiasEjecucion(it.dias_ejecucion)}</td>
                        <td className="table-td"><span className={badgeEstado(it.estado_ejecucion)}>{it.estado_ejecucion}</span></td>
                        <td className="table-td text-right">
                          {it.id_servicio ? (
                            <Link to={`/servicios/${it.id_servicio}`} className="text-brand-700 text-xs hover:underline">Ver detalle</Link>
                          ) : puedeCrear && it.id_programacion ? (
                            <button type="button" onClick={() => abrirCrearServicio(it)} className="text-brand-700 text-xs font-semibold hover:underline whitespace-nowrap">Crear servicio</button>
                          ) : <span className="text-slate-400 text-xs" title="Programado a futuro: aún no se ha creado el servicio">—</span>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* MÓVIL. Cada mantenimiento programado como tarjeta: el técnico
                  ve dónde le toca, cuándo y en qué estado va, sin arrastrar
                  diez columnas de lado a lado. */}
              <ListaMovil>
                {instancias.map(it => (
                  <FilaMovil
                    key={`m-${it.tipo_instancia}-${it.id_servicio || it.id_evento}`}
                    to={it.id_servicio ? `/servicios/${it.id_servicio}` : undefined}
                    codigo={it.codigo_servicio || undefined}
                    titulo={it.cliente_nombre || '—'}
                    subtitulo={[it.ascensor_codigo, it.tipo_servicio].filter(Boolean).join(' · ')}
                    badge={<span className={badgeEstado(it.estado_ejecucion)}>{it.estado_ejecucion}</span>}
                    chips={
                      <>
                        {it.es_mantenimiento_gratuito && <span className="badge-green text-[10px]">Gratis</span>}
                        {!it.codigo_servicio && <span className="badge-gray text-[10px]">Servicio no creado</span>}
                      </>
                    }
                    datos={[
                      ['Programada', etiquetaProgramacion(it).texto],
                      ['Técnico', it.tecnicos || (it.tecnico_plan ? `${it.tecnico_plan} (del plan)` : 'Sin asignar')],
                      ['Inicio', it.fecha_inicio_real ? formatFechaHora(it.fecha_inicio_real) : null],
                      ['Término', it.fecha_fin_real ? formatFechaHora(it.fecha_fin_real) : null],
                      ['Días', formatDiasEjecucion(it.dias_ejecucion)],
                      ['N.º OT', it.numero_ot || null]
                    ]}
                    acciones={it.id_servicio
                      ? <AccionFila to={`/servicios/${it.id_servicio}`}>Ver detalle</AccionFila>
                      : (puedeCrear && it.id_programacion
                        ? <AccionFila onClick={() => abrirCrearServicio(it)}>Crear servicio</AccionFila>
                        : null)}
                  />
                ))}
              </ListaMovil>

              <Pagination page={pageInst} pageSize={pageSizeInst} total={totalInstancias} totalPages={totalPagesInst}
                onPage={setPageInst} onPageSize={setPageSizeInst} />
              </>
            )}
          </div>
        </>
      ) : (
        <>
        <PanelFiltros
          activos={filtroPlanes.q ? 1 : 0}
          onLimpiar={() => setFiltroPlanes({ q: '' })}>
          <div className="p-3 sm:p-4 grid grid-cols-1 sm:grid-cols-3 gap-2">
            <input className="input sm:col-span-2"
              placeholder="Buscar por edificio/obra, cliente, código o tipo de ascensor o código de servicio…"
              value={filtroPlanes.q}
              onChange={e => setFiltroPlanes({ q: e.target.value })} />
            <button
              onClick={() => setFiltroPlanes({ q: '' })}
              className="btn-secondary"
            >Limpiar</button>
          </div>
        </PanelFiltros>
        <div className="card">
          {loading ? <Loader /> : data.length === 0 ? <EmptyState title="Sin planes" /> : (
            <>
            <div className="hidden md:block overflow-x-auto scroll-thin">
              <table className="table-base">
                <thead><tr>
                  <ThOrden campo="edificio" orden={ordenPlanes}>Edificio-Obra / Ascensor</ThOrden>
                  <ThOrden campo="tipo" orden={ordenPlanes}>Tipo</ThOrden>
                  <ThOrden campo="frecuencia" orden={ordenPlanes}>Frecuencia</ThOrden>
                  <ThOrden campo="meses" orden={ordenPlanes} className="text-center">Meses</ThOrden>
                  {puedeVerPrecio && <ThOrden campo="monto_mensual" orden={ordenPlanes} className="text-right">Monto mensual</ThOrden>}
                  <ThOrden campo="inicio" orden={ordenPlanes}>Inicio</ThOrden>
                  <ThOrden campo="gratis" orden={ordenPlanes} className="text-center">Gratis</ThOrden>
                  <ThOrden campo="ejecutados" orden={ordenPlanes} className="text-center">Ejecutados</ThOrden>
                  <ThOrden campo="estado" orden={ordenPlanes}>Estado</ThOrden>
                  <th className="table-th text-right">Acciones</th>
                </tr></thead>
                <tbody className="divide-y divide-slate-100">
                  {data.map(m => {
                    const aplicaGratuitos = !!m.tipo_servicio?.es_preventivo && Number(m.cantidad_mantenimientos_gratuitos || 0) > 0;
                    const totalPlan = m.tipo_plan === 'eventual'
                      ? 1
                      : (m.cantidad_mantenimientos != null ? Number(m.cantidad_mantenimientos) : null);
                    const ejecutadosTotal = Number(m.mantenimientos_ejecutados_total || 0);
                    const resumenAsc = resumenAscensoresPlan(m);
                    const codigosAsc = resumenAsc.ascensores.map(a => a.codigo).filter(Boolean);
                    return (
                      <tr key={m.id} className="table-row-hover">
                        <td className="table-td text-xs"><div>{resumenAsc.edificio}</div><div className="font-mono text-slate-500">{codigosAsc.length ? codigosAsc.join(', ') : '—'}</div></td>
                        <td className="table-td text-xs">{m.tipo_servicio?.nombre}</td>
                        <td className="table-td text-xs">{labelFrecuencia(m)} <span className="text-slate-400">({m.tipo_plan})</span></td>
                        <td className="table-td text-xs text-center font-mono">
                          {m.tipo_plan === 'eventual' ? '—' : (m.duracion_meses ?? '—')}
                        </td>
                        {puedeVerPrecio && (
                          <td className="table-td text-xs text-right font-mono">
                            {formatMonto(m.monto_mensual, m.moneda)}
                            {m.modo_precio === MODO_PRECIO_POR_ASCENSOR && (
                              <div className="text-[10px] text-slate-400 font-sans" title="Cada mes cobra la suma de los ascensores que se atienden en él; este es el importe con todos">
                                por ascensor
                              </div>
                            )}
                          </td>
                        )}
                        <td className="table-td text-xs">{formatFecha(m.fecha_inicio)} {m.hora_programada || ''}</td>
                        <td className="table-td text-xs text-center">{aplicaGratuitos ? m.cantidad_mantenimientos_gratuitos : '—'}</td>
                        <td className="table-td text-xs text-center font-mono">
                          {totalPlan != null ? `${ejecutadosTotal}/${totalPlan}` : '—'}
                        </td>
                        <td className="table-td"><span className={badgeEstado(m.estado_plan)}>{m.estado_plan}</span></td>
                        <td className="table-td text-right whitespace-nowrap">
                          <button type="button" onClick={() => abrirDetallePlan(m)} className="text-brand-700 text-xs hover:underline">Ver detalle</button>
                          {puedeCrear && (
                            <>
                              <span className="text-slate-300 mx-1.5">·</span>
                              <button type="button" onClick={() => abrirEditar(m)} className="text-brand-700 text-xs hover:underline">Editar</button>
                            </>
                          )}
                          {puedeEliminarPlan && (
                            <>
                              <span className="text-slate-300 mx-1.5">·</span>
                              <button type="button" onClick={() => setPlanAEliminar(m)} className="text-rose-600 text-xs hover:underline">Eliminar</button>
                            </>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* MÓVIL: el plan como tarjeta, con su avance de ejecución. */}
            <ListaMovil>
              {data.map(m => {
                const aplicaGratuitos = !!m.tipo_servicio?.es_preventivo && Number(m.cantidad_mantenimientos_gratuitos || 0) > 0;
                const totalPlan = m.tipo_plan === 'eventual'
                  ? 1
                  : (m.cantidad_mantenimientos != null ? Number(m.cantidad_mantenimientos) : null);
                const ejecutadosTotal = Number(m.mantenimientos_ejecutados_total || 0);
                const resumenAsc = resumenAscensoresPlan(m);
                const codigosAsc = resumenAsc.ascensores.map(a => a.codigo).filter(Boolean);
                return (
                  <FilaMovil
                    key={`p-${m.id}`}
                    onClick={() => abrirDetallePlan(m)}
                    titulo={resumenAsc.edificio}
                    subtitulo={[codigosAsc.join(', ') || null, m.tipo_servicio?.nombre].filter(Boolean).join(' · ')}
                    badge={<span className={badgeEstado(m.estado_plan)}>{m.estado_plan}</span>}
                    chips={
                      <>
                        <span className="badge-gray text-[10px]">{labelFrecuencia(m)} · {m.tipo_plan}</span>
                        {aplicaGratuitos && <span className="badge-green text-[10px]">{m.cantidad_mantenimientos_gratuitos} gratis</span>}
                      </>
                    }
                    datos={[
                      ['Inicio', `${formatFecha(m.fecha_inicio)} ${m.hora_programada || ''}`.trim()],
                      ['Meses', m.tipo_plan === 'eventual' ? null : (m.duracion_meses ?? null)],
                      ['Ejecutados', totalPlan != null ? `${ejecutadosTotal}/${totalPlan}` : null],
                      ...(puedeVerPrecio ? [[
                        m.modo_precio === MODO_PRECIO_POR_ASCENSOR ? 'Precio por ascensor (todos)' : 'Monto mensual',
                        formatMonto(m.monto_mensual, m.moneda)
                      ]] : [])
                    ]}
                    acciones={
                      <>
                        <AccionFila onClick={() => abrirDetallePlan(m)}>Ver detalle</AccionFila>
                        {puedeCrear && <AccionFila onClick={() => abrirEditar(m)}>Editar</AccionFila>}
                        {puedeEliminarPlan && <AccionFila tono="rose" onClick={() => setPlanAEliminar(m)}>Eliminar</AccionFila>}
                      </>
                    }
                  />
                );
              })}
            </ListaMovil>
            </>
          )}
          {!loading && data.length > 0 && (
            <Pagination page={page} pageSize={pageSize} total={total} totalPages={totalPages}
              onPage={setPage} onPageSize={setPageSize} />
          )}
        </div>
        </>
      )}

      <Modal open={!!planDetalle} onClose={cerrarDetallePlan} title="Detalle del plan de mantenimiento" size="xl"
        footer={<button type="button" className="btn-secondary" onClick={cerrarDetallePlan}>Cerrar</button>}>
        {planDetalle && (() => {
          const ejecutados = instanciasPlan.filter(i => i.estado_ejecucion === 'Realizado').length;
          const pendientes = instanciasPlan.filter(i => i.estado_ejecucion === 'Pendiente').length;
          const enCurso = instanciasPlan.filter(i => i.estado_ejecucion === 'En curso').length;
          return (
            <div className="space-y-5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-3 text-sm">
                <div>
                  <div className="text-xs uppercase tracking-wide text-slate-500">Cliente</div>
                  <div className="text-slate-800">{nombreCliente(planDetalle.cliente) || '—'}</div>
                </div>
                <div>
                  <div className="text-xs uppercase tracking-wide text-slate-500">Ascensores y frecuencia</div>
                  {(planDetalle.ascensores || []).length === 0 ? (
                    <div className="text-slate-800">—</div>
                  ) : (
                    <ul className="text-slate-800 space-y-0.5">
                      {planDetalle.ascensores.map(pa => {
                        const codFrec = pa.frecuencia || planDetalle.frecuencia;
                        const etq = frecuencias.find(f => f.codigo === codFrec)?.etiqueta || codFrec || '—';
                        const dias = pa.frecuencia_dias_custom ?? planDetalle.frecuencia_dias_custom;
                        return (
                          <li key={pa.id} className="flex items-center justify-between gap-3">
                            <span className="font-mono">
                              {pa.ascensor?.codigo}
                              {pa.ascensor?.ubicacion && <span className="text-slate-500 font-sans"> · {pa.ascensor.ubicacion}</span>}
                            </span>
                            <span className="text-xs text-slate-600 shrink-0">
                              {etq}{codFrec === 'custom' && dias ? ` (${dias} d)` : ''}
                              {puedeVerPrecio && planDetalle.modo_precio === MODO_PRECIO_POR_ASCENSOR && (
                                <span className="font-mono text-slate-800"> · {formatMonto(pa.monto, planDetalle.moneda)}</span>
                              )}
                            </span>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>
                {puedeVerPrecio && (
                  <div>
                    <div className="text-xs uppercase tracking-wide text-slate-500 flex items-center gap-2">
                      {planDetalle.modo_precio === MODO_PRECIO_POR_ASCENSOR ? 'Cobro por ascensor' : 'Monto mensual'}
                      {/* Con precio por ascensor no hay un monto único que editar:
                          los precios se cambian desde «Editar plan». */}
                      {puedeEditarPlan && !editandoMonto && planDetalle.modo_precio !== MODO_PRECIO_POR_ASCENSOR && (
                        <button type="button" onClick={iniciarEdicionMonto}
                          className="text-[10px] text-brand-700 hover:underline normal-case tracking-normal">
                          Editar
                        </button>
                      )}
                    </div>
                    {editandoMonto ? (
                      <div className="mt-1 space-y-2">
                        <input type="number" min="0" step="0.01"
                          className="input w-36 text-right font-mono !py-1"
                          value={montoMensualForm}
                          disabled={guardandoMonto}
                          onChange={e => setMontoMensualForm(e.target.value)} />
                        <div className="flex items-center gap-2">
                          <button type="button" onClick={guardarMontoMensual} disabled={guardandoMonto}
                            className="btn-primary text-xs !py-1 !px-2">
                            {guardandoMonto ? 'Guardando…' : 'Guardar'}
                          </button>
                          <button type="button" onClick={() => setEditandoMonto(false)} disabled={guardandoMonto}
                            className="btn-secondary text-xs !py-1 !px-2">Cancelar</button>
                        </div>
                        <p className="text-[10px] text-slate-500">
                          Rige para los meses aún no facturados. Los meses ya facturados o con pagos conservan su importe.
                        </p>
                      </div>
                    ) : (
                      <>
                        {planDetalle.modo_precio === MODO_PRECIO_POR_ASCENSOR ? (
                          <div className="text-slate-800 text-sm">
                            Cada mes se cobra la suma de los ascensores que se atienden en él
                            <span className="text-xs text-slate-500"> (todos: <span className="font-mono">{formatMonto(planDetalle.monto_mensual, planDetalle.moneda)}</span>)</span>
                          </div>
                        ) : (
                          <div className="text-slate-800 font-mono text-base">
                            {formatMonto(planDetalle.monto_mensual, planDetalle.moneda)}<span className="text-xs text-slate-500 font-sans"> / mes</span>
                          </div>
                        )}
                        {planDetalle.tipo_plan === 'continuo' && planDetalle.duracion_meses > 0 && (() => {
                          // El backend calcula el total sobre el cronograma real;
                          // mientras carga, se anticipa con las frecuencias.
                          const mesesPorAscensor = (planDetalle.ascensores || []).map(pa => ({
                            precio: Number(pa.monto || 0),
                            meses: mesesConVisita(
                              frecuencias.find(f => f.codigo === (pa.frecuencia || planDetalle.frecuencia)),
                              planDetalle.duracion_meses,
                              pa.frecuencia_dias_custom ?? planDetalle.frecuencia_dias_custom
                            )
                          }));
                          const tp = periodos?.totales || totalesDelPlan(
                            planDetalle,
                            new Set(mesesPorAscensor.flatMap(x => [...x.meses])),
                            planDetalle.modo_precio === MODO_PRECIO_POR_ASCENSOR ? montosPorMesPorAscensor(mesesPorAscensor) : null
                          );
                          return (
                            <div className="text-[11px] text-slate-500">
                              Total del plan: {formatMonto(tp.total, planDetalle.moneda)}
                              {` (${tp.meses_facturables} mes(es) con cobro de ${tp.meses}`}
                              {tp.meses_gratuitos > 0 ? ` · ${tp.meses_gratuitos} gratuito(s))` : ')'}
                            </div>
                          );
                        })()}
                      </>
                    )}
                  </div>
                )}
                <div>
                  <div className="text-xs uppercase tracking-wide text-slate-500">Tipo de servicio</div>
                  <div className="text-slate-800">
                    {planDetalle.tipo_servicio?.nombre || '—'}
                    {planDetalle.tipo_servicio?.es_preventivo && <span className="ml-2 badge-green text-[10px]">Preventivo</span>}
                  </div>
                </div>
                <div>
                  <div className="text-xs uppercase tracking-wide text-slate-500">Estado del plan</div>
                  <div><span className={badgeEstado(planDetalle.estado_plan)}>{planDetalle.estado_plan}</span></div>
                </div>
                <div>
                  <div className="text-xs uppercase tracking-wide text-slate-500">Tipo de plan</div>
                  <div className="text-slate-800 capitalize">{planDetalle.tipo_plan}</div>
                </div>
                <div>
                  <div className="text-xs uppercase tracking-wide text-slate-500">Duración</div>
                  <div className="text-slate-800">
                    {planDetalle.tipo_plan === 'eventual'
                      ? 'Eventual (una vez)'
                      : `${planDetalle.duracion_meses ?? '—'} mes(es)`}
                  </div>
                </div>
                <div>
                  <div className="text-xs uppercase tracking-wide text-slate-500">Fecha inicio</div>
                  <div className="text-slate-800">{formatFecha(planDetalle.fecha_inicio)} {planDetalle.hora_programada || ''}</div>
                </div>
                <div>
                  <div className="text-xs uppercase tracking-wide text-slate-500">Técnico del plan</div>
                  <div className="text-slate-800">
                    {planDetalle.tecnico?.nombre || <span className="text-slate-400">Sin técnico</span>}
                    {planDetalle.tecnico && planDetalle.tecnico.estado !== 1 && <span className="ml-1 text-xs text-amber-700">(dado de baja)</span>}
                  </div>
                  <div className="text-[11px] text-slate-500">Se asigna a todos sus servicios; cada uno se puede cambiar desde el servicio.</div>
                </div>
                <div>
                  <div className="text-xs uppercase tracking-wide text-slate-500">Mantenimientos programados</div>
                  <div className="text-slate-800 font-mono">
                    {programacion ? `${programacion.total_activas} de ${programacion.total_visitas}` : (planDetalle.cantidad_mantenimientos ?? '—')}
                    {programacion && programacion.total_visitas > programacion.total_activas && (
                      <span className="text-xs text-amber-700 font-sans ml-1">
                        ({programacion.total_visitas - programacion.total_activas} omitido(s))
                      </span>
                    )}
                  </div>
                </div>
                {!!planDetalle.tipo_servicio?.es_preventivo && (
                  <div>
                    <div className="text-xs uppercase tracking-wide text-slate-500 flex items-center gap-2">
                      Meses gratuitos
                      {puedeEditarPlan && !editandoGratuitos && (
                        <button type="button" onClick={iniciarEdicionGratuitos}
                          className="text-[10px] text-brand-700 hover:underline normal-case tracking-normal">
                          Editar
                        </button>
                      )}
                    </div>
                    {editandoGratuitos ? (
                      <div className="mt-1 flex items-center gap-2">
                        <input type="number" min="0"
                          max={planDetalle.tipo_plan === 'eventual' ? 1 : (planDetalle.duracion_meses || 1)}
                          step="1"
                          className="input w-24 text-center font-mono"
                          value={nuevoCupoGratuitos}
                          onChange={e => setNuevoCupoGratuitos(e.target.value)}
                          disabled={guardandoGratuitos} />
                        <button type="button" onClick={guardarCupoGratuitos} disabled={guardandoGratuitos}
                          className="btn-primary text-xs !py-1 !px-2">
                          {guardandoGratuitos ? 'Guardando…' : 'Guardar'}
                        </button>
                        <button type="button" onClick={() => setEditandoGratuitos(false)} disabled={guardandoGratuitos}
                          className="btn-secondary text-xs !py-1 !px-2">
                          Cancelar
                        </button>
                      </div>
                    ) : (
                      <div className="text-slate-800 font-mono">
                        {planDetalle.mantenimientos_gratuitos_ejecutados || 0} / {planDetalle.cantidad_mantenimientos_gratuitos || 0}
                      </div>
                    )}
                    {puedeEditarPlan && !editandoGratuitos && (
                      <p className="text-[10px] text-slate-500 mt-1">
                        El cupo cuenta MESES del plan: los primeros N meses no generan cobro.
                      </p>
                    )}
                  </div>
                )}
                {planDetalle.observaciones && (
                  <div className="sm:col-span-2">
                    <div className="text-xs uppercase tracking-wide text-slate-500">Observaciones</div>
                    <div className="text-slate-800 whitespace-pre-wrap">{planDetalle.observaciones}</div>
                  </div>
                )}
              </div>

              {/* CRONOGRAMA. La vista por defecto agrupa por DÍA, no por
                  ascensor: lo que decide la operación es a cuántos ascensores
                  se atiende en una misma salida. Ver components/mantenimientos/
                  CronogramaPlan.jsx. */}
              {/* Los tres bloques del detalle se pliegan: en móvil el modal
                  entero era un scroll de varias pantallas dentro de otra hoja
                  que también scrollea. El cronograma llega abierto —es el
                  contenido principal del plan— y los otros dos, plegados. */}
              <SeccionColapsable
                titulo="Programación"
                variante="plano"
                inicialMovil="abierta"
                acciones={puedeCrear && idsVisitasSel.length > 0 && (
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-[11px] text-carbon-500">
                        {idsVisitasSel.length} fecha(s) seleccionada(s)
                      </span>
                      <button type="button" disabled={guardandoProgramacion}
                        onClick={() => setOmitiendo({ ids: idsVisitasSel, motivo: '' })}
                        className="btn-secondary text-xs !py-1 !px-2">
                        Omitir
                      </button>
                      <button type="button" disabled={guardandoProgramacion}
                        onClick={() => cambiarActivoVisitas(idsVisitasSel, 1)}
                        className="btn-secondary text-xs !py-1 !px-2">
                        Reactivar
                      </button>
                      <button type="button" onClick={() => setVisitasSel({})}
                        className="text-[11px] text-carbon-500 hover:text-carbon-700 hover:underline">
                        Limpiar
                      </button>
                    </div>
                  )}>
                {/* Plan sin cronograma: son los creados antes del modelo mensual,
                    cuya programación nació vacía. Se ven "0 de 0", sus meses van
                    "0/0" y aquí abajo solo aparecen los servicios ya creados, sin
                    las visitas pendientes. Se repara desde este mismo botón. */}
                {!cargandoProgramacion && programacion && programacion.total_visitas === 0 && (
                  <div className="mb-3 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
                    <p className="font-medium">Este plan no tiene programación generada.</p>
                    <p className="mt-1">
                      Por eso no se ven las fechas ni los mantenimientos pendientes, y los meses figuran en 0/0.
                      Al generarla se crean las fechas de cada ascensor según su frecuencia y se enlazan los
                      mantenimientos que ya existen.
                    </p>
                    {puedeEditarPlan && (
                      <button type="button" onClick={reconstruirProgramacionUI} disabled={reconstruyendo}
                        className="btn-primary text-xs !py-1 !px-2 mt-2">
                        {reconstruyendo ? 'Generando…' : 'Generar programación'}
                      </button>
                    )}
                  </div>
                )}
                {cargandoProgramacion ? <Loader /> : (
                  <CronogramaPlan
                    programacion={programacion}
                    seleccion={visitasSel}
                    puedeEditar={puedeCrear}
                    onToggle={(id) => setVisitasSel(sel => {
                      const n = { ...sel };
                      if (n[id]) delete n[id]; else n[id] = true;
                      return n;
                    })}
                    onToggleVarias={(ids) => setVisitasSel(sel => {
                      const n = { ...sel };
                      const todas = ids.every(id => n[id]);
                      ids.forEach(id => { if (todas) delete n[id]; else n[id] = true; });
                      return n;
                    })}
                  />
                )}
              </SeccionColapsable>


              {puedeVerPrecio && (
                <SeccionColapsable titulo="Facturación mensual" variante="plano">
                    <div className="text-right mb-3">
                      {!periodos?.factura_por_servicio && (
                        <>
                          <span className="text-[11px] text-slate-500 block">Un solo cobro y una sola factura por mes, con el detalle de todos los mantenimientos de ese mes.</span>
                          <span className="text-[11px] text-slate-500 block">Al aprobar un mes, queda habilitado en Contabilidad → «Cuotas por facturar».</span>
                        </>
                      )}
                      {periodos?.id_cobro && (
                        <Link to={`/cobros/${periodos.id_cobro}`} className="text-[11px] text-brand-700 hover:underline">
                          Ver cobro del plan (abonos y facturas) →
                        </Link>
                      )}
                    </div>
                  {cargandoPeriodos ? <Loader /> : !periodos || (periodos.meses || []).length === 0 ? (
                    <p className="text-xs text-slate-500">Sin meses aún.</p>
                  ) : !periodos.id_cobro ? (
                    // Plan legacy (anterior a la facturación mensual): no tiene cobro
                    // único; cada mantenimiento tiene su propio cobro y se factura por
                    // servicio en Contabilidad (utils/cobroServicioPlanLegacy del backend).
                    <div className="space-y-2">
                      <p className="text-xs text-slate-600">
                        Plan anterior a la facturación mensual: cada mantenimiento tiene su propio cobro
                        y se factura por servicio en Contabilidad.
                      </p>
                      {(periodos.cobros_por_servicio || []).length === 0 ? (
                        <p className="text-xs text-slate-500">Aún no hay mantenimientos realizados.</p>
                      ) : (
                        <div className="overflow-x-auto scroll-thin">
                          <table className="table-base">
                            <thead><tr>
                              <ThOrden campo="servicio" orden={ordenCobrosServicio}>Servicio</ThOrden>
                              <ThOrden campo="fecha" orden={ordenCobrosServicio}>Fecha</ThOrden>
                              <ThOrden campo="monto" orden={ordenCobrosServicio} className="text-right">Monto</ThOrden>
                              <ThOrden campo="saldo" orden={ordenCobrosServicio} className="text-right">Saldo</ThOrden>
                              <ThOrden campo="cobro" orden={ordenCobrosServicio}>Cobro</ThOrden>
                              <ThOrden campo="factura" orden={ordenCobrosServicio}>Factura</ThOrden>
                              <th className="table-th text-right">Acciones</th>
                            </tr></thead>
                            <tbody className="divide-y divide-slate-100">
                              {cobrosServicioPlan.map(c => (
                                <tr key={c.id_servicio} className="table-row-hover">
                                  <td className="table-td font-mono text-xs">{c.codigo}</td>
                                  <td className="table-td text-xs">{formatFecha(c.fecha_programada)}</td>
                                  <td className="table-td text-right font-mono">
                                    {c.gratuito
                                      ? <span className="badge-green font-sans">Gratuito</span>
                                      : c.cobro ? formatMonto(c.cobro.monto_total, c.cobro.moneda) : '—'}
                                  </td>
                                  <td className="table-td text-right font-mono">
                                    {c.cobro ? formatMonto(c.cobro.saldo_pendiente, c.cobro.moneda) : '—'}
                                  </td>
                                  <td className="table-td">
                                    {c.cobro
                                      ? <span className={badgeEstado(c.cobro.estado_cobro)}>{c.cobro.estado_cobro}</span>
                                      : <span className="badge-gray">Sin cobro</span>}
                                  </td>
                                  <td className="table-td text-xs">
                                    {c.facturas.length > 0
                                      ? c.facturas.map(f => f.numero_factura).join(', ')
                                      : c.cobro && c.cobro.monto_total > 0
                                        ? <span className="text-amber-700">Por facturar</span>
                                        : '—'}
                                  </td>
                                  <td className="table-td text-right whitespace-nowrap">
                                    {c.cobro && (
                                      <Link to={`/cobros/${c.cobro.id}`} className="text-[11px] text-brand-700 hover:underline">
                                        Ver cobro →
                                      </Link>
                                    )}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="overflow-x-auto scroll-thin">
                      <table className="table-base">
                        <thead><tr>
                          <ThOrden campo="mes" orden={ordenMeses}>Mes</ThOrden>
                          <ThOrden campo="periodo" orden={ordenMeses}>Periodo</ThOrden>
                          <ThOrden campo="realizados" orden={ordenMeses} className="text-center">Realizados</ThOrden>
                          <ThOrden campo="monto" orden={ordenMeses} className="text-right">Monto</ThOrden>
                          <ThOrden campo="estado" orden={ordenMeses}>Estado</ThOrden>
                          <th className="table-th text-right">Acciones</th>
                        </tr></thead>
                        <tbody className="divide-y divide-slate-100">
                          {mesesPlan.map(p => (
                            <Fragment key={p.numero_mes}>
                              <tr className="table-row-hover">
                                <td className="table-td">
                                  <button type="button" onClick={() => setMesExpandido(m => (m === p.numero_mes ? null : p.numero_mes))}
                                    className="text-brand-700 hover:underline text-xs">
                                    {mesExpandido === p.numero_mes ? '▾' : '▸'} {p.etiqueta}
                                  </button>
                                </td>
                                <td className="table-td text-xs text-slate-500">{formatFecha(p.desde)} → {formatFecha(p.hasta)}</td>
                                <td className="table-td text-center font-mono">
                                  {p.realizadas}/{p.total_visitas}
                                  {p.omitidas > 0 && <span className="text-[10px] text-amber-700 ml-1">+{p.omitidas} om.</span>}
                                </td>
                                <td className="table-td text-right font-mono">
                                  {p.con_mantenimiento === false
                                    ? <span className="text-xs text-slate-400 font-sans">No se cobra</span>
                                    : p.es_gratuito ? <span className="badge-green">Gratuito</span> : (
                                      <>
                                        {/* Aprobado: el importe de su cuota (puede ser menor si
                                            se excluyeron ascensores al aprobarlo). */}
                                        {formatMonto(p.cuota ? p.cuota.monto : p.monto, p.moneda)}
                                        {(p.cuota?.ascensores_excluidos || []).length > 0 && (
                                          <div className="text-[10px] text-amber-700 font-sans">
                                            {p.cuota.ascensores_excluidos.length} ascensor(es) excluido(s)
                                          </div>
                                        )}
                                      </>
                                    )}
                                </td>
                                <td className="table-td">
                                  {p.con_mantenimiento === false
                                    ? <span className="badge-gray">Sin mantenimiento</span>
                                    : <span className={badgeEstado(p.estado_periodo)}>{p.estado_periodo}</span>}
                                </td>
                                <td className="table-td text-right whitespace-nowrap">
                                  {/* Aquí solo se APRUEBA el mes; la factura la emite
                                      Contabilidad → "Cuotas por facturar" contra su cuota.
                                      Un mes gratuito se registra pero no se factura: su cuota
                                      nace en 0 y saldada, y no entra a "Por facturar".
                                      Un mes cobrable se aprueba sin esperar a que se realicen
                                      sus mantenimientos (importe fijo).
                                      Un plan no activo no aprueba meses nuevos (espejo del
                                      guard del backend); lo ya aprobado sigue su curso. */}
                                  {puedeEditarPlan && planDetalle.estado_plan === 'activo' && !p.cuota && p.con_mantenimiento !== false && (
                                    <button type="button" disabled={aprobandoPeriodo}
                                      onClick={() => abrirAprobarMes(p)}
                                      className="btn-primary text-xs !py-1 !px-2">
                                      {p.es_gratuito ? 'Registrar mes' : 'Aprobar mes'}
                                    </button>
                                  )}
                                  {/* Mes aprobado sin comprobante —también si ya se pagó: el
                                      abono pudo registrarse antes que la factura—. */}
                                  {p.cuota && !p.es_gratuito && !p.cuota.facturada && (
                                    <span className="text-[11px] text-amber-700"
                                      title="La factura de este mes se emite en Contabilidad → «Cuotas por facturar»">
                                      Por facturar en Contabilidad
                                    </span>
                                  )}
                                  {p.cuota && <span className="text-[11px] text-slate-400 ml-1">cuota #{p.cuota.numero_cuota}</span>}
                                  {/* Revertir una aprobación hecha por error: solo mientras el
                                      mes no tenga factura ni abonos (espejo del backend). Con
                                      factura, primero se anula en Contabilidad. */}
                                  {puedeEditarPlan && p.cuota && !p.cuota.facturada && !(Number(p.cuota.monto_pagado) > 0) && (
                                    <button type="button" disabled={revirtiendoPeriodo}
                                      onClick={() => setMesARevertir({ ...p, motivo: '' })}
                                      className="btn-secondary text-xs !py-1 !px-2 ml-2">
                                      Revertir
                                    </button>
                                  )}
                                </td>
                              </tr>
                              {mesExpandido === p.numero_mes && (
                                <tr className="bg-slate-50/70">
                                  <td className="table-td" colSpan={6}>
                                    {p.detalle.length === 0 ? (
                                      <p className="text-xs text-slate-500">Sin mantenimientos programados este mes.</p>
                                    ) : (
                                      <div className="text-xs space-y-1">
                                        <div className="text-slate-500 uppercase tracking-wide text-[10px]">
                                          {p.es_gratuito
                                            ? `Mes gratuito · ${p.total_visitas} mantenimiento(s) · no genera cobro`
                                            : `Detalle del cobro · ${p.total_visitas} mantenimiento(s) · ${
                                                planDetalle.modo_precio === MODO_PRECIO_POR_ASCENSOR
                                                  ? 'importe (suma de los ascensores)'
                                                  : (p.cuota?.ascensores_excluidos || []).length > 0 ? 'importe' : 'importe fijo'
                                              } ${formatMonto(p.cuota ? p.cuota.monto : p.monto, p.moneda)}`}
                                        </div>
                                        <ul className="space-y-0.5">
                                          {p.detalle.map(d => {
                                            const excluido = (p.cuota?.ascensores_excluidos || []).includes(d.id_ascensor);
                                            const precioAsc = (p.ascensores_mes || []).find(a => a.id_ascensor === d.id_ascensor)?.precio;
                                            return (
                                            <li key={d.id_ascensor} className="flex items-start justify-between gap-3">
                                              <span className="font-mono text-slate-800">
                                                {d.codigo} <span className="text-slate-500 font-sans">× {d.visitas}</span>
                                                {d.edificio && <span className="text-slate-400 font-sans"> · {d.edificio}</span>}
                                                {!p.es_gratuito && precioAsc != null && (
                                                  <span className={`font-sans ml-1 ${excluido ? 'line-through text-slate-400' : 'text-slate-600'}`}>
                                                    {formatMonto(precioAsc, p.moneda)}
                                                  </span>
                                                )}
                                                {excluido && <span className="badge-amber text-[10px] ml-1 font-sans">Excluido del cobro</span>}
                                              </span>
                                              <span className="text-slate-600 text-right">
                                                {d.fechas.map(x => (
                                                  <span key={x.id_programacion} className={x.realizada ? 'text-emerald-700' : ''}>
                                                    {formatFecha(x.fecha)}{x.codigo_servicio ? ` (${x.codigo_servicio})` : ''}{' '}
                                                  </span>
                                                ))}
                                              </span>
                                            </li>
                                            );
                                          })}
                                        </ul>
                                      </div>
                                    )}
                                  </td>
                                </tr>
                              )}
                            </Fragment>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </SeccionColapsable>
              )}

              <SeccionColapsable
                titulo="Mantenimientos del plan"
                variante="plano"
                resumen={!cargandoInstanciasPlan && instanciasPlan.length > 0 && (
                  <>
                    <span className="badge-green">Realizados: {ejecutados}</span>
                    {enCurso > 0 && <span className="badge-amber">En curso: {enCurso}</span>}
                    <span className="badge-gray">Pendientes: {pendientes}</span>
                  </>
                )}>
                {cargandoInstanciasPlan ? <Loader /> : instanciasPlan.length === 0 ? (
                  <p className="text-xs text-slate-500">Sin mantenimientos registrados.</p>
                ) : (
                  <>
                  {/* Móvil: dentro de un modal, siete columnas ni siquiera son
                      arrastrables con comodidad; cada mantenimiento del plan se
                      presenta como una tarjeta con los mismos datos. */}
                  <ul className="md:hidden space-y-2">
                    {instanciasPlanOrdenadas.map(it => (
                      <li key={`mp-${it.tipo_instancia}-${it.id_servicio || it.id_evento}`}
                          className="rounded-lg ring-1 ring-slate-200 p-3">
                        <div className="flex items-start justify-between gap-2 flex-wrap">
                          <div className="min-w-0">
                            {it.codigo_servicio
                              ? <Link to={`/servicios/${it.id_servicio}`} className="font-mono text-xs text-brand-700 hover:underline">{it.codigo_servicio}</Link>
                              : <span className="text-xs text-slate-400">Servicio no creado</span>}
                            {it.es_mantenimiento_gratuito && <span className="ml-1 badge-green text-[10px]">Gratis</span>}
                          </div>
                          <span className={badgeEstado(it.estado_ejecucion)}>{it.estado_ejecucion}</span>
                        </div>
                        <dl className="mt-2 space-y-1">
                          <div className="dato-movil"><dt>Fecha servicio</dt><dd>{fechaServicioDeInstancia(it).texto}</dd></div>
                          <div className="dato-movil"><dt>Ascensor</dt><dd>{ascensoresDeInstancia(it)}</dd></div>
                          <div className="dato-movil"><dt>Técnico</dt><dd>{tecnicoDeInstancia(it)}</dd></div>
                          {it.fecha_inicio_real && <div className="dato-movil"><dt>Inicio</dt><dd>{formatFechaHora(it.fecha_inicio_real)}</dd></div>}
                          {it.fecha_fin_real && <div className="dato-movil"><dt>Término</dt><dd>{formatFechaHora(it.fecha_fin_real)}</dd></div>}
                          {formatDiasEjecucion(it.dias_ejecucion) !== '—' && (
                            <div className="dato-movil"><dt>Días</dt><dd className="font-mono">{formatDiasEjecucion(it.dias_ejecucion)}</dd></div>
                          )}
                        </dl>
                        {it.id_servicio ? (
                          <Link to={`/servicios/${it.id_servicio}`}
                                className="inline-flex items-center min-h-[36px] mt-1 text-xs font-semibold text-brand-700">
                            Ver detalle
                          </Link>
                        ) : puedeCrear && it.id_programacion && (
                          <button type="button" onClick={() => abrirCrearServicio(it)}
                                  className="inline-flex items-center min-h-[36px] mt-1 text-xs font-semibold text-brand-700">
                            Crear servicio
                          </button>
                        )}
                      </li>
                    ))}
                  </ul>
                  <div className="hidden md:block overflow-x-auto scroll-thin">
                    <table className="table-base">
                      <thead><tr>
                        <ThOrden campo="servicio" orden={ordenInstPlan}>Servicio</ThOrden>
                        <ThOrden campo="fecha_servicio" orden={ordenInstPlan} title="Fecha en que se realizó el servicio (inicio real); si aún no se inicia, la programada">Fecha servicio</ThOrden>
                        <ThOrden campo="ascensor" orden={ordenInstPlan}>Ascensor</ThOrden>
                        <ThOrden campo="tecnico" orden={ordenInstPlan}>Técnico</ThOrden>
                        <ThOrden campo="inicio" orden={ordenInstPlan}>Inicio</ThOrden>
                        <ThOrden campo="termino" orden={ordenInstPlan}>Término</ThOrden>
                        <ThOrden campo="dias" orden={ordenInstPlan} className="text-center">Días</ThOrden>
                        <ThOrden campo="estado" orden={ordenInstPlan}>Estado</ThOrden>
                        <th className="table-th text-right">Acciones</th>
                      </tr></thead>
                      <tbody className="divide-y divide-slate-100">
                        {instanciasPlanOrdenadas.map(it => (
                          <tr key={`${it.tipo_instancia}-${it.id_servicio || it.id_evento}`} className="table-row-hover">
                            <td className="table-td text-xs">
                              {it.codigo_servicio ? (
                                <Link to={`/servicios/${it.id_servicio}`} className="font-mono text-brand-700 hover:underline">{it.codigo_servicio}</Link>
                              ) : <span className="text-slate-400">no creado</span>}
                              {it.es_mantenimiento_gratuito && <span className="ml-1 badge-green text-[10px]">Gratis</span>}
                            </td>
                            <td className="table-td text-xs" title={fechaServicioDeInstancia(it).title}>{fechaServicioDeInstancia(it).texto}</td>
                            <td className="table-td text-xs">{ascensoresDeInstancia(it)}</td>
                            <td className="table-td text-xs">{tecnicoDeInstancia(it)}</td>
                            <td className="table-td text-xs">{formatFechaHora(it.fecha_inicio_real)}</td>
                            <td className="table-td text-xs">{formatFechaHora(it.fecha_fin_real)}</td>
                            <td className="table-td text-xs text-center font-mono">{formatDiasEjecucion(it.dias_ejecucion)}</td>
                            <td className="table-td"><span className={badgeEstado(it.estado_ejecucion)}>{it.estado_ejecucion}</span></td>
                            <td className="table-td text-right whitespace-nowrap">
                              {it.id_servicio ? (
                                <Link to={`/servicios/${it.id_servicio}`} className="text-brand-700 text-xs hover:underline"
                                      title="Ver el servicio (ahí se cambia su técnico)">Ver</Link>
                              ) : puedeCrear && it.id_programacion ? (
                                <button type="button" onClick={() => abrirCrearServicio(it)}
                                        className="text-brand-700 text-xs font-semibold hover:underline">Crear servicio</button>
                              ) : <span className="text-slate-400 text-xs">—</span>}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  </>
                )}
              </SeccionColapsable>
            </div>
          );
        })()}
      </Modal>

      {/* Crear el servicio de una visita del cronograma sin pasar por el calendario. */}
      <Modal
        open={!!creandoServicio}
        onClose={() => !guardandoServicioVisita && setCreandoServicio(null)}
        title="Crear servicio de mantenimiento"
        size="md"
        footer={<>
          <button type="button" className="btn-secondary" onClick={() => setCreandoServicio(null)} disabled={guardandoServicioVisita}>Cancelar</button>
          <button type="submit" form="form-crear-servicio-visita" className="btn-primary" disabled={guardandoServicioVisita}>
            {guardandoServicioVisita ? 'Creando…' : 'Crear servicio'}
          </button>
        </>}
      >
        {creandoServicio && (
          <form id="form-crear-servicio-visita" onSubmit={confirmarCrearServicio} className="space-y-4">
            <div className="grid grid-cols-2 gap-3 text-sm bg-slate-50 ring-1 ring-slate-100 rounded-lg p-3">
              <div>
                <div className="text-[10px] uppercase tracking-wider text-slate-400">Edificio-Obra</div>
                <div className="text-slate-800 font-medium">{creandoServicio.visita.cliente_nombre || '—'}</div>
              </div>
              <div>
                <div className="text-[10px] uppercase tracking-wider text-slate-400">Ascensor</div>
                <div className="text-slate-800 font-mono">{creandoServicio.visita.ascensor_codigo || '—'}</div>
              </div>
              <div>
                <div className="text-[10px] uppercase tracking-wider text-slate-400">Fecha del cronograma</div>
                <div className="text-slate-800">{formatFecha(creandoServicio.visita.fecha_programada)}</div>
              </div>
              <div>
                <div className="text-[10px] uppercase tracking-wider text-slate-400">Técnico</div>
                <div className="text-slate-800">
                  {creandoServicio.visita.tecnico_plan || <span className="text-amber-700">Sin técnico en el plan</span>}
                </div>
              </div>
            </div>
            <ProgramacionDias
              tramos={creandoServicio.tramos}
              onChange={tramos => setCreandoServicio(c => ({ ...c, tramos }))}
              ayuda="Rango de fechas, días sueltos o ambos. Solo esos días entran en el calendario del técnico." />
            <div>
              <label className="label">Hora</label>
              <input type="time" className="input" value={creandoServicio.hora}
                onChange={e => setCreandoServicio(c => ({ ...c, hora: e.target.value }))} />
              {!creandoServicio.hora && <p className="text-[11px] text-slate-500 mt-1">Vacía: se usa la hora del plan.</p>}
            </div>
            <p className="text-xs text-slate-500">
              {creandoServicio.visita.tecnico_plan
                ? 'El servicio se crea asignado al técnico del plan. Si este mantenimiento lo hará otro, cámbialo desde el servicio.'
                : 'El servicio se crea en «Pendiente»: asígnale el técnico desde el servicio, o define el técnico en el plan.'}
              {' '}Cambiar las fechas aquí mueve solo esta visita; el resto del plan no cambia.
            </p>
          </form>
        )}
      </Modal>

      {/* Omitir fechas del cronograma. El monto mensual NO cambia: es lo pactado. */}
      <Modal open={!!omitiendo} onClose={() => setOmitiendo(null)} title="Omitir fechas del plan" size="md">
        {omitiendo && (
          <div className="space-y-4 text-sm">
            <p className="text-slate-700">
              Se van a omitir <strong>{omitiendo.ids.length} fecha(s)</strong> del cronograma. Dejarán de programarse y no aparecerán
              en el detalle de su mes.
            </p>
            <div className="rounded-lg border border-amber-200 bg-amber-50 text-amber-900 text-xs p-3">
              El <strong>monto mensual no cambia</strong>: el mes se sigue cobrando por el importe pactado aunque se realicen menos mantenimientos.
              Si alguna fecha ya tiene un mantenimiento pendiente creado, se dará de baja; las que ya salieron a campo no se pueden omitir.
            </div>
            <div>
              <label className="label">Motivo (opcional)</label>
              <input className="input" value={omitiendo.motivo} disabled={guardandoProgramacion}
                placeholder="Ej.: acordado con el cliente"
                onChange={e => setOmitiendo(o => ({ ...o, motivo: e.target.value }))} />
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" className="btn-secondary" onClick={() => setOmitiendo(null)} disabled={guardandoProgramacion}>Cancelar</button>
              <button type="button" className="btn-primary" disabled={guardandoProgramacion}
                onClick={() => cambiarActivoVisitas(omitiendo.ids, 0, omitiendo.motivo)}>
                {guardandoProgramacion ? 'Omitiendo…' : 'Omitir fechas'}
              </button>
            </div>
          </div>
        )}
      </Modal>

      {/* Aprobación del MES: crea su cuota en el cobro único del plan. No se
          factura aquí: el mes queda habilitado en Contabilidad → "Cuotas por facturar"
          (no hace falta esperar a que se realicen sus mantenimientos). */}
      {(() => {
        // Importe del mes según los ascensores marcados (mismo cálculo que el
        // backend): en 'mensual', la parte proporcional de los que quedan; en
        // 'por_ascensor', la suma de sus precios.
        const delMes = mesAAprobar?.ascensores_mes || [];
        const porAscensor = periodos?.modo_precio === MODO_PRECIO_POR_ASCENSOR;
        const todosMarcados = delMes.every(a => ascensoresAprobar.includes(a.id_ascensor));
        const montoAprobar = !mesAAprobar ? 0
          : mesAAprobar.es_gratuito || todosMarcados ? Number(mesAAprobar.monto || 0)
          : montoDelMes({
              modo: periodos?.modo_precio,
              montoMensual: periodos?.monto_mensual,
              precios: new Map(delMes.map(a => [a.id_ascensor, Number(a.precio || 0)])),
              idsDelMes: delMes.map(a => a.id_ascensor),
              idsFacturados: ascensoresAprobar
            });
        const sinAscensores = !!mesAAprobar && !mesAAprobar.es_gratuito && delMes.length > 0 && ascensoresAprobar.length === 0;
        const importeAsc = (a) => (porAscensor
          ? Number(a.precio || 0)
          : Number(periodos?.monto_mensual || 0) / (delMes.length || 1));
        return (
      <Modal
        open={!!mesAAprobar}
        onClose={() => !aprobandoPeriodo && setMesAAprobar(null)}
        title={mesAAprobar ? `${mesAAprobar.es_gratuito ? 'Registrar mes' : 'Aprobar mes'} · ${mesAAprobar.etiqueta}` : 'Aprobar mes'}
        size="md"
        footer={
          <>
            <button type="button" className="btn-secondary" onClick={() => setMesAAprobar(null)} disabled={aprobandoPeriodo}>
              Cancelar
            </button>
            <button type="button" className="btn-primary" onClick={() => aprobarPeriodoUI(mesAAprobar)} disabled={aprobandoPeriodo || sinAscensores}>
              {aprobandoPeriodo
                ? (mesAAprobar?.es_gratuito ? 'Registrando…' : 'Aprobando…')
                : (mesAAprobar?.es_gratuito ? 'Registrar mes' : 'Aprobar mes')}
            </button>
          </>
        }
      >
        {mesAAprobar && (
          <div className="space-y-4 text-sm">
            <div className="rounded-md bg-slate-50 ring-1 ring-slate-200 px-3 py-2 text-xs text-slate-600 space-y-0.5">
              <div><span className="text-slate-400">Cliente:</span> <span className="text-slate-800 font-medium">{nombreCliente(planDetalle?.cliente)}</span></div>
              <div>
                <span className="text-slate-400">Mes:</span>{' '}
                {mesAAprobar.etiqueta} · {formatFecha(mesAAprobar.desde)} → {formatFecha(mesAAprobar.hasta)}
              </div>
              <div>
                <span className="text-slate-400">Mantenimientos del mes:</span>{' '}
                {mesAAprobar.realizadas}/{mesAAprobar.total_visitas} realizados
              </div>
            </div>

            {/* Ascensores que se atienden este mes según su frecuencia. Al
                desmarcar uno deja de facturarse y cobrarse, y el importe baja. */}
            {delMes.length > 0 && (
              <div>
                <div className="label">{mesAAprobar.es_gratuito ? 'Ascensores del mes' : 'Ascensores que se facturan y cobran'}</div>
                <ul className="rounded-md ring-1 ring-slate-200 divide-y divide-slate-100">
                  {delMes.map(a => {
                    const marcado = ascensoresAprobar.includes(a.id_ascensor);
                    return (
                      <li key={a.id_ascensor}>
                        <label className={`flex items-center gap-3 px-3 py-2 ${mesAAprobar.es_gratuito ? '' : 'cursor-pointer'} ${marcado || mesAAprobar.es_gratuito ? '' : 'bg-slate-50'}`}>
                          {!mesAAprobar.es_gratuito && (
                            <input type="checkbox" checked={marcado} disabled={aprobandoPeriodo}
                              onChange={e => setAscensoresAprobar(sel => (e.target.checked
                                ? [...sel, a.id_ascensor]
                                : sel.filter(x => x !== a.id_ascensor)))} />
                          )}
                          <span className="flex-1 min-w-0">
                            <span className={`font-mono ${marcado || mesAAprobar.es_gratuito ? 'text-slate-800' : 'text-slate-400 line-through'}`}>{a.codigo}</span>
                            <span className="block text-[11px] text-slate-500 truncate">
                              {[a.edificio, a.ubicacion].filter(Boolean).join(' · ') || '—'}
                              {' · '}{a.visitas} mantenimiento(s)
                              {a.omitidas > 0 && <span className="text-amber-700"> · {a.omitidas} omitido(s)</span>}
                            </span>
                          </span>
                          {!mesAAprobar.es_gratuito && (
                            <span className={`font-mono text-xs shrink-0 ${marcado ? 'text-slate-700' : 'text-slate-400 line-through'}`}>
                              {formatMonto(importeAsc(a), mesAAprobar.moneda)}
                            </span>
                          )}
                        </label>
                      </li>
                    );
                  })}
                </ul>
                {!mesAAprobar.es_gratuito && (
                  <p className="text-[11px] text-slate-500 mt-1">
                    {porAscensor
                      ? 'Al desmarcar un ascensor se descuenta su precio.'
                      : 'Al desmarcar un ascensor se cobra la parte proporcional de los que quedan (monto mensual ÷ ascensores del mes).'}
                  </p>
                )}
                {sinAscensores && (
                  <p className="text-[11px] text-rose-600 mt-1">Marca al menos un ascensor. Si este mes no se cobra, no lo apruebes.</p>
                )}
              </div>
            )}

            <div className="rounded-md bg-slate-50 ring-1 ring-slate-200 px-3 py-2 flex items-baseline justify-between gap-3">
              <span className="text-xs text-slate-500">{mesAAprobar.es_gratuito ? 'Mes gratuito' : 'Monto a facturar y cobrar'}</span>
              <span className="text-right">
                <span className="font-mono text-base text-slate-900">{formatMonto(montoAprobar, mesAAprobar.moneda)}</span>
                {!mesAAprobar.es_gratuito && !todosMarcados && (
                  <span className="block text-[10px] text-slate-500">de {formatMonto(mesAAprobar.monto, mesAAprobar.moneda)} con todos los ascensores</span>
                )}
              </span>
            </div>

            {(() => {
              const pendientes = mesAAprobar.total_visitas - mesAAprobar.realizadas;
              return (
                <p className={`text-xs rounded-md px-3 py-2 ring-1 ${pendientes > 0
                  ? 'bg-amber-50 text-amber-800 ring-amber-200'
                  : 'bg-slate-50 text-slate-600 ring-slate-200'}`}>
                  {pendientes > 0 && `Faltan ${pendientes} mantenimiento(s) de este mes; puede ${mesAAprobar.es_gratuito ? 'registrarse' : 'aprobarse'} igual. `}
                  {mesAAprobar.es_gratuito
                    ? 'Es un mes gratuito: se registra sin factura ni cobro.'
                    : 'Al aprobarlo, su cuota se suma al cobro del plan y el mes queda habilitado en Contabilidad → «Cuotas por facturar» para emitir el comprobante.'}
                </p>
              );
            })()}
          </div>
        )}
      </Modal>
        );
      })()}

      {/* Revertir la aprobación del MES (aprobado por error): la cuota se da de
          baja, su monto sale del cobro del plan y el mes deja de figurar en
          Contabilidad → "Cuotas por facturar". Puede volver a aprobarse después. */}
      <Modal
        open={!!mesARevertir}
        onClose={() => !revirtiendoPeriodo && setMesARevertir(null)}
        title={mesARevertir ? `Revertir aprobación · ${mesARevertir.etiqueta}` : 'Revertir aprobación'}
        size="sm"
        footer={
          <>
            <button type="button" className="btn-secondary" onClick={() => setMesARevertir(null)} disabled={revirtiendoPeriodo}>
              Cancelar
            </button>
            <button type="button" className="btn-danger" onClick={revertirPeriodoUI} disabled={revirtiendoPeriodo}>
              {revirtiendoPeriodo ? 'Revirtiendo…' : 'Revertir aprobación'}
            </button>
          </>
        }
      >
        {mesARevertir && (
          <div className="space-y-4 text-sm">
            <div className="rounded-md bg-slate-50 ring-1 ring-slate-200 px-3 py-2 text-xs text-slate-600 space-y-0.5">
              <div><span className="text-slate-400">Cliente:</span> <span className="text-slate-800 font-medium">{nombreCliente(planDetalle?.cliente)}</span></div>
              <div>
                <span className="text-slate-400">Mes:</span>{' '}
                {mesARevertir.etiqueta} · {formatFecha(mesARevertir.desde)} → {formatFecha(mesARevertir.hasta)}
              </div>
              <div>
                <span className="text-slate-400">Cuota:</span>{' '}
                #{mesARevertir.cuota?.numero_cuota} ·{' '}
                {mesARevertir.es_gratuito
                  ? 'mes gratuito'
                  : <span className="font-mono text-slate-800">{formatMonto(mesARevertir.cuota?.monto, mesARevertir.moneda)}</span>}
              </div>
            </div>
            <p className="text-xs rounded-md px-3 py-2 ring-1 bg-amber-50 text-amber-800 ring-amber-200">
              Se elimina la cuota de este mes y su monto se descuenta del cobro del plan.
              El mes vuelve a quedar sin aprobar y deja de figurar en Contabilidad → «Cuotas por facturar».
              Podrá aprobarlo de nuevo cuando corresponda.
            </p>
            <div>
              <label className="label">Motivo (opcional)</label>
              <textarea className="input" rows={2} value={mesARevertir.motivo}
                placeholder="Ej.: se aprobó el mes equivocado"
                onChange={e => setMesARevertir(m => ({ ...m, motivo: e.target.value }))} />
            </div>
          </div>
        )}
      </Modal>

      <Modal open={open} onClose={cerrarModal} title={editando ? 'Editar plan de mantenimiento' : 'Nuevo plan de mantenimiento'}
        footer={
          <>
            <button type="button" className="btn-secondary" onClick={cerrarModal} disabled={guardando}>Cancelar</button>
            <button type="submit" form={FORM_ID} className="btn-primary" disabled={guardando || (!editando && !seleccionOk)}>
              {guardando
                ? (editando ? 'Guardando…' : 'Creando…')
                : (editando ? 'Guardar cambios' : 'Crear')}
            </button>
          </>
        }>
        <form id={FORM_ID} onSubmit={guardar} className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          {editando && (
            <div className="sm:col-span-2 rounded-lg border border-amber-200 bg-amber-50 text-amber-900 text-xs p-3">
              Los cambios <strong>solo afectan a los mantenimientos futuros no materializados</strong>: los ya ejecutados o en curso conservan sus datos.
              Puede añadir o quitar ascensores (no se puede quitar uno con mantenimientos en curso o realizados) y cambiar el cliente
              mientras el plan no tenga mantenimientos ejecutados ni meses aprobados para cobro.
            </div>
          )}
          <div>
            <label className="label">{labelCampoCliente} *</label>
            <ClienteAutocomplete
              clientes={clientes}
              value={form.id_cliente}
              onChange={(id) => setForm(f => ({ ...f, id_cliente: id, ascensores_seleccion: {} }))}
              required
              placeholder="Escriba para buscar por nombre de edificio / obra…"
            />
          </div>
          <div>
            <label className="label">Tipo de servicio *</label>
            <select className="select" required value={form.id_tipo_servicio} onChange={e => cambiarSubtipoPlan(e.target.value)}><option value="">—</option>{tiposF.map(t => <option key={t.id} value={t.id}>{t.nombre}</option>)}</select>
          </div>
          {/* Forma de cobro: la de siempre (monto mensual del plan) o un precio
              por ascensor. Solo la ve quien ve precios; el resto crea planes
              con monto mensual. */}
          {puedeVerPrecio && (
            <div className="sm:col-span-2">
              <label className="label">Forma de cobro *</label>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {[
                  {
                    valor: MODO_PRECIO_MENSUAL,
                    titulo: 'Monto mensual del plan',
                    ayuda: 'Un importe fijo por cada mes con mantenimiento, sin importar qué ascensores se atiendan ese mes.'
                  },
                  {
                    valor: MODO_PRECIO_POR_ASCENSOR,
                    titulo: 'Precio por ascensor',
                    ayuda: 'Cada ascensor tiene su precio. Cada mes se cobra la suma de los ascensores que se atienden ese mes según su frecuencia.'
                  }
                ].map(op => {
                  const activo = form.modo_precio === op.valor;
                  return (
                    <label key={op.valor}
                      className={`flex items-start gap-2 rounded-lg ring-1 p-3 cursor-pointer ${activo ? 'ring-brand-400 bg-brand-50/60' : 'ring-slate-200 bg-white'}`}>
                      <input type="radio" name="modo_precio" className="mt-0.5" checked={activo}
                        onChange={() => setForm(f => ({ ...f, modo_precio: op.valor }))} />
                      <span>
                        <span className="block text-sm font-medium text-slate-800">{op.titulo}</span>
                        <span className="block text-[11px] text-slate-500">{op.ayuda}</span>
                      </span>
                    </label>
                  );
                })}
              </div>
              {!!editando && form.modo_precio !== form._modo_precio_original && (
                <p className="text-[11px] text-amber-700 mt-1">
                  Cambiar la forma de cobro recalcula los meses aún no facturados ni pagados. Los ya facturados conservan su importe.
                </p>
              )}
            </div>
          )}
          <div className="sm:col-span-2">
            <label className="label">{esPorAscensorForm ? 'Ascensores, su frecuencia y su precio *' : 'Ascensores y su frecuencia *'}</label>
            <p className="text-[11px] text-slate-500 -mt-1 mb-1.5">
              Un plan puede cubrir varios ascensores (incluso de distintos edificios) y <strong>cada uno puede tener su propia frecuencia</strong>.
              {esPorAscensorForm
                ? <> El precio de cada ascensor se cobra en los meses en que se le atiende: el cobro de cada mes es la suma de los ascensores de ese mes.</>
                : <> El cobro es único por mes, por el monto mensual pactado, con el detalle de todos los mantenimientos de ese mes.</>}
            </p>
            <AscensoresFrecuenciaChecklist
              ascensores={ascensoresF}
              seleccion={form.ascensores_seleccion}
              frecuencias={frecuencias}
              duracionMeses={esContinuo ? form.duracion_meses : 1}
              onToggle={toggleAscensorPlan}
              onCambiarFrecuencia={cambiarFrecuenciaAscensor}
              hayCliente={!!form.id_cliente}
              conPrecio={esPorAscensorForm}
              onCambiarPrecio={cambiarPrecioAscensor}
              simboloMoneda={simboloMonedaForm}
            />
            {ascensoresSeleccionados.length > 0 && (
              <div className="mt-2 rounded-lg ring-1 ring-slate-200 bg-slate-50 p-3 text-sm flex flex-wrap items-center gap-3">
                <span className="text-slate-600">
                  {ascensoresSeleccionados.length} ascensor(es) · {totalVisitasPrevistas} mantenimiento(s) en {esContinuo ? `${form.duracion_meses || 0} mes(es)` : '1 vez'}
                </span>
                {esPorAscensorForm && totalesForm.total > 0 && (
                  <span className="ml-auto text-right">
                    <strong className="font-mono text-slate-900 block">
                      Total {formatMonto(totalesForm.total, monedaForm || undefined)}
                    </strong>
                    <span className="text-[11px] text-slate-500">
                      {totalesForm.meses_facturables} mes(es) con cobro
                      {totalesForm.meses_gratuitos > 0 && (
                        <span className="text-emerald-700"> · {totalesForm.meses_gratuitos} gratuito(s)</span>
                      )}
                    </span>
                  </span>
                )}
                {esPorAscensorForm && mesesCobroForm.length > 0 && (
                  <div className="w-full">
                    <div className="text-[11px] text-slate-500 mb-1">Cobro previsto por mes</div>
                    <div className="flex flex-wrap gap-1">
                      {mesesCobroForm.map(([mes, monto]) => (
                        <span key={mes} className="rounded bg-white ring-1 ring-slate-200 px-1.5 py-0.5 text-[11px]">
                          <span className="text-slate-500">Mes {mes}</span>{' '}
                          <span className="font-mono text-slate-800">{formatMonto(monto, monedaForm || undefined)}</span>
                        </span>
                      ))}
                    </div>
                  </div>
                )}
                {!esPorAscensorForm && puedeVerPrecio && Number(form.monto_mensual) > 0 && esContinuo && (
                  <span className="ml-auto text-right">
                    <strong className="font-mono text-slate-900 block">
                      {formatMonto(totalesForm.monto_mensual, monedaForm || undefined)}/mes · total {formatMonto(totalesForm.total, monedaForm || undefined)}
                    </strong>
                    <span className="text-[11px] text-slate-500">
                      {totalesForm.meses_facturables} mes(es) con cobro × {formatMonto(totalesForm.monto_mensual, monedaForm || undefined)}
                      {totalesForm.meses_gratuitos > 0 && (
                        <span className="text-emerald-700"> · {totalesForm.meses_gratuitos} gratuito(s)</span>
                      )}
                    </span>
                  </span>
                )}
              </div>
            )}
            {!!editando && (
              <p className="text-[11px] text-amber-700 mt-1">
                Puede añadir o quitar ascensores y corregir la frecuencia de cada uno: el cronograma futuro se recalcula. Un ascensor con mantenimientos en curso o ya realizados no se puede quitar.
              </p>
            )}
          </div>
          <div>
            <label className="label">Tipo de plan *</label>
            <select className="select" value={form.tipo_plan} onChange={e => setForm(f => ({ ...f, tipo_plan: e.target.value }))}>
              <option value="continuo">Continuo</option>
              <option value="eventual">Eventual</option>
            </select>
          </div>

          {esContinuo && (
            <>
              <div>
                <label className="label">Duración del plan (meses) *</label>
                <input type="number" min="1" max="120" step="1" className="input" required
                  value={form.duracion_meses}
                  onChange={e => setForm(f => ({ ...f, duracion_meses: e.target.value }))} />
                <p className="text-xs text-slate-500 mt-1">
                  Cada ascensor recibirá tantos mantenimientos como resulte de cruzar su frecuencia con estos meses.
                </p>
              </div>
            </>
          )}

          {/* Precio por ascensor: los precios van en cada ascensor; aquí solo
              queda la moneda del plan. */}
          {esPorAscensorForm && (
            <div>
              <label className="label">Moneda *</label>
              <select className="select" aria-label="Moneda" value={monedaForm}
                onChange={e => setForm(f => ({ ...f, moneda: e.target.value }))}>
                {monedas.map(m => <option key={m.codigo} value={m.codigo}>{m.etiqueta_corta || m.codigo}</option>)}
              </select>
              <p className="text-xs text-slate-500 mt-1">
                Moneda de los precios por ascensor.
                {!!editando && ' Solo se puede cambiar mientras el plan no tenga meses facturados ni pagos.'}
              </p>
            </div>
          )}

          {puedeVerPrecio && !esPorAscensorForm && (
            <div>
              <label className="label">Monto mensual *</label>
              <div className="flex gap-2">
                <select className="select w-28" aria-label="Moneda" value={monedaForm}
                  onChange={e => setForm(f => ({ ...f, moneda: e.target.value }))}>
                  {monedas.map(m => <option key={m.codigo} value={m.codigo}>{m.etiqueta_corta || m.codigo}</option>)}
                </select>
                <input type="number" min="0" step="0.01" className="input flex-1 text-right font-mono"
                  value={form.monto_mensual}
                  onChange={e => setForm(f => ({ ...f, monto_mensual: e.target.value }))} />
              </div>
              <p className="text-xs text-slate-500 mt-1">
                Importe de <strong>un mes con mantenimiento</strong> (referencia: frecuencia mensual). Solo se cobran los
                meses con mantenimiento: un plan trimestral de 12 meses se cobra 4 veces.
                {!!editando && ' La moneda solo se puede cambiar mientras el plan no tenga meses facturados ni pagos.'}
              </p>
            </div>
          )}

          {esTipoPreventivo && (
            <div>
              <label className="label">Meses gratuitos</label>
              <input
                type="number" min="0" max={cupoMaximoGratuitos} step="1" className="input"
                value={form.cantidad_mantenimientos_gratuitos}
                onChange={e => setForm(f => ({ ...f, cantidad_mantenimientos_gratuitos: e.target.value }))}
              />
              <p className="text-xs text-slate-500 mt-1">
                Los primeros N meses no generan cobro. Máx: {cupoMaximoGratuitos}.
              </p>
            </div>
          )}

          <div><label className="label">Fecha inicio *</label><input type="date" className="input" required value={form.fecha_inicio} onChange={e => setForm(f => ({ ...f, fecha_inicio: e.target.value }))} /></div>
          <div><label className="label">Hora</label><input type="time" className="input" value={form.hora_programada} onChange={e => setForm(f => ({ ...f, hora_programada: e.target.value }))} /></div>
          <div className="sm:col-span-2">
            <label className="label">Técnico del plan</label>
            <select className="select" value={form.id_tecnico} onChange={e => setForm(f => ({ ...f, id_tecnico: e.target.value }))}>
              <option value="">— Sin técnico —</option>
              {form.id_tecnico && !tecnicos.some(t => String(t.id) === form.id_tecnico) && (
                <option value={form.id_tecnico}>Técnico actual (no disponible)</option>
              )}
              {tecnicos.map(t => <option key={t.id} value={String(t.id)}>{t.nombre}</option>)}
            </select>
            <p className="text-[11px] text-slate-500 mt-1">
              Se asigna a todos los servicios del plan{editando ? ' que aún no empezaron' : ''}. En cada servicio se puede cambiar a mano, y ese cambio se respeta si después cambias el técnico del plan.
            </p>
          </div>
          <div className="sm:col-span-2 text-xs text-slate-500 bg-slate-50 ring-1 ring-slate-200 rounded-md px-3 py-2">
            Al guardar se genera el cronograma completo: todas las fechas de cada ascensor para los meses del plan. Podrá revisarlas y <strong>omitir</strong> las que no se ejecutarán desde el detalle del plan; el importe de cada mes no cambia por omitir fechas (al aprobar el mes se eligen los ascensores que se cobran).
          </div>
          <div className="sm:col-span-2"><label className="label">Observaciones</label><textarea className="textarea" rows="2" value={form.observaciones} onChange={e => setForm(f => ({ ...f, observaciones: e.target.value }))} /></div>
        </form>
      </Modal>

      <Modal open={openExportar} onClose={cerrarExportar} title="Exportar programaciones de mantenimiento" size="lg"
        footer={<>
          <button type="button" className="btn-secondary" onClick={cerrarExportar} disabled={exportando}>Cancelar</button>
          <button type="submit" form="form-exportar-mantenimientos" className="btn-primary" disabled={exportando}>
            {exportando ? 'Generando…' : `Descargar ${exportForm.formato.toUpperCase()}`}
          </button>
        </>}>
        <form id="form-exportar-mantenimientos" onSubmit={ejecutarExport} className="space-y-4">
          <div>
            <label className="label flex items-center justify-between">
              <span>Clientes</span>
              <span className="text-xs font-normal text-slate-500">
                {exportForm.ids_cliente.length === 0 ? 'Todos' : `${exportForm.ids_cliente.length} seleccionado(s)`}
              </span>
            </label>
            <div className="rounded-lg ring-1 ring-slate-200 max-h-48 overflow-y-auto scroll-thin divide-y divide-slate-100">
              {clientes.length === 0 ? (
                <div className="p-3 text-xs text-slate-500">Sin clientes</div>
              ) : clientes.map(c => {
                const marcado = exportForm.ids_cliente.includes(String(c.id));
                return (
                  <label key={c.id} className={`flex items-center gap-2 p-2 cursor-pointer text-sm ${marcado ? 'bg-brand-50/60' : 'bg-white'}`}>
                    <input type="checkbox" checked={marcado} onChange={() => toggleExportCliente(c.id)} />
                    <span className="flex-1 truncate">{nombreCliente(c)}</span>
                  </label>
                );
              })}
            </div>
            <p className="text-xs text-slate-500 mt-1">Vacío = todos los clientes.</p>
          </div>

          <div>
            <label className="label flex items-center justify-between">
              <span>Ascensores</span>
              <span className="text-xs font-normal text-slate-500">
                {exportForm.ids_ascensor.length === 0 ? 'Todos' : `${exportForm.ids_ascensor.length} seleccionado(s)`}
              </span>
            </label>
            <div className="rounded-lg ring-1 ring-slate-200 max-h-48 overflow-y-auto scroll-thin divide-y divide-slate-100">
              {ascensoresExportFiltrados.length === 0 ? (
                <div className="p-3 text-xs text-slate-500">
                  {exportForm.ids_cliente.length === 0 ? 'Sin ascensores' : 'Los clientes seleccionados no tienen ascensores'}
                </div>
              ) : ascensoresExportFiltrados.map(a => {
                const marcado = exportForm.ids_ascensor.includes(String(a.id));
                return (
                  <label key={a.id} className={`flex items-center gap-2 p-2 cursor-pointer text-sm ${marcado ? 'bg-brand-50/60' : 'bg-white'}`}>
                    <input type="checkbox" checked={marcado} onChange={() => toggleExportAscensor(a.id)} />
                    <div className="flex-1 min-w-0">
                      <div className="font-mono text-xs">{a.codigo}</div>
                      <div className="text-xs text-slate-500 truncate">{a.edificio?.nombre || nombreCliente(a.edificio?.cliente) || '—'}{a.ubicacion ? ` · ${a.ubicacion}` : ''}</div>
                    </div>
                  </label>
                );
              })}
            </div>
            <p className="text-xs text-slate-500 mt-1">Vacío = todos los ascensores de los clientes elegidos.</p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="label">Estado ejecución</label>
              <select className="select" value={exportForm.estado_ejecucion}
                onChange={e => setExportForm(f => ({ ...f, estado_ejecucion: e.target.value }))}>
                <option value="">Todos</option>
                <option value="Pendiente">Pendiente</option>
                <option value="En curso">En curso</option>
                <option value="Realizado">Realizado</option>
                <option value="Cancelado">Cancelado</option>
              </select>
            </div>
            <div>
              <label className="label">Desde</label>
              <input type="date" className="input" value={exportForm.desde}
                onChange={e => setExportForm(f => ({ ...f, desde: e.target.value }))} />
            </div>
            <div>
              <label className="label">Hasta</label>
              <input type="date" className="input" value={exportForm.hasta}
                onChange={e => setExportForm(f => ({ ...f, hasta: e.target.value }))} />
            </div>
          </div>

          <div>
            <label className="label">Formato</label>
            <div className="flex gap-3">
              <label className={`flex-1 flex items-center gap-2 p-3 rounded-lg ring-1 cursor-pointer ${exportForm.formato === 'excel' ? 'ring-brand-500 bg-brand-50/60' : 'ring-slate-200 bg-white'}`}>
                <input type="radio" name="formato" value="excel" checked={exportForm.formato === 'excel'}
                  onChange={() => setExportForm(f => ({ ...f, formato: 'excel' }))} />
                <span className="text-sm">Excel <span className="text-xs text-slate-500">(una hoja por cliente + resumen)</span></span>
              </label>
              <label className={`flex-1 flex items-center gap-2 p-3 rounded-lg ring-1 cursor-pointer ${exportForm.formato === 'pdf' ? 'ring-brand-500 bg-brand-50/60' : 'ring-slate-200 bg-white'}`}>
                <input type="radio" name="formato" value="pdf" checked={exportForm.formato === 'pdf'}
                  onChange={() => setExportForm(f => ({ ...f, formato: 'pdf' }))} />
                <span className="text-sm">PDF <span className="text-xs text-slate-500">(una sección por cliente)</span></span>
              </label>
            </div>
          </div>
        </form>
      </Modal>

      <ConfirmarEliminacion
        open={!!planAEliminar}
        onClose={() => setPlanAEliminar(null)}
        titulo="Eliminar plan de mantenimiento"
        palabraClave="ELIMINAR"
        deshabilitado={!impactoEliminacion}
        descripcion={
          <div className="space-y-2">
            <p>
              Se dará de baja el plan y <strong>TODO</strong> lo que generó, sin excepción:
              mantenimientos —incluidos los ya ejecutados—, cobros, abonos y facturas.
              Acción auditada y recuperable (los archivos se conservan).
            </p>
            {!impactoEliminacion && <p className="text-xs opacity-70">Calculando el impacto…</p>}
            {impactoEliminacion?.error && (
              <p className="text-xs opacity-70">No se pudo calcular el impacto; se borrará igual en cascada.</p>
            )}
            {impactoEliminacion && !impactoEliminacion.error && (
              <ul className="list-disc pl-4 text-xs space-y-0.5">
                <li>
                  <strong>{impactoEliminacion.servicios.total}</strong> mantenimientos
                  {' '}(<strong>{impactoEliminacion.servicios.ejecutados}</strong> ya ejecutados,
                  {' '}{impactoEliminacion.servicios.pendientes} pendientes)
                </li>
                {impactoEliminacion.cobros.total_abonado > 0 && (
                  <li className="font-semibold">
                    {formatMonto(impactoEliminacion.cobros.total_abonado, impactoEliminacion.cobros.moneda || undefined)}
                    {' '}ya cobrados en {impactoEliminacion.cobros.pagos} abonos — dejarán de figurar en los reportes contables
                  </li>
                )}
                {impactoEliminacion.cobros.facturas > 0 && (
                  <li>{impactoEliminacion.cobros.facturas} facturas emitidas</li>
                )}
                {impactoEliminacion.eventos.futuros > 0 && (
                  <li>{impactoEliminacion.eventos.futuros} eventos futuros programados</li>
                )}
              </ul>
            )}
          </div>
        }
        onConfirmar={async () => {
          try {
            await mantenimientosService.remove(planAEliminar.id);
            toast.success('Plan eliminado');
            setPlanAEliminar(null);
            cargar();
          } catch (err) {
            toast.error(err.response?.data?.error || 'Error al eliminar plan');
          }
        }}
      />
    </>
  );
}
