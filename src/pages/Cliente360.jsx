import { useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { clientesService, edificiosService } from '../services';
import Loader from '../components/common/Loader.jsx';
import PageHeader from '../components/common/PageHeader.jsx';
import Modal from '../components/common/Modal.jsx';
import { FileLink, useFilePreview } from '../components/common/FilePreview.jsx';
import { ArchivosEntrega, documentosDeEntrega } from '../components/entregas/DocumentosEntrega.jsx';
import { useToast } from '../components/common/Toast.jsx';
import ThOrden from '../components/common/ThOrden.jsx';
import { useOrdenLocal } from '../hooks/useOrdenTabla.js';
import { useAuth } from '../features/auth/AuthContext.jsx';
import { formatFecha, formatFechaHora, formatMonto, badgeEstado, codigosAscensores, resumenAscensores, formatTelefono, nombreEdificio } from '../utils/formatters.js';
import { etiquetaUrgencia } from '../utils/urgenciaAtencion.js';
import MapaUbicacion from '../components/common/MapaUbicacion.jsx';
import { coordsDe } from '../utils/mapa.js';
import EdificioForm, { edificioFormInicial, edificioToForm } from '../components/edificios/EdificioForm.jsx';
import ImpactoEliminacionEdificio from '../components/edificios/ImpactoEliminacionEdificio.jsx';
import ConfirmarEliminacion from '../components/common/ConfirmarEliminacion.jsx';
import ContratoNuevoModal from '../components/clientes/ContratoNuevoModal.jsx';
import { ChipsDocumentosFactura } from '../components/facturas/DocumentosFactura.jsx';
import PrecioServicio, { precioOrdenServicio } from '../components/servicios/PrecioServicio.jsx';
import { useClasificaciones } from '../hooks/useClasificaciones.js';
import { AREAS_CLIENTE, ETIQUETA_AREA, areasDelCliente } from '../utils/areasCliente.js';

// Pendientes y en curso comparten una sola tabla: la columna Estado distingue
// cada uno. Se listan del más avanzado al menos avanzado.
const ORDEN_EN_GESTION = ['En curso', 'Asignado', 'Pendiente', 'Borrador'];
const ESTADOS_FIN = ['Finalizado', 'En revisión administrativa', 'A gestión de cobro', 'En cobro', 'Cobrado parcial', 'Cobrado total', 'Facturado', 'Cerrado'];

// Fecha y hora programadas como un solo instante: la celda muestra ambas.
function fechaHoraProgramada(s) {
  if (!s.fecha_programada) return null;
  const hora = /^\d{2}:\d{2}/.test(s.hora_programada || '') ? s.hora_programada.slice(0, 5) : '00:00';
  return `${String(s.fecha_programada).slice(0, 10)}T${hora}`;
}

export default function Cliente360() {
  const { id } = useParams();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const clasificaciones = useClasificaciones();
  const [tiposEdificio, setTiposEdificio] = useState([]);
  const [distritos, setDistritos] = useState([]);
  const { puedeVerPrecio, esSuperAdmin, esAdmin, esCoordinador, accesoServicios, accesoProyectos } = useAuth();
  const puedeEditar = esSuperAdmin || esAdmin || esCoordinador;
  // Solo cuando el usuario ve ambas áreas tiene sentido desglosar Proyectos/Servicios.
  const mostrarDesglose = accesoServicios && accesoProyectos;
  // PATCH /edificios/:id/estado está restringido a super_admin y admin.
  const puedeCambiarEstadoEd = esSuperAdmin || esAdmin;
  const { open: abrirPreview } = useFilePreview();
  const toast = useToast();
  // Modal de edificio (alta/edición).
  const [openEd, setOpenEd] = useState(false);
  const [edForm, setEdForm] = useState(edificioFormInicial);
  const [edId, setEdId] = useState(null);
  const [savingEd, setSavingEd] = useState(false);
  // Confirmación de baja lógica del edificio (la reactivación no la requiere).
  const [edAEliminar, setEdAEliminar] = useState(null);
  const [cambiandoEstadoEd, setCambiandoEstadoEd] = useState(false);
  // Modal de registro de contrato nuevo (renovación).
  const [openContrato, setOpenContrato] = useState(false);

  const cargar = () => clientesService.vista360(id).then(setData);
  useEffect(() => {
    cargar().finally(() => setLoading(false));
    edificiosService.tipos().then(setTiposEdificio).catch(() => setTiposEdificio([]));
    edificiosService.distritos().then(setDistritos).catch(() => setDistritos([]));
  }, [id]);

  const clasificacionActual = useMemo(
    () => (data?.clasificacion ? clasificaciones.find(c => c.codigo === data.clasificacion) : null),
    [clasificaciones, data?.clasificacion]
  );

  const abrirNuevoEdificio = () => { setEdForm(edificioFormInicial); setEdId(null); setOpenEd(true); };
  const abrirEditarEdificio = (ed) => { setEdForm(edificioToForm(ed)); setEdId(ed.id); setOpenEd(true); };
  const guardarEdificio = async (payload) => {
    if (savingEd) return;
    setSavingEd(true);
    try {
      if (edId) await edificiosService.update(edId, payload);
      else await edificiosService.create({ ...payload, id_cliente: Number(id) });
      toast.success('Edificio guardado');
      setOpenEd(false);
      await cargar();
      edificiosService.distritos().then(setDistritos).catch(() => {});
    } catch (err) { toast.error(err.response?.data?.error || 'Error al guardar'); }
    finally { setSavingEd(false); }
  };

  // Baja/alta lógica del edificio: nunca se borra físicamente, solo alterna
  // `estado`. Eliminar (estado 0) arrastra en cascada todo lo que depende del
  // edificio, incluidos sus ingresos; por eso pasa por doble confirmación.
  const cambiarEstadoEdificio = async (ed, estado) => {
    if (cambiandoEstadoEd) return;
    setCambiandoEstadoEd(true);
    try {
      await edificiosService.setEstado(ed.id, estado);
      toast.success(estado === 1 ? 'Edificio reactivado' : 'Edificio eliminado');
      setEdAEliminar(null);
      await cargar();
    } catch (err) { toast.error(err.response?.data?.error || 'Error al cambiar el estado'); }
    finally { setCambiandoEstadoEd(false); }
  };

  const grupos = useMemo(() => {
    if (!data?.servicios) return { enGestion: [], finalizados: [] };
    const rango = s => ORDEN_EN_GESTION.indexOf(s.estado_servicio);
    return {
      // sort es estable: dentro de un mismo estado se conserva el orden del backend.
      enGestion: data.servicios.filter(s => rango(s) !== -1).sort((a, b) => rango(a) - rango(b)),
      finalizados: data.servicios.filter(s => ESTADOS_FIN.includes(s.estado_servicio))
    };
  }, [data]);

  // Orden por columna de las tablas del detalle (hooks: antes de los return).
  // Cotizaciones: la fila muestra su última versión.
  const { filas: cotizaciones, orden: ordenCotizaciones } = useOrdenLocal(data?.cotizaciones, {
    tipo: 'tipo_servicio.nombre',
    version: c => c.versiones?.[0]?.numero_version || c.version_activa,
    monto: 'versiones.0.monto_total',
    estado_version: 'versiones.0.estado_version'
  });
  const { filas: entregas, orden: ordenEntregas } = useOrdenLocal(data?.entregas, {
    fecha: 'fecha_entrega',
    servicio: 'servicio.codigo',
    tipo: 'tipo_entrega',
    estado: 'estado_entrega',
    // Por cuántos documentos tiene; sin ninguno ('—') va al final.
    documentos: en => documentosDeEntrega(en).length || null
  });
  const { filas: cobros, orden: ordenCobros } = useOrdenLocal(data?.cobros, {
    monto: 'monto_total',
    abonado: 'total_abonado',
    saldo: 'saldo_pendiente',
    estado: 'estado_cobro'
  });

  if (loading) return <Loader />;
  if (!data) return <p className="text-slate-500">Cliente no encontrado</p>;

  return (
    <>
      <PageHeader
        title={
          <span className="inline-flex items-center gap-2 flex-wrap">
            <span>{data.nombre}</span>
            {clasificacionActual && (
              <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold ring-1 ${clasificacionActual.color}`}>
                {clasificacionActual.etiqueta}
              </span>
            )}
          </span>
        }
        subtitle={`${data.tipo_documento} ${data.numero_documento || ''}`}
        actions={
          <>
            {puedeEditar && (
              <button onClick={() => setOpenContrato(true)} className="btn-ghost">Registrar contrato nuevo</button>
            )}
            <Link to="/clientes" className="btn-secondary">← Clientes</Link>
          </>
        } />

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <div className="card lg:col-span-1">
          <div className="card-header"><h3 className="card-title">Datos generales</h3></div>
          <div className="card-body grid grid-cols-2 gap-3 text-sm">
            <Info label="Razón social" value={data.nombre || '—'} cols={2} />
            {/* El contrato del área del cliente (es de una sola), si el usuario la ve. */}
            {(areasDelCliente(data).length ? areasDelCliente(data) : AREAS_CLIENTE)
              .filter(area => area === 'servicio' ? accesoServicios : accesoProyectos)
              .map(area => {
                const etiqueta = ETIQUETA_AREA[area];
                const arch = data[`archivo_contrato_${area}`];
                // Contratos ya reemplazados del área (el documento no se historiza:
                // el PDF vigente es el único que se conserva).
                const anteriores = (data.contratos_historial || []).filter(h => h.area === area);
                return (
                  <Info key={area} cols={2} label={`Contrato · ${etiqueta}`} value={
                    <span className="text-sm">
                      {formatFecha(data[`contrato_${area}_inicio`])} → {formatFecha(data[`contrato_${area}_fin`])}
                      {arch && (
                        <> · <FileLink archivo={arch} className="text-brand-700 hover:underline inline-flex items-center gap-1">📎 {arch.nombre_original}</FileLink></>
                      )}
                      {anteriores.length > 0 && (
                        <span className="block mt-1 text-[11px] text-slate-500 leading-relaxed">
                          <span className="uppercase tracking-wider text-[10px] text-slate-400">Contratos anteriores</span>
                          {anteriores.map(h => (
                            <span key={h.id} className="block">
                              {formatFecha(h.fecha_inicio)} → {formatFecha(h.fecha_fin)}
                              <span className="text-slate-400"> · reemplazado {formatFecha(h.fecha_reemplazo)}</span>
                              {h.observaciones && <span className="text-slate-400"> · {h.observaciones}</span>}
                            </span>
                          ))}
                        </span>
                      )}
                    </span>
                  } />
                );
              })}
            <Info label="Registro" value={formatFechaHora(data.date_time_registration)} cols={2} />
          </div>
        </div>

        <div className="card lg:col-span-2">
          <div className="card-header"><h3 className="card-title">Contactos</h3></div>
          <div className="card-body grid grid-cols-1 sm:grid-cols-3 gap-3 text-sm">
            {[
              { etiqueta: 'Principal',      key: 'principal' },
              { etiqueta: 'Cobranzas',      key: 'cobranzas' },
              { etiqueta: 'Administrativo', key: 'admin' }
            ].map(({ etiqueta, key }) => {
              const nombre = data[`contacto_${key}_nombre`];
              const correo = data[`contacto_${key}_correo`];
              const tel = data[`contacto_${key}_telefono`];
              const hay = nombre || correo || tel;
              return (
                <div key={key} className="rounded-lg ring-1 ring-slate-100 p-3">
                  <div className="text-[10px] uppercase tracking-wider text-slate-400 mb-1">{etiqueta}</div>
                  {hay ? (
                    <div className="space-y-0.5">
                      {nombre && <div className="font-medium text-slate-800">{nombre}</div>}
                      {correo && <div className="text-xs text-slate-600 break-all">{correo}</div>}
                      {tel && <div className="text-xs text-slate-600 font-mono">{formatTelefono(tel)}</div>}
                    </div>
                  ) : <div className="text-xs text-slate-400">—</div>}
                </div>
              );
            })}
          </div>
        </div>

        {data.archivos?.length > 0 && (
          <div className="card lg:col-span-3">
            <div className="card-header"><h3 className="card-title">Archivos del cliente ({data.archivos.length})</h3></div>
            <div className="card-body grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
              {data.archivos.map(a => (
                <button
                  key={a.id}
                  type="button"
                  onClick={() => abrirPreview(a.archivo)}
                  className="text-left flex items-start gap-2 rounded-md ring-1 ring-slate-100 hover:ring-brand-200 p-2.5 transition"
                >
                  <span className="text-lg leading-none">📎</span>
                  <div className="min-w-0 flex-1">
                    <div className="text-sm text-brand-700 truncate" title={a.archivo?.nombre_original}>{a.archivo?.nombre_original}</div>
                    <div className="flex items-center gap-1.5">
                      <span className={`text-[10px] ${a.area === 'proyecto' ? 'badge-violet' : 'badge-blue'}`}>{a.area === 'proyecto' ? 'Proyectos' : 'Servicios'}</span>
                      {a.descripcion && <span className="text-xs text-slate-500 truncate">{a.descripcion}</span>}
                    </div>
                  </div>
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="card lg:col-span-3">
          <div className="card-header flex items-center justify-between">
            <h3 className="card-title">Edificios / Obras ({data.edificios?.filter(e => e.estado === 1).length || 0})</h3>
            {puedeEditar && <button onClick={abrirNuevoEdificio} className="btn-primary btn-sm">+ Nuevo edificio</button>}
          </div>
          <div className="card-body space-y-3">
            {(!data.edificios || data.edificios.length === 0) && (
              <p className="text-sm text-slate-500">Sin edificios registrados. Crea el primero para poder agregarle ascensores.</p>
            )}
            {data.edificios?.map(ed => (
              <div key={ed.id} className={`rounded-lg ring-1 p-3 ${ed.estado === 1 ? 'ring-slate-200' : 'ring-slate-200 bg-slate-50/70 opacity-75'}`}>
                <div className="flex items-start justify-between gap-2 flex-wrap">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-semibold text-slate-800">{ed.nombre}</span>
                      <span className="text-[10px] px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 ring-1 ring-slate-200">{ed.tipo}</span>
                      {ed.estado !== 1 && (
                        <span className="text-[10px] px-2 py-0.5 rounded-full bg-rose-100 text-rose-700 ring-1 ring-rose-200">Eliminado</span>
                      )}
                    </div>
                    <div className="text-xs text-slate-500">{[ed.direccion, ed.distrito].filter(Boolean).join(' · ') || '—'}</div>
                  </div>
                  <div className="flex items-center gap-3 text-xs shrink-0">
                    {coordsDe(ed) && (
                      <a href={`https://www.google.com/maps/search/?api=1&query=${ed.latitud},${ed.longitud}`} target="_blank" rel="noopener noreferrer" className="text-brand-700 hover:underline">📍 Mapa</a>
                    )}
                    {puedeEditar && ed.estado === 1 && <button onClick={() => abrirEditarEdificio(ed)} className="text-slate-600 hover:underline">Editar</button>}
                    {puedeCambiarEstadoEd && (ed.estado === 1
                      ? <button onClick={() => setEdAEliminar(ed)} className="text-rose-600 hover:underline">Eliminar</button>
                      : <button onClick={() => cambiarEstadoEdificio(ed, 1)} disabled={cambiandoEstadoEd} className="text-emerald-700 hover:underline disabled:opacity-50">Reactivar</button>
                    )}
                  </div>
                </div>
                <div className="mt-2 grid sm:grid-cols-2 gap-2">
                  {(ed.ascensores || []).length === 0 && <p className="text-xs text-slate-400">Sin ascensores en este edificio</p>}
                  {(ed.ascensores || []).map(a => (
                    <Link key={a.id} to={`/ascensores/${a.id}`} state={{ from: `/clientes/${id}`, fromLabel: data.nombre }} className={`block rounded-md ring-1 p-2 transition ${a.estado === 0 ? 'ring-slate-100 bg-slate-50/70 opacity-75 hover:ring-slate-200' : 'ring-slate-100 hover:ring-brand-200'}`}>
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="font-mono text-[11px] text-slate-500">{a.codigo}</div>
                          <div className="text-sm text-slate-800">{a.tipo} · {a.marca} {a.modelo}</div>
                          {a.ubicacion && <div className="text-xs text-slate-500">{a.ubicacion}</div>}
                        </div>
                        {a.estado === 0
                          ? <span className="text-[10px] px-2 py-0.5 rounded-full bg-rose-100 text-rose-700 ring-1 ring-rose-200 shrink-0">{a.fecha_eliminacion ? 'Eliminado' : 'Inactivo'}</span>
                          : <span className={badgeEstado(a.estado_operativo)}>{a.estado_operativo}</span>}
                      </div>
                    </Link>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>

        <SeccionServicios titulo="Servicios pendientes y en curso" data={grupos.enGestion} accent="amber" puedeVerPrecio={puedeVerPrecio} clienteId={id} clienteNombre={data.nombre} mostrarDesglose={mostrarDesglose} />
        <SeccionServicios titulo="Finalizados" data={grupos.finalizados} accent="green" puedeVerPrecio={puedeVerPrecio} clienteId={id} clienteNombre={data.nombre} mostrarDesglose={mostrarDesglose} />

        {puedeVerPrecio && (
          <div className="card lg:col-span-3">
            <div className="card-header"><h3 className="card-title">
              Cotizaciones ({data.cotizaciones?.length || 0})
              {mostrarDesglose && data.cotizaciones?.length > 0 && (() => {
                const nProy = data.cotizaciones.filter(c => c.tipo_servicio?.categoria_funcional === 'PROYECTOS').length;
                return <span className="ml-2 text-xs font-normal text-slate-500">· {nProy} proyecto(s) · {data.cotizaciones.length - nProy} servicio(s)</span>;
              })()}
            </h3></div>
            <div className="card-body">
              {!data.cotizaciones?.length ? <p className="text-sm text-slate-500">Sin cotizaciones</p> : (
                <div className="overflow-x-auto scroll-thin">
                  <table className="table-base">
                    <thead><tr>
                      <ThOrden campo="codigo" orden={ordenCotizaciones}>Código</ThOrden>
                      <ThOrden campo="tipo" orden={ordenCotizaciones}>Tipo</ThOrden>
                      <ThOrden campo="version" orden={ordenCotizaciones}>Última versión</ThOrden>
                      <ThOrden campo="monto" orden={ordenCotizaciones} className="text-right">Monto</ThOrden>
                      <ThOrden campo="estado_version" orden={ordenCotizaciones}>Estado versión</ThOrden>
                      <ThOrden campo="estado_global" orden={ordenCotizaciones}>Estado global</ThOrden>
                    </tr></thead>
                    <tbody className="divide-y divide-slate-100">
                      {cotizaciones.map(c => {
                        const v = c.versiones?.[0];
                        return (
                          <tr key={c.id} className="table-row-hover">
                            <td className="table-td"><Link to={`/cotizaciones/${c.id}`} state={{ from: `/clientes/${id}`, fromLabel: data.nombre }} className="font-mono text-brand-700 hover:underline">{c.codigo}</Link></td>
                            <td className="table-td text-xs">{c.tipo_servicio?.nombre || '—'}</td>
                            <td className="table-td">v{v?.numero_version || c.version_activa}</td>
                            <td className="table-td text-right font-mono text-xs">{formatMonto(v?.monto_total, v?.moneda)}</td>
                            <td className="table-td"><span className={badgeEstado(v?.estado_version)}>{v?.estado_version || '—'}</span></td>
                            <td className="table-td"><span className={badgeEstado(c.estado_global)}>{c.estado_global}</span></td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        )}

        <div className="card lg:col-span-2">
          <div className="card-header"><h3 className="card-title">Emergencias ({data.emergencias?.length || 0})</h3></div>
          <div className="card-body">
            {!data.emergencias?.length ? <p className="text-sm text-slate-500">Sin emergencias</p> : (
              <ul className="space-y-2 max-h-64 overflow-y-auto scroll-thin">
                {data.emergencias.map(e => (
                  <li key={e.id} className="text-xs flex items-start gap-3 border-l-2 border-rose-200 pl-2">
                    <span className="font-mono text-slate-500 shrink-0">{e.ascensor?.codigo}</span>
                    <div className="flex-1">
                      <div className="text-slate-700">{e.motivo}</div>
                      <div className="text-slate-400">{formatFechaHora(e.fecha_reporte)}{e.nivel_urgencia && ` · ${etiquetaUrgencia(e.nivel_urgencia)}`}</div>
                    </div>
                    <span className={badgeEstado(e.estado_emergencia)}>{e.estado_emergencia}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>

        <div className="card lg:col-span-1">
          <div className="card-header"><h3 className="card-title">Mantenimientos ({data.mantenimientos?.length || 0})</h3></div>
          <div className="card-body">
            {!data.mantenimientos?.length ? <p className="text-sm text-slate-500">Sin planes</p> : (
              <ul className="space-y-2">
                {data.mantenimientos.map(m => (
                  <li key={m.id} className="text-xs">
                    <div className="text-slate-700">{(m.ascensores || []).map(a => a.ascensor?.codigo).filter(Boolean).join(', ') || '—'} · {m.tipo_servicio?.nombre}</div>
                    <div className="text-slate-400">{m.tipo_plan === 'eventual' ? 'Eventual' : `${m.frecuencia} (${m.tipo_plan})`} · <span className={badgeEstado(m.estado_plan)}>{m.estado_plan}</span></div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>

        <div className="card lg:col-span-2">
          <div className="card-header"><h3 className="card-title">Entregas ({data.entregas?.length || 0})</h3></div>
          <div className="card-body">
            {!data.entregas?.length ? <p className="text-sm text-slate-500">Sin entregas</p> : (
              <div className="overflow-x-auto scroll-thin">
                <table className="table-base">
                  <thead><tr>
                    <ThOrden campo="fecha" orden={ordenEntregas}>Fecha</ThOrden><ThOrden campo="servicio" orden={ordenEntregas}>Servicio</ThOrden>
                    <ThOrden campo="tipo" orden={ordenEntregas}>Tipo</ThOrden><ThOrden campo="estado" orden={ordenEntregas}>Estado</ThOrden>
                    <ThOrden campo="documentos" orden={ordenEntregas}>Documentos</ThOrden>
                  </tr></thead>
                  <tbody className="divide-y divide-slate-100">
                    {entregas.map(en => (
                      <tr key={en.id}>
                        <td className="table-td text-xs">{formatFecha(en.fecha_entrega)}</td>
                        <td className="table-td font-mono text-xs">{en.servicio?.codigo}</td>
                        <td className="table-td text-xs">{en.tipo_entrega}</td>
                        <td className="table-td"><span className={badgeEstado(en.estado_entrega)}>{en.estado_entrega}</span></td>
                        <td className="table-td"><ArchivosEntrega entrega={en} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>

        {puedeVerPrecio && (
        <div className="card lg:col-span-1">
          <div className="card-header"><h3 className="card-title">Facturas ({data.facturas?.length || 0})</h3></div>
          <div className="card-body">
            {!data.facturas?.length ? <p className="text-sm text-slate-500">Sin facturas</p> : (
              <ul className="space-y-2 max-h-72 overflow-y-auto scroll-thin">
                {data.facturas.map(f => (
                  <li key={f.id} className="text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono">{f.numero_factura}</span>
                      <span className={badgeEstado(f.estado_factura)}>{f.estado_factura}</span>
                    </div>
                    <div className="text-slate-500 flex items-center justify-between mt-0.5">
                      <span>{f.servicio?.codigo} · {formatFecha(f.fecha_emision)}</span>
                      <span className="font-mono">{formatMonto(f.monto)}</span>
                    </div>
                    {/* Comprobante y documentos adicionales (detracción, XML/CDR…), con vista previa. */}
                    <div className="flex flex-wrap gap-1.5 mt-1"><ChipsDocumentosFactura factura={f} /></div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
        )}

        {puedeVerPrecio && (
          <div className="card lg:col-span-2">
            <div className="card-header"><h3 className="card-title">Cobros ({data.cobros?.length || 0})</h3></div>
            <div className="overflow-x-auto scroll-thin">
              <table className="table-base">
                <thead><tr>
                  {/* «Servicio» solo trae el enlace «Ver» al cobro: no hay dato que ordenar. */}
                  <ThOrden>Servicio</ThOrden>
                  <ThOrden campo="monto" orden={ordenCobros}>Monto</ThOrden>
                  <ThOrden campo="abonado" orden={ordenCobros}>Abonado</ThOrden>
                  <ThOrden campo="saldo" orden={ordenCobros}>Saldo</ThOrden>
                  <ThOrden campo="estado" orden={ordenCobros}>Estado</ThOrden>
                </tr></thead>
                <tbody className="divide-y divide-slate-100">
                  {data.cobros?.length === 0 && <tr><td colSpan="5" className="table-td text-center text-slate-400 py-6">Sin cobros</td></tr>}
                  {cobros?.map(c => (
                    <tr key={c.id} className="table-row-hover">
                      <td className="table-td"><Link to={`/cobros/${c.id}`} state={{ from: `/clientes/${id}`, fromLabel: data.nombre }} className="text-brand-700 hover:underline text-xs">Ver</Link></td>
                      <td className="table-td font-mono">{formatMonto(c.monto_total, c.moneda)}</td>
                      <td className="table-td font-mono text-emerald-700">{formatMonto(c.total_abonado, c.moneda)}</td>
                      <td className="table-td font-mono text-rose-700">{formatMonto(c.saldo_pendiente, c.moneda)}</td>
                      <td className="table-td"><span className={badgeEstado(c.estado_cobro)}>{c.estado_cobro}</span></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        <div className="card lg:col-span-1">
          <div className="card-header"><h3 className="card-title">Documentos ({data.documentos?.length || 0})</h3></div>
          <div className="card-body">
            {!data.documentos?.length ? <p className="text-sm text-slate-500">Sin documentos</p> : (
              <ul className="space-y-2 max-h-72 overflow-y-auto scroll-thin">
                {data.documentos.map(d => (
                  <li key={d.id} className="text-xs">
                    <FileLink archivo={d} className="text-brand-700 hover:underline truncate block text-left">{d.nombre_original}</FileLink>
                    <div className="text-slate-400">{formatFechaHora(d.fecha_subida)} · {d.mime_type}</div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>

        <div className="card lg:col-span-3">
          <div className="card-header"><h3 className="card-title">Historial reciente</h3></div>
          <ul className="card-body space-y-3 max-h-96 overflow-y-auto scroll-thin">
            {data.historial?.length === 0 && <p className="text-sm text-slate-500">Sin eventos</p>}
            {data.historial?.map(h => (
              <li key={h.id} className="flex gap-3 text-sm">
                <span className="h-2 w-2 rounded-full bg-brand-400 mt-1.5 shrink-0" />
                <div className="min-w-0">
                  <div className="text-slate-700">{h.descripcion}</div>
                  <div className="text-xs text-slate-400">{formatFechaHora(h.fecha_evento)} · {h.tipo_evento}</div>
                </div>
              </li>
            ))}
          </ul>
        </div>
      </div>

      <ConfirmarEliminacion
        open={!!edAEliminar}
        onClose={() => setEdAEliminar(null)}
        titulo="Eliminar edificio / obra"
        palabraClave="ELIMINAR"
        textoBoton="Eliminar edificio"
        onConfirmar={() => cambiarEstadoEdificio(edAEliminar, 0)}
        descripcion={edAEliminar && <ImpactoEliminacionEdificio edificio={edAEliminar} />}
      />

      <Modal open={openEd} onClose={() => setOpenEd(false)} title={edId ? 'Editar edificio / obra' : 'Nuevo edificio / obra'} size="lg"
        footer={<>
          <button className="btn-secondary" onClick={() => setOpenEd(false)} disabled={savingEd}>Cancelar</button>
          <button className="btn-primary" type="submit" form="edificio-form" disabled={savingEd}>{savingEd ? 'Guardando…' : 'Guardar'}</button>
        </>}>
        <EdificioForm formId="edificio-form" value={edForm} onChange={setEdForm} onSubmit={guardarEdificio}
          tipos={tiposEdificio} distritos={distritos} />
      </Modal>

      <ContratoNuevoModal
        cliente={openContrato ? data : null}
        onClose={() => setOpenContrato(false)}
        onSaved={() => { setOpenContrato(false); cargar(); }}
      />
    </>
  );
}

function SeccionServicios({ titulo, data, accent, puedeVerPrecio, clienteId, clienteNombre, mostrarDesglose }) {
  const colors = { amber: 'border-amber-300', green: 'border-emerald-300' };
  const { filas, orden } = useOrdenLocal(data, {
    ascensor: s => resumenAscensores(s),
    tipo: 'tipo_servicio.nombre',
    fecha: fechaHoraProgramada,
    tecnicos: s => s.asignaciones?.map(a => a.tecnico?.nombre).join(', '),
    estado: 'estado_servicio',
    // El mismo importe que pinta la celda (mensual del plan en sus visitas).
    precio: precioOrdenServicio
  });
  const nProyectos = data.filter(s => s.tipo_registro === 'proyecto').length;
  const nServicios = data.length - nProyectos;
  return (
    <div className="card lg:col-span-3">
      <div className={`card-header border-l-4 ${colors[accent] || 'border-slate-300'}`}>
        <h3 className="card-title">
          {titulo} ({data.length})
          {mostrarDesglose && data.length > 0 && (
            <span className="ml-2 text-xs font-normal text-slate-500">· {nProyectos} proyecto(s) · {nServicios} servicio(s)</span>
          )}
        </h3>
      </div>
      {data.length === 0 ? (
        <div className="card-body text-sm text-slate-500">Sin servicios en esta categoría</div>
      ) : (
        <div className="overflow-x-auto scroll-thin">
          <table className="table-base">
            <thead><tr>
              <ThOrden campo="codigo" orden={orden}>Código</ThOrden>
              <ThOrden campo="titulo" orden={orden}>Título</ThOrden>
              <ThOrden campo="ascensor" orden={orden}>Ascensor</ThOrden>
              <ThOrden campo="tipo" orden={orden}>Tipo</ThOrden>
              <ThOrden campo="fecha" orden={orden}>Fecha</ThOrden>
              <ThOrden campo="tecnicos" orden={orden}>Técnicos</ThOrden>
              <ThOrden campo="estado" orden={orden}>Estado</ThOrden>
              {puedeVerPrecio && <ThOrden campo="precio" orden={orden} className="text-right">Precio</ThOrden>}
            </tr></thead>
            <tbody className="divide-y divide-slate-100">
              {filas.map(s => (
                <tr key={s.id} className="table-row-hover">
                  <td className="table-td"><Link to={`/servicios/${s.id}`} state={{ from: `/clientes/${clienteId}`, fromLabel: clienteNombre }} className="font-mono text-xs text-brand-700 hover:underline">{s.codigo}</Link></td>
                  <td className="table-td">{s.titulo}</td>
                  <td className="table-td text-xs" title={codigosAscensores(s).join(', ')}>
                    <div className="font-mono">{resumenAscensores(s)}</div>
                    {s.ascensores?.[0]?.ascensor?.edificio?.nombre && (
                      <div className="text-[11px] text-slate-400">{s.ascensores[0].ascensor.edificio.nombre}</div>
                    )}
                  </td>
                  <td className="table-td text-xs">{s.tipo_servicio?.nombre}</td>
                  <td className="table-td text-xs">{formatFecha(s.fecha_programada)} {s.hora_programada || ''}</td>
                  <td className="table-td text-xs">{s.asignaciones?.map(a => a.tecnico?.nombre).join(', ') || '—'}</td>
                  <td className="table-td"><span className={badgeEstado(s.estado_servicio)}>{s.estado_servicio}</span></td>
                  {/* Visita de plan: el mensual del plan, no su precio_interno (0). */}
                  {puedeVerPrecio && <td className="table-td text-right font-mono"><PrecioServicio servicio={s} /></td>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function Info({ label, value, cols = 1 }) {
  return (
    <div className={`min-w-0 ${cols === 2 ? 'col-span-2' : ''}`}>
      <div className="text-[10px] uppercase tracking-wider text-slate-400">{label}</div>
      <div className="text-slate-800 text-sm break-words [overflow-wrap:anywhere]">{value}</div>
    </div>
  );
}
