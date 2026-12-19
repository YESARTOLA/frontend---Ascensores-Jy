/**
 * Columna "Empresa emisora" de Cotizaciones y Contabilidad: la empresa
 * (Configuración › Empresas y cuentas) con la que se gestionó la cotización,
 * con su razón social arriba y el RUC debajo. La resuelve el backend
 * (utils/empresaEmisora.js):
 *   - Cotizaciones: la de la versión que muestra la fila.
 *   - Contabilidad: la de la última versión aprobada de la cotización del
 *     servicio (la que rige su cobro y sus facturas).
 * Se muestra aunque la empresa se haya eliminado después: la cotización se
 * emitió con ella.
 *
 * Props:
 *   - empresa  { razon_social, ruc } o null
 *   - vacio    tooltip del «—» cuando no hay empresa
 */
export const AYUDA_EMPRESA_EMISORA = 'Empresa (razón social y RUC) con la que se emitió la cotización. Se configura en Configuración › Empresas y cuentas';

export default function EmpresaEmisoraCelda({ empresa, vacio = 'Sin empresa emisora registrada' }) {
  if (!empresa) return <span className="text-slate-400" title={vacio}>—</span>;
  return (
    <span className="block">
      <span className="block">{empresa.razon_social}</span>
      {empresa.ruc && <span className="block font-mono text-[11px] text-slate-500 whitespace-nowrap">RUC {empresa.ruc}</span>}
    </span>
  );
}
