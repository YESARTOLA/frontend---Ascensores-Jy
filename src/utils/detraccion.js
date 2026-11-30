/**
 * Detracción de los abonos — espejo de backend/utils/detraccion.js.
 *
 * El abono se imputa al cobro por su monto completo; la detracción es la parte
 * de ese monto que el cliente deposita aparte (cuenta de detracciones), a
 * veces después. Lo depositado, lo pendiente y el estado los calcula el
 * backend (`pago.detraccion`); aquí solo el cálculo sugerido del formulario y
 * la presentación.
 */

// Tasas más usadas del SPOT (atajos del formulario; se puede escribir otra).
export const PORCENTAJES_DETRACCION = [4, 10, 12];

export const ESTADO_DETRACCION = {
  SIN: 'Sin detracción',
  PENDIENTE: 'Pendiente',
  PARCIAL: 'Parcial',
  PAGADA: 'Pagada'
};

/**
 * Monto de detracción sugerido: monto × porcentaje / 100. En soles se redondea
 * a soles enteros (SUNAT recibe los depósitos de detracción sin decimales); en
 * otra moneda, 2 decimales. Si el redondeo lo dejara en 0, el importe exacto.
 * Devuelve null si falta el monto o el porcentaje.
 */
export function montoDetraccionSugerido(monto, porcentaje, moneda = 'PEN') {
  const pct = Number(String(porcentaje ?? '').replace(',', '.'));
  const base = Number(monto);
  if (!Number.isFinite(pct) || pct <= 0 || !Number.isFinite(base) || base <= 0) return null;
  const exactoCents = Math.round(base * pct);
  if (String(moneda || 'PEN').toUpperCase() === 'PEN') {
    const enteroCents = Math.round(exactoCents / 100) * 100;
    if (enteroCents > 0) return enteroCents / 100;
  }
  return exactoCents / 100;
}

/** Importe exacto (sin redondeo) para mostrar el cálculo en la ayuda. */
export function montoDetraccionExacto(monto, porcentaje) {
  const pct = Number(String(porcentaje ?? '').replace(',', '.'));
  const base = Number(monto);
  if (!Number.isFinite(pct) || pct <= 0 || !Number.isFinite(base) || base <= 0) return null;
  return Math.round(base * pct) / 100;
}

/** Clase de badge del estado de la detracción. */
export function badgeDetraccion(estado) {
  if (estado === ESTADO_DETRACCION.PAGADA) return 'badge-green';
  if (estado === ESTADO_DETRACCION.PARCIAL) return 'badge-blue';
  if (estado === ESTADO_DETRACCION.PENDIENTE) return 'badge-amber';
  return 'badge-gray';
}

/** Porcentaje legible: «12%», «12.5%». */
export function formatPorcentaje(p) {
  if (p === null || p === undefined || p === '') return '—';
  return `${Number(p).toLocaleString('es-PE', { maximumFractionDigits: 2 })}%`;
}

/** Estado inicial de los campos de detracción del formulario de abono. */
export const DETRACCION_VACIA = { porcentaje_detraccion: '', monto_detraccion: '', detraccion_manual: false };

/**
 * Campos de detracción de un abono ya registrado, para el formulario de
 * corrección. Queda en «manual» si el monto guardado no es el sugerido (se
 * ajustó a mano): así cambiar el monto del abono no lo pisa.
 */
export function detraccionDeAbono(p, moneda) {
  const pct = p?.porcentaje_detraccion != null && Number(p.porcentaje_detraccion) > 0 ? String(Number(p.porcentaje_detraccion)) : '';
  const monto = Number(p?.monto_detraccion || 0) > 0 ? Number(p.monto_detraccion).toFixed(2) : '';
  const sugerido = montoDetraccionSugerido(p?.monto, pct, moneda);
  return {
    porcentaje_detraccion: pct,
    monto_detraccion: monto,
    detraccion_manual: !!monto && (sugerido === null || sugerido.toFixed(2) !== monto)
  };
}

/** Valida los campos de detracción antes de enviar; devuelve el error o null. */
export function errorDetraccion({ porcentaje_detraccion, monto_detraccion }, montoAbono, minimo = 0) {
  const pct = String(porcentaje_detraccion ?? '').trim();
  if (!pct) return minimo > 0 ? `Ya se depositaron ${minimo.toFixed(2)} de esta detracción: no se puede quitar.` : null;
  const n = Number(pct.replace(',', '.'));
  if (!Number.isFinite(n) || n <= 0 || n >= 100) return 'El porcentaje de detracción debe ser mayor que 0 y menor que 100';
  const m = Number(monto_detraccion);
  if (!Number.isFinite(m) || m <= 0) return 'Indica el monto de la detracción';
  if (Math.round(m * 100) > Math.round(Number(montoAbono) * 100)) return 'La detracción no puede ser mayor que el monto del abono';
  if (Math.round(m * 100) < Math.round(minimo * 100)) return `Ya se depositaron ${minimo.toFixed(2)} de esta detracción: no puede quedar por debajo.`;
  return null;
}

/** Campos de detracción para el payload del abono. */
export function payloadDetraccion({ porcentaje_detraccion, monto_detraccion }) {
  const pct = String(porcentaje_detraccion ?? '').trim();
  if (!pct) return { porcentaje_detraccion: null, monto_detraccion: null };
  return { porcentaje_detraccion: Number(pct.replace(',', '.')), monto_detraccion: Number(monto_detraccion) };
}
