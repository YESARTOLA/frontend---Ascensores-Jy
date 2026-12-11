import { formatMonto } from '../../utils/formatters.js';
import { precioMensualDelPlan } from '../../utils/planMantenimiento.js';

/**
 * Celda «Precio» de un servicio en los listados (ficha del cliente, historial
 * del ascensor, Reportes, Servicios realizados).
 *
 * Un mantenimiento de PLAN nace con precio_interno = 0 porque su importe es el
 * monto MENSUAL del plan (utils/planMantenimiento.js → precioMensualDelPlan),
 * que cubre todas las visitas del mes y se factura una sola vez. Pintar ese 0
 * lo hacía pasar por gratuito; aquí se muestra el mensual del plan, marcado
 * como tal para no leerlo como el precio propio de la fila. Es la misma regla
 * del detalle del servicio y de la columna «Total» de Contabilidad.
 *
 * Requiere el servicio con `mantenimiento_plan: { id, monto_mensual, moneda }`.
 * Sin finanzas el backend anula `monto_mensual` (servicioSinPrecios), pero la
 * columna tampoco se pinta.
 *
 * En los exports a Excel desde el DOM, el importe del plan sale como TEXTO (no
 * sumable): el mismo mes se repite en cada visita y sumarlo lo multiplicaría.
 */
export default function PrecioServicio({ servicio: s }) {
  if (!s) return '—';
  if (s.sin_cobro === 1) return <span className="text-xs text-slate-500 font-sans">Sin costo</span>;
  const plan = precioMensualDelPlan(s);
  if (!plan) return formatMonto(s.precio_interno, s.moneda);
  return (
    <span title="Importe mensual del plan: cubre todas las visitas del mes y se factura una sola vez">
      {formatMonto(plan.monto, plan.moneda)}
      <span className="block text-[10px] text-slate-400 font-sans"> al mes · plan</span>
    </span>
  );
}

/**
 * Valor de orden de la columna Precio: el mismo importe que pinta
 * PrecioServicio («Sin costo» cuenta como 0).
 */
export function precioOrdenServicio(s) {
  if (!s) return null;
  if (s.sin_cobro === 1) return 0;
  return precioMensualDelPlan(s)?.monto ?? s.precio_interno;
}
