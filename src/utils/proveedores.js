// Registro de proveedores. Espejo de backend/utils/proveedores.js (las reglas
// mandan allí; aquí solo se adelantan en el formulario).

// Catálogo base de servicios: se eligen con un clic y se pueden agregar otros.
export const SERVICIOS_PROVEEDOR = ['Venta', 'Reparación', 'Pintura', 'Soldador'];

/** Clave de comparación de servicios: minúsculas y sin tildes. */
export const claveServicio = (s) =>
  String(s ?? '').replace(/\s+/g, ' ').trim().normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/**
 * Agrega un servicio escrito a mano a la lista: sin duplicados (sin importar
 * mayúsculas ni tildes) y con la grafía del catálogo si coincide con uno.
 */
export function agregarServicio(lista, valor, catalogo = SERVICIOS_PROVEEDOR) {
  const texto = String(valor ?? '').replace(/\s+/g, ' ').trim();
  if (!texto) return lista;
  const clave = claveServicio(texto);
  if (lista.some(s => claveServicio(s) === clave)) return lista;
  return [...lista, catalogo.find(s => claveServicio(s) === clave) || texto];
}

/** 'RUC' | 'DNI' | null según el largo del número (11 u 8 dígitos). */
export function tipoDocumentoProveedor(numero) {
  const n = String(numero || '').length;
  return n === 11 ? 'RUC' : n === 8 ? 'DNI' : null;
}

/** Nombre principal del proveedor: la razón social o, si no tiene, el nombre. */
export const nombreProveedor = (p) => p?.razon_social || p?.nombre || '';
