/**
 * Selector "Empresa emisora (todas)" de las barras de filtro de Cotizaciones y
 * Contabilidad. Viaja al backend como `id_empresa_emisora`, que filtra con la
 * misma regla que pinta la columna (backend utils/empresaEmisora.js):
 *   - Cotizaciones: la empresa de la versión que muestra la fila.
 *   - Contabilidad: la de la última versión aprobada de la cotización del
 *     servicio; los servicios sin cotización (visitas de plan, directos) no
 *     tienen empresa y quedan fuera al elegir una.
 *
 * El catálogo lo trae la página con `useEmpresasEmisorasFiltro()` —lo necesita
 * también para describir el filtro en la cabecera de las exportaciones—, así
 * que llega por prop.
 *
 * @param {{id:number, razon_social:string, estado:number}[]} empresas
 * @param {string} value id seleccionado ('' = todas)
 * @param {(id:string) => void} onChange
 */
export default function FiltroEmpresaEmisora({ empresas, value, onChange, className = '' }) {
  const sinCatalogo = !empresas?.length;
  return (
    <select
      className={`select ${className}`.trim()}
      aria-label="Filtrar por empresa emisora"
      title={sinCatalogo ? 'Catálogo de empresas no disponible' : 'Ver solo lo gestionado con una empresa (Configuración › Empresas y cuentas)'}
      value={value || ''}
      disabled={sinCatalogo && !value}
      onChange={e => onChange(e.target.value)}
    >
      <option value="">Empresa emisora (todas)</option>
      {(empresas || []).map(e => (
        <option key={e.id} value={String(e.id)}>{etiquetaDeEmpresa(empresas, e.id)}</option>
      ))}
    </select>
  );
}

/**
 * Nombre legible de una empresa del catálogo ("Razón social", con
 * "(eliminada)" si ya no está activa). Sin catálogo devuelve el id.
 */
export function etiquetaDeEmpresa(empresas, id) {
  const e = (empresas || []).find(x => String(x.id) === String(id));
  if (!e) return String(id);
  return e.estado === 1 ? e.razon_social : `${e.razon_social} (eliminada)`;
}
