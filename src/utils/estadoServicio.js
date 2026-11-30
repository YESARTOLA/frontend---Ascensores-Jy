// Catálogo de estados del servicio y predicados asociados.
//
// Espejo de backend/utils/estadoServicio.js — mantener ambos en sincronía.

// Los cuatro estados del trabajo del técnico. El resto del catálogo es el
// circuito administrativo, que mueve contabilidad.
export const ESTADO_SERVICIO_PENDIENTE = 'Pendiente';
// Asignado = técnico Y fecha programada. Con solo una de las dos cosas el
// servicio se queda en Pendiente: no hay nada ejecutable en la agenda.
export const ESTADO_SERVICIO_ASIGNADO = 'Asignado';
// No se marca a mano: lo enciende el primer registro del técnico sobre el
// servicio (evidencia, guía, OT, observación o checklist de finalización).
export const ESTADO_SERVICIO_EN_CURSO = 'En curso';
// Cierre manual del trabajo de campo. Único: un cierre sin guía se reconoce por
// el estado de la GUÍA ("Observada"), no por un estado de servicio aparte.
export const ESTADO_SERVICIO_FINALIZADO = 'Finalizado';

export const ESTADOS_SERVICIO = [
  'Borrador',
  ESTADO_SERVICIO_PENDIENTE,
  ESTADO_SERVICIO_ASIGNADO,
  ESTADO_SERVICIO_EN_CURSO,
  ESTADO_SERVICIO_FINALIZADO,
  'En revisión administrativa',
  'A gestión de cobro',
  'En cobro',
  'Cobrado parcial',
  'Cobrado total',
  'Facturado',
  'Cerrado',
  'Cancelado'
];

// Estados pre-ejecución: el servicio aún no salió a campo. En estos estados se
// permite editar datos básicos (cliente, ascensores, precio, fecha, etc.) sin
// riesgo de romper historial, evidencias, guías, cobros o facturación.
export const ESTADOS_SERVICIO_EDITABLES = [
  'Borrador',
  ESTADO_SERVICIO_PENDIENTE,
  ESTADO_SERVICIO_ASIGNADO
];

// Estados "en gestión": el servicio está vivo en el flujo operativo, desde
// que se crea hasta que el técnico lo finaliza (antes de revisión/cobro). Es el
// universo que muestra la pantalla de Asignaciones.
export const ESTADOS_SERVICIO_EN_GESTION = [
  'Borrador',
  ESTADO_SERVICIO_PENDIENTE,
  ESTADO_SERVICIO_ASIGNADO,
  ESTADO_SERVICIO_EN_CURSO
];

// Estados post-ejecución (administrativo, contable o terminal). Mientras un
// servicio esté aquí — o en alguno que empiece por "Finalizado" — no se deben
// crear/modificar entregas, evidencias ni guías sobre él.
export const ESTADOS_POST_EJECUCION = [
  'En revisión administrativa',
  'A gestión de cobro',
  'En cobro',
  'Cobrado parcial',
  'Cobrado total',
  'Facturado',
  'Cerrado',
  'Cancelado'
];

export function estaServicioFinalizado(estadoServicio) {
  if (!estadoServicio) return false;
  if (estadoServicio.startsWith('Finalizado')) return true;
  return ESTADOS_POST_EJECUCION.includes(estadoServicio);
}

export function esServicioEditable(estadoServicio) {
  return ESTADOS_SERVICIO_EDITABLES.includes(estadoServicio);
}

// El servicio ya pasó por revisión administrativa o está en flujo posterior
// (cobro / facturación / cerrado / cancelado). Las guías de salida y sus
// observaciones técnicas no se deben crear/editar/eliminar a partir de aquí.
// Distinto de `estaServicioFinalizado` porque "Finalizado" sí permite todavía
// gestionar/regularizar la guía que faltó.
export function esServicioPostRevision(estadoServicio) {
  return ESTADOS_POST_EJECUCION.includes(estadoServicio);
}

// Administración (admin y super admin) sigue editando el expediente del servicio
// —evidencias y sus comentarios, guías, OT, observaciones, entregas— aunque ya
// esté revisado, cobrado, facturado o cerrado. Solo el cancelado queda fuera.
// Espejo de backend/utils/registrosTecnico.js (puedeEditarServicioCerrado).
export function puedeEditarServicioCerrado(esAdministracion, estadoServicio) {
  return !!esAdministracion && estadoServicio !== 'Cancelado';
}

// ¿El estado le congela el expediente a este usuario? A partir de la revisión
// administrativa, salvo para Administración. Para coordinación y el técnico
// equivale a `esServicioPostRevision`. Espejo de backend (expedienteCongelado).
export function expedienteCongelado(estadoServicio, esAdministracion) {
  if (!esServicioPostRevision(estadoServicio)) return false;
  return !puedeEditarServicioCerrado(esAdministracion, estadoServicio);
}

// Estados de atención de emergencias y correctivos: solo tres (En atención,
// Atendida, Cancelada; en el correctivo, en masculino). No se editan a mano: los
// deriva el servicio que atiende el caso. Espejo de backend/utils/estadoAtencion.js.
export const ESTADOS_EMERGENCIA = ['En atención', 'Atendida', 'Cancelada'];
export const ESTADOS_CORRECTIVO = ['En atención', 'Atendido', 'Cancelado'];
export const ESTADOS_ATENCION_RAPIDA = ['nueva', 'convertida', 'descartada'];

// Cerrado = ya no está en atención (atendido o cancelado): no se edita.
export function esEmergenciaCerrada(estado) {
  return !!estado && estado !== ESTADOS_EMERGENCIA[0];
}

export function esCorrectivoCerrado(estado) {
  return !!estado && estado !== ESTADOS_CORRECTIVO[0];
}

// EMERGENCIAS: edición abierta. El registro de la emergencia y los registros de
// ejecución de su servicio (evidencias, guía, OT, observaciones, checklist,
// informe del técnico) los edita CUALQUIER rol que ve la emergencia, en
// cualquier estado salvo cancelada; el técnico, solo si está asignado. Cada
// edición queda en el historial. Espejo de backend/utils/registrosTecnico.js
// (puedeEditarRegistrosEmergencia): el permiso real lo impone el servidor.
export const ROLES_EDICION_EMERGENCIA = ['super_admin', 'admin', 'coordinador', 'contabilidad', 'tecnico'];

/** ¿Se puede editar esta emergencia (fila del listado)? Solo la cancelada no. */
export function esEmergenciaEditable(estadoEmergencia) {
  return estadoEmergencia !== 'Cancelada';
}

/**
 * ¿Puede `user` editar los registros de ejecución de este servicio por ser de
 * una emergencia? `servicio` es el del detalle (trae `emergencia` y
 * `asignaciones`).
 */
export function puedeEditarRegistrosEmergencia(servicio, user) {
  if (!servicio?.emergencia || servicio.estado_servicio === 'Cancelado') return false;
  const rol = user?.rol_codigo;
  if (!ROLES_EDICION_EMERGENCIA.includes(rol)) return false;
  if (rol === 'tecnico') {
    return (servicio.asignaciones || []).some(a => a.id_tecnico === user.id_tecnico && a.estado !== 0);
  }
  return true;
}

export function esAtencionRapidaConvertida(estado) {
  return estado === 'convertida';
}
