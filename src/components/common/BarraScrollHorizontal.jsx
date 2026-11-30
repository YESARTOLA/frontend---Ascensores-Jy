import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

/**
 * Barra de desplazamiento horizontal SIEMPRE a la vista para las tablas.
 *
 * Cada tabla ancha vive en un contenedor `overflow-x-auto` cuya barra está al
 * pie de la tabla: en una tabla larga queda fuera de la pantalla y no hay cómo
 * desplazarse de lado. Este componente (montado una vez en AppLayout) busca la
 * tabla que cruza el borde inferior de la pantalla —la que tiene la barra
 * propia oculta— y pone una barra fija al pie, del mismo ancho que la tabla y
 * sincronizada con ella en los dos sentidos. Cuando el pie de la tabla entra
 * en pantalla, se ve su barra propia y esta desaparece.
 *
 * No toca las tablas ni sus contenedores: flota encima del contenido, así que
 * ningún alto ni ancho cambia. Cubre cualquier tabla nueva sin tocar su página.
 */

// Contenedores con desplazamiento horizontal (solo cuentan si tienen tabla).
const SELECTOR = '.overflow-x-auto, .overflow-x-scroll, .overflow-auto, .overflow-scroll';
// Alto mínimo de la tabla en pantalla para mostrar la barra.
const MIN_VISIBLE = 40;

// Borde inferior útil de la pantalla: bajo `lg` la nav flotante tapa el pie.
function bordeInferior() {
  const alto = window.innerHeight;
  const nav = document.querySelector('[data-nav-movil]');
  if (!nav) return alto;
  const r = nav.getBoundingClientRect();
  return r.height > 0 && r.top < alto ? r.top : alto;
}

// La tabla con scroll lateral cuyo pie (y su barra propia) queda bajo el borde.
function buscarObjetivo(borde) {
  const main = document.querySelector('main');
  if (!main) return null;
  for (const el of main.querySelectorAll(SELECTOR)) {
    if (el.scrollWidth - el.clientWidth < 2) continue;
    if (!el.querySelector('table')) continue;
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height) continue;
    if (r.bottom <= borde) continue;               // su barra propia ya se ve
    if (r.top > borde - MIN_VISIBLE) continue;      // la tabla aún no entra
    return el;
  }
  return null;
}

export default function BarraScrollHorizontal() {
  const barraRef = useRef(null);
  const objetivoRef = useRef(null);
  const [geo, setGeo] = useState(null);

  useEffect(() => {
    let frame = 0;

    const actualizar = () => {
      frame = 0;
      const borde = bordeInferior();
      const el = buscarObjetivo(borde);
      objetivoRef.current = el;
      if (!el) { setGeo(null); return; }
      const r = el.getBoundingClientRect();
      const nueva = {
        el,
        left: Math.round(r.left + el.clientLeft),
        width: el.clientWidth,
        ancho: el.scrollWidth,
        bottom: Math.round(window.innerHeight - borde)
      };
      setGeo(g => (g && g.el === nueva.el && g.left === nueva.left && g.width === nueva.width
        && g.ancho === nueva.ancho && g.bottom === nueva.bottom) ? g : nueva);
    };
    const programar = () => { if (!frame) frame = requestAnimationFrame(actualizar); };

    // Desplazar la tabla (rueda, trackpad, teclado) mueve la barra; cualquier
    // otro scroll (la página, un panel) puede cambiar qué tabla cruza el pie.
    const alDesplazar = (e) => {
      const barra = barraRef.current;
      if (e.target === barra) return;
      const el = objetivoRef.current;
      if (el && e.target === el) {
        if (barra && Math.abs(barra.scrollLeft - el.scrollLeft) >= 1) barra.scrollLeft = el.scrollLeft;
        return;
      }
      programar();
    };

    document.addEventListener('scroll', alDesplazar, { capture: true, passive: true });
    window.addEventListener('resize', programar);
    // Datos que cargan, pestañas, orden, filtros, cambio de página…
    const observador = new MutationObserver(programar);
    observador.observe(document.body, {
      childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'style', 'hidden']
    });
    // La entrada animada de cada página mueve las tablas sin mutar el DOM.
    document.addEventListener('animationend', programar, true);
    document.addEventListener('transitionend', programar, true);
    document.fonts?.ready?.then(programar);
    programar();

    return () => {
      if (frame) cancelAnimationFrame(frame);
      document.removeEventListener('scroll', alDesplazar, { capture: true });
      window.removeEventListener('resize', programar);
      observador.disconnect();
      document.removeEventListener('animationend', programar, true);
      document.removeEventListener('transitionend', programar, true);
    };
  }, []);

  // Al aparecer o cambiar de tabla, la barra arranca donde está la tabla.
  useLayoutEffect(() => {
    const barra = barraRef.current;
    if (barra && geo?.el) barra.scrollLeft = geo.el.scrollLeft;
  }, [geo]);

  const alDesplazarBarra = () => {
    const barra = barraRef.current;
    const el = objetivoRef.current;
    if (barra && el && Math.abs(el.scrollLeft - barra.scrollLeft) >= 1) el.scrollLeft = barra.scrollLeft;
  };

  if (!geo) return null;
  return createPortal(
    <div
      ref={barraRef}
      className="barra-scroll-x"
      style={{ left: geo.left, width: geo.width, bottom: geo.bottom }}
      onScroll={alDesplazarBarra}
      aria-hidden="true"
    >
      <div style={{ width: geo.ancho, height: 1 }} />
    </div>,
    document.body
  );
}
