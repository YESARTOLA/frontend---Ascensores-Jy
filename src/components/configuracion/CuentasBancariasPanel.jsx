import { useEffect, useRef, useState } from 'react';
import { useToast } from '../common/Toast.jsx';
import { cuentasBancariasService, empresasEmisorasService } from '../../services';
import { useOrdenLocal } from '../../hooks/useOrdenTabla.js';
import ThOrden from '../common/ThOrden.jsx';
import { EVENTO_EMPRESAS_CAMBIARON } from '../../utils/cuentasEmpresa.js';

const formVacio = (catalogos, empresas = []) => ({
  nombre: '',
  banco: '',
  tipo_cuenta: catalogos?.tipos_cuenta?.[0]?.codigo || '',
  moneda: catalogos?.monedas?.[0]?.codigo || '',
  numero_cuenta: '',
  cci: '',
  titular: '',
  orden: 0,
  // Con una sola empresa no hay nada que elegir: se propone esa.
  ids_empresas: empresas.length === 1 ? [empresas[0].id] : []
});

/** Razones sociales de las empresas activas de la cuenta. */
const empresasDe = (c) => (c.empresas || []).map(e => e.razon_social).join(', ');

export default function CuentasBancariasPanel() {
  const toast = useToast();
  const [catalogos, setCatalogos] = useState({ tipos_cuenta: [], monedas: [] });
  const [cuentas, setCuentas] = useState([]);
  const [empresas, setEmpresas] = useState([]);
  const [cargando, setCargando] = useState(false);
  const [editandoId, setEditandoId] = useState(null);
  const [form, setForm] = useState(formVacio({}));
  const [guardando, setGuardando] = useState(false);
  const guardandoRef = useRef(false);
  // Orden visual por cabecera: solo reordena la tabla; el «Orden de aparición»
  // guardado de cada cuenta no se toca.
  const { filas: cuentasOrdenadas, orden: ordenTabla } = useOrdenLocal(cuentas, {
    orden: 'orden',
    nombre: 'nombre',
    banco: 'banco',
    tipo_moneda: c => `${c.tipo_cuenta} · ${c.moneda}`,
    numero: 'numero_cuenta',
    cci: 'cci',
    titular: 'titular',
    empresas: empresasDe
  });

  const recargar = async () => {
    setCargando(true);
    try {
      const data = await cuentasBancariasService.list();
      setCuentas(data);
    } finally {
      setCargando(false);
    }
  };

  const cargarEmpresas = () => empresasEmisorasService.list()
    .then(es => {
      const lista = Array.isArray(es) ? es : [];
      setEmpresas(lista);
      // Una empresa eliminada deja de ofrecerse en el formulario.
      setForm(f => ({ ...f, ids_empresas: f.ids_empresas.filter(id => lista.some(e => e.id === id)) }));
      return lista;
    })
    .catch(() => []);

  useEffect(() => {
    Promise.all([cuentasBancariasService.catalogos(), cargarEmpresas()]).then(([c, emps]) => {
      setCatalogos(c);
      setForm(f => {
        const base = formVacio(c, emps);
        return {
          ...base, ...f,
          tipo_cuenta: f.tipo_cuenta || base.tipo_cuenta,
          moneda: f.moneda || base.moneda,
          ids_empresas: f.ids_empresas.length ? f.ids_empresas : base.ids_empresas
        };
      });
    });
    recargar();
    // Empresas creadas, editadas o eliminadas en el panel de al lado: se
    // refrescan la lista del formulario y los nombres de la tabla.
    const alCambiarEmpresas = () => { cargarEmpresas(); recargar(); };
    window.addEventListener(EVENTO_EMPRESAS_CAMBIARON, alCambiarEmpresas);
    return () => window.removeEventListener(EVENTO_EMPRESAS_CAMBIARON, alCambiarEmpresas);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const empezarNueva = () => {
    setEditandoId(null);
    setForm(formVacio(catalogos, empresas));
  };

  const empezarEditar = (cuenta) => {
    setEditandoId(cuenta.id);
    setForm({
      nombre: cuenta.nombre || '',
      banco: cuenta.banco,
      tipo_cuenta: cuenta.tipo_cuenta,
      moneda: cuenta.moneda,
      numero_cuenta: cuenta.numero_cuenta,
      cci: cuenta.cci || '',
      titular: cuenta.titular,
      orden: cuenta.orden ?? 0,
      ids_empresas: (cuenta.empresas || []).map(e => e.id)
    });
  };

  const alternarEmpresa = (id, marcada) => setForm(f => ({
    ...f,
    ids_empresas: marcada ? [...f.ids_empresas, id] : f.ids_empresas.filter(x => x !== id)
  }));

  const guardar = async (e) => {
    e.preventDefault();
    if (guardandoRef.current) return;
    if (form.ids_empresas.length === 0) {
      toast.error('Elige al menos una empresa emisora para la cuenta');
      return;
    }
    guardandoRef.current = true;
    setGuardando(true);
    try {
      const payload = {
        ...form,
        nombre: form.nombre?.trim(),
        orden: Number(form.orden) || 0,
        cci: form.cci?.trim() || null
      };
      if (editandoId) {
        await cuentasBancariasService.update(editandoId, payload);
        toast.success('Cuenta actualizada');
      } else {
        await cuentasBancariasService.create(payload);
        toast.success('Cuenta agregada');
      }
      empezarNueva();
      await recargar();
    } catch (err) {
      toast.error(err.response?.data?.error || 'Error al guardar la cuenta');
    } finally {
      guardandoRef.current = false;
      setGuardando(false);
    }
  };

  const eliminar = async (cuenta) => {
    if (!window.confirm(`¿Eliminar la cuenta "${cuenta.nombre}" (${cuenta.banco} · ${cuenta.numero_cuenta})?`)) return;
    try {
      await cuentasBancariasService.remove(cuenta.id);
      toast.success('Cuenta eliminada');
      if (editandoId === cuenta.id) empezarNueva();
      await recargar();
    } catch (err) {
      toast.error(err.response?.data?.error || 'Error al eliminar');
    }
  };

  const sinEmpresa = cuentas.filter(c => !(c.empresas || []).length).length;

  return (
    <div className="space-y-5">
      <p className="text-xs text-carbon-500">
        Cada cuenta pertenece a una o más empresas emisoras: una cotización solo ofrece e imprime en su PDF las cuentas
        de la empresa con la que se emite. También aparecen en el selector al registrar un pago.
      </p>

      <form onSubmit={guardar} className="grid grid-cols-1 sm:grid-cols-2 gap-3 border-b border-carbon-100 pb-4">
        <div className="sm:col-span-2 flex items-center justify-between">
          <h4 className="text-sm font-semibold text-carbon-700">
            {editandoId ? 'Editar cuenta' : 'Nueva cuenta'}
          </h4>
          {editandoId && (
            <button type="button" className="text-xs text-carbon-500 hover:text-carbon-800" onClick={empezarNueva}>
              Cancelar edición
            </button>
          )}
        </div>

        <div className="sm:col-span-2">
          <label className="label">Nombre de la cuenta *</label>
          <input className="input" required maxLength={120} placeholder="Ej. Cuenta principal BCP soles"
            value={form.nombre}
            onChange={e => setForm(f => ({ ...f, nombre: e.target.value }))} />
        </div>
        <div>
          <label className="label">Banco *</label>
          <input className="input" required value={form.banco}
            onChange={e => setForm(f => ({ ...f, banco: e.target.value }))} />
        </div>
        <div>
          <label className="label">Tipo de cuenta *</label>
          <select className="select" required value={form.tipo_cuenta}
            onChange={e => setForm(f => ({ ...f, tipo_cuenta: e.target.value }))}>
            {catalogos.tipos_cuenta.map(t => <option key={t.codigo} value={t.codigo}>{t.etiqueta}</option>)}
          </select>
        </div>
        <div>
          <label className="label">Moneda *</label>
          <select className="select" required value={form.moneda}
            onChange={e => setForm(f => ({ ...f, moneda: e.target.value }))}>
            {catalogos.monedas.map(m => <option key={m.codigo} value={m.codigo}>{m.etiqueta}</option>)}
          </select>
        </div>
        <div>
          <label className="label">Orden de aparición</label>
          <input type="number" step="1" className="input" value={form.orden}
            onChange={e => setForm(f => ({ ...f, orden: e.target.value }))} />
        </div>
        <div>
          <label className="label">Número de cuenta *</label>
          <input className="input" required value={form.numero_cuenta}
            onChange={e => setForm(f => ({ ...f, numero_cuenta: e.target.value }))} />
        </div>
        <div>
          <label className="label">CCI</label>
          <input className="input" value={form.cci}
            onChange={e => setForm(f => ({ ...f, cci: e.target.value }))} />
        </div>
        <div className="sm:col-span-2">
          <label className="label">Titular *</label>
          <input className="input" required value={form.titular}
            onChange={e => setForm(f => ({ ...f, titular: e.target.value }))} />
        </div>

        <div className="sm:col-span-2">
          <label className="label">Empresas emisoras *</label>
          {empresas.length === 0 ? (
            <p className="text-xs text-amber-700">Primero registra una empresa emisora.</p>
          ) : (
            <div className="flex flex-wrap gap-2">
              {empresas.map(emp => {
                const marcada = form.ids_empresas.includes(emp.id);
                return (
                  <label key={emp.id}
                    className={`flex items-center gap-2 rounded-lg ring-1 px-3 py-2 cursor-pointer text-sm ${marcada ? 'ring-brand-300 bg-brand-50/40' : 'ring-carbon-200'}`}>
                    <input type="checkbox" checked={marcada} onChange={e => alternarEmpresa(emp.id, e.target.checked)} />
                    <span className="font-medium text-carbon-800">{emp.razon_social}</span>
                    <span className="text-xs text-carbon-500">RUC {emp.ruc}</span>
                  </label>
                );
              })}
            </div>
          )}
          <p className="text-[11px] text-carbon-400 mt-1">
            La cuenta solo se ofrecerá en las cotizaciones emitidas con las empresas marcadas.
          </p>
        </div>

        <div className="sm:col-span-2 flex justify-end">
          <button type="submit" className="btn-primary" disabled={guardando}>
            {guardando ? 'Guardando…' : (editandoId ? 'Actualizar cuenta' : 'Agregar cuenta')}
          </button>
        </div>
      </form>

      <div>
        <h4 className="text-sm font-semibold text-carbon-700 mb-2">Cuentas registradas</h4>
        {sinEmpresa > 0 && (
          <p className="text-xs text-amber-700 bg-amber-50 ring-1 ring-amber-200 rounded-md px-3 py-2 mb-2">
            {sinEmpresa === 1 ? '1 cuenta no tiene' : `${sinEmpresa} cuentas no tienen`} empresa emisora: no saldrán en
            ninguna cotización hasta que las edites y marques su empresa.
          </p>
        )}
        {cargando ? (
          <div className="text-sm text-carbon-500">Cargando…</div>
        ) : cuentas.length === 0 ? (
          <div className="text-sm text-carbon-500">Aún no hay cuentas registradas.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="table-base">
              <thead>
                <tr>
                  <ThOrden campo="orden" orden={ordenTabla} className="text-center">Orden</ThOrden>
                  <ThOrden campo="nombre" orden={ordenTabla}>Nombre</ThOrden>
                  <ThOrden campo="banco" orden={ordenTabla}>Banco</ThOrden>
                  <ThOrden campo="tipo_moneda" orden={ordenTabla}>Tipo / Moneda</ThOrden>
                  <ThOrden campo="numero" orden={ordenTabla}>N° de cuenta</ThOrden>
                  <ThOrden campo="cci" orden={ordenTabla}>CCI</ThOrden>
                  <ThOrden campo="titular" orden={ordenTabla}>Titular</ThOrden>
                  <ThOrden campo="empresas" orden={ordenTabla}>Empresas</ThOrden>
                  <th className="table-th text-right">Acciones</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-carbon-100">
                {cuentasOrdenadas.map(c => (
                  <tr key={c.id} className="table-row-hover">
                    <td className="table-td text-xs text-center">{c.orden}</td>
                    <td className="table-td text-xs font-medium">{c.nombre}</td>
                    <td className="table-td text-xs">{c.banco}</td>
                    <td className="table-td text-xs">{c.tipo_cuenta} · {c.moneda}</td>
                    <td className="table-td text-xs font-mono">{c.numero_cuenta}</td>
                    <td className="table-td text-xs font-mono">{c.cci || '—'}</td>
                    <td className="table-td text-xs">{c.titular}</td>
                    <td className="table-td text-xs">
                      {(c.empresas || []).length
                        ? c.empresas.map(e => <div key={e.id}>{e.razon_social}</div>)
                        : <span className="badge-amber">Sin empresa</span>}
                    </td>
                    <td className="table-td text-right whitespace-nowrap">
                      <button type="button" onClick={() => empezarEditar(c)}
                        className="btn-ghost text-xs !py-1 !px-2 mr-1">Editar</button>
                      <button type="button" onClick={() => eliminar(c)}
                        className="text-xs text-red-600 hover:underline">Eliminar</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
