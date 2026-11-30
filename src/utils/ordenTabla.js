/**
 * Orden de tablas por columna (pulsando la cabecera).
 *
 * Regla de comparación — idéntica a la del backend (utils/ordenValores.js),
 * para que una tabla ordenada en el servidor y otra ordenada en el navegador
 * se comporten igual:
 *  - Vacíos (null, undefined, '', NaN, '—') van SIEMPRE al final, suba o baje
 *    el orden: «sin fecha» o «sin técnico» no son ni lo más ni lo menos.
 *  - Números y textos numéricos (los montos llegan como texto) se comparan
 *    como números.
 *  - Fechas (Date o texto ISO) se comparan por instante.
 *  - El resto, como texto en español: sin distinguir mayúsculas ni tildes y
 *    con los números internos en orden natural (OT-2 antes que OT-10).
 *
 * Ciclo al pulsar una cabecera: ascendente → descendente → orden por defecto
 * del listado. Pulsar otra columna empieza de nuevo en ascendente.
 */

const collator = new Intl.Collator('es', { numeric: true, sensitivity: 'base' });
const RE_NUMERO = /^-?\d+(\.\d+)?$/;
const RE_FECHA_ISO = /^\d{4}-\d{2}-\d{2}([T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?)?$/;

export function normalizarValorOrden(v) {
  if (v === null || v === undefined) return null;
  if (typeof v === 'number') return Number.isNaN(v) ? null : v;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (v instanceof Date) { const t = v.getTime(); return Number.isNaN(t) ? null : t; }
  const s = String(v).trim();
  if (s === '' || s === '—') return null;
  if (RE_NUMERO.test(s)) return parseFloat(s);
  if (RE_FECHA_ISO.test(s)) { const t = Date.parse(s); if (!Number.isNaN(t)) return t; }
  return s;
}

export function compararValores(a, b, dir = 'asc') {
  const va = normalizarValorOrden(a);
  const vb = normalizarValorOrden(b);
  if (va === null && vb === null) return 0;
  if (va === null) return 1;
  if (vb === null) return -1;
  const r = (typeof va === 'number' && typeof vb === 'number')
    ? va - vb
    : collator.compare(String(va), String(vb));
  return dir === 'desc' ? -r : r;
}

/**
 * Convierte la definición de una columna en una función fila → valor.
 *  - función: se usa tal cual.
 *  - texto:   ruta con puntos ('cliente.nombre').
 *  - ausente: la propiedad con el mismo nombre que el campo.
 */
export function accesorDe(def, campo) {
  if (typeof def === 'function') return def;
  const ruta = (typeof def === 'string' ? def : campo).split('.');
  return (fila) => ruta.reduce((obj, k) => (obj == null ? obj : obj[k]), fila);
}

/** Copia ordenada y estable de `filas`. */
export function ordenarFilas(filas, valor, dir = 'asc') {
  if (!Array.isArray(filas)) return filas;
  return filas
    .map((fila, i) => ({ fila, i, v: valor(fila) }))
    .sort((x, y) => compararValores(x.v, y.v, dir) || x.i - y.i)
    .map(x => x.fila);
}

/** Estado siguiente al pulsar la cabecera `campo`. */
export function siguienteOrden(actual, campo) {
  if (!actual || actual.campo !== campo) return { campo, dir: 'asc' };
  if (actual.dir === 'asc') return { campo, dir: 'desc' };
  return { campo: null, dir: 'asc' };
}
