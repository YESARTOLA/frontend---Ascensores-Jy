/**
 * Cuentas bancarias por empresa emisora (espejo de backend utils/cuentasEmpresa.js).
 *
 * Cada cuenta pertenece a una o más empresas (`ids_empresas`, se elige en
 * Configuración › Empresas y cuentas). Una cotización solo ofrece e imprime las
 * cuentas de SU empresa emisora: las de otras razones sociales no se jalan.
 */

/** Evento que emite el panel de empresas al crear, editar o eliminar una. */
export const EVENTO_EMPRESAS_CAMBIARON = 'empresas-emisoras:cambio';

/** Cuentas vinculadas a la empresa (id o string), en el orden recibido. */
export function cuentasDeEmpresa(cuentas, idEmpresa) {
  const id = Number(idEmpresa);
  if (!id) return [];
  return cuentas.filter(c => (c.ids_empresas || []).includes(id));
}

/**
 * Selección guardada acotada a las cuentas de la empresa. Sin selección
 * explícita (null, versiones antiguas o recién creadas) van todas las de la
 * empresa.
 */
export function seleccionDeEmpresa(seleccion, cuentasEmpresa) {
  if (!Array.isArray(seleccion)) return cuentasEmpresa.map(c => c.id);
  const ids = new Set(cuentasEmpresa.map(c => c.id));
  return seleccion.filter(id => ids.has(id));
}
