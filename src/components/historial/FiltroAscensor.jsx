import { useEffect, useMemo, useState } from 'react';
import Combobox from '../common/Combobox.jsx';
import { historialAscensoresService } from '../../services';
import { opcionAscensor } from '../../utils/historialAscensores.js';

/**
 * Ascensores que el usuario puede elegir en los filtros del Historial: los que
 * su rol le deja ver (el técnico, solo los de sus servicios asignados), y los
 * tipos de registro que ese rol puede ver. Se cargan una vez y los comparten las
 * dos pestañas del módulo.
 */
export function useAscensoresHistorial() {
  const [estado, setEstado] = useState({ ascensores: [], tipos: [] });
  useEffect(() => {
    historialAscensoresService.ascensores()
      .then(r => setEstado({
        ascensores: Array.isArray(r?.data) ? r.data : [],
        tipos: Array.isArray(r?.tipos) ? r.tipos : []
      }))
      .catch(() => setEstado({ ascensores: [], tipos: [] }));
  }, []);
  return estado;
}

/**
 * Selector buscable de ascensor (código, ubicación, edificio o cliente).
 * `value` es el id como string ('' = todos), igual que el resto de filtros.
 */
export default function FiltroAscensor({ ascensores = [], value, onChange }) {
  const opciones = useMemo(() => ascensores.map(opcionAscensor), [ascensores]);
  return (
    <Combobox
      options={opciones}
      value={value ? Number(value) : null}
      onChange={v => onChange(v ? String(v) : '')}
      placeholder="Todos · código, edificio o cliente"
      emptyLabel="Sin ascensores"
    />
  );
}
