/**
 * «Estado interno» de emergencias y correctivos (columna `nivel_urgencia`; antes
 * se mostraba como «Urgencia»). Espejo de
 * backend utils/urgenciaAtencion.js.
 *
 * Es un dato SOLO INFORMATIVO que se fija a mano: no decide la prioridad del
 * servicio ni nada más, y se puede cambiar en cualquier momento desde el
 * listado (SelectorUrgencia), aunque el servicio ya esté en campo o cerrado.
 *
 *   Emergencias: En seguimiento · Cotizado · Aceptado
 *   Correctivos: Urgente · Programación · Importación
 *
 * Los registros anteriores conservan su valor antiguo (alta / media / baja), que
 * se muestra en gris como «valor anterior» hasta que se elija una opción nueva.
 */

export const URGENCIAS = {
  emergencia: [
    { codigo: 'en_seguimiento', etiqueta: 'En seguimiento', badge: 'badge-amber' },
    { codigo: 'cotizado', etiqueta: 'Cotizado', badge: 'badge-blue' },
    { codigo: 'aceptado', etiqueta: 'Aceptado', badge: 'badge-green' }
  ],
  correctivo: [
    { codigo: 'urgente', etiqueta: 'Urgente', badge: 'badge-red' },
    { codigo: 'programacion', etiqueta: 'Programación', badge: 'badge-blue' },
    { codigo: 'importacion', etiqueta: 'Importación', badge: 'badge-violet' }
  ]
};

// Valor con que nace el registro (preseleccionado en los formularios).
export const URGENCIA_INICIAL = { emergencia: 'en_seguimiento', correctivo: 'programacion' };

// Niveles de antes del cambio (y los de Atención rápida, que los conserva).
const NIVELES_ANTERIORES = { alta: 'Alta', media: 'Media', baja: 'Baja', seguimiento: 'Seguimiento' };

const opcion = (valor) =>
  URGENCIAS.emergencia.find(u => u.codigo === valor) || URGENCIAS.correctivo.find(u => u.codigo === valor);

/** ¿Es un valor de antes del cambio (alta/media/baja) para este módulo? */
export const esUrgenciaAnterior = (modulo, valor) =>
  Boolean(valor) && !(URGENCIAS[modulo] || []).some(u => u.codigo === valor);

/** Texto para mostrar; sirve para cualquier módulo y para los valores anteriores. */
export function etiquetaUrgencia(valor) {
  if (!valor) return '';
  return opcion(valor)?.etiqueta
    || NIVELES_ANTERIORES[valor]
    || String(valor).charAt(0).toUpperCase() + String(valor).slice(1).replace(/_/g, ' ');
}

/** Clase de la insignia: color de la opción; gris para los valores anteriores. */
export const badgeUrgencia = (valor) => opcion(valor)?.badge || 'badge-gray';

/** Etiqueta del filtro «Todas las urgencias» + opciones del módulo, para un <select>. */
export const opcionesUrgencia = (modulo) => URGENCIAS[modulo] || [];
