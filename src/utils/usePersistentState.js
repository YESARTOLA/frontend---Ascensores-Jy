import { useCallback, useEffect, useMemo, useState } from 'react';

/**
 * Estado de los listados que sobrevive a la navegación.
 *
 * Regla de la app: en TODOS los módulos, los filtros, el texto del buscador, la
 * pestaña/vista, la página y el orden de un listado se conservan cuando el
 * usuario abre un registro y regresa (con el botón "atrás" del navegador, con
 * un enlace de vuelta o desde el menú lateral). Un useState normal se pierde
 * porque la página se desmonta al salir.
 *
 * Se guarda en `sessionStorage`: vive mientras dure la pestaña, no entre
 * sesiones, y se borra al iniciar o cerrar sesión (ver AuthContext) para que un
 * usuario no herede los filtros de otro en el mismo navegador.
 *
 * Convención de claves: '<módulo>:<qué>' (p. ej. 'mantenimientos:planes:filtros').
 * Internamente se antepone PREFIJO para poder limpiarlas todas juntas.
 */
const PREFIJO = 'ajy:estado:';

/** Borra todo el estado persistido de los listados (login/logout). */
export function limpiarEstadosPersistidos() {
  try {
    const claves = [];
    for (let i = 0; i < sessionStorage.length; i++) {
      const k = sessionStorage.key(i);
      if (k && k.startsWith(PREFIJO)) claves.push(k);
    }
    claves.forEach(k => sessionStorage.removeItem(k));
  } catch { /* almacenamiento no disponible: no hay nada que limpiar */ }
}

/**
 * Como useState, pero persistido en sessionStorage bajo `key`.
 *
 * `initial` puede ser un valor o una función perezosa. Si lo guardado no se
 * puede parsear, cae al inicial sin romper. Con `key` vacío se comporta como un
 * useState normal (útil para listas reutilizadas que no deben recordar nada).
 *
 * Para no perder claves nuevas si el shape del estado cambia entre versiones,
 * cuando el valor guardado y el inicial son objetos planos se hace un merge
 * superficial (inicial como base, guardado encima).
 */
export function usePersistentState(key, initial) {
  const clave = key ? PREFIJO + key : null;
  const [value, setValue] = useState(() => {
    const base = typeof initial === 'function' ? initial() : initial;
    if (!clave) return base;
    try {
      const saved = sessionStorage.getItem(clave);
      if (saved == null) return base;
      const parsed = JSON.parse(saved);
      if (base && parsed && typeof base === 'object' && typeof parsed === 'object'
        && !Array.isArray(base) && !Array.isArray(parsed)) {
        return { ...base, ...parsed };
      }
      // Un valor guardado de otro tipo (versión anterior) no debe romper la pantalla.
      if (base != null && parsed != null && typeof base !== typeof parsed) return base;
      return parsed;
    } catch {
      return base;
    }
  });

  useEffect(() => {
    if (!clave) return;
    try {
      sessionStorage.setItem(clave, JSON.stringify(value));
    } catch { /* almacenamiento lleno/no disponible: se ignora */ }
  }, [clave, value]);

  return [value, setValue];
}

/**
 * Variante para un Date (mes visible de un calendario, p. ej.). Se guarda como
 * texto ISO y se devuelve siempre como Date; el setter acepta un Date o una
 * función (Date anterior → Date nuevo), igual que con useState.
 */
export function usePersistentDate(key, initial = () => new Date()) {
  const [iso, setIso] = usePersistentState(key, () => {
    const d = typeof initial === 'function' ? initial() : initial;
    return (d instanceof Date && !Number.isNaN(d.getTime()) ? d : new Date()).toISOString();
  });
  const fecha = useMemo(() => {
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? new Date() : d;
  }, [iso]);
  const setFecha = useCallback((v) => {
    setIso(prev => {
      const next = typeof v === 'function' ? v(new Date(prev)) : v;
      return next instanceof Date && !Number.isNaN(next.getTime()) ? next.toISOString() : prev;
    });
  }, [setIso]);
  return [fecha, setFecha];
}
