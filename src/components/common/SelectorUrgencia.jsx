import { useEffect, useState } from 'react';
import {
  badgeUrgencia, esUrgenciaAnterior, etiquetaUrgencia, opcionesUrgencia
} from '../../utils/urgenciaAtencion.js';

/**
 * «Estado interno» de una emergencia o un correctivo en el listado (columna
 * nivel_urgencia; utils/urgenciaAtencion.js).
 *
 * Es informativo y de uso manual, así que quien gestiona el módulo lo cambia
 * aquí mismo, en cualquier estado del registro (PATCH /:id/urgencia), sin abrir
 * el formulario de edición, que se bloquea cuando el servicio ya salió a campo.
 * El cambio se ve al instante: no recarga la lista.
 *
 * Props:
 *  - modulo        'emergencia' | 'correctivo'
 *  - valor         nivel_urgencia actual (puede ser uno anterior: alta/media/baja)
 *  - puedeCambiar  si es false, solo muestra la insignia
 *  - onCambiar     async (nuevoValor) => void; si lanza, se conserva el valor
 */
export default function SelectorUrgencia({ modulo, valor, puedeCambiar, onCambiar }) {
  const [actual, setActual] = useState(valor);
  const [guardando, setGuardando] = useState(false);
  useEffect(() => { setActual(valor); }, [valor]);

  const anterior = esUrgenciaAnterior(modulo, actual);
  const texto = etiquetaUrgencia(actual);
  const ayudaAnterior = `Valor anterior al cambio de opciones (${texto}).`;

  if (!puedeCambiar) {
    if (!actual) return <span className="text-slate-400 text-xs">—</span>;
    return (
      <span className={`${badgeUrgencia(actual)} text-[10px] whitespace-nowrap`} title={anterior ? ayudaAnterior : 'Estado interno (informativo)'}>
        {texto}{anterior && ' (anterior)'}
      </span>
    );
  }

  const cambiar = async (e) => {
    const nuevo = e.target.value;
    if (!nuevo || nuevo === actual) return;
    setGuardando(true);
    try {
      await onCambiar(nuevo);
      setActual(nuevo);
    } catch {
      // El padre ya avisó del error; el select vuelve al valor guardado.
    } finally {
      setGuardando(false);
    }
  };

  // Insignia desplegable: el color es el de la opción y la flecha indica que se
  // puede cambiar.
  return (
    <span className="relative inline-flex items-center">
      <select
        value={actual || ''}
        onChange={cambiar}
        disabled={guardando}
        aria-label="Estado interno"
        title={anterior ? `${ayudaAnterior} Elija una de las opciones nuevas para reemplazarlo.` : 'Cambiar el estado interno (solo informativo)'}
        className={`${badgeUrgencia(actual)} text-[10px] whitespace-nowrap cursor-pointer appearance-none pr-5 border-0 focus:outline-none focus:ring-2 focus:ring-brand-300 disabled:opacity-60 disabled:cursor-wait`}
      >
        {!actual && <option value="" disabled>Sin definir</option>}
        {anterior && <option value={actual} disabled>{texto} (anterior)</option>}
        {opcionesUrgencia(modulo).map(u => <option key={u.codigo} value={u.codigo}>{u.etiqueta}</option>)}
      </select>
      <span aria-hidden="true" className="pointer-events-none absolute right-2 text-[8px] opacity-60">▼</span>
    </span>
  );
}
