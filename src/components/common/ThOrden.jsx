/**
 * Cabecera de columna ordenable: sustituye a <th className="table-th …">.
 *
 *   <ThOrden campo="codigo" orden={orden}>Código</ThOrden>
 *   <ThOrden campo="monto" orden={orden} className="text-right">Monto</ThOrden>
 *
 * `orden` es el objeto { campo, dir, alternar } que dan usePaginatedList
 * (orden en el servidor) o useOrdenLocal / useEstadoOrden (en el navegador).
 * Sin `campo` (o sin `orden`) se pinta como una cabecera normal: así las
 * columnas de acciones o de casillas siguen usando el mismo componente.
 *
 * Ciclo al pulsar: ascendente → descendente → orden por defecto.
 * La flecha queda tenue en reposo y se marca en la columna activa; en las
 * columnas alineadas a la derecha (montos) va a la izquierda del título para
 * que el texto siga alineado con las cifras.
 */
export default function ThOrden({ campo, orden, children, className = '', title, ...resto }) {
  if (!campo || !orden) {
    return <th className={`table-th ${className}`} title={title} {...resto}>{children}</th>;
  }
  const activo = orden.campo === campo;
  const dir = activo ? orden.dir : null;
  const derecha = /(^|\s)text-right(\s|$)/.test(className);
  const ariaSort = dir === 'asc' ? 'ascending' : dir === 'desc' ? 'descending' : 'none';
  const ayuda = dir === 'asc'
    ? 'Orden ascendente. Pulsa para invertir.'
    : dir === 'desc'
      ? 'Orden descendente. Pulsa para quitar el orden.'
      : 'Pulsa para ordenar por esta columna.';

  return (
    <th className={`table-th ${className}`} aria-sort={ariaSort} {...resto}>
      <button
        type="button"
        onClick={() => orden.alternar(campo)}
        title={title || ayuda}
        className={`th-orden ${derecha ? 'flex-row-reverse' : ''} ${activo ? 'th-orden-activo' : ''}`}
      >
        <span>{children}</span>
        <FlechaOrden dir={dir} />
      </button>
    </th>
  );
}

function FlechaOrden({ dir }) {
  return (
    <svg width="8" height="11" viewBox="0 0 8 11" fill="none" aria-hidden="true" className="shrink-0">
      <path d="M1 4L4 1L7 4" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round"
            opacity={dir === 'asc' ? 1 : dir ? 0.2 : 0.35} />
      <path d="M1 7L4 10L7 7" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round"
            opacity={dir === 'desc' ? 1 : dir ? 0.2 : 0.35} />
    </svg>
  );
}
