import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { siguienteOrden } from '../../utils/ordenTabla.js';
import { usePersistentState } from '../../utils/usePersistentState.js';

/**
 * Hook reutilizable para listas paginadas server-side.
 *
 * Espera que `fetcher({ page, pageSize, ...filtros })` devuelva el cuerpo
 * crudo del backend (ej. r.data?.data ?? r.data ya desempaquetado por el service):
 *   - paginado:    { data, total, page, pageSize, totalPages }
 *   - sin paginar: [...]   (array directo)
 *
 * Estado expuesto:
 *   data, total, totalPages, page, pageSize, loading, setPage, setPageSize, recargar,
 *   orden.
 *
 * ORDEN POR COLUMNA: `orden` = { campo, dir, alternar(campo) } se pasa tal cual
 * a <ThOrden orden={orden}>. Con una columna activa, el fetcher recibe además
 * `sort` y `dir`, y el backend ordena TODOS los registros filtrados antes de
 * cortar la página (ver backend utils/paginacion.js: el controller declara qué
 * columnas admite). Cambiar el orden vuelve a la página 1.
 * `opts.ordenInicial` = { campo, dir } para arrancar ya ordenado.
 *
 * PERSISTENCIA: con `opts.persistKey` la página, el tamaño de página y el orden
 * se guardan en sessionStorage (usePersistentState) para que, al volver de un
 * detalle, el listado reaparezca exactamente donde estaba. Los filtros los
 * persiste cada página con su propia clave. Al montar NO se vuelve a la
 * página 1 (solo cuando los filtros cambian de verdad) y, si la página
 * recordada ya no existe, se ajusta a la última disponible.
 */
export function usePaginatedList(fetcher, filtros = {}, opts = {}) {
  const { initialPageSize = 25, deps = [], ordenInicial = null, persistKey = null } = opts;
  const [page, setPage] = usePersistentState(persistKey && `${persistKey}:pagina`, 1);
  const [pageSize, setPageSize] = usePersistentState(persistKey && `${persistKey}:tamano`, initialPageSize);
  const [data, setData] = useState([]);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(true);
  const [version, setVersion] = useState(0);
  const [estadoOrden, setEstadoOrden] = usePersistentState(persistKey && `${persistKey}:orden`, () => ordenInicial ?? { campo: null, dir: 'asc' });
  // Campos extra que el endpoint devuelva junto a `data` (totales, resúmenes…).
  // Se exponen tal cual para que la página los use sin una segunda llamada, y
  // así no puedan desincronizarse de los filtros con los que se calcularon.
  const [meta, setMeta] = useState({});

  const filtrosKey = JSON.stringify(filtros);

  useEffect(() => {
    let cancel = false;
    setLoading(true);
    const paramsOrden = estadoOrden.campo ? { sort: estadoOrden.campo, dir: estadoOrden.dir } : {};
    Promise.resolve(fetcher({ page, pageSize, ...filtros, ...paramsOrden }))
      .then(res => {
        if (cancel) return;
        if (Array.isArray(res)) {
          setData(res);
          setTotal(res.length);
          setTotalPages(1);
          setMeta({});
        } else if (res && Array.isArray(res.data)) {
          const { data: _filas, total: _t, page: _p, pageSize: _ps, totalPages: _tp, ...extra } = res;
          setData(res.data);
          setTotal(res.total ?? res.data.length);
          setTotalPages(res.totalPages ?? 1);
          setMeta(extra);
          // Página recordada que ya no existe (se eliminaron registros mientras
          // el usuario estaba en un detalle): ir a la última que sí existe.
          if (res.totalPages >= 1 && page > res.totalPages) setPage(res.totalPages);
        } else {
          setData([]); setTotal(0); setTotalPages(1); setMeta({});
        }
      })
      .catch(() => { if (!cancel) { setData([]); setTotal(0); setTotalPages(1); setMeta({}); } })
      .finally(() => { if (!cancel) setLoading(false); });
    return () => { cancel = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page, pageSize, filtrosKey, version, estadoOrden, ...deps]);

  // Si cambian los filtros, volver a la primera página. Se compara con los
  // filtros anteriores: al montar, la página recordada de la visita anterior
  // debe respetarse.
  const filtrosPreviosRef = useRef(filtrosKey);
  useEffect(() => {
    if (filtrosPreviosRef.current === filtrosKey) return;
    filtrosPreviosRef.current = filtrosKey;
    setPage(1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filtrosKey]);

  const alternar = useCallback((campo) => {
    setEstadoOrden(prev => siguienteOrden(prev, campo));
    setPage(1);
  }, []);
  const orden = useMemo(() => ({ ...estadoOrden, alternar }), [estadoOrden, alternar]);

  return {
    data, total, totalPages, page, pageSize, loading, meta, orden,
    setPage, setPageSize,
    recargar: () => setVersion(v => v + 1)
  };
}

/**
 * Controles de paginación. Se renderiza al pie de la tabla/lista.
 */
export default function Pagination({ page, pageSize, total, totalPages, onPage, onPageSize, pageSizes = [10, 25, 50, 100], className = '' }) {
  // El useMemo va antes de cualquier return: si el early return quedara arriba,
  // pasar de 0 a N resultados sin desmontar cambiaría el número de hooks
  // entre renders y React abortaría.
  const paginas = useMemo(() => {
    const arr = [];
    const max = totalPages;
    if (max <= 7) {
      for (let i = 1; i <= max; i++) arr.push(i);
      return arr;
    }
    arr.push(1);
    if (page > 4) arr.push('…');
    const inicio = Math.max(2, page - 2);
    const fin = Math.min(max - 1, page + 2);
    for (let i = inicio; i <= fin; i++) arr.push(i);
    if (page < max - 3) arr.push('…');
    arr.push(max);
    return arr;
  }, [page, totalPages]);

  if (total === 0) return null;
  const desde = (page - 1) * pageSize + 1;
  const hasta = Math.min(page * pageSize, total);

  return (
    <div className={`flex flex-col sm:flex-row items-center justify-between gap-3 px-3 py-3 border-t border-slate-100 ${className}`}>
      <div className="text-xs text-slate-500">
        <span className="font-medium text-slate-700">{desde.toLocaleString('es-PE')}</span>–
        <span className="font-medium text-slate-700">{hasta.toLocaleString('es-PE')}</span> de{' '}
        <span className="font-medium text-slate-700">{total.toLocaleString('es-PE')}</span>
      </div>
      <div className="flex items-center gap-3">
        {onPageSize && (
          <label className="text-xs text-slate-500 flex items-center gap-1.5">
            <span className="hidden sm:inline">por página</span>
            <select value={pageSize} onChange={e => onPageSize(Number(e.target.value))}
                    className="text-xs border border-slate-200 rounded px-1.5 py-0.5 bg-white">
              {pageSizes.map(n => <option key={n} value={n}>{n}</option>)}
            </select>
          </label>
        )}
        <nav className="inline-flex items-center gap-0.5">
          <button onClick={() => onPage(Math.max(1, page - 1))} disabled={page <= 1}
                  className="h-7 px-2 rounded-md text-xs border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed"
                  aria-label="Anterior">‹</button>
          {paginas.map((p, i) => (
            p === '…'
              ? <span key={`e${i}`} className="px-1.5 text-xs text-slate-400">…</span>
              : <button key={p} onClick={() => onPage(p)}
                        className={`h-7 min-w-[28px] px-2 rounded-md text-xs border ${p === page ? 'bg-brand-600 text-white border-brand-600' : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'}`}>
                  {p}
                </button>
          ))}
          <button onClick={() => onPage(Math.min(totalPages, page + 1))} disabled={page >= totalPages}
                  className="h-7 px-2 rounded-md text-xs border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed"
                  aria-label="Siguiente">›</button>
        </nav>
      </div>
    </div>
  );
}
