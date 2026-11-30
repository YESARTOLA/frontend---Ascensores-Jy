import { useEffect, useState } from 'react';
import Modal from './Modal.jsx';
import Loader from './Loader.jsx';
import { FileLink } from './FilePreview.jsx';
import { formatFechaHora } from '../../utils/formatters.js';

/**
 * HISTORIAL DE CAMBIOS de un registro: quién cambió qué y cuándo.
 *
 * Toda edición lleva al lado un botón «Historial». Abre esta ventana con los
 * eventos que guarda la auditoría, del más reciente al más antiguo: la acción
 * («Editó la emergencia», «Reemplazó la orden de trabajo»…), el usuario con su
 * rol, la fecha y, campo por campo, el valor de antes (tachado) y el de ahora.
 *
 * El backend ya entrega los eventos legibles (utils/historialCambios.js); aquí
 * solo se pintan. `cargar` es la función que los trae, p. ej.
 *   () => emergenciasService.historial(id)
 *   () => serviciosService.historial(idServicio, { seccion: 'ot' })
 */

const ICONO = (
  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
       strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="shrink-0">
    <path d="M3 3v5h5" />
    <path d="M3.05 13A9 9 0 1 0 6 5.3L3 8" />
    <path d="M12 7v5l4 2" />
  </svg>
);

const TONO_ACCION = {
  CREATE: 'bg-emerald-500',
  DELETE: 'bg-rose-500',
  UPDATE: 'bg-brand-500'
};

function Valor({ texto, archivo, tono }) {
  const clases = tono === 'antes'
    ? 'text-rose-700 line-through decoration-rose-300'
    : 'text-emerald-800';
  if (texto === null || texto === undefined || texto === '') {
    return <span className="italic text-slate-400">(vacío)</span>;
  }
  if (archivo) {
    return (
      <FileLink archivo={archivo} className={`${clases} hover:underline break-all`}>
        {texto}
      </FileLink>
    );
  }
  return <span className={`${clases} whitespace-pre-wrap break-words`}>{texto}</span>;
}

function Cambio({ cambio, accion }) {
  // Al registrar solo hay valor nuevo; al eliminar, solo el que tenía.
  const verAntes = accion !== 'CREATE';
  const verDespues = accion !== 'DELETE';
  return (
    <div>
      <dt className="text-[11px] font-medium uppercase tracking-wide text-slate-400">{cambio.etiqueta}</dt>
      <dd className="mt-0.5 space-y-0.5 text-sm">
        {verAntes && (
          <div className="flex gap-2">
            {verDespues && <span className="shrink-0 w-12 text-[11px] text-slate-400 pt-px">Antes</span>}
            <Valor texto={cambio.antes} archivo={cambio.archivo_antes} tono="antes" />
          </div>
        )}
        {verDespues && (
          <div className="flex gap-2">
            {verAntes && <span className="shrink-0 w-12 text-[11px] text-slate-400 pt-px">Ahora</span>}
            <Valor texto={cambio.despues} archivo={cambio.archivo_despues} tono="despues" />
          </div>
        )}
      </dd>
    </div>
  );
}

export function HistorialCambiosModal({ open, onClose, titulo, cargar }) {
  const [estado, setEstado] = useState({ cargando: false, eventos: [], error: null });

  useEffect(() => {
    if (!open) return undefined;
    let vigente = true;
    setEstado({ cargando: true, eventos: [], error: null });
    Promise.resolve()
      .then(cargar)
      .then(ev => { if (vigente) setEstado({ cargando: false, eventos: Array.isArray(ev) ? ev : [], error: null }); })
      .catch(err => {
        if (vigente) setEstado({ cargando: false, eventos: [], error: err?.response?.data?.error || 'No se pudo cargar el historial' });
      });
    return () => { vigente = false; };
    // `cargar` suele ser una función en línea: se vuelve a pedir al abrir, no en cada render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const { cargando, eventos, error } = estado;

  return (
    <Modal open={open} onClose={onClose} size="md"
      title={titulo ? `Historial de cambios · ${titulo}` : 'Historial de cambios'}
      footer={<button type="button" className="btn-secondary" onClick={onClose}>Cerrar</button>}>
      {cargando ? <Loader /> : error ? (
        <p className="text-sm text-rose-700">{error}</p>
      ) : eventos.length === 0 ? (
        <div className="py-6 text-center">
          <p className="text-sm text-slate-600">Todavía no hay cambios registrados.</p>
          <p className="text-xs text-slate-400 mt-1">Cada vez que alguien registre, edite o elimine algo aquí, quedará anotado con su nombre y la fecha.</p>
        </div>
      ) : (
        <ol className="relative space-y-5 before:absolute before:left-[5px] before:top-2 before:bottom-2 before:w-px before:bg-slate-200">
          {eventos.map(ev => (
            <li key={ev.id} className="relative pl-6">
              <span className={`absolute left-0 top-1.5 h-[11px] w-[11px] rounded-full ring-2 ring-white ${TONO_ACCION[ev.accion] || 'bg-slate-400'}`} />
              <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
                <div className="text-sm font-medium text-slate-800">{ev.accion_texto}</div>
                <time className="text-xs text-slate-500 tabular-nums">{formatFechaHora(ev.fecha)}</time>
              </div>
              <div className="text-xs text-slate-500 mt-0.5">
                {ev.usuario
                  ? <>{ev.usuario.nombres}{ev.usuario.rol && <span className="text-slate-400"> · {ev.usuario.rol}</span>}</>
                  : 'Usuario desconocido'}
              </div>
              {ev.registro && <div className="text-xs text-slate-600 mt-0.5 break-words">{ev.registro}</div>}
              {ev.cambios?.length > 0 ? (
                <dl className="mt-2 space-y-2 rounded-lg bg-slate-50 ring-1 ring-slate-100 p-2.5">
                  {ev.cambios.map(c => <Cambio key={c.campo} cambio={c} accion={ev.accion} />)}
                </dl>
              ) : ev.detalle_incompleto ? (
                <p className="text-xs text-slate-400 mt-1">Edición anterior a este historial: no se guardó el detalle de lo que cambió.</p>
              ) : ev.accion === 'UPDATE' ? (
                <p className="text-xs text-slate-400 mt-1">Guardó sin cambiar ningún dato.</p>
              ) : null}
            </li>
          ))}
        </ol>
      )}
      {!cargando && eventos.length >= 500 && (
        <p className="text-xs text-slate-400 mt-4">Se muestran los 500 cambios más recientes.</p>
      )}
    </Modal>
  );
}

/**
 * Botón «Historial» que abre la ventana. `variante`:
 *  - 'boton'  (por defecto): botón secundario pequeño, para cabeceras de sección.
 *  - 'enlace': texto tipo enlace, para las acciones de una fila de tabla.
 */
export default function BotonHistorial({ titulo, cargar, variante = 'boton', etiqueta = 'Historial', className = '' }) {
  const [open, setOpen] = useState(false);
  const clases = variante === 'enlace'
    ? 'text-brand-700 text-xs hover:underline'
    : 'btn-secondary !py-1.5 !px-2.5 !text-xs inline-flex items-center gap-1';
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}
        className={`${clases} ${className}`}
        title="Ver quién cambió qué y cuándo">
        {variante !== 'enlace' && ICONO}
        {etiqueta}
      </button>
      <HistorialCambiosModal open={open} onClose={() => setOpen(false)} titulo={titulo} cargar={cargar} />
    </>
  );
}
