import { useEffect, useState } from 'react';
import { Link, useLocation, useParams } from 'react-router-dom';
import { ascensoresService, tiposAscensorService, tiposServicioService } from '../services';
import PageHeader from '../components/common/PageHeader.jsx';
import Loader from '../components/common/Loader.jsx';
import Modal from '../components/common/Modal.jsx';
import { FileLink } from '../components/common/FilePreview.jsx';
import { ArchivosEntrega, documentosDeEntrega } from '../components/entregas/DocumentosEntrega.jsx';
import { useToast } from '../components/common/Toast.jsx';
import ThOrden from '../components/common/ThOrden.jsx';
import { useOrdenLocal } from '../hooks/useOrdenTabla.js';
import { formatFecha, formatFechaHora, badgeEstado, formatMonto, hoyISO, nombreEdificio, nombreCliente } from '../utils/formatters.js';
import { etiquetaUrgencia } from '../utils/urgenciaAtencion.js';
import { generarFichaAscensorPDF } from '../utils/pdfReport.js';
import { precioMensualDelPlan } from '../utils/planMantenimiento.js';
import { useAuth } from '../features/auth/AuthContext.jsx';
import AscensorForm, { ascensorToForm } from '../components/ascensores/AscensorForm.jsx';
import FichaTecnicaAscensor from '../components/ascensores/FichaTecnicaAscensor.jsx';
import { ChipsDocumentosFactura } from '../components/facturas/DocumentosFactura.jsx';

export default function AscensorHistorial() {
  const { id } = useParams();
  const location = useLocation();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [exportandoPdf, setExportandoPdf] = useState(false);
  const { puedeVerPrecio, esSuperAdmin, esAdmin, esCoordinador } = useAuth();
  const puedeEditar = esSuperAdmin || esAdmin || esCoordinador;
  const toast = useToast();
  const backTo = location.state?.from || '/ascensores';
  const backLabel = location.state?.fromLabel ? `← ${location.state.fromLabel}` : '← Ascensores';

  // Edición del ascensor (reutiliza el mismo AscensorForm del listado).
  const [tiposAscensor, setTiposAscensor] = useState([]);
  const [tiposServicio, setTiposServicio] = useState([]);
  const [openEdit, setOpenEdit] = useState(false);
  const [editForm, setEditForm] = useState(null);
  const [savingEdit, setSavingEdit] = useState(false);

  const cargar = () => ascensoresService.historial(id).then(setData);
  useEffect(() => {
    cargar().finally(() => setLoading(false));
    if (puedeEditar) {
      tiposAscensorService.list().then(setTiposAscensor).catch(() => setTiposAscensor([]));
      tiposServicioService.list().then(setTiposServicio).catch(() => setTiposServicio([]));
    }
  }, [id]);

  const abrirEdit = async () => {
    try {
      const full = await ascensoresService.get(id);
      setEditForm(ascensorToForm(full));
      setOpenEdit(true);
    } catch { toast.error('No se pudo cargar el ascensor'); }
  };

  const guardarEdit = async () => {
    if (savingEdit) return;
    setSavingEdit(true);
    try {
      await ascensoresService.update(id, editForm);
      toast.success('Ascensor actualizado');
      setOpenEdit(false);
      await cargar();
    } catch (err) { toast.error(err.response?.data?.error || 'Error al guardar'); }
    finally { setSavingEdit(false); }
  };

  // Antes de los return tempranos: es un hook.
  const { filas: serviciosOrdenados, orden: ordenServicios } = useOrdenLocal(data?.servicios, {
    tipo: 'tipo_servicio.nombre',
    fecha: 'fecha_programada',
    tecnicos: s => s.asignaciones?.map(a => a.tecnico?.nombre).join(', '),
    estado: 'estado_servicio',
    precio: precioOrdenServicio
  });

  if (loading) return <Loader />;
  if (!data) return <p>Ascensor no encontrado</p>;

  const { ascensor, servicios, emergencias, mantenimientos, entregas, facturas, guias, evidencias, historial } = data;

  const exportarPdf = async () => {
    if (exportandoPdf) return;
    setExportandoPdf(true);
    try {
      const fechaHora = formatFechaHora(new Date());
      const codigoSeguro = String(ascensor.codigo || 'ascensor').replace(/[^\w-]+/g, '_');
      const fechaArchivo = hoyISO();
      await generarFichaAscensorPDF({
        ascensor,
        fechaHora,
        nombreArchivo: `Ficha_${codigoSeguro}_${fechaArchivo}.pdf`
      });
      toast.success('PDF descargado');
    } catch (err) {
      console.error(err);
      toast.error('Error al generar el PDF');
    } finally {
      setExportandoPdf(false);
    }
  };

  return (
    <>
      <PageHeader title={`Ascensor ${ascensor.codigo}`}
        subtitle={`${ascensor.tipo} · ${ascensor.marca} ${ascensor.modelo} · ${nombreEdificio(ascensor.edificio)} · ${nombreCliente(ascensor.edificio?.cliente)}`}
        actions={
          <>
            {puedeEditar && <button onClick={abrirEdit} className="btn-secondary">Editar</button>}
            <button onClick={exportarPdf} disabled={exportandoPdf} className="btn-primary">
              {exportandoPdf ? 'Generando…' : 'Exportar PDF'}
            </button>
            <Link to={backTo} className="btn-secondary">{backLabel}</Link>
          </>
        } />

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <FichaTecnicaAscensor ascensor={ascensor} />

        <div className="card lg:col-span-2">
          <div className="card-header"><h3 className="card-title">Servicios ({servicios.length})</h3></div>
          <div className="overflow-x-auto scroll-thin">
            <table className="table-base">
              <thead><tr>
                <ThOrden campo="codigo" orden={ordenServicios}>Código</ThOrden><ThOrden campo="tipo" orden={ordenServicios}>Tipo</ThOrden>
                <ThOrden campo="fecha" orden={ordenServicios}>Fecha</ThOrden><ThOrden campo="tecnicos" orden={ordenServicios}>Técnicos</ThOrden>
                <ThOrden campo="estado" orden={ordenServicios}>Estado</ThOrden>{puedeVerPrecio && <ThOrden campo="precio" orden={ordenServicios} className="text-right">Precio</ThOrden>}
              </tr></thead>
              <tbody className="divide-y divide-slate-100">
                {servicios.length === 0 && <tr><td colSpan="6" className="table-td text-center text-slate-400 py-4">Sin servicios</td></tr>}
                {serviciosOrdenados.map(s => (
                  <tr key={s.id} className="table-row-hover">
                    <td className="table-td"><Link to={`/servicios/${s.id}`} className="font-mono text-xs text-brand-700">{s.codigo}</Link></td>
                    <td className="table-td text-xs">{s.tipo_servicio?.nombre}</td>
                    <td className="table-td text-xs">{formatFecha(s.fecha_programada)}</td>
                    <td className="table-td text-xs">{s.asignaciones?.map(a => a.tecnico?.nombre).join(', ') || '—'}</td>
                    <td className="table-td"><span className={badgeEstado(s.estado_servicio)}>{s.estado_servicio}</span></td>
                    {puedeVerPrecio && <td className="table-td text-right font-mono"><PrecioServicio s={s} /></td>}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <Bloque titulo={`Emergencias (${emergencias.length})`} vacio="Sin emergencias" count={emergencias.length}>
          <ul className="space-y-2 max-h-64 overflow-y-auto scroll-thin">
            {emergencias.map(e => (
              <li key={e.id} className="text-xs border-l-2 border-rose-200 pl-2">
                <div className="text-slate-700">{e.motivo}</div>
                <div className="text-slate-400 flex items-center justify-between mt-0.5">
                  <span>{formatFechaHora(e.fecha_reporte)}{e.nivel_urgencia && ` · ${etiquetaUrgencia(e.nivel_urgencia)}`}</span>
                  <span className={badgeEstado(e.estado_emergencia)}>{e.estado_emergencia}</span>
                </div>
                {e.servicio?.codigo && <span className="font-mono text-slate-500">{e.servicio.codigo}</span>}
              </li>
            ))}
          </ul>
        </Bloque>

        <Bloque titulo={`Mantenimientos (${mantenimientos.length})`} vacio="Sin planes" count={mantenimientos.length}>
          <ul className="space-y-2 max-h-64 overflow-y-auto scroll-thin">
            {mantenimientos.map(m => (
              <li key={m.id} className="text-xs border-l-2 border-emerald-200 pl-2">
                <div className="text-slate-700">{m.tipo_servicio?.nombre}</div>
                <div className="text-slate-400">{m.tipo_plan === 'eventual' ? 'Eventual' : `${m.frecuencia} (${m.tipo_plan})`} · Inicio {formatFecha(m.fecha_inicio)}</div>
                <span className={badgeEstado(m.estado_plan)}>{m.estado_plan}</span>
              </li>
            ))}
          </ul>
        </Bloque>

        <Bloque titulo={`Entregas (${entregas.length})`} vacio="Sin entregas" count={entregas.length}>
          <ul className="space-y-2 max-h-64 overflow-y-auto scroll-thin">
            {entregas.map(en => (
              <li key={en.id} className="text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-slate-500">{en.servicio?.codigo}</span>
                  <span className={badgeEstado(en.estado_entrega)}>{en.estado_entrega}</span>
                </div>
                <div className="text-slate-700">{en.tipo_entrega}</div>
                <div className="text-slate-400">{formatFecha(en.fecha_entrega)}</div>
                {documentosDeEntrega(en).length > 0 && <ArchivosEntrega entrega={en} className="text-brand-700 hover:underline" />}
              </li>
            ))}
          </ul>
        </Bloque>

        {puedeVerPrecio && (
        <Bloque titulo={`Facturas (${facturas.length})`} vacio="Sin facturas" count={facturas.length}>
          <ul className="space-y-2 max-h-64 overflow-y-auto scroll-thin">
            {facturas.map(f => (
              <li key={f.id} className="text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono">{f.numero_factura}</span>
                  <span className={badgeEstado(f.estado_factura)}>{f.estado_factura}</span>
                </div>
                <div className="text-slate-500 flex items-center justify-between">
                  <span>{f.servicio?.codigo} · {formatFecha(f.fecha_emision)}</span>
                  <span className="font-mono">{formatMonto(f.monto)}</span>
                </div>
                {/* Comprobante y documentos adicionales (detracción, XML/CDR…), con vista previa. */}
                <div className="flex flex-wrap gap-1.5 mt-1"><ChipsDocumentosFactura factura={f} /></div>
              </li>
            ))}
          </ul>
        </Bloque>
        )}

        <Bloque titulo={`Guías (${guias.length})`} vacio="Sin guías" count={guias.length}>
          <ul className="space-y-2 max-h-64 overflow-y-auto scroll-thin">
            {guias.map(g => (
              <li key={g.id} className="text-xs">
                <div className="font-medium">Guía {g.codigo_guia || '—'} · <span className="font-mono text-slate-500">{g.servicio?.codigo}</span></div>
                <div className="text-slate-400">{formatFechaHora(g.fecha_carga)} · {g.tecnico?.nombre || g.usuario_registro?.nombres}</div>
                {g.archivo && <FileLink archivo={g.archivo}>Ver archivo</FileLink>}
              </li>
            ))}
          </ul>
        </Bloque>

        <Bloque titulo={`Evidencias (${evidencias.length})`} vacio="Sin evidencias" count={evidencias.length}>
          <ul className="space-y-2 max-h-64 overflow-y-auto scroll-thin">
            {evidencias.map(ev => (
              <li key={ev.id} className="text-xs">
                <div className="font-medium">{ev.tipo_evidencia} · <span className="font-mono text-slate-500">{ev.servicio?.codigo}</span></div>
                <div className="text-slate-400">{formatFechaHora(ev.fecha_carga)} · {ev.tecnico?.nombre || ev.usuario_registro?.nombres}</div>
                {ev.descripcion && <p className="text-slate-600">{ev.descripcion}</p>}
                {ev.archivo && <FileLink archivo={ev.archivo}>Ver archivo</FileLink>}
              </li>
            ))}
          </ul>
        </Bloque>

        <div className="card lg:col-span-3">
          <div className="card-header"><h3 className="card-title">Línea de tiempo</h3></div>
          <ol className="card-body space-y-3 max-h-96 overflow-y-auto scroll-thin">
            {historial.length === 0 && <p className="text-sm text-slate-500">Sin eventos</p>}
            {historial.map(h => (
              <li key={h.id} className="flex gap-3 text-sm">
                <span className="h-2 w-2 rounded-full bg-brand-400 mt-1.5 shrink-0" />
                <div className="flex-1">
                  <div className="text-slate-700">{h.descripcion}</div>
                  <div className="text-xs text-slate-400">{formatFechaHora(h.fecha_evento)} · {h.tipo_evento}</div>
                </div>
              </li>
            ))}
          </ol>
        </div>
      </div>

      {puedeEditar && (
        <Modal open={openEdit} onClose={() => setOpenEdit(false)} title={`Editar ascensor ${ascensor.codigo}`} size="lg"
          footer={<>
            <button className="btn-secondary" onClick={() => setOpenEdit(false)} disabled={savingEdit}>Cancelar</button>
            <button className="btn-primary" type="submit" form="ascensor-edit-form" disabled={savingEdit}>{savingEdit ? 'Guardando…' : 'Guardar'}</button>
          </>}>
          {editForm && (
            <AscensorForm
              formId="ascensor-edit-form"
              value={editForm}
              onChange={setEditForm}
              onSubmit={guardarEdit}
              tipos={tiposAscensor}
              tiposServicio={tiposServicio}
            />
          )}
        </Modal>
      )}
    </>
  );
}

// Valor de orden de la columna Precio: el mismo importe que pinta
// PrecioServicio («Sin costo» cuenta como 0).
function precioOrdenServicio(s) {
  if (s.sin_cobro === 1) return 0;
  return precioMensualDelPlan(s)?.monto ?? s.precio_interno;
}

// Visita de plan: el importe es el mensual del plan (cubre todas las visitas
// del mes), no un precio propio de esta fila.
function PrecioServicio({ s }) {
  if (s.sin_cobro === 1) return <span className="text-xs text-slate-500 font-sans">Sin costo</span>;
  const plan = precioMensualDelPlan(s);
  if (!plan) return formatMonto(s.precio_interno, s.moneda);
  return (
    <span title="Importe mensual del plan: cubre todas las visitas del mes y se factura una sola vez">
      {formatMonto(plan.monto, plan.moneda)}
      <span className="block text-[10px] text-slate-400 font-sans">al mes · plan</span>
    </span>
  );
}

function Bloque({ titulo, vacio, children, count }) {
  return (
    <div className="card">
      <div className="card-header"><h3 className="card-title">{titulo}</h3></div>
      <div className="card-body">
        {(count === 0) ? <p className="text-sm text-slate-500">{vacio}</p> : children}
      </div>
    </div>
  );
}

function Info({ label, value, cols = 1 }) {
  return (
    <div className={cols === 2 ? 'col-span-2' : ''}>
      <div className="text-[10px] uppercase tracking-wider text-slate-400">{label}</div>
      <div className="text-slate-800 text-sm">{value || '—'}</div>
    </div>
  );
}
