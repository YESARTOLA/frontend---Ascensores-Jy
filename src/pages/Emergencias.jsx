import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { emergenciasService, clientesService, ascensoresService, tecnicosService } from '../services';
import PageHeader from '../components/common/PageHeader.jsx';
import Loader from '../components/common/Loader.jsx';
import Modal from '../components/common/Modal.jsx';
import ConfirmarEliminacion from '../components/common/ConfirmarEliminacion.jsx';
import EmptyState from '../components/common/EmptyState.jsx';
import Pagination, { usePaginatedList } from '../components/common/Pagination.jsx';
import ThOrden from '../components/common/ThOrden.jsx';
import { ListaMovil, FilaMovil, AccionFila } from '../components/common/ListaMovil.jsx';
import PanelFiltros from '../components/common/PanelFiltros.jsx';
import { useToast } from '../components/common/Toast.jsx';
import { useAuth } from '../features/auth/AuthContext.jsx';
import ClienteAutocomplete from '../components/common/ClienteAutocomplete.jsx';
import AdjuntosRegistroModal, { ADJUNTOS_EMERGENCIA } from '../components/common/AdjuntosRegistroModal.jsx';
import FiltrosEjecucionTecnico, { FILTROS_EJECUCION_VACIOS, contarFiltrosActivos } from '../components/common/FiltrosEjecucionTecnico.jsx';
import {
  badgeEstado, formatFechaHora, hoyISO, nombreCliente, nombreEdificio,
  nowDateTimeLocalLima, isoToDateTimeLocalLima, dateTimeLocalLimaToISO
} from '../utils/formatters.js';
import { esAscensorServiciable } from '../utils/ascensoresSeleccion.js';
import { esEmergenciaCerrada, esEmergenciaEditable, estaServicioFinalizado, ESTADOS_EMERGENCIA, ROLES_EDICION_EMERGENCIA } from '../utils/estadoServicio.js';
import BotonHistorial, { HistorialCambiosModal } from '../components/common/HistorialCambios.jsx';
import ProgramacionDias from '../components/common/ProgramacionDias.jsx';
import SelectorUrgencia from '../components/common/SelectorUrgencia.jsx';
import {
  tramoDeUnDia, tramosDeServicio, fechasDesdeTramos, payloadDias, errorDeTramos
} from '../utils/programacion.js';
import { URGENCIA_INICIAL, opcionesUrgencia, esUrgenciaAnterior, etiquetaUrgencia, badgeUrgencia } from '../utils/urgenciaAtencion.js';

// «Estado interno» (columna nivel_urgencia), informativo: En seguimiento · Cotizado · Aceptado (utils/urgenciaAtencion.js).
const URGENCIAS = opcionesUrgencia('emergencia');
import { actualizarFilaAsignacion, validarConsistenciaAsignaciones, tecnicosDisponiblesPara } from '../utils/asignaciones.js';

import { usePersistentState } from '../utils/usePersistentState.js';
const ROLES_ASIG = ['Responsable principal', 'Apoyo técnico', 'Especialista', 'Supervisor técnico'];
const FORM_ID = 'form-emergencia';

// Sin campos de cobro ni de factura: la emergencia nace sin costo y sin factura
// (lo fija el backend); ajustarlo es cosa del servicio vinculado.
// `tramos` son los días de trabajo: lista de { desde, hasta }. Un día suelto es
// un tramo con desde === hasta; un rango, uno con hasta posterior. Se combinan.
// Sin campos económicos: la emergencia se registra siempre sin costo (el
// backend la crea en 0 y marcada `sin_cobro`).
// `fecha_reporte`: «YYYY-MM-DDTHH:mm» (hora de Lima) de cuándo avisó el cliente;
// suele registrarse después del aviso, así que es editable (por defecto, ahora).
const inicial = { id_cliente: '', id_ascensor: '', motivo: '', nivel_urgencia: URGENCIA_INICIAL.emergencia, fecha_reporte: '', tramos: [], hora_programada: '', fecha_estimada_entrega: '', observaciones: '' };

// Fecha de registro: el alta en el sistema (las filas antiguas sin ella caen a
// la fecha reportada, que hasta el 10/12/2026 se llenaba en el mismo momento).
const fechaRegistro = (em) => em.date_time_registration || em.fecha_reporte;

// `numero_ot`: N.º de orden de trabajo del servicio vinculado (la sube el
// técnico durante la ejecución); el backend busca por coincidencia parcial.
const FILTROS_VACIOS = { q: '', numero_ot: '', estado_emergencia: '', nivel_urgencia: '', ...FILTROS_EJECUCION_VACIOS };

export default function Emergencias() {
  const [clientes, setClientes] = useState([]);
  const [ascensores, setAscensores] = useState([]);
  const [tecnicos, setTecnicos] = useState([]);
  const [open, setOpen] = useState(false);
  const [editando, setEditando] = useState(null);
  const [form, setForm] = useState(inicial);
  const [asignaciones, setAsignaciones] = useState([]);
  // Emergencia cuyo modal de adjuntos está abierto desde la tabla.
  const [adjuntosDe, setAdjuntosDe] = useState(null);
  // Adjuntos cargados durante la CREACIÓN: la emergencia aún no existe, así que
  // se guardan aquí y viajan como ids en el payload de create.
  const [adjuntosBorrador, setAdjuntosBorrador] = useState([]);
  const [adjuntosBorradorAbierto, setAdjuntosBorradorAbierto] = useState(false);
  const [guardando, setGuardando] = useState(false);
  const guardandoRef = useRef(false);
  const toast = useToast();
  const { esSuperAdmin, esAdmin, esCoordinador, rol } = useAuth();
  const puedeCrear = esSuperAdmin || esAdmin || esCoordinador;
  // Editar: cualquier rol que ve el módulo, en cualquier estado salvo cancelada
  // (el técnico solo ve las suyas). Cada cambio queda en el Historial. Espejo de
  // backend/utils/registrosTecnico.js («EMERGENCIAS: edición abierta»).
  const puedeEditar = ROLES_EDICION_EMERGENCIA.includes(rol);
  // Emergencia cuyo historial de cambios está abierto desde la tabla.
  const [historialDe, setHistorialDe] = useState(null);
  const tituloHistorial = (em) => (em?.servicio?.codigo ? `Emergencia ${em.servicio.codigo}` : 'Emergencia');
  // Eliminar una emergencia (y su servicio vinculado) queda restringido al superadministrador.
  const puedeEliminar = esSuperAdmin;

  const [filtros, setFiltros] = usePersistentState('emergencias:filtros', FILTROS_VACIOS);
  const { data, loading, total, page, pageSize, totalPages, setPage, setPageSize, recargar, orden } =
    usePaginatedList(emergenciasService.paginate, filtros, { initialPageSize: 25, persistKey: 'emergencias' });
  const cargar = recargar;

  // Urgencias cambiadas desde la tabla: se aplican sin recargar la lista y se
  // descartan cuando llega una página nueva (que ya las trae guardadas).
  const [urgenciasCambiadas, setUrgenciasCambiadas] = useState({});
  useEffect(() => { setUrgenciasCambiadas({}); }, [data]);
  const urgenciaDe = (em) => urgenciasCambiadas[em.id] ?? em.nivel_urgencia;
  const cambiarUrgencia = async (em, nivel) => {
    try {
      await emergenciasService.cambiarUrgencia(em.id, nivel);
      setUrgenciasCambiadas(u => ({ ...u, [em.id]: nivel }));
      toast.success(`Estado interno: ${etiquetaUrgencia(nivel)}`);
    } catch (err) {
      toast.error(err.response?.data?.error || 'No se pudo cambiar el estado interno');
      throw err;
    }
  };

  useEffect(() => {
    Promise.all([clientesService.list(), ascensoresService.list(), tecnicosService.list()])
      .then(([c, a, t]) => { setClientes(c); setAscensores(a); setTecnicos(t); })
      .catch(() => {});
  }, []);

  const ascensoresFiltrados = (form.id_cliente ? ascensores.filter(a => String(a.edificio?.cliente?.id) === String(form.id_cliente)) : ascensores).filter(esAscensorServiciable);
  const labelCampoCliente = 'Cliente';

  const agregarTec = () => setAsignaciones(a => [...a, { id_tecnico: '', rol_asignacion: 'Apoyo técnico', responsable_principal: false, responsable_documentacion: false }]);
  const quitarTec = (idx) => setAsignaciones(a => a.filter((_, i) => i !== idx));
  const cambiarTec = (idx, key, val) => setAsignaciones(a => actualizarFilaAsignacion(a, idx, key, val));


  const abrirNuevo = () => {
    setEditando(null);
    setForm({ ...inicial, fecha_reporte: nowDateTimeLocalLima(), tramos: [tramoDeUnDia(hoyISO())] });
    setAsignaciones([]);
    setAdjuntosBorrador([]);
    setOpen(true);
  };

  const abrirEditar = (em) => {
    // Atendida, finalizada o cerrada también se edita; cancelada, no.
    if (!esEmergenciaEditable(em.estado_emergencia)) {
      toast.error('La emergencia está cancelada y no se puede editar.');
      return;
    }
    setEditando(em.id);
    setForm({
      id_cliente: String(em.id_cliente || ''),
      id_ascensor: String(em.id_ascensor || ''),
      motivo: em.motivo || '',
      nivel_urgencia: urgenciaDe(em) || URGENCIA_INICIAL.emergencia,
      fecha_reporte: isoToDateTimeLocalLima(em.fecha_reporte),
      tramos: tramosDeServicio(em.servicio),
      hora_programada: em.servicio?.hora_programada || '',
      fecha_estimada_entrega: em.servicio?.fecha_estimada_entrega ? String(em.servicio.fecha_estimada_entrega).slice(0, 10) : '',
      observaciones: em.observaciones || ''
    });
    setAsignaciones([]);
    setOpen(true);
  };

  // Soporte ?edit=ID en la URL (ej. desde ServicioDetalle → botón Editar).
  // Reutiliza el mismo modal de edición que el botón Editar del listado.
  const [searchParams, setSearchParams] = useSearchParams();
  useEffect(() => {
    const editId = searchParams.get('edit');
    if (!editId || !puedeEditar) return;
    const limpiarParam = () => {
      const next = new URLSearchParams(searchParams);
      next.delete('edit');
      setSearchParams(next, { replace: true });
    };
    emergenciasService.get(Number(editId))
      .then(em => { abrirEditar(em); limpiarParam(); })
      .catch(err => { toast.error(err.response?.data?.error || 'Emergencia no encontrada'); limpiarParam(); });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams, puedeEditar]);

  const [aEliminar, setAEliminar] = useState(null);
  const eliminar = async () => {
    try {
      await emergenciasService.remove(aEliminar.id);
      toast.success('Emergencia eliminada');
      setAEliminar(null);
      cargar();
    } catch (err) {
      toast.error(err.response?.data?.error || 'Error al eliminar');
    }
  };

  const cerrarModal = () => {
    if (guardandoRef.current) return;
    setOpen(false);
    setEditando(null);
    setForm(inicial);
    setAsignaciones([]);
    setAdjuntosBorrador([]);
    setAdjuntosBorradorAbierto(false);
  };

  const guardar = async (e) => {
    if (e?.preventDefault) e.preventDefault();
    if (guardandoRef.current) return;
    if (!editando) {
      const consistencia = validarConsistenciaAsignaciones(asignaciones);
      if (!consistencia.ok) return toast.error(consistencia.error);
    }
    if (!form.fecha_reporte) return toast.error('Indique la fecha y hora en que se reportó la emergencia.');
    // Mismo formato y huso en ambos lados: comparar los textos es comparar las fechas.
    if (form.fecha_reporte > nowDateTimeLocalLima()) {
      return toast.error('La fecha y hora reportada no puede ser posterior al momento actual.');
    }
    const errorProgramacion = errorDeTramos(form.tramos);
    if (errorProgramacion) return toast.error(errorProgramacion);
    // La fecha programada del servicio es siempre el PRIMER día de trabajo.
    const primerDia = fechasDesdeTramos(form.tramos)[0];
    const fechaReporte = dateTimeLocalLimaToISO(form.fecha_reporte);
    guardandoRef.current = true;
    setGuardando(true);
    try {
      if (editando) {
        // Edición: solo metadatos del registro + datos del servicio vinculado.
        // Los técnicos se gestionan desde el servicio.
        const payload = {
          id_cliente: form.id_cliente,
          id_ascensor: form.id_ascensor,
          motivo: form.motivo,
          nivel_urgencia: form.nivel_urgencia,
          fecha_reporte: fechaReporte,
          dias: payloadDias(form.tramos),
          fecha_programada: primerDia,
          hora_programada: form.hora_programada,
          fecha_estimada_entrega: form.fecha_estimada_entrega,
          observaciones: form.observaciones
          // Nada económico viaja desde aquí (`sin_cobro`, `precio_interno`,
          // `requiere_factura`): la emergencia se registra sin costo y sin
          // factura; si alguna vez debe cobrarse, se ajusta desde el servicio.
        };
        await emergenciasService.update(editando, payload);
        toast.success('Emergencia actualizada');
      } else {
        const { tramos, ...resto } = form;
        const payload = {
          ...resto,
          fecha_reporte: fechaReporte,
          dias: payloadDias(tramos),
          fecha_programada: primerDia,
          tecnicos: asignaciones,
          archivos: adjuntosBorrador.map((a, i) => ({ id_archivo: a.id_archivo, orden: i + 1 }))
        };
        await emergenciasService.create(payload);
        toast.success('Emergencia registrada');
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

  return (
    <>
      <PageHeader title="Emergencias" subtitle={`${total} emergencia(s)`} actions={puedeCrear && <button onClick={abrirNuevo} className="btn-danger">+ Nueva emergencia</button>} />

      {/* relative z-20: el calendario del rango debe quedar sobre la tabla
          (cada .card crea su propio contexto de apilado). */}
      <PanelFiltros
        className="relative z-20"
        activos={contarFiltrosActivos(filtros)}
        onLimpiar={() => setFiltros(FILTROS_VACIOS)}>
        <div className="p-3 sm:p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
          <input className="input sm:col-span-2" placeholder="Buscar por edificio, cliente, ascensor, código o motivo…"
            value={filtros.q} onChange={e => setFiltros(f => ({ ...f, q: e.target.value }))} />
          <input className="input sm:col-span-2" placeholder="Buscar por N.º de orden de trabajo (OT)…"
            title="Número de orden de trabajo del servicio vinculado"
            value={filtros.numero_ot} onChange={e => setFiltros(f => ({ ...f, numero_ot: e.target.value }))} />
          <select className="select" value={filtros.estado_emergencia}
            onChange={e => setFiltros(f => ({ ...f, estado_emergencia: e.target.value }))}>
            <option value="">Todos los estados</option>
            {ESTADOS_EMERGENCIA.map(s => <option key={s} value={s}>{s}</option>)}
          </select>
          <select className="select" value={filtros.nivel_urgencia}
            onChange={e => setFiltros(f => ({ ...f, nivel_urgencia: e.target.value }))}>
            <option value="">Todos los estados internos</option>
            {URGENCIAS.map(u => <option key={u.codigo} value={u.codigo}>{u.etiqueta}</option>)}
          </select>
          <FiltrosEjecucionTecnico filtros={filtros} setFiltros={setFiltros} cargarTecnicos={emergenciasService.tecnicos} />
        </div>
      </PanelFiltros>

      <div className="card">
        {loading ? <Loader /> : data.length === 0 ? <EmptyState title="Sin emergencias" /> : (
          <>
          <div className="hidden md:block overflow-x-auto scroll-thin">
            <table className="table-base">
              <thead><tr>
                {/* Orden en el servidor: ORDENES_EMERGENCIAS en emergenciasController. */}
                <ThOrden campo="registro" orden={orden}>Fecha de registro</ThOrden>
                <ThOrden campo="edificio" orden={orden}>Edificio-Obra / Ascensor</ThOrden>
                <ThOrden campo="motivo" orden={orden}>Motivo</ThOrden>
                <ThOrden campo="reportada" orden={orden}>Fecha reportada</ThOrden>
                <ThOrden campo="ejecucion" orden={orden}>Fecha de ejecución</ThOrden>
                <ThOrden campo="estado" orden={orden}>Estado</ThOrden>
                <ThOrden campo="urgencia" orden={orden}>Estado interno</ThOrden>
                <ThOrden campo="servicio" orden={orden}>Servicio</ThOrden>
                <ThOrden campo="tecnico" orden={orden}>Técnico</ThOrden>
                <ThOrden campo="adjuntos" orden={orden}>Adjuntos</ThOrden>
                <th className="table-th text-right">Acciones</th>
              </tr></thead>
              <tbody className="divide-y divide-slate-100">
                {data.map(e => {
                  const editable = puedeEditar && esEmergenciaEditable(e.estado_emergencia);
                  // Cotizable (cobro sobre servicio existente): solo admin, con el
                  // servicio ya finalizado y aún no ligado a una cotización.
                  const cotizable = (esSuperAdmin || esAdmin)
                    && e.servicio
                    && estaServicioFinalizado(e.servicio.estado_servicio)
                    && !e.servicio.id_cotizacion;
                  return (
                  <tr key={e.id} className="table-row-hover">
                    <td className="table-td text-xs">{formatFechaHora(fechaRegistro(e))}</td>
                    <td className="table-td text-xs"><div>{nombreEdificio(e.ascensor?.edificio) || nombreCliente(e.cliente)}</div><div className="font-mono text-slate-500">{e.ascensor?.codigo}</div></td>
                    <td className="table-td text-sm">{e.motivo}</td>
                    <td className="table-td text-xs">{formatFechaHora(e.fecha_reporte)}</td>
                    <td className="table-td text-xs">{formatFechaHora(e.ejecucion?.fecha_inicio_real)}</td>
                    <td className="table-td"><span className={badgeEstado(e.estado_emergencia)}>{e.estado_emergencia}</span></td>
                    <td className="table-td">
                      {/* Informativa: se cambia aquí en cualquier estado. */}
                      <SelectorUrgencia modulo="emergencia" valor={urgenciaDe(e)}
                        puedeCambiar={puedeEditar} onCambiar={nivel => cambiarUrgencia(e, nivel)} />
                    </td>
                    <td className="table-td">
                      {e.servicio
                        ? (
                          <>
                            <Link to={`/servicios/${e.servicio.id}`} className="font-mono text-xs text-brand-700">{e.servicio.codigo}</Link>
                            {e.servicio.numero_ot && (
                              <div className="text-[10px] text-slate-500 whitespace-nowrap" title="N.º de orden de trabajo">OT {e.servicio.numero_ot}</div>
                            )}
                          </>
                        )
                        : '—'}
                    </td>
                    <td className="table-td text-xs">{(e.servicio?.asignaciones || []).map(a => a.tecnico?.nombre).filter(Boolean).join(', ') || '—'}</td>
                    <td className="table-td text-xs">
                      <button
                        type="button"
                        onClick={() => setAdjuntosDe(e)}
                        title="Ver fotos y videos de la emergencia"
                        className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] ring-1 transition ${
                          (e._count?.archivos || 0) > 0
                            ? 'bg-brand-50 text-brand-700 ring-brand-200 hover:bg-brand-100'
                            : 'text-slate-400 ring-slate-200 hover:bg-slate-50'
                        }`}
                      >
                        <span aria-hidden="true">📎</span>
                        {e._count?.archivos || 0}
                      </button>
                    </td>
                    <td className="table-td text-right whitespace-nowrap">
                      {e.servicio && (
                        <Link to={`/servicios/${e.servicio.id}`} className="text-brand-700 text-xs hover:underline">Ver detalle</Link>
                      )}
                      {cotizable && (
                        <>
                          <span className="text-slate-300 mx-1.5">·</span>
                          <Link to={`/cotizaciones?nuevo=1&emergencia=${e.id}`}
                            title="Crear una cotización de cobro con los datos de esta emergencia (no crea un servicio nuevo)"
                            className="text-brand-700 text-xs hover:underline">Cotizar</Link>
                        </>
                      )}
                      {editable && (
                        <>
                          {e.servicio && <span className="text-slate-300 mx-1.5">·</span>}
                          <button type="button" onClick={() => abrirEditar(e)} className="text-brand-700 text-xs hover:underline">Editar</button>
                        </>
                      )}
                      {/* Historial: quién cambió qué y cuándo. Lo ve todo el que ve la fila. */}
                      {(e.servicio || editable) && <span className="text-slate-300 mx-1.5">·</span>}
                      <button type="button" onClick={() => setHistorialDe(e)} className="text-brand-700 text-xs hover:underline"
                        title="Ver quién cambió qué y cuándo">Historial</button>
                      {puedeEliminar && (
                        <>
                          <span className="text-slate-300 mx-1.5">·</span>
                          <button type="button" onClick={() => setAEliminar(e)} className="text-rose-600 text-xs hover:underline">Eliminar</button>
                        </>
                      )}
                    </td>
                  </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* MÓVIL. Una emergencia se atiende con el teléfono en la mano: la
              tarjeta muestra motivo, sitio y estado sin arrastrar la tabla, y
              conserva el contador de adjuntos y todas las acciones. */}
          <ListaMovil>
            {data.map(e => {
              const editable = puedeEditar && esEmergenciaEditable(e.estado_emergencia);
              const cotizable = (esSuperAdmin || esAdmin)
                && e.servicio
                && estaServicioFinalizado(e.servicio.estado_servicio)
                && !e.servicio.id_cotizacion;
              const tecnicos = (e.servicio?.asignaciones || []).map(a => a.tecnico?.nombre).filter(Boolean).join(', ');
              const adjuntos = e._count?.archivos || 0;
              return (
                <FilaMovil
                  key={e.id}
                  to={e.servicio ? `/servicios/${e.servicio.id}` : undefined}
                  destacado={!esEmergenciaCerrada(e.estado_emergencia)}
                  codigo={e.servicio?.codigo}
                  titulo={e.motivo}
                  subtitulo={[nombreEdificio(e.ascensor?.edificio) || nombreCliente(e.cliente), e.ascensor?.codigo].filter(Boolean).join(' · ')}
                  badge={<span className={badgeEstado(e.estado_emergencia)}>{e.estado_emergencia}</span>}
                  chips={
                    <>
                      {/* Quien la puede cambiar tiene el selector entre las acciones
                          (dentro del enlace de la fila no se podría tocar). */}
                      {!puedeEditar && urgenciaDe(e) && (
                        <span className={`${badgeUrgencia(urgenciaDe(e))} text-[10px]`}>
                          {etiquetaUrgencia(urgenciaDe(e))}{esUrgenciaAnterior('emergencia', urgenciaDe(e)) && ' (anterior)'}
                        </span>
                      )}
                      {adjuntos > 0 && <span className="badge-blue text-[10px]">📎 {adjuntos} adjunto{adjuntos > 1 ? 's' : ''}</span>}
                    </>
                  }
                  datos={[
                    ['Registro', formatFechaHora(fechaRegistro(e))],
                    ['Reportada', formatFechaHora(e.fecha_reporte)],
                    ['Ejecución', e.ejecucion?.fecha_inicio_real ? formatFechaHora(e.ejecucion.fecha_inicio_real) : null],
                    ['Técnico', tecnicos || 'Sin asignar'],
                    ['N.º OT', e.servicio?.numero_ot || null]
                  ]}
                  acciones={
                    <>
                      {puedeEditar && (
                        <SelectorUrgencia modulo="emergencia" valor={urgenciaDe(e)}
                          puedeCambiar onCambiar={nivel => cambiarUrgencia(e, nivel)} />
                      )}
                      {e.servicio && <AccionFila to={`/servicios/${e.servicio.id}`}>Ver detalle</AccionFila>}
                      <AccionFila onClick={() => setAdjuntosDe(e)}>📎 Adjuntos ({adjuntos})</AccionFila>
                      {cotizable && <AccionFila to={`/cotizaciones?nuevo=1&emergencia=${e.id}`}>Cotizar</AccionFila>}
                      {editable && <AccionFila onClick={() => abrirEditar(e)}>Editar</AccionFila>}
                      <AccionFila onClick={() => setHistorialDe(e)}>Historial</AccionFila>
                      {puedeEliminar && <AccionFila tono="rose" onClick={() => setAEliminar(e)}>Eliminar</AccionFila>}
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

      <Modal open={open} onClose={cerrarModal} title={editando ? 'Editar emergencia' : 'Nueva emergencia'} size="xl"
        footer={<>
          {editando && (
            <BotonHistorial className="mr-auto" titulo="Emergencia"
              cargar={() => emergenciasService.historial(editando)} />
          )}
          <button type="button" className="btn-secondary" onClick={cerrarModal} disabled={guardando}>Cancelar</button>
          <button type="submit" form={FORM_ID} className="btn-danger" disabled={guardando}>
            {guardando
              ? (editando ? 'Guardando…' : 'Registrando…')
              : (editando ? 'Guardar cambios' : 'Registrar')}
          </button>
        </>}>
        <div className="space-y-5">
          <form id={FORM_ID} onSubmit={guardar} className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {editando && (
              <div className="sm:col-span-2 rounded-lg border border-amber-200 bg-amber-50 text-amber-900 text-xs p-3">
                Editar aquí sincroniza también el servicio vinculado (cliente, ascensor y descripción). Se puede editar aunque la emergencia ya esté atendida: cada cambio queda registrado en el Historial. Los técnicos y el dato económico se gestionan desde el servicio.
              </div>
            )}
            <div>
              <label className="label">{labelCampoCliente} *</label>
              <ClienteAutocomplete
                clientes={clientes}
                value={form.id_cliente}
                onChange={(id) => setForm(f => ({ ...f, id_cliente: id, id_ascensor: '' }))}
                required
                placeholder="Escriba para buscar por nombre de edificio / obra…"
              />
            </div>
            <div>
              <label className="label">Ascensor *</label>
              <select className="select" required value={form.id_ascensor} onChange={e => setForm(f => ({ ...f, id_ascensor: e.target.value }))}>
                <option value="">— Seleccione —</option>
                {ascensoresFiltrados.map(a => <option key={a.id} value={a.id}>{a.codigo} {a.ubicacion ? `· ${a.ubicacion}` : ''}</option>)}
              </select>
            </div>
            <div className="sm:col-span-2"><label className="label">Motivo *</label><textarea className="textarea" required rows="2" value={form.motivo} onChange={e => setForm(f => ({ ...f, motivo: e.target.value }))} /></div>
            <div>
              <label className="label">Estado interno</label>
              <select className="select" value={form.nivel_urgencia} onChange={e => setForm(f => ({ ...f, nivel_urgencia: e.target.value }))}>
                {/* Un registro anterior conserva su valor hasta que se elija uno nuevo. */}
                {esUrgenciaAnterior('emergencia', form.nivel_urgencia) && (
                  <option value={form.nivel_urgencia} disabled>{etiquetaUrgencia(form.nivel_urgencia)} (anterior)</option>
                )}
                {URGENCIAS.map(u => <option key={u.codigo} value={u.codigo}>{u.etiqueta}</option>)}
              </select>
              <p className="text-xs text-slate-500 mt-1">Solo informativo. También se cambia desde la lista, en cualquier momento.</p>
            </div>
            <div>
              <label className="label">Fecha y hora reportada *</label>
              <input type="datetime-local" className="input" required max={nowDateTimeLocalLima()}
                value={form.fecha_reporte}
                onChange={e => setForm(f => ({ ...f, fecha_reporte: e.target.value }))} />
              <p className="text-xs text-slate-500 mt-1">Cuándo avisó el cliente. La fecha de registro se guarda sola.</p>
            </div>
            <div className="sm:col-span-2">
              <ProgramacionDias
                tramos={form.tramos}
                onChange={tramos => setForm(f => ({
                  ...f,
                  tramos,
                  // El término estimado nunca puede quedar antes del primer día.
                  fecha_estimada_entrega: f.fecha_estimada_entrega && f.fecha_estimada_entrega < (fechasDesdeTramos(tramos)[0] || '')
                    ? '' : f.fecha_estimada_entrega
                }))} />
            </div>
            <div>
              <label className="label">Hora programada</label>
              <input type="time" className="input" value={form.hora_programada}
                onChange={e => setForm(f => ({ ...f, hora_programada: e.target.value }))} />
              <p className="text-xs text-slate-500 mt-1">Se aplica a todos los días programados.</p>
            </div>
            <div>
              <label className="label">Fecha estimada de término</label>
              <input type="date" className="input" value={form.fecha_estimada_entrega} min={fechasDesdeTramos(form.tramos)[0] || undefined}
                onChange={e => setForm(f => ({ ...f, fecha_estimada_entrega: e.target.value }))} />
              <p className="text-xs text-slate-500 mt-1">Opcional: fecha comprometida de entrega del trabajo. No cambia los días programados.</p>
            </div>
            {/* La emergencia no se cobra, así que tampoco se factura: ni precio
                ni facturación se piden aquí. El servicio nace en 0, sin costo y
                sin factura; si un caso concreto sí debe cobrarse, ambas cosas se
                habilitan desde el servicio vinculado. */}
            <div className="sm:col-span-2">
              <label className="label">Cobertura y facturación</label>
              <div className="flex flex-wrap items-center gap-2 px-3 py-2.5 rounded-lg ring-1 ring-emerald-200 bg-emerald-50/60">
                <span className="badge-green text-[10px]">Sin costo</span>
                <span className="badge-gray text-[10px]">Sin factura</span>
                <span className="text-xs text-slate-600">
                  La emergencia se registra sin cobro; al no cobrarse, tampoco se factura.
                </span>
              </div>
            </div>
            <div className="sm:col-span-2"><label className="label">Observaciones</label><textarea className="textarea" rows="2" value={form.observaciones} onChange={e => setForm(f => ({ ...f, observaciones: e.target.value }))} /></div>
          </form>

          {!editando && (
            <>
              <div className="border-t border-slate-100 pt-4">
                <div className="flex items-center justify-between mb-2">
                  <h4 className="font-medium text-slate-800">Fotos y videos (opcional)</h4>
                  <button type="button" onClick={() => setAdjuntosBorradorAbierto(true)} className="btn-secondary text-xs">
                    {adjuntosBorrador.length > 0 ? `Gestionar (${adjuntosBorrador.length})` : '+ Agregar adjuntos'}
                  </button>
                </div>
                <p className="text-xs text-slate-500">
                  {adjuntosBorrador.length === 0
                    ? 'Adjunta fotos o videos de la falla para que el técnico asignado los revise antes de salir a campo.'
                    : `${adjuntosBorrador.length} archivo(s) listo(s) para vincularse al registrar.`}
                </p>
              </div>

              <div className="border-t border-slate-100 pt-4">
                <div className="flex items-center justify-between mb-2">
                  <h4 className="font-medium text-slate-800">Técnicos asignados (opcional)</h4>
                  <button type="button" onClick={agregarTec} className="btn-secondary text-xs">+ Agregar técnico</button>
                </div>
                {asignaciones.length === 0 && <p className="text-xs text-slate-500">Sin técnicos. Se podrán asignar después desde el detalle del servicio.</p>}
                {asignaciones.length > 0 && (
                  <div className="overflow-x-auto scroll-thin">
                    <table className="table-base">
                      <thead><tr>
                        <th className="table-th">Técnico</th><th className="table-th">Rol</th>
                        <th className="table-th text-center">Principal</th>
                        <th className="table-th text-center">Documental</th>
                        <th className="table-th"></th>
                      </tr></thead>
                      <tbody className="divide-y divide-slate-100">
                        {asignaciones.map((a, idx) => (
                          <tr key={idx}>
                            <td className="table-td">
                              <select className="select" value={a.id_tecnico} onChange={e => cambiarTec(idx, 'id_tecnico', Number(e.target.value))}>
                                <option value="">— Seleccione —</option>
                                {tecnicosDisponiblesPara(asignaciones, tecnicos, idx).map(t => <option key={t.id} value={t.id}>{t.nombre}</option>)}
                              </select>
                            </td>
                            <td className="table-td">
                              <select className="select" value={a.rol_asignacion} onChange={e => cambiarTec(idx, 'rol_asignacion', e.target.value)}>
                                {ROLES_ASIG.map(r => <option key={r}>{r}</option>)}
                              </select>
                            </td>
                            <td className="table-td text-center"><input type="checkbox" checked={a.responsable_principal} onChange={e => cambiarTec(idx, 'responsable_principal', e.target.checked)} /></td>
                            <td className="table-td text-center"><input type="checkbox" checked={a.responsable_documentacion} onChange={e => cambiarTec(idx, 'responsable_documentacion', e.target.checked)} /></td>
                            <td className="table-td text-right"><button type="button" onClick={() => quitarTec(idx)} className="text-rose-600 text-xs">Quitar</button></td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

            </>
          )}
        </div>
      </Modal>

      {/* Adjuntos de una emergencia ya existente (chip de la tabla). */}
      <AdjuntosRegistroModal
        config={ADJUNTOS_EMERGENCIA}
        open={!!adjuntosDe}
        onClose={() => setAdjuntosDe(null)}
        idRegistro={adjuntosDe?.id}
        puedeGestionar={puedeEditar}
        onCambio={cargar}
      />

      {/* Adjuntos en borrador durante la creación (aún no hay id de emergencia). */}
      <AdjuntosRegistroModal
        config={ADJUNTOS_EMERGENCIA}
        open={adjuntosBorradorAbierto}
        onClose={() => setAdjuntosBorradorAbierto(false)}
        idRegistro={null}
        puedeGestionar={puedeCrear}
        borrador={adjuntosBorrador}
        onChangeBorrador={setAdjuntosBorrador}
      />

      <HistorialCambiosModal
        open={!!historialDe}
        onClose={() => setHistorialDe(null)}
        titulo={tituloHistorial(historialDe)}
        cargar={() => emergenciasService.historial(historialDe.id)}
      />

      <ConfirmarEliminacion
        open={!!aEliminar}
        onClose={() => setAEliminar(null)}
        titulo="Eliminar emergencia"
        palabraClave={aEliminar?.servicio?.codigo || 'ELIMINAR'}
        descripcion={
          aEliminar?.servicio
            ? `Se dará de baja la emergencia y su servicio vinculado ${aEliminar.servicio.codigo}, incluyendo asignaciones, evidencias, cobro, eventos de calendario y recordatorios. Esta acción revierte todo el flujo.`
            : 'Se dará de baja la emergencia y todo lo que generó en cascada.'
        }
        onConfirmar={eliminar}
      />
    </>
  );
}
