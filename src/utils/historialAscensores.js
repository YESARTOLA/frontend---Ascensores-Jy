/**
 * Catálogo de tipos del Historial «Por ascensor». Espejo de
 * backend utils/historialAscensores.js (TIPOS_HISTORIAL): mismos códigos y
 * mismo orden. Qué tipos ve cada rol lo decide el backend (`tipos` en la
 * respuesta); aquí solo viven etiquetas y colores.
 */
export const TIPOS_HISTORIAL = [
  { codigo: 'mantenimiento',   etiqueta: 'Mantenimientos',     singular: 'Mantenimiento',   color: '#16a34a' },
  { codigo: 'correctivo',      etiqueta: 'Correctivos',        singular: 'Correctivo',      color: '#d97706' },
  { codigo: 'emergencia',      etiqueta: 'Emergencias',        singular: 'Emergencia',      color: '#dc2626' },
  { codigo: 'atencion_rapida', etiqueta: 'Atenciones rápidas', singular: 'Atención rápida', color: '#0891b2' },
  { codigo: 'proyecto',        etiqueta: 'Proyectos',          singular: 'Proyecto',        color: '#1e40af' },
  { codigo: 'servicio',        etiqueta: 'Otros servicios',    singular: 'Servicio',        color: '#0ea5e9' },
  { codigo: 'observacion',     etiqueta: 'Observaciones',      singular: 'Observación',     color: '#ea580c' },
  { codigo: 'alerta',          etiqueta: 'Alertas',            singular: 'Alerta',          color: '#be123c' }
];

export const tipoHistorial = (codigo) => TIPOS_HISTORIAL.find(t => t.codigo === codigo) || null;

// Ayuda de cada tarjeta/columna: explica qué se cuenta.
export const AYUDA_TIPO = {
  mantenimiento: 'Visitas de mantenimiento (planes y servicios de mantenimiento)',
  correctivo: 'Correctivos registrados en el módulo de Correctivos',
  emergencia: 'Emergencias registradas en el módulo de Emergencias',
  atencion_rapida: 'Servicios cuyo subtipo es de atención rápida',
  proyecto: 'Proyectos que incluyen al ascensor',
  servicio: 'Servicios sin módulo operativo',
  observacion: 'Observaciones técnicas de sus servicios (incluye las que generaron alerta)',
  alerta: 'Observaciones técnicas que generaron alerta'
};

/**
 * Tipos que se muestran como tarjeta/columna: los que el rol puede ver, salvo
 * «Otros servicios» cuando no hay ninguno (es un caso residual).
 */
export function tiposAMostrar(tipos = [], totales = {}) {
  return TIPOS_HISTORIAL.filter(t => tipos.includes(t.codigo) && (t.codigo !== 'servicio' || (totales.servicio || 0) > 0));
}

// Roles que pueden abrir la ficha del ascensor (/ascensores/:id, ver App.jsx).
export const ROLES_FICHA_ASCENSOR = ['super_admin', 'admin', 'contabilidad', 'coordinador'];

/** Opción del Combobox de ascensores. */
export function opcionAscensor(a) {
  return {
    value: a.id,
    label: `${a.codigo}${a.ubicacion ? ` · ${a.ubicacion}` : ''}`,
    sublabel: [a.edificio?.nombre, a.cliente?.nombre, a.inactivo ? 'Inactivo' : null].filter(Boolean).join(' · ')
  };
}
