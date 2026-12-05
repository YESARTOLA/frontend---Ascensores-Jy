import { useEffect, useMemo, useState } from 'react';
import { usuariosService, tecnicosService } from '../services';
import PageHeader from '../components/common/PageHeader.jsx';
import Loader from '../components/common/Loader.jsx';
import Modal from '../components/common/Modal.jsx';
import ConfirmarEliminacion from '../components/common/ConfirmarEliminacion.jsx';
import { useAuth } from '../features/auth/AuthContext.jsx';
import Pagination, { usePaginatedList } from '../components/common/Pagination.jsx';
import ThOrden from '../components/common/ThOrden.jsx';
import { useToast } from '../components/common/Toast.jsx';
import { formatFecha, sanearTelefono, formatTelefono } from '../utils/formatters.js';
import { ROLES_CON_ALCANCE, esRolConAlcanceEdificios } from '../features/auth/alcance.js';

import { usePersistentState } from '../utils/usePersistentState.js';
const inicial = { nombres: '', correo: '', contrasena: '', id_rol: '', id_tecnico: '', telefono: '', acceso_servicios: 1, acceso_proyectos: 1, acceso_edificios: 1, acceso_obras: 1 };

// Área de acceso cuando el usuario tiene un ÚNICO ámbito (Servicios XOR Proyectos).
// Los roles sin alcance configurable siempre traen ambos ámbitos (1/1) desde el
// backend, así que esto solo distingue a Administradores/Coordinadores acotados
// a un área (p. ej. "AdminServicio" vs "AdminProyecto").
function areaAmbitoUnico(u) {
  const s = u.acceso_servicios ? 1 : 0;
  const p = u.acceso_proyectos ? 1 : 0;
  if (s + p !== 1) return null;
  return s ? 'Servicios' : 'Proyectos';
}

export default function Usuarios() {
  const [roles, setRoles] = useState([]);
  const [tecnicos, setTecnicos] = useState([]);
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState(inicial);
  const [editId, setEditId] = useState(null);
  const [credenciales, setCredenciales] = useState(null); // { correo, contrasena } tras crear nuevo usuario
  const [q, setQ] = usePersistentState('usuarios:q', '');
  // Usuario cuya eliminación se está confirmando (null = modal cerrado).
  const [aEliminar, setAEliminar] = useState(null);
  const toast = useToast();
  // Eliminar es solo del Super Admin, y nunca sobre su propio usuario (el
  // backend lo valida igual: DELETE /usuarios/:id).
  const { user, esSuperAdmin } = useAuth();
  const puedeEliminar = (u) => esSuperAdmin && u.id !== user?.id;

  const { data, loading, total, page, pageSize, totalPages, setPage, setPageSize, recargar, orden } =
    usePaginatedList(usuariosService.paginate, { q }, { initialPageSize: 25, persistKey: 'usuarios' });

  const copiar = async (texto, etiqueta) => {
    try {
      await navigator.clipboard.writeText(texto);
      toast.success(`${etiqueta} copiado`);
    } catch {
      toast.error('No se pudo copiar al portapapeles');
    }
  };

  // El campo "Técnico vinculado" solo aplica para el rol con codigo='tecnico'.
  // Usar el codigo (identificador estable en tbl_roles) en lugar del nombre.
  const esRolTecnico = useMemo(() => {
    const r = roles.find(r => String(r.id) === String(form.id_rol));
    return r?.codigo === 'tecnico';
  }, [roles, form.id_rol]);

  // Los checkboxes de ámbito (Servicios/Proyectos) solo aplican a roles con
  // alcance configurable (Administrador / Coordinador).
  const esRolConAlcance = useMemo(() => {
    const r = roles.find(r => String(r.id) === String(form.id_rol));
    return r ? ROLES_CON_ALCANCE.includes(r.codigo) : false;
  }, [roles, form.id_rol]);

  // El alcance por tipo de ubicación (Edificios / Obras) solo aplica al Administrador.
  const esRolConAlcanceEdif = useMemo(() => {
    const r = roles.find(r => String(r.id) === String(form.id_rol));
    return r ? esRolConAlcanceEdificios(r.codigo) : false;
  }, [roles, form.id_rol]);

  const cambiarRol = (idRol) => {
    setForm(f => {
      const nuevoRol = roles.find(r => String(r.id) === String(idRol));
      const sigueSiendoTecnico = nuevoRol?.codigo === 'tecnico';
      return {
        ...f,
        id_rol: idRol,
        id_tecnico: sigueSiendoTecnico ? f.id_tecnico : ''
      };
    });
  };

  // Los usuarios se cargan/paginan vía usePaginatedList. Los roles son un
  // catálogo fijo y se traen una sola vez; los técnicos, cada vez que se abre el
  // formulario, porque la cuenta vinculada a cada uno (`usuario`) cambia al
  // guardar otro usuario.
  useEffect(() => {
    usuariosService.roles().then(setRoles).catch(() => {});
  }, []);
  useEffect(() => {
    if (open) tecnicosService.list().then(setTecnicos).catch(() => {});
  }, [open]);
  const cargar = recargar;

  // Técnicos que se pueden vincular: los que aún no tienen cuenta y, al editar,
  // el que ya tiene este usuario. El backend lo valida igual al guardar. Un
  // usuario eliminado no cuenta como vínculo (el backend ya lo descarta).
  const tecnicosVinculables = useMemo(
    () => tecnicos.filter(t => !t.usuario || t.usuario.id === editId),
    [tecnicos, editId]
  );

  const abrirEdit = (u) => {
    setForm({
      nombres: u.nombres, correo: u.correo, contrasena: '',
      id_rol: u.id_rol, id_tecnico: u.id_tecnico || '', telefono: sanearTelefono(u.telefono || ''),
      acceso_servicios: u.acceso_servicios ?? 1, acceso_proyectos: u.acceso_proyectos ?? 1,
      acceso_edificios: u.acceso_edificios ?? 1, acceso_obras: u.acceso_obras ?? 1
    });
    setEditId(u.id);
    setOpen(true);
  };

  const guardar = async (e) => {
    e.preventDefault();
    if (esRolConAlcance && !form.acceso_servicios && !form.acceso_proyectos) {
      toast.error('Marca al menos un ámbito: Servicios o Proyectos');
      return;
    }
    if (esRolConAlcanceEdif && !form.acceso_edificios && !form.acceso_obras) {
      toast.error('Marca al menos un tipo de ubicación: Edificios u Obras');
      return;
    }
    try {
      const payload = { ...form };
      if (editId && !payload.contrasena) delete payload.contrasena;
      const esCreacion = !editId;
      const credencialesCreadas = esCreacion ? { correo: payload.correo, contrasena: payload.contrasena } : null;
      if (editId) await usuariosService.update(editId, payload);
      else await usuariosService.create(payload);
      toast.success('Usuario guardado');
      setOpen(false);
      setForm(inicial);
      cargar();
      if (credencialesCreadas) setCredenciales(credencialesCreadas);
    } catch (err) { toast.error(err.response?.data?.error || 'Error'); }
  };

  const eliminar = async () => {
    try {
      await usuariosService.remove(aEliminar.id);
      toast.success(`Usuario ${aEliminar.nombres} eliminado`);
      setAEliminar(null);
      cargar();
    } catch (err) {
      toast.error(err.response?.data?.error || 'No se pudo eliminar el usuario');
    }
  };

  return (
    <>
      <PageHeader title="Usuarios" subtitle={`${total} usuario(s)`}
        actions={<button onClick={() => { setForm(inicial); setEditId(null); setOpen(true); }} className="btn-primary">+ Nuevo usuario</button>} />
      <div className="card mb-4">
        <div className="p-3">
          <label className="label">Buscar</label>
          <input className="input" placeholder="Nombre o correo…" value={q} onChange={e => setQ(e.target.value)} />
        </div>
      </div>
      <div className="card">
        {loading ? <Loader /> : (
          <>
            <div className="overflow-x-auto scroll-thin">
              <table className="table-base">
                <thead><tr>
                  <ThOrden campo="nombre" orden={orden}>Nombre</ThOrden><ThOrden campo="correo" orden={orden}>Correo</ThOrden>
                  <ThOrden campo="rol" orden={orden}>Rol</ThOrden><ThOrden campo="tecnico" orden={orden}>Técnico</ThOrden>
                  <ThOrden campo="ultimo_login" orden={orden}>Último login</ThOrden><ThOrden campo="estado" orden={orden}>Estado</ThOrden>
                  <ThOrden className="text-right">Acciones</ThOrden>
                </tr></thead>
                <tbody className="divide-y divide-slate-100">
                  {data.length === 0 && <tr><td colSpan="7" className="table-td text-center text-slate-400 py-6">Sin usuarios</td></tr>}
                  {data.map(u => (
                    <tr key={u.id} className="table-row-hover">
                      <td className="table-td font-medium text-sm">{u.nombres}</td>
                      <td className="table-td text-xs font-mono">{u.correo}</td>
                      <td className="table-td text-xs">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span>{u.rol?.nombre}</span>
                          {(() => {
                            const area = areaAmbitoUnico(u);
                            if (!area) return null;
                            const clase = area === 'Servicios'
                              ? 'bg-sky-50 text-sky-700 ring-sky-100'
                              : 'bg-violet-50 text-violet-700 ring-violet-100';
                            return <span className={`inline-flex items-center px-1.5 py-0.5 rounded-full text-[10px] font-medium ring-1 ${clase}`}>{area}</span>;
                          })()}
                        </div>
                      </td>
                      <td className="table-td text-xs">{u.tecnico?.nombre || '—'}</td>
                      <td className="table-td text-xs">{formatFecha(u.ultimo_login) || '—'}</td>
                      <td className="table-td"><span className={u.estado === 1 ? 'badge-green' : 'badge-gray'}>{u.estado === 1 ? 'Activo' : 'Inactivo'}</span></td>
                      <td className="table-td text-right whitespace-nowrap">
                        <button onClick={() => abrirEdit(u)} className="text-xs text-brand-700">Editar</button>
                        {puedeEliminar(u) && (
                          <button onClick={() => setAEliminar(u)} className="ml-3 text-xs text-rose-600 hover:text-rose-700">Eliminar</button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pagination page={page} pageSize={pageSize} total={total} totalPages={totalPages}
              onPage={setPage} onPageSize={setPageSize} />
          </>
        )}
      </div>

      <Modal open={open} onClose={() => setOpen(false)} title={editId ? 'Editar usuario' : 'Nuevo usuario'}
        footer={<><button className="btn-secondary" onClick={() => setOpen(false)}>Cancelar</button><button className="btn-primary" onClick={guardar}>Guardar</button></>}>
        <form onSubmit={guardar} className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="sm:col-span-2"><label className="label">Nombre completo *</label><input className="input" required value={form.nombres} onChange={e => setForm(f => ({ ...f, nombres: e.target.value }))} /></div>
          <div><label className="label">Correo *</label><input type="email" className="input" required value={form.correo} onChange={e => setForm(f => ({ ...f, correo: e.target.value }))} /></div>
          <div><label className="label">{editId ? 'Nueva contraseña (opcional)' : 'Contraseña *'}</label><input type="password" className="input" required={!editId} value={form.contrasena} onChange={e => setForm(f => ({ ...f, contrasena: e.target.value }))} /></div>
          <div><label className="label">Rol *</label><select className="select" required value={form.id_rol} onChange={e => cambiarRol(e.target.value)}><option value="">—</option>{roles.map(r => <option key={r.id} value={r.id}>{r.nombre}</option>)}</select></div>
          {esRolTecnico && (
            <div>
              <label className="label">Técnico vinculado</label>
              <select className="select" value={form.id_tecnico} onChange={e => setForm(f => ({ ...f, id_tecnico: e.target.value }))}>
                <option value="">—</option>
                {tecnicosVinculables.map(t => <option key={t.id} value={t.id}>{t.nombre}</option>)}
              </select>
              {tecnicos.length > 0 && tecnicosVinculables.length === 0 && (
                <p className="text-xs text-slate-500 mt-1">Todos los técnicos ya tienen un usuario vinculado.</p>
              )}
            </div>
          )}
          {esRolConAlcance && (
            <div className="sm:col-span-2">
              <label className="label">Ámbito de acceso *</label>
              <div className="flex flex-wrap gap-x-6 gap-y-2 mt-1">
                <label className="flex items-center gap-2 text-sm cursor-pointer">
                  <input type="checkbox" checked={!!form.acceso_servicios}
                    onChange={e => setForm(f => ({ ...f, acceso_servicios: e.target.checked ? 1 : 0 }))} />
                  Servicios
                </label>
                <label className="flex items-center gap-2 text-sm cursor-pointer">
                  <input type="checkbox" checked={!!form.acceso_proyectos}
                    onChange={e => setForm(f => ({ ...f, acceso_proyectos: e.target.checked ? 1 : 0 }))} />
                  Proyectos
                </label>
              </div>
              <p className="text-xs text-slate-500 mt-1">Define a qué clientes y módulos accede el usuario. Marca al menos uno.</p>
            </div>
          )}
          {esRolConAlcanceEdif && (
            <div className="sm:col-span-2">
              <label className="label">Tipo de ubicación *</label>
              <div className="flex flex-wrap gap-x-6 gap-y-2 mt-1">
                <label className="flex items-center gap-2 text-sm cursor-pointer">
                  <input type="checkbox" checked={!!form.acceso_edificios}
                    onChange={e => setForm(f => ({ ...f, acceso_edificios: e.target.checked ? 1 : 0 }))} />
                  Edificios
                </label>
                <label className="flex items-center gap-2 text-sm cursor-pointer">
                  <input type="checkbox" checked={!!form.acceso_obras}
                    onChange={e => setForm(f => ({ ...f, acceso_obras: e.target.checked ? 1 : 0 }))} />
                  Obras
                </label>
              </div>
              <p className="text-xs text-slate-500 mt-1">Limita al Administrador a ver solo Edificios, solo Obras o ambos (ubicaciones y todo lo que cuelga de ellas). Marca al menos uno.</p>
            </div>
          )}
          <div><label className="label">Teléfono</label><input
            className="input"
            type="tel" inputMode="numeric" autoComplete="tel"
            placeholder="9XX XXX XXX"
            pattern="9\d{2} \d{3} \d{3}"
            title="Celular peruano: 9 dígitos comenzando con 9"
            value={formatTelefono(form.telefono)}
            onChange={e => setForm(f => ({ ...f, telefono: sanearTelefono(e.target.value) }))}
          /></div>
        </form>
      </Modal>

      <ConfirmarEliminacion
        open={aEliminar !== null}
        onClose={() => setAEliminar(null)}
        titulo="Eliminar usuario"
        textoBoton="Eliminar usuario"
        descripcion={aEliminar && (
          <div className="space-y-2">
            <p>
              Se eliminará a <strong>{aEliminar.nombres}</strong> ({aEliminar.correo}).
            </p>
            <ul className="list-disc pl-5 space-y-1">
              <li>Ya no podrá ingresar al sistema; si tiene una sesión abierta, se cerrará.</li>
              <li>Dejará de aparecer en esta lista y en los selectores de personas.</li>
              <li>Sus registros, reportes, historial y auditoría se conservan con su nombre.</li>
            </ul>
            <p>No se puede deshacer desde la aplicación.</p>
          </div>
        )}
        onConfirmar={eliminar}
      />

      <Modal
        open={credenciales !== null}
        onClose={() => setCredenciales(null)}
        title="Credenciales del nuevo usuario"
        size="sm"
        footer={<>
          <button
            type="button"
            className="btn-secondary"
            onClick={() => credenciales && copiar(`${credenciales.correo}\n${credenciales.contrasena}`, 'Credenciales')}
          >Copiar ambos</button>
          <button type="button" className="btn-primary" onClick={() => setCredenciales(null)}>Listo</button>
        </>}
      >
        {credenciales && (
          <div className="space-y-4">
            <p className="text-xs text-slate-500">
              Guarda o comparte estas credenciales ahora. Por seguridad la contraseña no se podrá volver a ver luego de cerrar esta ventana.
            </p>
            <div>
              <label className="label">Correo</label>
              <div className="flex gap-2">
                <input className="input flex-1 font-mono text-sm" readOnly value={credenciales.correo} onFocus={e => e.target.select()} />
                <button type="button" className="btn-secondary text-xs" onClick={() => copiar(credenciales.correo, 'Correo')}>Copiar</button>
              </div>
            </div>
            <div>
              <label className="label">Contraseña</label>
              <div className="flex gap-2">
                <input className="input flex-1 font-mono text-sm" readOnly value={credenciales.contrasena} onFocus={e => e.target.select()} />
                <button type="button" className="btn-secondary text-xs" onClick={() => copiar(credenciales.contrasena, 'Contraseña')}>Copiar</button>
              </div>
            </div>
          </div>
        )}
      </Modal>
    </>
  );
}
