import PageHeader from '../components/common/PageHeader.jsx';
import CuentasBancariasPanel from '../components/configuracion/CuentasBancariasPanel.jsx';
import EmpresasEmisorasPanel from '../components/configuracion/EmpresasEmisorasPanel.jsx';
import ChecklistPlantillasPanel from '../components/configuracion/ChecklistPlantillasPanel.jsx';
import ParametrosOperativosPanel from '../components/configuracion/ParametrosOperativosPanel.jsx';
import ClasificacionesPanel from '../components/clientes/ClasificacionesPanel.jsx';
import { usePersistentState } from '../utils/usePersistentState.js';

// Pestañas del módulo, agrupando las secciones por tipo de configuración.
const PESTANAS = [
  {
    value: 'operacion',
    label: 'Operación',
    secciones: [
      { titulo: 'Parámetros operativos', panel: ParametrosOperativosPanel },
      { titulo: 'Checklist de finalización de servicio', panel: ChecklistPlantillasPanel }
    ]
  },
  {
    value: 'empresas',
    label: 'Empresas y cuentas',
    secciones: [
      { titulo: 'Empresas emisoras (razón social y RUC)', panel: EmpresasEmisorasPanel },
      { titulo: 'Cuentas bancarias', panel: CuentasBancariasPanel }
    ]
  },
  {
    value: 'clientes',
    label: 'Clientes',
    secciones: [
      { titulo: 'Clasificaciones de cliente', panel: ClasificacionesPanel }
    ]
  }
];

function Pestanas({ value, onChange }) {
  return (
    <div className="flex flex-wrap gap-1 mb-4 border-b border-slate-200" role="tablist">
      {PESTANAS.map(p => {
        const activo = value === p.value;
        return (
          <button key={p.value} type="button" role="tab" aria-selected={activo} onClick={() => onChange(p.value)}
            className={`px-3 py-2 text-sm font-medium border-b-2 -mb-px transition ${activo
              ? 'border-brand-600 text-brand-700'
              : 'border-transparent text-slate-500 hover:text-slate-700'}`}>
            {p.label}
          </button>
        );
      })}
    </div>
  );
}

export default function Configuracion() {
  // La pestaña elegida se conserva al salir y volver al módulo.
  const [guardada, setPestana] = usePersistentState('configuracion:pestana', 'operacion');
  const actual = PESTANAS.find(p => p.value === guardada) || PESTANAS[0];

  return (
    <>
      <PageHeader
        title="Configuración"
        subtitle="Parámetros y catálogos del sistema"
        eyebrow="Configuración"
      />
      <Pestanas value={actual.value} onChange={setPestana} />
      <div className="space-y-5">
        {actual.secciones.map(({ titulo, panel: Panel }) => (
          <div key={titulo} className="card">
            <div className="card-header">
              <h3 className="card-title">{titulo}</h3>
            </div>
            <div className="card-body">
              <Panel />
            </div>
          </div>
        ))}
      </div>
    </>
  );
}
