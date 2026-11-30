import { useCallback, useMemo, useRef } from 'react';
import { accesorDe, ordenarFilas, siguienteOrden } from '../utils/ordenTabla.js';
import { usePersistentState } from '../utils/usePersistentState.js';

/**
 * Estado de orden de una tabla: { campo, dir, alternar(campo) }.
 * Es lo que recibe <ThOrden orden={…}>. `campo` null = orden por defecto.
 * Con `persistKey` el orden se recuerda al salir y volver (listados).
 */
export function useEstadoOrden(inicial = null, persistKey = null) {
  const [estado, setEstado] = usePersistentState(persistKey, () => inicial ?? { campo: null, dir: 'asc' });
  const alternar = useCallback((campo) => setEstado(prev => siguienteOrden(prev, campo)), []);
  return useMemo(() => ({ ...estado, alternar }), [estado, alternar]);
}

/**
 * Orden EN EL NAVEGADOR para tablas cuyas filas ya están todas cargadas
 * (detalles, paneles de configuración, reportes calculados en memoria).
 *
 * Para listados paginados en el servidor NO sirve —solo ordenaría la página
 * visible—: ahí el orden lo da usePaginatedList (ver Pagination.jsx).
 *
 *   const { filas, orden } = useOrdenLocal(pagos, {
 *     fecha: 'fecha_pago',
 *     metodo: p => p.metodo?.nombre,
 *     monto: 'monto',
 *   });
 *   …<ThOrden campo="fecha" orden={orden}>Fecha</ThOrden>
 *   …{filas.map(…)}
 *
 * `accesores` mapea cada campo a una función fila → valor o a una ruta con
 * puntos; un campo sin accesor usa la propiedad homónima de la fila. Ordena
 * por el VALOR (fecha, número), no por el texto formateado de la celda.
 *
 * `persistKey` (opcional): en tablas de listado, recuerda el orden al abrir un
 * registro y volver (ver usePersistentState).
 */
export function useOrdenLocal(filas, accesores = {}, inicial = null, persistKey = null) {
  const orden = useEstadoOrden(inicial, persistKey);
  // Los accesores suelen declararse en línea: se leen por ref para no
  // reordenar en cada render por una identidad nueva del objeto.
  const accesoresRef = useRef(accesores);
  accesoresRef.current = accesores;

  const ordenadas = useMemo(() => {
    if (!orden.campo || !Array.isArray(filas)) return filas;
    const valor = accesorDe(accesoresRef.current[orden.campo], orden.campo);
    return ordenarFilas(filas, valor, orden.dir);
  }, [filas, orden.campo, orden.dir]);

  return { filas: ordenadas, orden };
}
