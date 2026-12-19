import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  cotizacionesService,
  clientesService,
  edificiosService,
  ascensoresService,
  tiposServicioService,
  configuracionService,
  cuentasBancariasService,
  empresasEmisorasService,
  assetUrl
} from '../services';
import PageHeader from '../components/common/PageHeader.jsx';
import Loader from '../components/common/Loader.jsx';
import Modal from '../components/common/Modal.jsx';
import ConfirmarEliminacion from '../components/common/ConfirmarEliminacion.jsx';
import EmptyState from '../components/common/EmptyState.jsx';
import Pagination, { usePaginatedList } from '../components/common/Pagination.jsx';
import ThOrden from '../components/common/ThOrden.jsx';
import EmpresaEmisoraCelda, { AYUDA_EMPRESA_EMISORA } from '../components/common/EmpresaEmisoraCelda.jsx';
import FiltroEmpresaEmisora from '../components/common/FiltroEmpresaEmisora.jsx';
import { useEmpresasEmisorasFiltro } from '../hooks/useEmpresasEmisorasFiltro.js';
import PadreTabs from '../components/common/PadreTabs.jsx';
import { useToast } from '../components/common/Toast.jsx';
import BarraProgresoCarga from '../components/common/BarraProgresoCarga.jsx';
import useCargaArchivos from '../hooks/useCargaArchivos.js';
import { useAuth } from '../features/auth/AuthContext.jsx';
import ClienteAutocomplete from '../components/common/ClienteAutocomplete.jsx';
import Combobox from '../components/common/Combobox.jsx';
import DateRangePicker from '../components/common/DateRangePicker.jsx';
import { badgeEstado, formatMonto, formatFecha, nombreEdificioDeAscensores, clientesConEdificios, hoyISO } from '../utils/formatters.js';
import { usePersistentState } from '../utils/usePersistentState.js';
import CuotasEditor, { planCuotasInicial, planCuotasDesdeServidor, planParaPayload } from '../components/cotizaciones/CuotasEditor.jsx';
import ItemsCotizacionEditor, { itemVacio, itemDesdeServidor, itemsParaPayload, calcImporte } from '../components/cotizaciones/ItemsCotizacionEditor.jsx';
import { ESTADO_GLOBAL_ANULADO, rangoEsPorFechaAceptacion } from '../utils/estadoCotizacion.js';
import { MODO_IGV_MAS, modoIgvDeVersion, camposModoIgv, calcularTotalesCotizacion } from '../utils/igvCotizacion.js';
import { SelectorModoIgv, ResumenTotales } from '../components/cotizaciones/IgvCotizacion.jsx';
import SelectorEmpresaEmisora, { empresaPredeterminada } from '../components/cotizaciones/SelectorEmpresaEmisora.jsx';
import { cuentasDeEmpresa, seleccionDeEmpresa } from '../utils/cuentasEmpresa.js';

// La LISTA de estados del filtro no se declara aquí: se pide al backend
// (/cotizaciones/catalogos), que es quien los escribe. Duplicarla en un literal
// fue lo que dejó el filtro ofreciendo valores que la BD no tenía.

// --- Filtro por mes -------------------------------------------------------
// El mes NO es un parámetro propio del backend: es un atajo que rellena el
// mismo rango desde/hasta (día 1 → último día). Así la lista se sigue pidiendo
// con un único criterio de fecha y el calendario de rango refleja lo elegido.
const mesARango = (mes) => {
  if (!mes) return { desde: '', hasta: '' };
  const [y, m] = mes.split('-').map(Number);
  if (!y || !m) return { desde: '', hasta: '' };
  const ultimo = new Date(y, m, 0).getDate(); // día 0 del mes siguiente = último del mes
  const mm = String(m).padStart(2, '0');
  return { desde: `${y}-${mm}-01`, hasta: `${y}-${mm}-${String(ultimo).padStart(2, '0')}` };
};

// Mes que representa el rango actual, o '' si el rango no es un mes completo
// (p.ej. lo ajustaron a mano en el calendario).
const rangoAMes = (desde, hasta) => {
  if (!desde || !hasta) return '';
  const mes = desde.slice(0, 7);
  const r = mesARango(mes);
  return r.desde === desde && r.hasta === hasta ? mes : '';
};

const ascensorVacio = (modo = 'existente') => ({
  modo, // 'existente' | 'nuevo'
  id_ascensor: '',
  // Un ascensor nuevo se instala en un edificio del cliente (id_edificio).
  ascensor_nuevo: { id_edificio: '', ubicacion: '', pisos: '', capacidad: '', marca: '', modelo: '', descripcion: '' }
});

const formInicial = (preset = {}) => ({
  id_cliente: preset.id_cliente || '',
  id_lead: preset.id_lead || null,
  ascensores: [ascensorVacio()],
  // id_tipo_servicio = PADRE; id_subtipo_servicio = subtipo elegido dentro del padre.
  // El preset (p.ej. desde un lead) trae el subtipo solicitado.
  id_tipo_servicio: '',
  id_subtipo_servicio: preset.id_subtipo_servicio || preset.id_tipo_servicio || '',
  descripcion: '',
  // Razón social / RUC con que se emite el PDF. Vacío = se completa con la
  // empresa predeterminada al abrir el modal (ver efecto en Cotizaciones).
  id_empresa_emisora: '',
  moneda: 'PEN',
  observaciones: '',
  // Texto libre de la garantía ofrecida. Sale en el PDF como "Garantía: …".
  garantia: '',
  // Más IGV / IGV incluido / Sin IGV (ver utils/igvCotizacion.js).
  modo_igv: MODO_IGV_MAS,
  // Ids de las cuentas bancarias a adjuntar en el PDF, siempre dentro de las
  // de la empresa emisora. null = todas las de la empresa (por defecto y al
  // cambiar de empresa). Ver utils/cuentasEmpresa.js.
  cuentas_pdf: null,
  items: [itemVacio()],
  cuotas: planCuotasInicial(),
  archivos: [],
  // Observaciones técnicas de origen (si la cotización se jaló desde el panel de
  // un servicio). Se mandan al crear para que el backend las marque como
  // cotizadas dentro de la misma transacción.
  ids_observaciones: preset.ids_observaciones || [],
  // Cotización de "cobro sobre servicio existente" (emergencia ya atendida). Si
  // viene id_emergencia, el backend fija el servicio y al aprobar NO crea servicio
  // nuevo: solo genera el cobro. `_codigo_servicio_cobro` es solo para el aviso.
  id_emergencia: preset.id_emergencia || null,
  id_servicio_cobro: preset.id_servicio_cobro || null,
  _codigo_servicio_cobro: preset._codigo_servicio_cobro || null
});

// Código(s) del/los ascensor(es) de una cotización. Los existentes traen `codigo`;
// los que la cotización describe como "nuevos" (a instalar) aún no tienen código,
// se cuentan aparte para mostrarlos como "N nuevo(s)".
function ascensoresCotizacion(c) {
  const rows = c?.ascensores || [];
  const codigos = rows.map(a => a.ascensor?.codigo).filter(Boolean);
  const nuevos = rows.filter(a => !a.ascensor && a.ascensor_nuevo).length;
  return { codigos, nuevos };
}

// Tipo de la cotización en dos niveles: el tipo PADRE arriba y el subtipo debajo
// en letra más pequeña. Si el subtipo falta o se llama igual que el padre, solo
// se muestra una línea.
function TipoServicioCelda({ cotizacion }) {
  const padre = cotizacion?.tipo_servicio?.nombre;
  const subtipo = cotizacion?.subtipo_servicio?.nombre;
  if (!padre && !subtipo) return <span className="text-carbon-400">—</span>;
  const mostrarSubtipo = subtipo && subtipo !== padre;
  return (
    <div className="leading-tight">
      <div className="text-carbon-800">{padre || subtipo}</div>
      {padre && mostrarSubtipo && <div className="text-xs text-carbon-500 mt-0.5">{subtipo}</div>}
    </div>
  );
}

export default function Cotizaciones() {
  const [clientes, setClientes] = useState([]);
  const [ascensores, setAscensores] = useState([]);
  // Todos los edificios/obras: solo se usan para que el buscador de cliente
  // matchee por nombre de edificio (ver `clientesBuscables`).
  const [edificios, setEdificios] = useState([]);
  const [edificiosCliente, setEdificiosCliente] = useState([]);
  const [tipos, setTipos] = useState([]);
  const [cuentas, setCuentas] = useState([]);
  const [empresas, setEmpresas] = useState([]);
  const [igvTasa, setIgvTasa] = useState(0.18);
  // Filtros persistidos: siguen activos al abrir una cotización y volver.
  // `numero`: N.º de cotización; el backend lo compara exacto contra el
  // correlativo ("393" → COT-AAAA-000393), ver utils/codigoCotizacion.js.
  // `id_empresa_emisora`: empresa de la versión que muestra la fila.
  const [filtros, setFiltros] = usePersistentState('cotizaciones:filtros', { q: '', numero: '', estado_global: '', id_cliente: '', id_ascensor: '', id_tipo_servicio: '', id_empresa_emisora: '', desde: '', hasta: '', incluir_anuladas: '' });
  // Catálogo del filtro: activas + eliminadas que siguen en alguna cotización
  // (`empresas`, en cambio, son solo las activas que ofrece el formulario).
  const empresasFiltro = useEmpresasEmisorasFiltro();
  // Estados posibles según el backend (SSoT). Se cargan una vez al montar.
  const [estadosGlobales, setEstadosGlobales] = useState([]);
  // Filtros "virtuales" (p.ej. 'Aprobadas' = todas las aceptadas, incluidas las
  // que ya pasaron a ejecución). También vienen del backend para no duplicarlos.
  const [filtrosGlobales, setFiltrosGlobales] = useState([]);
  // Etiquetas con las que se pinta un estado REAL cuyo filtro arrastra las
  // fases posteriores (p.ej. 'Terminado' trae también los que están en cobro o
  // facturación). Vienen del backend, que es quien hace esa expansión.
  const [etiquetasGlobales, setEtiquetasGlobales] = useState({});
  const [open, setOpen] = useState(false);
  // Sección "Cuentas bancarias en el PDF" del modal: colapsada por defecto.
  const [cuentasAbiertas, setCuentasAbiertas] = useState(false);
  const [form, setForm] = useState(formInicial);
  // Código de la cotización origen cuando el modal se abre en modo "duplicar".
  const [duplicandoDe, setDuplicandoDe] = useState(null);
  const [saving, setSaving] = useState(false);
  const cargaAdjuntos = useCargaArchivos();
  const subiendoAdjuntos = cargaAdjuntos.subiendo;
  // Foto de ítem: una carga a la vez; el índice dice a qué ítem va.
  const cargaFotoItem = useCargaArchivos();
  const { esSuperAdmin, esAdmin, accesoServicios, accesoProyectos } = useAuth();
  const puedeCrear = esSuperAdmin || esAdmin;
  const [aEliminar, setAEliminar] = useState(null);
  const [exportando, setExportando] = useState(false);
  const toast = useToast();

  const [searchParams, setSearchParams] = useSearchParams();

  const { data, loading, total, page, pageSize, totalPages, setPage, setPageSize, recargar, orden } =
    usePaginatedList(cotizacionesService.paginate, filtros, { initialPageSize: 25, persistKey: 'cotizaciones' });

  // Abre modal automáticamente si llega ?nuevo=1, con preselección del lead/cliente.
  // Si además viene ?observaciones=, lo maneja el efecto de abajo (que necesita
  // resolverlas contra el backend antes de armar el formulario).
  useEffect(() => {
    if (searchParams.get('observaciones') || searchParams.get('emergencia')) return;
    if (searchParams.get('nuevo') === '1' && puedeCrear) {
      setForm({
        ...formInicial({
          id_cliente: searchParams.get('id_cliente') || '',
          id_lead: searchParams.get('id_lead') ? Number(searchParams.get('id_lead')) : null,
          id_tipo_servicio: searchParams.get('id_tipo_servicio') || ''
        }),
        cuentas_pdf: null
      });
      setOpen(true);
      // limpia los params para que recargar la página no reabra el modal
      const next = new URLSearchParams(searchParams);
      ['nuevo', 'id_cliente', 'id_lead', 'id_tipo_servicio'].forEach(k => next.delete(k));
      setSearchParams(next, { replace: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams, puedeCrear]);

  // Abre el modal prellenado desde observaciones técnicas (?observaciones=1,2,3),
  // jaladas desde el panel de observaciones de un servicio. El backend resuelve
  // cliente, ascensores del servicio origen y un ítem (texto + foto) por
  // observación. El subtipo lo elige el admin: la observación no lo guarda.
  useEffect(() => {
    const idsParam = searchParams.get('observaciones');
    if (!idsParam || !puedeCrear) return;
    const ids = idsParam.split(',').map(Number).filter(n => Number.isInteger(n) && n > 0);
    if (ids.length === 0) return;

    // Limpia los params de entrada: el prellenado ocurre una sola vez.
    const next = new URLSearchParams(searchParams);
    ['nuevo', 'observaciones'].forEach(k => next.delete(k));
    setSearchParams(next, { replace: true });

    cotizacionesService.desdeObservaciones(ids)
      .then(prefill => {
        setForm({
          ...formInicial({
            id_cliente: String(prefill.id_cliente || ''),
            ids_observaciones: prefill.items.map(it => it.id_observacion)
          }),
          cuentas_pdf: null,
          // Si el servicio cubre un solo ascensor se preselecciona; con varios se
          // deja vacío para que el admin elija cuál se cotiza.
          ascensores: prefill.ascensores.length === 1
            ? [{ ...ascensorVacio(), id_ascensor: String(prefill.ascensores[0].id) }]
            : [ascensorVacio()],
          descripcion: `Observaciones técnicas del servicio ${prefill.codigo_servicio}`,
          items: prefill.items.map(it => ({
            ...itemVacio(),
            descripcion: it.descripcion,
            id_archivo: it.id_archivo,
            archivo: it.archivo
          }))
        });
        setOpen(true);
        if (prefill.ascensores.length > 1) {
          toast.info('El servicio cubre varios ascensores: elige cuál se cotiza.');
        }
      })
      .catch(err => toast.error(err.response?.data?.error || 'No se pudo preparar la cotización'));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams, puedeCrear]);

  // Abre el modal prellenado desde una emergencia ya atendida (?emergencia=ID).
  // El backend valida que el servicio de la emergencia esté finalizado y sin cobro
  // con movimiento, y devuelve cliente, ascensor, subtipo y un ítem (motivo+foto).
  // Al aprobar se generará un cobro SIN crear un servicio nuevo.
  useEffect(() => {
    const emId = searchParams.get('emergencia');
    if (!emId || !puedeCrear) return;
    const idEmergencia = Number(emId);
    if (!Number.isInteger(idEmergencia) || idEmergencia <= 0) return;

    const next = new URLSearchParams(searchParams);
    ['nuevo', 'emergencia'].forEach(k => next.delete(k));
    setSearchParams(next, { replace: true });

    cotizacionesService.desdeEmergencia(idEmergencia)
      .then(prefill => {
        setForm({
          ...formInicial({
            id_cliente: String(prefill.id_cliente || ''),
            id_emergencia: prefill.id_emergencia,
            id_servicio_cobro: prefill.id_servicio_cobro,
            _codigo_servicio_cobro: prefill.codigo_servicio
          }),
          // Subtipo (y su padre) heredados del servicio de la emergencia.
          id_tipo_servicio: prefill.id_tipo_servicio ? String(prefill.id_tipo_servicio) : '',
          id_subtipo_servicio: prefill.id_subtipo_servicio ? String(prefill.id_subtipo_servicio) : '',
          moneda: prefill.moneda || 'PEN',
          cuentas_pdf: null,
          ascensores: prefill.ascensor
            ? [{ ...ascensorVacio(), id_ascensor: String(prefill.ascensor.id) }]
            : [ascensorVacio()],
          descripcion: `Cobro de emergencia — servicio ${prefill.codigo_servicio}`,
          items: [{
            ...itemVacio(),
            descripcion: prefill.item?.descripcion || '',
            id_archivo: prefill.item?.id_archivo || null,
            archivo: prefill.item?.archivo || null
          }]
        });
        setOpen(true);
      })
      .catch(err => toast.error(err.response?.data?.error || 'No se pudo preparar la cotización de la emergencia'));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams, puedeCrear]);

  // Abre el modal en modo "duplicar" si llega ?duplicar=ID (p.ej. desde el detalle).
  useEffect(() => {
    const dupId = searchParams.get('duplicar');
    if (dupId && puedeCrear) {
      duplicar(Number(dupId));
      const next = new URLSearchParams(searchParams);
      next.delete('duplicar');
      setSearchParams(next, { replace: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams, puedeCrear]);

  useEffect(() => {
    Promise.all([
      clientesService.list(),
      ascensoresService.list(),
      edificiosService.list().catch(() => []),
      tiposServicioService.list(),
      configuracionService.get('IGV_RATE').catch(() => ({ valor: 0.18 })),
      cuentasBancariasService.list().catch(() => []),
      cotizacionesService.catalogos().catch(() => ({ estados_globales: [], filtros_globales: [], etiquetas_globales: {} })),
      empresasEmisorasService.list().catch(() => [])
    ]).then(([cs, as, eds, ts, igv, ctas, cat, emps]) => {
      setClientes(cs);
      setAscensores(as);
      setEdificios(Array.isArray(eds) ? eds : []);
      setTipos(ts);
      setIgvTasa(Number(igv.valor) || 0.18);
      setCuentas(Array.isArray(ctas) ? ctas : []);
      setEmpresas(Array.isArray(emps) ? emps : []);
      setEstadosGlobales(cat?.estados_globales || []);
      setFiltrosGlobales(cat?.filtros_globales || []);
      setEtiquetasGlobales(cat?.etiquetas_globales || {});
      // El filtro de estado se recuerda entre sesiones: si guardaba un estado
      // que ya no existe (p.ej. 'Pendiente', hoy 'Por cobrar'), se limpia para
      // no dejar la lista vacía con el selector mostrando "Todos".
      const validos = [...(cat?.estados_globales || []), ...(cat?.filtros_globales || []).map(f => f.valor)];
      if (validos.length > 0) {
        setFiltros(f => (f.estado_global && !validos.includes(f.estado_global) ? { ...f, estado_global: '' } : f));
      }
    });
  }, []);

  // Empresa emisora del modal: si el form no trae una válida (cotización nueva,
  // prellenada, o duplicada de una cuya empresa se eliminó) se propone la
  // predeterminada. Cubre también que el modal abra antes de cargar el catálogo.
  useEffect(() => {
    if (!open || empresas.length === 0) return;
    if (empresas.some(e => String(e.id) === String(form.id_empresa_emisora))) return;
    setForm(f => ({ ...f, id_empresa_emisora: String(empresaPredeterminada(empresas).id) }));
  }, [open, form.id_empresa_emisora, empresas]);

  // Cuentas bancarias que ofrece el modal: solo las de la empresa emisora
  // elegida; las de otras empresas no se jalan.
  const cuentasEmpresa = useMemo(
    () => cuentasDeEmpresa(cuentas, form.id_empresa_emisora),
    [cuentas, form.id_empresa_emisora]
  );
  const seleccionCuentas = useMemo(
    () => seleccionDeEmpresa(form.cuentas_pdf, cuentasEmpresa),
    [form.cuentas_pdf, cuentasEmpresa]
  );
  // Marca o desmarca una cuenta conservando el orden de aparición.
  const alternarCuenta = (idCuenta, marcada) => setForm(f => ({
    ...f,
    cuentas_pdf: cuentasEmpresa
      .filter(c => (c.id === idCuenta ? marcada : seleccionCuentas.includes(c.id)))
      .map(c => c.id)
  }));

  // Excel del listado con los MISMOS filtros activos (pestaña de tipo, búsqueda,
  // N.º de cotización, estado, cliente, ascensor, rango y "Mostrar anuladas"). Lo genera el backend
  // con el mismo where que la tabla y trae el conjunto completo, sin paginar.
  const exportarExcel = async () => {
    if (exportando) return;
    setExportando(true);
    try {
      const blob = await cotizacionesService.exportar(filtros, 'excel').then(r => r.data);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `cotizaciones-${hoyISO()}.xlsx`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      toast.success('Exportación XLSX lista');
    } catch (err) {
      // Con responseType 'blob' el error del backend también llega como blob.
      let msg = 'Error al exportar';
      if (err.response?.data instanceof Blob) {
        try { msg = JSON.parse(await err.response.data.text()).error || msg; } catch {}
      } else if (err.response?.data?.error) {
        msg = err.response.data.error;
      }
      toast.error(msg);
    } finally {
      setExportando(false);
    }
  };

  const abrirModal = () => {
    setDuplicandoDe(null);
    setForm(formInicial());
    setOpen(true);
  };

  const cerrarModal = () => {
    setOpen(false);
    setDuplicandoDe(null);
  };

  // Mapea una cotización (con su versión activa e items) a la forma del
  // formulario de "Nueva cotización", para duplicarla. Todo queda editable.
  const cotizacionAFormulario = (cot) => {
    const v = (cot.versiones || []).find(x => x.numero_version === cot.version_activa) || (cot.versiones || [])[0] || {};
    return {
      ...formInicial(),
      id_cliente: cot.id_cliente ? String(cot.id_cliente) : '',
      id_lead: null,
      id_tipo_servicio: cot.tipo_servicio?.id ? String(cot.tipo_servicio.id) : '',
      id_subtipo_servicio: cot.subtipo_servicio?.id ? String(cot.subtipo_servicio.id) : '',
      descripcion: cot.descripcion || '',
      id_empresa_emisora: v.id_empresa_emisora ? String(v.id_empresa_emisora) : '',
      moneda: v.moneda || 'PEN',
      observaciones: v.observaciones || '',
      garantia: v.garantia || '',
      modo_igv: modoIgvDeVersion(v),
      // Se copia la selección de cuentas de la original (null = todas las de
      // su empresa); siempre se acota a las cuentas de la empresa emisora.
      cuentas_pdf: Array.isArray(v.cuentas_pdf) ? v.cuentas_pdf : null,
      // La copia arranca sin adjuntos.
      archivos: [],
      ascensores: (cot.ascensores || []).length
        ? cot.ascensores.map(a => a.id_ascensor
            ? { modo: 'existente', id_ascensor: String(a.id_ascensor), ascensor_nuevo: ascensorVacio().ascensor_nuevo }
            : {
                modo: 'nuevo', id_ascensor: '',
                ascensor_nuevo: {
                  id_edificio: a.ascensor_nuevo?.id_edificio ? String(a.ascensor_nuevo.id_edificio) : '',
                  ubicacion: a.ascensor_nuevo?.ubicacion || '',
                  pisos: a.ascensor_nuevo?.pisos != null ? String(a.ascensor_nuevo.pisos) : '',
                  capacidad: a.ascensor_nuevo?.capacidad || '',
                  marca: a.ascensor_nuevo?.marca || '',
                  modelo: a.ascensor_nuevo?.modelo || '',
                  descripcion: a.ascensor_nuevo?.descripcion || ''
                }
              })
        : [ascensorVacio()],
      items: (v.items || []).length ? v.items.map(itemDesdeServidor) : [itemVacio()],
      cuotas: planCuotasDesdeServidor(v)
    };
  };

  const duplicar = async (id) => {
    try {
      const cot = await cotizacionesService.get(id);
      setForm(cotizacionAFormulario(cot));
      setDuplicandoDe(cot.codigo || null);
      setOpen(true);
    } catch (err) {
      toast.error(err.response?.data?.error || 'No se pudo cargar la cotización a duplicar');
    }
  };

  // Jerarquía de tipos: padres y subtipos del padre seleccionado en el form.
  // Solo los tipos padre del/los ámbito(s) del usuario: un rol de área cotiza
  // únicamente en su categoría funcional (Servicios/Proyectos).
  const padresTipo = useMemo(
    () => tipos.filter(t => t.es_padre && (t.categoria_funcional === 'PROYECTOS' ? accesoProyectos : accesoServicios)),
    [tipos, accesoServicios, accesoProyectos]
  );
  const subtiposDelPadre = useMemo(
    () => tipos.filter(t => !t.es_padre && String(t.id_padre) === String(form.id_tipo_servicio)),
    [tipos, form.id_tipo_servicio]
  );

  // Si llega un subtipo preseleccionado (p.ej. desde un lead) y aún no se resolvió
  // su padre, derivarlo del catálogo una vez cargado.
  useEffect(() => {
    if (!form.id_subtipo_servicio || form.id_tipo_servicio) return;
    const sub = tipos.find(t => String(t.id) === String(form.id_subtipo_servicio));
    if (sub?.id_padre) setForm(f => ({ ...f, id_tipo_servicio: String(sub.id_padre) }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tipos, form.id_subtipo_servicio]);

  // Clientes con la lista de nombres de sus edificios/obras adjunta, para que el
  // buscador de cliente encuentre por edificio ("Gardenias") y no solo por razón
  // social. Se combinan ambas fuentes: los edificios (incluye los que aún no
  // tienen ascensores) y el parque ya cargado.
  const clientesBuscables = useMemo(
    () => clientesConEdificios(clientes, { edificios, ascensores }),
    [clientes, edificios, ascensores]
  );

  const ascensoresDelCliente = form.id_cliente
    ? ascensores.filter(a => String(a.edificio?.cliente?.id) === String(form.id_cliente))
    : [];

  // Opciones del filtro por ascensor: acotadas al cliente filtrado (si lo hay)
  // para no listar todo el parque cuando ya se eligió cliente. Se alimentan a un
  // Combobox (buscable) porque el parque es grande para un select plano.
  const opcionesAscensor = useMemo(() => {
    const lista = filtros.id_cliente
      ? ascensores.filter(a => String(a.edificio?.cliente?.id) === String(filtros.id_cliente))
      : ascensores;
    return lista.map(a => ({
      value: String(a.id),
      label: a.codigo,
      // Se busca también por edificio/ubicación/cliente, no solo por código.
      sublabel: [a.edificio?.nombre, a.ubicacion, !filtros.id_cliente ? a.edificio?.cliente?.nombre : null]
        .filter(Boolean).join(' · ')
    }));
  }, [ascensores, filtros.id_cliente]);

  // Con los filtros del embudo ya aceptado ('Aceptado', 'Ejecución',
  // 'Por cobrar', 'Terminado' y el virtual 'Aprobadas') el backend aplica el
  // rango de fechas sobre la FECHA DE ACEPTACIÓN, no sobre la de creación. Se
  // refleja en las etiquetas para que el usuario sepa qué está acotando.
  const rangoPorAceptacion = rangoEsPorFechaAceptacion(filtros.estado_global);
  const etiquetaRango = rangoPorAceptacion ? 'Rango de aceptación' : 'Rango de creación';

  const subtipoSel = tipos.find(t => String(t.id) === String(form.id_subtipo_servicio));
  // Los servicios operativos (con módulo: correctivo/emergencia/mantenimiento/…)
  // se cotizan para un solo ascensor. Los Proyectos (sin módulo) admiten varios.
  const esServicioUnAscensor = !!subtipoSel?.modulo_asociado;

  // Al elegir subtipo: si es un servicio operativo, recorta a un solo ascensor.
  const cambiarSubtipoCot = (id) => {
    const sub = tipos.find(t => String(t.id) === String(id));
    const unAsc = !!sub?.modulo_asociado;
    setForm(f => ({
      ...f,
      id_subtipo_servicio: id,
      ascensores: unAsc && f.ascensores.length > 1 ? [f.ascensores[0]] : f.ascensores
    }));
  };

  // Edificios del cliente elegido (para colocar ascensores nuevos).
  useEffect(() => {
    if (!form.id_cliente) { setEdificiosCliente([]); return; }
    let vivo = true;
    edificiosService.list({ id_cliente: form.id_cliente }).then(d => { if (vivo) setEdificiosCliente(d || []); }).catch(() => { if (vivo) setEdificiosCliente([]); });
    return () => { vivo = false; };
  }, [form.id_cliente]);

  // El editor de ítems trabaja con updaters (arr => nuevoArr) sobre la lista.
  const setItems = (fn) => setForm(f => ({ ...f, items: fn(f.items) }));

  const cambiarAscensor = (idx, key, val) => {
    setForm(f => ({
      ...f,
      ascensores: f.ascensores.map((a, i) => i === idx ? { ...a, [key]: val } : a)
    }));
  };
  const cambiarAscensorNuevo = (idx, key, val) => {
    setForm(f => ({
      ...f,
      ascensores: f.ascensores.map((a, i) => i === idx
        ? { ...a, ascensor_nuevo: { ...a.ascensor_nuevo, [key]: val } }
        : a)
    }));
  };
  const agregarAscensor = () => setForm(f => ({ ...f, ascensores: [...f.ascensores, ascensorVacio()] }));
  const quitarAscensor = (idx) => setForm(f => ({
    ...f,
    ascensores: f.ascensores.length > 1 ? f.ascensores.filter((_, i) => i !== idx) : f.ascensores
  }));

  const subirAdjuntos = async (e) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (files.length === 0) return;
    let cargados = 0;
    try {
      // Cada archivo se agrega en cuanto termina de subir: si la tanda se corta
      // a medias, lo ya subido no se pierde.
      await cargaAdjuntos.subirVarios(files, 'cotizaciones', {
        onArchivoSubido: (arch) => {
          cargados += 1;
          setForm(f => ({ ...f, archivos: [...f.archivos, arch] }));
        }
      });
      toast.success(`${cargados} archivo(s) adjuntado(s)`);
    } catch (err) {
      if (!err?.cancelado) toast.error('Error al adjuntar archivo(s)');
    }
  };
  const quitarAdjunto = (idArchivo) => {
    setForm(f => ({ ...f, archivos: f.archivos.filter(a => a.id !== idArchivo) }));
  };

  // Misma regla que recalcula el backend al guardar (incluye el IGV incluido).
  const totales = calcularTotalesCotizacion(form.items.map(calcImporte), igvTasa, form.modo_igv);
  const totalCalc = totales.total;

  const guardar = async (e) => {
    e.preventDefault();
    if (saving) return;
    if (!form.id_cliente) return toast.error('Selecciona un cliente');
    if (!form.id_tipo_servicio) return toast.error('Selecciona un tipo de servicio (padre)');
    if (!form.id_subtipo_servicio) return toast.error('Selecciona un subtipo de servicio');
    if (!form.ascensores.length) return toast.error('Agrega al menos un ascensor');
    if (esServicioUnAscensor && form.ascensores.length > 1) {
      return toast.error('Un servicio (correctivo, emergencia o mantenimiento) se cotiza para un solo ascensor.');
    }
    for (let i = 0; i < form.ascensores.length; i++) {
      const a = form.ascensores[i];
      if (a.modo === 'existente' && !a.id_ascensor) {
        return toast.error(`Ascensor #${i + 1}: selecciona uno o cámbialo a "Nuevo (instalación)"`);
      }
      if (a.modo === 'nuevo' && !a.ascensor_nuevo.id_edificio) {
        return toast.error(`Ascensor #${i + 1}: elige el edificio donde se instala`);
      }
      if (a.modo === 'nuevo' && !a.ascensor_nuevo.ubicacion && !a.ascensor_nuevo.descripcion) {
        return toast.error(`Ascensor #${i + 1}: describe el ascensor nuevo (ubicación o descripción)`);
      }
    }
    if (form.items.length === 0 || form.items.every(it => !it.descripcion.trim())) {
      return toast.error('Agrega al menos un item con descripción');
    }
    // La foto por ítem NO se exige al cotizar (ni siquiera en correctivos): es
    // requisito al aprobar la cotización, cuando se convierte en servicio.

    let payloadCuotas;
    try {
      payloadCuotas = planParaPayload(form.cuotas, totalCalc);
    } catch (err) {
      return toast.error(err.message);
    }

    setSaving(true);
    try {
      await cotizacionesService.create({
        id_cliente: Number(form.id_cliente),
        id_lead: form.id_lead || null,
        ascensores: form.ascensores.map((a, idx) => ({
          orden: idx + 1,
          id_ascensor: a.modo === 'existente' ? Number(a.id_ascensor) : null,
          ascensor_nuevo: a.modo === 'nuevo' ? {
            id_edificio: Number(a.ascensor_nuevo.id_edificio),
            ubicacion: a.ascensor_nuevo.ubicacion || null,
            pisos: a.ascensor_nuevo.pisos ? Number(a.ascensor_nuevo.pisos) : null,
            capacidad: a.ascensor_nuevo.capacidad || null,
            marca: a.ascensor_nuevo.marca || null,
            modelo: a.ascensor_nuevo.modelo || null,
            descripcion: a.ascensor_nuevo.descripcion || null
          } : null
        })),
        id_tipo_servicio: Number(form.id_tipo_servicio),
        id_subtipo_servicio: Number(form.id_subtipo_servicio),
        descripcion: form.descripcion || null,
        id_empresa_emisora: form.id_empresa_emisora ? Number(form.id_empresa_emisora) : null,
        moneda: form.moneda,
        observaciones: form.observaciones || null,
        garantia: form.garantia || null,
        ...camposModoIgv(form.modo_igv),
        cuentas_pdf: seleccionCuentas,
        items: itemsParaPayload(form.items),
        tiene_cuotas: payloadCuotas.tiene_cuotas,
        plan_cuotas: payloadCuotas.plan_cuotas,
        saldo_variable: payloadCuotas.saldo_variable,
        archivos: form.archivos.map(a => a.id),
        ids_observaciones: form.ids_observaciones,
        // Emergencia de origen: el backend fija id_servicio_cobro (cobro sobre
        // servicio existente, sin crear servicio nuevo al aprobar).
        id_emergencia: form.id_emergencia || null
      });
      toast.success('Cotización creada');
      setOpen(false);
      setDuplicandoDe(null);
      recargar();
    } catch (err) {
      toast.error(err.response?.data?.error || 'Error al crear cotización');
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <PageHeader
        title="Cotizaciones"
        subtitle={`${total} registro(s)`}
        actions={
          <div className="flex flex-wrap gap-2">
            <button onClick={exportarExcel} disabled={exportando || total === 0} className="btn-ghost"
              title="Descarga en Excel todas las cotizaciones que coinciden con los filtros activos">
              {exportando ? 'Generando…' : 'Exportar Excel'}
            </button>
            {puedeCrear && (
              <button onClick={abrirModal} className="btn-primary">+ Nueva cotización</button>
            )}
          </div>
        }
      />

      <PadreTabs
        padres={padresTipo}
        value={filtros.id_tipo_servicio}
        onChange={k => setFiltros(f => ({ ...f, id_tipo_servicio: k }))}
      />

      <div className="card mb-4">
        <div className="p-4 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
          <input className="input col-span-2" placeholder="Buscar por código, edificio/obra, cliente, tipo de ascensor o servicio…" value={filtros.q}
            onChange={e => setFiltros(f => ({ ...f, q: e.target.value }))} />
          <input className="input" placeholder="N.º de cotización…"
            title="Número de la cotización: 393, 2026-393 o COT-2026-000393"
            value={filtros.numero} onChange={e => setFiltros(f => ({ ...f, numero: e.target.value }))} />
          <select className="select" value={filtros.estado_global} onChange={e => setFiltros(f => ({ ...f, estado_global: e.target.value }))}>
            <option value="">Todos los estados</option>
            {estadosGlobales.flatMap(s => [
              // `etiquetasGlobales` sobrescribe el texto de los estados cuyo
              // filtro no es una igualdad estricta ('Terminado' arrastra los
              // que ya terminaron pero siguen en cobro o facturación).
              <option key={s} value={s}>{etiquetasGlobales[s] || s}</option>,
              // Inserta cada filtro virtual justo después del estado real al que
              // acompaña (p.ej. 'Aceptadas (incluye ejecución)' tras 'Aceptado').
              ...filtrosGlobales
                .filter(f => f.despues_de === s)
                .map(f => <option key={f.valor} value={f.valor}>{f.etiqueta}</option>)
            ])}
          </select>
          <ClienteAutocomplete
            clientes={clientes}
            value={filtros.id_cliente}
            // Al cambiar de cliente se limpia el ascensor: el elegido ya no
            // pertenece necesariamente al nuevo cliente.
            onChange={id => setFiltros(f => ({ ...f, id_cliente: id, id_ascensor: '' }))}
            placeholder="Cliente (buscar…)"
            allowEmpty
            emptyLabel="Todos los clientes"
          />
          <Combobox
            options={opcionesAscensor}
            value={filtros.id_ascensor}
            onChange={id => setFiltros(f => ({ ...f, id_ascensor: id == null ? '' : String(id) }))}
            placeholder="Ascensor (buscar…)"
            emptyLabel="Sin ascensores que coincidan"
          />
          <input
            type="month"
            className="input"
            title={rangoPorAceptacion
              ? 'Filtrar por mes de aceptación (rellena el rango de fechas)'
              : 'Filtrar por mes (rellena el rango de fechas)'}
            value={rangoAMes(filtros.desde, filtros.hasta)}
            onChange={e => setFiltros(f => ({ ...f, ...mesARango(e.target.value) }))}
          />
          <DateRangePicker
            className="col-span-2"
            desde={filtros.desde}
            hasta={filtros.hasta}
            onChange={({ desde, hasta }) => setFiltros(f => ({ ...f, desde, hasta }))}
            placeholder={etiquetaRango}
          />
          <FiltroEmpresaEmisora empresas={empresasFiltro} value={filtros.id_empresa_emisora}
            onChange={id => setFiltros(f => ({ ...f, id_empresa_emisora: id }))} />
          <label className="flex items-center gap-2 text-sm text-slate-600 cursor-pointer col-span-2 sm:col-span-1">
            <input
              type="checkbox"
              checked={filtros.incluir_anuladas === '1'}
              onChange={e => setFiltros(f => ({ ...f, incluir_anuladas: e.target.checked ? '1' : '' }))}
            />
            Mostrar anuladas
          </label>
        </div>
      </div>

      <div className="card">
        {loading ? <Loader /> : data.length === 0 ? <EmptyState title="Sin cotizaciones" /> : (
          <>
            <div className="hidden md:block overflow-x-auto scroll-thin">
              <table className="table-base">
                <thead>
                  <tr>
                    <ThOrden campo="codigo" orden={orden}>Código</ThOrden>
                    <ThOrden campo="fecha_registro" orden={orden} title="Fecha en que se registró la cotización. Pulsa para ordenar.">Fecha registro</ThOrden>
                    <ThOrden campo="cliente" orden={orden}>Cliente</ThOrden>
                    <ThOrden campo="ascensores" orden={orden}>Ascensor(es)</ThOrden>
                    <ThOrden campo="tipo" orden={orden}>Tipo</ThOrden>
                    <ThOrden campo="empresa" orden={orden} title={AYUDA_EMPRESA_EMISORA}>Empresa emisora</ThOrden>
                    <ThOrden campo="version" orden={orden}>Versión</ThOrden>
                    <ThOrden campo="monto" orden={orden} className="text-right">Monto</ThOrden>
                    <ThOrden campo="estado_version" orden={orden}>Estado versión</ThOrden>
                    <ThOrden campo="estado_global" orden={orden}>Estado global</ThOrden>
                    <ThOrden campo="servicio" orden={orden}>Servicio</ThOrden>
                    <th className="table-th text-right">Acciones</th>
                  </tr>
                </thead>
                <tbody>
                  {data.map(c => {
                    const v = c.versiones?.[0];
                    return (
                      <tr key={c.id} className="table-row-hover">
                        <td className="table-td"><Link to={`/cotizaciones/${c.id}`} className="font-mono text-brand-700 hover:underline">{c.codigo}</Link></td>
                        <td className="table-td whitespace-nowrap">{formatFecha(c.date_time_registration)}</td>
                        <td className="table-td">{nombreEdificioDeAscensores(c) || '—'}</td>
                        <td className="table-td">
                          {(() => {
                            const { codigos, nuevos } = ascensoresCotizacion(c);
                            if (codigos.length === 0 && nuevos === 0) return <span className="text-carbon-400">—</span>;
                            return (
                              <div className="flex flex-wrap items-center gap-1">
                                {codigos.length > 0 && <span className="font-mono text-xs text-carbon-700">{codigos.join(', ')}</span>}
                                {nuevos > 0 && <span className="badge badge-amber text-[10px]">{nuevos} nuevo{nuevos > 1 ? 's' : ''}</span>}
                              </div>
                            );
                          })()}
                        </td>
                        <td className="table-td"><TipoServicioCelda cotizacion={c} /></td>
                        {/* Empresa de la versión de la fila (la misma del PDF). */}
                        <td className="table-td text-xs"><EmpresaEmisoraCelda empresa={v?.empresa_emisora} /></td>
                        <td className="table-td">v{v?.numero_version || c.version_activa}</td>
                        <td className="table-td text-right">{formatMonto(v?.monto_total, v?.moneda)}</td>
                        <td className="table-td"><span className={`badge ${badgeEstado(v?.estado_version)}`}>{v?.estado_version || '—'}</span></td>
                        <td className="table-td"><span className={`badge ${badgeEstado(c.estado_global)}`}>{c.estado_global}</span></td>
                        <td className="table-td">
                          {c.servicios?.length > 0 ? (
                            <div className="flex flex-col gap-1">
                              {c.servicios.map(s => (
                                <div key={s.id} className="flex items-center gap-1.5">
                                  <Link to={`/servicios/${s.id}`} className="font-mono text-xs text-brand-700 hover:underline">{s.codigo}</Link>
                                  <span className={`badge ${badgeEstado(s.estado_servicio)}`}>{s.estado_servicio}</span>
                                </div>
                              ))}
                            </div>
                          ) : <span className="text-carbon-400">—</span>}
                        </td>
                        <td className="table-td text-right whitespace-nowrap">
                          {puedeCrear && (
                            <button onClick={() => duplicar(c.id)} className="btn-ghost text-xs !py-1.5 !px-3 mr-1">Duplicar</button>
                          )}
                          <Link to={`/cotizaciones/${c.id}`} className="btn-ghost text-xs !py-1.5 !px-3">Abrir</Link>
                          {esSuperAdmin && c.estado_global !== ESTADO_GLOBAL_ANULADO && (
                            <button onClick={() => setAEliminar(c)} className="btn-ghost text-xs !py-1.5 !px-3 ml-1 !text-rose-600">Eliminar</button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div className="md:hidden divide-y divide-carbon-100">
              {data.map(c => {
                const v = c.versiones?.[0];
                return (
                  <Link to={`/cotizaciones/${c.id}`} key={c.id} className="block p-4 hover:bg-ivory-50">
                    <div className="flex items-center justify-between mb-1">
                      <span className="font-mono text-sm text-brand-700">{c.codigo}</span>
                      <span className={`badge ${badgeEstado(c.estado_global)}`}>{c.estado_global}</span>
                    </div>
                    <div className="text-sm text-carbon-800 font-medium">{nombreEdificioDeAscensores(c)}</div>
                    {(() => {
                      const { codigos, nuevos } = ascensoresCotizacion(c);
                      if (codigos.length === 0 && nuevos === 0) return null;
                      return (
                        <div className="text-xs text-carbon-500 mt-0.5 flex flex-wrap items-center gap-1">
                          {codigos.length > 0 && <span className="font-mono text-carbon-600">{codigos.join(', ')}</span>}
                          {nuevos > 0 && <span className="badge badge-amber text-[10px]">{nuevos} nuevo{nuevos > 1 ? 's' : ''}</span>}
                        </div>
                      );
                    })()}
                    <div className="mt-1 flex items-start justify-between gap-2 text-sm">
                      <TipoServicioCelda cotizacion={c} />
                      <span className="text-xs text-carbon-500 whitespace-nowrap">v{v?.numero_version} • {formatFecha(c.date_time_registration)}</span>
                    </div>
                    <div className="mt-1.5 flex justify-between text-xs">
                      <span className={`badge ${badgeEstado(v?.estado_version)}`}>{v?.estado_version}</span>
                      <span className="font-medium">{formatMonto(v?.monto_total, v?.moneda)}</span>
                    </div>
                    {v?.empresa_emisora && (
                      <div className="mt-1 text-xs text-carbon-500" title={AYUDA_EMPRESA_EMISORA}>
                        Empresa: <span className="text-carbon-700">{v.empresa_emisora.razon_social}</span>
                      </div>
                    )}
                    {c.servicios?.length > 0 && (
                      <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-xs">
                        <span className="text-carbon-500">Servicio:</span>
                        {c.servicios.map(s => (
                          <span key={s.id} className="inline-flex items-center gap-1">
                            <span className="font-mono text-brand-700">{s.codigo}</span>
                            <span className={`badge ${badgeEstado(s.estado_servicio)}`}>{s.estado_servicio}</span>
                          </span>
                        ))}
                      </div>
                    )}
                  </Link>
                );
              })}
            </div>

            <Pagination page={page} pageSize={pageSize} total={total} totalPages={totalPages}
              onPage={setPage} onPageSize={setPageSize} />
          </>
        )}
      </div>

      <Modal
        open={open}
        onClose={cerrarModal}
        title={duplicandoDe ? `Nueva cotización (duplicada de ${duplicandoDe})` : 'Nueva cotización'}
        size="xl"
        footer={
          <>
            <button onClick={cerrarModal} className="btn-ghost">Cancelar</button>
            <button type="submit" form="form-cotizacion" disabled={saving || subiendoAdjuntos || cargaFotoItem.subiendo} className="btn-primary">
              {saving ? 'Guardando…' : 'Crear cotización'}
            </button>
          </>
        }
      >
        <form id="form-cotizacion" onSubmit={guardar} className="space-y-4">
          {form.id_servicio_cobro && (
            <div className="rounded-md bg-amber-50 ring-1 ring-amber-200 p-3 text-xs text-amber-800">
              <span className="font-semibold">Cobro de emergencia.</span>{' '}
              Al aprobar <span className="font-semibold">no se creará un servicio nuevo</span>: se generará el cobro
              sobre el servicio existente{form._codigo_servicio_cobro ? ` ${form._codigo_servicio_cobro}` : ''} y quedará facturable.
            </div>
          )}
          <SelectorEmpresaEmisora
            empresas={empresas}
            value={form.id_empresa_emisora}
            onChange={id => setForm(f => ({ ...f, id_empresa_emisora: id, cuentas_pdf: null }))}
          />
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="label">Cliente *</label>
              <ClienteAutocomplete
                clientes={clientesBuscables}
                value={form.id_cliente}
                onChange={id => setForm(f => ({
                  ...f,
                  id_cliente: id,
                  // El selector "existente" filtra por cliente; al cambiarlo, los ids
                  // previos quedan inválidos. Mantenemos la cantidad de filas y su modo
                  // para no perder lo que el usuario empezó a escribir en "nuevo".
                  ascensores: f.ascensores.map(a => a.modo === 'existente' ? { ...a, id_ascensor: '' } : a)
                }))}
                placeholder="Buscar por cliente, edificio/obra, RUC o teléfono…"
                required
              />
            </div>
            <div>
              <label className="label">Tipo de servicio (padre) *</label>
              <select className="select" value={form.id_tipo_servicio}
                onChange={e => setForm(f => ({ ...f, id_tipo_servicio: e.target.value, id_subtipo_servicio: '' }))}>
                <option value="">— Selecciona —</option>
                {padresTipo.map(t => <option key={t.id} value={t.id}>{t.nombre} ({t.categoria_funcional === 'PROYECTOS' ? 'Proyectos' : 'Servicios'})</option>)}
              </select>
            </div>
            <div>
              <label className="label">Subtipo *</label>
              <select className="select" value={form.id_subtipo_servicio}
                onChange={e => cambiarSubtipoCot(e.target.value)}
                disabled={!form.id_tipo_servicio}>
                <option value="">{form.id_tipo_servicio ? '— Selecciona —' : 'Elige primero el tipo padre'}</option>
                {subtiposDelPadre.map(t => <option key={t.id} value={t.id}>{t.nombre}</option>)}
              </select>
            </div>
          </div>

          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <label className="label !mb-0">{esServicioUnAscensor ? 'Ascensor *' : 'Ascensores *'}</label>
              {!esServicioUnAscensor && (
                <button type="button" onClick={agregarAscensor} className="btn-ghost text-xs !py-1.5 !px-3">
                  + Agregar ascensor
                </button>
              )}
            </div>
            {esServicioUnAscensor && (
              <p className="text-[11px] text-carbon-500 -mt-1">Los servicios (correctivo, emergencia, mantenimiento) se cotizan para un solo ascensor. Para otro ascensor, cree una cotización aparte.</p>
            )}
            {form.ascensores.map((a, idx) => (
              <div key={idx} className="border border-carbon-200 rounded-lg p-3 space-y-2 bg-ivory-50/40">
                <div className="flex items-center justify-between">
                  <div className="text-xs font-semibold text-carbon-700">Ascensor #{idx + 1}</div>
                  <div className="flex items-center gap-3 text-xs">
                    <label className="inline-flex items-center gap-1.5">
                      <input type="radio" name={`ascensor_modo_${idx}`} checked={a.modo === 'existente'}
                        onChange={() => cambiarAscensor(idx, 'modo', 'existente')} />
                      Existente
                    </label>
                    <label className="inline-flex items-center gap-1.5">
                      <input type="radio" name={`ascensor_modo_${idx}`} checked={a.modo === 'nuevo'}
                        onChange={() => cambiarAscensor(idx, 'modo', 'nuevo')} />
                      Nuevo (instalación)
                    </label>
                    {form.ascensores.length > 1 && (
                      <button type="button" onClick={() => quitarAscensor(idx)}
                        className="text-carbon-400 hover:text-red-600 text-base leading-none ml-1" title="Eliminar ascensor">×</button>
                    )}
                  </div>
                </div>
                {a.modo === 'existente' ? (
                  <select className="select" value={a.id_ascensor}
                    disabled={!form.id_cliente}
                    onChange={e => cambiarAscensor(idx, 'id_ascensor', e.target.value)}>
                    <option value="">
                      {!form.id_cliente
                        ? '— Selecciona un cliente primero —'
                        : ascensoresDelCliente.length === 0
                          ? '— Este cliente no tiene ascensores registrados —'
                          : '— Selecciona ascensor —'}
                    </option>
                    {ascensoresDelCliente.map(x => (
                      <option key={x.id} value={x.id}>
                        {x.codigo}{x.edificio?.nombre ? ` — ${x.edificio.nombre}` : ''}{x.ubicacion ? ` · ${x.ubicacion}` : ''}
                      </option>
                    ))}
                  </select>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <select className="select sm:col-span-2" required disabled={!form.id_cliente}
                      value={a.ascensor_nuevo.id_edificio}
                      onChange={e => cambiarAscensorNuevo(idx, 'id_edificio', e.target.value)}>
                      <option value="">{form.id_cliente ? (edificiosCliente.length ? '— Edificio / obra donde se instala —' : 'Este cliente no tiene edificios; créalo en su ficha') : '— Selecciona un cliente primero —'}</option>
                      {edificiosCliente.map(ed => <option key={ed.id} value={ed.id}>{ed.nombre}{ed.tipo ? ` · ${ed.tipo}` : ''}</option>)}
                    </select>
                    <input className="input" placeholder="Ubicación (piso / zona)" value={a.ascensor_nuevo.ubicacion}
                      onChange={e => cambiarAscensorNuevo(idx, 'ubicacion', e.target.value)} />
                    <input className="input" type="number" placeholder="Pisos" value={a.ascensor_nuevo.pisos}
                      onChange={e => cambiarAscensorNuevo(idx, 'pisos', e.target.value)} />
                    <input className="input" placeholder="Capacidad (kg / personas)" value={a.ascensor_nuevo.capacidad}
                      onChange={e => cambiarAscensorNuevo(idx, 'capacidad', e.target.value)} />
                    <input className="input" placeholder="Marca esperada" value={a.ascensor_nuevo.marca}
                      onChange={e => cambiarAscensorNuevo(idx, 'marca', e.target.value)} />
                    <textarea className="textarea sm:col-span-2" rows="2" placeholder="Descripción / observaciones"
                      value={a.ascensor_nuevo.descripcion}
                      onChange={e => cambiarAscensorNuevo(idx, 'descripcion', e.target.value)} />
                  </div>
                )}
              </div>
            ))}
          </div>

          <div>
            <label className="label">Descripción</label>
            <textarea className="textarea" rows="2" value={form.descripcion}
              onChange={e => setForm(f => ({ ...f, descripcion: e.target.value }))} />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="label">Moneda</label>
              <select className="select" value={form.moneda} onChange={e => setForm(f => ({ ...f, moneda: e.target.value }))}>
                <option value="PEN">PEN (S/)</option>
                <option value="USD">USD ($)</option>
              </select>
            </div>
          </div>

          <div>
            <ItemsCotizacionEditor
              items={form.items}
              setItems={setItems}
              moneda={form.moneda}
              cargaFoto={cargaFotoItem}
              tituloFoto="Subir foto del ítem (opcional al cotizar)"
            />
            <p className="text-[11px] text-carbon-400 mt-2">
              La foto de cada ítem es opcional al cotizar. Se exigirá al aprobar la cotización, cuando se convierte en servicio
              (puede subirse desde el modal de aprobación).
            </p>
          </div>

          <SelectorModoIgv value={form.modo_igv} onChange={modo_igv => setForm(f => ({ ...f, modo_igv }))} />
          <ResumenTotales
            className="border-t border-carbon-100 pt-3"
            modo={form.modo_igv}
            subtotal={totales.subtotal}
            igv={totales.igv}
            total={totales.total}
            igvTasa={igvTasa}
            moneda={form.moneda}
          />

          <CuotasEditor
            value={form.cuotas}
            onChange={cuotas => setForm(f => ({ ...f, cuotas }))}
            total={totalCalc}
            moneda={form.moneda}
          />

          {cuentas.length > 0 && (
            <div>
              {/* Sección colapsable: por defecto van marcadas todas las cuentas
                  de la empresa emisora, así que en el caso normal no hay nada
                  que tocar aquí y la lista solo alarga el formulario. */}
              <button
                type="button"
                onClick={() => setCuentasAbiertas(a => !a)}
                aria-expanded={cuentasAbiertas}
                className="w-full flex items-center justify-between gap-2 text-left"
              >
                <span className="label !mb-0">Cuentas bancarias en el PDF</span>
                <span className="flex items-center gap-1.5 text-xs text-slate-500">
                  {seleccionCuentas.length} de {cuentasEmpresa.length} seleccionadas
                  <span className={`transition-transform ${cuentasAbiertas ? 'rotate-90' : ''}`}>›</span>
                </span>
              </button>

              {cuentasAbiertas && (
                <>
                  <p className="text-[11px] text-slate-500 mt-1 mb-2">Solo se ofrecen las cuentas de la empresa emisora elegida y se imprimirán en el PDF las marcadas. Se gestionan en Configuración › Empresas y cuentas.</p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {cuentasEmpresa.map(c => {
                      const marcada = seleccionCuentas.includes(c.id);
                      return (
                        <label key={c.id} className={`flex items-start gap-2 rounded-lg ring-1 p-2.5 cursor-pointer text-sm ${marcada ? 'ring-brand-300 bg-brand-50/40' : 'ring-slate-200'}`}>
                          <input type="checkbox" className="mt-0.5" checked={marcada}
                            onChange={e => alternarCuenta(c.id, e.target.checked)} />
                          <div className="min-w-0">
                            <div className="font-medium text-slate-800">{c.banco} <span className="text-xs text-slate-500">({c.moneda})</span></div>
                            <div className="text-xs text-slate-500 truncate">{c.tipo_cuenta} · {c.numero_cuenta}</div>
                            <div className="text-xs text-slate-400 truncate">{c.titular}</div>
                          </div>
                        </label>
                      );
                    })}
                  </div>
                </>
              )}

              {/* El aviso se ve también con la sección colapsada: es la única
                  pista de que el PDF saldrá sin datos para pago. */}
              {cuentasEmpresa.length === 0 ? (
                <p className="text-[11px] text-amber-600 mt-1">La empresa emisora no tiene cuentas vinculadas: el PDF no incluirá la sección de datos para pago. Vincúlalas en Configuración › Empresas y cuentas.</p>
              ) : seleccionCuentas.length === 0 && (
                <p className="text-[11px] text-amber-600 mt-1">Ninguna cuenta seleccionada: el PDF no incluirá la sección de datos para pago.</p>
              )}
            </div>
          )}

          <div>
            <label className="label">Garantía</label>
            <textarea className="textarea" rows="2" value={form.garantia}
              placeholder="Ej.: 12 meses por defectos de fabricación, contados desde la puesta en marcha."
              onChange={e => setForm(f => ({ ...f, garantia: e.target.value }))} />
            <p className="text-[11px] text-carbon-400 mt-1">
              Se imprime en el PDF de la cotización como «Garantía: …». Si se deja vacío, no aparece.
            </p>
          </div>

          <div>
            <label className="label">Observaciones internas</label>
            <textarea className="textarea" rows="2" value={form.observaciones}
              onChange={e => setForm(f => ({ ...f, observaciones: e.target.value }))} />
          </div>

          <div>
            <div className="flex items-center justify-between mb-2">
              <label className="label !mb-0">Adjuntos</label>
              <label className={`btn-ghost text-xs !py-1.5 !px-3 cursor-pointer ${subiendoAdjuntos ? 'opacity-50 pointer-events-none' : ''}`}>
                {subiendoAdjuntos ? 'Subiendo…' : '+ Agregar archivos'}
                <input type="file" multiple className="hidden" onChange={subirAdjuntos} disabled={subiendoAdjuntos} />
              </label>
            </div>
            <BarraProgresoCarga carga={cargaAdjuntos} className="mb-2" />
            {form.archivos.length === 0 ? (
              <div className="text-xs text-carbon-400 italic">Sin adjuntos</div>
            ) : (
              <ul className="space-y-1">
                {form.archivos.map(a => (
                  <li key={a.id} className="flex items-center justify-between text-sm bg-ivory-50 border border-carbon-100 rounded px-2 py-1">
                    <a href={assetUrl(a.ruta_almacenamiento)} target="_blank" rel="noreferrer"
                       className="text-brand-700 hover:underline truncate" title={a.nombre_original}>
                      {a.nombre_original}
                    </a>
                    <button type="button" onClick={() => quitarAdjunto(a.id)}
                      className="text-carbon-400 hover:text-red-600 text-lg leading-none ml-2">×</button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </form>
      </Modal>

      <ConfirmarEliminacion
        open={!!aEliminar}
        onClose={() => setAEliminar(null)}
        titulo="Eliminar cotización"
        palabraClave={aEliminar?.codigo || 'ELIMINAR'}
        descripcion={
          <>
            La cotización <span className="font-mono font-semibold">{aEliminar?.codigo}</span> pasará a estado Anulado y se conservará
            visible en el listado como historial (con sus versiones, ítems y adjuntos intactos). Si ya generó un servicio, ese servicio se
            anulará (queda Cancelado con sus datos asociados). Acción auditada.
          </>
        }
        onConfirmar={async () => {
          try {
            await cotizacionesService.remove(aEliminar.id);
            toast.success('Cotización eliminada');
            setAEliminar(null);
            recargar();
          } catch (err) {
            toast.error(err.response?.data?.error || 'Error al eliminar cotización');
          }
        }}
      />
    </>
  );
}
