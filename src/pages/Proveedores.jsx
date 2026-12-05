import { useEffect, useMemo, useRef, useState } from 'react';
import { proveedoresService, ubigeoService } from '../services';
import PageHeader from '../components/common/PageHeader.jsx';
import Loader from '../components/common/Loader.jsx';
import Modal from '../components/common/Modal.jsx';
import EmptyState from '../components/common/EmptyState.jsx';
import Pagination, { usePaginatedList } from '../components/common/Pagination.jsx';
import ThOrden from '../components/common/ThOrden.jsx';
import { ListaMovil, FilaMovil, AccionFila } from '../components/common/ListaMovil.jsx';
import { useToast } from '../components/common/Toast.jsx';
import { useAuth } from '../features/auth/AuthContext.jsx';
import { sanearTelefonoContacto, formatTelefono } from '../utils/formatters.js';
import { usePersistentState } from '../utils/usePersistentState.js';
import {
  SERVICIOS_PROVEEDOR, claveServicio, agregarServicio, tipoDocumentoProveedor, nombreProveedor
} from '../utils/proveedores.js';

// Registro de proveedores (reemplaza al antiguo módulo «Atención rápida»).
// Columnas: razón social, nombre, RUC/DNI, servicios, producto, dirección,
// distrito, provincia y teléfono. Reglas en backend/utils/proveedores.js.

const FORM_ID = 'form-proveedor';
const inicial = {
  razon_social: '', nombre: '', numero_documento: '', servicios: [],
  producto: '', direccion: '', departamento: '', provincia: '', codigo_ubigeo: '', telefono: ''
};
const FILTROS_INICIALES = { q: '', servicio: '', provincia: '', codigo_ubigeo: '' };

const documentoLegible = (numero) => {
  if (!numero) return null;
  const tipo = tipoDocumentoProveedor(numero);
  return tipo ? `${tipo} ${numero}` : numero;
};

function ChipsServicios({ servicios }) {
  if (!servicios?.length) return <span className="text-slate-400">—</span>;
  return (
    <div className="flex flex-wrap gap-1">
      {servicios.map(s => <span key={s} className="badge-blue text-[10px]">{s}</span>)}
    </div>
  );
}

export default function Proveedores() {
  const toast = useToast();
  const { esSuperAdmin, esAdmin, esCoordinador } = useAuth();
  const puedeEditar = esSuperAdmin || esAdmin || esCoordinador;
  const puedeEliminar = esSuperAdmin || esAdmin;

  const [ubigeo, setUbigeo] = useState([]);
  const [catalogoServicios, setCatalogoServicios] = useState(SERVICIOS_PROVEEDOR);
  const [open, setOpen] = useState(false);
  const [editando, setEditando] = useState(null);
  const [form, setForm] = useState(inicial);
  const [otroServicio, setOtroServicio] = useState('');
  const [guardando, setGuardando] = useState(false);
  const guardandoRef = useRef(false);
  const [aEliminar, setAEliminar] = useState(null);
  const [eliminando, setEliminando] = useState(false);

  const [filtros, setFiltros] = usePersistentState('proveedores:filtros', FILTROS_INICIALES);
  const { data, loading, total, page, pageSize, totalPages, setPage, setPageSize, recargar, orden } =
    usePaginatedList(proveedoresService.paginate, filtros, { initialPageSize: 25, persistKey: 'proveedores' });

  const cargarCatalogoServicios = () =>
    proveedoresService.servicios()
      .then(lista => { if (Array.isArray(lista) && lista.length) setCatalogoServicios(lista); })
      .catch(() => {});

  useEffect(() => {
    ubigeoService.list().then(u => setUbigeo(Array.isArray(u) ? u : [])).catch(() => setUbigeo([]));
    cargarCatalogoServicios();
  }, []);

  // Cascada del filtro de ubicación (como en Leads): provincias del catálogo y
  // distritos de la provincia elegida, derivados en memoria.
  const provinciasFiltro = useMemo(() => [...new Set(ubigeo.map(u => u.provincia))].sort(), [ubigeo]);
  const distritosFiltro = useMemo(
    () => filtros.provincia ? ubigeo.filter(u => u.provincia === filtros.provincia) : [],
    [ubigeo, filtros.provincia]
  );

  // Cascada del formulario: departamento → provincia → distrito.
  const departamentos = useMemo(() => [...new Set(ubigeo.map(u => u.departamento))], [ubigeo]);
  const provinciasForm = useMemo(
    () => [...new Set(ubigeo.filter(u => u.departamento === form.departamento).map(u => u.provincia))],
    [ubigeo, form.departamento]
  );
  const distritosForm = useMemo(
    () => ubigeo.filter(u => u.departamento === form.departamento && u.provincia === form.provincia),
    [ubigeo, form.departamento, form.provincia]
  );

  const hayFiltros = Object.values(filtros).some(Boolean);
  const set = (cambios) => setForm(f => ({ ...f, ...cambios }));

  const abrirNuevo = () => {
    setEditando(null);
    setForm(inicial);
    setOtroServicio('');
    setOpen(true);
  };

  const abrirEditar = (p) => {
    setEditando(p.id);
    setForm({
      razon_social: p.razon_social || '',
      nombre: p.nombre || '',
      numero_documento: p.numero_documento || '',
      servicios: p.servicios || [],
      producto: p.producto || '',
      direccion: p.direccion || '',
      departamento: p.ubigeo?.departamento || '',
      provincia: p.ubigeo?.provincia || '',
      codigo_ubigeo: p.codigo_ubigeo || '',
      telefono: p.telefono || ''
    });
    setOtroServicio('');
    setOpen(true);
  };

  const cerrarModal = () => {
    if (guardandoRef.current) return;
    setOpen(false);
    setEditando(null);
    setForm(inicial);
    setOtroServicio('');
  };

  const alternarServicio = (servicio) => setForm(f => {
    const clave = claveServicio(servicio);
    const marcado = f.servicios.some(s => claveServicio(s) === clave);
    return {
      ...f,
      servicios: marcado ? f.servicios.filter(s => claveServicio(s) !== clave) : agregarServicio(f.servicios, servicio, catalogoServicios)
    };
  });

  const sumarOtroServicio = () => {
    if (!otroServicio.trim()) return;
    setForm(f => ({ ...f, servicios: agregarServicio(f.servicios, otroServicio, catalogoServicios) }));
    setOtroServicio('');
  };

  const guardar = async (e) => {
    e.preventDefault();
    if (guardandoRef.current) return;
    if (!form.razon_social.trim() && !form.nombre.trim()) {
      toast.error('Indica la razón social o el nombre del proveedor.');
      return;
    }
    // Un servicio escrito y sin «Agregar» también se guarda.
    const servicios = agregarServicio(form.servicios, otroServicio, catalogoServicios);
    const { departamento: _d, provincia: _p, ...payload } = { ...form, servicios };
    guardandoRef.current = true;
    setGuardando(true);
    try {
      if (editando) {
        await proveedoresService.update(editando, payload);
        toast.success('Proveedor actualizado');
      } else {
        await proveedoresService.create(payload);
        toast.success('Proveedor registrado');
      }
      guardandoRef.current = false;
      cerrarModal();
      recargar();
      cargarCatalogoServicios();
    } catch (err) {
      toast.error(err.response?.data?.error || 'Error al guardar el proveedor');
    } finally {
      guardandoRef.current = false;
      setGuardando(false);
    }
  };

  const eliminar = async () => {
    if (!aEliminar || eliminando) return;
    setEliminando(true);
    try {
      await proveedoresService.remove(aEliminar.id);
      toast.success('Proveedor eliminado');
      setAEliminar(null);
      recargar();
      cargarCatalogoServicios();
    } catch (err) {
      toast.error(err.response?.data?.error || 'Error al eliminar el proveedor');
    } finally {
      setEliminando(false);
    }
  };

  // Servicios del formulario que no están en el catálogo (escritos a mano).
  const serviciosFueraDeCatalogo = form.servicios.filter(
    s => !catalogoServicios.some(c => claveServicio(c) === claveServicio(s))
  );

  return (
    <>
      <PageHeader
        title="Proveedores"
        subtitle={`${total} proveedor(es)`}
        actions={puedeEditar && <button onClick={abrirNuevo} className="btn-primary">+ Nuevo proveedor</button>}
      />

      <div className="card mb-4">
        <div className="p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2">
          <input className="input sm:col-span-2" placeholder="Buscar por razón social, nombre, RUC/DNI, producto, dirección, teléfono…"
            value={filtros.q} onChange={e => setFiltros(f => ({ ...f, q: e.target.value }))} />
          <select className="select" value={filtros.servicio}
            onChange={e => setFiltros(f => ({ ...f, servicio: e.target.value }))}>
            <option value="">Todos los servicios</option>
            {catalogoServicios.map(s => <option key={s} value={s}>{s}</option>)}
          </select>
          <select className="select" value={filtros.provincia}
            onChange={e => setFiltros(f => ({ ...f, provincia: e.target.value, codigo_ubigeo: '' }))}>
            <option value="">Todas las provincias</option>
            {provinciasFiltro.map(p => <option key={p} value={p}>{p}</option>)}
          </select>
          <select className="select" value={filtros.codigo_ubigeo} disabled={!filtros.provincia}
            onChange={e => setFiltros(f => ({ ...f, codigo_ubigeo: e.target.value }))}>
            <option value="">{filtros.provincia ? 'Todos los distritos' : 'Distrito (elige provincia)'}</option>
            {distritosFiltro.map(d => <option key={d.codigo} value={d.codigo}>{d.distrito}</option>)}
          </select>
        </div>
        {hayFiltros && (
          <div className="px-4 pb-3 -mt-1">
            <button type="button" className="text-xs text-brand-700 hover:underline"
              onClick={() => setFiltros(FILTROS_INICIALES)}>Limpiar filtros</button>
          </div>
        )}
      </div>

      <div className="card">
        {loading ? <Loader /> : data.length === 0 ? (
          <EmptyState
            title={hayFiltros ? 'Sin proveedores con esos filtros' : 'Aún no hay proveedores'}
            subtitle={!hayFiltros && puedeEditar ? 'Registra el primero con «+ Nuevo proveedor».' : undefined}
          />
        ) : (
          <>
            <div className="hidden lg:block overflow-x-auto scroll-thin">
              <table className="table-base">
                <thead><tr>
                  {/* Orden en el servidor: ORDENES_PROVEEDORES en proveedoresController. */}
                  <ThOrden campo="razon_social" orden={orden}>Razón social</ThOrden>
                  <ThOrden campo="nombre" orden={orden}>Nombre</ThOrden>
                  <ThOrden campo="documento" orden={orden}>RUC / DNI</ThOrden>
                  <ThOrden campo="servicios" orden={orden}>Servicios</ThOrden>
                  <ThOrden campo="producto" orden={orden}>Producto</ThOrden>
                  <ThOrden campo="direccion" orden={orden}>Dirección</ThOrden>
                  <ThOrden campo="distrito" orden={orden}>Distrito</ThOrden>
                  <ThOrden campo="provincia" orden={orden}>Provincia</ThOrden>
                  <ThOrden campo="telefono" orden={orden}>Teléfono</ThOrden>
                  {(puedeEditar || puedeEliminar) && <th className="table-th text-right">Acciones</th>}
                </tr></thead>
                <tbody className="divide-y divide-slate-100">
                  {data.map(p => (
                    <tr key={p.id} className="table-row-hover align-top">
                      <td className="table-td text-sm font-medium text-carbon-900">{p.razon_social || '—'}</td>
                      <td className="table-td text-sm">{p.nombre || '—'}</td>
                      <td className="table-td text-xs font-mono whitespace-nowrap">
                        {p.numero_documento ? (
                          <>
                            <span className="text-[10px] text-slate-500 mr-1">{tipoDocumentoProveedor(p.numero_documento)}</span>
                            {p.numero_documento}
                          </>
                        ) : '—'}
                      </td>
                      <td className="table-td"><ChipsServicios servicios={p.servicios} /></td>
                      <td className="table-td text-xs max-w-[16rem] whitespace-pre-line break-words">{p.producto || '—'}</td>
                      <td className="table-td text-xs max-w-[16rem] whitespace-pre-line break-words">{p.direccion || '—'}</td>
                      <td className="table-td text-xs">{p.ubigeo?.distrito || '—'}</td>
                      <td className="table-td text-xs">{p.ubigeo?.provincia || '—'}</td>
                      <td className="table-td text-xs font-mono whitespace-nowrap">{p.telefono ? formatTelefono(p.telefono) : '—'}</td>
                      {(puedeEditar || puedeEliminar) && (
                        <td className="table-td text-right whitespace-nowrap">
                          {puedeEditar && (
                            <button type="button" onClick={() => abrirEditar(p)} className="text-brand-700 text-xs hover:underline">Editar</button>
                          )}
                          {puedeEliminar && (
                            <>
                              {puedeEditar && <span className="text-slate-300 mx-1.5">·</span>}
                              <button type="button" onClick={() => setAEliminar(p)} className="text-rose-600 text-xs hover:underline">Eliminar</button>
                            </>
                          )}
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* MÓVIL Y TABLET: cada proveedor es una tarjeta con los mismos datos. */}
            <ListaMovil hasta="lg">
              {data.map(p => (
                <FilaMovil
                  key={p.id}
                  codigo={documentoLegible(p.numero_documento)}
                  titulo={nombreProveedor(p)}
                  subtitulo={p.razon_social && p.nombre ? p.nombre : null}
                  chips={p.servicios?.length ? p.servicios.map(s => <span key={s} className="badge-blue text-[10px]">{s}</span>) : null}
                  datos={[
                    ['Producto', p.producto],
                    ['Dirección', p.direccion],
                    ['Distrito', p.ubigeo?.distrito],
                    ['Provincia', p.ubigeo?.provincia],
                    ['Teléfono', p.telefono ? formatTelefono(p.telefono) : null]
                  ]}
                  acciones={(puedeEditar || puedeEliminar) && (
                    <>
                      {puedeEditar && <AccionFila onClick={() => abrirEditar(p)}>Editar</AccionFila>}
                      {puedeEliminar && <AccionFila tono="rose" onClick={() => setAEliminar(p)}>Eliminar</AccionFila>}
                    </>
                  )}
                />
              ))}
            </ListaMovil>
          </>
        )}
        {!loading && data.length > 0 && (
          <Pagination page={page} pageSize={pageSize} total={total} totalPages={totalPages}
            onPage={setPage} onPageSize={setPageSize} />
        )}
      </div>

      <Modal open={open} onClose={cerrarModal} title={editando ? 'Editar proveedor' : 'Nuevo proveedor'} size="lg"
        footer={<>
          <button type="button" className="btn-secondary" onClick={cerrarModal} disabled={guardando}>Cancelar</button>
          <button type="submit" form={FORM_ID} className="btn-primary" disabled={guardando}>
            {guardando ? 'Guardando…' : (editando ? 'Guardar cambios' : 'Guardar')}
          </button>
        </>}>
        <form id={FORM_ID} onSubmit={guardar} className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <p className="sm:col-span-2 text-xs text-slate-500 -mb-1">
            Indica al menos la razón social (empresa) o el nombre (persona). El resto es opcional.
          </p>
          <div>
            <label className="label">Razón social</label>
            <input className="input" maxLength={200} value={form.razon_social}
              onChange={e => set({ razon_social: e.target.value })} />
          </div>
          <div>
            <label className="label">Nombre</label>
            <input className="input" maxLength={150} value={form.nombre}
              onChange={e => set({ nombre: e.target.value })} />
          </div>
          <div>
            <label className="label">RUC / DNI</label>
            <input className="input font-mono" inputMode="numeric" maxLength={11}
              pattern="\d{8}|\d{11}" title="RUC de 11 dígitos o DNI de 8"
              placeholder="11 dígitos (RUC) u 8 (DNI)"
              value={form.numero_documento}
              onChange={e => set({ numero_documento: e.target.value.replace(/\D/g, '').slice(0, 11) })} />
            {tipoDocumentoProveedor(form.numero_documento) && (
              <p className="text-[11px] text-slate-500 mt-0.5">{tipoDocumentoProveedor(form.numero_documento)}</p>
            )}
          </div>
          <div>
            <label className="label">Teléfono</label>
            <input className="input" type="tel" autoComplete="tel"
              placeholder="987 654 321 · (01) 456-7890"
              value={formatTelefono(form.telefono)}
              onChange={e => set({ telefono: sanearTelefonoContacto(e.target.value) })} />
          </div>

          <div className="sm:col-span-2">
            <label className="label">Servicios</label>
            <div className="flex flex-wrap gap-2">
              {[...catalogoServicios, ...serviciosFueraDeCatalogo].map(s => {
                const marcado = form.servicios.some(x => claveServicio(x) === claveServicio(s));
                return (
                  <button key={s} type="button" onClick={() => alternarServicio(s)} aria-pressed={marcado}
                    className={`rounded-full px-3 py-1 text-xs font-semibold ring-1 transition ${
                      marcado
                        ? 'bg-brand-600 text-white ring-brand-600 hover:bg-brand-700'
                        : 'bg-white text-carbon-700 ring-carbon-200 hover:bg-carbon-50'
                    }`}>
                    {marcado ? '✓ ' : ''}{s}
                  </button>
                );
              })}
            </div>
            <div className="mt-2 flex gap-2">
              <input className="input" placeholder="Otro servicio (ej. Electricidad)" maxLength={60}
                value={otroServicio}
                onChange={e => setOtroServicio(e.target.value)}
                onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); sumarOtroServicio(); } }} />
              <button type="button" className="btn-secondary whitespace-nowrap" onClick={sumarOtroServicio}
                disabled={!otroServicio.trim()}>Agregar</button>
            </div>
          </div>

          <div className="sm:col-span-2">
            <label className="label">Producto</label>
            <textarea className="textarea" rows="2" placeholder="Productos que ofrece o vende"
              value={form.producto} onChange={e => set({ producto: e.target.value })} />
          </div>
          <div className="sm:col-span-2">
            <label className="label">Dirección</label>
            <input className="input" value={form.direccion} onChange={e => set({ direccion: e.target.value })} />
          </div>

          {/* Ubicación: cascada oficial de ubigeo (la tabla muestra distrito y provincia). */}
          <div className="sm:col-span-2 grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="label">Departamento</label>
              <select className="select" value={form.departamento}
                onChange={e => set({ departamento: e.target.value, provincia: '', codigo_ubigeo: '' })}>
                <option value="">—</option>
                {departamentos.map(d => <option key={d} value={d}>{d}</option>)}
              </select>
            </div>
            <div>
              <label className="label">Provincia</label>
              <select className="select" disabled={!form.departamento} value={form.provincia}
                onChange={e => set({ provincia: e.target.value, codigo_ubigeo: '' })}>
                <option value="">—</option>
                {provinciasForm.map(p => <option key={p} value={p}>{p}</option>)}
              </select>
            </div>
            <div>
              <label className="label">Distrito</label>
              <select className="select" disabled={!form.provincia} value={form.codigo_ubigeo}
                onChange={e => set({ codigo_ubigeo: e.target.value })}>
                <option value="">—</option>
                {distritosForm.map(d => <option key={d.codigo} value={d.codigo}>{d.distrito}</option>)}
              </select>
            </div>
          </div>
        </form>
      </Modal>

      <Modal open={!!aEliminar} onClose={() => !eliminando && setAEliminar(null)} title="Eliminar proveedor" size="sm"
        footer={<>
          <button type="button" className="btn-secondary" onClick={() => setAEliminar(null)} disabled={eliminando}>Cancelar</button>
          <button type="button" onClick={eliminar} disabled={eliminando}
            className="inline-flex items-center gap-2 rounded-lg bg-rose-600 px-4 py-2 text-sm font-semibold text-white hover:bg-rose-700 disabled:opacity-40">
            {eliminando ? 'Eliminando…' : 'Eliminar'}
          </button>
        </>}>
        <p className="text-sm text-carbon-700">
          ¿Eliminar a <strong>{nombreProveedor(aEliminar)}</strong>
          {aEliminar?.numero_documento ? ` (${documentoLegible(aEliminar.numero_documento)})` : ''} del registro de proveedores?
        </p>
      </Modal>
    </>
  );
}
